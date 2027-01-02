import type {BoneAdjust,ModelAssets,RigPlayer} from '@rig-c/play';
import type {CompareResponse} from '../src/compare.ts';
import type {CompareSession} from '../src/compare-session.ts';
import type {ControlCommand,ControlInspection} from '../src/control.ts';
import {createWindModel,environmentFor} from '../src/environment.ts';
import type {StageWorld} from './environment-world.ts';
import {t} from './i18n.ts';
import {activeBlocksUI,restoreActiveBlocksUI} from './inspector-blocks.ts';
import {PartExplorer,loadPartModel} from './part-selection.ts';
import type {bindSideBuilds,PairContext} from './pair-side-builds.ts';
import type {PairSide} from './pair-transport.ts';
import {composeStageAdjust} from './preview.ts';
import {rendererStatus} from './renderer-status.ts';
import {selectedInspector} from './workspace-ui.ts';
import {isValidPairSide,type PairMode} from './pair-screen-state.ts';

const PAIR_IDENTITY_MISMATCH='Comparison and submission session refer to different source identities. Reopen the review.';

export function validatePairSession(source:CompareResponse,initial:CompareSession):void {
 if(!source||typeof source!=='object'||!initial||typeof initial!=='object')throw new Error(PAIR_IDENTITY_MISMATCH);
 if(!source.binding||typeof source.binding!=='object'||!initial.binding||typeof initial.binding!=='object')throw new Error(PAIR_IDENTITY_MISMATCH);
 if(
  source.id!==initial.id||
  source.revision!==initial.revision||
  source.sourceHash!==initial.sourceHash||
  JSON.stringify(source.binding)!==JSON.stringify(initial.binding)
 )throw new Error(PAIR_IDENTITY_MISMATCH);
}

export function attachPairReference(live:PairContext,reference:HTMLVideoElement):void {
 const {el,lifecycle,fitCamera}=live.stage;
 reference.tabIndex=0;
 el('reference-content').before(reference);
 reference.addEventListener('loadedmetadata',()=>{
  live.referenceSize={width:reference.videoWidth,height:reference.videoHeight};
  fitCamera();
 },{signal:lifecycle.signal});
}

export function bindPairPartExplorer(
 live:PairContext,
 setEditSide:(next:PairSide)=>void,
 presentOrderedPose:()=>void,
):PartExplorer {
 const {el,screenDom,redrawOverlay}=live.stage;
 return new PartExplorer(el('workspace-left'),el('selected-part'),previous=>{
  if(live.switchingSide)return;
  const part=live.parts?.value(),side=part?.side;
  if(!live.viewport.state.cameraRestoring&&isValidPairSide(side)){
   setEditSide(side);live.viewport.activateCamera(side);
   if(selectedInspector(screenDom)!=='playback')live.stage.showInspector('rig');
  }
  presentOrderedPose();live.animationPanel?.fromParts(part?.slot??null);live.meshPanel?.select(part?.slot??null);
  live.meshEditor?.selectionChanged();live.weightsView?.refresh();live.requirementsPanel?.selectionChanged();live.renderDropNotices();
  if(!live.viewport.state.cameraRestoring&&(previous?.side!==side||previous?.slot!==part?.slot))live.cameraAction(()=>live.fitActiveCamera());
  redrawOverlay(true);live.persistence?.save();
 });
}

export function renderPairUnavailable(
 live:PairContext,
 result:readonly PromiseSettledResult<unknown>[],
 initialSide:PairSide,
):void {
 const {errorText,message,text}=live.stage;
 const state=live.pairTransport!.eligibility;
 for(const [index,target] of ['reference','a','b'].entries()){
  const load=result[index];if(load?.status==='rejected')text(target+'-empty',errorText(load.reason));
 }
 if(live.player)text(initialSide+'-renderer',rendererStatus(live.player.renderer,'succeeded').label);
 const unavailable=t('Comparison unavailable · {0}{1}',[state.reasons.compare??'',''],'en');
 text('domain',unavailable);
 message(unavailable,true);
}

export function bindPairControlChannel(
 live:PairContext,
 source:CompareResponse,
 writes:{capabilityRequired:boolean;control?:boolean},
 observe:()=>ControlInspection,
 apply:(command:ControlCommand,signal:AbortSignal)=>Promise<void>,
):void {
 if(!live.readOnly&&writes.control!==false){
  live.bindScreenControl({
   sourceHash:source.sourceHash,mode:'compare',route:live.access.route,headers:()=>live.access.headers(),
   observe,apply,onStatus:value=>live.stage.text('control-state',value),
  });
 }
}

export function buildPairPersistenceUi(
 live:PairContext,
 setEditSide:(next:PairSide)=>void,
 pairMode:()=>PairMode,
){
 const {select,showInspector}=live.stage;
 return {
  ui:():Record<string,string|number|null>=>({
   inspectorScroll:live.workspace?.scroll()??'{}',frameBasis:select('frame-basis').value,
   pickedSide:live.editSide,workspaceMode:pairMode(),...activeBlocksUI(live.inspectorBlocks?.state()??{}),
  }),
  restoreUI:(ui:Record<string,string|number|null>)=>{
   if(isValidPairSide(ui.pickedSide))setEditSide(ui.pickedSide);
   if(ui.workspaceMode)showInspector(ui.workspaceMode==='setup'?'rig':ui.workspaceMode==='animate'?'playback':'compare',false);
   if(ui.frameBasis==='a'||ui.frameBasis==='b')select('frame-basis').value=ui.frameBasis;
   live.pairTransport!.frameControls();live.inspectorBlocks?.restore(restoreActiveBlocksUI(ui));live.workspace?.restoreScroll(ui.inspectorScroll);
  },
 };
}

type SideBuild=ReturnType<ReturnType<typeof bindSideBuilds>['captureSideBuild']>;
type PartCatalogResult=Awaited<ReturnType<typeof loadPartModel>>|{error:unknown};

export interface PreparedOrderedRig {
 rig:RigPlayer;
 loaded:ModelAssets;
 inputs:{fetch:typeof fetch;setsUrl:string|null};
 staging:HTMLElement;
 duration:number;
}

export interface OrderedRigSwapDeps {
 live:PairContext;
 sideBuilds:Partial<Record<PairSide,SideBuild>>;
 pairTurnAdjust:Partial<Record<PairSide,BoneAdjust|null>>;
 captureSideBuild:()=>SideBuild;
 restoreSideBuild:(state:SideBuild)=>void;
 prepare:(side:PairSide,url:string,prefix:string,hash:string,animation:string,at:number,scratch:boolean)=>Promise<PreparedOrderedRig>;
}

export function createOrderedRigSwapper(deps:OrderedRigSwapDeps){
 const {live,sideBuilds,pairTurnAdjust,captureSideBuild,restoreSideBuild,prepare}=deps;
 const revisions:Partial<Record<PairSide,number>>=Object.create(null);

 return async function swapOrderedRigImpl(
  side:PairSide,
  url:string,
  prefix:string,
  hash:string,
  world:StageWorld|null|undefined,
  clip:string|undefined,
  applyCatalog:(rig:RigPlayer,loaded:ModelAssets,catalog:PartCatalogResult)=>void,
 ):Promise<void> {
  if(!isValidPairSide(side))throw new Error(`Unexpected pair side: ${String(side)}`);
  const transport=live.pairTransport!,resume=transport.playing,at=transport.time??0,resumeGeneration=live.activation;
  const token=(revisions[side]??0)+1;revisions[side]=token;
  const assertCurrent=()=>{
   if(live.disposed)throw new DOMException('Reference seek aborted','AbortError');
   if(revisions[side]!==token)throw new DOMException('Ordered rig swap superseded','AbortError');
  };
  await transport.pause(true);
  assertCurrent();
  const prepared=await prepare(side,url,prefix,hash,clip??live.pairData!.animation,at,true);
  const {rig,loaded,inputs,staging}=prepared;
  const release=()=>{rig.dispose();loaded.dispose();};
  let catalog:PartCatalogResult;
  try{
   const slots=live.pairData![side].feedbackCatalog.slots??[];
   catalog=await loadPartModel(url,hash,slots,inputs.fetch).catch((error:unknown)=>({error}));
   await live.stage.waitForActive();
   assertCurrent();
   if(transport.playing)await transport.pause(true);
   assertCurrent();
  }catch(error){release();throw error;}

  const finalTime=transport.time??at;
  const selected=live.editSide===side;
  const state=selected?captureSideBuild():(Object.hasOwn(sideBuilds,side)?sideBuilds[side]:undefined);
  if(!state){release();throw new Error(`${side.toUpperCase()}: side build unavailable`);}
  try{
   if(selected){
    live.physicsPanel?.clearPreview();
    rig.adjust=composeStageAdjust(live.idleAdjust,live.dialAdjust,live.turnAdjust,live.animAdjust);
    if(world&&world.applied){
     const snapshot=createWindModel();snapshot.resume(world.wind);
     rig.environment(environmentFor(snapshot.read(),world.gravity));
    }
   }else rig.adjust=pairTurnAdjust[side]??null;
   if(rig.current)rig.seek(Math.min(finalTime,prepared.duration));
   rig.draw();
  }catch(error){release();throw error;}

  const {el,pairPlayers,pairAssets,fitCamera,redrawOverlay,isActive,message,errorText}=live.stage;
  const root=el(side+'-root');
  pairPlayers[side]?.dispose();pairAssets[side]?.dispose();root.replaceChildren(staging);
  pairPlayers[side]=rig;pairAssets[side]=loaded;
  state.stageSource={url,prefix,hash};state.stageModelHash=hash;
  state.setupChestWorld=live.readSetupChest(rig);state.partModel='error' in catalog?null:catalog.model;
  state.inspectionSourceState='error' in catalog?'failed':'ready';state.stageDocumentSet=!!state.partModel;
  if(selected){restoreSideBuild(state);live.player=rig;live.assets=loaded;}
  else sideBuilds[side]=state;
  applyCatalog(rig,loaded,catalog);
  live.parts?.present(side);
  if(selected){
   live.refreshAnimationInspection();live.weightsView?.refresh();live.meshEditor?.selectionChanged();live.updateChestMapping();
   if(state.partModel)live.idlePanel?.model(live.boneSetup(state.partModel));
  }
  fitCamera();redrawOverlay(true);
  if(resume&&isActive()&&resumeGeneration===live.activation)void transport.play().catch(error=>message(errorText(error),true));
 };
}
