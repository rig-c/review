import {CanvasRenderer} from '@rig-c/play';
import {cameraSignature} from './camera-view.ts';
import {controlComparison,type ControlInspection} from '../src/control.ts';
import type {CommentPose} from './stage-comments.ts';
import {captureInputs,type InspectionBinding,type InspectionBookmark} from './inspection-persistence.ts';
import {selectedInspector} from './workspace-ui.ts';
import {t} from './i18n.ts';
import {composeStageAdjust} from './preview.ts';
import type {PairContext} from './pair-side-builds.ts';
import type {PairSide} from './pair-transport.ts';

export type PairMode='setup'|'animate'|'compare';
export type PairSideBuildSnapshot=Pick<PairContext,'appliedOnStage'|'stripPending'>;

export const PAIR_APPLIED_COMMENT_REFUSAL='COMMENT_APPLIED_BUILD_UNSUPPORTED: return to the inspected source before commenting on this applied scratch build';

const EXCLUDED_EDITOR_INPUT_IDS=[
 'scrub','time-input','frame-basis','frame-input','reference-audio','animation-select','rebuild-applied',
 'environment-applied','environment-use','wind-base','wind-breeze','wind-repeat','wind-gust-peak','wind-gust-duration','gravity',
] as const;

export function isValidPairSide(side:unknown):side is PairSide {
 return side==='a'||side==='b';
}

export function capturePairEditorInputs(el:PairContext['stage']['el']):ReturnType<typeof captureInputs> {
 const fields={...captureInputs(el('inspector-rig')),...captureInputs(el('inspector-playback'))};
 for(const id of EXCLUDED_EDITOR_INPUT_IDS)delete fields[id];
 return fields;
}

export function projectPairPartsState(live:PairContext,mode:PairMode):void {
 const side=live.editSide,label=side.toUpperCase();
 live.parts?.setVisibleSide(mode==='compare'?null:side);
 live.parts?.setStatusHint(mode==='compare'||live.readOnly?null:t(
  'Setup and Animate tools target Build {0} ({1}): Apply rebuilds only Build {2} in scratch; supplied source art and compiled packages on disk are never modified.',
  [label,live.pairData![side].manifest.title,label],'en',
 ));
}

export function applyPairModeTransition(
 live:PairContext,
 mode:PairMode,
 boundaryChanged:boolean,
 presentOrderedPose:()=>void,
 onResetStepped:()=>void,
):void {
 const {button,el,message,redrawOverlay}=live.stage;
 const transport=live.pairTransport;
 button('play').hidden=mode!=='animate';
 if(boundaryChanged){
  onResetStepped();
  if(live.player){
   live.player.environment(null);
   live.player.adjust=mode!=='compare'?composeStageAdjust(live.idleAdjust,live.dialAdjust,live.turnAdjust,live.animAdjust):live.turnAdjust;
   if(mode!=='compare')live.applyEnvironment();else live.renderEnvironment();
   const held=transport?.time;
   if(live.player.current&&!transport?.playing&&held!=null){
    live.player.seek(held);live.player.draw();live.parts?.present(live.editSide);
   }
  }
 }
 projectPairPartsState(live,mode);live.refreshAnimationInspection();
 if(boundaryChanged){presentOrderedPose();redrawOverlay(true);}
 if(boundaryChanged&&mode==='compare'&&transport?.trace&&!el('message').classList.contains('error')){
  message('Inspecting both rigs at the actual reference video time.');
 }
 live.persistence?.save();
}

export function buildPairBookmark(live:PairContext,mode:PairMode,binding:InspectionBinding):InspectionBookmark {
 const source=live.pairData!,turn=live.turnPad?.snapshot();
 const {layers,screenDom}=live.stage;
 return {
  schema:'rig-review-inspection/1',binding,animation:source.animation,time:live.pairTransport?.time??null,
  theme:live.appearance?.get()??'system',layers:{images:layers.images,meshes:layers.mesh,bones:layers.bones},
  view:live.viewport.numericView(),
  selection:{
   ...(turn?{turn}:{}),part:live.parts?.value()??null,reference:source.reference.sha256,
   inspector:mode==='compare'?'view':selectedInspector(screenDom),mode,side:live.editSide,
  },
 };
}

export function buildPairControlState(live:PairContext,pairCommentRefusal:()=>string|null):ControlInspection {
 const {el,layers,pairPlayers}=live.stage;
 const transport=live.pairTransport!,review=live.pairReview!,both=!!pairPlayers.a&&!!pairPlayers.b;
 const css=(target:'a'|'b'|'reference')=>{
  const frame=live.paneFrame(target,true);if(!frame)return {zoom:1,pan:{x:0,y:0}};
  const view=cameraSignature(live.viewport.paneCamera(target),frame);
  return {zoom:view.zoom,pan:{x:view.pan.x*frame.width,y:view.pan.y*frame.height}};
 };
 return {
  part:live.parts?.value()??null,partGeneration:live.parts?.observation()?.generation??null,view:live.viewport.numericView(),
  theme:live.appearance?.get()??'system',layout:'auto',
  effectiveLayout:el('stage-layout').dataset.orientation==='vertical'?'column':'row',
  cameras:{rig:css('a'),a:css('a'),b:css('b'),reference:css('reference')},animation:live.pairData!.animation,
  time:transport.trace?.reference??null,playing:transport.playing,loop:live.canRepeatIdle()?'idle':'off',
  layers:{images:!!pairPlayers.a&&layers.images,meshes:!!pairPlayers.a&&layers.mesh,bones:!!pairPlayers.a&&layers.bones},
  ready:transport.ready,seeking:transport.seeking||!!live.persistence?.restoring(),
  dirty:!!live.comments?.draft()||review.dirty,
  busy:review.saving||live.stripBusy||live.pairToolBusy()||!!live.persistence?.restoring(),
  feedbackEligible:!live.persistence?.restoring()&&transport.eligibility.feedback&&!!transport.feedbackTrace&&!pairCommentRefusal(),
  comparison:controlComparison(transport.eligibility),
  capabilities:{
   camera:both,referenceCamera:!!live.video&&live.video.readyState>=1,animation:false,time:transport.ready,
   playback:transport.ready&&transport.eligibility.playback,layers:{images:both,meshes:both,bones:both},
  },
 };
}

export function resolvePairCommentRefusal(
 live:PairContext,
 sideBuilds:Partial<Record<PairSide,PairSideBuildSnapshot>>,
):string|null {
 const otherKey:PairSide=live.editSide==='a'?'b':'a';
 const other=Object.hasOwn(sideBuilds,otherKey)?sideBuilds[otherKey]:undefined;
 if(live.appliedOnStage||other?.appliedOnStage)return PAIR_APPLIED_COMMENT_REFUSAL;
 if(other?.stripPending)return live.commentPreviewRefusal('Density strip candidate');
 return live.commentCaptureRefusal();
}

export function buildPairCommentPose(
 live:PairContext,
 mode:PairMode,
 view:'rig'|'a'|'b'|'reference',
):CommentPose|null {
 const source=live.pairData!,transport=live.pairTransport!;
 const trace=transport.feedbackTrace;
 if(view==='rig'||!trace)return null;
 const {el,layers,pairPlayers,pairAssets}=live.stage;
 const side:PairSide=view==='b'?'b':'a',camera=live.viewport.numericView().cameras[view],pane=el(view+'-viewport');
 if(!camera||pane.clientWidth<=0||pane.clientHeight<=0)return null;
 const frame=view==='reference'?null:transport.frame(side),index=frame??transport.decodedFrame(),renderer=pairPlayers[side]?.renderer;
 return {
  mode,
  capture:{
   pane,root:view==='reference'?undefined:el(side+'-root'),images:view==='reference'||layers.images,
   canvas:view!=='reference'&&renderer instanceof CanvasRenderer?renderer.canvas:undefined,
   backend:renderer instanceof CanvasRenderer?renderer.backendActive:renderer?.meshBackendActive??'canvas2d',
  },
  camera,frame:index===null?null:{index,basis:frame===null?'reference':'producer'},time:trace.reference,animation:source.animation,
  turn:live.turnPad?.snapshot()??null,sourceHash:source[side].sourceHash,
  modelHash:view==='reference'?null:source[side].reviewedSource.rig?.sha256??null,
  referenceHash:source.reference.sha256,referenceId:source.reference.sha256,rig:source[side].manifest.id,side,
  ...(view==='reference'?{media:live.video??undefined}:{posed:live.parts?.frame(side),assets:pairAssets[side]}),
 };
}
