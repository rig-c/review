import { PNG } from 'pngjs';
import { checkpointEvidencePair } from './checkpoint-evidence-packet.ts';
import { readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import type { JobCheckpointEvidence } from './job-contract.ts';
import { readPreviousDraftBytes, type JobRetainedSource } from './job-source.ts';
import { differencePixels, nativeDifferenceAlignment, type DifferenceRaster } from './parts-comparison.ts';
import { partsDifference, previousDraftDifference, decodeDifferencePng, type PartsViewPackage } from './parts-view.ts';
import { headers, failure } from './job-front-responses.ts';

function differenceResponse(request: Request, raster: DifferenceRaster, counts?: Record<string, string>) {
    const png = new PNG({width: raster.width, height: raster.height});
    png.data = Buffer.from(raster.data);
    return new Response(request.method === 'HEAD' ? null : new Uint8Array(PNG.sync.write(png)),
        {headers: {...headers, 'Content-Type': 'image/png', ...counts}});
}

export function checkpointDifferenceResponse(request: Request, root: string, packet?: JobCheckpointEvidence) {
    const pair = packet && checkpointEvidencePair(packet);
    if (!pair) return failure('CHECKPOINT_EVIDENCE_PAIR_INVALID', 404);
    const decode = (tile: typeof pair.before) =>
        decodeDifferencePng(readCheckpointEvidenceBytes(root, tile, 8 * 1024 * 1024));
    const before = decode(pair.before), after = decode(pair.after);
    if (before.width !== after.width || before.height !== after.height)
        return failure('PARTS_DIFFERENCE_ALIGNMENT', 409, undefined, nativeDifferenceAlignment);
    const result = differencePixels(after, {x:0,y:0,w:after.width,h:after.height}, before, [], 0, false, 'previous-draft');
    return differenceResponse(request, result);
}

export function parseDifferenceQuery(query: URLSearchParams, index: string) {
    const threshold = query.get('threshold'), footprints = query.get('footprints'), operand = query.get('operand');
    if (query.getAll('threshold').length !== 1 || query.getAll('footprints').length !== 1) return null;
    if (!threshold || !/^\d{1,3}$/.test(threshold) || !['true','false'].includes(footprints ?? '')) return null;
    // The existing route's 0 address plus this operand names the whole canvas.
    if (operand !== null && (operand !== 'previous-draft' || index !== '0' || footprints !== 'false' || query.size !== 3))
        return null;
    return {threshold: Number(threshold), footprints: footprints === 'true', operand};
}

export async function partsDifferenceResponse(request: Request, index: string, parts: PartsViewPackage, retained: JobRetainedSource) {
    const query = parseDifferenceQuery(new URL(request.url).searchParams, index);
    if (!query) return failure('JOB_REQUEST_INVALID', 400);
    const {operand, threshold, footprints} = query;
    try {
        if (operand === 'previous-draft') {
            const previous = retained.source.previousDraft;
            if (!previous) return failure('PARTS_DIFFERENCE_UNAVAILABLE', 400);
            const raster = previousDraftDifference(parts,
                readPreviousDraftBytes(retained.snapshotRoot, previous.composites.current, 'current'),
                readPreviousDraftBytes(retained.snapshotRoot, previous.composites.previous, 'previous'), threshold);
            return differenceResponse(request, raster);
        }
        const painting = await partsDifference(parts, Number(index), threshold, footprints);
        return differenceResponse(request, painting, {
            'X-Difference-Count': String(painting.count),
            'X-Difference-Covered': String(painting.covered),
            'X-Difference-Compared': String(painting.compared),
        });
    } catch (error) {
        const code = error instanceof Error ? /^(PARTS_DIFFERENCE_UNAVAILABLE|PARTS_DIFFERENCE_PNG):/.exec(error.message)?.[1] : undefined;
        if (code) return failure(code, 400);
        throw error;
    }
}
