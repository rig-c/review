import {bindChestEditor} from './chest-editor.ts';
import {bindMeshEditor} from './mesh-editor.ts';
import {bindWeightsView} from './weights-view.ts';
import {bindBonesPanel} from './bones-panel.ts';
import {bindCutsPanel} from './cuts-panel.ts';
import {bindClothPanel} from './cloth-panel.ts';
import {bindPhysicsPanel} from './physics-panel.ts';
import {bindMeshPanel} from './mesh-panel.ts';
import {bindDensityStrip} from './density-strip-panel.ts';
import {bindIdlePanel} from './idle-panel.ts';
import {bindRigFieldsPanel} from './rig-fields-panel.ts';
import {bindReadingsPanel} from './readings-panel.ts';
import {bindRetargetPanel} from './retarget-panel.ts';
import {bindRequirementsPanel} from './requirements-panel.ts';
import {dropNoticeForPanel,type RebuildPanelKind} from '../src/applied-blocks.ts';
import type {RebuildStatusView} from './rebuild-client.ts';
import type {panelNode} from './view-controls.ts';

type RigInspectorToolPort = {
 el:typeof panelNode;
 disposeWithScreen:(dispose:()=>void)=>void;
 unavailable:()=>string|null;
 renderReadingTicks:()=>void;
 chestEditor:(bind:(options:Parameters<typeof bindChestEditor>[0])=>ReturnType<typeof bindChestEditor>)=>ReturnType<typeof bindChestEditor>;
 meshEditor:(bind:typeof bindMeshEditor,refusal:string|null)=>ReturnType<typeof bindMeshEditor>;
 weightsView:(bind:(options:Parameters<typeof bindWeightsView>[0])=>ReturnType<typeof bindWeightsView>)=>ReturnType<typeof bindWeightsView>;
 bonesPanel:(bind:(options:Parameters<typeof bindBonesPanel>[0])=>ReturnType<typeof bindBonesPanel>)=>ReturnType<typeof bindBonesPanel>;
 cutsPanel:(bind:(options:Parameters<typeof bindCutsPanel>[0])=>ReturnType<typeof bindCutsPanel>)=>ReturnType<typeof bindCutsPanel>;
 clothPanel:(bind:(options:Parameters<typeof bindClothPanel>[0])=>ReturnType<typeof bindClothPanel>)=>ReturnType<typeof bindClothPanel>;
 physicsPanel:(bind:(options:Parameters<typeof bindPhysicsPanel>[0])=>ReturnType<typeof bindPhysicsPanel>)=>ReturnType<typeof bindPhysicsPanel>;
 meshPanel:(bind:(options:Parameters<typeof bindMeshPanel>[0])=>ReturnType<typeof bindMeshPanel>)=>ReturnType<typeof bindMeshPanel>;
 densityStrip:(bind:(options:Parameters<typeof bindDensityStrip>[0])=>ReturnType<typeof bindDensityStrip>)=>ReturnType<typeof bindDensityStrip>;
 idlePanel:(bind:(options:Parameters<typeof bindIdlePanel>[0])=>ReturnType<typeof bindIdlePanel>)=>ReturnType<typeof bindIdlePanel>;
 rigFieldsPanel:(bind:(options:Parameters<typeof bindRigFieldsPanel>[0])=>ReturnType<typeof bindRigFieldsPanel>)=>ReturnType<typeof bindRigFieldsPanel>;
 readingsPanel:(bind:(options:Parameters<typeof bindReadingsPanel>[0])=>ReturnType<typeof bindReadingsPanel>)=>ReturnType<typeof bindReadingsPanel>;
 retargetPanel:(bind:(options:Parameters<typeof bindRetargetPanel>[0])=>ReturnType<typeof bindRetargetPanel>)=>ReturnType<typeof bindRetargetPanel>;
 requirementsPanel:(bind:(options:Parameters<typeof bindRequirementsPanel>[0])=>ReturnType<typeof bindRequirementsPanel>)=>ReturnType<typeof bindRequirementsPanel>;
};

/** Attach the existing instruments in screen order, publishing each handle before the next binder runs. */
export function bindRigInspectorTools(tools:RigInspectorToolPort):void {
 const chest=tools.chestEditor(bindChestEditor);tools.disposeWithScreen(()=>chest.dispose());
 const refusal=tools.unavailable();if(refusal)chest.unavailable(refusal);
 const meshEdit=tools.meshEditor(bindMeshEditor,refusal);tools.disposeWithScreen(()=>meshEdit.dispose());
 const weights=tools.weightsView(bindWeightsView);tools.disposeWithScreen(()=>weights.dispose());weights.refresh();
 const bones=tools.bonesPanel(bindBonesPanel);tools.disposeWithScreen(()=>bones.dispose());
 const cuts=tools.cutsPanel(bindCutsPanel);tools.disposeWithScreen(()=>cuts.dispose());
 const cloth=tools.clothPanel(bindClothPanel);tools.disposeWithScreen(()=>cloth.dispose());
 const physics=tools.physicsPanel(bindPhysicsPanel);tools.disposeWithScreen(()=>physics.dispose());
 const mesh=tools.meshPanel(bindMeshPanel);tools.disposeWithScreen(()=>mesh.dispose());
 tools.densityStrip(bindDensityStrip);
 const idle=tools.idlePanel(bindIdlePanel);tools.disposeWithScreen(()=>idle.dispose());
 const fields=tools.rigFieldsPanel(bindRigFieldsPanel);tools.disposeWithScreen(()=>fields.dispose());
 tools.readingsPanel(bindReadingsPanel);
 tools.retargetPanel(bindRetargetPanel);
 tools.requirementsPanel(bindRequirementsPanel);
 const tickResize=new ResizeObserver(tools.renderReadingTicks);tickResize.observe(tools.el('transport'));tools.disposeWithScreen(()=>tickResize.disconnect());
}

export function renderInspectorDropNotices({root,slot,meshPart,chestPart,appliedOnStage,rebuildStatus,errorText}:{
 root:Pick<Document,'querySelectorAll'>;slot:string|null;meshPart:string|null;chestPart:string|null;
 appliedOnStage:Parameters<typeof dropNoticeForPanel>[0];rebuildStatus:RebuildStatusView|null;errorText:(error:unknown)=>string;
}):void {
 for(const node of root.querySelectorAll<HTMLElement>('[data-rebuild-drop]')){
  const panel=node.dataset.rebuildDrop as RebuildPanelKind;
  const part=panel==='mesh'?meshPart:panel==='mesh-edit'?slot:panel==='chest'?chestPart:null;
  let notice='';let isError=false;
  try{notice=dropNoticeForPanel(appliedOnStage,panel,{part,handoff:rebuildStatus});}
  catch(error){notice=errorText(error);isError=true;}
  node.textContent=notice;node.hidden=!notice;node.classList.toggle('error',isError);
 }
}
