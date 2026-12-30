import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {AnimationView} from './animation-panel-view.ts';
import {MAX_ANIMATION_OPS,type AnimationSourceOp} from '../src/animation-ops.ts';
import {actionButton as button} from './view-controls.ts';

type View=Pick<AnimationView,'animation'|'isBusy'|'options'|'source'|'zoom'>;
type Actions=Pick<AnimationInspectionPanel,'undoOp'|'clearPending'|'resetEdits'|'show'|'setZoom'|'setStagePoseMode'|'stagePoseMode'|'ops'|'gateInfo'|'hasUnappliedPreview'>;

export class AnimationDock {
 constructor(private readonly panel:Actions,private readonly view:View,note:string){
  const {host}=view.options;
  host.classList.add('animation-inspection');
  host.innerHTML=`<div class="animation-dock-bar">
 <h3 class="animation-dock-title">Animation timeline &amp; inspection</h3>
 <div class="animation-view-buttons" aria-label="Animation inspection views"></div>
 <div class="animation-zoom-buttons" role="group" aria-label="Timeline horizontal zoom"></div>
 <div class="animation-pose-buttons" role="group" aria-label="Stage bone pose mode"></div>
 <div class="animation-editor-bar" data-animation-editor-bar>
  <div class="animation-editor-actions">
   <span class="animation-preview-badge" data-animation-preview-badge hidden>preview — Apply decides</span>
   <span class="animation-ops-summary" data-animation-ops-summary>0 pending ops</span>
   <button type="button" data-animation-undo-op disabled>Undo op</button>
   <button type="button" data-animation-clear-ops disabled>Discard pending</button>
   <button type="button" data-animation-apply disabled>Apply · Rebuild</button>
   <button type="button" data-animation-reset disabled>Reset</button>
  </div>
 </div>
</div>
<div class="animation-dock-status">
 <div class="animation-gate-banner hint" data-animation-gate></div>
 <p class="hint rebuild-drop-notice" data-rebuild-drop="animation" hidden></p>
 <p class="hint" data-animation-editor-status role="status"></p>
 <p class="hint" data-animation-apply-note></p>
 <p data-inspection-status class="hint"></p>
</div>
<section data-animation-pane="timeline" aria-label="Timeline"></section>
<section data-animation-pane="curve" aria-label="Stored curves" hidden>
 <div class="animation-curve-toolbar">
  <label>Channel <select data-curve-channel aria-label="Stored animation channel"></select></label>
  <label>Segment <select data-curve-segment aria-label="Curve segment"></select></label>
  <label>Curve <select data-curve-ease aria-label="Segment curve or easing"></select></label>
  <label>Time (s) <input data-curve-time type="number" min="0" step="any" aria-label="Exact inspection seconds"></label>
  <button data-curve-seek type="button">Inspect time</button>
  <span class="animation-curve-readonly hint" data-curve-readonly hidden></span>
  <output data-curve-readout aria-live="off"></output>
 </div>
 <svg data-curve-plot role="img" aria-label="Exact stored curve and control points" viewBox="0 0 800 230"></svg>
 <p class="hint">Stored curve and handles are exact. Runtime evaluation uses Play’s ten-piece Float32 interpolation; the cursor may sit off the cubic. Values are authored locals before constraints and previews.</p>
</section>
<section data-animation-pane="tree" aria-label="Bone tree" hidden></section>`;

  this.status=host.querySelector('[data-inspection-status]')!;
  this.gateBanner=host.querySelector('[data-animation-gate]')!;
  this.previewBadge=host.querySelector('[data-animation-preview-badge]')!;
  this.opsSummary=host.querySelector('[data-animation-ops-summary]')!;
  this.undoOpBtn=host.querySelector('[data-animation-undo-op]')!;
  this.clearOpsBtn=host.querySelector('[data-animation-clear-ops]')!;
  this.applyBtn=host.querySelector('[data-animation-apply]')!;
  this.resetBtn=host.querySelector('[data-animation-reset]')!;
  this.applyNote=host.querySelector('[data-animation-apply-note]')!;
  this.editorStatus=host.querySelector('[data-animation-editor-status]')!;
  this.applyNote.textContent=note;
  this.applyNote.title=note;
  this.undoOpBtn.onclick=()=>{this.panel.undoOp();};
  this.clearOpsBtn.onclick=()=>{this.panel.clearPending();};
  this.applyBtn.onclick=()=>{if(view.options.apply)void view.options.apply(this.panel.ops());};
  this.resetBtn.onclick=()=>{this.panel.resetEdits();if(view.options.reset)void view.options.reset();};

  for(const pane of host.querySelectorAll<HTMLElement>('[data-animation-pane]'))this.panes.set(pane.dataset.animationPane!,pane);
  const viewButtonsHost=host.querySelector('.animation-view-buttons')!;
  for(const [id,label]of [['timeline','Timeline'],['curve','Curves'],['tree','Bone tree']]){
   const b=button(label!,()=>this.panel.show(id!));
   b.dataset.animationView=id;
   viewButtonsHost.append(b);
   this.views.push(b);
  }
  const zoomHost=host.querySelector('.animation-zoom-buttons');
  if(zoomHost){
   for(const z of [1,2,4,8]){
    const zb=button(`${z}×`,()=>this.panel.setZoom(z));
    zb.dataset.animationZoom=String(z);
    zb.setAttribute('aria-pressed',String(z===view.zoom));
    zb.title=`Timeline horizontal zoom ${z}×`;
    zoomHost.append(zb);
    this.zoomButtons.push(zb);
   }
  }
  const poseHost=host.querySelector('.animation-pose-buttons');
  if(poseHost){
   for(const [mode,label,tip] of [
    ['rotate','Rotate','Drag bone handles on stage to rotate (hold Alt during drag to translate)'],
    ['translate','Move','Drag bone handles on stage to translate (hold Alt during drag to rotate)'],
   ] as const){
    const pb=button(label,()=>this.panel.setStagePoseMode(mode,true));
    pb.dataset.stagePoseMode=mode;
    pb.setAttribute('aria-pressed',String(mode===panel.stagePoseMode()));
    pb.title=tip;
    poseHost.append(pb);
    this.poseModeButtons.push(pb);
   }
  }
 }

 readonly panes=new Map<string,HTMLElement>();
 private views:HTMLButtonElement[]=[];
 readonly zoomButtons:HTMLButtonElement[]=[];
 readonly poseModeButtons:HTMLButtonElement[]=[];
 readonly status:HTMLElement;
 private gateBanner:HTMLElement;
 private previewBadge:HTMLElement;
 private opsSummary:HTMLElement;
 private undoOpBtn:HTMLButtonElement;
 private clearOpsBtn:HTMLButtonElement;
 private applyBtn:HTMLButtonElement;
 private resetBtn:HTMLButtonElement;
 private applyNote:HTMLElement;
 readonly editorStatus:HTMLElement;
 renderGateBanner(){
  this.gateBanner.hidden=!!this.view.options.hideGateBanner;
  const gate=this.panel.gateInfo();
  if(!this.view.animation){
   this.gateBanner.textContent='Select an animation clip to inspect or edit keys.';
   this.gateBanner.title=this.gateBanner.textContent;
   this.gateBanner.dataset.gateCode='NONE';
   this.gateBanner.dataset.editable='false';
   delete this.gateBanner.dataset.loading;
   return;
  }
  if(gate.code==='ANIMATION_SOURCE_LOADING'){
   this.gateBanner.textContent=gate.reason??'Reading the producer handoff…';
   this.gateBanner.title=this.gateBanner.textContent;
   this.gateBanner.dataset.gateCode='LOADING';
   this.gateBanner.dataset.editable='false';
   this.gateBanner.dataset.loading='true';
   return;
  }
  delete this.gateBanner.dataset.loading;
  this.gateBanner.dataset.gateCode=gate.code;
  this.gateBanner.dataset.editable=String(gate.editable);
  if(!gate.editable){
   this.gateBanner.textContent=`Read-only clip · ${gate.code}: ${gate.reason}`;
  }else{
   const srcPath=this.view.source?.path??'animations_from';
   const hashShort=this.view.source?.sha256?` (sha256 ${this.view.source.sha256.slice(0,12)}…)`:'';
   const notePart=gate.note?` · Note: ${gate.note}`:'';
   this.gateBanner.textContent=`Editable clip "${this.view.animation}" from ${srcPath}${hashShort}${notePart}`;
  }
  this.gateBanner.title=gate.code==='ANIMATION_IDLE_NOT_KEY_EDITABLE'
   ?'ANIMATION_IDLE_NOT_KEY_EDITABLE: Key editing requires a clip declared in motion.animations_from.'
   :this.gateBanner.textContent;
 }

 renderEditorBar(appliedOps:readonly AnimationSourceOp[]){
  const allOps=this.panel.ops();
  const hasPreview=this.panel.hasUnappliedPreview();
  const appliedCount=appliedOps.length;
  this.previewBadge.hidden=!hasPreview;
  if(hasPreview){
   const clips=[...new Set([...allOps,...appliedOps].map(o=>o.animation))];
   this.previewBadge.textContent=`preview — Apply decides (${allOps.length} op(s)${clips.length?` on ${clips.join(', ')}`:''})`;
  }
  if(allOps.length===0&&appliedCount===0){
   this.opsSummary.textContent=`0 pending ops (cap ${MAX_ANIMATION_OPS})`;
  }else if(hasPreview){
   this.opsSummary.textContent=`${allOps.length} cumulative op(s) pending${appliedCount?` (${appliedCount} applied on stage)`:''} · cap ${MAX_ANIMATION_OPS}`;
  }else{
   this.opsSummary.textContent=`${appliedCount} op(s) applied on stage · 0 unapplied`;
  }
  const gate=this.panel.gateInfo();
  this.undoOpBtn.disabled=this.view.isBusy||!gate.editable||allOps.length===0;
  this.clearOpsBtn.disabled=this.view.isBusy||!gate.editable||!hasPreview;
  this.applyBtn.disabled=this.view.isBusy||!gate.editable||!hasPreview||allOps.length===0||!this.view.source?.available;
  this.resetBtn.disabled=this.view.isBusy||!gate.editable||(allOps.length===0&&appliedCount===0);
 }

 show(view:string){for(const [id,pane]of this.panes)pane.hidden=id!==view;for(const b of this.views)b.setAttribute('aria-pressed',String(b.dataset.animationView===view));}
}
