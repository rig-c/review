import {expect} from 'bun:test';
import {chestRowId} from '../../web/chest-regions-tool.ts';
import type {createStage1PreviewHarness} from './stage1-corrections-harness.ts';

export async function verifyStage1RebuildAndChest(
 h:Awaited<ReturnType<typeof createStage1PreviewHarness>>,
){
 const {
  models:{inspectedClipCss,inspectedHash,scratchId,scratchClipCss},
  dom:{ensureEl,rigRoot},
  fns,state,disposedAssets,disposedPlayers,refreshedBuilds,chestNotices,
  MESH_DELTA_APPLIED_SOURCE,
 }=h;

 // 6. Failed Undo preparation keeps scratch build live on stage (including scratchClipCss); successful Undo restores `inspected` model, bones, 4-triangle setup mesh, and inspectedClipCss.
 const liveScratchPlayer=fns.getState().player;
 const liveScratchAssets=fns.getState().assets;
 state.failStageBuild='inspected';
 try{
  const failedUndo=await fns.undoApply();
  expect(failedUndo.status).toBe('refused');
  expect(fns.getState().player).toBe(liveScratchPlayer);
  expect(fns.getState().assets).toBe(liveScratchAssets);
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
 }finally{
  state.failStageBuild=null;
 }

 const okUndo=await fns.undoApply();
 expect(okUndo.status).toBe('inspected');
 expect(disposedPlayers).toContain(liveScratchPlayer);
 expect(disposedAssets).toContain(liveScratchAssets);
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(fns.getState().stageModelHash).toBe(inspectedHash);
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
 expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
 expect(fns.meshSource().source.triangles.length/3).toBe(4);
 expect(refreshedBuilds.at(-1)).toBe('inspected');

 // 7. Re-apply via `applyMeshDelta` and `applyRebuild`, then verify failed Reset preserves scratch and successful Reset restores `inspected`.
 const deltaDoc={slot:'torso',skin:'default',attachment:'torso',basis:'setup',preview:'p',source:{hash:inspectedHash,vertices:[[0,0]],triangles:[0,0,0],hull:1},ops:[]};
 const deltaRes=await fns.applyMeshDelta(deltaDoc,()=>{});
 expect(deltaRes.built).toBe(true);
 expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
 expect(rigRoot.style.clipPath).toBe(scratchClipCss);
 expect(fns.meshSource().source.triangles.length/3).toBe(3);

 expect(await fns.applyMeshDelta(deltaDoc,()=>{})).toEqual({built:false,error:true,text:MESH_DELTA_APPLIED_SOURCE});
 expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
 state.failStageBuild='inspected';
 try{
  await fns.resetRebuild();
  expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
  expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
  expect(rigRoot.style.clipPath).toBe(scratchClipCss);
 }finally{
  state.failStageBuild=null;
 }

 await fns.resetRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(fns.getState().stageModelHash).toBe(inspectedHash);
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
 expect(rigRoot.style.clipPath).toBe(inspectedClipCss);
 expect(fns.meshSource().source.triangles.length/3).toBe(4);
 expect(refreshedBuilds.at(-1)).toBe('inspected');

 // Verify `applyRebuild` (Chest regions Apply · Rebuild) transitions cleanly without manual bone injection and preserves valid choices across Apply / Undo / Reset.
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 ensureEl(chestRowId(0,'cx'),'input').value='22';
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone','scratch_rib']);
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 expect(rigRoot.style.clipPath).toBe(scratchClipCss);
 await fns.undoApply();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage?.buildId).toBe(scratchId);
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 await fns.resetRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 expect(rigRoot.style.clipPath).toBe(inspectedClipCss);

 // Preserve an explicit non-default valid bone on rebuild, then clear to blank with named refusal when that bone vanishes on Reset.
 await fns.applyRebuild();
 ensureEl(chestRowId(0,'bone'),'select').value='scratch_rib';
 await fns.applyRebuild();
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('scratch_rib');
 await fns.resetRebuild();
 expect(fns.getState().stageModelBones).toEqual(['root','torso_bone']);
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
 chestNotices.length=0;
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_r bone',error:true});

 // Do not overwrite a deliberate empty choice once the catalog is usable.
 ensureEl(chestRowId(0,'bone'),'select').value='torso_bone';
 await fns.applyRebuild();
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('torso_bone');
 ensureEl(chestRowId(0,'bone'),'select').value='';
 await fns.resetRebuild();
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
 chestNotices.length=0;
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_r bone',error:true});

 // When transitioning from a disabled pre-rig catalog, honor row-name mismatch and missing source-row with blank named refusals.
 fns.setStageModelBones(null);
 fns.populateChestBones();
 expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(true);
 ensureEl(chestRowId(0,'name'),'input').value='renamed_r';
 ensureEl(chestRowId(1,'name'),'input').value='bust_l';
 for(const [f,v] of [['cx','40'],['cy','20'],['ax','6'],['ay','6'],['band','10'],['spacing','4']] as const){
  ensureEl(chestRowId(1,f),'input').value=v;
 }
 await fns.openStageCorrection({part:'torso',sourceHash:'hash-inspected',buildId:'inspected',instrument:'chest'});
 expect(ensureEl(chestRowId(0,'bone'),'select').disabled).toBe(false);
 expect(ensureEl(chestRowId(0,'bone'),'select').value).toBe('');
 expect(ensureEl(chestRowId(1,'bone'),'select').value).toBe('');
 chestNotices.length=0;
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: renamed_r bone',error:true});
 ensureEl(chestRowId(0,'bone'),'select').value='torso_bone';
 chestNotices.length=0;
 await fns.applyRebuild();
 expect(fns.getState().appliedOnStage).toBeNull();
 expect(chestNotices.at(-1)).toEqual({text:'REBUILD_REGION_INCOMPLETE: bust_l bone',error:true});
}
