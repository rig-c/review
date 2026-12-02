import {showRigDifference,rigDifferenceReason,createPartsViewportProvider} from './parts-viewport-provider.ts';
import {choosePreviousBuild,renderPreviousBuildLayout} from './previous-build-view.ts';
import {checkpointDifferenceReason,checkpointPairLabels,checkpointPairPrefix,type CheckpointPairMode} from './reference-pane.ts';
import {type SingleLayout,singleEligibility} from '../src/comparison-eligibility.ts';
import {selectedInspector} from './workspace-ui.ts';
import {tr,getLanguage,t} from './i18n.ts';
import {syncStageLayout,panelMake,bindLayerShortcuts,describeLayerToggles} from './view-controls.ts';
import {type CompareTrace} from '../src/compare-playhead.ts';
import {type RigStageContext} from './rig-stage-context.ts';
import {dragImpulse} from '../src/environment.ts';
import {CLICK_SLOP_PX} from './stage-pick.ts';
import {createRigViewportProvider,rigPanCarry} from './rig-viewport-provider.ts';
import {createViewportController,createViewportState,type CameraTarget,type ViewportState,type ViewportProvider} from './viewport-controller.ts';
import {type PairSide} from './pair-transport.ts';
import {type PoseBounds} from '@rig-c/play';

/** Exact existing single inspection pair; mounted before workspace binding. */
export const viewportPairMarkup="<section id=\"reference-pane\" class=\"stage-pane\" aria-label=\"Reference\"><span id=\"reference-label\" class=\"pane-label\">Reference</span><div id=\"reference-viewport\" class=\"viewport\"><div id=\"reference-content\" class=\"reference-content\"></div><div id=\"reference-empty\" class=\"empty\">No reference supplied.</div></div></section><section id=\"rig-pane\" class=\"stage-pane\" aria-label=\"Rig\"><span id=\"rig-label\" class=\"pane-label\">Generated rig · read only</span><div id=\"rig-viewport\" class=\"viewport\"><div id=\"rig-root\"></div><canvas id=\"rig-overlay\" class=\"rig-overlay\" aria-label=\"Actual rig mesh and bone overlay\"></canvas><div id=\"idle-handles\" class=\"idle-handles\" hidden aria-label=\"Chain amplitude handles\"></div><div id=\"rig-fields-stage\" class=\"rig-fields-stage\" hidden aria-label=\"Rig field handles\"></div><div id=\"rig-empty\" class=\"empty\">No compiled model supplied.</div></div></section>";
export const viewportPairPlaceholder="<!-- shared:viewport-pair -->";
export function expandViewportPair(html:string):string {return html.replace(viewportPairPlaceholder,viewportPairMarkup);}
const rigPaneIds=new Set(['rig-pane','rig-viewport','rig-root','rig-overlay','rig-label','rig-empty']);
/** Only pane-owned nodes get a side prefix. The editors move their singleton handles between panes. */
export function pairedViewportId(id:string,side:'a'|'b'):string {
 return rigPaneIds.has(id)?side+id.slice(3):id;
}
/** A caller-owned caption occupies the C5 line immediately below the main view. */
export function mountViewportPair(host:HTMLElement,options:{footer?:HTMLElement;ordered?:boolean}={}):void {host.innerHTML=viewportPairMarkup;
 if(options.ordered){
  const rig=host.querySelector<HTMLElement>('#rig-pane')!,other=rig.cloneNode(true) as HTMLElement;
  for(const id of ['idle-handles','rig-fields-stage'])other.querySelector('#'+id)?.remove();
  for(const [pane,side] of [[rig,'a'],[other,'b']] as const){
   for(const node of [pane,...pane.querySelectorAll<HTMLElement>('[id]')])node.id=pairedViewportId(node.id,side);
   pane.setAttribute('aria-labelledby',side+'-label');
   pane.querySelector('.viewport')!.setAttribute('tabindex','0');
  }
  host.append(other);host.dataset.editSide='a';
 }
 if(options.footer)host.after(options.footer);}

/** Route the shared gesture bindings to the rig that owns the tools. */
export function activeViewportElement<T extends HTMLElement>(
 side:()=> 'a'|'b',suffix:string,find:(id:string)=>T,
):T {
 const nodes={a:find('a-'+suffix),b:find('b-'+suffix)};
 const listeners=new Map<EventListenerOrEventListenerObject,Record<'a'|'b',EventListener>>();
 return new Proxy({} as T,{
  get(_target,key){
   if(key==='addEventListener')return (type:string,listener:EventListenerOrEventListenerObject,options?:boolean|AddEventListenerOptions)=>{
    const on=(owner:'a'|'b')=>(event:Event)=>{
     if(owner!==side())return;
     if(typeof listener==='function')listener.call(nodes[owner],event);
     else listener.handleEvent(event);
    };
    const pair={a:on('a'),b:on('b')};listeners.set(listener,pair);
    for(const target of ['a','b'] as const)nodes[target].addEventListener(type,pair[target],options);
   };
   if(key==='removeEventListener')return (type:string,listener:EventListenerOrEventListenerObject,options?:boolean|EventListenerOptions)=>{
    const pair=listeners.get(listener);if(!pair)return;
    for(const target of ['a','b'] as const)nodes[target].removeEventListener(type,pair[target],options);
   };
   const node=nodes[side()],value=Reflect.get(node,key,node);
   return typeof value==='function'?value.bind(node):value;
  },
  set(_target,key,value){const node=nodes[side()];return Reflect.set(node,key,value,node);},
 });
}

export function setView(stage:RigStageContext, value: SingleLayout): void {stage.leavePreviousBuild();stage.view=value;renderLayout(stage);}

export async function chooseInspectionView(stage:RigStageContext, id:string):Promise<void> {
 if(stage.checkpointPair){
  if(id.startsWith(checkpointPairPrefix)){
   const pair=stage.host?.selectCheckpointPair?.(id.slice(checkpointPairPrefix.length));
   if(pair)await stage.syncCheckpointPair(false,stage.checkpointPair.requestedMode);
  }else await stage.showCheckpointPair(id as CheckpointPairMode);
  return;
 }
 if(stage.activeInterviewImages){const image=stage.activeInterviewImages[Number(id.replace('interview-image-',''))];if(id.startsWith('interview-image-')&&image){stage.activeInterviewImage=image;void stage.showReference('',image);}return;}
 if(id==='previous-version'){await choosePreviousBuild(stage);return;}
 stage.leavePreviousBuild();
 if(!stage.partsSubject){
  if(id==='difference'){
   showRigDifference(stage);
  }else{stage.leaveRigDifference();setView(stage, id as SingleLayout);}
  return;
 }
 const overlay=stage.screenDom.getElementById('parts-overlay') as HTMLInputElement;
 const subject=stage.partsSubject;
 if(!await subject.setComparison(id==='difference'?'difference':overlay.checked?'overlay':'part')||stage.partsSubject!==subject)return;
 if(id==='difference')overlay.checked=false;
 setView(stage, id==='difference'?'rig':id as SingleLayout);
}

export function layoutEligibility(stage:RigStageContext){return singleEligibility({rig:stage.rigInput,reference:stage.referenceInput,requested:stage.view});}

/** Unavailable layouts stay visible but disabled with their named reason; no placeholder pane stands in for a missing input. */
export function renderLayout(stage:RigStageContext):void {
 if(stage.paired){renderOrderedLayout(stage);return;}
 stage.el('play').hidden=selectedInspector(stage.screenDom)!=='playback';
 if(stage.checkpointPair){
  const {mode,pair}=stage.checkpointPair;
  stage.effectiveView=mode==='compare'?'compare':'reference';
  stage.el('reference-pane').hidden=false;stage.el('rig-pane').hidden=mode!=='compare';
  stage.controls.setMode(mode);stage.controls.setDisabled('difference',checkpointDifferenceReason(pair));
  stage.text('layout-state',checkpointPairLabels[mode]);
  stage.fitCamera();return;
 }
 if(stage.controls.viewModeIds.includes('previous-version')&&renderPreviousBuildLayout(stage))return;
 if(stage.rigDifference&&(rigDifferenceReason(stage)||stage.rigDifference.assets!==stage.assets||stage.rigDifference.painting!==stage.el('reference-content').querySelector('img')))stage.leaveRigDifference();
 const state=layoutEligibility(stage);stage.effectiveView=state.effective;
 for(const id of stage.controls.viewModeIds)if(id!=='difference'&&id!=='previous-version')stage.controls.setDisabled(id,state.reasons[id as SingleLayout]??null);
 if(stage.activeInterviewImages)stage.controls.setMode('interview-image-'+stage.activeInterviewImages.indexOf(stage.activeInterviewImage!));
 else stage.controls.setMode(stage.rigDifference||stage.partsSubject?.comparison().mode==='difference'?'difference':state.effective,state.effective??state.requested);
 if(stage.partsSubject){
  const previousAvailable=stage.partsSubject.previousDraftAvailable(),comparison=stage.partsSubject.comparison();
  const available=stage.partsSubject.differenceAvailable()&&stage.rigInput.state==='loaded'&&(previousAvailable||stage.referenceInput.state==='loaded');
  stage.controls.setDisabled('difference',available?null:tr('PARTS_DIFFERENCE_UNAVAILABLE: missing painting_in_rig declaration or painting_in_rig.json sidecar and its bound operand.'));
  if(comparison.mode==='difference')stage.controls.setMode('difference');
  const operand=stage.screenRoot.querySelector<HTMLSelectElement>('#parts-difference-operand');
  if(operand){
   operand.parentElement!.hidden=!!stage.activeInterviewImages||!previousAvailable||comparison.mode!=='difference';
   operand.value=comparison.mode==='difference'?comparison.operand??'painting':'painting';
   operand.title=operand.selectedOptions[0]?.title??'';
  }
 }
 if(!stage.partsSubject){stage.controls.setDisabled('difference',tr(rigDifferenceReason(stage)??'')||null);if(stage.rigDifference)stage.controls.setMode('difference');}
 stage.el('reference-pane').hidden=state.effective!=='compare'&&state.effective!=='reference';stage.el('rig-pane').hidden=state.effective!=='compare'&&state.effective!=='rig';
 const shown={compare:'Side by side',reference:'Reference only',rig:'Rig only'};
 stage.text('layout-state',state.effective===null?`No input rendered · ${state.reasons.compare??''}`:state.effective===state.requested?shown[state.effective]:`${shown[state.effective]} · ${shown[state.requested]} unavailable: ${state.reasons[state.requested]??''}`);
 stage.fitCamera();
}

export function movePairHandles(stage:RigStageContext):void {
 const viewport=stage.el('rig-viewport');
 for(const selector of ['#idle-handles','#rig-fields-stage','.animation-stage-picks']) {
  const node=stage.screenRoot.querySelector(selector);
  if(node&&node.parentElement!==viewport)viewport.append(node);
 }
}

export function bindPairFocus(stage:RigStageContext):void {
 for(const side of ['a','b'] as const){
  const pane=stage.el(side+'-pane');
  const activate=()=>{if(stage.isActive()){stage.setEditSide(side);stage.viewport.activateCamera(side);}};
  pane.addEventListener('focusin',activate,{capture:true,signal:stage.lifecycle.signal});
  pane.addEventListener('pointerdown',event=>{
   if(!stage.comments?.active()&&stage.pairGesture===null){activate();if(stage.editSide===side)stage.pairGesture=event.pointerId;}
  },{capture:true,signal:stage.lifecycle.signal});
 }
 const end=(event:PointerEvent)=>{if(stage.isActive()&&event.pointerId===stage.pairGesture)queueMicrotask(()=>{stage.pairGesture=null;});};
 for(const name of ['pointerup','pointercancel','lostpointercapture'] as const){
  window.addEventListener(name,end,{capture:true,signal:stage.lifecycle.signal});
 }
}

export function renderOrderedLayout(stage:RigStageContext):void {
 const state=stage.pairTransport?.eligibility,effective=state?.effective??null,layout=stage.el('stage-layout');
 for(const target of ['reference','a','b'] as const)stage.el(target+'-pane').hidden=!!state&&effective!=='compare'&&effective!==target;
 layout.dataset.panes=effective&&effective!=='compare'?'1':'3';
 layout.dataset.workspaceMode=stage.pairMode();
 stage.controls.setMode(effective==='compare'?'compare':null);
 stage.controls.setDisabled('compare',state?.reasons.compare??null);
 syncStageLayout(layout);stage.fitCamera();
}

export function pairPaneLabels(stage:RigStageContext, trace:CompareTrace|null):void {
 if(!stage.pairData)return;
 const reference=stage.el('reference-label');reference.translate=false;
 reference.textContent=stage.pairData.reference.name+(trace?` · ${trace.reference.toFixed(3)} s`:'');
 const inspectionWord=getLanguage()==='ko'?t('Inspection'):'inspect';
 for(const side of ['a','b'] as const){
  const label=stage.el(side+'-label'),frame=stage.pairTransport?.frame(side)??null;
  if(!label.firstElementChild){
   // The full tooltip mirrors the pane label. Translate only the inspection word.
   label.setAttribute('translate','no');
   label.replaceChildren(panelMake('span',{},stage.pairData[side].manifest.title),panelMake('span',{},panelMake('span'),panelMake('span')));
  }
  const detail=label.lastElementChild as HTMLSpanElement;
  detail.hidden=!trace;
  const inspect=detail.firstElementChild!,suffix=detail.lastElementChild!;
  const word=trace?` · ${inspectionWord}`:'',position=trace?` · F${frame??'—'} · ${trace[side].toFixed(3)} s`:'';
  if(inspect.textContent!==word)inspect.textContent=word;
  if(suffix.textContent!==position)suffix.textContent=position;
  const title=label.textContent??'';if(label.title!==title)label.title=title;
 }
}

export function bindRigNavigation(stage:RigStageContext):void {
  const carry=stage.paired?(target:CameraTarget)=>target==='reference'?undefined:{threshold:CLICK_SLOP_PX,move:(dx:number,dy:number)=>{
   for(const side of ['a','b'] as const){const impulse=dragImpulse(dx,dy,stage.pairScales[side]);if(impulse)stage.pairPlayers[side]?.moved(impulse);}
  }}:rigPanCarry({player:()=>stage.player},stage.viewport.state,()=>stage.drawnSceneCamera?.frame.zoom??1);
  stage.viewDisposers.push(stage.viewport.bindNavigation(carry,panOnly=>stage.isActive()&&(!stage.comments?.active()||!!panOnly)));
  for(const [id,key] of [['layer-images','images'],['layer-mesh','mesh'],['layer-bones','bones']] as const)stage.input(id).onchange=()=>{stage.layers[key]=stage.input(id).checked;stage.redrawOverlay(false);};
  stage.viewDisposers.push(bindLayerShortcuts(stage.shortcutDom));describeLayerToggles(stage.screenDom,stage.el('layer-state').textContent??'');
}

export function mountRigStagePanes(el:RigStageContext['el'], paired:boolean, editSide:()=>PairSide) {
 mountViewportPair(el('stage-layout'),{ordered:paired});
 const toolPane=(suffix:'pane'|'viewport'|'overlay')=>activeViewportElement(editSide,suffix,el);
 const editPane=paired?toolPane('pane'):el('rig-pane');
 const editViewport=paired?toolPane('viewport'):el('rig-viewport');
 const editCanvas=paired?toolPane('overlay') as HTMLCanvasElement:el<HTMLCanvasElement>('rig-overlay');
 const viewportState=createViewportState();
 const video=paired?panelMake('video',{id:'reference-video',preload:'auto',playsInline:true,muted:true}):null;
 if(paired){
  viewportState.activeCamera='a';
  viewportState.cameras={reference:{zoom:1,center:null},a:{zoom:1,center:null},b:{zoom:1,center:null}};
 }
 const partsCanvas=document.createElement('canvas'),partsReference=document.createElement('canvas');
 partsCanvas.width=partsCanvas.height=partsReference.width=partsReference.height=0;
 return {editPane,editViewport,editCanvas,viewportState,video,partsCanvas,partsReference};
}

export function bindRigStageViewport(stage:RigStageContext, viewportState:ViewportState,
 partsReference:HTMLCanvasElement, rigFraming:()=>PoseBounds|null, detached?:{detached:()=>boolean;coordinates:()=>HTMLElement|null}) {
 const {el, message, partsCanvas, paired}=stage;
 const pairPanes=paired?(['a','b'] as const).map(target=>({target,
  viewport:el(target+'-viewport'),pane:el(target+'-pane'),root:el(target+'-root'),
  fallback:target==='a'?'b' as const:'a' as const,player:()=>stage.pairPlayers[target]??null,assets:()=>stage.pairAssets[target]??null,
  drawnGeneration:()=>stage.parts?.frame(target)?.generation??stage.pairPlayers[target]?.generation,
  scale:(scale:number)=>{stage.pairScales[target]=scale;if(target===stage.editSide)viewportState.rigScale=scale;},
 })):undefined;
 function pictureSize(target:CameraTarget) {
  const size=stage.referenceSize;
  return target==='reference'&&size?{w:size.width,h:size.height}:null;
 }
 const rigRaster={el,canvas:partsCanvas,message,reference:()=>null,
  frameSize:(target:CameraTarget)=>{
   const checkpoint=stage.checkpointPair;
   if(checkpoint){
    if(target==='rig'&&checkpoint.mode!=='compare')return null;
    const {image}=target==='rig'||checkpoint.mode==='after'||checkpoint.mode==='difference'?checkpoint.pair.after:checkpoint.pair.before;
    return {w:image.naturalWidth,h:image.naturalHeight};
   }
   if(stage.activeInterviewImage)return pictureSize(target);
   return {w:partsCanvas.width,h:partsCanvas.height};
  },
  active:()=>!!stage.checkpointPair||!!stage.rigDifference||!!stage.activeInterviewImage,
  pairedRig:()=>stage.previousBuildView?.pane()??null};
 function partsProvider() {
  partsCanvas.id='parts-canvas';el('rig-root').append(partsCanvas);el('reference-content').append(partsReference);
  return createPartsViewportProvider({el,canvas:partsCanvas,message,reference:()=>partsReference.width>0?partsReference:null,
   frameSize:target=>target==='reference'&&stage.activeInterviewImage&&stage.referenceSize?pictureSize(target):stage.partsSubject?.frameSize(target)??null},viewportState);
 }
 const rigProvider=()=>createRigViewportProvider({
  fitLabel:'Fit',framingBox:rigFraming,el,player:()=>stage.player,assets:()=>stage.assets,
  referenceSize:()=>stage.referenceSize,view:()=>stage.view,referenceGeneration:()=>stage.referenceGeneration,
  parts:()=>stage.parts,text:stage.text,message,redrawOverlay:stage.redrawOverlay,raster:rigRaster,pairedRig:rigRaster.pairedRig,
  ...(paired?{panes:pairPanes,rigMargins:{x:22,y:38},referenceTransform:{content:stage.video!,mode:'relative'},pinch:false,dimensionVisibility:true,
   cameraControls:{targetLabel:(target:CameraTarget|null)=>target==='reference'?'Reference':target?.toUpperCase()??'A',coordinatesId:null},
   fitMessage:selected=>{
    const side=stage.pairData?.[stage.editSide];
    const suffix=stage.pairMode()==='compare'||!side?'':` on Build ${stage.editSide.toUpperCase()} (${side.manifest.title})`;
    return selected?`Selected slot fitted${suffix}.`:`View fitted${suffix}.`;
   },
   layoutKey:()=>['reference','a','b'].map(target=>{const v=el(target+'-viewport');return v.clientWidth+':'+v.clientHeight;}).join('|')+JSON.stringify(stage.referenceSize),
   selection:(target:CameraTarget)=>{const selected=stage.parts?.value()?.side===target;return {selected,bounds:selected?stage.parts?.bounds()??null:null};},
  }:{}),
 },viewportState);
 let provider:ViewportProvider=stage.partsOnly?partsProvider():rigProvider();
 // The first publication selects the existing provider without replacing the empty viewport.
 const viewport=createViewportController(new Proxy(provider,{get:(_target,key)=>{
  const value=Reflect.get(provider,key,provider);return typeof value==='function'?value.bind(provider):value;
 }}),viewportState,detached);
 if('bindAuthoredFraming' in provider&&typeof provider.bindAuthoredFraming==='function')
  provider.bindAuthoredFraming({output:()=>stage.selectedSceneCamera()?.output??null,projection:()=>stage.heldSceneCamera()?.projection??null});
 return {viewport,installPartsProvider:()=>{provider=partsProvider();},
  rigFramingBox:()=>rigRaster.active()?undefined:provider.geometry('rig')?.box};
}
