import { type PartsViewPackage, LEGACY_VERDICT_SCHEMAS, PARTS_VERDICT_SCHEMA } from './parts-view-types.ts';
import { type PartsVerdict, type LegacyPartsVerdictView, type LegacyPartsVerdictRecord, parseCommentsPartsVerdict, buildVerdict } from './parts-view-verdict.ts';
import { type PartsCommentsVerdict, PARTS_COMMENTS_VERDICT_SCHEMA } from './job-contract.ts';
import { readFile } from 'node:fs/promises';
import { record } from './value-checks.ts';
import { verdictSource, assertPartsUnchanged } from './parts-view-source.ts';
import { createHash } from 'node:crypto';
import { refuse } from './correction-handoff.ts';
import { decodeLegacyVerdict } from './parts-view-legacy.ts';
import { validateStoredPartsComment } from './parts-comment-crops.ts';
import { jsonBlock } from './feedback-export.ts';
import { exportPartsVerdict } from './parts-view-export.ts';

/** Why a saved verdict is not offered: made on other part files, or on the same files with other producer flags. */
export type VerdictStale = 'files' | 'flags' | null;

/**
 * The saved verdict, when it was made on exactly these files and these producer flags. create gates on
 * `source.sha256` alone; the page also requires `source.flags`, so a reviewer never sees a sign-off over flags they
 * were not shown.
 */
async function readVerdictSnapshot(pkg: PartsViewPackage, forExport = false): Promise<{
  verdict: PartsVerdict | null;
  stale: VerdictStale;
  legacy: LegacyPartsVerdictView | null;
  legacyRecord: LegacyPartsVerdictRecord | null;
  by: string | null;
  savedFileSha256: string | null;
  commentsRecord?: PartsCommentsVerdict;
}> {
  let raw: unknown;
  const unavailable = { verdict: null, legacy: null, legacyRecord: null, by: null, savedFileSha256: null };
  let bytes: Buffer;
  try {
    bytes = await readFile(pkg.verdictPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...unavailable, stale: null };
    }
    throw new Error('PARTS_VERDICT_READ: saved verdict cannot be read');
  }
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw new Error('PARTS_VERDICT_INVALID: saved verdict is not valid JSON');
  }
  const v = record(raw);
  const source = record(v?.source);
  const now = verdictSource(pkg);
  if (forExport && v?.schema === PARTS_COMMENTS_VERDICT_SCHEMA) {
    let commentsRecord: PartsCommentsVerdict;
    try { commentsRecord = parseCommentsPartsVerdict(raw); }
    catch (cause) { throw new Error('PARTS_VERDICT_INVALID: saved comments verdict is invalid', {cause}); }
    if (commentsRecord.mode !== pkg.mode || commentsRecord.source.sha256 !== now.sha256)
      return {...unavailable, stale: 'files'};
    if (JSON.stringify(commentsRecord.source.flags) !== JSON.stringify(now.flags))
      return {...unavailable, stale: 'flags'};
    return {...unavailable, stale: null, commentsRecord, by: commentsRecord.by ?? null, savedFileSha256: createHash('sha256').update(bytes).digest('hex')};
  }
  const isLegacy = Boolean(v && (LEGACY_VERDICT_SCHEMAS as readonly string[]).includes(String(v.schema)));
  if (!v || (v.schema !== PARTS_VERDICT_SCHEMA && !isLegacy) || typeof source?.sha256 !== 'string') {
    throw new Error('PARTS_VERDICT_INVALID: saved verdict schema or binding is invalid');
  }
  let by: string | null = null;
  if (v.schema === 'rig-review-parts-verdict/3' || (v.schema === PARTS_VERDICT_SCHEMA && v.by !== undefined)) {
    if (typeof v.by !== 'string' || !v.by.trim()) {
      refuse('PARTS_VERDICT_INVALID', 'saved reviewer name must be nonblank');
    }
    by = v.by as string;
  }
  if (v.mode !== pkg.mode || source.sha256 !== now.sha256) {
    return { ...unavailable, stale: 'files' };
  }
  if (JSON.stringify(source.flags) !== JSON.stringify(now.flags)) {
    return { ...unavailable, stale: 'flags' };
  }
  const date = new Date(String(v.updatedAt));
  if (!Number.isFinite(date.getTime())) {
    throw new Error('PARTS_VERDICT_INVALID: saved verdict date is invalid');
  }
  const savedFileSha256 = createHash('sha256').update(bytes).digest('hex');
  const version = String(record(v.tool)?.version ?? '');
  if (isLegacy) {
    const decoded = await decodeLegacyVerdict(pkg, v, version, date, by);
    return { ...decoded, stale: null, by, savedFileSha256 };
  }
  const normalized = buildVerdict(pkg, v, version, date, by ?? undefined);
  for (const c of normalized.issues) {
    await validateStoredPartsComment(pkg, c, false);
  }
  return { verdict: normalized, stale: null, legacy: null, legacyRecord: null, by, savedFileSha256 };
}

/** Explicitly project the shared response so retrieval metadata cannot escape through joined wrappers. */
export async function readVerdict(
  pkg: PartsViewPackage,
): Promise<{ verdict: PartsVerdict | null; stale: VerdictStale; legacy?: LegacyPartsVerdictView }> {
  const { verdict, stale, legacy } = await readVerdictSnapshot(pkg);
  return legacy ? { verdict, stale, legacy } : { verdict, stale };
}

/** Validated current or legacy verdict record for CLI read and correction projection paths. */
export async function readPartsVerdictForCli(
  pkg: PartsViewPackage,
): Promise<PartsVerdict | LegacyPartsVerdictRecord | null> {
  const saved = await readVerdictSnapshot(pkg);
  return saved.verdict ?? saved.legacyRecord;
}

/** CLI exports can still show local comments in the absence of a saved verdict. */
export async function readPartsVerdictExport(pkg: PartsViewPackage, format: 'json' | 'issue'): Promise<string | null> {
  const saved = await readVerdictSnapshot(pkg, true);
  const target = saved.verdict ?? saved.legacyRecord ?? saved.commentsRecord;
  if (!target) return null;
  if (format === 'issue') return target.schema === PARTS_COMMENTS_VERDICT_SCHEMA
    ? '# Parts review\n\n' + jsonBlock(target) + '\n'
    : exportPartsVerdict(target, 'issue');
  await assertPartsUnchanged(pkg);
  return (
    JSON.stringify(
      {
        ...(target.schema === PARTS_COMMENTS_VERDICT_SCHEMA ? target : JSON.parse(exportPartsVerdict(target, 'json'))),
        by: saved.by,
        savedFileSha256: saved.savedFileSha256,
      },
      null,
      2,
    ) + '\n'
  );
}
