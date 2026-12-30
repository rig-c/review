/** Ephemeral owner metadata, projected by the daemon from the sealed project. */
export const JOB_PLAN_TEXT_SCHEMA = 'rig-review/job-plan-text@1' as const;
export const JOB_PLAN_TEXT_FIELDS = ['does', 'produces', 'bar', 'rests_on'] as const;
export type JobPlanTextField = typeof JOB_PLAN_TEXT_FIELDS[number];
export interface JobPlanTextStep {
  readonly id: string;
  readonly hash: string;
  does?: string;
  produces?: string;
  bar?: string;
  rests_on?: readonly string[];
  readonly issues: {field: JobPlanTextField; reason: 'absent' | 'invalid' | 'limit'}[];
}
export const JOB_PLAN_TEXT_UNAVAILABLE = [
  'PLAN_TEXT_RECORD_UNAVAILABLE', 'PLAN_TEXT_RECORD_UNSUPPORTED', 'PLAN_TEXT_STEPS_ABSENT',
  'PLAN_TEXT_STEPS_INVALID', 'PLAN_TEXT_MAPPING_UNAVAILABLE', 'PLAN_TEXT_LIMIT',
] as const;
type JobPlanGrounds = Readonly<Record<string, string | readonly string[]>>;

/** Count rendered rows so repeated references to multi-prompt waypoints share the existing field limit. */
export function planGroundsExceedLimit(ids: readonly string[], questions?: JobPlanGrounds): boolean {
  let rows = ids.length;
  for (const id of ids) {
    const question = questions && Object.hasOwn(questions, id) ? questions[id] : undefined;
    if (Array.isArray(question)) rows += question.length - 1;
    if (rows > 4096) return true;
  }
  return false;
}

export type JobPlanTextProjection = {
  readonly schema: typeof JOB_PLAN_TEXT_SCHEMA;
  readonly record: {readonly path: 'project.json'; readonly sha256: string};
  readonly status: 'projected';
  readonly steps: readonly JobPlanTextStep[];
  readonly questions?: JobPlanGrounds;
} | {
  readonly schema: typeof JOB_PLAN_TEXT_SCHEMA;
  readonly record: {readonly path: 'project.json'; readonly sha256: string} | null;
  readonly status: 'unavailable';
  readonly reason: typeof JOB_PLAN_TEXT_UNAVAILABLE[number];
};

/** Closed delivery grammar. Field contents have the normal daemon's authority. */
export function parseJobPlanTextProjection(value: unknown): JobPlanTextProjection {
  const fail = (): never => {throw new Error('PLAN_TEXT_METADATA_INVALID');};
  // JSON dictionaries may have a null prototype, but never a custom prototype supplying wire fields.
  const dictionary = (input: unknown): input is Record<string, unknown> =>
    input !== null && typeof input === 'object' && !Array.isArray(input) &&
    (Object.getPrototypeOf(input) === Object.prototype || Object.getPrototypeOf(input) === null);
  const object = (input: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!dictionary(input) ||
        Object.keys(input).some(key => !keys.includes(key))) return fail();
    return input;
  };
  const envelope = object(value, ['schema', 'record', 'status', 'steps', 'questions', 'reason']);
  if (envelope.schema !== JOB_PLAN_TEXT_SCHEMA || !Object.hasOwn(envelope, 'record') ||
      new TextEncoder().encode(JSON.stringify(value)).length > 512 * 1024) return fail();
  if (envelope.record !== null) {
    const record = object(envelope.record, ['path', 'sha256']);
    if (record.path !== 'project.json' || typeof record.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.sha256)) return fail();
  }
  if (envelope.status === 'unavailable') {
    if (Object.hasOwn(envelope, 'steps') || Object.hasOwn(envelope, 'questions') ||
        !(JOB_PLAN_TEXT_UNAVAILABLE as readonly unknown[]).includes(envelope.reason)) return fail();
    return value as JobPlanTextProjection;
  }
  if (envelope.status !== 'projected' || envelope.record === null || Object.hasOwn(envelope, 'reason') ||
      !Array.isArray(envelope.steps) || envelope.steps.length > 4096) return fail();
  const questions = Object.hasOwn(envelope, 'questions') ? envelope.questions : undefined;
  if (Object.hasOwn(envelope, 'questions')) {
    if (!dictionary(questions) ||
        Object.entries(questions).some(([id, text]) => id.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) ||
          !(typeof text === 'string' || Array.isArray(text) && text.length > 1 &&
            text.every(prompt => typeof prompt === 'string' && prompt.trim())))) return fail();
  }
  const ids = new Set<string>();
  for (const raw of envelope.steps) {
    const row = object(raw, ['id', 'hash', ...JOB_PLAN_TEXT_FIELDS, 'issues']);
    if (typeof row.id !== 'string' || row.id.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.id) ||
        ids.has(row.id) || typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.hash) || !Array.isArray(row.issues)) return fail();
    ids.add(row.id);
    const missing = JOB_PLAN_TEXT_FIELDS.filter(field => !Object.hasOwn(row, field));
    if (row.issues.length !== missing.length) return fail();
    row.issues.forEach((rawIssue, index) => {
      const issue = object(rawIssue, ['field', 'reason']);
      if (issue.field !== missing[index] || typeof issue.reason !== 'string' || !['absent', 'invalid', 'limit'].includes(issue.reason)) fail();
    });
    for (const field of JOB_PLAN_TEXT_FIELDS) {
      if (!Object.hasOwn(row, field)) continue;
      const content = row[field];
      if (field === 'rests_on') {
        if (!Array.isArray(content) || content.some(item => typeof item !== 'string') ||
            planGroundsExceedLimit(content, questions as JobPlanGrounds | undefined)) return fail();
      } else if (typeof content !== 'string') return fail();
    }
  }
  return value as JobPlanTextProjection;
}
