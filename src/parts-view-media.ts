import { type PartsViewPackage } from './parts-view-types.ts';
import { type PartsVerdict, type LegacyPartsVerdictView } from './parts-view-verdict.ts';
import { type VerdictStale } from './parts-view-read.ts';
import { verdictSource, assertPartsUnchanged } from './parts-view-source.ts';
import { basename } from 'node:path';
import { PNG } from 'pngjs';
import { refuse } from './correction-handoff.ts';
import { differencePixels } from './parts-comparison.ts';
import { readFile } from 'node:fs/promises';

/** What the page reads: no absolute path leaves the server but the verdict file's name. */
export function partsViewJson(
  pkg: PartsViewPackage,
  saved: { verdict: PartsVerdict | null; stale: VerdictStale; legacy?: LegacyPartsVerdictView | null },
  previousDraft?: {readonly id:string;readonly revision:string},
) {
  return {
    schema: 'rig-review-parts-view/1',
    mode: pkg.mode,
    title: pkg.title,
    rigSize: pkg.rigSize,
    differenceAvailable: !!pkg.paintingInRig,
    ...(previousDraft ? {previousDraft} : {}),
    painting: pkg.painting ? { sha256: pkg.painting.sha256, width: pkg.painting.width, height: pkg.painting.height } : null,
    sourceHash: verdictSource(pkg).sha256,
    items: pkg.items.map(item => ({
      ...item,
      ...(pkg.mode === 'parts' ? { imageHash: pkg.files.find(f => f.abs === pkg.imagePaths[item.index])?.sha256 } : {}),
    })),
    pages: pkg.pages,
    flags: pkg.flags,
    readings: pkg.readings ?? [],
    flagSources: pkg.flagFiles.map(f => basename(f.abs)),
    flagMissing: pkg.flagNotes,
    verdictFile: basename(pkg.verdictPath),
    verdict: saved.verdict,
    verdictStale: saved.stale,
    ...(saved.legacy ? { legacyVerdict: saved.legacy } : {}),
  };
}

type PartsMediaRead = {kind: 'image' | 'page'; index: number};

/** Match a Parts read at the caller's bound address. */
export function partsReadRequest(path: string, base: string, indexPolicy: 'decimal' | 'canonical' = 'decimal'):
  {kind: 'metadata'} | PartsMediaRead | null {
  if (path === base) return {kind: 'metadata'};
  if (!path.startsWith(base)) return null;
  const match = /^\/(image|page)\/([0-9]+)$/.exec(path.slice(base.length));
  if (!match) return null;
  const digits = match[2]!;
  if (indexPolicy === 'canonical' && digits.length > 1 && digits.startsWith('0')) return null;
  return {kind: match[1] === 'image' ? 'image' : 'page', index: Number(digits)};
}

/** Index → absolute path, for the image routes. */
export function servedImage(pkg: PartsViewPackage, kind: 'image' | 'page', index: number): string | null {
  const list = kind === 'image' ? pkg.imagePaths : pkg.pagePaths;
  return Number.isInteger(index) && index >= 0 && index < list.length ? list[index]! : null;
}

/** Keep a missing media index distinct from a path without a file pin. */
export function partsMediaBinding(pkg: PartsViewPackage, read: PartsMediaRead) {
  const path = servedImage(pkg, read.kind, read.index);
  return path ? {path, pinned: pkg.files.find(file => file.abs === path)} : null;
}

/** Numeric comparison is decoded from bound original PNG bytes on the server, never browser pixels. */
export function decodeDifferencePng(bytes: Buffer): PNG {
  // pngjs normalizes valid PNG colour types and bit depths from the bound bytes.
  try { return PNG.sync.read(bytes); }
  catch { return refuse('PARTS_DIFFERENCE_PNG', 'decodable PNG operands required'); }
}

export function previousDraftDifference(pkg: PartsViewPackage, current: Buffer, previous: Buffer, threshold: number) {
  if (pkg.mode !== 'parts' || !pkg.rigSize) {
    return refuse('PARTS_DIFFERENCE_UNAVAILABLE', 'declared rig canvas required');
  }
  const [w, h] = pkg.rigSize;
  return differencePixels(decodeDifferencePng(current), {x:0,y:0,w,h}, decodeDifferencePng(previous),
    [], threshold, false, 'previous-draft');
}

export async function partsDifference(pkg: PartsViewPackage, index: number, threshold: number, footprints: boolean) {
  await assertPartsUnchanged(pkg);
  if (!pkg.paintingInRig) {
    refuse('PARTS_DIFFERENCE_UNAVAILABLE', 'declared painting_in_rig required; legacy records remain readable');
  }
  const item = pkg.items[index];
  if (pkg.mode !== 'parts' || !Number.isInteger(index) || !item) {
    refuse('PARTS_DIFFERENCE_UNAVAILABLE', 'known original part required');
  }
  const decode = async (path: string) => decodeDifferencePng(await readFile(path));
  const painting = await decode(pkg.paintingInRig!.abs);
  const part = await decode(pkg.imagePaths[index]!);
  const fronts = footprints
    ? await Promise.all(
        pkg.items
          .filter(
            f =>
              f.index > index &&
              f.x < item!.x + item!.w &&
              f.x + f.w > item!.x &&
              f.y < item!.y + item!.h &&
              f.y + f.h > item!.y,
          )
          .map(async box => ({ box, raster: await decode(pkg.imagePaths[box.index]!) })),
      )
    : [];
  const result = differencePixels(part, item!, painting, fronts, threshold, footprints);
  await assertPartsUnchanged(pkg);
  return result;
}
