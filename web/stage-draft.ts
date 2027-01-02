import {stageDraftBinding,scratchModelTarget,builtModelUrl,type DraftMapping,type StageDraftModelTarget,type StageDraftTransition} from './stage-draft-binding.ts';
import {captureDraftControls,showDraftLabel} from './stage-draft-controls.ts';
import {partCatalog,type PartEntry} from './part-selection.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {loadModel,RigPlayer,type ModelAssets} from '@rig-c/play';
import {readSetupPose,modelBoneNames} from './setup-pose.ts';
import {chestStatusForPart,chestSeed,type RebuildStatusView} from './rebuild-client.ts';
import {cropWorldMapping} from '../src/chest-regions.ts';
import {selectedInspector} from './workspace-ui.ts';
import {tr} from './i18n.ts';
import {environmentFor,loadModelDocument} from '../src/environment.ts';
import {type StageWorld} from './environment-world.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'screenUrl'|'toolSide'|'screenDom'|'el'|'button'|'text'|'option'|'access'|'viewport'|'fitCamera'|
 'renderCameraControls'|'readOnly'|'data'|'directionPanel'|'assets'|'player'|'animation'|'playing'|
 'time'|'duration'|'view'|'rigInput'|'effectiveView'|'parts'|'inspectionSourceState'|
 'refreshAnimationInspection'|'chestEditor'|'meshEditor'|'weightsView'|'partModel'|'stageModelBones'|
 'inspectedModel'|'rebuildStatus'|'appliedOnStage'|'rebuildBusy'|'stageModelHash'|'inspectorBlocks'|
 'layers'|'chestMapping'|'setupChestWorld'|'readSetupChest'|'wind'|'joltQueue'|'environmentApplied'|
 'gravityValue'|'syncEnvironmentInputs'|'idlePanel'|'meshPanel'|'physicsPanel'|'message'|'api'|
 'assetUrl'|'renderLayout'|'renderTransport'|'drawRig'|'drawPlayer'|'seek'|'pause'|'renderCues'|
 'configureTurnPad'|'stageLoadInputs'|'configurePartSets'|'createInspectionPlayer'|'showInspector'|
 'redrawOverlay'|'renderIdle'|'playPreview'|'populateChestBones'|'updateChestMapping'|'renderChest'|
 'applyEnvironment'|'stageDocumentSet'|'boneSetup'|'chestFormPart'|'rebindChestPart'|'loadRebuildStatus'|
 'stageSource'|'stageCorrectionPart'|'stageCorrectionRebinding'|'stageDraftRequestToken'|
 'stageDraftSelection'>;

/** Prepare and commit source-bound draft transitions for one mounted stage. */
export function bindStageDraft(live:Ports){
 const {
 screenUrl,toolSide,screenDom,el,button,text,option,viewport,fitCamera,renderCameraControls,
 refreshAnimationInspection,layers,readSetupChest,wind,environmentApplied,gravityValue,
 syncEnvironmentInputs,message,api,assetUrl,renderLayout,renderTransport,drawRig,drawPlayer,seek,pause,
 renderCues,configureTurnPad,stageLoadInputs,configurePartSets,createInspectionPlayer,showInspector,
 redrawOverlay,renderIdle,playPreview
 }=live;

let stageCommittedEntries:PartEntry[]|null=null;
let stageDraftTarget:StageDraftModelTarget|null=null;
function canManageApplied():boolean{return Boolean(live.inspectedModel||live.data?.capabilities?.preRig||live.rebuildStatus?.draft);}
function draftInspectedTarget():StageDraftModelTarget{
 const rig=live.data?.reviewedSource?.rig;
 if(!rig||typeof rig.path!=='string'||!rig.path||typeof rig.sha256!=='string'||!rig.sha256)throw new Error('STAGE_DRAFT_MISMATCH');
 return {buildId:'inspected',url:new URL(assetUrl(rig.path),screenUrl.href).href,prefix:live.access.route('/assets/'),sha256:rig.sha256};
}
function draftScratchTarget(buildId:unknown,modelUrl:unknown,modelHash:unknown):StageDraftModelTarget{
 return scratchModelTarget(buildId,modelUrl,modelHash,live.access,screenUrl);
}
async function resolveStageDraftTarget(buildId:string):Promise<StageDraftModelTarget>{
 if(buildId==='inspected')return draftInspectedTarget();
 if(!live.appliedOnStage||live.appliedOnStage.buildId!==buildId||typeof live.appliedOnStage.modelHash!=='string'||!live.appliedOnStage.modelHash)throw new Error('STAGE_DRAFT_STALE');
 if(stageDraftTarget&&stageDraftTarget.buildId===buildId&&stageDraftTarget.sha256===live.appliedOnStage.modelHash)return stageDraftTarget;
 const hash=live.appliedOnStage.modelHash;
 const job=await api<unknown>(`/api/rebuild/${buildId}`);
 if(live.appliedOnStage?.buildId!==buildId||live.appliedOnStage.modelHash!==hash)throw new Error('STAGE_DRAFT_STALE');
 return draftScratchTarget(buildId,builtModelUrl(job,buildId,hash),hash);
}
function readDraft(buildId:string){
 return api<unknown>('/api/stage-parts',{headers:{'X-Review-Stage-Build':buildId}});
}
async function prepareStageDraftBuild(
 buildId:string,
 nextModelHash:string|null,
 options?:{target?:StageDraftModelTarget;transition?:StageDraftTransition;world?:StageWorld|null},
):Promise<{status:RebuildStatusView|null;mapping:DraftMapping}>{
 const transition=options?.transition;
 // Check both before loading and after the final mapping read. Either wait can outlive the selection.
 function assertCurrentTransition():void {
  if(live.readOnly)throw new Error(live.readOnly);
  if(!transition)return;
  if(transition.token!==live.stageDraftRequestToken)throw new Error('STAGE_DRAFT_STALE');
  const current=live.appliedOnStage?.buildId??'inspected';
  if(transition.kind==='open'){
   if(live.rebuildBusy||current!==buildId)throw new Error('STAGE_DRAFT_STALE');
  }else if(!live.rebuildBusy||current!==transition.priorBuildId||
    (live.stageCorrectionPart??live.stageDraftSelection?.part??null)!==transition.priorPart){
   throw new Error('STAGE_DRAFT_STALE');
  }
 }
 assertCurrentTransition();

 let nextAssets:ModelAssets|null=null;
 let target:StageDraftModelTarget;
 let verifiedDoc:unknown=null;
 let verifiedEntries:PartEntry[]=[];
 let verifiedBones:string[]=[];
 let verifiedRegions:ReturnType<typeof pageRegionTable>|null=null;
 let sourceHash:string,mapping:DraftMapping;
 let status:RebuildStatusView|null=live.rebuildStatus;
 try{
  const stageData=await readDraft(buildId);
  assertCurrentTransition();
  const targetPart=transition?.expectedPart??live.stageCorrectionPart??live.stageDraftSelection?.part??null;
  ({sourceHash,mapping}=stageDraftBinding(stageData,buildId,targetPart,transition?.expectedSourceHash));
  if(transition?.kind==='open'){
   status=live.rebuildStatus??await live.loadRebuildStatus();
   if(!status)throw new Error('REBUILD_STATUS_UNAVAILABLE');
   if(transition.instrument==='chest'&&!status.parts.some(part=>part.name===mapping.part))throw new Error(`REBUILD_PART_NOT_CONTOUR: ${mapping.part}`);
  }
  if(!nextModelHash)throw new Error(buildId==='inspected'?'STAGE_DRAFT_MISMATCH':'STAGE_DRAFT_STALE');
  target=options?.target??await resolveStageDraftTarget(buildId);
  if(target.buildId!==buildId||target.sha256!==nextModelHash||!target.url||!target.prefix)throw new Error('STAGE_DRAFT_MISMATCH');
  const inputs=stageLoadInputs(target.url,target.sha256);
  nextAssets=await loadModel({modelUrl:target.url,...inputs,resolvePage:(name,url)=>{const pageUrl=new URL(name,url);if(pageUrl.origin!==screenUrl.origin||!pageUrl.pathname.startsWith(target.prefix))throw new Error(`Model page escapes its build: ${name}`);return pageUrl.href;}});
  const loadedDoc=await loadModelDocument(target.url,target.sha256,inputs.fetch);
  if(!loadedDoc.ok)throw new Error('PART_SOURCE_CHANGED: model bytes differ from reviewed SHA-256');
  verifiedDoc=loadedDoc.document;
  const rawSlots=verifiedDoc&&typeof verifiedDoc==='object'&&!Array.isArray(verifiedDoc)?(verifiedDoc as {slots?:unknown}).slots:null;
  if(!Array.isArray(rawSlots))throw new Error('Part catalog requires bounded model slots and skins');
  const slotNames=rawSlots.map(s=>s&&typeof s==='object'&&typeof (s as {name?:unknown}).name==='string'?(s as {name:string}).name:'');
  verifiedEntries=partCatalog(verifiedDoc,slotNames);
  verifiedBones=modelBoneNames(verifiedDoc);
  verifiedRegions=pageRegionTable(verifiedDoc);
  const slotEntry=verifiedEntries.find(e=>e.slot===mapping.slot);
  if(!slotEntry||!slotEntry.declarations.some(d=>d.skin===mapping.skin&&d.attachment===mapping.attachment&&d.kind==='mesh'))throw new Error('STAGE_DRAFT_MISMATCH');
  const setupPose=readSetupPose(nextAssets,mapping.slot,document.createElement('div'));
  if(!setupPose.identity||setupPose.identity.skin!==mapping.skin||setupPose.identity.attachment!==mapping.attachment||!setupPose.readMesh())throw new Error('STAGE_DRAFT_MISMATCH');
  if(!verifiedBones.length)throw new Error('CHEST_REGION_MAPPING_UNAVAILABLE: no compiled model drawn');

  stageDraftBinding(await readDraft(buildId),buildId,mapping.part,sourceHash,mapping);
  assertCurrentTransition();
 }catch(error){
  try{nextAssets?.dispose();}catch{/* ignore */}
  throw error;
 }

 const rigRoot=el('rig-root');
 const prevNodes=[...rigRoot.childNodes];
 const prevRootStyle={left:rigRoot.style.left,top:rigRoot.style.top,transform:rigRoot.style.transform,transformOrigin:rigRoot.style.transformOrigin,clipPath:rigRoot.style.clipPath};
 const prevPlayer=live.player,prevAssets=live.assets,prevPartModel=live.partModel,prevStageModelBones=live.stageModelBones,prevCommittedEntries=stageCommittedEntries;
 const prevInspectionSourceState=live.inspectionSourceState,prevStageModelHash=live.stageModelHash,prevStageSource=live.stageSource,prevSetupChestWorld=live.setupChestWorld,prevChestMapping=live.chestMapping,prevRigInput=live.rigInput,prevSelection=live.stageDraftSelection,prevStageDraftTarget=stageDraftTarget;
 const prevPartValue=live.parts?.value()??null,prevPartRefusal=live.parts?.refusal('single')??null;
 const prevView=live.view,prevEffectiveView=live.effectiveView,prevViewportState=structuredClone(viewport.state),prevInspector=selectedInspector(screenDom);
 const prevAnimation=live.animation,prevTime=live.time,prevDuration=live.duration,prevWasPlaying=live.playing;
 const {animSelect,partSetNode,keepSet,updateAnimations,restoreInspectors,restore}=captureDraftControls(screenDom);
 let nextPlayer:RigPlayer|null=null;
 live.stageCorrectionRebinding++;
 try{
  pause();
  // Release the previous renderer's root clip while retaining its pose and views for rollback.
  prevPlayer?.renderer.render({order:[]});
  rigRoot.replaceChildren();
  nextPlayer=createInspectionPlayer(rigRoot,nextAssets,undefined,target);
  // A fresh player's draw has no held pose. Clearing track 0 publicly poses Setup.
  nextPlayer.clear();
  const nextSetupChest=readSetupChest(nextPlayer);
  let rootAt:{x:number;y:number}|null=null;
  try{const b=nextPlayer.bone(verifiedBones[0]!);rootAt={x:b.x,y:b.y};}catch{rootAt=null;}
  const nextMapping=cropWorldMapping(nextAssets.stage,rootAt);
  if(!nextMapping.available)throw new Error(nextMapping.reason);

  live.assets=nextAssets;
  live.player=nextPlayer;
  live.partModel=verifiedDoc;
  live.stageModelBones=verifiedBones;
  stageCommittedEntries=verifiedEntries;
  live.inspectionSourceState='ready';
  live.stageModelHash=target.sha256;
  live.stageSource={url:target.url,prefix:target.prefix,hash:target.sha256};
  live.setupChestWorld=nextSetupChest;
  live.chestMapping=nextMapping;
  live.rigInput={state:'loaded'};

  if(live.parts)live.parts.register(toolSide(),verifiedEntries,nextPlayer,new PartThumbnails(verifiedRegions!,nextAssets.pageImages));
  drawRig(()=>nextPlayer!.draw());
  live.parts?.select({side:'single',slot:mapping.slot,mode:prevPartValue?.slot===mapping.slot?prevPartValue.mode:'context'});
  if(live.parts){
   const liveIdentity=live.parts.value()?.identity;
   if(!liveIdentity||liveIdentity.skin!==mapping.skin||liveIdentity.attachment!==mapping.attachment)throw new Error('STAGE_DRAFT_MISMATCH');
  }
  renderLayout();
  live.updateChestMapping();
  fitCamera();

  if(animSelect)updateAnimations(nextAssets.animations.map(item=>option(item.name,live.data.manifest?.animations?.find(a=>a.id===item.name)?.label??item.name)));
  if(partSetNode)configurePartSets(keepSet);
  if(options?.world){
   wind.resume(options.world.wind);
   live.joltQueue=options.world.jolts.map(step=>({...step}));
   const envApplied=screenDom.getElementById('environment-applied') as HTMLInputElement|null;if(envApplied)envApplied.checked=options.world.applied;
   const grav=screenDom.getElementById('gravity') as HTMLInputElement|null;if(grav)grav.value=String(options.world.gravity);
   syncEnvironmentInputs();
  }
  if(screenDom.getElementById('environment-applied')&&environmentApplied()){
   nextPlayer.environment(environmentFor(wind.read(),gravityValue()));
   live.applyEnvironment();
  }
  live.animation='';live.duration=0;live.time=0;
  renderTransport();renderCues();renderIdle();
  live.stageDraftSelection={part:mapping.part,slot:mapping.slot,skin:mapping.skin,attachment:mapping.attachment,sourceHash,buildId};
  stageDraftTarget=target;
  const rigEmpty=screenDom.getElementById('rig-empty');if(rigEmpty)rigEmpty.hidden=true;
  if(screenDom.getElementById('player-state'))text('player-state','Draft rig · structure evidence only');
  for(const id of ['layer-images','layer-mesh','layer-bones']){const node=screenDom.getElementById(id) as HTMLInputElement|null;if(node)node.disabled=false;}
  live.populateChestBones();
  configureTurnPad(verifiedDoc);
  refreshAnimationInspection();
  live.weightsView?.refresh();
  live.meshEditor?.selectionChanged();
  live.renderChest();
  live.idlePanel?.model(live.boneSetup(verifiedDoc));
  live.physicsPanel?.clearPreview();
  live.stageDocumentSet=true;
  if(prevWasPlaying)void playPreview();
 }catch(commitError){
  try{nextPlayer?.dispose();}catch{/* ignore */}
  try{nextAssets.dispose();}catch{/* ignore */}
  rigRoot.replaceChildren(...prevNodes);
  live.assets=prevAssets;live.player=prevPlayer;live.partModel=prevPartModel;live.stageModelBones=prevStageModelBones;stageCommittedEntries=prevCommittedEntries;
  live.inspectionSourceState=prevInspectionSourceState;live.stageModelHash=prevStageModelHash;live.stageSource=prevStageSource;live.setupChestWorld=prevSetupChestWorld;live.chestMapping=prevChestMapping;live.rigInput=prevRigInput;live.stageDraftSelection=prevSelection;stageDraftTarget=prevStageDraftTarget;
  live.animation=prevAnimation;live.time=prevTime;live.duration=prevDuration;
  // nextPlayer.dispose() has returned the caller's clip. Redraw before restoring
  // the saved styles so the previous renderer borrows that baseline again.
  if(prevPlayer&&prevAssets&&prevPartModel&&prevCommittedEntries){
   if(live.parts)live.parts.register(toolSide(),prevCommittedEntries,prevPlayer,new PartThumbnails(pageRegionTable(prevPartModel),prevAssets.pageImages));
   try{drawRig(()=>drawPlayer(prevPlayer));}catch{/* ignore */}
   try{live.parts?.select(prevPartValue?{side:prevPartValue.side,slot:prevPartValue.slot,mode:prevPartValue.mode}:null);}catch{/* ignore */}
  }else{
   if(prevPartRefusal)live.parts?.refuseCatalog(toolSide(),prevPartRefusal.message);
   else live.parts?.clear('single');
  }
  live.view=prevView;live.effectiveView=prevEffectiveView;
  if(prevInspector)showInspector(prevInspector,false);
  restoreInspectors();
  try{renderLayout();}catch{/* ignore */}
  Object.assign(viewport.state,structuredClone(prevViewportState));
  renderCameraControls();
  Object.assign(rigRoot.style,{left:prevRootStyle.left,top:prevRootStyle.top,transform:prevRootStyle.transform,transformOrigin:prevRootStyle.transformOrigin,clipPath:prevRootStyle.clipPath});
  restore();
  live.populateChestBones();
  live.renderChest();
  if(prevWasPlaying)void playPreview();
  throw commitError;
 }finally{
  live.stageCorrectionRebinding--;
  live.directionPanel?.refresh();
 }
 try{prevPlayer?.dispose();}catch{/* ignore */}
 try{prevAssets?.dispose();}catch{/* ignore */}
 return {status,mapping};
}
async function openStageCorrection(request:{part:string;sourceHash:string;buildId:string;instrument:string}|{part:string;instrument:'selection'}):Promise<void>{
 if(!('sourceHash' in request)){
  if(!live.rebuildStatus||live.rebuildBusy)return;
  const seed=chestSeed(chestStatusForPart(live.rebuildStatus,request.part));
  const unavailable='The selected part has no chest regions. The chest editor keeps its current part.';
  if(!seed.part){live.chestEditor?.notify(unavailable);return;}
  if(live.chestFormPart===request.part){if(live.chestEditor?.noticeText?.()===unavailable)live.chestEditor.notify(null);return;}
  live.rebindChestPart(live.rebuildStatus,request.part);redrawOverlay(true);return;
 }
 if(live.readOnly)throw new Error(live.readOnly);
 if(live.rebuildBusy)throw new Error('STAGE_DRAFT_STALE');
 const buildId=live.appliedOnStage?.buildId??'inspected';
 if(request.buildId!==buildId)throw new Error('STAGE_DRAFT_STALE');
 const priorPart=live.stageCorrectionPart??live.stageDraftSelection?.part??null,token=++live.stageDraftRequestToken;
 let status:RebuildStatusView|null=null;
 let mapping:DraftMapping;
 if(live.inspectedModel){
  const binding=stageDraftBinding(await readDraft(buildId),buildId,request.part,request.sourceHash);
  mapping=binding.mapping;
  status=live.rebuildStatus??await live.loadRebuildStatus();
  if(!status)throw new Error('REBUILD_STATUS_UNAVAILABLE');
  if(request.instrument==='chest'&&!status.parts.some(part=>part.name===mapping.part))throw new Error(`REBUILD_PART_NOT_CONTOUR: ${mapping.part}`);
  if(live.readOnly)throw new Error(live.readOnly);
  if(token!==live.stageDraftRequestToken||live.rebuildBusy||(live.appliedOnStage?.buildId??'inspected')!==buildId)throw new Error('STAGE_DRAFT_STALE');
  pause();seek(0);showInspector('rig');
  live.parts?.select({side:'single',slot:mapping.slot,mode:'context'});
  const identity=live.parts?.value()?.identity;if(!identity||identity.skin!==mapping.skin||identity.attachment!==mapping.attachment)throw new Error('STAGE_DRAFT_MISMATCH');
  live.stageDraftSelection={part:mapping.part,slot:mapping.slot,skin:mapping.skin,attachment:mapping.attachment,sourceHash:binding.sourceHash,buildId};
 }else{
  const expectedHash=buildId==='inspected'?live.data?.reviewedSource?.rig?.sha256??null:live.appliedOnStage?.buildId===buildId&&typeof live.appliedOnStage.modelHash==='string'?live.appliedOnStage.modelHash:null;
  const prepared=await prepareStageDraftBuild(buildId,expectedHash,{
   transition:{kind:'open',token,priorBuildId:buildId,priorPart,expectedPart:request.part,expectedSourceHash:request.sourceHash,instrument:request.instrument},
  });
  status=prepared.status;
  mapping=prepared.mapping;
  showInspector('rig');
 }
 if(request.instrument==='mesh'&&!layers.mesh){
  layers.mesh=true;
  const layerMesh=screenDom.getElementById('layer-mesh') as HTMLInputElement|null;if(layerMesh)layerMesh.checked=true;
 }
 live.meshPanel?.select(mapping.part);
 live.rebindChestPart(status!,mapping.part);
 live.stageCorrectionPart=mapping.part;
 showDraftLabel(screenDom,tr('Draft rig · structure evidence only'));
 live.inspectorBlocks?.select('rig',request.instrument==='chest'?'chest-regions':request.instrument==='mesh'?'mesh-panel':'modeling-tools');
 if(request.instrument==='chest'&&button('chest-edit').getAttribute('aria-pressed')!=='true')button('chest-edit').click();
 if(request.instrument==='delta'&&button('mesh-edit').getAttribute('aria-pressed')!=='true')button('mesh-edit').click();
 redrawOverlay(true);
 message(tr('Draft rig · structure evidence only')+tr(` · ${mapping.part} · rig-parts remesh ${request.instrument==='delta'?'--delta':'--mesh'}`));
}

 return {
 canManageApplied,draftInspectedTarget,draftScratchTarget,prepareStageDraftBuild,openStageCorrection
 };
}
