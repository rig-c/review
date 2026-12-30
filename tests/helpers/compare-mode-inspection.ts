import { CdpSession } from './compare-mode-cdp.ts';
import { activeBottomTabs, focusCompareSide } from './compare-mode-controls.ts';

interface Screen {
 refHidden:boolean; aHidden:boolean; bHidden:boolean; editSide:string; partRows:string[]; texts:Record<string,string>;
}
interface Build {
 side:string;
 setupScreen:Screen;
 animateScreen:Screen;
 setup:{
  chestCx:string; chestEditHidden:boolean; meshEditHidden:boolean; meshParamCount:number;
  densityBuildDisabled:boolean; weightsShowDisabled:boolean; bonesOptions:string[]; rigFieldsRegionCount:number;
  clothTags:string[]; cutsPanelPresent:boolean;
 };
 animate:{
  timelineLanes:number; timelineKeys:number; curvePaths:number; treeBones:string[]; gateCode:string; gateEditable:string;
  editableLanes:number; animApplyDisabled:boolean; dockPanelPresent:boolean; wholePanelTabs:boolean;
  physicsHasStrength:boolean; idleHasMesh:boolean; retargetSequences:string[];
 };
}
interface BlockRow {
 label:string; targetId:string;
 ariaSelected:string; alone:boolean; scrollTop:number; inView:boolean; dockHidden?:boolean; dockRetained?:boolean;
}
interface Inspection {
 controls:string[];
 modeButtons:{text:string}[];
 initialMode:{
  comparePressed:string; legacyPickerPresent:boolean; visibleFooters:number; headerState:string;
  compareBlocks:boolean; exportsBesideSend:boolean; timingSummaryCollapsed:boolean; copyInView:boolean;
  sharedCommentCount:number; paneLabels:string[];
 };
 switches:(Screen & {
  actualMode:string; mode:string; sendCount:number; retiredSendCount:number; sameSend:boolean;
  sendVisibleInActRow:boolean; sameHeaderState:boolean; headerStateCount:number; headerStateVisible:boolean;
  retiredStateCount:number; visibleBlockRows:number; playCount:number; playInMainToolbar:boolean;
  playVisible:boolean; sentinel:string; time:number; selectedPart:string;
 })[];
 timeBeforeSwitch:number;
 buildA:Build;
 buildB:Build;
 blockScrolling:{setup:BlockRow[];animate:BlockRow[]};
 backToCompare:Screen;
 applyIsolation:{bAppliedCount:number;aAppliedCount:number;aChestCxAfterBApply:string};
 appliedFeedbackCheck:{stageBAppliedCheck:{pass:boolean}|null;stageBFailedPatchCheck:{pass:boolean}|null};
 environmentPlayback:{
  gustPickedDelta:number; joltPickedDelta:number; gustUnpickedDelta:number; joltUnpickedDelta:number;
  compareAfterAnimateGust:{deltaA:number;deltaB:number;pausedAfterSwitchDeltaA:number;pausedAfterSwitchDeltaB:number};
  animateRestored:{controls:{applied:boolean;gustPressed:string;gustPeak:string;gustDuration:string};deltaA:number;deltaB:number};
 };
 commentModes:string[];
 binding:Record<string,string>;
}

export function inspectPair(session:CdpSession) {
    return session.evaluate<Inspection>(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const focusSide = ${focusCompareSide};
      // The controls and canvases can be ready before the first decoded, synchronized pose.
      const compareReady = () => {
        const screenReady = document.body.dataset.ready === 'true';
        const playBtn = document.getElementById('play');
        const aCanvas = document.querySelector('#a-root canvas, #a-root img');
        const bCanvas = document.querySelector('#b-root canvas, #b-root img');
        const handoff = document.getElementById('handoff-line');
        return screenReady && playBtn && !playBtn.disabled && aCanvas && bCanvas && handoff?.textContent && !handoff.textContent.includes('Reading');
      };
      const readyDeadline = performance.now() + 30000;
      while (!compareReady()) {
        if (performance.now() >= readyDeadline)
          throw new Error('Compare screen did not finish opening: ' + JSON.stringify({
            clock: document.getElementById('clock-source')?.textContent,
            message: document.getElementById('message')?.textContent,
          }));
        await sleep(25);
      }

      window.__compareBootSentinel = 'no-reload-1';

      const modeButtons = [...document.querySelectorAll('.mode-switch button')].map(b => ({
        mode: b.getAttribute('data-mode'),
        text: (b.textContent || '').trim(),
        disabled: b.disabled,
        pressed: b.getAttribute('aria-pressed'),
      }));

      const controls = [...document.querySelectorAll('.zoom-controls :is(#zoom-in,#zoom-out,#fit,#native-one,#view-menu,#zoom-value)')].map(n => n.id);
      const originalSend = document.getElementById('send-comments');
      const originalState = document.querySelector('header.topbar #dirty');
      const syncStatus = document.querySelector('#inspector-compare #sync-status');
      const timingDetails = syncStatus?.closest('details');

      const initialMode = {
        comparePressed: document.querySelector('.mode-switch [data-mode="compare"]')?.getAttribute('aria-pressed'),
        legacyPickerPresent: !!document.getElementById('mode-build-picker'),
        visibleFooters: [...document.querySelectorAll('footer,.pane-foot,.stage-footer')].filter(node => node.getClientRects().length).length,
        compareBlocks: ['provenance-full','trace','strip-panel','feedback-list'].every(id => document.getElementById(id)?.closest('#inspector-compare')),
        exportsBesideSend: ['export-json','export-markdown'].every(id =>
          document.getElementById(id)?.parentElement === originalSend?.parentElement &&
          document.getElementById(id)?.closest('#workspace-act-row')),
        headerState: originalState?.textContent.trim(),
        timingSummaryCollapsed: !!timingDetails && !timingDetails.open &&
          !!timingDetails.querySelector(':scope > summary')?.textContent.trim() &&
          !!syncStatus.textContent.trim() && !syncStatus.checkVisibility() &&
          !!timingDetails.querySelector('#trace'),
        copyInView: !!document.getElementById('copy-view')?.closest('.view-region'),
        sharedCommentCount: document.querySelectorAll('.workspace-main-toolbar #stage-comment').length,
        paneLabels: ['a', 'b'].map(side => document.getElementById(side + '-label').textContent),
        refHidden: document.getElementById('reference-pane')?.hidden,
        aHidden: document.getElementById('a-pane')?.hidden,
        bHidden: document.getElementById('b-pane')?.hidden,
      };

      // Seek to t = 0.25s and select the 'mesh' slot in Parts explorer
      const scrub = document.getElementById('scrub');
      scrub.value = '0.25';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(120);
      const timeBeforeSwitch = Number(scrub.value);

      focusSide('a');
      const meshPartBtn = document.querySelector('[data-part-list] button[data-side="a"][data-slot="mesh"]');
      if (meshPartBtn) meshPartBtn.click();
      await sleep(80);

      // Switch Setup -> Animate -> Compare -> Setup with no reload, time and selection preserved
      const readScreenState = (m) => {
        const pressedPart = document.querySelector('[data-part-list] button[aria-pressed="true"]');
        return {
          mode: m,
          actualMode: document.querySelector('header .mode-switch [aria-pressed="true"]')?.dataset.mode,
          sendCount: document.querySelectorAll('#send-comments').length,
          retiredSendCount: document.querySelectorAll('[id="submit"]').length,
          sameSend: !!originalSend && originalSend === document.getElementById('send-comments'),
          sendVisibleInActRow: !!originalSend?.closest('#workspace-act-row') && originalSend.checkVisibility(),
          sameHeaderState: !!originalState && originalState === document.querySelector('header.topbar #dirty'),
          headerStateCount: document.querySelectorAll('#dirty').length,
          headerStateVisible: !!originalState?.checkVisibility(),
          retiredStateCount: document.querySelectorAll('[id="save-state"]').length,
          visibleBlockRows: [...document.querySelectorAll('.workspace-bottom-tabs > .block-row')].filter(row => row.checkVisibility()).length,
          playCount:document.querySelectorAll('#play').length,
          playVisible:!document.getElementById('play').hidden&&document.getElementById('play').getBoundingClientRect().width>0,
          playInMainToolbar:!!document.getElementById('play').closest('.workspace-main-toolbar'),
          sentinel: window.__compareBootSentinel,
          time: Number(document.getElementById('scrub').value),
          selectedPart: pressedPart ? pressedPart.getAttribute('data-side') + ':' + pressedPart.getAttribute('data-slot') : null,
          editSide: document.getElementById('stage-layout').dataset.editSide,
          refHidden: document.getElementById('reference-pane').hidden,
          aHidden: document.getElementById('a-pane').hidden,
          bHidden: document.getElementById('b-pane').hidden,
          rigPanelHidden: document.getElementById('inspector-rig').hidden,
          playbackPanelHidden: document.getElementById('inspector-playback').hidden,
          partRows: [...document.querySelectorAll('[data-part-list] button')].map(b => b.getAttribute('data-side') + ':' + b.getAttribute('data-slot')),
          texts: {
            status: document.getElementById('message')?.textContent || '',
            inputs: document.querySelector('#workspace-left .workspace-sources > p.hint, #workspace-left > p.hint')?.textContent || '',
            partDetail: document.getElementById('selected-part')?.textContent || '',
          },
        };
      };

      const clickMode = async (m) => {
        document.querySelector('.mode-switch [data-mode="' + m + '"]').click();
        await sleep(80);
        return readScreenState(m);
      };

      const stepSetup1 = await clickMode('rig');
      const stepAnimate = await clickMode('playback');
      const stepCompare = await clickMode('compare');
      const stepSetup2 = await clickMode('rig');

      // Inspect Setup and Animate modules on Build A, then Build B
      const inspectPickedBuild = async (side) => {
        focusSide(side);
        await sleep(120);
        await clickMode('rig');
        // Ensure 'mesh' slot on the picked side is selected (without toggling it off if already pressed)
        const partBtn = document.querySelector('[data-part-list] button[data-side="' + side + '"][data-slot="mesh"]');
        if (partBtn && partBtn.getAttribute('aria-pressed') !== 'true') {
          partBtn.click();
          await sleep(100);
        }
        const setupScreen = readScreenState('rig');

        const chestCx = document.getElementById('chest-0-cx')?.value;
        const chestEditHidden = document.getElementById('chest-edit')?.hidden;
        const meshEditHidden = document.getElementById('mesh-edit')?.hidden;
        const meshParamCount = document.querySelectorAll('#mesh-params input').length;
        const densityBuildDisabled = document.getElementById('density-strip-build')?.disabled;
        const weightsShowDisabled = document.getElementById('weights-show')?.disabled;
        const bonesOptions = [...document.querySelectorAll('#bones-select option')].map(o => o.value).filter(Boolean);
        const rigFieldsRegionCount = document.querySelectorAll('#rig-fields-region select').length;
        const clothTags = [...document.querySelectorAll('#cloth-tag option')].map(o => o.value).filter(Boolean);
        const cutsPanelPresent = !!document.getElementById('cuts-panel');

        await clickMode('playback');
        const animateScreen = readScreenState('playback');
        // Select Whole rig so bone tracks (rigid, mesh) are shown in timeline and curve views
        const wholeBtn = document.querySelector('[data-part-whole]');
        if (wholeBtn && wholeBtn.getAttribute('aria-pressed') !== 'true') {
          wholeBtn.click();
          await sleep(80);
        }
        // Timeline, Curve view, Bone tree inside #animation-inspection
        document.querySelector('[data-animation-view="timeline"]')?.click();
        await sleep(40);
        const timelineLanes = document.querySelectorAll('#animation-inspection .animation-lane').length;
        const timelineKeys = document.querySelectorAll('#animation-inspection .animation-key').length;
        const editableLanes = document.querySelectorAll('#animation-inspection .animation-lane[data-editable="true"]').length;
        const gateEl = document.querySelector('#animation-inspection [data-animation-gate]');
        const gateCode = gateEl?.getAttribute('data-gate-code') || '';
        const gateEditable = gateEl?.getAttribute('data-editable') || '';
        const gateText = gateEl?.textContent || '';
        const animApplyDisabled = document.querySelector('#animation-inspection [data-animation-apply]')?.disabled ?? false;
        const dockPanelPresent = !!document.getElementById('animation-dock');
        const wholePanelTabs = !document.getElementById('animate-blocks') && !!document.querySelector('${activeBottomTabs} [data-block-target=animation-dock]');

        document.querySelector('[data-animation-view="curve"]')?.click();
        await sleep(40);
        const curvePaths = document.querySelectorAll('#animation-inspection svg[data-curve-plot] path.animation-curve').length;
        const curveReadout = document.querySelector('#animation-inspection [data-curve-readout]')?.textContent || '';

        document.querySelector('[data-animation-view="tree"]')?.click();
        await sleep(40);
        const treeBones = [...document.querySelectorAll('#animation-inspection .animation-tree [data-tree-kind="bone"]')].map(b => b.getAttribute('data-tree-name'));

        // Physics, Idle tracks, Retarget, Readings, Requirements
        const physicsText = document.getElementById('physics-rows')?.textContent || '';
        const idleText = document.getElementById('idle-track-list')?.textContent || '';
        const retargetSequences = [...document.querySelectorAll('#retarget-sequence option')].map(o => o.value).filter(Boolean);
        const readingsPresent = !!document.getElementById('readings');
        const requirementsPresent = !!document.getElementById('requirements');

        return {
          side,
          setupScreen,
          animateScreen,
          setup: {
            chestCx,
            chestEditHidden,
            meshEditHidden,
            meshParamCount,
            densityBuildDisabled,
            weightsShowDisabled,
            bonesOptions,
            rigFieldsRegionCount,
            clothTags,
            cutsPanelPresent,
          },
          animate: {
            timelineLanes,
            timelineKeys,
            editableLanes,
            gateCode,
            gateEditable,
            gateText,
            animApplyDisabled,
            dockPanelPresent,
            wholePanelTabs,
            curvePaths,
            curveReadout,
            treeBones,
            physicsHasStrength: physicsText.includes(side === 'a' ? '100' : '140'),
            idleHasMesh: idleText.includes('mesh'),
            retargetSequences,
            readingsPresent,
            requirementsPresent,
          },
        };
      };

      const buildA = await inspectPickedBuild('a');
      const buildB = await inspectPickedBuild('b');

      // Defect 5 (#235 Slice 4a), as tabs since #308: in a comparison session, switching to Setup or Animate and clicking
      // the block tabs marks aria-selected="true" and shows the chosen block alone in the panel container, with nothing
      // scrolled to reach it. #838 hides the retained Timeline while another tab owns the body.
      await clickMode('rig');
      const rigScrollRoot = document.getElementById('inspector-rig');
      rigScrollRoot.scrollTop = 0;
      await sleep(30);
      const setupBlockTargets = [
        ['Chest', 'chest-regions'],
        ['Mesh', 'mesh-panel'],
        ['Weights', 'weights'],
        ['Bones', 'bones-panel'],
        ['Fields', 'rig-fields'],
        ['Cuts', 'cuts-panel'],
        ['Cloth', 'cloth-panel'],
      ];
      const setupBlockScrolls = [];
      for (const [label, targetId] of setupBlockTargets) {
        const btn = document.querySelector('${activeBottomTabs} button[data-block-target="' + targetId + '"]');
        btn.click();
        await sleep(40);
        const targetEl = document.getElementById(targetId);
        const rootRect = rigScrollRoot.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        setupBlockScrolls.push({
          label,
          targetId,
          ariaSelected: btn.getAttribute('aria-selected'),
          alone: [...document.querySelectorAll('[role=tabpanel][aria-labelledby^="block-tab-"]')].filter((p) => p.getClientRects().length > 0 && rigScrollRoot.contains(p)).map((p) => p.id).join(',') === targetId,
          scrollTop: Math.round(rigScrollRoot.scrollTop),
          inView: targetRect.top < rootRect.bottom && targetRect.bottom > rootRect.top,
        });
      }

      await clickMode('playback');
      const animateScrollRoot = document.getElementById('inspector-playback');
      const dockEl = document.getElementById('animation-dock');
      animateScrollRoot.scrollTop = 0;
      await sleep(30);
      const animateBlockTargets = [
        ['Physics', 'physics-panel'],
        ['Idle tracks', 'idle-tracks'],
        ['Readings', 'readings'],
        ['Requirements', 'requirements'],
        ['Retarget', 'retarget'],
        ['Report', 'report-panel'],
      ];
      const animateBlockScrolls = [];
      for (const [label, targetId] of animateBlockTargets) {
        const btn = document.querySelector('${activeBottomTabs} button[data-block-target="' + targetId + '"]');
        btn.click();
        await sleep(40);
        const targetEl = document.getElementById(targetId);
        const rootRect = animateScrollRoot.getBoundingClientRect();
        const targetRect = targetEl.getBoundingClientRect();
        animateBlockScrolls.push({
          label,
          targetId,
          ariaSelected: btn.getAttribute('aria-selected'),
          alone: [...document.querySelectorAll('[role=tabpanel][aria-labelledby^="block-tab-"]')].filter((p) => p.getClientRects().length > 0 && animateScrollRoot.contains(p)).map((p) => p.id).join(',') === targetId,
          scrollTop: Math.round(animateScrollRoot.scrollTop),
          inView: targetRect.top < rootRect.bottom && targetRect.bottom > rootRect.top,
          dockHidden: dockEl.hidden,
          dockRetained: document.getElementById('animation-dock') === dockEl,
          geometry: {root:[rootRect.top,rootRect.bottom],target:[targetRect.top,targetRect.bottom],parent:targetEl.parentElement.id,hidden:targetEl.hidden,display:getComputedStyle(targetEl).display},
        });
      }
      const blockScrolling = { setup: setupBlockScrolls, animate: animateBlockScrolls };

      const backToCompare = await clickMode('compare');

      // Use the Comments control and pick a pane, then edit only the captured range.
      const inspectionReady = () => {
        const trace = document.getElementById('trace')?.textContent || '';
        return !document.getElementById('reference-video').seeking && trace.startsWith('{') && !!JSON.parse(trace).presentation?.inspection;
      };
      const commentBtn = document.getElementById('stage-comment');
      const pinComment = (side, offset) => {
        const vp = document.getElementById(side + '-viewport');
        const rect = vp.getBoundingClientRect();
        const pt = {
          bubbles: true,
          clientX: rect.left + 40 + offset * 15,
          clientY: rect.top + 40 + offset * 15,
          pointerId: 1,
          button: 0,
          buttons: 1,
          isPrimary: true,
        };
        vp.dispatchEvent(new PointerEvent('pointerdown', pt));
        vp.dispatchEvent(new PointerEvent('pointerup', { ...pt, buttons: 0 }));
        return vp;
      };
      const pickComment = (side, offset) => {
        if (commentBtn.getAttribute('aria-pressed') !== 'true') commentBtn.click();
        return pinComment(side, offset);
      };
      const placeStageComment = async (modeKey, noteText, offset, side, endFrame) => {
        await clickMode(modeKey);
        const target = side ?? (document.getElementById('a-pane').hidden ? 'b' : 'a');
        focusSide(target);
        for (let i = 0; i < 100 && !inspectionReady(); i++) await sleep(25);
        const vp = pickComment(target, offset);
        const composer = () => vp.querySelector('.stage-comment-composer');
        for (let i = 0; i < 60 && !composer(); i++) await sleep(25);
        const form = composer();
        if (!form) throw Error('COMPARE_COMMENT_COMPOSER_MISSING ' + noteText);
        if (form.querySelector('#feedback-target-kind,#feedback-target-name,#feedback-category')) throw Error('COMPARE_COMMENT_TARGET_CONTROLS');
        const noteInput = form.querySelector('input[type="text"]');
        noteInput.value = noteText;
        noteInput.dispatchEvent(new Event('input', { bubbles: true }));
        const save = () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        if (endFrame !== undefined) {
          const start = form.querySelector('#feedback-start'), end = form.querySelector('#feedback-end');
          if (!start || !end || start.value !== '1' || end.value !== '1' || start.max !== '1' || end.min !== '1' || end.max !== '2')
            throw Error('COMPARE_COMMENT_CAPTURED_RANGE ' + JSON.stringify({start:start?.value,end:end?.value,last:end?.max}));
          const paneRect = vp.getBoundingClientRect();
          if ([start, end].some(field => field.getBoundingClientRect().right > paneRect.right))
            throw Error('COMPARE_COMMENT_RANGE_CLIPPED');
          start.value = '0';
          end.value = '3'; // Declared sample exists, but is outside B's clip.
          save();
          if (!form.querySelector('[role="alert"]').textContent.includes('beyond clip last frame 2')) throw Error('COMPARE_COMMENT_CLIP_BOUND_NOT_ENFORCED');
          end.value = String(endFrame);
        }
        save();
        for (let i = 0; i < 100 && composer(); i++) await sleep(25);
        if (composer()) throw Error('COMPARE_COMMENT_DRAFT_NOT_SAVED ' + composer().textContent);
      };

      await placeStageComment('rig', 'comment in setup', 0);
      await placeStageComment('playback', 'comment in animate', 1);
      await clickMode('compare');
      scrub.value = '0.5';
      scrub.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 120 && (!inspectionReady() || Number(scrub.value) !== 0.5); i++) await sleep(25);
      const rangedText = 'comment in compare: named bone mesh is obscured';
      await placeStageComment('compare', rangedText, 2, 'b', 2);
      if (commentBtn.getAttribute('aria-pressed') === 'true') commentBtn.click();

      const sessionUrl = new URL('api/compare/session', location.href);
      if (document.querySelector('#status,label[for="status"],#strip-basis,#frame-start,#frame-end,#add-feedback') ||
          [...document.querySelectorAll('#strip-scope option')].map(o=>o.value).join() !== 'feedback')
        throw Error('COMPARE_RETIRED_CONTROL_PRESENT');
      const historical = await (await fetch(sessionUrl)).json();
      if (historical.status !== 'approved' || historical.feedback.length !== 1) throw Error('COMPARE_HISTORICAL_STATUS_FIXTURE');
      if (!originalState.classList.contains('dirty') || originalState.textContent.trim() !== 'Unsubmitted changes')
        throw Error('COMPARE_HEADER_STATE_NOT_DIRTY');
      const originalFetch = window.fetch;
      let submission, stripRequest, stripResponse;
      window.fetch = function(input, init) {
        const request = originalFetch.call(window, input, init);
        if (init?.method === 'PUT' && String(input).endsWith('/api/compare/session')) submission = JSON.parse(init.body);
        if (init?.method === 'POST' && String(input).endsWith('/api/compare/strip')) {
          stripRequest = JSON.parse(init.body);
          stripResponse = request.then(res => {
            if (!res.ok) throw Error('COMPARE_COMMENT_STRIP_FAILED ' + res.status);
            return res.clone().json();
          });
        }
        return request;
      };
      try {
        document.getElementById('strip-format').value = 'json';
        document.getElementById('strip-export').click();
        const strip = await stripResponse;
        const ranged = stripRequest?.intervals.at(-1);
        const samples = strip?.plan?.groups.at(-1)?.samples.map(sample => sample.requestedFrame);
        if (stripRequest?.intervals.length !== 4 || ranged?.basis !== 'b' || ranged.frameStart !== 0 || ranged.frameEnd !== 2 || samples?.join() !== '0,1,2')
          throw Error('COMPARE_COMMENT_BATCH_STRIP ' + JSON.stringify({ stripRequest, samples }));
        if (JSON.stringify((await (await fetch(sessionUrl)).json()).feedback) !== JSON.stringify(historical.feedback))
          throw Error('COMPARE_COMMENT_STRIP_WROTE_SESSION');
        document.getElementById('send-comments').click();
      } finally { window.fetch = originalFetch; }
      if (submission?.feedback?.length !== 4 || 'status' in submission) throw Error('COMPARE_SUBMITTED_STATUS');
      let submitted;
      for (let i = 0; i < 100; i++) {
        submitted = await (await fetch(sessionUrl)).json();
        if (submitted.feedback.length === 4 && !originalState.classList.contains('dirty') &&
            originalState.textContent.trim() === 'Submitted') break;
        await sleep(50);
      }
      const ranged = submitted?.feedback.find(f => f.summary === rangedText);
      if (originalState.classList.contains('dirty') || originalState.textContent.trim() !== 'Submitted')
        throw Error('COMPARE_HEADER_STATE_NOT_SUBMITTED');
      if (submitted?.status !== historical.status || JSON.stringify(submitted?.feedback[0]) !== JSON.stringify(historical.feedback[0]))
        throw Error('COMPARE_HISTORICAL_FEEDBACK_LOST');
      if (ranged?.side !== 'b' || ranged.context?.comment?.viewport !== 'b' ||
          ranged.context?.comment?.frame?.basis !== 'producer' || ranged.context.comment.frame.index !== 1 ||
          ranged.frameStart !== 0 || ranged.frameEnd !== 2 || ranged.context.interval?.inclusive !== true)
        throw Error('COMPARE_COMMENT_RANGE_NOT_SUBMITTED ' + JSON.stringify(ranged));
      const assertScratchCommentRefused = async (side) => {
        focusSide(side);
        if (commentBtn.getAttribute('aria-pressed') === 'true') commentBtn.click();
        commentBtn.click(); // Open the Comments list through its normal toolbar path.
        pinComment(side, 0);
        await sleep(80);
        const note = document.querySelector('#stage-comment-list .stage-comment-refusal-note');
        const message = document.getElementById('message');
        const refusal = 'COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';
        if (!note?.getClientRects().length || note.textContent !== refusal ||
            document.querySelector('.stage-comment-composer') || !message.classList.contains('error') ||
            message.textContent !== refusal)
          throw Error('COMPARE_SCRATCH_COMMENT_NOT_REFUSED ' + JSON.stringify({side, note: note?.textContent, status: message.textContent}));
      };

      // Trigger Apply · Rebuild on Build B in Setup mode
      focusSide('b');
      await sleep(80);
      await clickMode('rig');
      const editor = window.rigReviewEditor;
      const stageSource = side => {
        const {modelHash, inspectedHash, applied} = editor.stage(side);
        return {modelHash, inspectedHash, applied};
      };
      const aBeforeScratch = stageSource('a');
      const bBeforeScratch = stageSource('b');
      const assertAUnchanged = step => {
        const after = stageSource('a');
        if (JSON.stringify(after) !== JSON.stringify(aBeforeScratch)) {
          throw Error('COMPARE_SCRATCH_CHANGED_A ' + JSON.stringify({step, before: aBeforeScratch, after}));
        }
      };
      const cxInput = document.getElementById('chest-0-cx');
      cxInput.value = '16';
      cxInput.dispatchEvent(new Event('input', { bubbles: true }));
      cxInput.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(60);
      if (editor.pickedSide() !== 'b') throw Error('COMPARE_CHEST_APPLY_EDIT_SIDE');
      document.getElementById('bust-apply').click();

      for (let i = 0; i < 200; i++) {
        const items = document.querySelectorAll('#applied-list li');
        if (items.length > 0 && window.rigReviewEditor.stage('b').applied) break;
        await sleep(40);
      }
      await sleep(80);
      const bAppliedCount = document.querySelectorAll('#applied-list li').length;
      const chestStatusAfterRegionsApply = document.getElementById('chest-editor-status')?.textContent || '';
      const bAfterScratch = stageSource('b');
      const stageBApplied = bAfterScratch.applied;
      if (bBeforeScratch.applied || bAfterScratch.inspectedHash !== bBeforeScratch.inspectedHash ||
          bAfterScratch.modelHash === bBeforeScratch.modelHash || bAfterScratch.modelHash !== stageBApplied?.modelHash ||
          stageBApplied?.check?.pass !== true)
        throw Error('COMPARE_SCRATCH_NOT_APPLIED_TO_B ' + JSON.stringify({before: bBeforeScratch, after: bAfterScratch}));
      assertAUnchanged('chest Apply');

      // Switch back to Build A and verify Build A was NOT modified
      focusSide('a');
      await sleep(100);
      const aAppliedCount = document.querySelectorAll('#applied-list li').length;
      const aChestCxAfterBApply = document.getElementById('chest-0-cx')?.value;

      // Checked and failed-check scratch builds both refuse capture instead of creating a feedback row.
      await assertScratchCommentRefused('a'); // B applied, A inspected: the pair is no longer the inspected source.
      focusSide('b');
      await sleep(80);
      await clickMode('rig');
      editor.mesh.select('mesh');
      editor.mesh.set(['r'], 9);
      if (editor.pickedSide() !== 'b') throw Error('COMPARE_MESH_APPLY_EDIT_SIDE');
      const patch = await editor.mesh.apply();
      await sleep(80);
      const bAfterPatch = stageSource('b');
      const stageBFailedPatch = bAfterPatch.applied;
      if (patch?.status !== 'built' || !patch.build?.modelUrl?.startsWith('/compare-rebuild/b/') ||
          bAfterPatch.inspectedHash !== bBeforeScratch.inspectedHash || bAfterPatch.modelHash === bAfterScratch.modelHash ||
          bAfterPatch.modelHash !== patch.build.modelHash || bAfterPatch.modelHash !== stageBFailedPatch?.modelHash ||
          stageBFailedPatch?.check?.pass !== false || stageBFailedPatch.check.bars?.TEXTURE_STRETCH !== 'FAIL')
        throw Error('COMPARE_FAILED_PATCH_NOT_APPLIED_TO_B ' + JSON.stringify({patch, after: bAfterPatch}));
      assertAUnchanged('mesh patch');
      await assertScratchCommentRefused('b');
      if (JSON.stringify((await (await fetch(sessionUrl)).json()).feedback) !== JSON.stringify(submitted.feedback))
        throw Error('COMPARE_SCRATCH_COMMENT_WROTE_SESSION');

      // Bar 2: With environment applied, playing after Gust and after Jolt moves the picked build's pose
      // away from the same run without them (read as a number), while the unpicked build's pose does not change.
      focusSide('a');
      await sleep(80);
      await clickMode('playback');

      const runEnvPlayback = async (trigger) => {
        document.getElementById('physics-reset').click();
        await sleep(60);
        scrub.value = '0';
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 120; i++) {
          if (inspectionReady() && Number(document.getElementById('scrub').value) < 0.01) break;
          await sleep(25);
        }
        const windBase = document.getElementById('wind-base');
        windBase.value = '0';
        windBase.dispatchEvent(new Event('input', { bubbles: true }));
        const gustPeak = document.getElementById('wind-gust-peak');
        gustPeak.value = '3';
        gustPeak.dispatchEvent(new Event('change', { bubbles: true }));
        const gustDur = document.getElementById('wind-gust-duration');
        gustDur.value = '1.2';
        gustDur.dispatchEvent(new Event('change', { bubbles: true }));
        if (trigger === 'gust') {
          document.getElementById('wind-gust').click();
        } else if (trigger === 'jolt') {
          document.getElementById('jolt').click();
        }
        document.getElementById('play').click();
        for (let i = 0; i < 200; i++) {
          const v = document.getElementById('reference-video');
          const t = Number(document.getElementById('scrub').value);
          const msg = document.getElementById('message')?.textContent || '';
          const settled = v.paused && inspectionReady() && t >= 0.95 && msg.includes('Playback stopped at the last supported decoded reference frame');
          if (settled) break;
          await sleep(25);
        }
        await sleep(40);
        return {
          time: Number(document.getElementById('scrub').value),
          windReadout: document.getElementById('wind-readout')?.textContent || '',
          a: window.rigReviewEditor.bone('mesh', 'a'),
          b: window.rigReviewEditor.bone('mesh', 'b'),
        };
      };

      const envBaseline = await runEnvPlayback('none');
      const envGust = await runEnvPlayback('gust');
      const envJolt = await runEnvPlayback('jolt');

      // #247: Enable environment in Animate, trigger Gust, return to Compare and play:
      // neither build receives the picked environment in Compare, and returning to Animate restores the state left.
      const seekZero = async () => {
        scrub.value = '0';
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        for (let i = 0; i < 120; i++) {
          if (inspectionReady() && Number(document.getElementById('scrub').value) < 0.01) break;
          await sleep(25);
        }
      };
      const playCurrentModeToEnd = async () => {
        document.getElementById('play').click();
        for (let i = 0; i < 200; i++) {
          const v = document.getElementById('reference-video');
          const t = Number(document.getElementById('scrub').value);
          const msg = document.getElementById('message')?.textContent || '';
          const settled = v.paused && inspectionReady() && t >= 0.95 && msg.includes('Playback stopped at the last supported decoded reference frame');
          if (settled) break;
          await sleep(25);
        }
        await sleep(40);
        return {
          mode: window.rigReviewEditor.mode(),
          time: Number(document.getElementById('scrub').value),
          windReadout: document.getElementById('wind-readout')?.textContent || '',
          a: window.rigReviewEditor.bone('mesh', 'a'),
          b: window.rigReviewEditor.bone('mesh', 'b'),
        };
      };

      document.getElementById('physics-reset').click();
      await sleep(60);
      await clickMode('compare');
      await seekZero();
      const compareBaseline = await playCurrentModeToEnd();

      await seekZero();
      await clickMode('playback');
      document.getElementById('wind-base').value = '0';
      document.getElementById('wind-base').dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('wind-gust-peak').value = '3';
      document.getElementById('wind-gust-peak').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('wind-gust-duration').value = '1.2';
      document.getElementById('wind-gust-duration').dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('wind-gust').click();
      await sleep(40);

      await clickMode('compare');
      const compareAfterAnimateGust = await playCurrentModeToEnd();

      await clickMode('playback');
      const animateRestoredControls = {
        applied: document.getElementById('environment-applied')?.checked ?? false,
        gustPressed: document.getElementById('wind-gust')?.getAttribute('aria-pressed') ?? null,
        gustPeak: document.getElementById('wind-gust-peak')?.value ?? '',
        gustDuration: document.getElementById('wind-gust-duration')?.value ?? '',
        windReadoutBeforePlay: document.getElementById('wind-readout')?.textContent || '',
      };
      await seekZero();
      const animateRestoredPlay = await playCurrentModeToEnd();

      await clickMode('compare');
      const comparePausedAfterAnimateGust = {
        a: window.rigReviewEditor.bone('mesh', 'a'),
        b: window.rigReviewEditor.bone('mesh', 'b'),
      };

      document.getElementById('physics-reset').click();
      await sleep(60);

      const poseDelta = (p1, p2) => Math.hypot((p1?.x ?? 0) - (p2?.x ?? 0), (p1?.y ?? 0) - (p2?.y ?? 0), (p1?.rotationX ?? 0) - (p2?.rotationX ?? 0));
      const environmentPlayback = {
        baseline: envBaseline,
        gust: envGust,
        jolt: envJolt,
        gustPickedDelta: poseDelta(envGust.a, envBaseline.a),
        joltPickedDelta: poseDelta(envJolt.a, envBaseline.a),
        gustUnpickedDelta: poseDelta(envGust.b, envBaseline.b),
        joltUnpickedDelta: poseDelta(envJolt.b, envBaseline.b),
        compareBaseline,
        compareAfterAnimateGust: {
          play: compareAfterAnimateGust,
          deltaA: poseDelta(compareAfterAnimateGust.a, compareBaseline.a),
          deltaB: poseDelta(compareAfterAnimateGust.b, compareBaseline.b),
          pausedAfterSwitchDeltaA: poseDelta(comparePausedAfterAnimateGust.a, compareBaseline.a),
          pausedAfterSwitchDeltaB: poseDelta(comparePausedAfterAnimateGust.b, compareBaseline.b),
        },
        animateRestored: {
          controls: animateRestoredControls,
          play: animateRestoredPlay,
          deltaA: poseDelta(animateRestoredPlay.a, compareBaseline.a),
          deltaAFromWindZeroBaseline: poseDelta(animateRestoredPlay.a, envBaseline.a),
          deltaB: poseDelta(animateRestoredPlay.b, compareBaseline.b),
        },
      };

      const [compareRes, sessionRes] = await Promise.all([
        fetch(new URL('api/compare', location.href)),
        fetch(new URL('api/compare/session', location.href)),
      ]);
      const compareData = await compareRes.json();
      const sessionData = await sessionRes.json();
      const commentModes = (sessionData.feedback || []).map(f => f.context?.comment?.mode).filter(Boolean);

      return {
        controls,
        modeButtons,
        initialMode,
        timeBeforeSwitch,
        switches: [stepSetup1, stepAnimate, stepCompare, stepSetup2],
        buildA,
        buildB,
        blockScrolling,
        backToCompare,
        applyIsolation: {
          bAppliedCount,
          aAppliedCount,
          aChestCxAfterBApply,
        },
        appliedFeedbackCheck: {
          chestStatusAfterRegionsApply,
          stageBAppliedCheck: stageBApplied?.check ?? null,
          stageBFailedPatchCheck: stageBFailedPatch?.check ?? null,
        },
        environmentPlayback,
        commentModes,
        binding: {
          sourceHash: compareData.sourceHash,
          aRigSha256: compareData.a.reviewedSource.rig.sha256,
          bRigSha256: compareData.b.reviewedSource.rig.sha256,
          referenceSha256: compareData.reference.sha256,
        },
      };
    })()`);

}
