import {canonicalJson} from './canonical-json.ts';
import {MESH_EDIT_MAX_OPS, type Vec} from './mesh-edit.ts';
import {parseBustSpec} from './chest-landmarks.ts';
import {
  type JobChestLandmarkEdit, type JobChestLandmarkValue, type JobErrorCode, type JobMeshEdit,
  type JobMeshEditValue, type JobPublishedChestLandmark, type JobSha256,
} from './job-contract.ts';
import { JobError, jobSha, jobText } from './job-validation.ts';
import { asCode, commentsObject, exactObject, jobHash, jobInteger, requestDigest } from './job-api-common.ts';

export function meshEditDigest(edit: JobMeshEditValue): JobSha256 {
  return jobHash(canonicalJson(edit));
}

function meshNumber(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || Object.is(raw, -0)) throw new JobError('JOB_ACT_INVALID');
  return raw;
}

function meshPair(raw: unknown, parse: (value: unknown) => number): Vec {
  if (!Array.isArray(raw) || raw.length !== 2) throw new JobError('JOB_ACT_INVALID');
  return [parse(raw[0]), parse(raw[1])];
}

function roundedMeshPair(raw: unknown): void {
  const pair = meshPair(raw, meshNumber);
  // A multiply-round-divide pass can change an already rounded large double.
  if (pair.some(n => Number(n.toFixed(2)) !== n)) throw new JobError('JOB_ACT_INVALID');
}

const meshIndex = (raw: unknown): number => jobInteger(meshNumber(raw));

function validateMeshOp(raw: unknown): void {
  const op = (raw as {op?: unknown} | null)?.op;
  switch (op) {
    case 'move': {
      const move = commentsObject(raw, ['op', 'v', 'from', 'to']);
      meshIndex(move.v); meshPair(move.from, meshNumber); roundedMeshPair(move.to);
      break;
    }
    case 'add': {
      const add = commentsObject(raw, ['op', 'at'], ['onEdge']);
      roundedMeshPair(add.at);
      if (Object.hasOwn(add, 'onEdge')) meshPair(add.onEdge, meshIndex);
      break;
    }
    case 'remove':
      meshIndex(commentsObject(raw, ['op', 'v']).v);
      break;
    case 'edge':
    case 'unedge': {
      const edge = commentsObject(raw, ['op', 'a', 'b']);
      meshIndex(edge.a); meshIndex(edge.b);
      break;
    }
    default:
      throw new JobError('JOB_ACT_INVALID');
  }
}

function validateMeshEdit(raw: unknown): asserts raw is JobMeshEditValue {
  const edit = commentsObject(raw, ['slot', 'skin', 'attachment', 'basis', 'source', 'ops']);
  if (edit.basis !== 'setup' || [edit.slot, edit.skin, edit.attachment].some(name => typeof name !== 'string' || !name)) {
    throw new JobError('JOB_ACT_INVALID');
  }
  const source = commentsObject(edit.source, ['vertexCount', 'triangleCount', 'hullLength', 'hash', 'frame', 'positions']);
  const vertexCount = meshIndex(source.vertexCount);
  meshIndex(source.triangleCount); meshIndex(source.hullLength); jobSha(source.hash);
  const frame = commentsObject(source.frame, ['width', 'height']);
  if (meshNumber(frame.width) <= 0 || meshNumber(frame.height) <= 0 ||
      !Array.isArray(source.positions) || source.positions.length !== vertexCount) throw new JobError('JOB_ACT_INVALID');
  for (const position of source.positions) meshPair(position, meshNumber);
  if (!Array.isArray(edit.ops) || !edit.ops.length || edit.ops.length > MESH_EDIT_MAX_OPS) throw new JobError('JOB_ACT_INVALID');
  for (const op of edit.ops) validateMeshOp(op);
}

/** Structures and digests only. The retained model is the writer's source of topology and freshness. */
export function parseMeshEdits(raw: unknown): readonly JobMeshEdit[] {
  return asCode(() => {
    if (!Array.isArray(raw) || !raw.length) throw new JobError('JOB_ACT_INVALID');
    const seen = new Set<string>();
    let previousOrder: string | undefined;
    for (const item of raw) {
      const {edit, sha256} = commentsObject(item, ['edit', 'sha256']);
      validateMeshEdit(edit);
      const identity = [edit.skin, edit.slot, edit.attachment];
      const order = identity.join('/'), key = JSON.stringify(identity);
      if (seen.has(key) || (previousOrder !== undefined && order < previousOrder) || jobSha(sha256) !== meshEditDigest(edit)) {
        throw new JobError('JOB_ACT_INVALID');
      }
      seen.add(key);
      previousOrder = order;
    }
    return structuredClone(raw) as JobMeshEdit[];
  }, 'JOB_ACT_INVALID');
}

function parseChestLandmarkValue(raw: unknown, code: JobErrorCode): JobChestLandmarkValue;
function parseChestLandmarkValue(raw: unknown, code: JobErrorCode, published: true): JobPublishedChestLandmark;
function parseChestLandmarkValue(raw: unknown, code: JobErrorCode, published = false): JobChestLandmarkValue | JobPublishedChestLandmark {
  const value = exactObject(raw, ['slot', 'skin', 'attachment', 'basis', 'source', 'bust'], code);
  if (value.basis !== 'setup') throw new JobError(code);
  const source = exactObject(value.source, published ? ['hash', 'frame', 'configHash'] : ['hash', 'frame'], code);
  const frame = exactObject(source.frame, ['width', 'height'], code);
  const width = meshNumber(frame.width), height = meshNumber(frame.height);
  if (width <= 0 || height <= 0) throw new JobError(code);
  const bust = parseBustSpec(value.bust, 'bust', true);
  for (const point of [bust.apex_r, bust.apex_l, bust.cleavage]) {
    if (point && (point[0] < 0 || point[0] > width || point[1] < 0 || point[1] > height)) throw new JobError(code);
  }
  return {
    slot: jobText(value.slot), skin: jobText(value.skin), attachment: jobText(value.attachment), basis: 'setup',
    source: {hash: jobSha(source.hash), frame: {width, height}, ...(published ? {configHash: jobSha(source.configHash)} : {})}, bust,
  };
}

export function chestLandmarkIdentity(edit: JobChestLandmarkValue): string {
  return JSON.stringify([edit.skin, edit.slot, edit.attachment]);
}

/** The seed and act use the same bounds and identity order. The act wraps each row in a digest. */
function readChestLandmarkRows<Row>(raw: unknown, code: JobErrorCode,
  read: (item: unknown) => {edit: JobChestLandmarkValue; row: Row}): readonly Row[] {
  return asCode(() => {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > 4) throw new JobError(code);
    const seen = new Set<string>();
    let previousOrder: string | undefined;
    return Array.from(raw, item => {
      const {edit, row} = read(item);
      const key = chestLandmarkIdentity(edit), order = [edit.skin, edit.slot, edit.attachment].join('/');
      if (seen.has(key) || (previousOrder !== undefined && order < previousOrder)) throw new JobError(code);
      seen.add(key);
      previousOrder = order;
      return row;
    });
  }, code);
}

export function parsePublishedChestLandmarks(raw: unknown): readonly JobPublishedChestLandmark[] {
  return readChestLandmarkRows(raw, 'JOB_SOURCE_MISMATCH', item => {
    const edit = parseChestLandmarkValue(item, 'JOB_SOURCE_MISMATCH', true);
    return {edit, row: edit};
  });
}

export function parseChestLandmarkEdits(raw: unknown): readonly JobChestLandmarkEdit[] {
  return readChestLandmarkRows(raw, 'JOB_ACT_INVALID', item => {
    const {edit: value, sha256} = commentsObject(item, ['edit', 'sha256']);
    const edit = parseChestLandmarkValue(value, 'JOB_ACT_INVALID');
    if (jobSha(sha256) !== requestDigest(value)) throw new JobError('JOB_ACT_INVALID');
    return {edit, row: structuredClone(item) as unknown as JobChestLandmarkEdit};
  });
}
