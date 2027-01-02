import { extname } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import {boundBytes, literalPath, type SetRef} from './interview-project-files.ts';
import {binding, jsonObject, stale} from './interview-project-wire.ts';
import {coveringChange, date, object, records, sceneAt, text} from './interview-scene.ts';

export type RecordData = Record<string, unknown>;
interface Option {id: string; kind: 'value' | 'other' | 'auto'; label: string; effect: string; recommended: boolean; reason?: string; fragment?: unknown}
interface Ask {id: string; prompt: string; options: Option[]}
interface Constraint {asks: string[]; allowed: string[][]}
export interface InterviewSet {
  id: string; question: string; stage: string; drafted_by: string; drafted_at: string;
  asks: Ask[]; assembly: {rule: 'single' | 'concat' | 'merge'}; constraints?: Constraint[];
}
export interface InterviewImage {ref: SetRef; name: string; type: string}

const invalidOptions = (message: string): never => {throw new Error('INTERVIEW_OPTIONS_INVALID: ' + message);};
const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(v);
const IMAGE_MIME_TYPES = new Map<string, string>([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
]);
const reopened = coveringChange;

export const ownValue = (row: RecordData, key: string): unknown => (Object.hasOwn(row, key) ? row[key] : undefined);

export function isDenseArray(value: unknown): value is unknown[] {
  if (!Array.isArray(value)) return false;
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return true;
}

export function denseRecords(value: unknown): RecordData[] {
  if (!Array.isArray(value)) return [];
  return isDenseArray(value)
    ? records(value)
    : Array.from({length: value.length}, (_, index) => (Object.hasOwn(value, index) ? object(value[index]) : {}));
}

export function validateSet(raw: RecordData, question: unknown, allowedStages: string[]): InterviewSet {
  const rawAsks = ownValue(raw, 'asks');
  if (!isDenseArray(rawAsks) || !rawAsks.length) return invalidOptions('Invalid option set');
  const asks = rawAsks.map(object);
  const assembly = object(ownValue(raw, 'assembly'));
  const rule = ownValue(assembly, 'rule');
  const rawId = ownValue(raw, 'id');
  const rawStage = ownValue(raw, 'stage');
  if (ownValue(raw, 'schema') !== 'rig-create/interview-options@1' || !isId(rawId) ||
      ownValue(raw, 'question') !== question || !isId(question) ||
      !text(rawStage) || !allowedStages.includes(rawStage) || !text(ownValue(raw, 'drafted_by')) ||
      !Number.isFinite(date(ownValue(raw, 'drafted_at'))) ||
      new Set(asks.map(ask => ownValue(ask, 'id'))).size !== asks.length ||
      !text(rule) || !['single', 'concat', 'merge'].includes(rule) || (rule === 'single' && asks.length !== 1)) {
    return invalidOptions('Invalid option set');
  }
  for (const ask of asks) {
    const rawOptions = ownValue(ask, 'options');
    if (!isDenseArray(rawOptions)) return invalidOptions('Invalid ask or recommendation');
    const options = rawOptions.map(object);
    if (!isId(ownValue(ask, 'id')) || !text(ownValue(ask, 'prompt')) ||
        new Set(options.map(option => ownValue(option, 'id'))).size !== options.length ||
        options.filter(option => ownValue(option, 'kind') === 'value').length < 2 ||
        options.filter(option => ownValue(option, 'kind') === 'other').length !== 1 ||
        options.filter(option => ownValue(option, 'kind') === 'auto').length !== 1 ||
        options.filter(option => ownValue(option, 'recommended') === true).length !== 1) {
      return invalidOptions('Invalid ask or recommendation');
    }
    for (const option of options) {
      const kind = ownValue(option, 'kind');
      const recommended = ownValue(option, 'recommended');
      const hasFragment = Object.hasOwn(option, 'fragment');
      const fragment = ownValue(option, 'fragment');
      if (!isId(ownValue(option, 'id')) || !text(ownValue(option, 'label')) || !text(ownValue(option, 'effect')) ||
          typeof recommended !== 'boolean' || !text(kind) || !['value', 'other', 'auto'].includes(kind) ||
          (recommended && (kind !== 'value' || !text(ownValue(option, 'reason')))) ||
          (kind === 'value' ? !hasFragment ||
            (rule === 'concat' && !isDenseArray(fragment)) ||
            (rule === 'merge' && object(fragment) !== fragment) : hasFragment)) {
        return invalidOptions('Invalid option');
      }
    }
  }
  const constraints = ownValue(raw, 'constraints');
  if (constraints !== undefined) {
    if (!isDenseArray(constraints)) return invalidOptions('Invalid constraints');
    for (const rawConstraint of constraints) {
      const constraint = object(rawConstraint);
      const names = ownValue(constraint, 'asks');
      const allowed = ownValue(constraint, 'allowed');
      if (!isDenseArray(names) || !names.length || new Set(names).size !== names.length ||
          names.some(name => !asks.some(ask => ownValue(ask, 'id') === name)) ||
          !isDenseArray(allowed) || !allowed.length ||
          allowed.some(tuple => !isDenseArray(tuple) || tuple.length !== names.length ||
            tuple.some((value, index) => !denseRecords(ownValue(asks.find(ask => ownValue(ask, 'id') === names[index]) ?? {}, 'options'))
              .some(option => ownValue(option, 'id') === value && ownValue(option, 'kind') === 'value')))) {
        return invalidOptions('Invalid constraint tuple');
      }
    }
  }
  return raw as unknown as InterviewSet;
}

export function approval(project: RecordData, stage: string, at: number) {
  return denseRecords(ownValue(project, 'signoffs')).filter(s => ownValue(s, 'stage') === stage &&
    (ownValue(s, 'checkpoint') === null || ownValue(s, 'checkpoint') === undefined) &&
    text(ownValue(s, 'by')) && (ownValue(s, 'by') as string).toLowerCase() !== 'agent' &&
    date(ownValue(s, 'at')) <= at &&
    !reopened(project, stage, date(ownValue(s, 'at')) - 1, at))
    .reverse().sort((a, b) => date(ownValue(b, 'at')) - date(ownValue(a, 'at')))[0];
}

/** Draft correction follows the existing effective parts approval, including covering reopens. */
export function partsDraftEditable(project: RecordData, now = Date.now()): boolean {
  if (!project || typeof project !== 'object' || Array.isArray(project) || !Number.isFinite(now) ||
      !Object.hasOwn(project, 'stage') || (project.stage !== 'parts' && project.stage !== 'parts-review')) {
    return false;
  }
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
  const approvals = denseRecords(ownValue(project, 'signoffs')).filter(s => s.stage === 'parts-review' &&
    (s.checkpoint === null || s.checkpoint === undefined));
  const changes = [...denseRecords(ownValue(project, 'reopens')), ...denseRecords(ownValue(project, 'amendments')).map((entry): RecordData =>
    ({...entry, stage: object(entry.target).stage}))].filter(entry =>
    text(entry.stage) && ['interview', 'plan-approved', 'parts', 'parts-review'].includes(entry.stage));
  if ([...approvals, ...changes].some(entry => !Number.isFinite(date(entry.at)) || date(entry.at) > now)) return false;
  return !approval(project, 'parts-review', now);
}

function draftFor(project: RecordData, signoff: RecordData | undefined, at: number) {
  return denseRecords(ownValue(project, 'drafts')).find(draft => ownValue(draft, 'id') === signoff?.draft_id && date(ownValue(draft, 'at')) <= at);
}

function contextAt(project: RecordData, stage: string, at: number): unknown {
  if (stage === 'interview') return {kind: 'inputs', files: denseRecords(ownValue(project, 'inputs'))
    .filter(file => ownValue(file, 'at') === undefined || date(ownValue(file, 'at')) <= at).map(({path, sha256}) => ({path, sha256}))};
  if (stage === 'rigging-interview') {
    const signoff = approval(project, 'parts-review', at);
    const draft = draftFor(project, signoff, at);
    return signoff && draft && {kind: 'parts', accepted_parts: {signoff_at: signoff.at, evidence: signoff.evidence},
      structure: signoff.structure, draft_id: draft.id, parts: draft.parts};
  }
  const signoff = approval(project, 'rig-review', at);
  const rig = denseRecords(ownValue(project, 'versions')).filter(v => ownValue(v, 'kind') === 'rig' && date(ownValue(v, 'at')) <= at &&
    !reopened(project, 'rig-review', date(ownValue(v, 'at')) - 1, at) &&
    denseRecords(ownValue(v, 'verdicts')).filter(d => ownValue(d, 'review') === 'rig-review' && ownValue(d, 'by') !== 'agent' &&
      date(ownValue(d, 'at')) <= at && ownValue(d, 'verdict') !== 'provisional').at(-1)?.verdict === 'accepted')
    .sort((a, b) => Number(b.n) - Number(a.n))[0];
  const draft = rig && draftFor(project, approval(project, 'parts-review', date(ownValue(rig, 'at'))), date(ownValue(rig, 'at')));
  return signoff && rig && draft && {kind: 'rig', rig_version: rig.n, signoff_at: signoff.at,
    config: object(ownValue(rig, 'provenance')).config, parts: draft.parts};
}

/** Resolve the same question-level plates for project and retained record readers. */
export function inspectSceneQuestion(project: RecordData, ctx: RecordData, set: InterviewSet,
  at: number, read: (ref: SetRef) => RecordData): {images: InterviewImage[]; hasParts: false; legacy: boolean} {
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
  const rawPlates = ownValue(scene, 'plates');
  if (!isDenseArray(rawPlates)) return stale(set.id);
  const images = rawPlates.map(object).map(plate => ({
    ref: {path: plate.path as string, sha256: plate.sha256 as string}, name: plate.role as string, type: 'image/png',
  }));
  return {images, hasParts: false, legacy};
}

export function inspectContext(root: string, project: RecordData, raw: RecordData, set: InterviewSet, at: number, fresh: boolean): {
  images: InterviewImage[]; hasParts: boolean; partsUnavailable?: boolean; legacy?: boolean;
} {
  const ctx = object(ownValue(raw, 'context'));
  if (ownValue(ctx, 'kind') === 'scene') {
    return inspectSceneQuestion(project, ctx, set, at, ref => jsonObject(boundBytes(root, ref)));
  }
  const drafted = date(set.drafted_at);
  if (!Number.isFinite(at) || drafted > at || reopened(project, set.stage, drafted, at)) return stale(set.id);
  const expected = contextAt(project, set.stage, drafted);
  const historicalInputs = !fresh && set.stage === 'interview';
  const expectedFiles = denseRecords(ownValue(object(expected), 'files'));
  const rawCtxFiles = ownValue(ctx, 'files');
  const matches = historicalInputs ? ownValue(ctx, 'kind') === 'inputs' && isDenseArray(rawCtxFiles) &&
    rawCtxFiles.length > 0 && rawCtxFiles.map(object).every(file => expectedFiles.some(declared => equal(declared, file))) :
    equal(expected, ctx) && equal(contextAt(project, set.stage, at), ctx);
  if (!Number.isFinite(at) || drafted > at || !matches || reopened(project, set.stage, drafted, at)) return stale(set.id);
  const parts = object(ownValue(ctx, 'parts'));
  const rawInventory = ownValue(ctx, 'kind') === 'inputs' ? ownValue(ctx, 'files') : ownValue(parts, 'files');
  const extra = ownValue(ctx, 'kind') === 'parts' ? [ownValue(ctx, 'structure'), ownValue(object(ownValue(ctx, 'accepted_parts')), 'evidence')] :
    ownValue(ctx, 'kind') === 'rig' ? [ownValue(ctx, 'config')] : [];
  const images: InterviewImage[] = [];
  try {
    if (!isDenseArray(rawInventory) || !rawInventory.length) throw new Error('Invalid inventory');
    const fileRefs = rawInventory.map(binding);
    if (new Set(fileRefs.map(ref => ref.path)).size !== fileRefs.length) throw new Error('Invalid inventory');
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
      const type = IMAGE_MIME_TYPES.get(extname(ref.path).toLowerCase());
      if (type) images.push({ref, name, type});
    };
    if (ownValue(ctx, 'kind') === 'inputs') {
      for (const ref of fileRefs) add(ref, ref.path.split('/').at(-1)!);
    } else {
      const partsPath = ownValue(parts, 'path');
      if (!literalPath(partsPath)) throw new Error('Invalid parts directory');
      const manifest = fileRefs.find(ref => ref.path === partsPath + '/parts.json');
      if (!manifest) throw new Error('Missing bound parts.json');
      const rawParts = ownValue(jsonObject(boundBytes(root, manifest)), 'parts');
      if (!isDenseArray(rawParts)) throw new Error('Invalid parts manifest');
      const seenParts = new Set<string>();
      for (const entry of rawParts) {
        const part = object(entry);
        const name = ownValue(part, 'name');
        if (!text(name) || /[\\/\x00-\x1f\x7f]/.test(name) || name === '.' || name === '..' || seenParts.has(name)) {
          throw new Error('Invalid part name');
        }
        seenParts.add(name);
        const file = fileRefs.find(ref => ref.path === partsPath + '/parts/' + name + '.png');
        if (!file) throw new Error('Missing bound part image');
        add(file, name);
      }
    }
  } catch { return stale(set.id + ' context files'); }
  return {images, hasParts: ownValue(ctx, 'kind') !== 'inputs'};
}
