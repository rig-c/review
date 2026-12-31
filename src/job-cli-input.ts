import {JobError} from './job-store.ts';

export interface JobCLIOptions {
  readonly agentCapability?: string;
  /** Lane B owns managed-front startup and the owner link. The host binds the
   * reviewer identity and separately delivers credentials. No registry read or
   * consumer grant is exposed by this agent-facing CLI.
   */
  readonly open?: (root: string) => Promise<{ readonly ownerUrl: string }>;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly write?: (text: string) => void;
  /** Trusted in-process consumer adapter only. Production consumers pipe the same grant on stdin. */
  readonly consumerCapability?: string;
  readonly consumerInput?: ReadableStream<Uint8Array>;
  /** Checked partial writes for consumer stdout and disposable output-fault controls. */
  readonly writeBytes?: (bytes: Uint8Array) => number;
}

export function flags(args: readonly string[], allowed: readonly string[]): Map<string, string> {
  const result = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]?.replace(/^--/, '');
    if (!args[index]?.startsWith('--') || !name || !allowed.includes(name) || result.has(name) || args[index + 1] === undefined) {
      throw new JobError('JOB_REQUEST_INVALID');
    }
    result.set(name, args[index + 1]);
  }
  return result;
}

export function required(values: Map<string, string>, key: string): string {
  const value = values.get(key);
  if (value === undefined) throw new JobError('JOB_REQUEST_INVALID');
  return value;
}

export function jobLocator(locator: string): {url: URL; job: string} {
  let url: URL;
  try { url = new URL(locator); }
  catch { throw new JobError('JOB_REQUEST_INVALID'); }
  const match = /^\/jobs\/([A-Za-z0-9][A-Za-z0-9._-]*)\/?$/.exec(url.pathname);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password || url.search || url.hash || !match) {
    throw new JobError('JOB_LOOPBACK_REQUIRED');
  }
  return {url, job: match[1]};
}
