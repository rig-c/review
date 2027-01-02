import { lstatSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import {checkedPath, digest, observeRetainedSet, readRegular, type SetRef} from './interview-project-files.ts';
import {interviewDecision, interviewDiagnostic, type InterviewDiagnostic} from './interview-project-diagnostics.ts';
import {
  approval,
  denseRecords,
  inspectContext,
  isDenseArray,
  ownValue,
  validateSet,
  type InterviewImage,
  type InterviewSet,
  type RecordData,
} from './interview-project-rules.ts';
import {binding, invalid, jsonObject, readSet} from './interview-project-wire.ts';
import {date, object} from './interview-scene.ts';
import type {
  JobInterviewDiagnostic,
  JobInterviewDiagnostics,
  JobInterviewJson,
  JobInterviewRecord,
} from './job-contract.ts';

export {boundBytes, checkedPath, digest, literalPath, readRegular, type SetRef} from './interview-project-files.ts';
export {inspectSceneQuestion, partsDraftEditable, type InterviewSet} from './interview-project-rules.ts';
export {invalid, jsonObject} from './interview-project-wire.ts';
export {object} from './interview-scene.ts';

export function interviewSetWithoutContext(set: InterviewSet): InterviewSet {
  const projected: InterviewSet & {context?: unknown} = {...set};
  delete projected.context;
  return projected;
}
interface HistoricalInterview {
  question: string; verbatim: string; by?: string; at?: string;
  ref?: SetRef; record?: string; answer?: RecordData;
}
export interface InterviewQuestion {ref: SetRef; set: InterviewSet; editable: boolean; images: InterviewImage[]; hasParts: boolean; partsUnavailable?: boolean; scenePicture?: true; missingPicture?: 'rig' | 'scene'; answer?: RecordData}
const optionStages = ['interview', 'rigging-interview', 'post-interview'];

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
  const interview = object(ownValue(project, 'interview'));
  const post = object(ownValue(interview, 'post'));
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
    [ownValue(interview, 'framing'), 'answer', ['interview'], 'interview.framing'],
    [ownValue(interview, 'waypoints'), 'guide', optionStages.slice(0, 2), 'interview.waypoints'],
    [ownValue(post, 'items'), 'guide', ['post-interview'], 'interview.post.items'],
  ] as const) {
    if (Array.isArray(items) && !isDenseArray(items)) return invalid('Interview collection must not be sparse');
    for (const [itemIndex, item] of denseRecords(items).entries()) {
      const itemPath = `${collection}[${itemIndex}]`;
      const itemId = ownValue(item, 'id');
      const current = object(ownValue(item, answerKey));
      const rawHistory = ownValue(item, 'history');
      if (Array.isArray(rawHistory) && !isDenseArray(rawHistory)) return invalid('Interview history must not be sparse');
      const answers = [current, ...denseRecords(rawHistory)];
      for (const answer of answers) {
        if (typeof itemId === 'string' && typeof ownValue(answer, 'verbatim') === 'string' && ownValue(answer, 'choice') === undefined) {
          historical.push({question:itemId, verbatim:ownValue(answer, 'verbatim') as string,
            by:typeof ownValue(answer, 'by') === 'string' ? ownValue(answer, 'by') as string : undefined,
            at:typeof ownValue(answer, 'at') === 'string' ? ownValue(answer, 'at') as string : undefined});
        }
      }
      const pendingOptions = ownValue(item, 'pending_options');
      const entries = [
        ...(pendingOptions === undefined ? [] : [{ref: pendingOptions, answer: undefined, record: itemPath + '.pending_options'}]),
        ...answers.map((answer, index) => ({answer, record: index === 0 ? itemPath + '.' + answerKey : `${itemPath}.history[${index - 1}]`}))
          .filter(({answer}) => ownValue(object(ownValue(answer, 'choice')), 'spec') === 'rig-create/interview-choice@1')
          .map(({answer, record}) => ({ref: ownValue(object(ownValue(answer, 'choice')), 'set'), answer, record})),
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
            ['rig_type','reference','seethrough','assemble'].includes(String(itemId)) ? 'interview' : 'rigging-interview';
          set = validateSet(raw, itemId, [expectedStage]);
        } catch (error) {
          if (editable) throw error;
          const answer = entry.answer!;
          const observedSet = observeRetainedSet(root, ref);
          const answerAt = typeof ownValue(answer, 'at') === 'string' ? ownValue(answer, 'at') as string : null;
          historical.push({question: String(itemId), verbatim: typeof ownValue(answer, 'verbatim') === 'string' ? ownValue(answer, 'verbatim') as string : '',
            by: typeof ownValue(answer, 'by') === 'string' ? ownValue(answer, 'by') as string : undefined, at: answerAt ?? undefined,
            ref, record: entry.record, answer});
          const record: JobInterviewRecord = {
            questionId: String(itemId),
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
          const order = object(ownValue(interview, 'order'));
          if ((set.stage === 'interview' || set.stage === 'rigging-interview') &&
              (ownValue(order, 'spec') !== 'rig-create/stage-order@2' || !Number.isFinite(date(ownValue(order, 'choices_adopted_at'))))) {
            throw new Error('INTERVIEW_CHOICE_REQUIRED: Adopt create choices before selecting');
          }
          if (approval(project, set.stage === 'interview' ? 'plan-approved' : set.stage, now)) return invalid('Question approval is still live');
        }
        if (!editable && ownValue(object(ownValue(raw, 'context')), 'kind') === 'scene') sceneAnswers++;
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
        const recordAt = editable ? evaluatedAt : typeof ownValue(entry.answer!, 'at') === 'string' ? ownValue(entry.answer!, 'at') as string : null;
        const record: JobInterviewRecord = {
          questionId: String(itemId),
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
          evaluate(editable ? now : date(ownValue(entry.answer!, 'at')), record);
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
