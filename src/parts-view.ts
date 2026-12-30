/**
 * The parts and atlas view (#348): every part as an image, before any rig is built, and the atlas a built rig ships.
 *
 * Two inputs can be read (only parts mode opens the parts workspace):
 * - **parts mode** — a parts package as rig-parts assemble writes it: `parts.json` (draw order, back first) beside
 *   `parts/<name>.png`, each PNG cropped to its own box at `x`/`y` in rig pixels;
 * - **atlas mode** — a review package (or rig-parts build root) whose compiled model declares `pages[].regions[]`.
 *
 * Producer flags are read from the files rig-parts writes and shown on their part; nothing is re-measured here:
 * - `mesh_report.json` rows: `contour.bridges.faint[]` (rig-parts #326), each a faint island the mesh left out;
 * - `check.json`: read-only row metadata drives display counts; the historical FAIL/WARN extraction below
 *   stays separate for verdict/2 compatibility. No display classification rewrites saved flag IDs.
 *
 * Historical sign-offs such as `rig-review-parts-verdict/2` (docs/PARTS_VIEW.md) can be read beside `parts.json`.
 * Their `source.sha256` is the sha256 over the UTF-8 lines `<path>\t<sha256>\n`, sorted by path bytewise, where every path
 * is relative to the verdict file's directory. rig-c/create recomputes it, so the definition is fixed here.
 */
export { PARTS_VERDICT_SCHEMA, type LegacyVerdictSchema, PARTS_VERDICT_FILE, PARTS_NOTE_LIMIT, type PartsViewMode, type PartOutcome, type VerdictStatus, type LegacyVerdictStatus, type HashedFile, type PartMesh, type ViewItem, type ViewPage, type ProducerFlag, type PartsViewPackage, type PartsViewOptions } from './parts-view-types.ts';
export { insideRoot, sourceSha256, verdictSource, assertPartsUnchanged } from './parts-view-source.ts';
export { meshReportFlags, PROBLEM_STATUSES, checkFlags, checkReadings } from './parts-view-flags.ts';
export { readPartMeshes, resolvePartsPaintingInRig, loadPartsAtlas, loadPartsView, assertPartsCanOpen, assertVerdictDestination } from './parts-view-load.ts';
export { type PartsVerdict, parseCommentsPartsVerdict, type LegacyPartsVerdictView, type LegacyPartsVerdictRecord, type VerdictSubmission, itemNames, buildVerdict } from './parts-view-verdict.ts';
export { type VerdictStale, readVerdict, readPartsVerdictForCli, readPartsVerdictExport } from './parts-view-read.ts';
export { partsViewJson, partsReadRequest, servedImage, partsMediaBinding, decodeDifferencePng, previousDraftDifference, partsDifference } from './parts-view-media.ts';
export { exportPartsVerdict, exportPartsCorrection } from './parts-view-export.ts';
