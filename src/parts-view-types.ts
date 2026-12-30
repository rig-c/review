export const PARTS_VERDICT_SCHEMA = 'rig-review-parts-verdict/4';
export const LEGACY_VERDICT_SCHEMAS = ['rig-review-parts-verdict/1', 'rig-review-parts-verdict/2', 'rig-review-parts-verdict/3'] as const;
export type LegacyVerdictSchema = typeof LEGACY_VERDICT_SCHEMAS[number];
export const PARTS_VERDICT_FILE = 'parts-review.json';
export const PARTS_NOTE_LIMIT = 10000;
export type PartsViewMode = 'parts' | 'atlas';
export type PartOutcome = 'pending' | 'clean' | 'flagged';
export type VerdictStatus = 'approved' | 'changes-requested';
export type LegacyVerdictStatus = 'pending' | 'approved' | 'changes-requested';

/** One file the verdict rests on: `path` relative to the verdict file's directory, POSIX separators. */
export interface HashedFile { path: string; bytes: number; sha256: string }
export interface LocalFile { abs: string; bytes: number; sha256: string; declaredPath?: string }

/** A part (parts mode) or a named region (atlas mode). Boxes are rig px (parts) or page px (atlas). */
export interface PartMesh { vertices: number[]; triangles: number[]; figures: Record<string, unknown>; width: number; height: number; image: string }
export interface ViewItem {
  mesh?: PartMesh;
  meshUnavailable?: 'PARTS_MESH_GENERATED';
  name: string;
  /** Draw order, back first (parts mode); the region's place in the atlas file (atlas mode). */
  index: number;
  x: number; y: number; w: number; h: number;
  /** Atlas mode only: the page the region is packed on, and its packing rotation. */
  page?: string; degrees?: number;
  /** Parts mode: served at `/api/parts/image/<index>`. */
  image?: boolean;
}
export interface ViewPage { name: string; width: number; height: number; index: number }

/** A producer flag on one item. `id` is stable for the same producer file, and is what the verdict records. */
export type ProducerFlag =
  | { id: string; item: string; source: 'mesh_report'; kind: 'faint'; art: number; maxAlpha: number; box: [number, number, number, number] }
  | { id: string; item: string; source: 'check'; kind: 'check'; path: string; line: string;
      /** The top-level check.json key the line sits under, the gate's status when it is a gate, and the object as written. */
      root: string; status: string | null; entry: Record<string, unknown>;
      classification?: 'part' | 'pair' | 'evidence' | 'unclassified' };

export interface PartsViewPackage {
  paintingInRig?: LocalFile & {width:number;height:number;declaredPath:string};
  painting?:{sha256:string;width:number;height:number;abs:string};
  mode: PartsViewMode;
  root: string;
  title: string;
  rigSize: [number, number] | null;
  items: ViewItem[];
  pages: ViewPage[];
  flags: ProducerFlag[];
  /** Read-only check presentation; never serialized into verdict/2. */
  readings?: ProducerFlag[];
  /** The files the sign-off rests on (parts.json and every part PNG; or the model and every page). */
  files: LocalFile[];
  /** The producer files the flags were read from. */
  flagFiles: LocalFile[];
  /** Where flags were looked for and not found, said in words. */
  flagNotes: string[];
  /** Additional package/producer inputs protected from verdict writes, without changing verdict identity. */
  protectedPaths?: string[];
  verdictPath: string;
  /** Absolute paths, served by index. */
  imagePaths: string[];
  pagePaths: string[];
}

export interface PartsViewOptions { rig?: string; meshReport?: string; check?: string; verdict?: string; painting?: string; paintingRoot?: string }
