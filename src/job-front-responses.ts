import type { JobErrorCode, JobResult } from './job-contract.ts';
import { jobHash } from './job-api.ts';

export const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
/** #1050 cache policy. Every capability-bearing or computed response keeps `no-store` (`headers`).
 * A sealed snapshot file is served only under its publication's instance route, whose publication id is new on every
 * publish and whose instance key binds the source hash, and the seal refuses any other bytes: one URL, one content.
 * `private` because the loopback server holds one user's work and no shared cache may keep it. */
export const sealedHeaders = (sha256: string) => ({...headers, 'Cache-Control': 'private, max-age=31536000, immutable', ETag: `"${sha256}"`});
/** The shipped page files keep one URL across review upgrades: revalidate each load (the job liveness gate still runs). */
const resourceHashes = new WeakMap<object, string>();
export async function shippedResource(request: Request, body: BodyInit, type: string): Promise<Response> {
    // Bun's bundle is a BuildArtifact: Blob-like, not a Blob instance. Its hash is kept for the artifact's life.
    const blob = typeof body === 'object' && 'arrayBuffer' in body && typeof body.arrayBuffer === 'function' ? body as {arrayBuffer(): Promise<ArrayBuffer>} : null;
    let hash = blob ? resourceHashes.get(blob) : undefined;
    if (!hash && (typeof body === 'string' || body instanceof Uint8Array || blob)) {
        hash = jobHash(blob ? new Uint8Array(await blob.arrayBuffer()) : body as string | Uint8Array);
        if (blob) resourceHashes.set(blob, hash);
    }
    const etag = hash ? `"${hash}"` : null;
    const responseHeaders = {...headers, 'Content-Type': type, ...(etag ? {'Cache-Control': 'no-cache', ETag: etag} : {})};
    if (etag && request.headers.get('if-none-match') === etag) return new Response(null, {status: 304, headers: responseHeaders});
    return new Response(request.method === 'HEAD' ? null : body, {headers: responseHeaders});
}
interface CropFailureDiagnostic {
    field: string;
    expected: string | number[];
    received: string | number[];
}
export function failure(code: string, status: number, diagnostic?: CropFailureDiagnostic, message = code): Response {
    return Response.json({ ok: false, error: { code, message, ...(diagnostic ? {diagnostic} : {}) } }, { status, headers });
}

/** Explain an existing rejection without returning body text, filesystem paths or PNG bytes. */
export function cropFailureDiagnostic(error: unknown, raw: unknown): CropFailureDiagnostic {
    const message = error instanceof Error ? error.message : '';
    const invariants: Record<string, [string, string]> = {
        'PARTS_COMMENT_RIG_REGION: rig region must be exact placement plus image region': ['rigRegion', 'exact placement plus imageRegion'],
        'PARTS_COMMENT_OUT_OF_BOUNDS: region exceeds original image': ['imageRegion', 'inside original image bounds'],
        'PARTS_COMMENT_OUT_OF_BOUNDS: region exceeds union of issue parts': ['rigRegion', 'inside union of bound parts'],
        'PARTS_CAMERA_RANGE: native zoom below fit/1 minimum': ['view.camera.zoom', 'at least min(fit, 1)'],
        'PARTS_CAMERA_RANGE: native scale or camera extent': ['view.camera', 'bounded positive zoom and viewport'],
        'PARTS_COMMENT_IMAGE_SIZE: original dimensions differ from placement': ['part.image.dimensions', 'equal retained placement dimensions'],
        'PARTS_COMMENT_CROP_INVALID: bounded content-addressed crop': ['crop', 'bounded content-addressed PNG metadata'],
        'COMMENT_CROP_INVALID: bounded content-addressed PNG required': ['crop', 'bounded content-addressed PNG'],
        'COMMENT_CROP_INVALID: expected noninterlaced 8-bit RGB/RGBA': ['crop.png.format', 'noninterlaced 8-bit RGB/RGBA'],
        'COMMENT_CROP_INVALID: truncated PNG chunk': ['crop.png.chunks', 'complete chunks'],
        'COMMENT_CROP_INVALID: PNG chunk length': ['crop.png.chunk.length', 'inside PNG byte bounds'],
        'COMMENT_CROP_INVALID: PNG chunk CRC': ['crop.png.chunk.crc', 'matching CRC'],
        'COMMENT_CROP_INVALID: static PNG required': ['crop.png.animation', 'static PNG'],
        'COMMENT_CROP_INVALID: PNG end': ['crop.png.end', 'final empty IEND'],
        'COMMENT_CROP_INVALID: PNG data/end missing': ['crop.png.data', 'IDAT and IEND present'],
        'COMMENT_CROP_INVALID: bounded PNG data decode': ['crop.png.data', 'bounded decodable scanlines'],
        'COMMENT_CROP_INVALID: PNG scanlines': ['crop.png.scanlines', 'exact dimensions and valid filters'],
        'COMMENT_CROP_PATH: existing crop is not the bound regular PNG': ['crop.storage', 'regular file with matching SHA-256'],
        'COMMENT_CROP_PATH: regular state directory required': ['crop.storage', 'regular state directory'],
    };
    // Inspect metadata only after the existing validator reports this exact invariant.
    if (message === 'COMMENT_CROP_INVALID: PNG signature, dimensions or SHA-256 differ' &&
        raw && typeof raw === 'object' && 'crop' in raw) {
        const crop = raw.crop as {png?: unknown; sha256?: unknown; width?: unknown; height?: unknown} | null;
        if (crop && typeof crop.png === 'string' && crop.png.length <= 200000 &&
            typeof crop.sha256 === 'string' && /^[a-f0-9]{64}$/.test(crop.sha256)) {
            const bytes = Buffer.from(crop.png.slice('data:image/png;base64,'.length), 'base64');
            const hash = jobHash(bytes);
            if (hash !== crop.sha256) return {field: 'crop.sha256', expected: crop.sha256, received: hash};
            if (bytes.length >= 24 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
                typeof crop.width === 'number' && typeof crop.height === 'number' &&
                (crop.width !== bytes.readUInt32BE(16) || crop.height !== bytes.readUInt32BE(20))) {
                return {field: 'crop.dimensions', expected: [crop.width, crop.height],
                    received: [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]};
            }
        }
        return {field: 'crop.png.signature', expected: 'PNG signature and IHDR', received: 'invalid'};
    }
    const invariant = Object.hasOwn(invariants, message) ? invariants[message] : undefined;
    return invariant ? {field: invariant[0], expected: invariant[1], received: 'rejected by existing validator'} :
        {field: 'partsComment.prepare', expected: 'valid source-bound crop and writable evidence state', received: 'unclassified rejection'};
}
export const errorStatus: Partial<Record<JobErrorCode, number>> = {
    JOB_REQUEST_INVALID: 400,
    JOB_BODY_LIMIT: 413,
    JOB_LOOPBACK_REQUIRED: 403,
    JOB_CAPABILITY_REQUIRED: 403,
    JOB_AUTHORITY_REFUSED: 403,
    JOB_UNKNOWN: 404,
    JOB_PUBLICATION_UNKNOWN: 404,
    JOB_ACT_UNKNOWN: 404,
};
export function result<Value>(value: JobResult<Value>): Response {
    const status = value.ok ? 200 : errorStatus[value.error.code] ?? 409;
    return Response.json(value, { status, headers });
}
