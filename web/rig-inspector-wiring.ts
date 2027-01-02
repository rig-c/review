import type {BoneAdjust,ModelAssets,RigPlayer} from '@rig-c/play';
import type {CropWorldMapping} from '../src/chest-regions.ts';
import {TURN_BONE} from '../src/rig-fields.ts';
import {canvasToCrop} from './chest-editor.ts';
import {tr} from './i18n.ts';
import {bindRigInspectorTools} from './inspector-blocks.ts';
import type {JobRigMeshHost} from './job-rig-screen.ts';
import {inspectorBonePoints,inspectorSlotBox} from './main-inspector-geometry.ts';
import {sha256Hex} from './mesh-editor.ts';
import type {PartExplorer} from './part-selection.ts';
import type {PhysicsPreview} from './preview.ts';
import {stageLoadStripRow,stageStripBack} from './rebuild-client.ts';
import type {RigScreenPorts,ReviewResponse} from './rig-screen-ports.ts';
import type {bindStageJobsScreen} from './stage-jobs-screen.ts';
import type {panelNode} from './view-controls.ts';
import {setupPoseMesh} from './weights-view.ts';
import {selectedInspector} from './workspace-ui.ts';

type StageJobs = ReturnType<typeof bindStageJobsScreen>;

export interface RigInspectorWiringDeps {
 el:typeof panelNode;
 screenDom:Pick<Document,'getElementById'|'querySelector'|'querySelectorAll'>;
 inputRoot:HTMLElement|Document;
 isActive:()=>boolean;
 editPane:()=>HTMLElement;
 editCanvas:()=>HTMLCanvasElement;
 editContext:(()=>number)|undefined;
 disposeWithScreen:(dispose:()=>void)=>void;
 unavailable:()=>string|null;
 renderReadingTicks:()=>void;
 host:()=>JobRigMeshHost|null;
 readOnly:()=>string|null;
 accessRoute:(path:string)=>string;
 data:()=>ReviewResponse;
 player:()=>RigPlayer|null;
 assets:()=>ModelAssets|null;
 animation:()=>string;
 playing:()=>boolean;
 partModel:()=>unknown;
 stageModelHash:()=>string|null;
 inspectionSourceState:()=>'ready'|'pending'|'failed';
 appliedOnStage:()=>RigScreenPorts['appliedOnStage'];
 stageDraftSelection:()=>RigScreenPorts['stageDraftSelection'];
 parts:()=>PartExplorer|null;
 activeSetupBones:()=>string[]|null;
 hasStageModel:()=>boolean;
 chestMapping:()=>CropWorldMapping;
 activeChestMapping:()=>CropWorldMapping;
 rigProject:()=>(x:number,y:number)=>{x:number;y:number};
 pause:()=>void;
 redrawOverlay:(fresh:boolean)=>void;
 savePersistence:()=>void;
 renderChest:()=>void;
 renderEditDraftState:()=>void;
 drawRig:(action:()=>void)=>void;
 drawPlayer:(player:RigPlayer)=>void;
 physicsPreview:PhysicsPreview;
 stageWorld:RigScreenPorts['stageWorld'];
 seekReading:(clip:string,frame:number,exact:number|null,label:string)=>void;
 message:(value:string,error?:boolean)=>void;
 download:(name:string,content:string,mime:string)=>void;
 setIdleAdjust:(fn:BoneAdjust|null)=>void;
 setDialAdjust:(fn:BoneAdjust|null)=>void;
 setAdjust:()=>void;
 setChestEditor:(v:RigScreenPorts['chestEditor'])=>void;
 setMeshEditor:(v:RigScreenPorts['meshEditor'])=>void;
 setWeightsView:(v:RigScreenPorts['weightsView'])=>void;
 setBonesPanel:(v:RigScreenPorts['bonesPanel'])=>void;
 setCutsPanel:(v:RigScreenPorts['cutsPanel'])=>void;
 setClothPanel:(v:RigScreenPorts['clothPanel'])=>void;
 setPhysicsPanel:(v:RigScreenPorts['physicsPanel'])=>void;
 setMeshPanel:(v:RigScreenPorts['meshPanel'])=>void;
 meshPanel:()=>RigScreenPorts['meshPanel'];
 setDensityStrip:(v:RigScreenPorts['densityStrip'])=>void;
 densityStrip:()=>RigScreenPorts['densityStrip'];
 setIdlePanel:(v:RigScreenPorts['idlePanel'])=>void;
 setRigFieldsPanel:(v:RigScreenPorts['rigFieldsPanel'])=>void;
 setReadingsPanel:(v:RigScreenPorts['readingsPanel'])=>void;
 setRetargetPanel:(v:RigScreenPorts['retargetPanel'])=>void;
 setRequirementsPanel:(v:RigScreenPorts['requirementsPanel'])=>void;
 jobs:StageJobs;
}

/** Bind the screen's inspector tool panels in mount order without owning screen state. */
export function wireRigInspectorTools(deps:RigInspectorWiringDeps):void {
 const {
  el,screenDom,inputRoot,isActive,editContext,disposeWithScreen,unavailable,renderReadingTicks,
  rigProject,pause,redrawOverlay,savePersistence,renderChest,renderEditDraftState,drawRig,drawPlayer,
  physicsPreview,stageWorld,message,download,setAdjust,jobs,
 }=deps;
 const projectForInspector=()=>deps.player()?rigProject():null;
 const {exportChest}=jobs.chest;
 const {applyRebuild,resetRebuild,stageJobs,applyRetarget}=jobs.builds;
 const {applyMeshDelta,applyMesh,resetMeshBuild,meshFolds,buildDensityStrip,closeDensityStrip,meshSource,exportMesh}=jobs.mesh;
 const {applyPhysics,runReadings,runRequirements,checkBones,applyBones,applyCuts,applyCloth,resetClothBuild,resetCutsBuild,resetBonesBuild,applyRigFields,resetRigFieldsBuild,resetPhysicsBuild,applyIdle,resetIdleBuild}=jobs.panels;
 const {seekReading}=deps;

 bindRigInspectorTools({el,disposeWithScreen,unavailable,renderReadingTicks,
  chestEditor:bind=>{const editor=bind({root:screenDom,active:isActive,pane:deps.editPane(),canvas:deps.editCanvas(),project:projectForInspector,mapping:()=>deps.activeChestMapping(),
   job:deps.host()?(deps.readOnly()||deps.host()!.direction?'read-only':{
    hasPublishedSpec:()=>!!deps.host()?.chestLandmarks?.length,
    seeds:()=>deps.inspectionSourceState()==='ready'&&deps.stageModelHash()===deps.data().reviewedSource.rig?.sha256&&deps.chestMapping().available?deps.host()?.chestLandmarks??[]:[],
    selection:()=>{const part=deps.parts()?.value();return part?{slot:part.slot,skin:part.identity?.skin??null,attachment:part.identity?.attachment??null}:null;},
    download:edit=>download('chest-landmarks.json',JSON.stringify(edit,null,2)+'\n','application/json'),
   }):undefined,
   changed:()=>{renderChest();if(deps.host())renderEditDraftState();},download:()=>{void exportChest();},apply:()=>{void applyRebuild();},reset:()=>{void resetRebuild();},message,inspector:()=>selectedInspector(screenDom)});deps.setChestEditor(editor);return editor;},
  meshEditor:(bind,editRefusal)=>{const editor=bind({root:screenDom,active:isActive,pane:deps.editPane(),canvas:deps.editCanvas(),project:projectForInspector,mapping:()=>deps.chestMapping(),inspector:()=>selectedInspector(screenDom),readOnly:!!editRefusal,source:meshSource,pause,editContext,
   job:deps.host()?(deps.host()!.record||deps.host()!.direction||!deps.host()!.access.capability?'read-only':{slots:()=>deps.data().feedbackCatalog.slots??[],modelHash:()=>deps.inspectionSourceState()==='ready'&&deps.chestMapping().available?deps.stageModelHash():null}):undefined,changed:()=>{if(deps.host())renderEditDraftState();redrawOverlay(false);},download:doc=>{void exportMesh(doc);},
   apply:(doc,line)=>applyMeshDelta(doc,line),applied:()=>deps.appliedOnStage()?.schema==='rig-review-applied/3',resetBuild:()=>resetRebuild(stageWorld()),message,confirm:text=>window.confirm(tr(text)),token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()});deps.setMeshEditor(editor);return editor;},
  weightsView:bind=>{const view=bind({root:screenDom,pane:deps.editPane(),canvas:deps.editCanvas(),project:projectForInspector,inspector:()=>selectedInspector(screenDom),slot:()=>deps.parts()?.value()?.slot??deps.stageDraftSelection()?.slot??null,
   model:()=>deps.hasStageModel()?deps.partModel()??undefined:null,setup:slot=>{const loaded=deps.assets();return loaded?setupPoseMesh(loaded,deps.partModel(),slot,document.createElement('div')):null;},changed:()=>redrawOverlay(false),
   token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()});deps.setWeightsView(view);return view;},
  bonesPanel:bind=>{const panel=bind({el,root:inputRoot,active:isActive,pane:deps.editPane(),canvas:deps.editCanvas(),project:projectForInspector,mapping:()=>deps.chestMapping(),inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:savePersistence,
   check:checkBones,editContext,apply:async ops=>{await applyBones(ops);},reset:resetBonesBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()});deps.setBonesPanel(panel);return panel;},
  cutsPanel:bind=>{const panel=bind({el,root:inputRoot,active:isActive,pane:deps.editPane(),canvas:deps.editCanvas(),project:projectForInspector,mapping:()=>deps.chestMapping(),inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:savePersistence,
   apply:applyCuts,reset:resetCutsBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim(),route:deps.accessRoute});deps.setCutsPanel(panel);return panel;},
  clothPanel:bind=>{const panel=bind({el,root:inputRoot,project:projectForInspector,mapping:()=>deps.chestMapping(),inspector:()=>selectedInspector(screenDom),pause,changed:()=>redrawOverlay(false),saved:savePersistence,
   apply:applyCloth,reset:resetClothBuild,token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()});deps.setClothPanel(panel);return panel;},
  physicsPanel:bind=>{const panel=bind({el,root:inputRoot,preview:edits=>{const player=deps.player();const before=JSON.stringify(physicsPreview.read()),next=physicsPreview.sync(player,edits);if(player?.current&&!deps.playing()&&before!==JSON.stringify(next)){player.repose();drawRig(()=>drawPlayer(player));}return physicsPreview.read();},previewRead:()=>physicsPreview.read(),apply:async ops=>{await applyPhysics(ops);},reset:resetPhysicsBuild,pane:deps.editPane(),saved:savePersistence,
   bonePoints:bones=>{
    const player=deps.player();if(!player)return null;
    const project=rigProject(),pane=el('rig-pane').getBoundingClientRect(),view=el('rig-root').parentElement!.getBoundingClientRect();
    return inspectorBonePoints(player,bones,project,{pane,view});
   }});deps.setPhysicsPanel(panel);return panel;},
  meshPanel:bind=>{const panel=bind({el,pane:deps.editPane(),project:projectForInspector,mapping:()=>deps.chestMapping(),bones:()=>deps.activeSetupBones()??[],
   apply:async(part,entry)=>{await applyMesh(part,entry);},reset:resetMeshBuild,folds:async()=>{await meshFolds();},changed:()=>{redrawOverlay(false);deps.densityStrip()?.changed();},saved:savePersistence,
   token:name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim()});deps.setMeshPanel(panel);return panel;},
  densityStrip:bind=>{const strip=bind({part:()=>deps.meshPanel()?.part()??null,entry:()=>deps.meshPanel()?.entry()??null,build:buildDensityStrip,load:async i=>{await stageLoadStripRow(stageJobs(),i);},back:()=>stageStripBack(stageJobs()),close:closeDensityStrip});deps.setDensityStrip(strip);return strip;},
  idlePanel:bind=>{const panel=bind({el,root:inputRoot,apply:async(ops,keys)=>{await applyIdle(ops,keys);},reset:resetIdleBuild,pane:deps.editPane(),saved:savePersistence,
   preview:fn=>{deps.setIdleAdjust(fn);setAdjust();},
   bonePoints:bones=>{const player=deps.player();return player?inspectorBonePoints(player,bones,rigProject()):null;}});deps.setIdlePanel(panel);return panel;},
  rigFieldsPanel:bind=>{const panel=bind({el,root:inputRoot,active:isActive,apply:async ops=>{await applyRigFields(ops);},reset:resetRigFieldsBuild,reading:async(bone,relative)=>{await runReadings({readings:[{kind:'angle-range',bone,relative}]});},
   part:()=>deps.parts()?.value()?.slot??deps.stageDraftSelection()?.slot??null,inspector:()=>selectedInspector(screenDom),pause,saved:savePersistence,
   toPane:(x,y)=>{const mapping=deps.chestMapping();if(!deps.player()||!mapping.available)return null;const w=mapping.toWorld(x,y);return rigProject()(w.x,w.y);},
   toRig:(x,y)=>{const mapping=deps.chestMapping();return deps.player()&&mapping.available?canvasToCrop(rigProject(),mapping.toWorld,{x,y}):null;},
   slotBox:slot=>inspectorSlotBox(deps.player()?.posedFrame(),slot,rigProject),
   dial:fn=>{deps.setDialAdjust(fn as BoneAdjust|null);setAdjust();},
   hasTurn:()=>{const player=deps.player();if(!player)return false;try{player.bone(TURN_BONE);return true;}catch{return false;}}});deps.setRigFieldsPanel(panel);return panel;},
  readingsPanel:bind=>{const panel=bind({el,run:()=>{void runReadings();},seek:seekReading});deps.setReadingsPanel(panel);return panel;},
  retargetPanel:bind=>{const panel=bind({el,editContext,apply:body=>applyRetarget(body),reset:()=>{void resetRebuild(stageWorld());},seek:seekReading});deps.setRetargetPanel(panel);return panel;},
  requirementsPanel:bind=>{const panel=bind({el,editContext,check:runRequirements,seek:seekReading,animation:()=>deps.animation(),slot:()=>deps.parts()?.value()?.slot??deps.stageDraftSelection()?.slot??null,hash:sha256Hex});deps.setRequirementsPanel(panel);return panel;},
 });
}
