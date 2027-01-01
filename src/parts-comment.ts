/** Closed parts evidence. No synthetic model, frame, slot or package identity. */
import type { PartsComparison } from './parts-comparison.ts';
import {
  dense, exact, fail, hash, obj, parseBindings, parseCrop, parseRegion, parseView, safeBounds, token,
} from './parts-comment-fields.ts';
import type { MarkRegion } from './stage-comment.ts';
import type { JobCommentPartsAnchor, JobComment } from './job-contract.ts';

export { hash };

const PARTS_COMMENT_SCHEMA = 'rig-review-parts-comment/1' as const;
const PARTS_ISSUE_SCHEMA = 'rig-review-parts-comment/2' as const;

interface PartsCrop {
  path: string;
  sha256: string;
  width: number;
  height: number;
}

export interface PartsComment {
  schema: typeof PARTS_COMMENT_SCHEMA;
  id: string;
  summary: string;
  part: string;
  imageHash: string;
  sourceHash: string;
  imageRegion: MarkRegion;
  rigRegion: MarkRegion;
  view: {
    camera: { zoom: number; center: { x: number; y: number }; viewport: { width: number; height: number } };
    cameraSync: boolean;
    referenceCamera: { zoom: number; center: { x: number; y: number }; viewport: { width: number; height: number } } | null;
    background: string;
    alpha: boolean;
    footprints: boolean;
    mesh: boolean;
    comparison?: PartsComparison;
  };
  crop: PartsCrop & { png: string };
  nativeCrop: PartsCrop | null;
}

export interface PartsIssue {
  schema: typeof PARTS_ISSUE_SCHEMA;
  id: string;
  summary: string;
  parts: { name: string; imageHash: string }[];
  sourceHash: string;
  rigRegion: MarkRegion;
  imageRegion: MarkRegion | null;
  view: PartsComment['view'] & { mode: 'item' | 'assembled'; visibleLayers?: { name: string; imageHash: string }[] };
  crop: PartsCrop & { png?: string };
  nativeCrop: PartsCrop | null;
}

export function parsePartsComment(raw: unknown, prepared = true): PartsComment {
  const v = obj(raw);
  exact(v, ['schema', 'id', 'summary', 'part', 'imageHash', 'sourceHash', 'imageRegion', 'rigRegion', 'view', 'crop', 'nativeCrop']);
  if (
    v.schema !== PARTS_COMMENT_SCHEMA ||
    typeof v.id !== 'string' ||
    !v.id ||
    v.id.length > 128 ||
    typeof v.summary !== 'string' ||
    !v.summary.trim() ||
    v.summary.length > 1000 ||
    typeof v.part !== 'string' ||
    !v.part ||
    v.part.length > 512 ||
    !hash(v.imageHash) ||
    !hash(v.sourceHash)
  ) {
    fail('PARTS_COMMENT_INVALID', 'schema, text or source binding');
  }
  parseRegion(v.imageRegion, true);
  parseRegion(v.rigRegion, false);
  parseView(v.view, false);
  parseCrop(v.crop, true);
  if (v.nativeCrop !== null || prepared) {
    parseCrop(v.nativeCrop, false);
  }
  return v as unknown as PartsComment;
}

export function parsePartsIssue(raw: unknown, prepared = true, allowLegacy = false, requireInlinePng = true): PartsIssue {
  const v = obj(raw);
  if (allowLegacy && v.schema === PARTS_COMMENT_SCHEMA) {
    const c = parsePartsComment(raw, prepared);
    return {
      schema: PARTS_ISSUE_SCHEMA,
      id: c.id,
      summary: c.summary,
      parts: [{ name: c.part, imageHash: c.imageHash }],
      sourceHash: c.sourceHash,
      rigRegion: c.rigRegion,
      imageRegion: c.imageRegion,
      view: { ...c.view, mode: 'item' },
      crop: c.crop,
      nativeCrop: c.nativeCrop,
    };
  }
  exact(v, ['schema', 'id', 'summary', 'parts', 'sourceHash', 'imageRegion', 'rigRegion', 'view', 'crop', 'nativeCrop']);
  if (
    v.schema !== PARTS_ISSUE_SCHEMA ||
    !token(v.id) ||
    typeof v.summary !== 'string' ||
    !v.summary.trim() ||
    v.summary.length > 1000 ||
    !hash(v.sourceHash) ||
    !Array.isArray(v.parts) ||
    v.parts.length < 1 ||
    v.parts.length > 1000
  ) {
    fail('PARTS_COMMENT_INVALID', 'schema, text or source binding');
  }
  parseBindings(v.parts, 'part binding');
  const view = parseView(v.view, true);
  if (view.mode === 'item') {
    if (v.parts.length !== 1 || v.imageRegion === null) {
      fail('PARTS_COMMENT_INVALID', 'item view requires a single part and imageRegion');
    }
    parseRegion(v.imageRegion, true);
    parseRegion(v.rigRegion, false);
    if (v.nativeCrop !== null || prepared) {
      parseCrop(v.nativeCrop, false);
    }
  } else {
    if (v.imageRegion !== null) {
      fail('PARTS_COMMENT_INVALID', 'assembled view requires null imageRegion');
    }
    parseRegion(v.rigRegion, true);
    if (v.nativeCrop !== null) {
      fail('PARTS_COMMENT_CROP_INVALID', 'assembled view requires null nativeCrop');
    }
  }
  parseCrop(v.crop, true, requireInlinePng);
  return v as unknown as PartsIssue;
}

/** Drag edges snap outward to whole native pixels. OOB is refused by the binding check, never clipped. */
export function snapImageRegion(r: MarkRegion): MarkRegion {
  if (!safeBounds(r.x, r.y, r.width, r.height)) fail('PARTS_COMMENT_INVALID', 'finite region required');
  if (r.width <= 0 || r.height <= 0) {
    return { x: Math.floor(r.x), y: Math.floor(r.y), width: 0, height: 0 };
  }
  const x = Math.floor(r.x);
  const y = Math.floor(r.y);
  return { x, y, width: Math.ceil(r.x + r.width) - x, height: Math.ceil(r.y + r.height) - y };
}

function assertPartsCommentBinding(
  c: PartsComment,
  item: { name: string; x: number; y: number; w: number; h: number },
  imageHash: string,
  sourceHash: string,
): void {
  if (c.part !== item.name) {
    fail('PARTS_COMMENT_PART_MISMATCH', 'comment belongs to another part');
  }
  if (c.imageHash !== imageHash || c.sourceHash !== sourceHash) {
    fail('PARTS_COMMENT_STALE_SOURCE', 'original image or package source hash differs');
  }
  const camera = c.view.camera;
  const fit = Math.max(0.001, Math.min((camera.viewport.width - 24) / item.w, (camera.viewport.height - 24) / item.h));
  if (camera.zoom < Math.min(fit, 1)) {
    fail('PARTS_CAMERA_RANGE', 'native zoom below fit/1 minimum');
  }
  const r = c.imageRegion;
  if (r.width * r.height > 16777216) {
    fail('PARTS_COMMENT_CROP_LIMIT', 'native crop exceeds 16 million pixels');
  }
  if (r.x < 0 || r.y < 0 || r.x + r.width > item.w || r.y + r.height > item.h) {
    fail('PARTS_COMMENT_OUT_OF_BOUNDS', 'region exceeds original image');
  }
  if (c.rigRegion.x !== item.x + r.x || c.rigRegion.y !== item.y + r.y || c.rigRegion.width !== r.width || c.rigRegion.height !== r.height) {
    fail('PARTS_COMMENT_RIG_REGION', 'rig region must be exact placement plus image region');
  }
}

export function assertPartsIssueBinding(
  c: PartsIssue,
  items: ReadonlyMap<string, { name: string; x: number; y: number; w: number; h: number; imageHash: string }>,
  sourceHash: string,
): void {
  if (c.sourceHash !== sourceHash) {
    fail('PARTS_COMMENT_STALE_SOURCE', 'original image or package source hash differs');
  }
  for (const layer of c.view.visibleLayers ?? []) {
    const item = items.get(layer.name);
    if (!item || item.name !== layer.name) fail('PARTS_COMMENT_PART_MISMATCH', 'visible layer belongs to another part');
    if (item.imageHash !== layer.imageHash) fail('PARTS_COMMENT_STALE_SOURCE', 'visible layer image hash differs');
  }
  const matchedItems: { name: string; x: number; y: number; w: number; h: number; imageHash: string }[] = [];
  for (const p of c.parts) {
    const item = items.get(p.name);
    if (!item || item.name !== p.name) {
      return fail('PARTS_COMMENT_PART_MISMATCH', 'comment belongs to another part');
    }
    if (p.imageHash !== item.imageHash) {
      return fail('PARTS_COMMENT_STALE_SOURCE', 'original image or package source hash differs');
    }
    if (!safeBounds(item.x, item.y, item.w, item.h) || item.w <= 0 || item.h <= 0) {
      fail('PARTS_COMMENT_OUT_OF_BOUNDS', 'invalid part placement');
    }
    matchedItems.push(item);
  }
  if (c.view.mode === 'item') {
    const item = matchedItems[0]!;
    assertPartsCommentBinding(
      {
        ...c,
        schema: PARTS_COMMENT_SCHEMA,
        part: item.name,
        imageHash: c.parts[0]!.imageHash,
        imageRegion: c.imageRegion!,
        crop: { ...c.crop, png: c.crop.png ?? '' },
      },
      item,
      item.imageHash,
      sourceHash,
    );
    return;
  }
  const r = c.rigRegion;
  if (![r.x, r.y, r.width, r.height].every(Number.isSafeInteger)) {
    fail('PARTS_COMMENT_FRACTIONAL', 'rig coordinates must be integer pixels');
  }
  const minX = Math.min(...matchedItems.map(i => i.x));
  const minY = Math.min(...matchedItems.map(i => i.y));
  const maxX = Math.max(...matchedItems.map(i => i.x + i.w));
  const maxY = Math.max(...matchedItems.map(i => i.y + i.h));
  if (r.x < minX || r.y < minY || r.x + r.width > maxX || r.y + r.height > maxY) {
    fail('PARTS_COMMENT_OUT_OF_BOUNDS', 'region exceeds union of issue parts');
  }
}

/** The pointed issues of an act@6 Parts verdict: its comments with Parts anchors, in stored order. */
export function commentPartsIssues(comments: readonly JobComment[]): PartsIssue[] {
  return dense(comments).flatMap(comment => comment.anchor && Object.hasOwn(comment.anchor, 'schema') ?
    [{...structuredClone(comment.anchor), summary: comment.text} as PartsIssue] : []);
}

/** Pointed Parts issues keep their source-bound anchor; the summary becomes the comment text. */
export function partsIssueComments(issues: readonly PartsIssue[]): {text: string; anchor: JobCommentPartsAnchor}[] {
  return dense(issues).map(({summary, ...anchor}) => ({text: summary, anchor: structuredClone(anchor)}));
}
