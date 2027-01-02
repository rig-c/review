import { parseRecordPublishedContext } from './job-api-record-context.ts';
import { buildRecordSource, parseRecordSource } from './job-api-record.ts';
import type {
  JobFileIdentity, OptionContext, PlanContext, ProjectRecord,
  RecordPublicationReader, RecordPublishedContext, RecordReaderInput, RecordResult, RecordSource,
} from './job-contract.ts';
import { JobError } from './job-validation.ts';

const UNAVAILABLE_TOKENS = new Set([
  'CREATE_PUBLICATION_CONTRACT_UNAVAILABLE',
  'CREATE_PLAN_PUBLICATION_CONTRACT_UNAVAILABLE',
]);

const INCOMPLETE_TOKENS = new Set([
  'JOB_RECORD_CLOSURE_INCOMPLETE',
  'JOB_RECORD_PARTS_MISMATCH',
  'JOB_RECORD_PARTS_LOCK_MISSING',
]);

function extractReaderToken(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const candidate = error as { readonly code?: unknown; readonly message?: unknown };
  for (const raw of [candidate.code, candidate.message]) {
    if (typeof raw === 'string' && (UNAVAILABLE_TOKENS.has(raw) || INCOMPLETE_TOKENS.has(raw))) {
      return raw;
    }
  }
  return null;
}

function mapRecordReaderError(error: unknown, phase: 'publish' | 'ask' | 'finalize'): JobError {
  const token = extractReaderToken(error);
  if (token && UNAVAILABLE_TOKENS.has(token)) {
    return new JobError('JOB_SOURCE_UNRETAINABLE', token);
  }
  const refusalCode = phase === 'finalize' ? 'JOB_ACT_SOURCE_STALE' : 'JOB_RECORD_INCOMPLETE';
  if (token && INCOMPLETE_TOKENS.has(token)) {
    return new JobError(refusalCode, token);
  }
  return new JobError(refusalCode);
}

export async function readRecordPublishedPhase(
  readRecordPublished: RecordPublicationReader,
  input: RecordReaderInput,
  phase: 'publish' | 'ask' | 'finalize',
  assertCurrentBeforeGenericRefusal?: () => void,
): Promise<RecordPublishedContext> {
  let raw: unknown;
  try {
    const requestBase = {
      root: input.root,
      record: input.record,
      phase: input.phase,
      ...(input.parts !== undefined ? { parts: input.parts } : {}),
    };
    raw = input.result.kind === 'option-set'
      ? await readRecordPublished({ ...requestBase, result: input.result })
      : await readRecordPublished({ ...requestBase, result: input.result });
  } catch (error) {
    if (extractReaderToken(error) === null) {
      assertCurrentBeforeGenericRefusal?.();
    }
    throw mapRecordReaderError(error, phase);
  }
  return parseRecordPublishedContext(raw, input.result, input.record);
}

export function buildValidatedRecordSource(
  record: ProjectRecord,
  result: RecordResult,
  context: RecordPublishedContext,
  decoded: {
    readonly optionSetFile: JobFileIdentity | null;
    readonly optionSetFiles?: readonly JobFileIdentity[];
  },
): RecordSource {
  return parseRecordSource(
    result.kind === 'option-set'
      ? buildRecordSource({
          record,
          selection: result,
          context: context as OptionContext,
          optionSetFile: decoded.optionSetFile!,
          ...(decoded.optionSetFiles ? { optionSetFiles: decoded.optionSetFiles } : {}),
        })
      : buildRecordSource({
          record,
          selection: result,
          context: context as PlanContext,
          optionSetFile: null,
        }),
  );
}
