import type { PartsIssue } from './parts-comment.ts';
import type {
  JOB_ACT_SCHEMA, JOB_RIG_REVIEW_ACT_SCHEMA, JOB_RECORD_ACT_SCHEMA, JOB_PARTS_VERDICT_ACT_SCHEMA,
  JobEnabledActKind,
} from './job-contract-protocol.ts';
import type {
  JobSha256, JobId, JobPublicationId, JobAskId, JobActId, JobFileIdentity, JobPlanIdentity,
  JobPartsIdentity, JobSelector, JobModelSourceBinding, JobSourceBinding,
} from './job-contract-sources.ts';
import type { RecordSignoffStage, OptionSource, PlanSource } from './job-contract-records.ts';

export interface JobModelReviewValue {
  readonly stage: 'rig-review' | 'direction-review';
  readonly verdict: JobVerdict;
  readonly words: string;
}
export interface JobImageReviewValue {
  readonly stage: 'image-review';
  readonly verdict: JobVerdict;
  readonly words: string;
  readonly imageNotes?: readonly {readonly name: string; readonly words: string}[];
}

/** Trusted host bootstrap declares who the window was opened for. The UI cannot
 * type or override this binding. It is not keyboard-user authentication. Create
 * maps role to its existing by authority and preserves the declared identity.
 */
export interface JobReviewerBinding {
  readonly id: string;
  readonly role: 'owner' | 'delegate';
}

export interface JobHumanAuthority {
  readonly actor: 'human';
  readonly channel: 'review-ui';
  readonly reviewer: JobReviewerBinding;
}

export type JobVerdict = 'pending' | 'approved' | 'changes-requested';
export type JobPartOutcome = 'pending' | 'clean' | 'flagged';
export type JobReviewStage = JobModelReviewValue['stage'];

export type PartsVerdictValue = {
  readonly verdict: 'approved' | 'changes-requested';
  readonly issues: readonly PartsIssue[];
  readonly words: string;
};

export interface JobLegacyPartsVerdictValue {
  readonly verdict: JobVerdict;
  readonly parts: readonly {
    readonly partId: string;
    readonly part: { readonly outcome: JobPartOutcome; readonly note: string };
    readonly mesh: { readonly outcome: JobPartOutcome; readonly note: string };
  }[];
  readonly words: string;
}

export interface JobActValues {
  readonly 'interview-picks': {
    readonly questionId: string;
    readonly selections: readonly {
      readonly itemId: string;
      readonly optionId: string;
      readonly otherText: string | null;
    }[];
    readonly note: string;
    /** #1048: optional and additive. Present only when the reviewer left comments; exactly the `projectComments`
     * output that checkpoint and signoff carry. An act without comments has no `words` key. */
    readonly words?: string;
  };
  readonly checkpoint: {
    readonly checkpointId: string;
    readonly planStepId: string;
    /** Pending stays in the UI draft and never produces a finalized act.
     * Only pass is eligible for Create's checkpoint sign-off writer. Fail is
     * feedback or a named consumer refusal and never an approval write.
     */
    readonly outcome: 'pass' | 'fail';
    /** Required string, preserved verbatim including empty or whitespace-only
     * words, matching Create's existing writer. This adds no UI action.
     */
    readonly words: string;
  };
  readonly 'parts-verdict': PartsVerdictValue;
  readonly 'review-verdict': JobModelReviewValue;
  readonly signoff: {
    /** An explicitly declared Create stage. Validation belongs to its writer. */
    readonly stage: string;
    /** Changes requested are a verdict. These three approval stages require
     * source.plan with exact displayed IDs/hashes at runtime, plan-approved,
     * rigging-interview and post-interview. Other stages keep plan nullable
     * where appropriate. Create validates through its existing steps/step_hashes
     * logic. No new owner approval or revision-hash gate is introduced.
     */
    readonly decision: 'approved';
    /** Required string. Empty and whitespace-only words remain valid verbatim. */
    readonly words: string;
  };
}

export interface JobActSources {
  readonly 'interview-picks': JobModelSourceBinding & {
    readonly optionSet: NonNullable<JobSourceBinding['optionSet']>;
  };
  readonly checkpoint: JobModelSourceBinding & { readonly plan: JobPlanIdentity };
  readonly 'parts-verdict': JobModelSourceBinding & {
    readonly projectHash: JobSha256;
    readonly selector: Extract<JobSelector, { kind: 'draft' }>;
    readonly parts: JobPartsIdentity;
  };
  readonly 'review-verdict': (JobModelSourceBinding & {
    readonly selector: Extract<JobSelector, { kind: 'rig' | 'post' | 'draft' }>;
    readonly model: JobFileIdentity;
  });
  readonly signoff: JobModelSourceBinding;
}

/** Immutable, finalized explicit UI submissions only. All human text and ordered
 * selections are preserved verbatim. A verdict, a signoff and a Create stage
 * transition are separate writes. This union grants no transition authority.
 * Review-verdict stage/selector/direction consistency is checked at runtime.
 * Checkpoint stage is derived by Create. Plan-bound signoff requirements apply
 * to every stage in JOB_PLAN_BOUND_SIGNOFF_STAGES before act creation.
 */
export type JobLegacyAct = {
  [Kind in JobEnabledActKind]: {
    readonly schema: typeof JOB_ACT_SCHEMA;
    readonly actId: JobActId;
    readonly jobId: JobId;
    readonly askId: JobAskId;
    readonly publicationId: JobPublicationId;
    readonly kind: Kind;
    readonly authority: JobHumanAuthority;
    readonly at: string;
  } & (Kind extends 'review-verdict' ? (
    | {readonly source: JobActSources['review-verdict']; readonly value: JobModelReviewValue | JobImageReviewValue}
  ) : Kind extends 'parts-verdict' ? {readonly source: JobActSources['parts-verdict']; readonly value: JobLegacyPartsVerdictValue}
  : {readonly source: JobActSources[Kind]; readonly value: JobActValues[Kind]});
}[JobEnabledActKind];

export type JobRigStill = {
  readonly path: string;
  readonly sha256: JobSha256;
  readonly camera: 'fixed';
} & (
  | {readonly frame: 'setup'; readonly animation?: never}
  | {readonly frame: number; readonly animation: string}
);

export type JobRigReviewAct = Omit<Extract<JobLegacyAct, {kind: 'review-verdict'}>, 'schema' | 'source' | 'value'> & {
  readonly schema: typeof JOB_RIG_REVIEW_ACT_SCHEMA;
  readonly source: JobModelSourceBinding & {
    readonly selector: Extract<JobSelector, {kind: 'rig'}>;
    readonly model: JobFileIdentity;
  };
  readonly value: JobModelReviewValue & {readonly stage: 'rig-review'};
  readonly still: JobRigStill;
};

export type JobPartsVerdictAct = Omit<Extract<JobLegacyAct, {kind: 'parts-verdict'}>, 'schema' | 'value'> & {
  readonly schema: typeof JOB_PARTS_VERDICT_ACT_SCHEMA;
  readonly value: PartsVerdictValue;
};

export type JobSubject =
  | { readonly kind: 'interview-picks'; readonly questionId: string; readonly setId: string }
  | {
    readonly kind: 'checkpoint';
    /** The Create plan step ID by default. */
    readonly checkpointId: string;
    /** Required when the displayed Review checkpoint ID differs. The mapping
     * must match Create #184's published binding. Never infer an alias or trust
     * a browser-supplied mapping. Finalized acts always name the resolved ID.
     */
    readonly planStepId?: string;
  }
  | { readonly kind: 'parts-verdict'; readonly draftId: string }
  | { readonly kind: 'review-verdict'; readonly stage: JobReviewStage }
  | { readonly kind: 'signoff'; readonly stage: string };

export type RecordSignoffValue = Omit<JobActValues['signoff'], 'stage'> & {
  readonly stage: RecordSignoffStage;
};

export interface RecordReopenValue {
  readonly stage: JobId;
  readonly words: string;
}

export type RecordAct = Pick<JobLegacyAct,
  'actId' | 'jobId' | 'askId' | 'publicationId' | 'authority' | 'at'> & {
  readonly schema: typeof JOB_RECORD_ACT_SCHEMA;
} & (
  | {
    readonly kind: 'interview-picks';
    readonly source: OptionSource;
    readonly value: JobActValues['interview-picks'];
  }
  | {
    readonly kind: 'checkpoint';
    readonly source: PlanSource;
    readonly value: JobActValues['checkpoint'];
  }
  | {
    readonly kind: 'signoff';
    readonly source: PlanSource;
    readonly value: RecordSignoffValue;
  }
  | {
    readonly kind: 'reopen';
    readonly source: PlanSource;
    readonly value: RecordReopenValue;
  }
);

export type JobRecordSignoffValue = RecordSignoffValue;
export type JobRecordReopenValue = RecordReopenValue;

export type JobRecordAct = RecordAct;
