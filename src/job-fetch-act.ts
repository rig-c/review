import {randomUUID} from 'node:crypto';
import {closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, unlinkSync, writeSync} from 'node:fs';
import {join} from 'node:path';
import {JOB_API_SCHEMA, JOB_ACT_SCHEMA, JOB_PARTS_VERDICT_ACT_SCHEMA, JOB_RIG_REVIEW_ACT_SCHEMA, JOB_COMMENTS_ACT_SCHEMA, JOB_COMMENT_CONTEXT_ACT_SCHEMA, JOB_MESH_EDITS_ACT_SCHEMA, JOB_CHEST_LANDMARKS_ACT_SCHEMA, JOB_COMMENT_ONLY_ACT_SCHEMA, jobRawActMediaType, jobStillByteLimit, jobActDeliveryLimit, type JobAct, type JobMeshEditsAct} from './job-contract.ts';
import {jobHash, jobId, jobObject, parseCommentsAct, parseContextCommentsAct, parseMeshEditsAct, parseChestLandmarksAct, parseCommentOnlyAct} from './job-api.ts';
import {JobError} from './job-store.ts';
import {validatePngBytes} from './comment-crops.ts';
import {destinationDirectory} from './destination-directory.ts';
import {flags, required, jobLocator, type JobCLIOptions} from './job-cli-input.ts';

async function consumerBytes(stream: ReadableStream<Uint8Array> | null, maximum: number, signal?: AbortSignal): Promise<Buffer> {
  if (!stream) throw new JobError('JOB_REQUEST_INVALID');
  const reader = stream.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const interrupted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new JobError('JOB_REQUEST_INVALID'));
    timer = setTimeout(abort, 10_000);
    signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) abort();
  });
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const {done, value} = await Promise.race([reader.read(), interrupted]);
      if (done) break;
      length += value.byteLength;
      if (length > maximum) throw new JobError('JOB_BODY_LIMIT');
      chunks.push(value);
    }
    return Buffer.concat(chunks, length);
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof JobError) throw error;
    throw new JobError('JOB_REQUEST_INVALID');
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

type ConsumerAct = JobAct | JobMeshEditsAct;

const consumerCommentsDecoders = {
  [JOB_COMMENTS_ACT_SCHEMA]: parseCommentsAct,
  [JOB_COMMENT_CONTEXT_ACT_SCHEMA]: parseContextCommentsAct,
  [JOB_MESH_EDITS_ACT_SCHEMA]: parseMeshEditsAct,
  [JOB_CHEST_LANDMARKS_ACT_SCHEMA]: parseChestLandmarksAct,
  [JOB_COMMENT_ONLY_ACT_SCHEMA]: parseCommentOnlyAct,
} as const;

export function parseConsumerAct(bytes: Buffer, job: string, actId: string): ConsumerAct {
  let value: unknown;
  try { value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)); }
  catch { throw new JobError('JOB_REQUEST_INVALID'); }
  const act = jobObject(value, ['schema', 'actId', 'jobId', 'askId', 'publicationId', 'kind', 'authority', 'at', 'source', 'value', 'still']);
  if (typeof act.schema === 'string' && Object.hasOwn(consumerCommentsDecoders, act.schema)) {
    const comments = consumerCommentsDecoders[act.schema as keyof typeof consumerCommentsDecoders](act);
    if (comments.jobId !== job || comments.actId !== actId) throw new JobError('JOB_ACT_INVALID');
    return comments;
  }
  if (act.jobId !== job || act.actId !== actId ||
      (act.schema !== JOB_ACT_SCHEMA && act.schema !== JOB_RIG_REVIEW_ACT_SCHEMA && act.schema !== JOB_PARTS_VERDICT_ACT_SCHEMA)) {
    throw new JobError('JOB_ACT_INVALID');
  }
  if (act.schema === JOB_PARTS_VERDICT_ACT_SCHEMA && (act.kind !== 'parts-verdict' || act.still !== undefined)) {
    throw new JobError('JOB_ACT_INVALID');
  }
  if (act.schema === JOB_RIG_REVIEW_ACT_SCHEMA) {
    if (act.kind !== 'review-verdict' || (act.value as {stage?: unknown})?.stage !== 'rig-review') throw new JobError('JOB_ACT_INVALID');
    const still = jobObject(act.still, ['path', 'sha256', 'camera', 'frame', 'animation']);
    if (typeof still.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(still.sha256) ||
        still.path !== still.sha256 + '.png' || still.camera !== 'fixed' ||
        (still.frame === 'setup' ? still.animation !== undefined :
          typeof still.frame !== 'number' || !Number.isFinite(still.frame) || still.frame < 0 ||
          typeof still.animation !== 'string' || !still.animation)) throw new JobError('JOB_ACT_INVALID');
  } else if (act.still !== undefined) throw new JobError('JOB_ACT_INVALID');
  return act as unknown as JobAct;
}

function unlinkOwned(path: string, identity: {dev: number; ino: number}): void {
  try {
    const info = lstatSync(path);
    if (info.dev === identity.dev && info.ino === identity.ino) unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new JobError('JOB_STILL_OUTPUT_FAILED');
  }
}

function outputConsumerAct(actBytes: Buffer, png: Buffer | undefined, act: ConsumerAct, destination: string | undefined, options: JobCLIOptions): void {
  const still = 'still' in act ? act.still : undefined;
  let temporary: string | undefined;
  let temporaryIdentity: {dev: number; ino: number} | undefined;
  let installed: string | undefined;
  let installedIdentity: {dev: number; ino: number} | undefined;
  let pngDescriptor: number | undefined;
  let lock: string | undefined;
  let lockDescriptor: number | undefined;
  let emitted = 0;
  try {
    if (png && destination && still) {
      const directory = destinationDirectory(destination, 'JOB_STILL_OUTPUT_FAILED', false);
      const directoryDescriptor = openSync(directory, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | constants.O_NOFOLLOW);
      try {
        const directoryIdentity = fstatSync(directoryDescriptor);
        if (!directoryIdentity.isDirectory()) throw new JobError('JOB_STILL_OUTPUT_FAILED');
        lock = join(directory, '.rig-review-still.lock');
        try {
          lockDescriptor = openSync(lock, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
            throw new JobError('JOB_STILL_OUTPUT_FAILED',
              `JOB_STILL_OUTPUT_FAILED: retained lock ${lock} already exists; wait for another writer to finish or remove ${lock} if a killed process left it`);
          }
          throw error;
        }
        const target = join(directory, still.path);
        let existing = false;
        try {
          const descriptor = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            const info = fstatSync(descriptor);
            if (!info.isFile() || info.size > jobStillByteLimit || jobHash(readFileSync(descriptor)) !== still.sha256) {
              throw new JobError('JOB_STILL_OUTPUT_FAILED');
            }
            existing = true;
          } finally { closeSync(descriptor); }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        if (!existing) {
          temporary = join(directory, '.rig-review-still-' + randomUUID() + '.tmp');
          const descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
          // Pin this inode through output and ownership cleanup, even if its path is replaced.
          pngDescriptor = descriptor;
          const owned = fstatSync(descriptor);
          temporaryIdentity = {dev: owned.dev, ino: owned.ino};
          let offset = 0;
          while (offset < png.byteLength) {
            const written = writeSync(descriptor, png, offset, png.byteLength - offset);
            if (written <= 0) throw new JobError('JOB_STILL_OUTPUT_FAILED');
            offset += written;
          }
          fsyncSync(descriptor);
          const info = fstatSync(descriptor);
          installedIdentity = {dev: info.dev, ino: info.ino};
          renameSync(temporary, target);
          temporary = undefined;
          installed = target;
        }
        const currentDirectory = lstatSync(directory);
        if (currentDirectory.dev !== directoryIdentity.dev || currentDirectory.ino !== directoryIdentity.ino) {
          throw new JobError('JOB_STILL_OUTPUT_FAILED');
        }
        fsyncSync(directoryDescriptor);
      } finally { closeSync(directoryDescriptor); }
    }
    if (options.write && !options.writeBytes) {
      // A legacy callback cannot report partial progress, so preserve an installed PNG on a thrown write.
      emitted = actBytes.byteLength;
      options.write(actBytes.toString('utf8'));
    } else {
      const write = options.writeBytes ?? (bytes => writeSync(1, bytes));
      while (emitted < actBytes.byteLength) {
        const written = write(actBytes.subarray(emitted));
        if (!Number.isSafeInteger(written) || written <= 0 || written > actBytes.byteLength - emitted) throw new JobError('JOB_STILL_OUTPUT_FAILED');
        emitted += written;
      }
    }
  } catch (error) {
    if (emitted === 0 && installed && installedIdentity) {
      unlinkOwned(installed, installedIdentity);
    }
    throw error instanceof JobError ? error : new JobError('JOB_STILL_OUTPUT_FAILED');
  } finally {
    try {
      try {
        if (temporary && temporaryIdentity) unlinkOwned(temporary, temporaryIdentity);
      } finally {
        if (lockDescriptor !== undefined) {
          try { unlinkOwned(lock!, fstatSync(lockDescriptor)); }
          finally { closeSync(lockDescriptor); }
        }
      }
    } finally {
      if (pngDescriptor !== undefined) closeSync(pngDescriptor);
    }
  }
}

export async function fetchActCommand(args: readonly string[], options: JobCLIOptions): Promise<void> {
  const {url, job} = jobLocator(args[1]);
  const rest = args.slice(2);
  const stdinFlags = rest.filter(value => value === '--consumer-capability-stdin').length;
  if (stdinFlags > 1 || (stdinFlags === 0 && !options.consumerCapability) || (stdinFlags && options.consumerCapability)) throw new JobError('JOB_REQUEST_INVALID');
  const values = flags(rest.filter(value => value !== '--consumer-capability-stdin'), ['act', 'still-out', 'request-id']);
  const actId = jobId(required(values, 'act'));
  const input = options.consumerCapability ?? (await consumerBytes(options.consumerInput ?? Bun.stdin.stream(), 4096, options.signal)).toString('utf8');
  const capability = input.replace(/\r?\n$/, '');
  if (!/^[a-f0-9]{64}$/.test(capability)) throw new JobError('JOB_CAPABILITY_REQUIRED');
  const request = {schema: JOB_API_SCHEMA, verb: 'fetch-act', jobId: job, actId, requestId: values.get('request-id') ?? randomUUID()};
  async function read(accept: string, maximum: number): Promise<Buffer> {
    const response = await (options.fetch ?? fetch)(`${url.origin}/jobs/${job}/api`, {
      method: 'POST', redirect: 'error', signal: options.signal,
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + capability, Accept: accept},
      body: JSON.stringify(request),
    });
    const bytes = await consumerBytes(response.body, maximum, options.signal);
    if (!response.ok) {
      let failure: unknown;
      try { failure = JSON.parse(bytes.toString('utf8')); } catch {}
      const code = (failure as {error?: {code?: unknown}})?.error?.code;
      throw new JobError('JOB_REQUEST_INVALID', typeof code === 'string' && /^JOB_[A-Z_]+$/.test(code) ? code : 'JOB_REQUEST_INVALID');
    }
    if (response.headers.get('content-type')?.split(';')[0] !== accept) throw new JobError('JOB_REQUEST_INVALID');
    return bytes;
  }
  const bytes = await read(jobRawActMediaType, jobActDeliveryLimit);
  const act = parseConsumerAct(bytes, job, actId);
  const still = 'still' in act ? act.still : undefined;
  const destination = values.get('still-out');
  if (still && destination === undefined) throw new JobError('JOB_STILL_OUTPUT_FAILED');
  let png: Buffer | undefined;
  if (destination !== undefined) {
    if (!still) throw new JobError('JOB_STILL_UNAVAILABLE');
    png = await read('image/png', jobStillByteLimit);
    try {
      if (png.length < 33 || jobHash(png) !== still.sha256) throw new Error('hash');
      validatePngBytes(png, png.readUInt32BE(16), png.readUInt32BE(20));
    } catch { throw new JobError('JOB_STILL_CAPTURE_FAILED'); }
  }
  outputConsumerAct(bytes, png, act, destination, options);
}
