import {bindScenePlates,loadScenePlates,paintAuthoredRig,drawPlayer as presentDrawPlayer} from './scene-plates.ts';
import {compareSeekStep} from '../src/compare-playhead.ts';
import {discoverTurnDials} from '../src/turn-pad.ts';
import {bindTurnPad} from './turn-pad.ts';
import {loadPartModel,partCatalog} from './part-selection.ts';
import {PartThumbnails,pageRegionTable} from './part-thumbnails.ts';
import {CanvasRenderer,loadModel,RigPlayer,type ModelAssets} from '@rig-c/play';
import {bindSceneCamera,sceneCameraProjection,ComposedTakeError,SCENE_CAMERA_REPORT_MAX_BYTES} from '@rig-c/play/composed-take';
import {rendererStatus} from './renderer-status.ts';
import {initialIdleAnimation,describeLayerToggles} from './view-controls.ts';
import {t} from './i18n.ts';
import {initialPlayerAnimation} from '../src/animation-selection.ts';
import type {Checkpoint} from '../src/manifest.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'managed'|'mayRender'|'leaveRigDifference'|'renderLayout'|'heldSceneCamera'|'sceneBox'|
 'selectedSceneCamera'|'boundSceneCamera'|'toolSide'|'leavePreviousBuild'|'message'|'errorText'|
 'viewport'|'text'|'redrawOverlay'|'stage'|'screenDom'|'setAdjust'|'el'|'isActive'|'assetUrl'|
 'screenUrl'|'lifecycle'|'select'|'option'|'paired'|'readSetupChest'|'waitForActive'|'input'|
 'refreshAnimationInspection'|'fitCamera'|'previousBuildView'|'rigDifference'|'assets'|'inDrawRig'|
 'player'|'drawnSceneCamera'|'sceneCameraRefusal'|'sceneComposite'|'parts'|'chestEditor'|
 'inspectionSourceState'|'animationPanel'|'overlays'|'turnPad'|'turnAdjust'|'workspace'|'persistence'|
 'rebuildBusy'|'playing'|'inspectedModel'|'data'|'sceneCameraBinding'|'partModel'|'stageSource'|
 'setupChestWorld'|'access'|'stageModelHash'|'weightsView'|'host'|'updateChestMapping'|
 'chooseAnimation'|'enableEnvironment'|'disposed'|'directionPanel'>;

/** Load verified assets and draw the inspected player, including its authored camera and previous build. */
export function bindPlayerScreen(live:Ports){
 const {
 managed,mayRender,leaveRigDifference,renderLayout,heldSceneCamera,sceneBox,selectedSceneCamera,
 boundSceneCamera,toolSide,leavePreviousBuild,message,errorText,viewport,text,redrawOverlay,stage,
 screenDom,setAdjust,el,isActive,assetUrl,screenUrl,lifecycle,select,option,paired,readSetupChest,
 waitForActive,input,refreshAnimationInspection,fitCamera
 }=live;

function drawRig(action:()=>void,previousFrame?:'seek'|((view:NonNullable<Ports['previousBuildView']>)=>void)):void {
 if(managed&&!mayRender())return;
 if(live.rigDifference&&live.rigDifference.assets!==live.assets){leaveRigDifference();renderLayout();}
 live.inDrawRig=true;
 try{
  const previousCamera=heldSceneCamera();
  const box=sceneBox();if(box&&live.player?.renderer instanceof CanvasRenderer)live.player.renderer.viewport=box;
  action();
  const track=selectedSceneCamera();
  const entry=track&&live.player?.entry(0);
  if(track&&entry?.animation===track.animation&&live.player){
   const frame=boundSceneCamera()!.sample(track.animation,!entry.loop&&entry.animationTime===track.compiledSeconds
    ?{endpoint:'terminal'}:{basis:'compiled',seconds:entry.animationTime})!;
   const renderer=live.player.renderer;
   if(!(renderer instanceof CanvasRenderer))throw new ComposedTakeError('SCENE_CAMERA_VIEW_INVALID',
    t('camera.rendererRequired',[t('DOM renderer')]));
   const drawn={player:live.player,frame,projection:sceneCameraProjection(frame),canvas:renderer.canvas,pose:live.player.posedFrame()};
   paintAuthoredRig(drawn,drawn.pose);
   live.drawnSceneCamera=drawn;
  }else live.drawnSceneCamera=null;
  live.sceneCameraRefusal=null;
  if(box&&live.player)live.sceneComposite?.draw(live.player,box);
  live.parts?.present(toolSide());live.chestEditor?.syncJobTarget();
  if(live.player&&live.previousBuildView?.active()){
   try{
    if(typeof previousFrame==='function')previousFrame(live.previousBuildView);
    else live.previousBuildView.present(live.player,previousFrame==='seek');
   }catch(error){leavePreviousBuild();renderLayout();message(errorText(error),true);}
  }
  if(box||!!previousCamera!==!!heldSceneCamera()||previousCamera&&track&&previousCamera.frame.output!==track.output)viewport.fitCamera();
  if(live.player&&live.inspectionSourceState==='ready')live.animationPanel?.capture(live.player,live.parts?.frame(toolSide()));else live.animationPanel?.capture(null,undefined);
  text('renderer-state',rendererStatus(live.player?.renderer??null,'succeeded').label);redrawOverlay(true);
 }
 catch(error){
  live.animationPanel?.capture(null,undefined);live.overlays?.clear();text('renderer-state',rendererStatus(null,'failed').label);
  if(selectedSceneCamera()){
   live.drawnSceneCamera=null;live.sceneCameraRefusal=sceneCameraError(error);
   if(live.player?.renderer instanceof CanvasRenderer)live.player.renderer.canvas.style.visibility='hidden';
   throw new Error(live.sceneCameraRefusal,{cause:error});
  }
  throw error;
 }
 finally{live.inDrawRig=false;}
}


function drawPlayer(current:RigPlayer):void {return presentDrawPlayer(stage, current);}

function configureTurnPad(model:unknown):void {
 const previous=live.turnPad?.snapshot();live.turnPad?.dispose();live.turnPad=null;live.turnAdjust=null;screenDom.getElementById('turn-pad-host')?.remove();
 const dials=discoverTurnDials(model,live.assets?.animations);if(!dials.length){setAdjust();live.workspace?.refresh();return;}
 const host=document.createElement('div');host.id='turn-pad-host';el('stage-layout').before(host);
 live.turnPad=bindTurnPad({active:isActive,host,stages:[el('rig-viewport')],dials,blocked:()=>!!live.persistence?.restoring()||!!screenDom.querySelector('dialog[open]')||!!live.rebuildBusy,
  draw:state=>{if(!live.player)return;live.turnAdjust=state.adjust();setAdjust();if(live.playing)drawRig(()=>drawPlayer(live.player!));},save:()=>live.persistence?.save(),error:value=>message(value,true)});
 if(previous&&live.turnPad){try{live.turnPad.restore(previous);}catch{message('TURN_STATE_MODEL_MISMATCH: turn values reset for this build.',true);}}
 live.workspace?.refresh();
}
/** Verify the same response consumed by Play, rather than a second read of its source. One request per input per
 * load (#1050): the verified response is kept for this load, and the part catalog and model document read it again
 * through the same fetch. A new load (a rebuild, another build) calls this again and gets a fresh request. */
function stageLoadInputs(modelUrl:string, modelHash:string, previousSignal?:AbortSignal) {
 const setsUrl=!previousSignal&&modelUrl===live.inspectedModel?.url&&live.data.manifest.sets&&live.data.setsHash
  ?new URL(assetUrl(live.data.manifest.sets),screenUrl.href).href:null;
 const verified=new Map<string,Promise<{response:Response;sha256?:string}>>();
 const checkedFetch=new Proxy(fetch,{apply:async(_target,_this,args:Parameters<typeof fetch>)=>{
  const url=String(args[0]),expected=url===modelUrl?modelHash:url===setsUrl?live.data.setsHash:null;
  if(!expected)throw new Error('DIRECTION_SOURCE_CHANGED: undeclared playback input');
  let pending=verified.get(url);
  if(!pending){pending=(async()=>{
   const signal=previousSignal??(managed?lifecycle.signal:undefined);
   const response=signal?await fetch(args[0],{...args[1],signal}):await fetch(...args);
   if(!response.ok)return {response};
   const bytes=await response.arrayBuffer();
   const sha256=await playbackDigest(bytes);
   if(sha256!==expected)throw new Error('DIRECTION_SOURCE_CHANGED: playback bytes differ from the bound SHA-256');
   return {response:new Response(bytes,{status:response.status,statusText:response.statusText,headers:response.headers}),sha256};
  })();verified.set(url,pending);}
  return (await pending).response.clone();
 }});
 return {setsUrl,fetch:checkedFetch,modelDigest:async()=>(await verified.get(modelUrl))?.sha256};
}

async function playbackDigest(bytes:ArrayBuffer):Promise<string> {
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
}

function sceneCameraError(error:unknown):string {
 const value=errorText(error);
 return error instanceof ComposedTakeError&&live.data.manifest.sceneReport
  ?`${error.code}: ${live.data.manifest.sceneReport.path} · ${t(value.slice(error.code.length+2))}`:value;
}

async function loadSceneCamera(loaded:ModelAssets,modelDigest:string|undefined):Promise<Ports['sceneCameraBinding']> {
 const report=live.data.manifest.sceneReport;
 if(!report)return null;
 const required=()=>new Error(t('scene.required',[report.path]));
 const mismatch=()=>new Error(t('SCENE_SOURCE_MISMATCH: {0}',[report.path]));
 let url:string;
 try{url=assetUrl(report.path);}catch{throw mismatch();}
 if(!/^[a-f0-9]{64}$/.test(report.sha256))throw mismatch();
 const response=await fetch(url,{signal:lifecycle.signal,redirect:'error'}).catch(()=>{throw required();});
 if(!response.ok)throw required();
 let size=0;
 const body=response.body?.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
  transform(chunk,controller){
   size+=chunk.byteLength;
   if(size>SCENE_CAMERA_REPORT_MAX_BYTES)throw new ComposedTakeError('SCENE_CAMERA_REPORT_TOO_LARGE',
    t('camera.reportSize',[size,SCENE_CAMERA_REPORT_MAX_BYTES]));
   controller.enqueue(chunk);
  },
 }));
 const bytes=await new Response(body).arrayBuffer().catch(error=>{
  if(error instanceof ComposedTakeError)throw error;
  throw required();
 });
 const observed=await playbackDigest(bytes);
 if(observed!==report.sha256)throw mismatch();
 const bound=bindSceneCamera(new Uint8Array(bytes),{sha256:modelDigest??'',stage:loaded.stage,animations:loaded.animations});
 return bound?{bound,assets:loaded}:null;
}

function configurePartSets(keep=''):void {
 const picker=select('part-set'),presets=live.player?.sets()??[];
 picker.replaceChildren(option('', 'Original set'),...presets.map(set=>option(set.name,set.name)));
 picker.disabled=!presets.length;
 if(keep&&presets.some(set=>set.name===keep)){live.player!.setSet(keep);picker.value=keep;}
}

/** One creation path for initial load, rebuilds and a post-Setup single-track restart. */
function createInspectionPlayer(root:HTMLElement,loaded:ModelAssets,mode?:RigPlayer['mode'],source?:{url:string;sha256:string},authored=false):RigPlayer {
 const direction=source&&live.data.direction;
 const declared=source&&direction?.composed&&source.url===live.inspectedModel?.url&&source.sha256===direction.model.sha256?loaded.stage:null;
 const stage=declared&&declared.width>0&&declared.height>0?declared:null;
 const next=new RigPlayer(root,loaded,{mode:authored||stage?'canvas':mode,...paired?{seekStep:compareSeekStep}:{}});
 if(!authored&&stage&&next.renderer instanceof CanvasRenderer){
  next.renderer.viewport=stage;
  // Play rounds its canvas origin outward in Y-down space. Clip the rounded raster in canvas-local CSS units.
  const top=-(stage.y+stage.height);
  const x=stage.x-Math.floor(stage.x),y=top-Math.floor(top);
  const right=x+stage.width,bottom=y+stage.height;
  const corners=[[x,y],[right,y],[right,bottom],[x,bottom]].map(point=>point.map(value=>`${value}px`).join(' '));
  next.renderer.canvas.style.clipPath='polygon('+corners.join(', ')+')';
 }
 next.on('event',event=>{text('event-log',`Runtime event: ${event.name} · ${event.time.toFixed(2)} s`);});
 return next;
}
/** Public clear composes tracks permanently; restart single-track seeking over the same immutable assets. */
function restartSetupPlayer(force=false):void {
 const previous=live.player,loaded=live.assets;if(!previous||!loaded||!force&&(previous.current!==null||!previous.composed))return;
 const skin=previous.skin,sets=[...previous.activeSets],slots=previous.slots,adjust=previous.adjust,world=previous.environment(),mode=previous.mode;
 const entries=live.partModel&&live.inspectionSourceState==='ready'?partCatalog(live.partModel,live.data.feedbackCatalog.slots??[]):null;
 const source=live.data.direction?.composed?(live.stageSource?{url:live.stageSource.url,sha256:live.stageSource.hash}:live.inspectedModel??undefined):undefined;
 const track=selectedSceneCamera(),legacyMode=force&&boundSceneCamera()?(live.sceneComposite?'canvas':undefined):mode;
 previous.dispose();live.player=createInspectionPlayer(el('rig-root'),loaded,legacyMode,source,!!track);
 live.player.skin=skin;if(sets.length)live.player.setSets(sets);live.player.slots=slots;live.player.adjust=adjust;live.player.environment(world);
 live.setupChestWorld=readSetupChest(live.player);
 if(entries&&live.parts)live.parts.register(toolSide(),entries,track?authoredPartPlayer(live.player):live.player,new PartThumbnails(pageRegionTable(live.partModel),loaded.pageImages));
}

/** PartExplorer's Solo draw uses the same committed projection as the whole pose. */
function authoredPartPlayer(current:RigPlayer):import('./part-selection.ts').PartPlayer {
 return {
  get generation(){return current.generation;},get skin(){return current.skin;},get set(){return current.set;},
  posedFrame:current.posedFrame.bind(current),slotIdentity:current.slotIdentity.bind(current),
  renderer:{render:pose=>{if('order' in pose&&live.drawnSceneCamera?.player===current)paintAuthoredRig(live.drawnSceneCamera,pose);}},
 };
}
async function initPlayer(initialCheckpoint?:Checkpoint): Promise<void> {
  text('renderer-state',rendererStatus(null,'pending').label);
  if (!live.data.manifest.model) { text('player-state', 'No rig supplied · reference review is available'); return; }
  text('player-state', 'Loading compiled rig…');
  try {
    const modelUrl = new URL(assetUrl(live.data.manifest.model), screenUrl.href).href;
    live.inspectedModel={url:modelUrl,prefix:live.access.route('/assets/'),sha256:live.data.reviewedSource.rig?.sha256??''};live.stageModelHash=live.inspectedModel.sha256||null;
    const inputs=stageLoadInputs(modelUrl,live.inspectedModel.sha256);
    const loaded = await loadModel({ modelUrl, ...inputs, resolvePage: (name, url) => {
      const target = new URL(name, url); if (target.origin !== screenUrl.origin || !target.pathname.startsWith(live.access.route('/assets/'))) throw new Error(`Model page escapes local package: ${name}`); return target.href;
    } });
    try{await waitForActive();}catch(error){loaded.dispose();throw error;}
    live.assets=loaded;
    if(live.data.manifest.sceneReport)live.sceneCameraBinding=await loadSceneCamera(live.assets,await inputs.modelDigest());
    const candidateClip=live.data.direction?.candidateClip;
    if(candidateClip&&!live.assets.animations.some(clip=>clip.name===candidateClip&&clip.duration>0))throw new Error('DIRECTION_TAKE_MISMATCH');
    if(live.data.scene)live.sceneComposite=bindScenePlates(live.data.scene,await loadScenePlates(live.data.scene,assetUrl));
    if(live.data.scene||candidateClip){input('idle-repeat').checked=live.data.direction!.take.loop;input('idle-repeat').disabled=true;}
    live.player = createInspectionPlayer(el('rig-root'), live.assets,live.sceneComposite?'canvas':undefined,live.inspectedModel);
    live.setupChestWorld = readSetupChest(live.player);
    // Parts inspection is an add-on: a catalog refusal is shown in the explorer and never aborts the rig.
    try{const catalog=await loadPartModel(modelUrl,live.data.reviewedSource.rig!.sha256,live.data.feedbackCatalog.slots??[],inputs.fetch);live.inspectionSourceState='ready';live.partModel=catalog.model;configureTurnPad(catalog.model);refreshAnimationInspection();live.weightsView?.refresh();if(live.parts)live.parts.register(toolSide(),catalog.entries,live.player,new PartThumbnails(pageRegionTable(catalog.model),live.assets.pageImages));}catch(error){live.inspectionSourceState='failed';live.partModel=null;refreshAnimationInspection();live.parts?.refuseCatalog(toolSide(),error);}
    const animations = select('animation-select'); animations.replaceChildren();
    for (const item of live.assets.animations) animations.append(option(item.name, live.data.manifest.animations.find(a => a.id === item.name)?.label ?? item.name));
    animations.disabled = live.assets.animations.length === 0 || !!live.data.scene || !!candidateClip;
    if(live.host?.chestLandmarks?.length)live.updateChestMapping();
    const names=live.assets.animations.map(clip=>clip.name),initial=candidateClip??live.data.scene?.animation??initialIdleAnimation(names,initialPlayerAnimation(names,live.data.initialAnimation??undefined,initialCheckpoint),!!live.data.initialAnimation||!!initialCheckpoint?.animation||!!initialCheckpoint?.axis);
    if(initial)live.chooseAnimation(initial);else drawRig(()=>drawPlayer(live.player!));
    el('rig-empty').hidden = true; text('player-state', '@rig-c/play · Actual rig');
    configurePartSets();
    const validAxes = live.data.manifest.axes.filter(axis => (!candidateClip || axis.animation === candidateClip) &&
      live.assets?.animations.some(item => item.name === axis.animation));
    text('axis-state', validAxes.length ? `${validAxes.length} axes` : 'No inspection axes supplied');
    select('axis-select').replaceChildren(); for (const axis of validAxes) select('axis-select').append(option(axis.id, axis.label));
    input('axis-value').disabled = !validAxes.length;
    for(const id of ['layer-images','layer-mesh','layer-bones'])input(id).disabled=false;
    live.enableEnvironment(modelUrl,inputs.fetch);
    describeLayerToggles(screenDom,el('layer-state').textContent??'');
    fitCamera();
  } catch (error) { if(live.disposed)return;const refusal=sceneCameraError(error);live.turnPad?.dispose();live.turnPad=null;screenDom.getElementById('turn-pad-host')?.remove();text('renderer-state',rendererStatus(null,'failed').label);live.player?.dispose(); live.player = null; live.assets?.dispose(); live.assets = null; text('player-state', 'Rig load failed'); text('rig-empty', `Could not open rig: ${refusal}`); message(refusal, true); }
  live.directionPanel?.refresh();
}

 return {
 drawRig,drawPlayer,configureTurnPad,stageLoadInputs,sceneCameraError,loadSceneCamera,configurePartSets,
 createInspectionPlayer,restartSetupPlayer,initPlayer
 };
}
