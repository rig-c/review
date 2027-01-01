import { lstatSync, realpathSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import {boundBytes, checkedPath, digest, literalPath, observeRetainedSet, readRegular, type SetRef} from './interview-project-files.ts';
import {interviewDecision, interviewDiagnostic, type InterviewDiagnostic} from './interview-project-diagnostics.ts';
import {binding, invalid, jsonObject, readSet, stale} from './interview-project-wire.ts';
import {coveringChange, date, object, records, sceneAt, text} from './interview-scene.ts';
import type {
  JobInterviewDiagnostic,
  JobInterviewDiagnostics,
  JobInterviewJson,
  JobInterviewRecord,
} from './job-contract.ts';

export {boundBytes, checkedPath, digest, literalPath, readRegular, type SetRef} from './interview-project-files.ts';
export {invalid, jsonObject} from './interview-project-wire.ts';
export {object} from './interview-scene.ts';

type RecordData = Record<string, unknown>;
interface Option {id: string; kind: 'value' | 'other' | 'auto'; label: string; effect: string; recommended: boolean; reason?: string; fragment?: unknown}
interface Ask {id: string; prompt: string; options: Option[]}
interface Constraint {asks: string[]; allowed: string[][]}
export interface InterviewSet {
  id: string; question: string; stage: string; drafted_by: string; drafted_at: string;
  asks: Ask[]; assembly: {rule: 'single' | 'concat' | 'merge'}; constraints?: Constraint[];
}
export function interviewSetWithoutContext(set: InterviewSet): InterviewSet {
  const projected: InterviewSet & {context?: unknown} = {...set};
  delete projected.context;
  return projected;
}
interface Image {ref: SetRef; name: string; type: string}
interface HistoricalInterview {
  question: string; verbatim: string; by?: string; at?: string;
  ref?: SetRef; record?: string; answer?: RecordData;
}
export interface InterviewQuestion {ref: SetRef; set: InterviewSet; editable: boolean; images: Image[]; hasParts: boolean; partsUnavailable?: boolean; scenePicture?: true; missingPicture?: 'rig' | 'scene'; answer?: RecordData}
const invalidOptions = (message: string): never => {throw new Error('INTERVIEW_OPTIONS_INVALID: ' + message);};
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(v);
const optionStages = ['interview', 'rigging-interview', 'post-interview'];

function validateSet(raw: RecordData, question: unknown, allowedStages: string[]): InterviewSet {
  const asks = records(raw.asks);
  const rule = object(raw.assembly).rule;
  if (raw.schema !== 'rig-create/interview-options@1' || !id(raw.id) || raw.question !== question || !id(question) ||
      !text(raw.stage) || !allowedStages.includes(raw.stage) || !text(raw.drafted_by) || !Number.isFinite(date(raw.drafted_at)) ||
      !asks.length || new Set(asks.map(ask => ask.id)).size !== asks.length ||
      !text(rule) || !['single', 'concat', 'merge'].includes(rule) || (rule === 'single' && asks.length !== 1)) return invalidOptions('Invalid option set');
  for (const ask of asks) {
    const options = records(ask.options);
    if (!id(ask.id) || !text(ask.prompt) || new Set(options.map(option => option.id)).size !== options.length ||
        options.filter(option => option.kind === 'value').length < 2 ||
        options.filter(option => option.kind === 'other').length !== 1 ||
        options.filter(option => option.kind === 'auto').length !== 1 ||
        options.filter(option => option.recommended === true).length !== 1) return invalidOptions('Invalid ask or recommendation');
    for (const option of options) {
      if (!id(option.id) || !text(option.label) || !text(option.effect) || typeof option.recommended !== 'boolean' ||
          !text(option.kind) || !['value', 'other', 'auto'].includes(option.kind) ||
          (option.recommended && (option.kind !== 'value' || !text(option.reason))) ||
          (option.kind === 'value' ? !('fragment' in option) ||
            (rule === 'concat' && !Array.isArray(option.fragment)) ||
            (rule === 'merge' && object(option.fragment) !== option.fragment) : 'fragment' in option)) return invalidOptions('Invalid option');
    }
  }
  if (raw.constraints !== undefined) {
    if (!Array.isArray(raw.constraints)) return invalidOptions('Invalid constraints');
    for (const constraint of records(raw.constraints)) {
      const names = constraint.asks;
      if (!Array.isArray(names) || !names.length || new Set(names).size !== names.length ||
          names.some(name => !asks.some(ask => ask.id === name)) || !Array.isArray(constraint.allowed) ||
          !constraint.allowed.length || constraint.allowed.some(tuple => !Array.isArray(tuple) || tuple.length !== names.length ||
            tuple.some((value, index) => !records(asks.find(ask => ask.id === names[index])?.options)
              .some(option => option.id === value && option.kind === 'value')))) return invalidOptions('Invalid constraint tuple');
    }
  }
  return raw as unknown as InterviewSet;
}

const reopened = coveringChange;
function approval(project: RecordData, stage: string, at: number) {
  return records(project.signoffs).filter(s => s.stage === stage && (s.checkpoint === null || s.checkpoint === undefined) &&
    text(s.by) && s.by.toLowerCase() !== 'agent' && date(s.at) <= at &&
    !reopened(project, stage, date(s.at) - 1, at)).reverse().sort((a, b) => date(b.at) - date(a.at))[0];
}
/** Draft correction follows the existing effective parts approval, including covering reopens. */
export function partsDraftEditable(project: RecordData, now = Date.now()): boolean {
  if (!Number.isFinite(now) || !Object.hasOwn(project, 'stage') ||
      (project.stage !== 'parts' && project.stage !== 'parts-review')) return false;
  for (const field of ['signoffs', 'reopens', 'amendments']) {
    const entries = project[field];
    if (entries === undefined) continue;
    if (!Object.hasOwn(project, field) || !Array.isArray(entries)) return false;
    for (const [index, entry] of entries.entries()) {
      if (!Object.hasOwn(entries, index)) return false;
      const row = object(entry);
      if (['at', 'by', 'checkpoint', 'target'].some(key => key in row && !Object.hasOwn(row, key))) return false;
      const target = field === 'amendments' ? object(row.target) : row;
      if (!Object.hasOwn(target, 'stage') || !text(target.stage)) return false;
    }
  }
  const approvals = records(project.signoffs).filter(s => s.stage === 'parts-review' &&
    (s.checkpoint === null || s.checkpoint === undefined));
  const changes = [...records(project.reopens), ...records(project.amendments).map((entry): RecordData =>
    ({...entry, stage: object(entry.target).stage}))].filter(entry =>
    text(entry.stage) && ['interview', 'plan-approved', 'parts', 'parts-review'].includes(entry.stage));
  if ([...approvals, ...changes].some(entry => !Number.isFinite(date(entry.at)) || date(entry.at) > now)) return false;
  return !approval(project, 'parts-review', now);
}
function draftFor(project: RecordData, signoff: RecordData | undefined, at: number) {
  return records(project.drafts).find(draft => draft.id === signoff?.draft_id && date(draft.at) <= at);
}
function contextAt(project: RecordData, stage: string, at: number): unknown {
  if (stage === 'interview') return {kind: 'inputs', files: records(project.inputs)
    .filter(file => file.at === undefined || date(file.at) <= at).map(({path, sha256}) => ({path, sha256}))};
  if (stage === 'rigging-interview') {
    const signoff = approval(project, 'parts-review', at);
    const draft = draftFor(project, signoff, at);
    return signoff && draft && {kind: 'parts', accepted_parts: {signoff_at: signoff.at, evidence: signoff.evidence},
      structure: signoff.structure, draft_id: draft.id, parts: draft.parts};
  }
  const signoff = approval(project, 'rig-review', at);
  const rig = records(project.versions).filter(v => v.kind === 'rig' && date(v.at) <= at &&
    !reopened(project, 'rig-review', date(v.at) - 1, at) &&
    records(v.verdicts).filter(d => d.review === 'rig-review' && d.by !== 'agent' && date(d.at) <= at &&
      d.verdict !== 'provisional').at(-1)?.verdict === 'accepted').sort((a, b) => Number(b.n) - Number(a.n))[0];
  const draft = rig && draftFor(project, approval(project, 'parts-review', date(rig.at)), date(rig.at));
  return signoff && rig && draft && {kind: 'rig', rig_version: rig.n, signoff_at: signoff.at,
    config: object(rig.provenance).config, parts: draft.parts};
}

/** Resolve the same question-level plates for project and retained record readers. */
export function inspectSceneQuestion(project: RecordData, ctx: RecordData, set: InterviewSet,
  at: number, read: (ref: SetRef) => RecordData): {images: Image[]; hasParts: false; legacy: boolean} {
  const drafted = date(set.drafted_at);
  if (set.stage !== 'post-interview' || !Number.isFinite(at) || drafted > at ||
      reopened(project, set.stage, drafted, at)) return stale(set.id);
  let legacy = false;
  let scene: RecordData = {};
  for (const instant of [drafted, at]) {
    const selected = sceneAt(project, instant, read);
    if (!selected || !equal(selected.context, ctx)) return stale(set.id);
    if (!selected.current) {
      if (drafted >= Date.parse('2026-11-08T00:00:00Z')) return stale(set.id);
      legacy = true;
    }
    scene = selected.document;
  }
  const images = records(scene.plates).map(plate => ({
    ref: {path: plate.path as string, sha256: plate.sha256 as string}, name: plate.role as string, type: 'image/png',
  }));
  return {images, hasParts: false, legacy};
}

function inspectContext(root: string, project: RecordData, raw: RecordData, set: InterviewSet, at: number, fresh: boolean): {
  images: Image[]; hasParts: boolean; partsUnavailable?: boolean; legacy?: boolean;
} {
  const ctx = object(raw.context);
  if (ctx.kind === 'scene') {
    return inspectSceneQuestion(project, ctx, set, at, ref => jsonObject(boundBytes(root, ref)));
  }
  const drafted = date(set.drafted_at);
  if (!Number.isFinite(at) || drafted > at || reopened(project, set.stage, drafted, at)) return stale(set.id);
  const expected = contextAt(project, set.stage, drafted);
  const historicalInputs = !fresh && set.stage === 'interview';
  const matches = historicalInputs ? ctx.kind === 'inputs' && records(ctx.files).length > 0 &&
    records(ctx.files).every(file => records(object(expected).files).some(declared => equal(declared, file))) :
    equal(expected, ctx) && equal(contextAt(project, set.stage, at), ctx);
  if (!Number.isFinite(at) || drafted > at || !matches || reopened(project, set.stage, drafted, at)) return stale(set.id);
  const parts = object(ctx.parts);
  const fileRefs = records(ctx.kind === 'inputs' ? ctx.files : parts.files).map(binding);
  const extra = ctx.kind === 'parts' ? [ctx.structure, object(ctx.accepted_parts).evidence] : ctx.kind === 'rig' ? [ctx.config] : [];
  const images: Image[] = [];
  try {
    if (!fileRefs.length || new Set(fileRefs.map(ref => ref.path)).size !== fileRefs.length) throw new Error('Invalid inventory');
    let partsUnavailable = false;
    for (const ref of [...fileRefs, ...extra.map(binding)]) {
      try {boundBytes(root, ref);}
      catch (error) {
        if (fresh || !ref.path.startsWith('derived/drafts/') || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        partsUnavailable = true;
      }
    }
    if (partsUnavailable) return {images, hasParts:true, partsUnavailable};
    const add = (ref: SetRef, name: string) => {
      const type = ({'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml'} as Record<string, string>)[extname(ref.path).toLowerCase()];
      if (type) images.push({ref, name, type});
    };
    if (ctx.kind === 'inputs') {
      for (const ref of fileRefs) add(ref, ref.path.split('/').at(-1)!);
    } else {
      if (!literalPath(parts.path)) throw new Error('Invalid parts directory');
      const manifest = fileRefs.find(ref => ref.path === parts.path + '/parts.json');
      if (!manifest) throw new Error('Missing bound parts.json');
      for (const part of records(jsonObject(boundBytes(root, manifest)).parts)) {
        if (!text(part.name)) throw new Error('Invalid part name');
        const file = fileRefs.find(ref => ref.path === parts.path + '/parts/' + part.name + '.png');
        if (!file) throw new Error('Missing bound part image');
        add(file, part.name);
      }
    }
  } catch { return stale(set.id + ' context files'); }
  return {images, hasParts: ctx.kind !== 'inputs'};
}

function cloneJson(value: unknown): JobInterviewJson {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(cloneJson);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as RecordData)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, cloneJson(entry)]),
    );
  }
  return null;
}

function cloneJsonObject(value: RecordData): { readonly [key: string]: JobInterviewJson } {
  return cloneJson(value) as { readonly [key: string]: JobInterviewJson };
}

export function readProject(root: string, now = Date.now(), mode: 'standalone' | 'package' = 'standalone') {
  if (!Number.isFinite(now)) return invalid('Evaluation instant must be finite');
  const instant = new Date(now);
  if (!Number.isFinite(instant.getTime())) return invalid('Evaluation instant is outside the supported date range');
  const evaluatedAt = instant.toISOString();
  try {
    root = realpathSync(resolve(root));
    if (!lstatSync(root).isDirectory()) return invalid('Project root must be a directory');
  } catch {return invalid('Project root must be a readable directory');}
  let bytes: Buffer;
  let project: RecordData;
  try {
    bytes = readRegular(checkedPath(root, 'project.json'), 8 * 1024 * 1024);
    project = jsonObject(bytes);
  } catch {return invalid('project.json must be a readable regular JSON file');}
  if (project.schema !== 'rig-create/project@0') return invalid('Unsupported create project');
  const hash = digest(bytes);
  const interview = object(project.interview);
  const questions: InterviewQuestion[] = [];
  const historical: HistoricalInterview[] = [];
  const diagnostics: InterviewDiagnostic[] = [];
  const interviewRecords: JobInterviewRecord[] = [];
  const interviewDiagnostics: JobInterviewDiagnostic[] = [];
  const diagnose = (record: JobInterviewRecord, code: InterviewDiagnostic['code']) => {
    const {historical, wire} = interviewDiagnostic(code, record);
    diagnostics.push(historical);
    interviewDiagnostics.push(wire);
  };
  const recordDecision = (answer: RecordData | undefined, parent: JobInterviewRecord) => {
    const decision = interviewDecision(answer);
    if (!decision) return undefined;
    const record: JobInterviewRecord = {...parent, record: parent.record + '.agent_decision', timeKind: 'decision',
      at: decision.at, original: cloneJsonObject(decision.original)};
    interviewRecords.push(record);
    return decision.completed ? record : undefined;
  };
  let sceneAnswers = 0;
  const seen = new Map<string, string>();
  for (const [items, answerKey, allowed, collection] of [
    [interview.framing, 'answer', ['interview'], 'interview.framing'],
    [interview.waypoints, 'guide', optionStages.slice(0, 2), 'interview.waypoints'],
    [object(interview.post).items, 'guide', ['post-interview'], 'interview.post.items'],
  ] as const) {
    for (const [itemIndex, item] of records(items).entries()) {
      const itemPath = `${collection}[${itemIndex}]`;
      const current = object(item[answerKey]);
      const answers = [current, ...records(item.history)];
      for (const answer of answers) {
        if (typeof item.id === 'string' && typeof answer.verbatim === 'string' && answer.choice === undefined) {
          historical.push({question:item.id, verbatim:answer.verbatim,
            by:typeof answer.by === 'string' ? answer.by : undefined, at:typeof answer.at === 'string' ? answer.at : undefined});
        }
      }
      const entries = [
        ...(item.pending_options === undefined ? [] : [{ref: item.pending_options, answer: undefined, record: itemPath + '.pending_options'}]),
        ...answers.map((answer, index) => ({answer, record: index === 0 ? itemPath + '.' + answerKey : `${itemPath}.history[${index - 1}]`}))
          .filter(({answer}) => object(answer.choice).spec === 'rig-create/interview-choice@1')
          .map(({answer, record}) => ({ref: object(answer.choice).set, answer, record})),
      ];
      for (const entry of entries) {
        const ref = binding(entry.ref);
        const prior = seen.get(ref.sha256);
        if (prior !== undefined && prior !== ref.path) return invalid('A retained set hash has conflicting paths');
        seen.set(ref.sha256, ref.path);
        const editable = entry.answer === undefined;
        let raw: RecordData;
        let set: InterviewSet;
        try {
          raw = readSet(root, ref);
          const expectedStage = allowed.length === 1 ? allowed[0]! :
            ['rig_type','reference','seethrough','assemble'].includes(String(item.id)) ? 'interview' : 'rigging-interview';
          set = validateSet(raw, item.id, [expectedStage]);
        } catch (error) {
          if (editable) throw error;
          const answer = entry.answer!;
          const observedSet = observeRetainedSet(root, ref);
          const answerAt = typeof answer.at === 'string' ? answer.at : null;
          historical.push({question: String(item.id), verbatim: typeof answer.verbatim === 'string' ? answer.verbatim : '',
            by: typeof answer.by === 'string' ? answer.by : undefined, at: answerAt ?? undefined,
            ref, record: entry.record, answer});
          const record: JobInterviewRecord = {
            questionId: String(item.id),
            record: entry.record,
            setId: null,
            ref,
            observedSet,
            timeKind: 'answer',
            at: answerAt,
            original: cloneJsonObject(answer),
          };
          interviewRecords.push(record);
          diagnose(record, 'INTERVIEW_OPTIONS_STALE');
          const decision = recordDecision(answer, record);
          if (decision) diagnose(decision, 'INTERVIEW_OPTIONS_STALE');
          continue;
        }
        const packagePending = editable && mode === 'package';
        // Adoption and approval determine whether an interview can be answered.
        if (editable && !packagePending) {
          if ((set.stage === 'interview' || set.stage === 'rigging-interview') &&
              (object(interview.order).spec !== 'rig-create/stage-order@2' || !Number.isFinite(date(object(interview.order).choices_adopted_at)))) {
            throw new Error('INTERVIEW_CHOICE_REQUIRED: Adopt create choices before selecting');
          }
          if (approval(project, set.stage === 'interview' ? 'plan-approved' : set.stage, now)) return invalid('Question approval is still live');
        }
        if (!editable && object(raw.context).kind === 'scene') sceneAnswers++;
        const observedSet: SetRef = { path: ref.path, sha256: ref.sha256 };
        const evaluate = (at: number, record: JobInterviewRecord) => {
          try {
            const {legacy, ...context} = inspectContext(root, project, raw, set, at, editable);
            if (legacy) diagnose(record, 'INTERVIEW_OPTIONS_SCENE_LEGACY');
            return context;
          } catch (error) {
            if (editable || !(error instanceof Error) || !error.message.startsWith('INTERVIEW_OPTIONS_STALE:')) throw error;
            diagnose(record, 'INTERVIEW_OPTIONS_STALE');
            return {images: [], hasParts: false};
          }
        };
        const recordAt = editable ? evaluatedAt : typeof entry.answer?.at === 'string' ? entry.answer.at : null;
        const record: JobInterviewRecord = {
          questionId: String(item.id),
          record: entry.record,
          setId: set.id,
          ref,
          observedSet,
          timeKind: editable ? 'inspection' : 'answer',
          at: recordAt,
          original: editable ? null : cloneJsonObject(entry.answer!),
        };
        interviewRecords.push(record);
        const context = packagePending ? {images: [], hasParts: false} :
          evaluate(editable ? now : date(entry.answer?.at), record);
        const decision = recordDecision(entry.answer, record);
        if (decision) evaluate(date(decision.at), decision);
        questions.push({ref, set: packagePending ? interviewSetWithoutContext(set) : set,
          editable, answer: entry.answer, ...context});
      }
    }
  }
  const interviewDiagnosticsEnvelope: JobInterviewDiagnostics = {
    schema: 'rig-review/job-interview@1',
    project: { path: 'project.json', sha256: hash },
    evaluatedAt,
    records: interviewRecords,
    diagnostics: interviewDiagnostics,
  };
  return {
    root,
    hash,
    project,
    questions,
    historical,
    diagnostics,
    sceneAnswers,
    interview: interviewDiagnosticsEnvelope,
  };
}
