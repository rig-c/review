import { join, posix, relative } from 'node:path';
import { checkedPath, jsonObject, type InterviewQuestion } from './interview-project.ts';
import { acceptedRigReview } from './interview-scene.ts';
import { isRigDraftVerdictSource } from './job-api-comments-act.ts';
import { jobObject } from './job-api-common.ts';
import {
  JOB_PLAN_TEXT_FIELDS, JOB_PLAN_TEXT_SCHEMA, planGroundsExceedLimit, type JobPlanTextProjection,
  type JobPlanTextStep,
} from './job-contract.ts';
import { JobError, jobPath, jobSha } from './job-validation.ts';
import { BUILD_MODEL_PATH, loadJobReview, loadReview } from './manifest.ts';
import { openKey } from './open.ts';
import {
  asPlainObject, readClosureFileBytes, readProjectRecordBytes, recordInterviewCollections,
} from './job-source-project.ts';
import { assertRetainedSnapshotRoot } from './job-source-snapshot.ts';
import type { JobRetainedRecordSource, JobRetainedSource, JobRetainedSourceV3 } from './job-source-types.ts';

export function isRetainedRecordSource(retained: JobRetainedSourceV3): retained is JobRetainedRecordSource {
  return 'kind' in retained && retained.kind === 'record';
}

/** Select rig inspection from the retained declaration before any ask arrives. */
export function retainedRigDraftVerdict(retained: JobRetainedSourceV3): boolean {
  return !isRetainedRecordSource(retained) && isRigDraftVerdictSource(retained.source) &&
    retained.subjects.some(subject => subject.kind === 'review-verdict' && subject.stage === 'rig-review');
}

/** Reload only the identity recorded for this publication; old bindings are never relabelled. */
export async function loadRetainedJobReview(retained: JobRetainedSource, fingerprint: string) {
  const candidate = retained.source.selector?.kind === 'candidate';
  if (candidate) assertRetainedSnapshotRoot(retained.snapshotRoot, retained.snapshotIdentity);
  const review = await loadJobReview(retained.manifestPath, retained.root.path, retained.source.selector);
  if (candidate && review.sourceHash !== retained.source.sourceHash) throw new JobError('JOB_SOURCE_UNRETAINABLE');
  const found = openKey({mode: 'single', p: {...review, sourceHash: retained.source.sourceHash},
    inputs: {input: join(retained.root.path, relative(retained.snapshotRoot, retained.manifestPath))},
    contentHash: retained.source.sourceHash, selection: null}, fingerprint);
  if (found !== retained.instanceKey) throw new JobError('JOB_SOURCE_UNRETAINABLE',
    `snapshot reload instanceKey ${found} requires stored ${retained.instanceKey} ` +
    `(handoff ${review.handoff?.record.config.path ?? 'none'})`);
  return review;
}

/** Optional picture for a record question. Resolve it anew from sealed inputs after a host restart. */
export async function loadRetainedRecordRig(retained: JobRetainedRecordSource) {
  const {source, snapshotRoot} = retained;
  if (source.subject !== 'option-set' || !retained.questions.some(question => question.set.stage === 'post-interview')) return null;
  try {
    assertRetainedSnapshotRoot(snapshotRoot, retained.snapshotIdentity);
    const seals = new Map(retained.seals.map(({path, sha256}) => [path, sha256]));
    const published = new Map(source.files.map(({path, sha256}) => [path, sha256]));
    const isBound = (path: string, hash: string) => seals.get(path) === hash && published.get(path) === hash;
    const {record, optionSetFile} = source;
    if (record.sha256 !== source.projectHash || !isBound(record.path, record.sha256) ||
        !isBound(optionSetFile.path, optionSetFile.sha256)) return null;
    const set = jsonObject(readClosureFileBytes(snapshotRoot, optionSetFile));
    const context = asPlainObject(set.context);
    if (set.stage !== 'post-interview' || context?.kind !== 'rig') return null;
    const version = context.rig_version;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 ||
        typeof set.drafted_at !== 'string' || typeof context.signoff_at !== 'string') return null;
    const drafted = Date.parse(set.drafted_at), signed = Date.parse(context.signoff_at), now = Date.now();
    if (!(signed <= drafted && drafted <= now)) return null;
    const {project} = readProjectRecordBytes(snapshotRoot, record);
    const accepted = acceptedRigReview(project, version, now);
    if (!accepted || accepted.acceptance.signoff.at !== context.signoff_at || !Array.isArray(accepted.pkg.files)) return null;
    const config = jobObject(accepted.pkg.config, ['path', 'sha256']);
    jobPath(config.path);
    jobSha(config.sha256);

    const packageCheck = 'out/check';
    const check = `derived/review/v${version}/${packageCheck}`;
    const build = `${packageCheck}/${posix.dirname(BUILD_MODEL_PATH)}/`;
    const sealedPlayback = new Map<string, string>();
    for (const value of accepted.pkg.files) {
      const row = asPlainObject(value);
      if (!row || typeof row.path !== 'string') return null;
      if (!row.path.startsWith(build)) continue;
      const path = jobPath(row.path.slice(packageCheck.length + 1)), sha256 = jobSha(row.sha256);
      if (sealedPlayback.has(path) || !isBound(`${check}/${path}`, sha256)) return null;
      sealedPlayback.set(path, sha256);
    }
    if (!sealedPlayback.has(BUILD_MODEL_PATH)) return null;
    return await loadReview(checkedPath(snapshotRoot, check, true), {handoff: false, sealedPlayback});
  } catch {
    // Picture failures leave the sealed questionnaire available to answer.
    return null;
  }
}

/** Create declares the original painting as `project.painting`, or as the first project input on older records. */
export function retainedRecordPainting(retained: JobRetainedRecordSource): Pick<InterviewQuestion['images'][number], 'ref' | 'name'> | null {
  const {project} = readProjectRecordBytes(retained.snapshotRoot, retained.record);
  const inputs = Array.isArray(project.inputs) ? project.inputs : [];
  let rawInput: unknown = null;
  if (Object.hasOwn(project, 'painting')) {
    if (typeof project.painting !== 'string') return null;
    rawInput = inputs.find(item => asPlainObject(item)?.path === project.painting) ?? null;
  } else {
    rawInput = inputs[0] ?? null;
  }
  const input = asPlainObject(rawInput);
  const seal = retained.seals.find(file => file.path === input?.path && file.sha256 === input?.sha256);
  if (!seal || !/\.(png|jpe?g|webp|svg)$/i.test(seal.path)) return null;
  return {ref: seal, name: posix.basename(seal.path)};
}

/** Delivery-only projection through the existing retained record reader. */
export function projectRetainedPlanText(retained: JobRetainedSourceV3): JobPlanTextProjection | undefined {
  const {source, record} = retained;
  const plan = source.plan;
  if (!plan) return undefined;
  let identity: {path: 'project.json'; sha256: string} | null = null;
  const unavailable = (reason: Extract<JobPlanTextProjection, {status:'unavailable'}>['reason']): JobPlanTextProjection =>
    ({schema:JOB_PLAN_TEXT_SCHEMA, record:identity, status:'unavailable', reason});
  if (!record || !source.projectHash) return unavailable('PLAN_TEXT_RECORD_UNAVAILABLE');
  if (record.path !== 'project.json') return unavailable('PLAN_TEXT_RECORD_UNSUPPORTED');
  const seals = retained.seals.filter(file => file.path === record.path);
  if (record.sha256 !== source.projectHash || seals.length !== 1 || seals[0]!.sha256 !== record.sha256 ||
      isRetainedRecordSource(retained) && (!retained.source.files.some(file => file.path === record.path && file.sha256 === record.sha256) ||
        retained.source.record.path !== record.path || retained.source.record.sha256 !== record.sha256)) {
    throw new JobError('JOB_SOURCE_MISMATCH', 'PLAN_TEXT_RECORD_MISMATCH');
  }
  identity = {path:'project.json', sha256:record.sha256};
  let project: Record<string, unknown>;
  try {project = readProjectRecordBytes(retained.snapshotRoot, identity, true).project;}
  catch (error) {
    if (error instanceof JobError && error.code === 'JOB_RECORD_MOVED')
      throw new JobError('JOB_SOURCE_MISMATCH', 'PLAN_TEXT_RECORD_HASH_MISMATCH');
    throw new JobError('JOB_SOURCE_UNRETAINABLE', 'PLAN_TEXT_RECORD_UNAVAILABLE');
  }
  if (project.schema !== 'rig-create/project@0') return unavailable('PLAN_TEXT_RECORD_UNSUPPORTED');
  if (!Object.hasOwn(project, 'plan')) return unavailable('PLAN_TEXT_STEPS_ABSENT');
  const rawPlan = asPlainObject(project.plan);
  if (!rawPlan) return unavailable('PLAN_TEXT_STEPS_INVALID');
  if (!Object.hasOwn(rawPlan, 'steps')) return unavailable('PLAN_TEXT_STEPS_ABSENT');
  const rawSteps = rawPlan.steps;
  if (!Array.isArray(rawSteps)) return unavailable('PLAN_TEXT_STEPS_INVALID');
  if (plan.steps.length > 4096) return unavailable('PLAN_TEXT_LIMIT');
  if (isRetainedRecordSource(retained) && (rawSteps.length !== plan.steps.length ||
      rawSteps.some((raw, index) => asPlainObject(raw)?.id !== plan.steps[index]?.id)))
    return unavailable('PLAN_TEXT_MAPPING_UNAVAILABLE');
  const wanted = new Set(plan.steps.map(step => step.id));
  const matched = new Map<string, Record<string, unknown> | null>();
  for (const raw of rawSteps) {
    const step = asPlainObject(raw);
    if (typeof step?.id === 'string' && wanted.has(step.id))
      matched.set(step.id, matched.has(step.id) ? null : step);
  }
  if (plan.steps.some(step => !matched.get(step.id))) return unavailable('PLAN_TEXT_MAPPING_UNAVAILABLE');
  const questions: Record<string, string | string[]> = {};
  const interview = asPlainObject(project.interview);
  if (interview) {
    for (const [items] of recordInterviewCollections(interview)) {
      for (const rawItem of Array.isArray(items) ? items : []) {
        const item = asPlainObject(rawItem);
        if (typeof item?.id !== 'string' || item.id.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(item.id) ||
            Object.hasOwn(questions, item.id)) continue;
        if (items === interview.waypoints) {
          const prompts: string[] = [];
          for (const rawPrompt of Array.isArray(item.prompts) ? item.prompts : []) {
            const text = asPlainObject(rawPrompt)?.text;
            if (typeof text === 'string' && text.trim()) prompts.push(text);
          }
          const legacy = typeof item.text === 'string' && item.text.trim() ? item.text : '';
          questions[item.id] = prompts.length > 1 ? prompts : prompts[0] ?? legacy;
        } else if (typeof item.text === 'string') questions[item.id] = item.text;
      }
    }
  }
  const steps = plan.steps.map<JobPlanTextStep>(step => {
    const raw = matched.get(step.id)!;
    const fields: Omit<JobPlanTextStep, 'id' | 'hash' | 'issues'> = {};
    const issues: JobPlanTextStep['issues'] = [];
    for (const field of JOB_PLAN_TEXT_FIELDS) {
      const value = raw[field];
      if (!Object.hasOwn(raw, field)) issues.push({field, reason:'absent'});
      else if (field === 'rests_on') {
        if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) issues.push({field, reason:'invalid'});
        else if (planGroundsExceedLimit(value, questions)) issues.push({field, reason:'limit'});
        else fields.rests_on = value;
      } else if (typeof value === 'string') fields[field] = value;
      else issues.push({field, reason:'invalid'});
    }
    return {id:step.id, hash:step.hash, ...fields, issues};
  });
  const projection: JobPlanTextProjection = {schema:JOB_PLAN_TEXT_SCHEMA, record:identity, status:'projected', steps,
    ...(Object.keys(questions).length ? {questions} : {})};
  return Buffer.byteLength(JSON.stringify(projection)) > 512 * 1024 ? unavailable('PLAN_TEXT_LIMIT') : projection;
}

/** Keep the normal owner metadata budget, including the small fallback itself. */
export function planTextMetadata(retained: JobRetainedSourceV3, metadata: Record<string, unknown>): Record<string, unknown> {
  const projection = projectRetainedPlanText(retained);
  if (!projection) return metadata;
  let result = {...metadata, planText:projection};
  if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024) {
    result = {...metadata, planText:{schema:JOB_PLAN_TEXT_SCHEMA, record:projection.record,
      status:'unavailable', reason:'PLAN_TEXT_LIMIT'}};
    if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024)
      throw new JobError('JOB_BODY_LIMIT', 'PLAN_TEXT_LIMIT');
  }
  return result;
}
