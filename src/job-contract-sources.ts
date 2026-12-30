/** Hex digests, opaque IDs/cursors and timestamps require runtime validation.
 * SHA-256 is 64 lowercase hex digits. Generations are nonnegative safe integers.
 * Original input paths are literal project/package-relative provenance only.
 * No public field names a Review state directory or stored document.
 */
export type JobSha256 = string;
export type JobId = string;
export type JobPublicationId = string;
export type JobAskId = string;
export type JobActId = string;
export type JobCursor = string;

export interface JobFileIdentity {
  readonly path: string;
  readonly sha256: JobSha256;
}

/** Shared retained-source file limit, also enforced on package act@10 file lists. */
export const maxSourceFiles = 4096;

/** Optional sealed decision material, bound verbatim to the published source. */
export interface JobCheckpointEvidence {
  readonly schema: 'rig-review-checkpoint-evidence/1';
  readonly checkpointId: string;
  readonly planStepId: string;
  readonly tiles: readonly (JobFileIdentity & {readonly id: string; readonly label: string})[];
  readonly table: JobFileIdentity & {readonly label?: string};
  readonly routesText: string;
  readonly recommendationText: string;
  readonly pair?: {
    readonly before: {readonly id: string; readonly sha256: JobSha256};
    readonly after: {readonly id: string; readonly sha256: JobSha256};
  };
}

export type CheckpointEvidencePacketResult =
  | {
      readonly ok: true;
      readonly packet: JobCheckpointEvidence;
    }
  | {
      readonly ok: false;
      readonly member: 'keys' | 'tiles' | 'table' | 'text' | 'pair';
      readonly side?: 'before' | 'after';
      readonly index?: number;
      readonly reason: string;
    };

export interface JobCheckpointTable {
  readonly schema: 'rig-review-checkpoint-table/1';
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number | boolean | null)[])[];
}

/** IDs and existing step hashes published by Create #184 for the displayed plan.
 * Review retains these values without importing or computing Create's internal
 * stepHash. Create validates them with its existing writer. No plan revision
 * hash or additional revision gate exists in this contract.
 */
export interface JobPlanStepIdentity {
  readonly id: string;
  readonly hash: JobSha256;
}

export interface JobPlanIdentity {
  readonly steps: readonly JobPlanStepIdentity[];
}

export const JOB_PARTS_ENUMERATOR_RANGE = '>=2.25.0 <3.0.0' as const;

/** Literal work-root-relative manifest path, validated at runtime. */
export type JobPartsManifestPath = string;
/** Literal path relative to the bound manifest directory. */
export type JobPartImagePath = string;
/** Bounded string only. Parts owns role membership, order and duplicate rules. */
export type JobPartsRole = string;

export interface JobPartsFileReference {
  readonly path: JobPartImagePath;
  readonly role: JobPartsRole;
}

/** Trusted host wires the official partsFileReferences export from its actual
 * installed @rig-c/parts/src/parts.ts and checks that installation's version.
 * A version claim alone does not authenticate a substituted callback.
 */
export interface JobPartsEnumerator {
  readonly version: string;
  readonly enumerate: (dir: string) => readonly JobPartsFileReference[];
}

/** Exact official enumeration, preserved positionally with roles and raw-byte
 * hashes. Manifest provenance is work-root-relative. Image paths are relative
 * to its directory. enumeratorVersion is the actual installed Parts version
 * within JOB_PARTS_ENUMERATOR_RANGE. Unreferenced extras are outside identity.
 */
export interface JobPartsIdentity {
  readonly enumeratorVersion: string;
  readonly manifest: {
    readonly path: JobPartsManifestPath;
    readonly sha256: JobSha256;
  };
  readonly images: readonly {
    readonly path: JobPartImagePath;
    readonly role: JobPartsRole;
    readonly sha256: JobSha256;
  }[];
}

export const JOB_PREVIOUS_DRAFT_SCHEMA = 'rig-review-previous-draft/1';

/** Publisher-owned accepted draft and work-root-relative seals for its comparison. */
export interface JobPreviousDraft {
  readonly schema: typeof JOB_PREVIOUS_DRAFT_SCHEMA;
  readonly draft: { readonly id: JobId; readonly revision: JobSha256 };
  readonly composites: { readonly current: JobFileIdentity; readonly previous: JobFileIdentity };
  readonly diff?: JobFileIdentity;
}

export const JOB_PREVIOUS_BUILD_SCHEMA = 'rig-review-previous-build/1';

/** Package-relative seals for the producer-selected read-only comparison. */
export interface JobPreviousBuild {
  readonly schema: typeof JOB_PREVIOUS_BUILD_SCHEMA;
  readonly label: string;
  readonly currentLabel: string;
  readonly model: JobFileIdentity;
  readonly atlas: JobFileIdentity;
  readonly pages: readonly JobFileIdentity[];
  readonly clipMap: Readonly<Record<string, string>>;
}

export type JobSelector =
  | { readonly kind: 'draft'; readonly id: string }
  | { readonly kind: 'rig'; readonly version: number }
  | { readonly kind: 'post'; readonly version: number; readonly rigVersion: number }
  | { readonly kind: 'current'; readonly output: 'parts' | 'rig' | 'direction'; readonly record: JobSha256 }
  | { readonly kind: 'candidate'; readonly receipt: JobFileIdentity; readonly setSha256: JobSha256;
      readonly askId: JobId; readonly optionId: JobId };

/** The model source keeps required explicit nulls. The daemon derives its binding from
 * validated retained bytes and the actual displayed publication. Clients never
 * provide trusted source hashes or transfer old approval onto a new binding.
 */
export interface JobModelSourceBinding {
  readonly checkpointEvidence?: readonly JobCheckpointEvidence[];
  readonly previousDraft?: JobPreviousDraft;
  readonly subject?: never;
  /** #1226: the producer's declared 40-hex commit, echoed unchanged; absent when not declared. */
  readonly commit?: string;
  readonly sourceHash: JobSha256;
  readonly projectHash: JobSha256 | null;
  readonly package: { readonly id: string; readonly revision: string };
  readonly selector: JobSelector | null;
  readonly model: JobFileIdentity | null;
  readonly direction: JobFileIdentity | null;
  readonly optionSet: { readonly id: string; readonly sha256: JobSha256 } | null;
  readonly appliedResult: { readonly id: string; readonly modelHash: JobSha256 } | null;
  readonly plan: JobPlanIdentity | null;
  readonly parts: JobPartsIdentity | null;
}

export type JobSourceBinding = JobModelSourceBinding;
