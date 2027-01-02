import {createStage1DraftStatus,createStage1PreviewHarness,type Stage1ControllerSource} from './helpers/stage1-corrections-harness.ts';
import {verifyStage1RebuildAndChest} from './helpers/stage1-corrections-rebuild-checks.ts';
import {test,expect} from 'bun:test';
import {chestRowId} from '../web/chest-regions-tool.ts';

// All phases share one player lifetime and one global restoration boundary.
export function registerStage1Preview(controllerSource:Stage1ControllerSource){
test('#562(ii) handoffText renders joined draft provenance vs installed tools without synthetic handoff, and Stage 1 pre-rig setup instruments load, transact, apply, undo, and reset a verified live preview model while preserving preceding state on race or failure',async()=>{
 const {handoffText}=await import('../web/rebuild-client.ts');

 const draftStatus=createStage1DraftStatus();
 const shown=handoffText(draftStatus as any);
 expect(shown.error).toBe(false);
 expect(shown.text).toBe('Draft chain (@rig-c/parts 1.48.0): derived/drafts/chain/config.json sha256 1234567890ab… · parts derived/drafts/chain/input · installed @rig-c/parts 1.49.0 · rig-c 2.64.1');
 expect(shown.text).not.toContain('Handoff ');

 const lockedShown=handoffText({
  ...draftStatus,
  available:false,
  draft:{...draftStatus.draft,editable:false},
  reason:'PARTS_VERDICT_READ_ONLY: Stage 1 sign-off is already recorded',
 } as any);
 expect(lockedShown.error).toBe(true);
 expect(lockedShown.text).toContain('PARTS_VERDICT_READ_ONLY: Stage 1 sign-off is already recorded');

 const h=await createStage1PreviewHarness(controllerSource,draftStatus);
 try{
  const {
   models:{
    inspectedClipPolygon,inspectedClipCss,inspectedDoc,inspectedBytes,inspectedHash,
    scratchId,scratchClipPolygon,scratchClipCss,scratchDoc,scratchBytes,scratchHash,
    unclippedScratchId,unclippedScratchHash,
   },
   dom:{ensureEl,rigRoot,rigEmpty,animSelectEl,workspaceLeft,fakeDocument},
   modelResponses,fns,partsExplorer,stagePayloads,state,
   disposedAssets,disposedPlayers,refreshedBuilds,selectedInspector,
  }=h;

  // 0. Normal Pre-Rig entry before opening correction: no compiled model drawn yet, feedbackCatalog.bones/slots stay null, view is reference, clipPath is baseline 'inset(2px)'.
  expect(fns.getState().player).toBeNull();
  expect(fns.getState().partModel).toBeNull();
  expect(fns.getState().stageModelBones).toBeNull();
  expect(fns.hasStageModel()).toBe(false);
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(true);
  expect(ensureEl(chestRowId(0,'bone'),'select').options.map((o:any)=>o.value)).toEqual(['']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
  expect(ensureEl(chestRowId(0,'name'),'input').value).toBe('bust_r');
  expect(ensureEl(chestRowId(0,'cx'),'input').value).toBe('20');
  expect(fns.getState().chestFormPart).toBe('torso');
  expect(fns.getState().view).toBe('reference');
  expect(fns.getState().effectiveView).toBe('reference');
  expect(fns.getState().viewportState.activeCamera).toBe('reference');
  expect(selectedInspector(fakeDocument)).toBe('view');
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(partsExplorer.value()).toBeNull();
  expect(partsExplorer.refusal('single')).toBeNull();
  expect(workspaceLeft.querySelector('[data-part-status]')!.textContent).toBe('No compiled rig catalog available');
  expect(fns.meshSource()).toMatchObject({ok:false,code:expect.stringMatching(/^MESH_EDIT_MODEL_UNAVAILABLE:/)});

  // 1. Locked (`inspectionOnly: true`) and unmapped parts refuse in openStageCorrection before loading any model or touching selection.
  stagePayloads.inspected.draft.inspectionOnly=true;
  try{
   await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'mesh'})).rejects.toThrow('PARTS_VERDICT_READ_ONLY');
  }finally{
   delete stagePayloads.inspected.draft.inspectionOnly;
  }
  await expect(fns.openStageCorrection({part:'unknown',sourceHash:'hash-inspected',buildId:'inspected',instrument:'mesh'})).rejects.toThrow('STAGE_DRAFT_MISMATCH');
  expect(fns.getState().player).toBeNull();
  expect(disposedAssets).toHaveLength(0);

  // 2. Exact `(buildId, url, modelHash)` tuple enforcement: refuses missing/invalid fields without falling back to stageModelHash, and uses a single bounded stageDraftTarget instead of an unbounded Map.
  expect(fns.getState().stageDraftTargets).toBeUndefined();
  expect(fns.getState().stageDraftTarget).toBeNull();
  expect(()=>fns.draftScratchTarget('','/rebuild/a/skeleton.model.json',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget('inspected','/rebuild/a/skeleton.model.json',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget(scratchId,'',scratchHash)).toThrow('STAGE_DRAFT_MISMATCH');
  expect(()=>fns.draftScratchTarget(scratchId,`/rebuild/${scratchId}/skeleton.model.json`,'')).toThrow('STAGE_DRAFT_MISMATCH');
  await expect(fns.resolveStageDraftTarget(scratchId)).rejects.toThrow('STAGE_DRAFT_STALE');

  // 2b. First-open commit rollback after parts.select mutates explorer/view/camera/inspector and nextPlayer writes root clip:
  // everything rolls back cleanly to the initial pre-open state (parts.clear('single'), no catalog refusal, view='reference', activeCamera='reference', inspector='view', clipPath='inset(2px)', buttons/selects disabled, clearPreview not called).
  state.failSelectAfterSelectOnce=true;
  await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('SELECT_POST_MUTATION_FAILURE');
  expect(disposedPlayers).toHaveLength(1);
  expect(disposedAssets).toHaveLength(1);
  expect(fns.getState().player).toBeNull();
  expect(fns.getState().assets).toBeNull();
  expect(fns.getState().partModel).toBeNull();
  expect(fns.getState().stageModelBones).toBeNull();
  expect(fns.getState().stageDraftSelection).toBeNull();
  expect(fns.getState().stageDraftTarget).toBeNull();
  expect(partsExplorer.value()).toBeNull();
  expect(partsExplorer.refusal('single')).toBeNull();
  expect(workspaceLeft.dataset.parts).toBeUndefined();
  expect(workspaceLeft.querySelector('[data-part-list]')!.querySelectorAll('button')).toHaveLength(0);
  expect(workspaceLeft.querySelector('[data-part-status]')!.textContent).toBe('No compiled rig catalog available');
  expect(fns.getState().view).toBe('reference');
  expect(fns.getState().effectiveView).toBe('reference');
  expect(fns.getState().viewportState.activeCamera).toBe('reference');
  expect(selectedInspector(fakeDocument)).toBe('view');
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(rigEmpty.hidden).toBe(false);
  expect(animSelectEl.disabled).toBe(true);
  expect(animSelectEl.options).toHaveLength(0);
  expect(ensureEl('layer-mesh','input').disabled).toBe(true);
  expect(state.clearPreviewCalls).toBe(0);

  // 3. Eligible Stage 1 draft opens correction by loading the hash-verified draft model into a real RigPlayer + setup mesh + root clip polygon A.
  await fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'});
  const afterOpen=fns.getState();
  expect(afterOpen.player).not.toBeNull();
  expect(afterOpen.assets).not.toBeNull();
  expect(afterOpen.partModel).toEqual(inspectedDoc);
  expect(afterOpen.stageModelBones).toEqual(['root','torso_bone']);
  expect(fns.activeSetupBones()).toEqual(['root','torso_bone']);
  expect(afterOpen.feedbackCatalog).toEqual({bones:null,slots:null,animations:[]});
  expect(afterOpen.chestMapping.available).toBe(true);
  expect(afterOpen.stageCorrectionPart).toBe('torso');
  expect(afterOpen.stageDraftSelection).toEqual({
   part:'torso',
   slot:'torso',
   skin:'default',
   attachment:'torso',
   sourceHash:'hash-inspected',
   buildId:'inspected',
  });
  expect(partsExplorer.value()?.identity).toMatchObject({skin:'default',attachment:'torso'});
  expect(workspaceLeft.querySelector('[data-part-list]')!.querySelectorAll('button').map(b=>b.dataset.slot)).toEqual(['clip_mask','torso']);
  const openedClip=afterOpen.player.posedFrame().order.find((row:any)=>row.slot==='torso')?.clip?.polygon;
  expect(openedClip).toHaveLength(inspectedClipPolygon.length);
  inspectedClipPolygon.forEach((coordinate,index)=>expect(openedClip[index]).toBeCloseTo(coordinate,5));
  const openedCanvas=rigRoot.children.find(node=>node.tagName==='CANVAS') as any;
  expect(openedCanvas).toBeDefined();
  const openedPixels=openedCanvas.getContext('2d').getImageData(0,0,openedCanvas.width,openedCanvas.height).data as Uint8ClampedArray;
  expect(openedPixels.some((value,index)=>index%4===3&&value>0)).toBe(true);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(animSelectEl.disabled).toBe(false);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(afterOpen.view).toBe('rig');
  expect(selectedInspector(fakeDocument)).toBe('rig');
  expect(ensureEl('mesh-edit','button').getAttribute('aria-pressed')).toBe('true');
  expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(false);
  expect(ensureEl(chestRowId(0,'bone'),'select').options.map((o:any)=>o.value)).toEqual(['','root','torso_bone']);
  expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
  expect(ensureEl(chestRowId(1,'bone'),'select').value).toBe('');
  const openMesh=fns.meshSource();
  expect(openMesh.ok).toBe(true);
  expect(openMesh.source.vertices).toHaveLength(5);
  expect(openMesh.source.triangles.length/3).toBe(4);

  const livePlayer1=afterOpen.player;
  const liveAssets1=afterOpen.assets;

  // 4a. Phase A failure (hash mismatch on scratch model fetch) disposes staged nextAssets and keeps livePlayer1 + inspected model intact.
  const wrongBytes=new TextEncoder().encode(JSON.stringify({...scratchDoc,tampered:true}));
  modelResponses.set(`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:wrongBytes});
  const patch={schema:'rig-review-config-patch/1',config_sha256:draftStatus.draft.config.sha256,ops:[{op:'add',path:'/meshes/torso/density',value:16}],producer:{name:'@rig-c/parts',version:'1.49.0'},op:{cmd:'remesh',args:['--part','torso']}};
  const playersDisposedBefore4a=disposedPlayers.length;
  try{
   const badHashApply=await fns.applyPatch(patch);
   expect(badHashApply.status).toBe('refused');
   expect(badHashApply.error).toContain('DIRECTION_SOURCE_CHANGED');
   expect(fns.getState().player).toBe(livePlayer1);
   expect(fns.getState().assets).toBe(liveAssets1);
   expect(fns.getState().appliedOnStage).toBeNull();
   expect(fns.getState().stageModelHash).toBe(inspectedHash);
   expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
   expect(disposedPlayers).toHaveLength(playersDisposedBefore4a);
  }finally{
   modelResponses.set(`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,{bytes:scratchBytes});
  }

  // 4b. Phase A final re-read failure (server selection/source changes while model is loading) disposes nextAssets and keeps livePlayer1 intact.
  const assetsDisposedBefore=disposedAssets.length;
  state.onStagePartsCall=(call,b)=>{
   if(b===scratchId&&call>=2)stagePayloads[scratchId].sourceHash='mutated-mid-flight';
  };
  state.stagePartsCallCount=0;
  let midFlightFailedApply:{status:string;error?:string};
  try{
   midFlightFailedApply=await fns.applyPatch(patch);
  }finally{
   state.onStagePartsCall=null;
   stagePayloads[scratchId].sourceHash='hash-scratch';
  }
  expect(midFlightFailedApply.status).toBe('refused');
  expect(midFlightFailedApply.error).toContain('STAGE_DRAFT_STALE');
  expect(disposedAssets.length).toBe(assetsDisposedBefore+1);
  expect(disposedPlayers).toHaveLength(playersDisposedBefore4a);
  expect(fns.getState().player).toBe(livePlayer1);
  expect(fns.getState().assets).toBe(liveAssets1);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(fns.meshSource().source.triangles.length/3).toBe(4);

  // 4c. Actual two overlapping openStageCorrection calls with controlled async fetch barriers:
  // first open waits at model fetch barrier while second open runs and commits livePlayer2; releasing first open throws STAGE_DRAFT_STALE, disposes only its own nextAssets, and preserves livePlayer2.
  let notifyFirstFetch!:()=>void;
  const firstFetchReached=new Promise<void>(r=>{notifyFirstFetch=r;});
  let releaseFirstFetch!:()=>void;
  const firstFetchBarrier=new Promise<void>(r=>{releaseFirstFetch=r;});
  let interceptFirstFetch=true;
  modelResponses.set('http://127.0.0.1:4173/assets/build/skeleton.model.json',{
   bytes:inspectedBytes,
   hook:async()=>{
    if(interceptFirstFetch){
     interceptFirstFetch=false;
     notifyFirstFetch();
     await firstFetchBarrier;
    }
   },
  });
  let livePlayer2:unknown=null;
  let liveAssets2:unknown=null;
  let firstOpenSettled=false;
  const firstOpenPromise=fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'chest'});
  try{
   await firstFetchReached;
   const secondOpenPromise=fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'});
   await secondOpenPromise;
   livePlayer2=fns.getState().player;
   liveAssets2=fns.getState().assets;
   expect(livePlayer2).not.toBeNull();
   expect(livePlayer2).not.toBe(livePlayer1);
   expect(disposedPlayers).toContain(livePlayer1);
   expect(disposedAssets).toContain(liveAssets1);
   const assetsDisposedBeforeFirstRelease=disposedAssets.length;
   releaseFirstFetch();
   firstOpenSettled=true;
   await expect(firstOpenPromise).rejects.toThrow('STAGE_DRAFT_STALE');
   modelResponses.set('http://127.0.0.1:4173/assets/build/skeleton.model.json',{bytes:inspectedBytes});
   expect(disposedAssets.length).toBe(assetsDisposedBeforeFirstRelease+1);
   expect(disposedPlayers).not.toContain(livePlayer2);
   expect(disposedAssets).not.toContain(liveAssets2);
   expect(fns.getState().player).toBe(livePlayer2);
   expect(fns.getState().assets).toBe(liveAssets2);
   expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  }finally{
   releaseFirstFetch();
   modelResponses.set('http://127.0.0.1:4173/assets/build/skeleton.model.json',{bytes:inspectedBytes});
   if(!firstOpenSettled)await firstOpenPromise.catch(()=>{});
  }

  // Changes during the final awaited re-read must be checked before live mutation.
  const beforeStaleAssets=disposedAssets.length;
  state.stagePartsCallCount=0;
  state.onStagePartsCall=call=>{if(call===2)fns.setRebuildBusy(true);};
  try{
   await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{state.onStagePartsCall=null;fns.setRebuildBusy(false);}
  expect(disposedAssets.length).toBe(beforeStaleAssets+1);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(disposedPlayers).not.toContain(livePlayer2);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // Actual explorer callbacks invalidate an in-flight open even when the user
  // returns to the original mode before the await finishes.
  state.stagePartsCallCount=0;
  state.onStagePartsCall=call=>{
   if(call!==2)return;
   partsExplorer.select({side:'single',slot:'torso',mode:'solo'});
   partsExplorer.select({side:'single',slot:'torso',mode:'context'});
  };
  try{
   await expect(fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'delta'})).rejects.toThrow('STAGE_DRAFT_STALE');
  }finally{state.onStagePartsCall=null;}
  expect(disposedAssets.length).toBe(beforeStaleAssets+2);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(partsExplorer.value()).toMatchObject({slot:'torso',mode:'context'});
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

  // 4d. Late Phase B commit rollback inside final fitCamera() after drawRig + parts.select + renderLayout + updateChestMapping:
  // custom camera zoom/center, rigRoot transform/clipPath (polygon A), #animation-select options, physicsPreview, and playback intent are all preserved/restored!
  fns.getState().viewportState.zoom=2.5;
  fns.getState().viewportState.cameraCenter={x:7,y:11};
  fns.fitCamera();
  const customLeft=rigRoot.style.left,customTop=rigRoot.style.top,customTransform=rigRoot.style.transform;
  fns.setPlaying(true);
  state.clearPreviewCalls=0;
  state.playPreviewCalls=0;
  let fitCallsInCommit=0;
  state.fitCameraHook=()=>{
   fitCallsInCommit++;
   // The same slot remains selected. renderLayout fits once, then the
   // explicit final fit runs after selection, layout and mapping are committed.
   if(fitCallsInCommit===2){
    state.fitCameraHook=null;
    throw new Error('FIT_CAMERA_LATE_FAILURE');
   }
  };
  let failedLateApply:{status:string;error?:string};
  try{
   failedLateApply=await fns.applyPatch(patch);
  }finally{
   state.fitCameraHook=null;
   fns.setPlaying(false);
  }
  expect(failedLateApply.status).toBe('refused');
  expect(failedLateApply.error).toContain('FIT_CAMERA_LATE_FAILURE');
  expect(disposedPlayers).not.toContain(livePlayer2);
  expect(disposedAssets).not.toContain(liveAssets2);
  expect(fns.getState().player).toBe(livePlayer2);
  expect(fns.getState().assets).toBe(liveAssets2);
  expect(fns.getState().partModel).toEqual(inspectedDoc);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
  expect(partsExplorer.value()?.identity).toMatchObject({skin:'default',attachment:'torso'});
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.getState().viewportState.zoom).toBe(2.5);
  expect(fns.getState().viewportState.cameraCenter).toEqual({x:7,y:11});
  expect(rigRoot.style.left).toBe(customLeft);
  expect(rigRoot.style.top).toBe(customTop);
  expect(rigRoot.style.transform).toBe(customTransform);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(state.clearPreviewCalls).toBe(0);
  expect(state.playPreviewCalls).toBe(1);

  // A later UI failure after animation/layer controls changed restores those
  // controls and the caller's camera, leaving the previous physics preview intact.
  state.clearPreviewCalls=0;
  const beforeUiFailureNodes=[...rigRoot.children];
  state.idleModelHook=()=>{throw new Error('IDLE_MODEL_UI_FAILURE');};
  let failedUiApply:{status:string;error?:string};
  try{
   failedUiApply=await fns.applyPatch(patch);
  }finally{
   state.idleModelHook=null;
  }
  expect(failedUiApply.status).toBe('refused');
  expect(failedUiApply.error).toContain('IDLE_MODEL_UI_FAILURE');
  expect(fns.getState().player).toBe(livePlayer2);
  expect(fns.getState().assets).toBe(liveAssets2);
  expect(fns.getState().appliedOnStage).toBeNull();
  expect(rigRoot.children).toEqual(beforeUiFailureNodes);
  expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
  expect(fns.getState().viewportState.zoom).toBe(2.5);
  expect(fns.getState().viewportState.cameraCenter).toEqual({x:7,y:11});
  expect(rigRoot.style.transform).toBe(customTransform);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_inspected']);
  expect(animSelectEl.disabled).toBe(false);
  expect(rigEmpty.hidden).toBe(true);
  expect(state.clearPreviewCalls).toBe(0);
  expect(disposedPlayers).not.toContain(livePlayer2);

  // 5. Successful Apply (`applyPatch`) across two consecutive clipped models (`inspectedDoc` polygon A -> `scratchDoc` polygon B):
  // `prevPlayer.renderer.render({ order: [] })` releases root clip before `nextPlayer.draw()` so `prevPlayer.dispose()` does NOT clobber `scratchClipCss`!
  const builtApply=await fns.applyPatch(patch);
  expect(builtApply).toMatchObject({status:'built'});
  expect(disposedPlayers).toContain(livePlayer2);
  expect(disposedAssets).toContain(liveAssets2);
  const afterScratch=fns.getState();
  expect(afterScratch.player).not.toBe(livePlayer2);
  expect(afterScratch.appliedOnStage?.buildId).toBe(scratchId);
  expect(afterScratch.stageModelHash).toBe(scratchHash);
  expect(afterScratch.partModel).toEqual(scratchDoc);
  expect(afterScratch.stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(afterScratch.feedbackCatalog).toEqual({bones:null,slots:null,animations:[]});
  const scratchClip=afterScratch.player.posedFrame().order.find((row:any)=>row.slot==='torso')?.clip?.polygon;
  expect(scratchClip).toHaveLength(scratchClipPolygon.length);
  scratchClipPolygon.forEach((coordinate,index)=>expect(scratchClip[index]).toBeCloseTo(coordinate,5));
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
  expect(animSelectEl.options.map(o=>o.value)).toEqual(['idle_scratch']);
  expect(fns.meshSource().source.triangles.length/3).toBe(3);
  expect(refreshedBuilds).toEqual([scratchId]);

  // Verify resolveStageDraftTarget recovers the exact tuple from `/api/rebuild/${scratchId}` when single cached stageDraftTarget is cleared.
  expect(afterScratch.stageDraftTarget).toEqual({
   buildId:scratchId,
   url:`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,
   prefix:`/rebuild/${scratchId}/`,
   sha256:scratchHash,
  });
  fns.setStageDraftTarget(null);
  const resolvedScratch=await fns.resolveStageDraftTarget(scratchId);
  expect(resolvedScratch).toEqual({
   buildId:scratchId,
   url:`http://127.0.0.1:4173/rebuild/${scratchId}/skeleton.model.json`,
   prefix:`/rebuild/${scratchId}/`,
   sha256:scratchHash,
  });

  // 5b. Transition from clipped model (`scratchDoc`) to unclipped model (`unclippedScratchDoc`) restores original pre-existing baseline `rigRoot.style.clipPath` ('inset(2px)'), never hardcoding "".
  h.setActiveRebuildJob(unclippedScratchId,unclippedScratchHash);
  const unclippedApply=await fns.applyPatch(patch);
  expect(unclippedApply).toMatchObject({status:'built'});
  expect(fns.getState().appliedOnStage?.buildId).toBe(unclippedScratchId);
  const unclippedFrame=fns.getState().player.posedFrame();
  expect(unclippedFrame.order).toHaveLength(1);
  expect(unclippedFrame.order[0].clip).toBeUndefined();
  expect(rigRoot.style.clipPath).toBe('inset(2px)');
  expect(animSelectEl.disabled).toBe(true);
  expect(animSelectEl.options).toHaveLength(0);
  h.setActiveRebuildJob(scratchId,scratchHash);
  await fns.applyPatch(patch);
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);

  await verifyStage1RebuildAndChest(h);
 }finally{
  h.dispose();
 }
});
}
