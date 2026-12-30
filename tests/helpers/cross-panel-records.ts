import { APPLIED_REGIONS_SCHEMA, type RebuildHandoffContext, type RebuildPanelKind } from '../../src/applied-blocks.ts';
import { APPLIED_ANIMATION_SCHEMA, APPLIED_DELTA_SCHEMA, APPLIED_RETARGET_SCHEMA } from '../../src/applied-context.ts';
import { CONFIG_PATCH_SCHEMA, type ConfigPatch, type PatchOp } from '../../src/config-patch.ts';
import { patchAppliedRecord, type PatchJobView } from '../../web/rebuild-client.ts';

const hex = (c: string) => c.repeat(64);

export const handoffContext: RebuildHandoffContext = {
  constraints: [{ type: 'physics', name: 'hairback_r0_phys', bone: 'hair_b0', rotate: 1, strength: 100, damping: 0.85 }],
  bones: [{ name: 'hip', parent: 'root', at: [400, 420] }],
  fields: { regions: { hair_back: 'head' } },
  cuts: {
    config: {
      assemble: {
        cuts: [{ from: 'bottomwear', into: 'ribbon_r', polygon: [[368, 450], [393, 450], [389, 742], [364, 742]], overlap: 2 }],
      },
    },
  },
  idle: {
    tracks: [{ bone: 'chest', prop: 'rotate', amp: 1.2, period: 4, phase: 0 }],
    blink: { t: 1.5, eyes: ['eye_r', 'eye_l'], squash: 0.85 },
  },
  cloth: { recipes: { hair_back: { translate: 0.1 } } },
  meshes: { topwear: { mode: 'contour', spacing: 28 } },
};

export function makePatchRecord(
  id: string,
  op: 'rig' | 'retune' | 'remesh' | 'build' | 'cloth',
  ops: PatchOp[],
  cmd: 'rig' | 'remesh' = op === 'remesh' ? 'remesh' : 'rig',
  args: string[] = op === 'remesh' ? ['--part', 'topwear'] : [],
) {
  const patch: ConfigPatch = {
    schema: CONFIG_PATCH_SCHEMA,
    config_sha256: hex('c'),
    ops,
    producer: { name: '@rig-c/parts', version: '2.0.0' },
    op: { cmd, args },
  };
  const job = {
    id,
    kind: 'patch',
    op,
    status: 'built',
    reused: false,
    lines: [],
    producerLine: 'ok',
    exitCode: 0,
    wallMs: { op: 1, compile: 1, check: 1 },
    check: { PASS: true, gate_spine_html_green: true },
    diff: null,
    build: { modelUrl: `/rebuild/${id}/skeleton.model.json`, modelHash: hex(id[0]!), files: {} },
    request: { patch, patchSha256: hex('d'), configHash: hex('c') },
    producer: { package: '@rig-c/parts', version: '2.0.0' },
    compiler: { package: '@rig-c/core', version: '3.0.0' },
  } as unknown as PatchJobView;
  return patchAppliedRecord(job);
}

export const sampleRecords: Record<RebuildPanelKind, { record: unknown; part?: string; expectedSummary: string }> = {
  chest: {
    record: {
      schema: APPLIED_REGIONS_SCHEMA,
      buildId: hex('1'),
      part: 'topwear',
      regions: [{ name: 'bust_r', shape: 'circle', cx: 380, cy: 310, r: 24, bone: 'boob_r', spacing: 14, band: 16 }],
      configHash: hex('c'),
      entrySha256: hex('e'),
      producer: { package: '@rig-c/parts', version: '2.0.0' },
      compiler: { package: '@rig-c/core', version: '3.0.0' },
      line: 'remesh: ok',
      modelHash: hex('1'),
    },
    part: 'topwear',
    expectedSummary: 'Chest regions on topwear (bust_r)',
  },
  'mesh-edit': {
    record: {
      schema: APPLIED_DELTA_SCHEMA,
      buildId: hex('2'),
      op: 'remesh',
      part: 'topwear',
      delta: {
        schema: 'rig-review-mesh-edit/1',
        slot: 'topwear',
        skin: 'default',
        attachment: 'topwear',
        source: { vertexCount: 10, triangleCount: 8, hullLength: 6, hash: hex('a') },
        units: 'crop-px-y-down',
        basis: 'setup',
        preview: true,
        ops: [{ op: 'move', v: 0, from: [10, 20], to: [12, 22] }],
      },
      deltaSha256: hex('d'),
      configHash: hex('c'),
      producer: { package: '@rig-c/parts', version: '2.0.0' },
      compiler: { package: '@rig-c/core', version: '3.0.0' },
      line: 'remesh --delta: ok',
      files: null,
      remesh: null,
      modelHash: hex('2'),
    },
    part: 'topwear',
    expectedSummary: 'Edit mesh on topwear (1 op)',
  },
  mesh: {
    record: makePatchRecord('33', 'remesh', [{ op: 'replace', path: '/meshes/topwear/spacing', value: 20 }]),
    part: 'topwear',
    expectedSummary: 'Mesh topwear spacing 28 → 20',
  },
  bones: {
    record: makePatchRecord('44', 'rig', [{ op: 'replace', path: '/bones/0/at', value: [416, 424], name: 'hip' }]),
    expectedSummary: 'Bones hip at [400, 420] → [416, 424]',
  },
  'rig-fields': {
    record: makePatchRecord('55', 'rig', [{ op: 'replace', path: '/regions/hair_back', value: 'neck' }]),
    expectedSummary: 'Rig fields regions/hair_back "head" → "neck"',
  },
  cuts: {
    record: makePatchRecord('66', 'build', [{ op: 'replace', path: '/assemble/cuts/0/overlap', value: 4, name: 'ribbon_r' }]),
    expectedSummary: 'Cuts ribbon_r overlap 2 → 4',
  },
  cloth: {
    record: makePatchRecord('77', 'cloth', [{ op: 'replace', path: '/cloth/hair_back/translate', value: 0.25 }]),
    expectedSummary: 'Cloth hair_back translate 0.1 → 0.25',
  },
  physics: {
    record: makePatchRecord('88', 'retune', [{ op: 'replace', path: '/constraints/0/damping', value: 0.5, name: 'hairback_r0_phys' }]),
    expectedSummary: 'Physics damping 0.85 → 0.5',
  },
  idle: {
    record: makePatchRecord('99', 'rig', [{ op: 'replace', path: '/motion/tracks/0/amp', value: 2.5, name: 'chest' }]),
    expectedSummary: 'Idle chest amp 1.2 → 2.5',
  },
  retarget: {
    record: {
      schema: APPLIED_RETARGET_SCHEMA,
      buildId: hex('a'),
      retarget: {
        schema: 'rig-review-retarget/1',
        sequence: { reference: 'walk_pose', path: 'walk.pose.json', sha256: hex('b'), cleaned: true },
        map: { spec: 'rig-pose-map/1', chains: [], sha256: hex('e') },
        flags: { clean: false, animation: 'walk' },
        op: { clean: null, args: [] },
      },
      recordSha256: hex('f'),
      configHash: hex('c'),
      producer: { package: '@rig-c/pose', version: '1.0.0' },
      compiler: { package: '@rig-c/core', version: '3.0.0' },
      line: 'retarget: ok',
      motion: { animation: 'walk', duration: 2.0, tracks: 12, beforeAnimations: ['idle'], afterAnimations: ['idle', 'walk'] },
      files: null,
      readings: [],
      modelHash: hex('a'),
    },
    expectedSummary: 'Retarget walk from walk_pose',
  },
  animation: {
    record: {
      schema: APPLIED_ANIMATION_SCHEMA,
      buildId: hex('b'),
      op: 'rig',
      animationsFrom: { path: 'animations.json', sha256: hex('e'), editedSha256: hex('f') },
      ops: [{ op: 'set_key_value', animation: 'breath', bone: 'chest', property: 'rotate', keyIndex: 1, value: -18 }],
      opsSha256: hex('d'),
      args: [],
      configHash: hex('c'),
      producer: { package: '@rig-c/parts', version: '2.0.0' },
      compiler: { package: '@rig-c/core', version: '3.0.0' },
      line: 'rig: ok',
      check: { PASS: true, gate_spine_html_green: true },
      files: null,
      modelHash: hex('b'),
    },
    expectedSummary: 'Animation set_key_value breath chest',
  },
};
