/**
 * Browser verification for issue #232:
 * - Samples every animation frame across one full playback loop and seeks at 1440x900
 *   and at every compare CSS width breakpoint (1600, 1440, 1100, 1050, 850, 780, 700, 550, 540, 460).
 * - Also checks the single-review page in Animate mode.
 * - Asserts that #a-viewport, #b-viewport, #reference-viewport, the reference pane, the overlaid labels, and shared status
 *   each have exactly one height (new Set(heights).size === 1), and that the rig's framing
 *   (left, top, transform, and drawn canvas/image width, height, top) does not change across frames at a fixed camera.
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadCompare } from '../src/compare.ts';
import { startCompareServer } from '../src/compare-server.ts';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { PROBE_MP4_BASE64 } from './compare-mode-browser.ts';
import { launchCdpSession, type InputCdpSession as CdpSession } from './parts-explorer-browser.ts';

import { measureComparePlayback, type BreakpointMeasurement } from './helpers/compare-playback-samples.ts';
import { measureSinglePlayback, type SingleReviewMeasurement } from './helpers/single-playback-samples.ts';

export { COMPARE_WIDTH_BREAKPOINTS, type BreakpointMeasurement } from './helpers/compare-playback-samples.ts';
export type { SingleReviewMeasurement } from './helpers/single-playback-samples.ts';

async function buildDualMeshModel(variant: 'a' | 'b' = 'a'): Promise<string> {
  const raw = JSON.parse(
    await readFile(new URL('./fixtures/strip-probe/build/skeleton.model.json', import.meta.url), 'utf8'),
  );
  // Keep a static region slot on "root" ("static_region") whose drawn <img> has constant world geometry,
  // plus two mesh slots:
  // 1) "rigid" (mesh on bone "rigid"): rotates during t=0..0.3, then holds constant during t=0.3..1.0.
  // 2) "mesh" (mesh on bone "mesh"): rotates throughout t=0..1.0.
  // Thus every playback loop transitions from "Fresh meshes · WebGL" (t=0..0.3, 0 reused)
  // to "Fresh meshes · WebGL · Cached rasters also reused" (t=0.3..1.0, 1 fresh + 1 reused).
  const regionAttachment = structuredClone(raw.skins[0].attachments.rigid.rigid);
  const meshAttachment = structuredClone(raw.skins[0].attachments.mesh.mesh);
  meshAttachment.path = 'rigid';
  raw.skins[0].attachments.rigid.rigid = meshAttachment;
  raw.slots.unshift({
    name: 'static_region',
    bone: 'root',
    setup: 'rigid',
  });
  raw.skins[0].attachments.static_region = { rigid: regionAttachment };
  raw.editorOrder.skins[0].slots = ['static_region', 'mesh', 'rigid'];
  raw.rig.slotOrder = ['static_region', 'rigid', 'mesh'];
  raw.meshBones = ['rigid', 'mesh'];
  raw.meshes.push({
    slot: 'rigid',
    kind: 'authored',
    attachments: ['rigid'],
    vertices: 4,
    triangles: 2,
    bones: ['rigid'],
    coverage: 1,
    overshoot: 0,
  });
  raw.rig.meshKinds.rigid = 'authored';
  raw.rig.meshDeclaredBones.rigid = ['rigid'];

  // In animation "inspect", make bone "rigid" rotate from 0 to 25 during 0..0.3s, then hold 25 until 1.0s
  const inspectAnim = raw.animations.find((a: any) => a.name === 'inspect');
  const rigidBoneTrack = inspectAnim.bones.find((b: any) => b.name === 'rigid');
  rigidBoneTrack.timelines = [
    {
      name: 'rotate',
      keys: [
        { time: 0, value: 0 },
        { time: 0.3, value: variant === 'a' ? 25 : 28 },
        { time: 1, value: variant === 'a' ? 25 : 28 },
      ],
    },
  ];
  return JSON.stringify(raw, null, variant === 'a' ? 2 : 0);
}

export async function runPlaybackStabilityMeasurement(): Promise<{
  compare: BreakpointMeasurement[];
  single: SingleReviewMeasurement[];
  failures: string[];
}> {
  const root = await mkdtemp(join(tmpdir(), 'review-232-'));
  const profileDir = join(root, 'chrome-profile');
  await mkdir(profileDir, { recursive: true });

  const modelJsonA = await buildDualMeshModel('a');
  const modelJsonB = await buildDualMeshModel('b');
  const rigidPng = await readFile(new URL('./fixtures/strip-probe/images/rigid.png', import.meta.url));
  const meshPng = await readFile(new URL('./fixtures/strip-probe/images/mesh.png', import.meta.url));
  const motionJson = await readFile(new URL('./fixtures/strip-probe/motion.json', import.meta.url), 'utf8');
  const gateRaw = JSON.parse(await readFile(new URL('./fixtures/strip-probe/gate.json', import.meta.url), 'utf8'));
  // Set 313 frames at 24fps on gate.json so frame labels match Review F0 / 312 · video #0..
  gateRaw.summary = { ...(gateRaw.summary ?? {}), frames: 313, fps: 24, duration: 1 };

  for (const side of ['a', 'b'] as const) {
    await mkdir(join(root, side, 'build'), { recursive: true });
    await mkdir(join(root, side, 'images'), { recursive: true });
    await writeFile(join(root, side, 'build/skeleton.model.json'), side === 'a' ? modelJsonA : modelJsonB);
    await writeFile(join(root, side, 'build/rigid.png'), rigidPng);
    await writeFile(join(root, side, 'build/mesh.png'), meshPng);
    await writeFile(join(root, side, 'images/rigid.png'), rigidPng);
    await writeFile(join(root, side, 'images/mesh.png'), meshPng);
    await writeFile(join(root, side, 'motion.json'), motionJson);
    await writeFile(join(root, side, 'gate.json'), JSON.stringify(gateRaw));
  }

  const refPath = join(root, 'ref.mp4');
  await writeFile(refPath, Buffer.from(PROBE_MP4_BASE64, 'base64'));

  // Also create a single-review manifest package in root/single
  const singleDir = join(root, 'single');
  await mkdir(join(singleDir, 'build'), { recursive: true });
  await mkdir(join(singleDir, 'images'), { recursive: true });
  await writeFile(join(singleDir, 'build/skeleton.model.json'), modelJsonA);
  await writeFile(join(singleDir, 'build/rigid.png'), rigidPng);
  await writeFile(join(singleDir, 'build/mesh.png'), meshPng);
  await writeFile(join(singleDir, 'images/rigid.png'), rigidPng);
  await writeFile(join(singleDir, 'images/mesh.png'), meshPng);
  await writeFile(join(singleDir, 'motion.json'), motionJson);
  await writeFile(join(singleDir, 'gate.json'), JSON.stringify(gateRaw));
  await writeFile(join(singleDir, 'ref.mp4'), Buffer.from(PROBE_MP4_BASE64, 'base64'));
  await writeFile(
    join(singleDir, 'review.json'),
    JSON.stringify({
      schema: 'rig-review/1',
      id: 'single-probe-232',
      title: 'Single Probe #232',
      revision: '1',
      model: 'build/skeleton.model.json',
      motion: 'motion.json',
      animations: [{ id: 'inspect', label: 'Inspect' }],
      references: [{ id: 'ref-video', label: 'Reference Video', type: 'video', path: 'ref.mp4' }],
      checkpoints: [],
      axes: [],
    }),
  );

  const comparePkg = await loadCompare({
    a: join(root, 'a'),
    b: join(root, 'b'),
    reference: refPath,
    animation: 'inspect',
  });
  const compareServer = await startCompareServer(comparePkg, { port: 0, stateDir: join(root, 'state-compare') });

  const singlePkg = await loadReview(singleDir);
  const singleServer = await startServer(singlePkg, { port: 0, stateDir: join(root, 'state-single') });

  let session: CdpSession | null = null;
  try {
    session = await launchCdpSession(profileDir);
    const compareResults = await measureComparePlayback(session, compareServer.port);
    const singleResults = await measureSinglePlayback(session, singleServer.port);

    const failures: string[] = [];
    for (const m of compareResults) {
      const prefix = `compare@${m.width}x${m.height}`;
      if (m.distinct.aViewportHeights.length !== 1)
        failures.push(`${prefix}: #a-viewport height changed: ${JSON.stringify(m.distinct.aViewportHeights)}`);
      if (m.distinct.bViewportHeights.length !== 1)
        failures.push(`${prefix}: #b-viewport height changed: ${JSON.stringify(m.distinct.bViewportHeights)}`);
      if (m.distinct.refViewportHeights.length !== 1)
        failures.push(`${prefix}: #reference-viewport height changed: ${JSON.stringify(m.distinct.refViewportHeights)}`);
      if (m.distinct.refPaneHeights.length !== 1)
        failures.push(`${prefix}: reference pane height changed: ${JSON.stringify(m.distinct.refPaneHeights)}`);
      if (m.distinct.paneLabelHeights.length !== 1 || m.distinct.paneLabelHeights[0] === 0)
        failures.push(`${prefix}: pane label height changed: ${JSON.stringify(m.distinct.paneLabelHeights)}`);
      if (m.distinct.statusHeights.length !== 1 || m.distinct.statusHeights[0] === 0)
        failures.push(`${prefix}: shared status height changed: ${JSON.stringify(m.distinct.statusHeights)}`);
      if (m.distinct.retiredPaneFooters.some(count => count !== 0))
        failures.push(`${prefix}: retired Compare pane footer returned`);
      if (m.distinct.aRootLefts.length !== 1 || m.distinct.aRootTops.length !== 1 || m.distinct.aRootTransforms.length !== 1)
        failures.push(`${prefix}: #a-root framing shook: left=${JSON.stringify(m.distinct.aRootLefts)} top=${JSON.stringify(m.distinct.aRootTops)} transform=${JSON.stringify(m.distinct.aRootTransforms)}`);
      if (m.distinct.bRootLefts.length !== 1 || m.distinct.bRootTops.length !== 1 || m.distinct.bRootTransforms.length !== 1)
        failures.push(`${prefix}: #b-root framing shook: left=${JSON.stringify(m.distinct.bRootLefts)} top=${JSON.stringify(m.distinct.bRootTops)} transform=${JSON.stringify(m.distinct.bRootTransforms)}`);
      if (m.distinct.aCanvasWidths.length !== 1 || m.distinct.aCanvasHeights.length !== 1 || m.distinct.aCanvasTops.length !== 1)
        failures.push(`${prefix}: #a-root drawn canvas shook: width=${JSON.stringify(m.distinct.aCanvasWidths)} height=${JSON.stringify(m.distinct.aCanvasHeights)} top=${JSON.stringify(m.distinct.aCanvasTops)}`);
      if (m.distinct.bCanvasWidths.length !== 1 || m.distinct.bCanvasHeights.length !== 1 || m.distinct.bCanvasTops.length !== 1)
        failures.push(`${prefix}: #b-root drawn canvas shook: width=${JSON.stringify(m.distinct.bCanvasWidths)} height=${JSON.stringify(m.distinct.bCanvasHeights)} top=${JSON.stringify(m.distinct.bCanvasTops)}`);
      if (m.tabularNums !== 'tabular-nums')
        failures.push(`${prefix}: shared time readout missing tabular-nums: ${m.tabularNums}`);
      if (m.distinct.sharedTimeWidths.length !== 1 || m.distinct.sharedTimeWidths[0] === 0)
        failures.push(`${prefix}: shared time width changed or was unavailable: ${JSON.stringify(m.distinct.sharedTimeWidths)}`);
      if (!m.singleLineEllipsisOk)
        failures.push(`${prefix}: rig pane labels are not single-line ellipsis: ${JSON.stringify(m.wrappingItems)}`);
      if (!m.titlesMatchTextOk)
        failures.push(`${prefix}: rig pane labels missing full text in title: ${JSON.stringify(m.titleMismatches)}`);
      if (m.seenTimeLabels.length < 5 || m.seenRendererLabels.length < 2)
        failures.push(`${prefix}: playback/seek did not sample multiple times/renderer states: times=${m.seenTimeLabels.length} renderers=${JSON.stringify(m.seenRendererLabels)}`);
    }

    for (const s of singleResults) {
      const prefix = `single@${s.width}x${s.height}`;
      if (s.distinct.rigViewportHeights.length !== 1)
        failures.push(`${prefix}: #rig-viewport height changed: ${JSON.stringify(s.distinct.rigViewportHeights)}`);
      if (s.distinct.refViewportHeights.length !== 1)
        failures.push(`${prefix}: #reference-viewport height changed: ${JSON.stringify(s.distinct.refViewportHeights)}`);
      if (s.distinct.rigRootLefts.length !== 1 || s.distinct.rigRootTops.length !== 1 || s.distinct.rigRootTransforms.length !== 1)
        failures.push(`${prefix}: #rig-root framing shook: left=${JSON.stringify(s.distinct.rigRootLefts)} top=${JSON.stringify(s.distinct.rigRootTops)} transform=${JSON.stringify(s.distinct.rigRootTransforms)}`);
      if (s.distinct.rigCanvasWidths.length !== 1 || s.distinct.rigCanvasHeights.length !== 1 || s.distinct.rigCanvasTops.length !== 1)
        failures.push(`${prefix}: #rig-root drawn canvas shook: width=${JSON.stringify(s.distinct.rigCanvasWidths)} height=${JSON.stringify(s.distinct.rigCanvasHeights)} top=${JSON.stringify(s.distinct.rigCanvasTops)}`);
      if (s.tabularNums.timeLabel !== 'tabular-nums' || s.tabularNums.frameLabel !== 'tabular-nums')
        failures.push(`${prefix}: single transport readouts missing tabular-nums: ${JSON.stringify(s.tabularNums)}`);
    }

    return { compare: compareResults, single: singleResults, failures };
  } finally {
    await session?.close();
    await compareServer.stop(true);
    await singleServer.stop(true);
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const result = await runPlaybackStabilityMeasurement();
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length > 0) {
    console.error(`Playback stability checks failed (${result.failures.length}):\n` + result.failures.join('\n'));
    process.exit(1);
  }
  process.exit(0);
}
