import {
  JOB_RECORD_ACT_SCHEMA, JOB_RECORD_SIGNOFF_STAGES, type JobErrorCode, type JobHumanAuthority, type RecordAct,
  type RecordOptionSetBinding, type RecordOptionSetRef, type RecordSignoffStage, type RecordSource,
} from './job-contract.ts';
import { JobError, jobId, jobText } from './job-validation.ts';
import { asCode, exactObject, maxRecordFiles } from './job-api-common.ts';
import { optionSetRefs } from './job-api-requests.ts';
import { isRecordSource, parseRecordSource, validateRecordAskSubject } from './job-api-record.ts';

const maxActWords = 10_000;

export function parseHumanAuthority(value: unknown, code: JobErrorCode): JobHumanAuthority {
  const auth = exactObject(value, ['actor', 'channel', 'reviewer'], code);
  if (auth.actor !== 'human' || auth.channel !== 'review-ui') throw new JobError(code);
  const reviewer = exactObject(auth.reviewer, ['id', 'role'], code);
  if (typeof reviewer.id !== 'string' || !reviewer.id) throw new JobError(code);
  if (reviewer.role !== 'owner' && reviewer.role !== 'delegate') throw new JobError(code);
  return {
    actor: 'human',
    channel: 'review-ui',
    reviewer: { id: reviewer.id, role: reviewer.role },
  };
}

export function parseActWords(value: unknown, code: JobErrorCode): string {
  if (typeof value !== 'string' || value.length > maxActWords) throw new JobError(code);
  return value;
}

export function parsePicksSelections(raw: unknown, read = (value: unknown, keys: readonly string[]) => exactObject(value, keys, 'JOB_ACT_INVALID')) {
  if (!Array.isArray(raw) || raw.length > maxRecordFiles) throw new JobError('JOB_ACT_INVALID');
  return raw.map(rawSelection => {
    const entry = read(rawSelection, ['itemId', 'optionId', 'otherText']);
    const itemId = asCode(() => jobId(entry.itemId), 'JOB_ACT_INVALID');
    const optionId = asCode(() => jobId(entry.optionId), 'JOB_ACT_INVALID');
    const otherText = entry.otherText === null ? null : parseActWords(entry.otherText, 'JOB_ACT_INVALID');
    return { itemId, optionId, otherText };
  });
}

/** #1004: an act's source names that act's own set. At K >= 2 the singular `selection` (`questionId`/`setId`, with
 * `sets` kept), `optionSet` and `optionSetFile` are re-pointed to the act's `optionSets` row; `subjects`, `optionSets`
 * and `sourceHash` stay the publication's. One set is returned unchanged. */
export function recordActSource(source: RecordSource, set: RecordOptionSetRef): RecordSource {
  if (source.subject !== 'option-set' || !source.optionSets) return source;
  const row = source.optionSets.find(item => item.questionId === set.questionId && item.setId === set.setId);
  if (!row) throw new JobError('JOB_ACT_INVALID', `act set ${set.questionId}/${set.setId} is not published`);
  return {
    ...source,
    selection: { kind: 'option-set', questionId: row.questionId, setId: row.setId, sets: source.selection.sets! },
    optionSet: { id: row.optionSet.id, sha256: row.optionSet.sha256 },
    optionSetFile: { path: row.optionSetFile.path, sha256: row.optionSetFile.sha256 },
  };
}

/** The inverse for a received act at K >= 2: check that the per-act singular fields agree with the act's own
 * `optionSets` row, then put set 0 back so the publication source (and its `sourceHash`) can be re-derived. */
function publicationFormOfActSource(raw: unknown): { readonly raw: unknown; readonly set?: RecordOptionSetRef } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { raw };
  const item = raw as Record<string, unknown>;
  const selection = item.selection as Record<string, unknown> | null | undefined;
  const rows = item.optionSets;
  if (item.subject !== 'option-set' || !Array.isArray(rows) || rows.length < 2 || !selection || typeof selection !== 'object' ||
      typeof selection.questionId !== 'string' || typeof selection.setId !== 'string') return { raw };
  const set = { questionId: selection.questionId, setId: selection.setId };
  const named = `${set.questionId}/${set.setId}`;
  const row = rows.find(entry => entry && typeof entry === 'object' &&
    (entry as RecordOptionSetBinding).questionId === set.questionId && (entry as RecordOptionSetBinding).setId === set.setId) as
    RecordOptionSetBinding | undefined;
  if (!row) throw new JobError('JOB_ACT_INVALID', `act set ${named} is not published`);
  const optionSet = item.optionSet as { id?: unknown; sha256?: unknown } | null;
  const file = item.optionSetFile as { path?: unknown; sha256?: unknown } | null;
  if (!optionSet || optionSet.id !== set.setId || optionSet.sha256 !== row.optionSet?.sha256) {
    throw new JobError('JOB_ACT_INVALID', `act optionSet does not name set ${named}`);
  }
  if (!file || file.path !== row.optionSetFile?.path || file.sha256 !== row.optionSetFile?.sha256) {
    throw new JobError('JOB_ACT_INVALID', `act optionSetFile is not the file of set ${named}`);
  }
  // Restoring set 0 would otherwise discard unrecognized fields on the act's own bindings.
  exactObject(optionSet, ['id', 'sha256'], 'JOB_ACT_INVALID');
  exactObject(file, ['path', 'sha256'], 'JOB_ACT_INVALID');
  const first = exactObject(rows[0], ['questionId', 'setId', 'optionSet', 'optionSetFile'], 'JOB_ACT_INVALID');
  return {
    set,
    raw: { ...item, selection: { ...selection, questionId: first.questionId, setId: first.setId },
      optionSet: first.optionSet, optionSetFile: first.optionSetFile },
  };
}

export function parseRecordAct(value: unknown): RecordAct {
  const item = exactObject(
    value,
    ['schema', 'actId', 'jobId', 'askId', 'publicationId', 'kind', 'authority', 'at', 'source', 'value'],
    'JOB_ACT_INVALID',
  );
  if (item.schema !== JOB_RECORD_ACT_SCHEMA) throw new JobError('JOB_ACT_INVALID');
  const actId = asCode(() => jobId(item.actId), 'JOB_ACT_INVALID');
  const jobIdValue = asCode(() => jobId(item.jobId), 'JOB_ACT_INVALID');
  const askId = asCode(() => jobId(item.askId), 'JOB_ACT_INVALID');
  const publicationId = asCode(() => jobId(item.publicationId), 'JOB_ACT_INVALID');
  const authority = parseHumanAuthority(item.authority, 'JOB_ACT_INVALID');
  const at = asCode(() => jobText(item.at, 128), 'JOB_ACT_INVALID');
  if (Number.isNaN(Date.parse(at))) throw new JobError('JOB_ACT_INVALID');
  const received = publicationFormOfActSource(item.source);
  if (isRecordSource(received.raw) && Object.hasOwn(received.raw, 'directionReview')) throw new JobError('JOB_ACT_INVALID');
  const published = asCode(() => parseRecordSource(received.raw), 'JOB_ACT_INVALID');
  const source = received.set ? recordActSource(published, received.set) : published;

  switch (item.kind) {
    case 'interview-picks': {
      if (source.subject !== 'option-set') throw new JobError('JOB_ACT_INVALID');
      // #1048: `words` is optional and additive; it carries the comments with the same checker as checkpoint and signoff.
      const rawValue = exactObject(item.value, ['questionId', 'selections', 'note'], 'JOB_ACT_INVALID', ['words']);
      const questionId = asCode(() => jobId(rawValue.questionId), 'JOB_ACT_INVALID');
      if (received.set && questionId !== received.set.questionId) {
        throw new JobError('JOB_ACT_INVALID', `value.questionId ${questionId} is not the act set ${received.set.questionId}/${received.set.setId}`);
      }
      if (!optionSetRefs(source.selection).some(set => set.questionId === questionId)) {
        throw new JobError('JOB_ACT_INVALID');
      }
      const selections = parsePicksSelections(rawValue.selections);
      const note = parseActWords(rawValue.note, 'JOB_ACT_INVALID');
      const words = Object.hasOwn(rawValue, 'words') ? parseActWords(rawValue.words, 'JOB_ACT_INVALID') : undefined;
      return {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId,
        jobId: jobIdValue,
        askId,
        publicationId,
        kind: 'interview-picks',
        authority,
        at,
        source,
        value: words === undefined ? { questionId, selections, note } : { questionId, selections, note, words },
      };
    }
    case 'checkpoint': {
      if (source.subject !== 'plan' || source.plan.steps.length === 0) throw new JobError('JOB_ACT_INVALID');
      const rawValue = exactObject(item.value, ['checkpointId', 'planStepId', 'outcome', 'words'], 'JOB_ACT_INVALID');
      const checkpointId = asCode(() => jobId(rawValue.checkpointId), 'JOB_ACT_INVALID');
      const planStepId = asCode(() => jobId(rawValue.planStepId), 'JOB_ACT_INVALID');
      if (planStepId !== checkpointId) throw new JobError('JOB_ACT_INVALID');
      asCode(() => validateRecordAskSubject({ kind: 'checkpoint', checkpointId }, source), 'JOB_ACT_INVALID');
      if (rawValue.outcome !== 'pass' && rawValue.outcome !== 'fail') throw new JobError('JOB_ACT_INVALID');
      const words = parseActWords(rawValue.words, 'JOB_ACT_INVALID');
      return {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId,
        jobId: jobIdValue,
        askId,
        publicationId,
        kind: 'checkpoint',
        authority,
        at,
        source,
        value: { checkpointId, planStepId, outcome: rawValue.outcome, words },
      };
    }
    case 'signoff': {
      if (source.subject !== 'plan' || source.plan.steps.length === 0) throw new JobError('JOB_ACT_INVALID');
      const rawValue = exactObject(item.value, ['stage', 'decision', 'words'], 'JOB_ACT_INVALID');
      const stage = asCode(() => jobId(rawValue.stage), 'JOB_ACT_INVALID');
      if (!(JOB_RECORD_SIGNOFF_STAGES as readonly string[]).includes(stage) || rawValue.decision !== 'approved') {
        throw new JobError('JOB_ACT_INVALID');
      }
      asCode(() => validateRecordAskSubject({ kind: 'signoff', stage }, source), 'JOB_ACT_INVALID');
      const words = parseActWords(rawValue.words, 'JOB_ACT_INVALID');
      return {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId,
        jobId: jobIdValue,
        askId,
        publicationId,
        kind: 'signoff',
        authority,
        at,
        source,
        value: { stage: stage as RecordSignoffStage, decision: 'approved', words },
      };
    }
    case 'reopen': {
      if (source.subject !== 'plan') throw new JobError('JOB_ACT_INVALID');
      const rawValue = exactObject(item.value, ['stage', 'words'], 'JOB_ACT_INVALID');
      const stage = asCode(() => jobId(rawValue.stage), 'JOB_ACT_INVALID');
      asCode(() => validateRecordAskSubject({ kind: 'reopen', stage }, source), 'JOB_ACT_INVALID');
      const words = parseActWords(rawValue.words, 'JOB_ACT_INVALID');
      return {
        schema: JOB_RECORD_ACT_SCHEMA,
        actId,
        jobId: jobIdValue,
        askId,
        publicationId,
        kind: 'reopen',
        authority,
        at,
        source,
        value: { stage, words },
      };
    }
  }
  throw new JobError('JOB_ACT_INVALID');
}
