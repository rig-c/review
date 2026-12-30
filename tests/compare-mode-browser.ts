import { mkdtemp, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadReview } from '../src/manifest.ts';
import { startServer } from '../src/server.ts';
import { controlReview, openReview, prepareOpenTarget } from '../src/open.ts';
import { compareSessionFile, freshCompareSession } from '../src/compare-session.ts';
import { encodeBookmark, type InspectionBookmark } from '../web/inspection-persistence.ts';
import { CdpSession, launchCdpSession } from './helpers/compare-mode-cdp.ts';
import { focusCompareSide } from './helpers/compare-mode-controls.ts';
import { prepareCompareInputs, treeHash } from './helpers/compare-mode-fixture.ts';
import { inspectPair } from './helpers/compare-mode-inspection.ts';
import { editPair } from './helpers/compare-mode-animation.ts';

/**
 * Browser verification for issue #234:
 * - One shell: top switch reads Setup · Animate · Compare.
 * - Single session with no second build disables Compare with the required tooltip.
 * - Comparison session starts in Compare mode, switches Setup → Animate → Compare → Setup with no reload and time/selection preserved.
 * - Setup and Animate mount the shared panel modules on the active rig (Build A, then Build B):
 *   timeline, curve view, bone tree, parts editing panels (chest regions, mesh editor, mesh panel, density strip, weights,
 *   bones, rig fields, cuts, cloth), and animate blocks (physics, idle tracks, retarget, readings, requirements).
 * - Apply through the managed front rebuilds only the picked build in scratch while leaving both input packages on disk unchanged.
 * - Stage comments placed in Setup, Animate and Compare carry mode: 'setup' | 'animate' | 'compare'.
 * - Legacy compare deep link without selection.mode opens in Compare mode.
 */
export {focusCompareSide};
export {PROBE_MP4_BASE64} from './helpers/compare-mode-fixture.ts';

export async function runCompareModeBrowserVerification() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'review-compare-mode-browser-')));
  const profileDir = join(root, 'chrome-profile');
  await mkdir(profileDir, { recursive: true });
  const stateDir = join(root, 'state');
  let session: CdpSession | null = null;
  let singleServer: Awaited<ReturnType<typeof startServer>> | null = null;

  try {
    const refPath = await prepareCompareInputs(root);
    const beforeHashA = await treeHash(join(root, 'a'));
    const beforeHashB = await treeHash(join(root, 'b'));

    // 1. Start single-review server on Build A and launch headless browser first
    const singlePkg = await loadReview(join(root, 'a'));
    singleServer = await startServer(singlePkg, { port: 0, stateDir: join(stateDir, 'single') });

    session = await launchCdpSession(profileDir);
    await session.setViewport(1440, 900);

    // Verify single-review top switch
    await session.goto(`http://127.0.0.1:${singleServer.port}/`);
    const singleCheck = await session.evaluate<{
      modes: Array<{ mode: string | null; text: string; disabled: boolean; pressed: string | null; title: string }>;
    }>(`(() => {
      const buttons = [...document.querySelectorAll('.mode-switch button')].map(b => ({
        mode: b.getAttribute('data-mode'),
        text: (b.textContent || '').trim(),
        disabled: b.disabled,
        pressed: b.getAttribute('aria-pressed'),
        title: b.getAttribute('title') || '',
      }));
      return { modes: buttons };
    })()`);

    // 2. Open the direct comparison session and navigate immediately
    const compareInputs = { input: join(root, 'a'), compare: join(root, 'b'), reference: refPath, animation: 'inspect', control: true };
    const preparedCompare = await prepareOpenTarget(compareInputs, { stateDir, direct: true });
    if (preparedCompare.package.mode !== 'compare') throw new Error('Expected compare target');
    const seededCompareFile = compareSessionFile(preparedCompare.package.p, preparedCompare.stateDir);
    await mkdir(join(seededCompareFile, '..'), { recursive: true });
    await writeFile(
      seededCompareFile,
      JSON.stringify(
        { ...freshCompareSession(preparedCompare.package.p), status: 'approved', updatedAt: '2026-10-01T00:00:00.000Z',
          feedback: [{ id: 'legacy-range', side: 'a', frameStart: 0, frameEnd: 1, target: { kind: 'rig', name: preparedCompare.package.p.a.manifest.id },
            category: 'quality', summary: 'Historical range', context: { animation: 'inspect' } }] },
        null,
        2,
      ) + '\n',
    );
    const opened = await openReview(
      compareInputs,
      { stateDir, direct: true },
    );

    // Verify comparison session in browser
    await session.goto(opened.url);
    const slice5Witness = process.env.SLICE5_PAGE_WITNESS;
    if (slice5Witness === 'base' || slice5Witness === 'head') {
      type Snapshot = { message: string; panel: string; busy: boolean };
      type Capture = { startingA: Snapshot; duringB: Snapshot; settledB: Snapshot; returnA: Snapshot };
      const receipt = await session.evaluate<{
        apply: Capture; reset: Capture; refusal: Capture; error: Capture;
      }>(`(async () => {
        const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
        const wait = async (ready, label) => {
          for (let i = 0; i < 400; i++) { if (ready()) return; await sleep(25); }
          throw Error('SLICE5_WITNESS_WAIT ' + label);
        };
        await wait(() => window.rigReviewEditor?.stage('a').inspectedHash && window.rigReviewEditor.stage('b').inspectedHash, 'both inspected builds');
        document.querySelector('.mode-switch [data-mode="rig"]').click();
        const editor = window.rigReviewEditor;
        const focusSide = ${focusCompareSide};
        const pick = side => {
          const legacy = document.querySelector('#mode-build-picker [data-build-side="' + side + '"]');
          if (legacy) {
            legacy.click();
            if (editor.pickedSide() !== side) throw Error('SLICE5_WITNESS_EDIT_SIDE ' + side);
          } else focusSide(side);
        };
        const snapshot = () => ({
          message: document.getElementById('message').textContent ?? '',
          panel: document.getElementById('bones-status').textContent ?? '',
          busy: document.getElementById('bones-reset-build').disabled,
        });
        pick('a');
        await wait(() => editor.bones.anchors().length, 'public fixture bone anchors');
        const anchor = editor.bones.anchors()[0];
        editor.bones.set(anchor.path, [anchor.value[0] + 1, anchor.value[1]]);
        const originalFetch = window.fetch;
        const capture = async (run, matches, respond) => {
          let hit = false, release;
          const gate = new Promise(resolve => { release = resolve; });
          window.fetch = async (resource, init) => {
            const pathname = new URL(resource instanceof Request ? resource.url : resource, location.href).pathname;
            if (!hit && matches(pathname, init)) {
              hit = true;
              await gate;
              if (respond) return respond();
            }
            return originalFetch(resource, init);
          };
          try {
            const beforeB = (() => { pick('b'); const view = snapshot(); pick('a'); return view; })();
            const done = run();
            await wait(() => hit, 'held network step');
            const startingA = snapshot();
            pick('b');
            const duringB = snapshot();
            release();
            const result = await done;
            await sleep(30);
            const settledB = snapshot();
            pick('a');
            await sleep(30);
            return { beforeB, startingA, duringB, settledB, returnA: snapshot(), result: result?.status ?? null,
              aApplied: !!editor.stage('a').applied, bApplied: !!editor.stage('b').applied };
          } finally { release(); window.fetch = originalFetch; }
        };
        const isApply = (path, init) => path.endsWith('/api/compare/a/rebuild') && init?.method === 'POST';
        const apply = await capture(() => editor.bones.apply(), isApply);
        if (apply.result !== 'built' || !apply.aApplied || apply.bApplied) throw Error('SLICE5_WITNESS_APPLY ' + JSON.stringify(apply));
        const reset = await capture(() => editor.bones.reset(), path => path.endsWith('/skeleton.model.json') && !path.includes('compare-rebuild'));
        if (reset.aApplied || reset.bApplied) throw Error('SLICE5_WITNESS_RESET ' + JSON.stringify(reset));
        editor.bones.set(anchor.path, [anchor.value[0] + 1, anchor.value[1]]);
        const refusal = await capture(() => editor.bones.apply(), isApply, () => new Response(
          JSON.stringify({ status: 'refused', error: 'REBUILD_CONFIG_STALE', producerLine: null }),
          { headers: { 'Content-Type': 'application/json' } },
        ));
        const error = await capture(() => editor.bones.apply(), isApply, () => { throw Error('SLICE5_WITNESS_NETWORK'); });
        for (const outcome of [refusal, error]) {
          if (outcome.result !== 'refused' || outcome.aApplied || outcome.bApplied) {
            throw Error('SLICE5_WITNESS_FAILED_APPLY ' + JSON.stringify(outcome));
          }
        }
        return { apply, reset, refusal, error };
      })()`);
      console.log('SLICE5_PAGE_WITNESS ' + JSON.stringify({ pin: slice5Witness, ...receipt }));
      if (slice5Witness === 'head') {
        if (receipt.apply.duringB.busy || receipt.reset.duringB.busy ||
            /Build A/.test(receipt.apply.duringB.panel) || /Build A/.test(receipt.reset.duringB.panel) ||
            /Applied|Reset Build A/.test(receipt.apply.settledB.message) || /Reset Build A/.test(receipt.reset.settledB.message) ||
            !receipt.apply.returnA.message.includes('Applied') || !receipt.reset.returnA.message.includes('Reset Build A') ||
            !receipt.reset.returnA.panel.includes('Reset:')) {
          throw new Error('SLICE5_PAGE_OUTPUT_SCOPE');
        }
        const visible = (view: Snapshot) => view.message + '\n' + view.panel;
        for (const [outcome, token] of [[receipt.refusal, 'REBUILD_CONFIG_STALE'], [receipt.error, 'SLICE5_WITNESS_NETWORK']] as const) {
          if (outcome.duringB.busy || visible(outcome.settledB).includes(token) ||
              !outcome.returnA.message.includes(token) || !outcome.returnA.panel.includes(token)) {
            throw new Error('SLICE5_PAGE_FAILURE_SCOPE ' + token);
          }
        }
        if (visible(receipt.error.startingA).includes('REBUILD_CONFIG_STALE')) {
          throw new Error('SLICE5_PAGE_FAILURE_CLEAR');
        }
      }
      return;
    }
    const compareCheck = await inspectPair(session);
    const {compareAnimPreDrag,compareAnimationEditCheck,compareAnimationApplyAndUndoCheck} = await editPair(session);

    // Both modes keep the two edit targets reachable while Reference owns only the camera.
    const editOwnerChecks: Array<{locale: string; mode: string; side: string; camera: string}> = [];
    for (const [locale, width] of [['en', 1440], ['ko', 780]] as const) {
      const url = new URL(opened.url);
      url.searchParams.set('lang', locale);
      await session.setViewport(width, 900);
      await session.goto(url.href);
      const pageId = await session.evaluate<string>(`(async () => {
        const deadline = performance.now() + 10000;
        do {
          const status = document.getElementById('control-state')?.textContent ?? '';
          const id = status.match(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i)?.[0];
          if (id && document.documentElement.lang === ${JSON.stringify(locale)}) return id;
          await new Promise(resolve => setTimeout(resolve, 50));
        } while (performance.now() < deadline);
        throw new Error('Current Compare page did not register its control receipt');
      })()`);
      const clickViewport = async (target: 'a' | 'b' | 'reference') => {
        const point = await session!.evaluate<{x: number; y: number} | null>(`(() => {
          const viewport = document.getElementById(${JSON.stringify(target + '-viewport')});
          const rect = viewport?.getBoundingClientRect();
          if (!rect?.width || !rect.height) return null;
          const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
          return viewport.contains(document.elementFromPoint(x, y)) ? {x, y} : null;
        })()`);
        if (!point) throw new Error(`${locale} ${target} viewport is not hittable`);
        await session!.dispatchMouseEvent({type: 'mousePressed', ...point});
        await session!.dispatchMouseEvent({type: 'mouseReleased', ...point});
      };
      const waitCamera = async (target: 'a' | 'b' | 'reference') => {
        const deadline = performance.now() + 10_000;
        do {
          const state = await controlReview(compareInputs, {stateDir}) as {pages: Array<{pageId: string; inspection: InspectionBookmark}>};
          if (state.pages.find(page => page.pageId === pageId)?.inspection.view.activeCamera === target) return;
          await Bun.sleep(100);
        } while (performance.now() < deadline);
        throw new Error(`${locale} current Compare route did not report ${target} as its active camera`);
      };
      const readEdit = () => session!.evaluate<{side: string; picked: string; borders: [string, string]; pressed: string}>(`(() => {
        const probe = document.createElement('span');
        probe.style.cssText = 'position:fixed;visibility:hidden;color:var(--rv-pressed-border)';
        document.body.append(probe);
        const pressed = getComputedStyle(probe).color;
        probe.remove();
        return {
          side: document.getElementById('stage-layout').dataset.editSide,
          picked: window.rigReviewEditor.pickedSide(),
          borders: ['a', 'b'].map(side => getComputedStyle(document.getElementById(side + '-pane')).borderTopColor),
          pressed,
        };
      })()`);
      for (const mode of ['rig', 'playback']) {
        await session.evaluate(`document.querySelector('.mode-switch [data-mode=${mode}]').click()`);
        await session.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        for (const side of ['a', 'b'] as const) {
          await clickViewport(side);
          await waitCamera(side);
          const beforeReference = await readEdit();
          const selected = side === 'a' ? 0 : 1;
          if (beforeReference.side !== side || beforeReference.picked !== side || beforeReference.borders[selected] !== beforeReference.pressed ||
              beforeReference.borders[1 - selected] === beforeReference.pressed) {
            throw new Error(`${locale} ${mode} did not mark Build ${side.toUpperCase()} as the edit side`);
          }
          await clickViewport('reference');
          await waitCamera('reference');
          const afterReference = await readEdit();
          if (afterReference.side !== side || afterReference.picked !== side || afterReference.borders.some((border, index) => border !== beforeReference.borders[index])) {
            throw new Error(`${locale} ${mode} Reference changed the edit owner or border for Build ${side.toUpperCase()}`);
          }
          editOwnerChecks.push({locale, mode, side, camera: 'reference'});
        }
      }
    }
    await session.setViewport(1440, 900);

    // Also verify an old compare deep link (without selection.mode) opens in Compare mode
    const legacyBookmark: InspectionBookmark = {
      schema: 'rig-review-inspection/1',
      binding: {
        mode: 'compare',
        sourceHash: compareCheck.binding.sourceHash,
        rigs: [compareCheck.binding.aRigSha256, compareCheck.binding.bRigSha256],
      },
      animation: 'inspect',
      time: 0.4,
      theme: 'dark',
      layers: { images: true, meshes: false, bones: false },
      view: {
        schema: 'rig-review-view/1',
        cameraSync: true,
        activeCamera: 'a',
        cameras: {
          rig: null,
          a: { space: 'world', center: { x: 0, y: 0 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -50, y: -50, width: 100, height: 100 } },
          b: { space: 'world', center: { x: 0, y: 0 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -50, y: -50, width: 100, height: 100 } },
          reference: { space: 'image', center: { x: 40, y: 32 }, zoom: 1, viewport: { width: 100, height: 100 }, visible: { x: -10, y: -18, width: 100, height: 100 } },
        },
      },
      selection: { reference: compareCheck.binding.referenceSha256, inspector: 'view' },
    };
    const legacyUrl = new URL(opened.url);
    legacyUrl.hash = encodeBookmark(legacyBookmark);
    await session.goto(legacyUrl.toString());
    const legacyDeepLinkCheck = await session.evaluate<{ comparePressed: string | null; time: number }>(`(async () => {
      for (let i = 0; i < 150; i++) {
        const playBtn = document.getElementById('play');
        const scrubVal = Number(document.getElementById('scrub')?.value || 0);
        if (playBtn && !playBtn.disabled && Math.abs(scrubVal - 0.4) < 0.05) break;
        await new Promise(r => setTimeout(r, 25));
      }
      return {
        comparePressed: document.querySelector('.mode-switch [data-mode="compare"]')?.getAttribute('aria-pressed') ?? null,
        time: Number(document.getElementById('scrub').value),
      };
    })()`);

    const afterHashA = await treeHash(join(root, 'a'));
    const afterHashB = await treeHash(join(root, 'b'));
    const diskUnchanged = {
      aUnchanged: beforeHashA === afterHashA,
      bUnchanged: beforeHashB === afterHashB,
    };

    const failures: string[] = [];
    if (singleCheck.modes.map(m => m.text).join(' · ') !== 'Setup · Animate · Compare')
      failures.push(`single mode switch labels mismatch: ${JSON.stringify(singleCheck.modes)}`);
    const singleCompareBtn = singleCheck.modes[2];
    if (!singleCompareBtn?.disabled || singleCompareBtn.title !== 'No second build supplied: reopen with --compare <built> --reference <video>')
      failures.push(`single Compare button state mismatch: ${JSON.stringify(singleCompareBtn)}`);

    if (compareCheck.modeButtons.map(m => m.text).join(' · ') !== 'Setup · Animate · Compare')
      failures.push(`compare mode switch labels mismatch: ${JSON.stringify(compareCheck.modeButtons)}`);
    if (compareCheck.initialMode.comparePressed !== 'true' || compareCheck.initialMode.legacyPickerPresent ||
        compareCheck.initialMode.visibleFooters !== 0 || compareCheck.initialMode.headerState !== 'Submitted')
      failures.push(`compare initial mode state mismatch: ${JSON.stringify(compareCheck.initialMode)}`);
    if (!compareCheck.initialMode.compareBlocks || !compareCheck.initialMode.exportsBesideSend ||
        !compareCheck.initialMode.timingSummaryCollapsed || !compareCheck.initialMode.copyInView || compareCheck.initialMode.sharedCommentCount !== 1)
      failures.push(`shared Compare controls or block placement mismatch: ${JSON.stringify(compareCheck.initialMode)}`);
    if (JSON.stringify(compareCheck.controls) !== JSON.stringify(['zoom-in', 'zoom-out', 'fit', 'native-one', 'view-menu', 'zoom-value']))
      failures.push(`compare zoom controls order mismatch: ${JSON.stringify(compareCheck.controls)}`);

    for (const [index, side] of (['a', 'b'] as const).entries()) {
      const label = compareCheck.initialMode.paneLabels[index];
      const title = preparedCompare.package.p[side].manifest.title;
      if (!label?.startsWith(title + ' · inspect · F') || !/ · F\d+ · \d+\.\d+ s$/.test(label))
        failures.push(`Build ${side.toUpperCase()} pane does not show its title, frame and time: ${JSON.stringify(label)}`);
    }
    for (const step of compareCheck.switches) {
      if (step.actualMode !== step.mode || step.sendCount !== 1 || step.retiredSendCount !== 0 ||
          !step.sameSend || !step.sendVisibleInActRow || !step.sameHeaderState || step.headerStateCount !== 1 ||
          !step.headerStateVisible || step.retiredStateCount !== 0 ||
          (step.mode === 'compare' && step.visibleBlockRows !== 0))
        failures.push(`mode switch ${step.mode} Compare shell mismatch: ${JSON.stringify(step)}`);
      if (step.playCount !== 1 || !step.playInMainToolbar || step.playVisible !== (step.mode === 'playback'))
        failures.push(`mode switch ${step.mode} play control ownership/visibility mismatch: ${JSON.stringify(step)}`);
      if (step.sentinel !== 'no-reload-1')
        failures.push(`mode switch ${step.mode} reloaded page`);
      if (Math.abs(step.time - compareCheck.timeBeforeSwitch) > 0.02)
        failures.push(`mode switch ${step.mode} lost time: expected ${compareCheck.timeBeforeSwitch}, got ${step.time}`);
      if (step.selectedPart !== 'a:mesh')
        failures.push(`mode switch ${step.mode} lost selection: expected a:mesh, got ${step.selectedPart}`);
    }

    if (
      compareCheck.switches[2].aHidden !== false ||
      compareCheck.switches[2].bHidden !== false ||
      compareCheck.switches[2].refHidden !== false ||
      compareCheck.switches[2].partRows.length !== 4
    ) {
      failures.push(`Compare step in round-trip did not restore both panes and all 4 slots: ${JSON.stringify(compareCheck.switches[2])}`);
    }

    for (const b of [compareCheck.buildA, compareCheck.buildB]) {
      const label = `build_${b.side}`;
      for (const [modeName, screen] of [['setup', b.setupScreen], ['animate', b.animateScreen]] as const) {
        if (screen.refHidden !== false || screen.aHidden !== false || screen.bHidden !== false || screen.editSide !== b.side) {
          failures.push(`${label} (${modeName}): expected three visible panes and edit side ${b.side}, got ${JSON.stringify(screen)}`);
        }
        if (screen.partRows.length !== 2 || !screen.partRows.every((r: string) => r.startsWith(`${b.side}:`))) {
          failures.push(`${label} (${modeName}): expected parts explorer scoped to ${b.side} slots only, got ${JSON.stringify(screen.partRows)}`);
        }
        for (const [field, val] of Object.entries(screen.texts) as [string, string][]) {
          if (val.includes('This inspector does not author geometry or motion') || val.includes('This inspection changes no source art, geometry or motion')) {
            failures.push(`${label} (${modeName}) text.${field} still contains stale read-only claim: ${JSON.stringify(val)}`);
          }
        }
      }
      if (b.setup.chestCx !== (b.side === 'a' ? '10' : '14'))
        failures.push(`${label}: expected chestCx ${b.side === 'a' ? '10' : '14'}, got ${b.setup.chestCx}`);
      if (b.setup.chestEditHidden || b.setup.meshEditHidden)
        failures.push(`${label}: chest-edit or mesh-edit hidden on mesh slot`);
      if (b.setup.meshParamCount < 1 || b.setup.densityBuildDisabled || b.setup.weightsShowDisabled)
        failures.push(`${label}: mesh/density/weights tools not active: ${JSON.stringify(b.setup)}`);
      if (!b.setup.bonesOptions.includes('mesh') || b.setup.rigFieldsRegionCount < 1 || !b.setup.clothTags.includes('hem') || !b.setup.cutsPanelPresent)
        failures.push(`${label}: bones/rigFields/cloth/cuts panels not populated: ${JSON.stringify(b.setup)}`);
      if (b.animate.timelineLanes < 1 || b.animate.timelineKeys < 1 || b.animate.curvePaths < 1 || !b.animate.treeBones.includes('mesh'))
        failures.push(`${label}: animation timeline/curve/tree not populated: ${JSON.stringify(b.animate)}`);
      if (
        b.animate.gateCode !== 'OK' ||
        b.animate.gateEditable !== 'true' ||
        b.animate.editableLanes < 2 ||
        !b.animate.animApplyDisabled ||
        !b.animate.dockPanelPresent ||
        !b.animate.wholePanelTabs
      ) {
        failures.push(`${label}: compare timeline editable gate or whole-panel tabs failed: ${JSON.stringify(b.animate)}`);
      }
      if (!b.animate.physicsHasStrength || !b.animate.idleHasMesh || !b.animate.retargetSequences.includes('pose-1'))
        failures.push(`${label}: physics/idle/retarget panels not populated: ${JSON.stringify(b.animate)}`);
    }

    for (const row of compareCheck.blockScrolling?.setup ?? []) {
      if (row.ariaSelected !== 'true' || !row.alone || row.scrollTop !== 0 || !row.inView) {
        failures.push(`Compare Setup block-tab scroll failed for ${row.label} (${row.targetId}): ${JSON.stringify(row)}`);
      }
    }
    for (const row of compareCheck.blockScrolling?.animate ?? []) {
      if (row.ariaSelected !== 'true' || !row.alone || row.scrollTop !== 0 || !row.inView || !row.dockHidden || !row.dockRetained) {
        failures.push(`Compare Animate block-tab scroll failed for ${row.label} (${row.targetId}): ${JSON.stringify(row)}`);
      }
    }

    if (
      compareCheck.backToCompare.refHidden !== false ||
      compareCheck.backToCompare.aHidden !== false ||
      compareCheck.backToCompare.bHidden !== false ||
      compareCheck.backToCompare.partRows.length !== 4 ||
      compareCheck.backToCompare.texts.status !== 'Inspecting both rigs at the actual reference video time.'
    ) {
      failures.push(`Returning to Compare did not restore both panes, all 4 slots, and Compare copy: ${JSON.stringify(compareCheck.backToCompare)}`);
    }

    if (compareCheck.applyIsolation.bAppliedCount !== 1 || compareCheck.applyIsolation.aAppliedCount !== 0 || compareCheck.applyIsolation.aChestCxAfterBApply !== '10')
      failures.push(`Apply isolation failed: ${JSON.stringify(compareCheck.applyIsolation)}`);

    const afc = compareCheck.appliedFeedbackCheck;
    if (afc?.stageBAppliedCheck?.pass !== true || afc?.stageBFailedPatchCheck?.pass !== false)
      failures.push(`Scratch check controls did not reach checked and failed states: ${JSON.stringify(afc)}`);

    const envPlay = compareCheck.environmentPlayback;
    if (
      !envPlay ||
      !(envPlay.gustPickedDelta > 1) ||
      !(envPlay.joltPickedDelta > 0.1) ||
      envPlay.gustUnpickedDelta !== 0 ||
      envPlay.joltUnpickedDelta !== 0 ||
      envPlay.compareAfterAnimateGust?.deltaA !== 0 ||
      envPlay.compareAfterAnimateGust?.deltaB !== 0 ||
      envPlay.compareAfterAnimateGust?.pausedAfterSwitchDeltaA !== 0 ||
      envPlay.compareAfterAnimateGust?.pausedAfterSwitchDeltaB !== 0 ||
      !envPlay.animateRestored?.controls?.applied ||
      envPlay.animateRestored?.controls?.gustPressed !== 'true' ||
      envPlay.animateRestored?.controls?.gustPeak !== '3' ||
      envPlay.animateRestored?.controls?.gustDuration !== '1.2' ||
      !(envPlay.animateRestored?.deltaA > 1) ||
      envPlay.animateRestored?.deltaB !== 0
    ) {
      failures.push(`Environment Gust/Jolt playback mismatch: ${JSON.stringify(envPlay)}`);
    }

    if (
      compareAnimationEditCheck.bOpsBeforeSwitch.length < 4 ||
      compareAnimationEditCheck.aOpsWhenSwitchedToA !== 0 ||
      compareAnimationEditCheck.aHasPreviewWhenSwitchedToA !== false ||
      compareAnimationEditCheck.bOpsWhenSwitchedBackToB !== compareAnimationEditCheck.bOpsBeforeSwitch.length ||
      compareAnimationEditCheck.bHasPreviewWhenSwitchedBackToB !== true ||
      compareAnimationEditCheck.windowScrollY !== 0 ||
      compareAnimationEditCheck.inspectorScrollTop !== 0 ||
      compareAnimationEditCheck.toolbarGapPx < 2 ||
      compareAnimationEditCheck.deleteKeyRightClipPx > 0.5 ||
      Math.hypot(
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.x - compareAnimPreDrag.aPoseBaseline.x,
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.y - compareAnimPreDrag.aPoseBaseline.y,
        compareAnimationEditCheck.aPoseDuringBPreviewAt05.rotationX - compareAnimPreDrag.aPoseBaseline.rotationX,
      ) > 1e-6 ||
      Math.hypot(
        compareAnimationEditCheck.bPosePreviewAt05.x - compareAnimPreDrag.bPoseBaseline.x,
        compareAnimationEditCheck.bPosePreviewAt05.y - compareAnimPreDrag.bPoseBaseline.y,
        compareAnimationEditCheck.bPosePreviewAt05.rotationX - compareAnimPreDrag.bPoseBaseline.rotationX,
      ) < 1 ||
      compareAnimationApplyAndUndoCheck.bAppliedSchema !== 'rig-review-applied/5' ||
      compareAnimationApplyAndUndoCheck.bAppliedOpsCount !== compareAnimationEditCheck.bOpsBeforeSwitch.length ||
      compareAnimationApplyAndUndoCheck.aAppliedAfterBApply !== null ||
      compareAnimationApplyAndUndoCheck.maxFroundDiffOnB !== 0 ||
      compareAnimationApplyAndUndoCheck.aPoseDeltaAfterBApply !== 0 ||
      compareAnimationApplyAndUndoCheck.bOpsAfterUndoAll !== 0 ||
      compareAnimationApplyAndUndoCheck.bHasPreviewAfterUndoAll !== true ||
      compareAnimationApplyAndUndoCheck.bPoseDeltaAfterUndoAllVsBaseline !== 0 ||
      compareAnimationApplyAndUndoCheck.aModelHashAfterAll !== compareAnimPreDrag.aModelHashBaseline ||
      compareAnimationApplyAndUndoCheck.bOpsAfterConcurrentAReset !== 1 ||
      compareAnimationApplyAndUndoCheck.bHasPreviewAfterConcurrentAReset !== true ||
      compareAnimationApplyAndUndoCheck.aAppliedAfterConcurrentReset !== null ||
      compareAnimationApplyAndUndoCheck.aOpsAfterConcurrentReset !== 0
    ) {
      failures.push(
        `Compare per-side animation editing check failed: ${JSON.stringify({
          compareAnimPreDrag,
          compareAnimationEditCheck,
          compareAnimationApplyAndUndoCheck,
        })}`,
      );
    }

    if (!diskUnchanged.aUnchanged || !diskUnchanged.bUnchanged)
      failures.push(`Input package bytes on disk changed after Apply: ${JSON.stringify(diskUnchanged)}`);

    if (JSON.stringify(compareCheck.commentModes) !== JSON.stringify(['setup', 'animate', 'compare']))
      failures.push(`Stage comment modes mismatch: ${JSON.stringify(compareCheck.commentModes)}`);

    if (legacyDeepLinkCheck.comparePressed !== 'true' || Math.abs(legacyDeepLinkCheck.time - 0.4) > 0.02)
      failures.push(`Legacy compare deep link failed: ${JSON.stringify(legacyDeepLinkCheck)}`);

    return {
      singleCheck,
      compareCheck,
      compareAnimationEditCheck,
      compareAnimationApplyAndUndoCheck,
      legacyDeepLinkCheck,
      diskUnchanged,
      editOwnerChecks,
      failures,
    };
  } finally {
    await session?.close();
    await singleServer?.stop(true);
    for (const name of await readdir(join(stateDir, 'open')).catch(() => [])) {
      if (!name.endsWith('.json')) continue;
      try {
        const rec = JSON.parse(await readFile(join(stateDir, 'open', name), 'utf8'));
        if (rec.pid) process.kill(rec.pid, 'SIGTERM');
      } catch {}
    }
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const result = await runCompareModeBrowserVerification();
  if (!result) process.exit(0);
  console.log(JSON.stringify(result, null, 2));
  if (result.failures.length > 0) {
    console.error(`Compare mode browser checks failed (${result.failures.length}):\n` + result.failures.join('\n'));
    process.exit(1);
  }
  process.exit(0);
}
