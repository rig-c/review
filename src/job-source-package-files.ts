import type { JobFileIdentity } from './job-contract-sources.ts';

export function collectQuestionFiles(
  { jobPath, jobSha, jobHash, sourceBytes }: {
    jobPath(value: unknown): string;
    jobSha(value: unknown): string;
    jobHash(value: Uint8Array): string;
    sourceBytes(root: string, path: string): Buffer;
  },
  root: string,
  questions: readonly {
    ref: JobFileIdentity;
    images: readonly { ref: JobFileIdentity }[];
    editable: boolean;
    set: unknown;
  }[],
  records: readonly { observedSet: JobFileIdentity | null }[] = [],
): { readonly required: JobFileIdentity[]; readonly optional: JobFileIdentity[] } {
  const required: JobFileIdentity[] = [];
  const optional: JobFileIdentity[] = [];
  function visit(value: unknown, isOptional: boolean): void {
    if (Array.isArray(value)) { value.forEach(item => visit(item, isOptional)); return; }
    if (value === null || typeof value !== 'object') return;
    const entry = value as Record<string, unknown>;
    if (typeof entry.path === 'string' && typeof entry.sha256 === 'string') {
      if (!isOptional) {
        required.push({ path: jobPath(entry.path), sha256: jobSha(entry.sha256) });
      } else {
        try {
          const path = jobPath(entry.path);
          const sha256 = jobSha(entry.sha256);
          if (jobHash(sourceBytes(root, path)) === sha256) {
            optional.push({ path, sha256 });
          }
        } catch {
          // Historical non-editable context file is missing or changed; its stale diagnostic is already recorded.
        }
      }
    }
    Object.values(entry).forEach(item => visit(item, isOptional));
  }
  for (const question of questions) {
    required.push(question.ref, ...question.images.map(image => image.ref));
    // The package reader strips pending context before file discovery. Historical sets still use their raw bytes.
    const set = question.editable ? question.set : JSON.parse(sourceBytes(root, question.ref.path).toString('utf8'));
    visit(set, !question.editable);
  }
  for (const row of records) {
    if (row.observedSet) {
      try {
        const path = jobPath(row.observedSet.path);
        const sha256 = jobSha(row.observedSet.sha256);
        if (jobHash(sourceBytes(root, path)) === sha256) {
          optional.push({ path, sha256 });
        }
      } catch {
        // Unreadable or non-retained option set stays unsealed.
      }
    }
  }
  return { required, optional };
}
