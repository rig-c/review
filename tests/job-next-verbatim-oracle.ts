import { expect } from 'bun:test';
import {
  JOB_ACT_SCHEMA,
  JOB_COMMENTS_ACT_SCHEMA,
  JOB_API_SCHEMA,
  type JobAct,
  type JobActSources,
  type JobActValues,
  type JobApiResponse,
  type JobEnabledActKind,
  type JobEvent,
  type JobHumanAuthority,
  type JobNextValue,
  type JobRigStill,
} from '../src/job-contract.ts';
import type {PartsIssue} from '../src/parts-comment.ts';

const EXPECTED_AUTHORITY: JobHumanAuthority = {
  actor: 'human',
  channel: 'review-ui',
  reviewer: { id: 'declared-owner', role: 'owner' },
};

interface ExpectedActOracleInput<Kind extends JobEnabledActKind = JobEnabledActKind> {
  readonly actId: string;
  readonly jobId: string;
  readonly askId: string;
  readonly publicationId: string;
  readonly kind: Kind;
  readonly authority: JobHumanAuthority;
  readonly source: JobActSources[Kind];
  readonly value: JobActValues[Kind];
  readonly still?: JobRigStill;
}

type NextSuccessEnvelope = Extract<JobApiResponse, { verb: 'next' }> & {
  readonly ok: true;
  readonly value: JobNextValue;
};

/**
 * Shared oracle for genuine semantic `next` responses and named in-memory mutants.
 * Validates the `next` envelope, event cursors, exact source/authority provenance,
 * and byte-for-byte reviewer-authored human words against original inputs.
 */
function assertNextVerbatimOracle(
  nextPayload: unknown,
  expectedJobId: string,
  expectedActs: readonly ExpectedActOracleInput[],
): NextSuccessEnvelope {
  expect(nextPayload).toBeDefined();
  expect(typeof nextPayload).toBe('object');
  const response = nextPayload as NextSuccessEnvelope;
  expect(response.schema).toBe(JOB_API_SCHEMA);
  expect(response.verb).toBe('next');
  expect(response.jobId).toBe(expectedJobId);
  expect(response.ok).toBe(true);
  expect(response.value.status).toBe('events');

  const actEvents = response.value.events.filter(
    (event): event is Extract<JobEvent, { readonly type: 'act' }> => event.type === 'act',
  );
  expect(actEvents).toHaveLength(expectedActs.length);
  expect(response.value.cursor).toBe(response.value.events.at(-1)?.cursor ?? null);

  for (const [index, expected] of expectedActs.entries()) {
    const event = actEvents[index]!;
    expect(event.jobId).toBe(expectedJobId);
    expect(typeof event.cursor).toBe('string');
    expect(event.cursor.length).toBeGreaterThan(0);

    const act: JobAct = event.act;
    const rig = expected.kind === 'review-verdict' &&
      (expected.value as {stage?: string}).stage === 'rig-review';
    // Image-review keeps its legacy schema.
    const comments =
      (expected.value as {stage?: string}).stage !== 'image-review';
    expect(act.schema).toBe(comments ? JOB_COMMENTS_ACT_SCHEMA : JOB_ACT_SCHEMA);
    if (rig) {
      const expectedStill = expected.still;
      expect(expectedStill).toBeDefined();
      expect((act as {still?: JobRigStill}).still).toEqual(expectedStill!);
    }
    expect(act.actId).toBe(expected.actId);
    expect(act.jobId).toBe(expected.jobId);
    expect(act.askId).toBe(expected.askId);
    expect(act.publicationId).toBe(expected.publicationId);
    expect(act.kind).toBe(expected.kind);
    expect(act.authority).toEqual(expected.authority);
    expect(act.source).toEqual(expected.source);
    expect(act.value).toEqual((comments ? writtenComments(expected) : expected.value) as never);
  }
  return response;
}

/** The submitted words and issues, spelled as the act@6 value the writer must emit. */
function writtenComments(expected: ExpectedActOracleInput): unknown {
  const {words, ...value} = expected.value as {words: string; issues?: readonly PartsIssue[]};
  const note = words?.trim() ? [{text: words}] : [];
  if (expected.kind === 'checkpoint') {
    const {checkpointId, planStepId} = value as unknown as {checkpointId: string; planStepId: string};
    return {...value, comments: words.trim() ? [{text: words, anchor: {checkpointId, planStepId}}] : []};
  }
  if (expected.kind === 'parts-verdict') {
    const {issues, ...rest} = value;
    return {...rest, comments: [...issues!.map(({summary, ...anchor}) => ({text: summary, anchor})), ...note]};
  }
  return {...value, comments: note};
}

interface NamedMutantCase {
  readonly name: string;
  readonly targetField: string;
  readonly originalWords: string;
  readonly mutatedWords: string;
  readonly mutate: (clonedNext: NextSuccessEnvelope) => void;
}

function assertPlantedMutantRejectedBySameOracle(
  genuineNext: NextSuccessEnvelope,
  expectedJobId: string,
  expectedActs: readonly ExpectedActOracleInput[],
  mutant: NamedMutantCase,
) {
  const mutatedNext = structuredClone(genuineNext);
  mutant.mutate(mutatedNext);

  let caughtError: unknown = null;
  try {
    assertNextVerbatimOracle(mutatedNext, expectedJobId, expectedActs);
  } catch (error) {
    caughtError = error;
  }

  if (caughtError === null) {
    throw new Error(`UNEXPECTED_GREEN_MUTANT_ESCAPED: ${mutant.name} (${mutant.targetField})`);
  }

  const message = caughtError instanceof Error ? caughtError.message : String(caughtError);
  const receipt = {
    status: 'EXPECTED_RED_PLANTED_MUTANT_DETECTED',
    mutant: mutant.name,
    targetField: mutant.targetField,
    originalWords: mutant.originalWords,
    mutatedWords: mutant.mutatedWords,
    rejectedBySameOracle: true,
    errorExcerpt: message.slice(0, 240),
  };
  console.log(JSON.stringify(receipt));
  expect(receipt.rejectedBySameOracle).toBe(true);
  expect(message.length).toBeGreaterThan(0);
  return receipt;
}

export {
  EXPECTED_AUTHORITY,
  assertNextVerbatimOracle,
  assertPlantedMutantRejectedBySameOracle,
  type ExpectedActOracleInput,
  type NamedMutantCase,
};
