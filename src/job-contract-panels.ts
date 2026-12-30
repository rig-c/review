export const JOB_PANEL_COMPOSITION_SCHEMA = 'rig-review/panels@1' as const;

export type PanelSlot = 'left' | 'stage' | 'toolbar' | 'side';
export const PANEL_COMPONENTS = [
  'parts.canvas', 'parts.list', 'parts.issues', 'parts.layers', 'act.submit',
  'interview.picks', 'plan.body', 'rig.playback', 'scene.composite',
] as const;
export type PanelComponent = typeof PANEL_COMPONENTS[number];
export interface JobPanelComposition {
  readonly schema: typeof JOB_PANEL_COMPOSITION_SCHEMA;
  readonly left?: readonly PanelComponent[];
  readonly stage?: readonly PanelComponent[];
  readonly toolbar?: readonly PanelComponent[];
  readonly side?: readonly PanelComponent[];
}

export function parsePanelComposition(input: unknown): JobPanelComposition {
  if (input === null || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new Error('JOB_PANELS_INVALID: panels must be a plain object');
  }
  const p = input as Record<string, unknown>;
  if (p.schema !== JOB_PANEL_COMPOSITION_SCHEMA) {
    throw new Error(`JOB_PANELS_INVALID: panels.schema must be ${JOB_PANEL_COMPOSITION_SCHEMA}`);
  }
  for (const key of Object.keys(p)) {
    if (!['schema', 'left', 'stage', 'toolbar', 'side'].includes(key)) {
      throw new Error(`JOB_PANELS_INVALID: unknown panel slot ${key}`);
    }
  }
  const slot = (value: unknown, field: string): PanelComponent[] => {
    if (!Array.isArray(value) || value.length > 32) {
      throw new Error(`JOB_PANELS_INVALID: ${field} must be an array of at most 32 components`);
    }
    return value.map((item, index) => {
      if (typeof item !== 'string' || !item.trim() || item.length > 128 || /[\r\n\0]/.test(item)) {
        throw new Error(`JOB_PANELS_INVALID: ${field}[${index}] must be a nonblank component id`);
      }
      // Unknown component IDs are preserved in their declared slot so the host renders JOB_PANEL_UNKNOWN: <id>.
      return item as PanelComponent;
    });
  };
  const stage = slot(p.stage, 'panels.stage');
  const side = slot(p.side, 'panels.side');
  if (stage.length !== 1) {
    throw new Error('JOB_PANELS_INVALID: stage must have exactly one component');
  }
  return {
    schema: JOB_PANEL_COMPOSITION_SCHEMA,
    ...(p.left === undefined ? {} : { left: slot(p.left, 'panels.left') }),
    stage,
    ...(p.toolbar === undefined ? {} : { toolbar: slot(p.toolbar, 'panels.toolbar') }),
    side,
  };
}
