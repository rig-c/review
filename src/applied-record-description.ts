import { parsePointer, type PatchOp } from './config-patch.ts';
import { isObject } from './setup-mesh.ts';
import { isPlainObject } from './value-checks.ts';
import { hasOperations, patchOpPanel, type AppliedPatchPanel } from './applied-patch-panels.ts';

export type RebuildPanelKind =
  | 'chest'
  | 'mesh-edit'
  | 'mesh'
  | 'bones'
  | 'rig-fields'
  | 'cuts'
  | 'cloth'
  | 'physics'
  | 'idle'
  | 'retarget'
  | 'animation';

export const REBUILD_PANEL_KINDS: readonly RebuildPanelKind[] = [
  'chest',
  'mesh-edit',
  'mesh',
  'bones',
  'rig-fields',
  'cuts',
  'cloth',
  'physics',
  'idle',
  'retarget',
  'animation',
];

export interface RebuildHandoffContext {
  constraints?: readonly unknown[] | null;
  bones?: readonly unknown[] | null;
  fields?: Record<string, unknown> | null;
  cuts?: { config?: Record<string, unknown> | null } | null;
  idle?:
    | {
        tracks?: readonly unknown[] | null;
        blink?: Record<string, unknown> | null;
        source?: { available: boolean; source?: { tracks?: readonly unknown[] | null; blink?: unknown } };
      }
    | null;
  cloth?: { recipes?: Record<string, unknown> | null } | null;
  meshes?: Record<string, unknown> | null;
  animations?: { text?: string | null } | null;
}

function walkTokens(root: unknown, tokens: readonly string[]): unknown {
  let cur: unknown = root;
  for (const token of tokens) {
    if (Array.isArray(cur)) {
      const idx = Number(token);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length || String(idx) !== token || !Object.hasOwn(cur, idx)) return undefined;
      cur = cur[idx];
    } else if (isObject(cur) && Object.hasOwn(cur, token)) {
      cur = cur[token];
    } else {
      return undefined;
    }
  }
  return cur;
}

function lookupHandoffValue(handoff: RebuildHandoffContext | null | undefined, tokens: readonly string[]): unknown {
  if (!handoff || !tokens.length) return undefined;
  if (isObject(handoff.cuts?.config)) {
    const fromConfig = walkTokens(handoff.cuts.config, tokens);
    if (fromConfig !== undefined) return fromConfig;
  }
  if (tokens[0] === 'constraints' && Array.isArray(handoff.constraints)) {
    return walkTokens(handoff.constraints, tokens.slice(1));
  }
  if (tokens[0] === 'bones' && Array.isArray(handoff.bones)) {
    return walkTokens(handoff.bones, tokens.slice(1));
  }
  if (tokens[0] === 'meshes' && isObject(handoff.meshes)) {
    return walkTokens(handoff.meshes, tokens.slice(1));
  }
  if (tokens[0] === 'cloth' && isObject(handoff.cloth?.recipes)) {
    return walkTokens(handoff.cloth.recipes, tokens.slice(1));
  }
  if (tokens[0] === 'motion' && tokens[1] === 'tracks') {
    const tracks = Array.isArray(handoff.idle?.tracks)
      ? handoff.idle!.tracks
      : handoff.idle?.source?.available && Array.isArray(handoff.idle.source.source?.tracks)
        ? handoff.idle.source.source.tracks
        : null;
    if (tracks) return walkTokens(tracks, tokens.slice(2));
  }
  if (tokens[0] === 'motion' && tokens[1] === 'blink') {
    const blink = isObject(handoff.idle?.blink)
      ? handoff.idle!.blink
      : handoff.idle?.source?.available && isObject(handoff.idle.source.source?.blink)
        ? handoff.idle.source.source.blink
        : null;
    if (blink) return walkTokens(blink, tokens.slice(2));
  }
  if (isObject(handoff.fields)) {
    return walkTokens(handoff.fields, tokens);
  }
  return undefined;
}

function formatShortValue(v: unknown): string {
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v);
  if (typeof v === 'string') return v.length > 24 ? `${JSON.stringify(v.slice(0, 21))}…` : JSON.stringify(v);
  if (Array.isArray(v)) {
    const text = `[${v.map(x => (typeof x === 'number' ? String(x) : JSON.stringify(x))).join(', ')}]`;
    return text.length > 36 ? `${text.slice(0, 33)}…]` : text;
  }
  const text = JSON.stringify(v);
  return text && text.length > 36 ? `${text.slice(0, 33)}…` : String(text);
}

function formatTransition(label: string, op: PatchOp, from: unknown): string {
  if (op.op === 'remove') return `${label} removed`;
  const toText = formatShortValue(op.value);
  if (from !== undefined) return `${label} ${formatShortValue(from)} → ${toText}`;
  return `${label} → ${toText}`;
}

export function summarizeList(items: readonly string[], max = 2): string {
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} (+${items.length - max} more)`;
}

export const refuseDropStatement = (detail: string): never => {
  throw new Error(`APPLIED_DROP_STATEMENT_UNAVAILABLE: ${detail}`);
};

/** Describe a patch using the same panel classification used by applied marks. */
export function describePatch(
  schema: string, record: Record<string, unknown>, handoff?: RebuildHandoffContext | null,
): {panel: AppliedPatchPanel | 'mesh'; part?: string; summary: string} {
  const patch = isPlainObject(record.patch) ? record.patch : null;
  const ops = patch && Array.isArray(patch.ops) ? (patch.ops as PatchOp[]) : null;
  if (!ops || !hasOperations(ops)) return refuseDropStatement(`${schema} has no patch ops`);
  const panels = new Set<AppliedPatchPanel | 'mesh'>();
  for (const op of ops) {
    const p = patchOpPanel(record.op, op);
    if (!p) return refuseDropStatement(`${schema} op ${JSON.stringify(op?.path)} has no panel owner`);
    panels.add(p);
  }
  if (panels.size !== 1) {
    return refuseDropStatement(`${schema} mixes multiple panels (${[...panels].join(', ')})`);
  }
  const panel = [...panels][0]!;
  if (panel === 'mesh') {
    const firstTokens = parsePointer(ops[0]!.path);
    const part = firstTokens[1];
    if (!part) return refuseDropStatement(`${schema} remesh op is missing part`);
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const field = tokens.slice(2).join('/') || part;
      return formatTransition(field, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'mesh', part, summary: `Mesh ${part} ${summarizeList(items)}` };
  }
  if (panel === 'physics') {
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const field = tokens.slice(2).join('/') || op.path;
      return formatTransition(field, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'physics', summary: `Physics ${summarizeList(items)}` };
  }
  if (panel === 'bones') {
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const field = tokens.slice(2).join('/');
      const label = [op.name, field].filter(Boolean).join(' ') || op.path;
      return formatTransition(label, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'bones', summary: `Bones ${summarizeList(items)}` };
  }
  if (panel === 'idle') {
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const tail = tokens[1] === 'tracks' ? tokens.slice(3).join('/') || 'track' : tokens.slice(1).join('/');
      const label = op.name ? `${op.name} ${tail}` : tail || op.path;
      return formatTransition(label, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'idle', summary: `Idle ${summarizeList(items)}` };
  }
  if (panel === 'rig-fields') {
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const label = op.name ? `${op.name} ${tokens.slice(2).join('/') || tokens.at(-1)}` : tokens.join('/');
      return formatTransition(label, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'rig-fields', summary: `Rig fields ${summarizeList(items)}` };
  }
  if (panel === 'cuts') {
    const items = ops.map(op => {
      const tokens = parsePointer(op.path);
      const tail = tokens.slice(3).join('/') || tokens.slice(1).join('/');
      const label = op.name ? `${op.name} ${tail}` : tail || op.path;
      return formatTransition(label, op, lookupHandoffValue(handoff, tokens));
    });
    return { panel: 'cuts', summary: `Cuts ${summarizeList(items)}` };
  }
  const items = ops.map(op => {
    const tokens = parsePointer(op.path);
    const label = tokens.slice(1).join(' ') || op.path;
    return formatTransition(label, op, lookupHandoffValue(handoff, tokens));
  });
  return { panel: 'cloth', summary: `Cloth ${summarizeList(items)}` };
}
