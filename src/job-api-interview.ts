import {
  type JobErrorCode, type JobInterviewDiagnostic, type JobInterviewDiagnostics, type JobInterviewJson,
  type JobInterviewRecord,
} from './job-contract.ts';
import { JobError, jobId, jobText } from './job-validation.ts';
import { asCode, exactObject, maxRecordFiles, parseFileRow } from './job-api-common.ts';
import { parseProjectRecord } from './job-api-requests.ts';

function parseInterviewJson(value: unknown, code: JobErrorCode, depth = 0): JobInterviewJson {
  if (depth > 32) throw new JobError(code);
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new JobError(code);
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(entry => parseInterviewJson(entry, code, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, child]) => [
        key,
        parseInterviewJson(child, code, depth + 1),
      ]),
    );
  }
  throw new JobError(code);
}

function parseInterviewJsonObject(
  value: unknown,
  code: JobErrorCode,
): { readonly [key: string]: JobInterviewJson } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new JobError(code);
  }
  return parseInterviewJson(value, code) as { readonly [key: string]: JobInterviewJson };
}

export function parseJobInterviewDiagnostics(
  value: unknown,
  code: JobErrorCode = 'JOB_REQUEST_INVALID',
): JobInterviewDiagnostics | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const item = exactObject(
    value,
    ['schema', 'project', 'evaluatedAt', 'records', 'diagnostics'],
    code,
  );
  if (item.schema !== 'rig-review/job-interview@1') throw new JobError(code);
  const project = asCode(() => parseProjectRecord(item.project, code), code);
  const evaluatedAt = asCode(() => jobText(item.evaluatedAt), code);
  if (!Number.isFinite(Date.parse(evaluatedAt))) throw new JobError(code);
  if (!Array.isArray(item.records) || item.records.length > maxRecordFiles ||
      !Array.isArray(item.diagnostics) || item.diagnostics.length > maxRecordFiles) {
    throw new JobError(code);
  }
  const recordsByLocator = new Map<string, JobInterviewRecord>();
  const records: JobInterviewRecord[] = item.records.map(rawRow => {
    const row = exactObject(
      rawRow,
      ['questionId', 'record', 'setId', 'ref', 'observedSet', 'timeKind', 'at', 'original'],
      code,
    );
    const questionId = asCode(() => jobId(row.questionId), code);
    const record = asCode(() => jobText(row.record, 256), code);
    if (recordsByLocator.has(record)) throw new JobError(code);
    const setId = row.setId === null ? null : asCode(() => jobId(row.setId), code);
    const ref = parseFileRow(row.ref, code);
    const observedSet = row.observedSet === null ? null : parseFileRow(row.observedSet, code);
    if (row.timeKind !== 'inspection' && row.timeKind !== 'answer' && row.timeKind !== 'decision') {
      throw new JobError(code);
    }
    const timeKind = row.timeKind;
    const at = row.at === null ? null : asCode(() => jobText(row.at), code);
    if (timeKind === 'inspection') {
      if (at !== evaluatedAt || row.original !== null) throw new JobError(code);
      const parsed: JobInterviewRecord = { questionId, record, setId, ref, observedSet, timeKind, at, original: null };
      recordsByLocator.set(record, parsed);
      return parsed;
    }
    const original = parseInterviewJsonObject(row.original, code);
    if (timeKind === 'decision') {
      const completed = ['at', 'value', 'fragments'].some(key => Object.hasOwn(original, key));
      if (!completed && at !== null) throw new JobError(code);
    }
    const parsed: JobInterviewRecord = { questionId, record, setId, ref, observedSet, timeKind, at, original };
    recordsByLocator.set(record, parsed);
    return parsed;
  });
  const seenDiagnosticRecords = new Set<string>();
  const diagnostics: JobInterviewDiagnostic[] = item.diagnostics.map(rawDiag => {
    const diag = exactObject(rawDiag, ['record', 'at', 'code', 'severity'], code);
    const record = asCode(() => jobText(diag.record, 256), code);
    const at = diag.at === null ? null : asCode(() => jobText(diag.at), code);
    if (seenDiagnosticRecords.has(record)) throw new JobError(code);
    const matching = recordsByLocator.get(record);
    if (!matching || matching.at !== at) throw new JobError(code);
    if (matching.timeKind === 'decision' && matching.original &&
        !['at', 'value', 'fragments'].some(key => Object.hasOwn(matching.original!, key))) {
      throw new JobError(code);
    }
    seenDiagnosticRecords.add(record);
    if (diag.code === 'INTERVIEW_OPTIONS_STALE' && diag.severity === 'error') {
      return { record, at, code: 'INTERVIEW_OPTIONS_STALE', severity: 'error' };
    }
    if (diag.code === 'INTERVIEW_OPTIONS_SCENE_LEGACY' && diag.severity === 'warning') {
      return { record, at, code: 'INTERVIEW_OPTIONS_SCENE_LEGACY', severity: 'warning' };
    }
    throw new JobError(code);
  });
  return {
    schema: 'rig-review/job-interview@1',
    project,
    evaluatedAt,
    records,
    diagnostics,
  };
}
