import type { FeedbackCatalog } from './feedback-validation.ts';
import type { HandoffDeclaration, HandoffRecord } from './handoff.ts';
import type { JobPanelComposition } from './job-contract-panels.ts';
import type { JobFileIdentity, JobPreviousBuild } from './job-contract-sources.ts';
import { string } from './manifest-path.ts';
import { fail } from './report.ts';
import { isPlainObject, object } from './value-checks.ts';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface Reference { id: string; label: string; type: 'image' | 'video' | 'pose'; path: string; width?: number; height?: number }
export interface Checkpoint { id: string; title: string; time?: number; animation?: string; reference?: string; note?: string; workspace?: 'modeling' | 'motion'; camera?: { zoom: number; x: number; y: number }; axis?: {id:string;value:number} }
export interface ReviewManifest {
  schema: 'rig-review/1'; id: string; title: string; revision: string; model?: string; frames?: string; motion?: string;
  sceneReport?: JobFileIdentity;
  direction?: string; scene?: string; sets?: string;
  references: Reference[]; animations: { id: string; label?: string; duration?: number }[];
  checkpoints: Checkpoint[]; authoring: { label: string; path: string }[];
  axes: { id: string; label: string; animation: string; min: number; max: number }[];
  audio: { clips: { id: string; label?: string; path: string }[]; cues: { id: string; clip: string; time: number; animation?: string }[] };
  /** Optional producer handoff (#101): package-relative literal paths; checked when the package loads. */
  producer?: HandoffDeclaration;
  panels?: JobPanelComposition;
  previousBuild?: JobPreviousBuild;
}

export interface ReviewedSource { readonly packageRevision:string; readonly viewerVersion:string; readonly runtimeVersion:string; readonly rig:{readonly path:string;readonly sha256:string}|null; readonly motion:{readonly path:string;readonly sha256:string}|null; readonly handoff?:HandoffRecord }

export interface PreviousOpenSource {
  rawManifest: Record<string, unknown> | ReviewManifest;
  files: ReadonlyMap<string, string>;
  playback: {model: JobFileIdentity; atlas: JobFileIdentity; pages: JobFileIdentity[]};
}

export function id(value: unknown, field: string): string { const s = string(value, field); if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(s)) fail(field, 'identifier [A-Za-z0-9][A-Za-z0-9._-], at most 128 characters'); return s; }
export function choice<T extends string>(value: unknown, choices: readonly T[], field: string): T { if (!choices.includes(value as T)) fail(field, choices.join(' | ')); return value as T; }
function number(value: unknown, field: string, min = 0): number { if (typeof value !== 'number' || !Number.isFinite(value) || value < min) fail(field, `finite number >= ${min}`); return value; }
export { number as numberField };
export function optionalString(value: unknown, field: string): string | undefined { return value === undefined ? undefined : string(value, field); }
export function optionalNumber(value: unknown, field: string): number | undefined { return value === undefined ? undefined : number(value, field); }
export function manifestObject(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) fail(field, 'object');
  return value;
}
export function list<T>(value: unknown, field: string, parse: (v: Record<string, unknown>, field: string) => T): T[] {
  if (value === undefined) return []; if (!Array.isArray(value) || value.length > 10000) fail(field, 'array of at most 10000 entries');
  const result: T[] = [];
  for (let i = 0; i < value.length; i++) {
    const at = `${field}[${i}]`;
    if (!Object.hasOwn(value, i)) fail(at, 'object');
    result.push(parse(manifestObject(value[i], at), at));
  }
  const ids = result.filter((v): v is T & { id: string } => !!v && typeof v === 'object' && 'id' in v);
  if (new Set(ids.map(v => v.id)).size !== ids.length) fail(field, 'unique ids'); return result;
}

/** Exact hashed model bytes supply names; absent metadata stays unavailable. */
export function modelNames(model:Record<string,unknown>|null,field:'bones'|'slots'):string[]|null {
  if(model===null||model[field]===undefined)return null;
  const entries=model[field];if(!Array.isArray(entries))fail(`model.${field}`,'array');
  const names=entries.map((value,i)=>string(object(value,`model.${field}[${i}]`).name,`model.${field}[${i}].name`));
  if(new Set(names).size!==names.length)fail(`model.${field}`,'unique names');return names;
}
export function modelAnimations(model:Record<string,unknown>|null):FeedbackCatalog['animations'] {
  if(model===null||model.animations===undefined)return null;
  if(!Array.isArray(model.animations))fail('model.animations','array');
  const animations=model.animations.map((value,i)=>{const v=object(value,`model.animations[${i}]`);return {name:string(v.name,`model.animations[${i}].name`),duration:number(v.duration,`model.animations[${i}].duration`)};});
  if(new Set(animations.map(value=>value.name)).size!==animations.length)fail('model.animations','unique names');return animations;
}
