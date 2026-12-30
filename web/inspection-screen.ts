import {takeSample} from './scene-plates.ts';
import {settleAnimationFrames} from './workspace-layout.ts';
import {parseStageComment,isTimeOnlyFeedback} from '../src/stage-comment.ts';
import {syncStageLayout,bookmarkCameraKept} from './view-controls.ts';
import {selectedInspector} from './workspace-ui.ts';
import {activeBlocksUI,restoreActiveBlocksUI} from './inspector-blocks.ts';
import {controlComparison,type ControlCommand,type ControlInspection,type ControlView} from '../src/control.ts';
import {connectInspectionPersistence,restoredZoom,restoreTransaction,captureInputs,restoreInputs,type InspectionBookmark,type InspectionBinding} from './inspection-persistence.ts';
import type {Feedback} from '../src/session.ts';
import {requestDecodedReferenceTime} from './playback-clock.ts';
import {readPose,readSequence} from './reference-pane.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type Ports=Pick<RigScreenPorts,
 'managed'|'inputRoot'|'suspended'|'frameHandle'|'isActive'|'persistenceOptions'|'workspace'|'screenDom'|
 'el'|'input'|'select'|'text'|'errorText'|'host'|'video'|'previousBuildView'|'rigDifference'|
 'checkpointPair'|'sceneCameraTrack'|'boundSceneCamera'|'heldSceneCamera'|'activeScene'|'viewport'|
 'fitCamera'|'paneFrame'|'renderCameraControls'|'updateCamera'|'fitActiveCamera'|'data'|'session'|
 'dirty'|'saving'|'stripBusy'|'persistence'|'submittedBaseline'|'draftConflict'|'draftStatus'|
 'checkpoint'|'assets'|'player'|'animation'|'playing'|'time'|'duration'|'comments'|'view'|
 'seekingControl'|'parts'|'chestEditor'|'rebuildStatus'|'appearance'|'inspectorBlocks'|
 'hiddenControlPlayback'|'layers'|'referenceSize'|'controlledVideoSample'|'axisInspection'|'sequence'|
 'selectedPerson'|'lastPoseFrame'|'reportView'|'turnPad'|'message'|'referenceUrl'|'updateSavedState'|
 'renderDraftState'|'renderProvenance'|'renderCheckpoints'|'renderCheckpoint'|'setView'|
 'layoutEligibility'|'renderSequenceFrame'|'showReference'|'renderTransport'|'drawRig'|'drawPlayer'|
 'authoredControlSeek'|'chooseAnimation'|'pause'|'tick'|'restartSetupPlayer'|'chooseAxis'|'applyAxis'|
 'renderProposals'|'activeInterviewImages'|'activeInterviewImage'|'validateSealedPictureMark'|
 'manifestReferenceMatches'|'recordPictures'|'checkpointPairTile'|'showCheckpointPair'|
 'mountCheckpointPair'|'syncQuestionImage'|'showInspector'|'redrawOverlay'|'canRepeatIdle'|'playPreview'|
 'clipMoved'|'chestFormPart'|'openStageCorrection'|'dispatchSharedControl'>;

/** Apply single-view controls and restore bookmarks against the mounted player and reference. */
export function bindInspectionScreen(live:Ports){
 const {
 managed,inputRoot,isActive,persistenceOptions,screenDom,el,input,select,text,errorText,boundSceneCamera,
 heldSceneCamera,activeScene,viewport,fitCamera,paneFrame,renderCameraControls,updateCamera,
 fitActiveCamera,layers,reportView,message,referenceUrl,updateSavedState,renderDraftState,
 renderProvenance,renderCheckpoints,renderCheckpoint,setView,layoutEligibility,renderSequenceFrame,
 showReference,renderTransport,drawRig,drawPlayer,authoredControlSeek,chooseAnimation,pause,tick,
 restartSetupPlayer,chooseAxis,applyAxis,renderProposals,showCheckpointPair,mountCheckpointPair,
 syncQuestionImage,showInspector,redrawOverlay,canRepeatIdle,playPreview,dispatchSharedControl
 }=live;

function localDraft():boolean{return !!live.comments?.draft()||live.dirty;}
function controlState():ControlInspection {
 const rigFrame=viewport.paneFrame('rig'),referenceFrame=viewport.paneFrame('reference');
 const rigScale=managed&&live.suspended&&rigFrame?rigFrame.baseScale*viewport.state.zoom:viewport.state.rigScale;
 const referenceScale=managed&&live.suspended&&referenceFrame?referenceFrame.baseScale*viewport.state.referenceZoom:viewport.state.referenceScale;
 const box=live.assets?.stage??live.player?.bounds(),center=rigFrame?.center??(box?{x:box.x+box.width/2,y:box.y+box.height/2}:null);
 return {part:live.parts?.value()??null,partGeneration:live.parts?.observation()?.generation??null,view:numericView(),theme:live.appearance?.get()??'system',layout:'auto',effectiveLayout:el('stage-layout').dataset.orientation==='vertical'?'column':'row',cameras:{rig:{zoom:live.player?viewport.state.zoom:1,pan:{x:center&&viewport.state.cameraCenter?(center.x-viewport.state.cameraCenter.x)*rigScale:0,y:center&&viewport.state.cameraCenter?(viewport.state.cameraCenter.y-center.y)*rigScale:0}},reference:{zoom:live.referenceSize?viewport.state.referenceZoom:1,pan:{x:live.referenceSize&&viewport.state.referenceCenter?(live.referenceSize.width/2-viewport.state.referenceCenter.x)*referenceScale:0,y:live.referenceSize&&viewport.state.referenceCenter?(live.referenceSize.height/2-viewport.state.referenceCenter.y)*referenceScale:0}}},animation:live.animation||null,time:live.time,playing:live.playing,loop:canRepeatIdle()?'idle':'off',layers:{images:!!live.player&&layers.images,meshes:!!live.player&&layers.mesh,bones:!!live.player&&layers.bones},ready:!!live.data,seeking:live.seekingControl||!!live.video?.seeking||!!live.persistence?.restoring(),dirty:localDraft(),busy:live.saving||live.stripBusy||!!live.persistence?.restoring(),feedbackEligible:!live.persistence?.restoring(),comparison:controlComparison(layoutEligibility()),capabilities:{camera:!!live.player,referenceCamera:!!live.referenceSize,animation:!!live.player,time:live.duration>0,playback:live.duration>0,layers:{images:!!live.player,meshes:!!live.player,bones:!!live.player}}};
}
async function applyControl(command:ControlCommand,signal:AbortSignal):Promise<void> {
 if(dispatchSharedControl(command,signal,()=>localDraft()||live.saving||live.stripBusy,!!live.player))return;
 if(command.type==='camera'||command.type==='fit'){
  const target=command.target;if(target!=='rig'&&target!=='reference')throw new Error('CONTROL_CAMERA_MODE: single review has no A/B panes');
  const frame=paneFrame(target);if(!frame)throw new Error('CONTROL_CAMERA_UNAVAILABLE');
  if(command.type==='fit')fitActiveCamera(target);else updateCamera(target,{zoom:command.zoom,pan:{x:command.pan.x/frame.width,y:command.pan.y/frame.height}});return;
 }
 if(command.type==='animation'){if(!live.assets?.animations.some(a=>a.name===command.name))throw new Error('CONTROL_ANIMATION_UNAVAILABLE');chooseAnimation(command.name);return;}
 if(command.type==='playback'){
  if(command.value==='pause'){live.hiddenControlPlayback=false;pause();}
  else{
   await playPreview();if(!live.playing)throw new Error('CONTROL_PLAYBACK_REFUSED');
   if(!isActive()&&managed){live.hiddenControlPlayback=true;cancelAnimationFrame(live.frameHandle);live.frameHandle=requestAnimationFrame(tick);}
  }
  return;
 }
 if(command.type==='time'){
  if(!Number.isFinite(command.seconds)||command.seconds<0||command.seconds>live.duration)throw new Error('CONTROL_TIME_OUTSIDE_DOMAIN');
  pause();live.seekingControl=true;try{await inspectControlTime(command.seconds,signal,false,!live.previousBuildView?.active(),authoredControlSeek());}finally{live.seekingControl=false;}
 }
}
async function inspectControlTime(target:number,signal:AbortSignal,preserveSeconds=false,useReference=true,authoredSeek?:(seconds:number)=>void):Promise<void> {
 if(signal.aborted)throw new Error('CONTROL_SUPERSEDED');
 // #191: a control seek is a clip move like the transport's: a seek to 0 restarts the wind clock while the exported world is in use.
 live.clipMoved({kind:'seek',to:target});
 const media=!useReference||activeScene()||authoredSeek?null:live.video;
 if(!media){live.time=target;if(authoredSeek)authoredSeek(target);else if(live.player?.current){live.player.seek(activeScene()?takeSample(activeScene()!,target).sourceTime:target);drawRig(()=>live.player!.draw(),'seek');}renderSequenceFrame();renderTransport();return;}
 if(media.readyState<1||target>media.duration)throw new Error('CONTROL_REFERENCE_UNAVAILABLE');
 const previousPosition=media.currentTime;
 const commit=(actual:number)=>{
  if(signal.aborted||media!==live.video)throw new Error('CONTROL_SUPERSEDED');
  if(!Number.isFinite(actual)||actual<0||actual>live.duration)throw new Error('CONTROL_TIME_OUTSIDE_DOMAIN');
  const seconds=preserveSeconds?target:actual;
  if(live.player?.current){live.player.seek(seconds);drawRig(()=>live.player!.draw(),'seek');}live.time=seconds;
  live.controlledVideoSample={media,position:media.currentTime,time:actual};if(live.axisInspection&&live.duration>0){const axis=live.data.manifest.axes.find(item=>item.id===select('axis-select').value&&item.animation===live.animation);if(axis){const value=axis.min+actual/live.duration*(axis.max-axis.min);input('axis-value').value=String(value);text('axis-value-label',value.toFixed(3));}}renderSequenceFrame();renderTransport();
 };
 try{const actual=await decodedControlTime(media,target,signal);if(signal.aborted||media!==live.video)throw new Error('CONTROL_SUPERSEDED');commit(actual);if(Math.abs(actual-target)>1e-6)message(`Reference decoded ${actual.toFixed(4)} s · requested ${target.toFixed(4)} s. The rig and saved view use the decoded timestamp.`);}
 catch(error){
  // Superseding local/remote input owns its position; never undo it. Other
  // refusals recover the prior reference through the same decoded-frame path.
  if(signal.aborted||media!==live.video)throw error;
  try{commit(await decodedControlTime(media,previousPosition,signal));}catch(recovery){throw new Error(`Reference inspection failed (${errorText(error)}); prior inspection recovery failed (${errorText(recovery)})`);}
  throw error;
 }
}
async function decodedControlTime(media:HTMLVideoElement,target:number,signal:AbortSignal):Promise<number> {
 if(signal.aborted)throw new Error('CONTROL_SUPERSEDED');
 if(!media.seeking&&media.currentTime===target&&live.controlledVideoSample?.media===media&&live.controlledVideoSample.position===target)return live.controlledVideoSample.time;
 return await new Promise<number>((resolve,reject)=>{
  let actual:number|null=null,done=false,cancelFrame:(()=>void)|undefined;
  const cleanup=()=>{clearTimeout(timer);media.removeEventListener('seeked',onSeek);signal.removeEventListener('abort',abort);cancelFrame?.();};
  const finish=()=>{if(!done||actual===null)return;cleanup();if(signal.aborted){reject(new Error('CONTROL_SUPERSEDED'));return;}resolve(actual);};
  const onSeek=()=>{done=true;if(typeof media.requestVideoFrameCallback!=='function')actual=media.currentTime;finish();};
  const abort=()=>{cleanup();reject(new Error('CONTROL_SUPERSEDED'));};
  const timer=setTimeout(()=>{cleanup();reject(new Error('CONTROL_REFERENCE_TIMEOUT'));},10000);
  media.addEventListener('seeked',onSeek);signal.addEventListener('abort',abort,{once:true});
  if(typeof media.requestVideoFrameCallback==='function')cancelFrame=requestDecodedReferenceTime(media,time=>{actual=time;finish();});
  media.currentTime=target;
 });
}
function numericView():ControlView {
 const value=viewport.numericView();
 if(live.previousBuildView?.active()){
  // The two world cameras are shown in the viewport readout. Source-bound evidence
  // still has one rig and never treats the previous build as a reference asset.
  value.cameras.reference=null;value.cameraSync=viewport.state.cameraSync;
 }
 return value;
}
function inspectionBinding():InspectionBinding{return {mode:'single',sourceHash:live.data?.sourceHash??live.host!.record!.sourceHash,rigs:[live.data?.reviewedSource.rig?.sha256??null]};}
// Persist the displayed inspection clock; the runtime clock accumulates across idle loops for physics.
function inspectionBookmark():InspectionBookmark {if(live.rigDifference)return structuredClone(live.rigDifference.bookmark);const turn=live.turnPad?.snapshot(),turnSelection=turn?{turn}:{};return {schema:'rig-review-inspection/1',binding:inspectionBinding(),animation:live.animation||null,time:heldSceneCamera()?.frame.authoredSeconds??live.time,theme:live.appearance?.get()??'system',layers:{images:layers.images,meshes:layers.mesh,bones:layers.bones},view:numericView(),selection:{...turnSelection,part:live.parts?.value()??null,view:live.view==='reference'&&live.previousBuildView?.active()?'rig':live.view,checkpoint:live.checkpoint?.id??null,reference:select('reference-select').value||null,person:live.selectedPerson||null,inspector:screenDom.querySelector<HTMLElement>('[data-mode][aria-pressed="true"]')?.dataset.mode??selectedInspector(screenDom)??'rig',partSet:select('part-set').disabled?null:select('part-set').value,axis:live.axisInspection?{id:select('axis-select').value,value:Number(input('axis-value').value)}:null}};}
async function restoreInspection(bookmark:InspectionBookmark,signal:AbortSignal,preserveSeconds=false,keepCamera:boolean|'fit-on-range'=true,feedback?:Feedback):Promise<void> {
 const pictureHost=feedback&&(live.host?.checkpointPairs||live.host?.record);
 if(pictureHost){
  const picture=await prepareInspection(bookmark,signal,feedback);
  if(picture){await restoreSealedPicture(bookmark,picture,signal);return;}
 }
 await restoreTransaction(async()=>{
  if(!pictureHost)await prepareInspection(bookmark,signal);
  if(pictureHost||live.checkpointPair?.replayFor!==undefined)live.checkpointPair?.release();
 },()=>({bookmark:inspectionBookmark(),inputs:captureInputs(inputRoot)}),()=>applyInspection(bookmark,signal,preserveSeconds,keepCamera),async previous=>{await applyInspection(previous.bookmark,new AbortController().signal);restoreInputs(previous.inputs,undefined,inputRoot);});
}
const navigationBookmark=()=>live.checkpointPair?structuredClone(live.checkpointPair.bookmark):inspectionBookmark();
/** Read the SELECTED reference without replacing the currently inspected DOM/player. */
async function inspectionReferenceInfo(id:string|null,signal:AbortSignal):Promise<{width:number;height:number;duration:number|null;people:string[]}> {
 if(!id)return {width:0,height:0,duration:null,people:[]};
 const reference=live.data.manifest.references.find(r=>r.id===id);if(!reference)throw new Error('Saved reference is not declared');
 if(id===select('reference-select').value&&live.referenceSize)return {...live.referenceSize,duration:reference.type==='video'&&live.video?live.video.duration:live.sequence?live.sequence.frames[live.sequence.frames.length-1]!.t-live.sequence.frames[0]!.t:null,people:live.sequence?[...new Set(live.sequence.frames.flatMap(f=>f.people.map(p=>p.id)))]:[]};
 if(reference.type==='pose'){const response=await fetch(referenceUrl(reference),{signal});if(!response.ok)throw new Error('Saved pose reference is unavailable');const value:unknown=await response.json(),canonical=readSequence(value);if(canonical)return {width:canonical.width,height:canonical.height,duration:canonical.frames[canonical.frames.length-1]!.t-canonical.frames[0]!.t,people:[...new Set(canonical.frames.flatMap(f=>f.people.map(p=>p.id)))]};const pose=readPose(value);return {width:pose.width,height:pose.height,duration:null,people:[]};}
 if(reference.type==='image')return await new Promise((resolve,reject)=>{const image=new Image(),clean=()=>{clearTimeout(timer);signal.removeEventListener('abort',fail);image.onload=null;image.onerror=null;},fail=()=>{clean();reject(new Error('Saved reference image unavailable'));},timer=setTimeout(fail,10000);image.onload=()=>{clean();resolve({width:image.naturalWidth,height:image.naturalHeight,duration:null,people:[]});};image.onerror=fail;signal.addEventListener('abort',fail,{once:true});image.src=referenceUrl(reference);});
 const media=document.createElement('video');media.preload='metadata';media.muted=true;
 try{media.src=referenceUrl(reference);await waitReferenceMetadata(media,signal);return {width:media.videoWidth,height:media.videoHeight,duration:media.duration,people:[]};}finally{media.pause();media.removeAttribute('src');media.load();}
}
/** One duration bound for validation and carried publication navigation. */
function inspectionTimeLimit(bookmark:InspectionBookmark,info:{duration:number|null}):number {
 const selection=bookmark.selection;
 const track=live.data.manifest.sceneReport&&bookmark.animation&&boundSceneCamera()?.sample(bookmark.animation,{endpoint:'terminal'});
 if(track)return track.authoredSeconds;
 if(bookmark.animation&&live.data.direction?.candidateClip===bookmark.animation)return live.data.direction.take.duration;
 if(activeScene()&&bookmark.animation===live.data.scene?.animation)return activeScene()!.take.duration;
 const clipDuration=bookmark.animation?live.assets?.animations.find(a=>a.name===bookmark.animation)?.duration:undefined,referenceId=selection.reference===undefined?select('reference-select').value:selection.reference,isVideo=live.data.manifest.references.find(r=>r.id===referenceId)?.type==='video';
 return clipDuration===undefined?info.duration??0:isVideo&&info.duration!==null?Math.min(clipDuration,info.duration):clipDuration;
}
async function prepareInspection(bookmark:InspectionBookmark,signal:AbortSignal,feedback?:Feedback):Promise<{path:string;sha256:string}|void> {
 const selection=bookmark.selection;
 if(feedback){
  const mark=parseStageComment((feedback.context as {comment?:unknown}|undefined)?.comment),pairs=live.host?.checkpointPairs;
  const pictures=live.recordPictures(),picture=pictures?.find(item=>item.path===mark.referenceId&&item.sha256===mark.referenceHash);
  if(mark.viewport==='reference'&&(pairs||live.host?.record&&(!live.host.record.hasPicture||picture))&&!live.manifestReferenceMatches(mark,selection.reference)){
   if(signal.aborted)throw new Error('Inspection restore superseded');
   if(pairs&&mark.sourceHash!==(live.host?.record?.sourceHash??live.data.sourceHash))
    throw new Error('COMMENT_REFERENCE_MISMATCH');
   live.validateSealedPictureMark(feedback,mark,pictures??[],pairs?'COMMENT_REFERENCE_MISMATCH':undefined);
   return picture;
  }
 }

 if(selection.turn){if(!live.turnPad)throw new Error('TURN_UNAVAILABLE');live.turnPad.state.validate(selection.turn);}
 live.parts?.validate(selection.part);
 if(bookmark.animation&&!live.assets?.animations.some(a=>a.name===bookmark.animation))throw new Error('Saved animation is absent from this rig');
 if(selection.reference&&!live.data.manifest.references.some(r=>r.id===selection.reference))throw new Error('Saved reference is not declared');
 if(selection.checkpoint&&!live.data.manifest.checkpoints.some(c=>c.id===selection.checkpoint))throw new Error('Saved checkpoint is absent');
 const axis=selection.axis?live.data.manifest.axes.find(a=>a.id===selection.axis!.id):null;
 if(selection.axis&&(!axis||selection.axis.value<axis.min||selection.axis.value>axis.max||axis.animation!==bookmark.animation))throw new Error('Saved inspection axis is unavailable or outside its range');
 if(selection.partSet&&!live.player?.sets().some(set=>set.name===selection.partSet))throw new Error('Saved part preset is absent');
 if(bookmark.view.cameras.a||bookmark.view.cameras.b||bookmark.view.cameras.rig&&!live.player)throw new Error('Saved camera is unavailable in this single review');
 const info=await inspectionReferenceInfo(selection.reference===undefined?select('reference-select').value:selection.reference,signal);
 if(selection.person&&!info.people.includes(selection.person))throw new Error('Saved pose person is absent');
 const limit=inspectionTimeLimit(bookmark,info);
 if(bookmark.time!==null&&(bookmark.time<0||bookmark.time>limit&&limit>=0))throw new Error('Saved inspection time is outside the selected clip/reference');
 const rig=bookmark.view.cameras.rig,ref=bookmark.view.cameras.reference;
 if(rig&&!live.player)throw new Error('Saved rig camera is unavailable');
 if(ref&&(info.width<=0||info.height<=0))throw new Error('Saved reference camera has no selected image/video/pose');
 // Viewport aspect, Inspector and pose bounds may differ from the current view.
 // Range fitting belongs to the transactional apply after that layout is measured.
 if(signal.aborted)throw new Error('Inspection restore superseded');
}
async function restoreSealedPicture(bookmark:InspectionBookmark,picture:{path:string;sha256:string},signal:AbortSignal):Promise<void> {
 if(signal.aborted)throw new Error('Inspection restore superseded');
 const tile=live.checkpointPairTile(picture.path,picture.sha256);
 let shown:typeof live.checkpointPair=null,generation:number|undefined;
 if(tile){
  if(live.checkpointPair?.pair!==tile.pair)mountCheckpointPair(tile.pair);
  shown=live.checkpointPair!;
  const pending=live.host?.checkpointPair?.();
  shown.replayFor=tile.pair===pending?undefined:pending??null;
  const showing=showCheckpointPair(tile.side);
  generation=shown.generation;
  await showing;
 }else{
  if(live.checkpointPair){live.checkpointPair.release();syncQuestionImage();}
  const image=live.activeInterviewImages?.find(image=>image.path===picture.path&&image.sha256===picture.sha256);
  if(!image)return;
  if(image!==live.activeInterviewImage){live.activeInterviewImage=image;await showReference('',image);}
 }
 await settleAnimationFrames();
 if(signal.aborted||live.checkpointPair!==shown||shown&&generation!==shown.generation)throw new Error('Inspection restore superseded');
 const camera=bookmark.view.cameras.reference;
 if(camera){
  const zoom=tile?camera.viewport.width/camera.visible.width:camera.zoom;
  viewport.writeCamera('reference',{center:camera.center,zoom});viewport.activateCamera('reference');fitCamera();
 }
}
async function applyInspection(bookmark:InspectionBookmark,signal:AbortSignal,preserveSeconds=false,keepCamera:boolean|'fit-on-range'=true):Promise<void> {
 viewport.state.cameraRestoring=true;try{
 const selection=bookmark.selection;
 live.turnPad?.restore(selection.turn);
 live.parts?.select(selection.part??null);
 pause();
 if(selection.checkpoint!==undefined){live.checkpoint=live.data.manifest.checkpoints.find(c=>c.id===selection.checkpoint);renderCheckpoint();renderCheckpoints();}
 if(selection.reference!==undefined&&select('reference-select').value!==(selection.reference??'')){select('reference-select').value=selection.reference??'';await showReference(selection.reference??'');if(selection.reference&&!live.referenceSize&& !live.video)throw new Error('Saved reference did not load');}
 if(bookmark.animation&&live.player)chooseAnimation(bookmark.animation);
 else if(live.player){live.sceneCameraTrack=null;restartSetupPlayer(true);live.player!.clear();live.animation='';live.duration=0;live.time=0;select('animation-select').value='';}
 if(selection.axis){select('axis-select').value=selection.axis.id;chooseAxis();input('axis-value').value=String(selection.axis.value);applyAxis();}
 if(selection.partSet!==undefined&&live.player){if(selection.partSet||live.player.sets().length)live.player.setSet(selection.partSet||null);select('part-set').value=selection.partSet??'';}
 if(bookmark.time!==null){const authoredSeek=authoredControlSeek();if(!authoredSeek&&live.video&&live.video.readyState<1)await waitReferenceMetadata(live.video,signal);await inspectControlTime(bookmark.time,signal,preserveSeconds,true,authoredSeek);}
 if(selection.person!==undefined){live.selectedPerson=selection.person??'';select('person-select').value=live.selectedPerson;live.lastPoseFrame=-1;renderSequenceFrame();}
 if(selection.view)setView(selection.view);
 live.appearance?.set(bookmark.theme);
 Object.assign(layers,{images:bookmark.layers.images,mesh:bookmark.layers.meshes,bones:bookmark.layers.bones});input('layer-images').checked=layers.images;input('layer-mesh').checked=layers.mesh;input('layer-bones').checked=layers.bones;
 if(selection.inspector)showInspector(selection.inspector,false);syncStageLayout(el('stage-layout'));
 // Mode changes schedule workspace layout and resize observers. Settle them
 // while restoration is held, before measuring/applying the saved pane camera.
 await settleAnimationFrames();if(signal.aborted)throw new Error('Inspection restore superseded');fitCamera();
 const camera=bookmark.view.cameras.rig,ref=bookmark.view.cameras.reference,rigViewport=el('rig-viewport'),referenceViewport=el('reference-viewport');
 let nextZoom:number|null=null,nextReferenceZoom:number|null=null;
 try{
  nextZoom=camera&&live.player&&rigViewport.clientWidth&&rigViewport.clientHeight?restoredZoom(camera,viewport.state.rigScale/viewport.state.zoom,rigViewport.clientWidth,rigViewport.clientHeight):camera?.zoom??null;
  nextReferenceZoom=ref&&live.referenceSize&&referenceViewport.clientWidth&&referenceViewport.clientHeight?restoredZoom(ref,viewport.state.referenceScale/viewport.state.referenceZoom,referenceViewport.clientWidth,referenceViewport.clientHeight):ref?.zoom??null;
 }catch(error){
  if(keepCamera!=='fit-on-range'||!(error instanceof Error)||!error.message.startsWith('VIEW_CAMERA_RANGE:'))throw error;
  keepCamera=false;
 }
 // A job rig subject opens at Fit (#709): the bookmark camera was saved at another window size, so opening requests the Fit instead.
 if(keepCamera){viewport.cancelFit();
 if(nextZoom!==null&&camera){viewport.state.zoom=nextZoom;viewport.state.cameraCenter={...camera.center};}
 if(nextReferenceZoom!==null&&ref){viewport.state.referenceZoom=nextReferenceZoom;viewport.state.referenceCenter={...ref.center};}}
 viewport.state.cameraSync=bookmark.view.cameraSync??false;viewport.state.activeCamera=bookmark.view.activeCamera==='reference'?'reference':'rig';
 if(live.player)drawRig(()=>drawPlayer(live.player!));if(selection.part)live.parts?.assertIdentity(selection.part);fitCamera();redrawOverlay(false);pause();renderTransport();renderCameraControls();
 }finally{viewport.state.cameraRestoring=false;}
 if(!keepCamera){viewport.requestFit();fitCamera();}
}
async function waitReferenceMetadata(media:HTMLVideoElement,signal:AbortSignal):Promise<void> {if(media.readyState>=1)return;await new Promise<void>((resolve,reject)=>{const clean=()=>{clearTimeout(timer);media.removeEventListener('loadedmetadata',ready);media.removeEventListener('error',fail);signal.removeEventListener('abort',fail);};const ready=()=>{clean();resolve();},fail=()=>{clean();reject(new Error('Saved reference metadata unavailable'));};const timer=setTimeout(fail,10000);media.addEventListener('loadedmetadata',ready,{once:true});media.addEventListener('error',fail,{once:true});signal.addEventListener('abort',fail,{once:true});});}
let inspectionOpening=false;
async function setupPersistence(keepCameraOnResume=false):Promise<boolean> {
 let restoredChestFormPart:string|null=null;
 inspectionOpening=true;try{
 live.persistence=await connectInspectionPersistence({...persistenceOptions,scope:'single:'+live.data.manifest.id+':'+live.data.sourceHash,binding:inspectionBinding(),baseline:live.submittedBaseline!,session:()=>live.session,reviewDirty:()=>live.dirty,restoreSession:(value,isDirty)=>{live.session=value;live.dirty=isDirty;renderProposals();renderCheckpoint();renderCheckpoints();renderProvenance();updateSavedState();},bookmark:navigationBookmark,restoreBookmark:(b,s)=>restoreInspection(b,s,live.session.feedback.some(f=>isTimeOnlyFeedback(f)&&JSON.stringify((f.context as any).comment.bookmark)===JSON.stringify(b)),keepCameraOnResume||bookmarkCameraKept(inspectionOpening,!!live.host)),
 ui:()=>({chestFormPart:live.chestFormPart,...(live.host?{chestLandmarkDraft:live.chestEditor?.jobDraftText()??null}:{}),inspectorScroll:live.workspace?.scroll()??'{}',...(live.inspectorBlocks?activeBlocksUI(live.inspectorBlocks.state()):{}),...reportView.state()}),restoreUI:value=>{restoredChestFormPart=typeof value.chestFormPart==='string'?value.chestFormPart:null;reportView.restore(value);live.inspectorBlocks?.restore(restoreActiveBlocksUI(value));live.workspace?.restoreScroll(value.inspectorScroll);},afterInputs:draft=>{
  if(live.host){
   const saved=draft?.ui.chestLandmarkDraft;
   live.chestEditor?.restoreJobDraft(typeof saved==='string'?saved:null);
  }
  live.chestFormPart=restoredChestFormPart??live.parts?.value()?.slot??null;const selected=live.parts?.value()?.slot;if(live.rebuildStatus&&selected)void live.openStageCorrection({part:selected,instrument:'selection'});text('audio-volume-label',`${Math.round(Number(input('audio-volume').value)*100)}%`);},onConflict:value=>{live.draftConflict=value;updateSavedState();},onStatus:value=>{live.draftStatus=value;renderDraftState();}});
 }finally{inspectionOpening=false;}
 return live.persistence.restored;
}

 return {
 controlState,applyControl,inspectControlTime,numericView,inspectionBinding,inspectionBookmark,
 restoreInspection,navigationBookmark,inspectionReferenceInfo,inspectionTimeLimit,waitReferenceMetadata,
 setupPersistence
 };
}
