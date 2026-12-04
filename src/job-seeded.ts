import { jobHash } from './job-api.ts';

export interface ValidatedJobSeed {
  readonly seed: string;
  readonly at: string;
  readonly epoch: number;
}

export function seededIdentity(options: ValidatedJobSeed | undefined): string | null {
  return options === undefined ? null : JSON.stringify([options.seed, options.at]);
}

export function seededJobUuid(domain: 'job' | 'publication' | 'cursor' | 'act',
  seed: string, ...binding: (string | number)[]): string {
  const hex = jobHash(JSON.stringify([`rig-review/seeded-${domain}@1`, seed, ...binding]));
  const variant = ((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
