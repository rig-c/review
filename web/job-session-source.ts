import {
    JOB_ACT_SCHEMA,
    JOB_COMMENTS_ACT_SCHEMA,
    JOB_COMMENT_CONTEXT_ACT_SCHEMA,
    JOB_ENABLED_ACT_KINDS,
    JOB_RECORD_ACT_SCHEMA,
    parseJobPlanTextProjection,
    type ActV3,
    type DisplayPublicationV3,
    type JobPlanTextProjection,
    type PendingAskV3,
    type RecordSource,
    type SourceV3,
    type UISubmissionV3,
} from '../src/job-contract.ts';

export function isRecordSource(source: SourceV3): source is RecordSource {
    return source.subject === 'option-set' || source.subject === 'plan';
}
export function sourceSnapshot(source: unknown): string {
    return JSON.stringify(source, (_key, value: unknown) => {
        if (value === null || typeof value !== 'object' || Array.isArray(value))
            return value;
        const record = value as Record<string, unknown>;
        return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
    });
}
export function isPendingOwnerAsk(ask: PendingAskV3): boolean {
    return ask.status === 'pending' && ask.subject.kind !== 'signoff' && ask.subject.kind !== 'checkpoint' &&
        ask.subject.kind !== 'interview-picks' && JOB_ENABLED_ACT_KINDS.some(kind => kind === ask.subject.kind);
}
/** Match the finalized envelope to the displayed ask. Record acts omit the display-only direction summary. */
export function matchesJobRecordAct(ask: PendingAskV3, act: ActV3 | undefined, jobId: string | undefined, submission?: UISubmissionV3): boolean {
    if (!act || !jobId || act.jobId !== jobId || act.askId !== ask.askId || act.publicationId !== ask.publicationId ||
        typeof act.actId !== 'string' || !act.actId || !Number.isFinite(Date.parse(act.at)) ||
        act.authority?.actor !== 'human' || act.authority.channel !== 'review-ui' || !act.source || !act.value) return false;
    const reviewer = act.authority.reviewer;
    if (typeof reviewer?.id !== 'string' || !reviewer.id || (reviewer.role !== 'owner' && reviewer.role !== 'delegate')) return false;
    const source = ask.source;
    if (source.subject === 'plan') {
        const {directionReview: _summary, ...binding} = source;
        if (act.schema !== JOB_RECORD_ACT_SCHEMA || sourceSnapshot(act.source) !== sourceSnapshot(binding)) return false;
    } else if ((act.schema !== JOB_ACT_SCHEMA && act.schema !== JOB_COMMENTS_ACT_SCHEMA && act.schema !== JOB_COMMENT_CONTEXT_ACT_SCHEMA) ||
        sourceSnapshot(act.source) !== sourceSnapshot(source)) return false;
    const subject = ask.subject;
    if (subject.kind === 'signoff' && act.kind === 'signoff') return act.value.stage === subject.stage && act.value.decision === 'approved';
    return subject.kind === 'checkpoint' && act.kind === 'checkpoint' && act.value.checkpointId === subject.checkpointId &&
        act.value.planStepId === (('planStepId' in subject ? subject.planStepId : undefined) ?? subject.checkpointId) &&
        (act.value.outcome === 'pass' || act.value.outcome === 'fail') &&
        (submission?.kind !== 'checkpoint' || act.value.outcome === submission.value.outcome);
}
export function assertJobAskSource(ask: PendingAskV3, display: DisplayPublicationV3): void {
    const source: SourceV3 = ask.subject.kind === 'interview-picks' &&
        !isRecordSource(display.publication.source) && !isRecordSource(ask.source)
        ? { ...ask.source, optionSet: display.publication.source.optionSet }
        : ask.source;
    if (sourceSnapshot(source) !== sourceSnapshot(display.publication.source)) {
        throw new Error('JOB_ACT_SOURCE_STALE');
    }
    const optionSet = askOptionSet(ask);
    if (ask.subject.kind === 'interview-picks' &&
        (optionSet?.id !== ask.subject.setId || !/^[a-f0-9]{64}$/.test(optionSet.sha256))) {
        throw new Error('JOB_ACT_SOURCE_STALE');
    }
}
/** #1004: the set an interview ask binds: its own `optionSets` row on a several-set publication, else the one set. */
function askOptionSet(ask: PendingAskV3): {id: string; sha256: string} | null {
    const subject = ask.subject, rows = 'optionSets' in ask.source ? ask.source.optionSets : undefined;
    if (subject.kind !== 'interview-picks') return null;
    return rows?.find(row => row.questionId === subject.questionId && row.setId === subject.setId)?.optionSet ?? ask.source.optionSet ?? null;
}

/** Association checks for normal daemon-authoritative plan text metadata. */
export function jobPlanTextForSource(value: unknown, source: SourceV3): JobPlanTextProjection | undefined {
    if (value === undefined) return undefined;
    const projection = parseJobPlanTextProjection(value);
    const mismatch = () => {throw new Error('PLAN_TEXT_SOURCE_MISMATCH');};
    if (!source.plan) return mismatch();
    if (projection.record && (projection.record.sha256 !== source.projectHash ||
        isRecordSource(source) && (source.record.path !== projection.record.path ||
            source.record.sha256 !== projection.record.sha256 ||
            !source.files.some(file => file.path === projection.record!.path && file.sha256 === projection.record!.sha256))))
        return mismatch();
    if (projection.status === 'projected' && (projection.steps.length !== source.plan.steps.length ||
        projection.steps.some((row, index) => row.id !== source.plan!.steps[index]?.id || row.hash !== source.plan!.steps[index]?.hash)))
        return mismatch();
    return projection;
}
