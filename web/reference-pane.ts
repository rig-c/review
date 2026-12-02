import {type InputState,videoReferenceAt} from '../src/comparison-eligibility.ts';
import {type CheckpointPairView} from './rig-host.ts';
import {tr,setSourceAttribute,sourceTextContent,sourceAttribute,t} from './i18n.ts';
import {nativeDifferenceAlignment} from '../src/parts-comparison.ts';
import {loadViewportImage} from './parts-viewport-provider.ts';
import {type ViewSwitchGroup} from './view-controls.ts';
import {type ReferencePaneContext} from './rig-stage-context.ts';
import {type InspectionBookmark} from './inspection-persistence.ts';
import {svg as svgElement} from './svg-elements.ts';

interface PoseReference { schema: 'rig-review-pose/1'; coordinateSystem: 'image-pixels-y-down'; width: number; height: number; joints: { id: string; x: number; y: number; parent?: string }[] }
interface SequenceJoint { state: 'observed' | 'occluded' | 'missing' | 'inferred'; at?: [number, number]; score?: number }
export interface PoseSequence { spec: 'rig-pose-sequence/1'; space: { units: 'picture-px'; origin: 'top-left'; y: 'down' }; width: number; height: number; source?: string; frames: { t: number; people: { id: string; joints: Record<string, SequenceJoint> }[] }[]; camera?: { s: number; tx: number; ty: number; inliers: number }[]; cameraSource?: unknown }

export interface RecordPicture {name:string;src:string;path?:string;sha256?:string}
export const checkpointPairLabels={compare:'Side by side',before:'Before',after:'After',difference:'Difference'} as const;
export const checkpointPairPrefix='checkpoint-pair-';
export type CheckpointPairMode=keyof typeof checkpointPairLabels;
export interface CheckpointPairState {
 pair:CheckpointPairView;
 mode:CheckpointPairMode;
 requestedMode:CheckpointPairMode;
 bookmark:InspectionBookmark;
 /** An explicit replay lasts while this pending pair (or its absence) holds. */
 replayFor?:CheckpointPairView|null;
 difference:Promise<HTMLCanvasElement>|null;
 generation:number;
 release:()=>void;
}

export function setReferenceInput(stage:ReferencePaneContext, value:InputState):void {const leaving=stage.referenceInput.state==='out-of-domain'&&value.state!=='out-of-domain';stage.referenceInput=value;if(value.state==='out-of-domain')stage.message(`REFERENCE_OUT_OF_DOMAIN: ${value.reason}. The reference was not clamped.`,true);else if(leaving)stage.message('Reference back in its domain at the held time.');stage.renderLayout();}

/** A video counts only after `seeked` at the held time with a decoded frame (readyState >= 2). */
export function holdVideoReference(stage:ReferencePaneContext, media:HTMLVideoElement,generation:number):void {
 if(stage.referenceInput.state==='failed')return;
 const next=videoReferenceAt(stage.time,media.duration);
 if(next.state!=='pending'){if(stage.referenceInput.state!==next.state||next.state!=='out-of-domain')setReferenceInput(stage, next);return;}
 if(stage.referenceInput.state==='loaded'){media.currentTime=stage.time;return;}
 const held=stage.time,current=()=>generation===stage.referenceGeneration&&media===stage.video&&stage.referenceInput.state==='pending'&&stage.time===held;
 media.addEventListener('seeked',()=>{if(!current())return;const done=()=>{if(current()&&media.readyState>=2)setReferenceInput(stage, {state:'loaded'});};if(media.readyState>=2)done();else for(const event of ['loadeddata','canplay'])media.addEventListener(event,done,{once:true});},{once:true});
 if(stage.referenceInput.state!=='pending')setReferenceInput(stage, {state:'pending'});media.currentTime=held;
}

function svgNode(tag: string, attrs: Record<string, string | number>, parent: SVGElement): SVGElement {
 const node = svgElement('http://www.w3.org/2000/svg', tag, attrs);
 parent.append(node);
 return node;
}

export function readPose(value: unknown): PoseReference {
  if (!value || typeof value !== 'object') throw new Error('Pose reference: expected object');
  const pose = value as Partial<PoseReference>;
  if (pose.schema !== 'rig-review-pose/1' || pose.coordinateSystem !== 'image-pixels-y-down' || !Number.isFinite(pose.width) || !Number.isFinite(pose.height) || !(pose.width! > 0) || !(pose.height! > 0) || !Array.isArray(pose.joints)) throw new Error('Pose reference: expected rig-review-pose/1 with positive dimensions');
  const ids = new Set<string>();
  for (const joint of pose.joints) {
    if (!joint || typeof joint.id !== 'string' || !joint.id || ids.has(joint.id) || !Number.isFinite(joint.x) || !Number.isFinite(joint.y)) throw new Error('Pose reference: joints require unique IDs and finite x/y');
    ids.add(joint.id);
  }
  for (const joint of pose.joints) if (joint.parent && !ids.has(joint.parent)) throw new Error(`Pose reference: unknown parent ${joint.parent}`);
  return pose as PoseReference;
}

export function readSequence(value: unknown): PoseSequence | null {
  if (!value || typeof value !== 'object' || !('spec' in value) || value.spec !== 'rig-pose-sequence/1') return null;
  const pose = value as Partial<PoseSequence>;
  if (pose.space?.units !== 'picture-px' || pose.space.origin !== 'top-left' || pose.space.y !== 'down' || !(pose.width! > 0) || !(pose.height! > 0) || !Number.isFinite(pose.width) || !Number.isFinite(pose.height) || !Array.isArray(pose.frames) || !pose.frames.length) throw new Error('rig-pose-sequence/1: expected picture-px, top-left, y-down and nonempty frames');
  let previous = -Infinity;
  for (const frame of pose.frames) {
    if (!frame || !Number.isFinite(frame.t) || frame.t <= previous || !Array.isArray(frame.people)) throw new Error('rig-pose-sequence/1: frame times must strictly increase');
    previous = frame.t; const ids = new Set<string>();
    for (const person of frame.people) {
      if (!person || typeof person.id !== 'string' || ids.has(person.id) || !person.joints || typeof person.joints !== 'object') throw new Error('rig-pose-sequence/1: each person needs a unique id and joints');
      ids.add(person.id);
      for (const joint of Object.values(person.joints)) {
        if (!joint || !['observed', 'occluded', 'missing', 'inferred'].includes(joint.state)) throw new Error('rig-pose-sequence/1: unknown joint state');
        if (joint.state !== 'missing' && (!Array.isArray(joint.at) || joint.at.length !== 2 || !joint.at.every(Number.isFinite))) throw new Error('rig-pose-sequence/1: located joints require finite at[x,y]');
        if (joint.score !== undefined && !Number.isFinite(joint.score)) throw new Error('rig-pose-sequence/1: score must be finite');
      }
    }
  }
  return pose as PoseSequence;
}

export function renderSequenceFrame(stage:ReferencePaneContext): void {
  if (!stage.sequence || !stage.sequenceSvg) return;
  const target = stage.sequence.frames[0]!.t + stage.time;
  let lo = 0, hi = stage.sequence.frames.length - 1;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (stage.sequence.frames[mid]!.t <= target) lo = mid; else hi = mid - 1; }
  if (lo === stage.lastPoseFrame) return;
  stage.lastPoseFrame = lo; stage.sequenceSvg.replaceChildren();
  const frame = stage.sequence.frames[lo]!, person = frame.people.find(item => item.id === stage.selectedPerson);
  stage.text('reference-label', `Input pose · ${stage.selectedPerson || 'No person selected'} · t ${frame.t.toFixed(3)} s`);
  if (!person) { stage.el('reference-empty').hidden = false; stage.text('reference-empty', stage.selectedPerson ? 'The selected person is absent from this frame.' : 'Select a person.'); return; }
  stage.el('reference-empty').hidden = true;
  const pairs = [['nose', 'neck'], ['neck', 'r_shoulder'], ['r_shoulder', 'r_elbow'], ['r_elbow', 'r_wrist'], ['neck', 'l_shoulder'], ['l_shoulder', 'l_elbow'], ['l_elbow', 'l_wrist'], ['neck', 'r_hip'], ['r_hip', 'r_knee'], ['r_knee', 'r_ankle'], ['neck', 'l_hip'], ['l_hip', 'l_knee'], ['l_knee', 'l_ankle']];
  for (const [a, b] of pairs) { const from = person.joints[a!], to = person.joints[b!]; if (from?.at && to?.at && from.state !== 'missing' && to.state !== 'missing') svgNode('line', { x1: from.at[0], y1: from.at[1], x2: to.at[0], y2: to.at[1], stroke: '#b2deca', 'stroke-width': 2, 'stroke-dasharray': from.state === 'observed' && to.state === 'observed' ? 'none' : '5 4' }, stage.sequenceSvg); }
  for (const [name, joint] of Object.entries(person.joints)) { if (!joint.at || joint.state === 'missing') continue; const dot = svgNode('circle', { cx: joint.at[0], cy: joint.at[1], r: 4, fill: joint.state === 'observed' ? '#c6e6d7' : '#294535', stroke: '#c6e6d7', 'stroke-width': 1.5 }, stage.sequenceSvg); const title = document.createElementNS(stage.sequenceSvg.namespaceURI, 'title'); title.textContent = `${name}: ${joint.state}${joint.score === undefined ? '' : ` · score ${joint.score}`}`; dot.append(title); }
}

export async function showReference(stage:ReferencePaneContext, id: string, bound?:{name:string;src:string}): Promise<void> {
  if(stage.checkpointPair)return;
  stage.rigDifferenceFailure=null;stage.leaveRigDifference();
  const generation = ++stage.referenceGeneration;
  stage.video?.pause(); stage.video = null;stage.controlledVideoSample=null;delete stage.viewport.state.cameraFrames.reference; stage.viewport.state.referenceCenter=null; stage.referenceSize = null; stage.sequence = null; stage.sequenceSvg = null; stage.selectedPerson=''; stage.lastPoseFrame = -1; stage.el('person-control').hidden = true;
  const content = stage.el('reference-content'); content.replaceChildren();
  const reference = bound?{id:'',label:bound.name,type:'image' as const,path:''}:stage.data.manifest.references.find(item => item.id === id);
  stage.el('reference-empty').hidden = false;setReferenceInput(stage, reference?{state:'pending'}:{state:'absent'});
  if(bound)stage.viewport.requestFit();
  if (!reference) { stage.text('reference-empty', 'No reference supplied.'); stage.text('reference-info', 'Add image, video or input-pose references to the package.'); return; }
  stage.text('reference-label', reference.label + (reference.type === 'pose' ? ' · Static input pose' : ' · Reference'));
  stage.text('reference-empty', 'Loading reference…');
  stage.text('reference-info', `${reference.type} · ${bound?bound.name:stage.data.sourcePainting?.id === reference.id ? stage.data.sourcePainting.path : reference.path}`);
 const fail = (reason='reference could not render') => { if (stage.disposed||generation !== stage.referenceGeneration) return; setReferenceInput(stage, {state:'failed',reason}); stage.el('reference-empty').hidden = false; stage.text('reference-empty', 'Could not open the reference. Check the package files.'); };
  try {
    if (reference.type === 'pose') {
      const response = await fetch(stage.referenceUrl(reference),stage.managed?{signal:stage.lifecycle.signal}:undefined); if (!response.ok) throw new Error(`Pose reference HTTP ${response.status}`);
      const value: unknown = await response.json(); await stage.waitForActive(); if (generation !== stage.referenceGeneration) return;
      const canonical = readSequence(value);
      if (canonical) {
        stage.sequence = canonical; stage.referenceSize = { width: canonical.width, height: canonical.height };
        stage.sequenceSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); stage.sequenceSvg.setAttribute('width', String(canonical.width)); stage.sequenceSvg.setAttribute('height', String(canonical.height)); stage.sequenceSvg.setAttribute('viewBox', `0 0 ${canonical.width} ${canonical.height}`); stage.sequenceSvg.setAttribute('role', 'img'); stage.sequenceSvg.setAttribute('aria-label', 'Original input pose sequence · joint states and confidence preserved');
        content.append(stage.sequenceSvg); const people = [...new Set(canonical.frames.flatMap(frame => frame.people.map(person => person.id)))];
        stage.select('person-select').replaceChildren(); if (people.length !== 1) stage.select('person-select').append(stage.option('', 'Select person')); for (const id of people) stage.select('person-select').append(stage.option(id, id)); stage.selectedPerson = people.length === 1 ? people[0]! : ''; stage.select('person-select').value = stage.selectedPerson; stage.el('person-control').hidden = false;
        if (!stage.player) stage.duration = canonical.frames[canonical.frames.length - 1]!.t - canonical.frames[0]!.t;
        stage.text('reference-info', `${reference.path} · picture-px / top-left / y↓ · ${canonical.frames.length} frames${canonical.camera ? ' · Camera metadata preserved (normalization is not applied twice)' : ''}`);
        renderSequenceFrame(stage); setReferenceInput(stage, {state:'loaded'}); stage.renderTransport(); return;
      }
      const pose = readPose(value);
      stage.referenceSize = { width: pose.width, height: pose.height };
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('width', String(pose.width)); svg.setAttribute('height', String(pose.height)); svg.setAttribute('viewBox', `0 0 ${pose.width} ${pose.height}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', reference.label + ' · Unmodified static input pose');
      const byId = new Map(pose.joints.map(joint => [joint.id, joint]));
      for (const joint of pose.joints) {
        if (joint.parent) { const parent = byId.get(joint.parent)!; svgNode('line', { x1: parent.x, y1: parent.y, x2: joint.x, y2: joint.y, stroke: '#b2deca', 'stroke-width': 2 }, svg); }
        const dot = svgNode('circle', { cx: joint.x, cy: joint.y, r: 4, fill: '#203d31', stroke: '#caead9', 'stroke-width': 1.5 }, svg);
        const title = document.createElementNS(svg.namespaceURI, 'title'); title.textContent = joint.id; dot.append(title);
      }
      content.append(svg); stage.el('reference-empty').hidden = true; setReferenceInput(stage, {state:'loaded'});
    } else if (reference.type === 'image') {
      const image = new Image(); image.draggable=false; image.alt = reference.label; image.onload = () => { if (generation !== stage.referenceGeneration) return; stage.referenceSize = { width: image.naturalWidth, height: image.naturalHeight }; image.width = image.naturalWidth; image.height = image.naturalHeight; stage.el('reference-empty').hidden = true; stage.fitCamera(); }; await new Promise<void>((resolve,reject)=>{const loaded=image.onload;const timer=setTimeout(()=>reject(new Error('Reference image load timed out')),10000);image.onload=event=>{clearTimeout(timer);if(typeof loaded==='function')loaded.call(image,event);resolve();};image.onerror=()=>{clearTimeout(timer);fail();reject(new Error('Reference image load failed'));};image.src=bound?.src??stage.referenceUrl(reference);content.append(image);});
      await image.decode(); await stage.waitForActive(); if (generation !== stage.referenceGeneration) return;
      if (!image.naturalWidth || !image.naturalHeight) throw new Error('Reference image has no renderable pixels'); setReferenceInput(stage, {state:'loaded'});
    } else {
      const media = document.createElement('video'); media.controls = true; media.muted = true; media.preload = 'metadata'; media.playsInline = true;
      media.onloadedmetadata = () => { if (generation !== stage.referenceGeneration) return; stage.referenceSize = { width: media.videoWidth, height: media.videoHeight }; media.width = media.videoWidth; media.height = media.videoHeight; if (Number.isFinite(media.duration) && !stage.player) stage.duration = media.duration; stage.el('reference-empty').hidden = true; holdVideoReference(stage, media, generation); stage.fitCamera(); stage.renderTransport(); };
      media.onerror = () => fail('reference video could not be decoded'); media.src = stage.referenceUrl(reference); stage.video = media; content.append(media);
    }
  } catch (error) { fail(stage.errorText(error)); stage.message(stage.errorText(error), true); }
}

export function checkpointDifferenceReason({before,after}:CheckpointPairView):string|null {
 return before.image.naturalWidth!==after.image.naturalWidth||before.image.naturalHeight!==after.image.naturalHeight
  ?tr(nativeDifferenceAlignment):null;
}

export async function showCheckpointPair(stage:ReferencePaneContext, mode:CheckpointPairMode):Promise<void> {
 const state=stage.checkpointPair;if(!state)return;
 if(mode==='difference'&&checkpointDifferenceReason(state.pair)){stage.renderLayout();return;}
 const {pair}=state,generation=++state.generation;
 state.requestedMode=mode;
 let pixels:HTMLCanvasElement|undefined;
 if(mode==='difference'){
  try{
   pixels=await (state.difference??=fetch(pair.differenceUrl,{signal:stage.lifecycle.signal}).then(async response=>{
    if(!response.ok)throw new Error((await response.json()).error.message);
    const image=await loadViewportImage(response),canvas=document.createElement('canvas');
    canvas.id='checkpoint-difference-canvas';canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
    canvas.getContext('2d')!.drawImage(image,0,0);return canvas;
   }));
  }catch(error){
   state.difference=null;
   if(stage.checkpointPair===state&&generation===state.generation){
    state.requestedMode=state.mode;stage.message(stage.errorText(error),true);stage.renderLayout();
   }
   return;
  }
 }
 if(stage.checkpointPair!==state||generation!==state.generation)return;
 state.mode=mode;
 const image=mode==='before'||mode==='compare'?pair.before.image:pair.after.image;
 stage.el('reference-content').replaceChildren(pixels??image);
 if(mode==='compare'&&pair.after.image.parentElement!==stage.el('rig-root'))stage.el('rig-root').append(pair.after.image);
 else if(mode!=='compare'&&pair.after.image.parentElement===stage.el('rig-root'))pair.after.image.remove();
 const label=checkpointPairLabels[mode==='compare'?'before':mode];
 stage.text('reference-label',label);setSourceAttribute(stage.el('reference-pane'),'aria-label',label);
 stage.viewport.state.activeCamera='reference';stage.viewport.state.cameraFrames={};stage.viewport.state.cameraLayout='';
 stage.viewport.requestFit();stage.renderLayout();
 // Allocate the new menu and fitted readout in the first mount's task, before paint.
 if(generation===1&&mode!=='difference')stage.workspace?.layoutNow();
 stage.comments?.refresh();
}

export async function syncCheckpointPair(stage:ReferencePaneContext, keepReplay=true,mode:CheckpointPairMode='after'):Promise<void> {
 const pair=stage.host?.record?stage.host.checkpointPair?.():undefined;
 if(keepReplay&&stage.checkpointPair?.replayFor===(pair??null))return;
 if(pair===stage.checkpointPair?.pair){
  if(stage.checkpointPair?.replayFor!==undefined){stage.checkpointPair.replayFor=undefined;stage.comments?.refresh();}
  return;
 }
 const nextMode=pair&&mode==='difference'&&checkpointDifferenceReason(pair)?'after':mode;
 if(mountCheckpointPair(stage, pair,nextMode))await showCheckpointPair(stage, nextMode);
}

export function mountCheckpointPair(stage:ReferencePaneContext, pair:CheckpointPairView|undefined,mode:CheckpointPairMode='after'):boolean {
 const hadPair=!!stage.checkpointPair;stage.checkpointPair?.release();
 if(!pair){if(hadPair)syncQuestionImage(stage);return false;}
 stage.releaseInterview?.();stage.releaseInterview=null;
 stage.leavePreviousBuild();stage.leaveRigDifference();stage.pause();++stage.referenceGeneration;
 const bookmark=stage.inspectionBookmark(),camera=structuredClone(stage.viewport.state),content=stage.el('reference-content'),nodes=[...content.childNodes];
 const hidden=[...stage.el('rig-root').children,...stage.el('rig-viewport').children,stage.el('reference-empty')]
  .filter((node):node is HTMLElement=>node instanceof HTMLElement&&node!==stage.el('rig-root')&&!node.classList.contains('stage-comment-layer'))
  .map(node=>({node,value:node.hidden}));
 const labels=['reference-label','rig-label'].map(id=>({id,value:sourceTextContent(stage.el(id))}));
 const paneLabels=['reference-pane','rig-pane'].map(id=>({id,value:sourceAttribute(stage.el(id),'aria-label')??''}));
 for(const {node}of hidden)node.hidden=true;
 for(const {image}of [pair.before,pair.after]){image.draggable=false;image.width=image.naturalWidth;image.height=image.naturalHeight;}
 const disabled=new Map(stage.controls.zoomButtons.concat(stage.controls.nativeOne!).map(button=>[button,button.disabled]));
 for(const button of disabled.keys())button.disabled=false;
 const bindings=stage.button('zoom-in').onclick?[]:[stage.viewport.bindControls(stage.unitScaleMessage),stage.viewport.bindNavigation()];
 const modes=Object.entries(checkpointPairLabels).map(([id,labelKey])=>({id,labelKey,pressed:id===mode}));
 const recordPairs=stage.host?.selectCheckpointPair?stage.host.checkpointPairs:undefined;
 const groups:ViewSwitchGroup[]=[{modes}];
 if(recordPairs&&recordPairs.size>1)groups.push({keepSummary:true,modes:[...recordPairs.values()].map((candidate,index)=>({
  id:checkpointPairPrefix+candidate.checkpointId,labelKey:t('Pair {0}',[index+1],'en'),
  labelSuffix:candidate.checkpointId,pressed:candidate===pair,
 }))});
 const restoreSwitch=stage.controls.replaceViewSwitch({currentMode:mode,groups,reserveSummaryWidth:true,onChange:stage.chooseInspectionView});
 stage.checkpointPair={pair,mode,requestedMode:mode,bookmark,difference:null,generation:0,release:()=>{
  stage.checkpointPair=null;pair.after.image.remove();content.replaceChildren(...nodes);restoreSwitch();
  for(const {node,value}of hidden)node.hidden=value;
  for(const {id,value}of labels)stage.text(id,value);
  for(const {id,value}of paneLabels)setSourceAttribute(stage.el(id),'aria-label',value);
  stage.select('reference-select').value=bookmark.selection.reference??'';
  for(const dispose of bindings)dispose();for(const [button,value]of disabled)button.disabled=value;
  stage.viewport.cancelFit();Object.assign(stage.viewport.state,camera);if(!stage.disposed){stage.renderLayout();stage.comments?.refresh();}
 }};
 stage.viewport.state.cameraSync=false;stage.text('rig-label','After');setSourceAttribute(stage.el('rig-pane'),'aria-label','After');
 if(mode==='difference'){
  content.replaceChildren();stage.text('reference-label','Difference');setSourceAttribute(stage.el('reference-pane'),'aria-label','Difference');
  stage.renderLayout();stage.workspace?.layoutNow();
 }
 if(sourceTextContent(stage.el('message'))==='This request has no picture.')stage.message(sourceTextContent(stage.el('dirty')),false,true);
 return true;
}

/** Keep the shared reference viewport bound while a record picture or option image is active. */
export function syncQuestionImage(stage:ReferencePaneContext):void {
 if(stage.disposed){stage.releaseInterview?.();stage.releaseInterview=null;return;}
 if(stage.host?.record?.hasPicture&&!stage.hostAttached)return;
 const recordImages=stage.host?.record?.planPicture?[stage.host.record.planPicture]:stage.host?.record?.questionPictures?.flatMap(picture=>picture.src?[{name:picture.name,src:picture.src,path:picture.path,sha256:picture.sha256}]:[]);
 const images=recordImages?.length?recordImages:undefined;
 if(stage.activeInterviewImages&&images?.length===stage.activeInterviewImages.length&&images.every((image,index)=>{
  const previous=stage.activeInterviewImages![index]!;
  return previous.name===image.name&&previous.src===image.src;
 })){
  if(['','This request has no picture.'].includes(sourceTextContent(stage.el('message'))))stage.message(sourceTextContent(stage.el('dirty')),false,true);
  return;
 }
 stage.releaseInterview?.();stage.releaseInterview=null;
 if(!images?.length)return;
 if(stage.controls.viewModeIds.includes('previous-version'))stage.leavePreviousBuild();
 const previousView=stage.view,previousCamera=structuredClone(stage.viewport.state);stage.viewport.cancelFit();
 const previousReferenceNodes=[...stage.el('reference-content').childNodes],previousReferenceInput=stage.referenceInput,previousReferenceSize=stage.referenceSize;
 const previousMedia={video: stage.video,controlledVideoSample: stage.controlledVideoSample,sequence: stage.sequence,sequenceSvg: stage.sequenceSvg,selectedPerson: stage.selectedPerson,lastPoseFrame: stage.lastPoseFrame};
 const previousLabels=['reference-empty','reference-label','reference-info','person-control'].map(id=>({node:stage.el(id),html:id==='person-control'?undefined:stage.el(id).innerHTML,hidden:stage.el(id).hidden}));
 const disabled=new Map(stage.controls.zoomButtons.concat(stage.controls.nativeOne!).map(button=>[button,button.disabled]));
 for(const button of disabled.keys())button.disabled=false;
 const cameraBindings=stage.button('zoom-in').onclick?[]:[stage.viewport.bindControls(stage.unitScaleMessage),stage.viewport.bindNavigation()];
 stage.activeInterviewImages=images;stage.activeInterviewImage=images[0]!;
 const restore=stage.controls.replaceViewSwitch({currentMode:'interview-image-0',groups:[{modes:images.map((_image,index)=>({id:'interview-image-'+index,labelKey:images.length>1?`Reference ${index+1}`:'Reference',pressed:index===0}))}],onChange:stage.chooseInspectionView});
 stage.viewport.state.cameraSync=false;stage.viewport.state.activeCamera='reference';stage.view='reference';
 stage.releaseInterview=()=>{
  ++stage.referenceGeneration;stage.activeInterviewImages=null;stage.activeInterviewImage=null;restore();
  for(const dispose of cameraBindings)dispose();for(const [button,value]of disabled)button.disabled=value;
  stage.view=previousView;stage.referenceInput=previousReferenceInput;stage.referenceSize=previousReferenceSize;
  ({video: stage.video,controlledVideoSample: stage.controlledVideoSample,sequence: stage.sequence,sequenceSvg: stage.sequenceSvg,selectedPerson: stage.selectedPerson,lastPoseFrame: stage.lastPoseFrame}=previousMedia);
  stage.el('reference-content').replaceChildren(...previousReferenceNodes);
  for(const {node,html,hidden}of previousLabels){if(html!==undefined)node.innerHTML=html;node.hidden=hidden;}
  stage.viewport.cancelFit();Object.assign(stage.viewport.state,previousCamera,{cameraRestoring:true});
  if(!stage.disposed){stage.renderLayout();stage.workspace?.refresh();}
  Object.assign(stage.viewport.state,previousCamera);if(!stage.disposed)stage.fitCamera();
 };
 if(['','This request has no picture.'].includes(sourceTextContent(stage.el('message'))))stage.message(sourceTextContent(stage.el('dirty')),false,true);
 void showReference(stage, '',stage.activeInterviewImage);
}
