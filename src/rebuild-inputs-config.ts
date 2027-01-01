import { object } from './value-checks.ts';

/** The config's `constraints` list as written, or null when it has none. */
export function configConstraints(configText: string): unknown[] | null {
  const list = object(JSON.parse(configText), 'config').constraints;
  return Array.isArray(list) ? list : null;
}

export interface ContourPart { name: string; regions: unknown[]; entry: Record<string, unknown> }

/** The config's `bones` list as written (#109), or null when it states none. */
export function configBonesList(configText: string): unknown[] | null {
  const list = object(JSON.parse(configText), 'config').bones;
  return Array.isArray(list) ? list : null;
}

/**
 * The config's sections the Rig fields block edits (#110), as written: `regions`, `motion.blink`, `stops`, `bones` and
 * `turn` (an absent section is left out). The block reads them with `rigFieldsSource` (`src/rig-fields.ts`).
 */
export function configFields(configText: string): Record<string, unknown> {
  const config = object(JSON.parse(configText), 'config'), motion = config.motion, out: Record<string, unknown> = {};
  for (const key of ['regions', 'stops', 'bones', 'turn']) if (config[key] !== undefined) out[key] = config[key];
  if (motion && typeof motion === 'object' && !Array.isArray(motion) && (motion as Record<string, unknown>).blink !== undefined) out.motion = { blink: (motion as Record<string, unknown>).blink };
  return out;
}

/**
 * #115: what the Cuts block edits, as written — `assemble.plan`, `assemble.cuts`, `assemble.patches` (each only when
 * the config states it) and `limbs` — read by `cutsSource` (`src/cut-edits.ts`).
 */
export function configCuts(configText: string): Record<string, unknown> {
  const config = object(JSON.parse(configText), 'config'), assemble = config.assemble, out: Record<string, unknown> = {};
  if (assemble && typeof assemble === 'object' && !Array.isArray(assemble)) {
    const a = assemble as Record<string, unknown>, kept: Record<string, unknown> = {};
    for (const key of ['plan', 'cuts', 'patches']) if (a[key] !== undefined) kept[key] = a[key];
    out.assemble = kept;
  }
  if (config.limbs !== undefined) out.limbs = config.limbs;
  // #184: the Cuts panel must see the config's `regions`, or a new part's `add /regions {}` replaces every existing one.
  if (config.regions !== undefined) out.regions = config.regions;
  return out;
}

/** Every `meshes.<part>` entry as written (#106: the Mesh panel starts from the config's own entry). */
export function configMeshes(configText: string): Record<string, unknown> {
  const meshes = object(JSON.parse(configText), 'config').meshes;
  return meshes && typeof meshes === 'object' && !Array.isArray(meshes) ? meshes as Record<string, unknown> : {};
}

/** Config meshes whose entry is a contour (the only mode with regions); its regions as written. */
export function contourParts(configText: string): ContourPart[] {
  const config = object(JSON.parse(configText), 'config'), meshes = config.meshes;
  if (!meshes || typeof meshes !== 'object' || Array.isArray(meshes)) return [];
  return Object.entries(meshes as Record<string, unknown>).flatMap(([name, entry]) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const contour = (entry as Record<string, unknown>).contour;
    if (!contour || typeof contour !== 'object' || Array.isArray(contour)) return [];
    const regions = (contour as Record<string, unknown>).regions;
    return [{ name, regions: Array.isArray(regions) ? regions : [], entry: entry as Record<string, unknown> }];
  });
}

export const namedFile = (doc: unknown, keys: readonly string[]): unknown => keys.reduce<unknown>((value, key) =>
  value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key] : undefined, doc);
