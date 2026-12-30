import { PARTS_VERDICT_SCHEMA, type PartsViewMode, type VerdictStatus, type HashedFile, type LegacyVerdictSchema, type LegacyVerdictStatus, type PartOutcome, type PartsViewPackage } from './parts-view-types.ts';
import { verdictSource, sourceSha256 } from './parts-view-source.ts';
import { type PartsIssue, parsePartsIssue, assertPartsIssueBinding } from './parts-comment.ts';
import { type PartsCommentsVerdict, PARTS_COMMENTS_VERDICT_SCHEMA } from './job-contract.ts';
import { commentsObject, jobSha, jobInteger, parseComments } from './job-api.ts';
import { record } from './value-checks.ts';
import { refuse } from './correction-handoff.ts';

export interface PartsVerdict {
  schema: typeof PARTS_VERDICT_SCHEMA;
  mode: PartsViewMode;
  tool: { name: '@rig-c/review'; version: string };
  source: ReturnType<typeof verdictSource>;
  status: VerdictStatus;
  issues: PartsIssue[];
  updatedAt: string;
  by?: string;
}

/** The standalone comments envelope is a decoder until the consumer activation receipt. */
export function parseCommentsPartsVerdict(value: unknown): PartsCommentsVerdict {
  const raw = commentsObject(value, ['schema', 'mode', 'tool', 'source', 'status', 'comments', 'updatedAt'], ['by']);
  if (raw.schema !== PARTS_COMMENTS_VERDICT_SCHEMA || typeof raw.mode !== 'string' || !['parts', 'atlas'].includes(raw.mode) ||
      typeof raw.status !== 'string' || !['approved', 'changes-requested'].includes(raw.status)) throw new Error('JOB_ACT_INVALID');
  const tool = commentsObject(raw.tool, ['name', 'version']);
  if (tool.name !== '@rig-c/review' || typeof tool.version !== 'string' || !tool.version) throw new Error('JOB_ACT_INVALID');
  const source = commentsObject(raw.source, ['sha256', 'files', 'flags']);
  jobSha(source.sha256);
  if (!Array.isArray(source.files) || !source.files.length || !Array.isArray(source.flags)) throw new Error('JOB_ACT_INVALID');
  for (const file of source.files) {
    const row = commentsObject(file, ['path', 'sha256', 'bytes']);
    if (typeof row.path !== 'string' || !row.path) throw new Error('JOB_ACT_INVALID');
    jobSha(row.sha256); jobInteger(row.bytes);
  }
  for (const file of source.flags) {
    const row = commentsObject(file, ['path', 'sha256']);
    if (typeof row.path !== 'string' || !row.path) throw new Error('JOB_ACT_INVALID');
    jobSha(row.sha256);
  }
  if (sourceSha256(source.files as HashedFile[]) !== source.sha256) throw new Error('JOB_ACT_INVALID');
  if (typeof raw.updatedAt !== 'string' || !Number.isFinite(Date.parse(raw.updatedAt)) ||
      'by' in raw && (typeof raw.by !== 'string' || !raw.by)) throw new Error('JOB_ACT_INVALID');
  const comments = parseComments(raw.comments, source.sha256 as string);
  const issues = comments.filter(comment => comment.anchor && 'schema' in comment.anchor).length;
  if (comments.some(comment => comment.anchor && !('schema' in comment.anchor)) ||
      (raw.status === 'approved') !== (issues === 0)) throw new Error('JOB_ACT_INVALID');
  return {...structuredClone(raw), comments} as unknown as PartsCommentsVerdict;
}

export interface LegacyPartsVerdictView {
  schema: LegacyVerdictSchema;
  status: LegacyVerdictStatus;
  readOnly: true;
  code: 'PARTS_VERDICT_LEGACY_FORMAT';
  flaggedCount: number;
  flaggedParts: { name: string; note: string }[];
  issues: PartsIssue[];
  by?: string;
}

export interface LegacyPartsVerdictRecord {
  schema: LegacyVerdictSchema;
  mode: PartsViewMode;
  tool: { name: '@rig-c/review'; version: string };
  source: ReturnType<typeof verdictSource>;
  status: LegacyVerdictStatus;
  parts: Record<string, { outcome: PartOutcome; note: string; flags: string[]; mesh?: { outcome: PartOutcome; note: string; flags: string[] } }>;
  comments?: import('./parts-comment.ts').PartsComment[];
  issues: PartsIssue[];
  updatedAt: string;
  by?: string;
}

/** What the page submits: the status and pointed issues. */
export interface VerdictSubmission { status: VerdictStatus; issues: PartsIssue[] }

/** The distinct names, in item order (atlas sequence frames share a name). */
export const itemNames = (pkg: Pick<PartsViewPackage, 'items'>): string[] => [...new Set(pkg.items.map(i => i.name))];

/** Builds the verdict document, or refuses by name. Pure but for the clock. */
export function buildVerdict(
  pkg: Pick<PartsViewPackage, 'mode' | 'items' | 'flags' | 'files' | 'flagFiles' | 'verdictPath' | 'imagePaths' | 'painting' | 'paintingInRig'>,
  input: unknown,
  version: string,
  now = new Date(),
  by?: string,
): PartsVerdict {
  const body = record(input);
  if (!body || body.parts !== undefined || body.comments !== undefined) {
    return refuse('PARTS_VERDICT_INVALID', 'expected { status, issues }');
  }
  const status = body.status;
  if (status !== 'approved' && status !== 'changes-requested') {
    return refuse('PARTS_VERDICT_INVALID', 'status is approved or changes-requested');
  }
  const issues = body.issues;
  if (!Array.isArray(issues) || issues.length > 1000) {
    return refuse('PARTS_COMMENT_LIMIT', 'issues must be an array of at most 1000 entries');
  }
  if (status === 'approved' && issues.length > 0) {
    return refuse('PARTS_VERDICT_NOT_CLEAN', `approved needs zero issues; ${issues.length} present`);
  }
  if (status === 'changes-requested' && issues.length === 0) {
    return refuse('PARTS_VERDICT_NOTHING_FLAGGED', 'changes-requested needs at least one issue');
  }
  if (by !== undefined && (typeof by !== 'string' || !by.trim())) {
    return refuse('PARTS_VERDICT_INVALID', 'reviewer name must be nonblank');
  }
  const itemMap = new Map(
    pkg.items.map(i => [i.name, { ...i, imageHash: pkg.files.find(f => f.abs === pkg.imagePaths[i.index])?.sha256 ?? '' }]),
  );
  const sourceHash = verdictSource(pkg).sha256;
  const ids = new Set<string>();
  const parsedIssues: PartsIssue[] = [];
  for (const raw of issues as unknown[]) {
    const c = parsePartsIssue(raw, true, false);
    if (c.view.comparison?.mode === 'overlay' && !pkg.painting) {
      refuse('PARTS_COMPARISON_UNAVAILABLE', 'original painting required');
    }
    if (c.view.comparison?.mode === 'difference') {
      if (c.view.comparison.operand === 'previous-draft') {
        refuse('PARTS_DIFFERENCE_UNAVAILABLE', 'bound previous draft required');
      }
      if (!pkg.paintingInRig) refuse('PARTS_DIFFERENCE_UNAVAILABLE', 'declared painting_in_rig required');
    }
    if (pkg.mode !== 'parts') {
      refuse('PARTS_COMMENT_UNAVAILABLE', 'original part required');
    }
    if (ids.has(c.id)) {
      refuse('PARTS_COMMENT_DUPLICATE', 'duplicate issue id');
    }
    ids.add(c.id);
    assertPartsIssueBinding(c, itemMap, sourceHash);
    parsedIssues.push(c);
  }
  return {
    schema: PARTS_VERDICT_SCHEMA,
    mode: pkg.mode,
    tool: { name: '@rig-c/review', version },
    source: verdictSource(pkg),
    status,
    issues: parsedIssues,
    updatedAt: now.toISOString(),
    ...(by !== undefined ? { by } : {}),
  };
}
