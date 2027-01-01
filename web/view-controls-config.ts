export function idleAvailable(names:readonly string[],selected:string):boolean {return selected==='idle'&&names.includes('idle');}
export function initialIdleAnimation(names:readonly string[],fallback:string|null,explicit:boolean):string|null {return !explicit&&names.includes('idle')?'idle':fallback;}
/** An automatic idle-at-start checkpoint is preview context, not a manual hold. */
export function automaticIdlePreview(names:readonly string[],selected:string,checkpoint:{animation?:string;time?:number;axis?:unknown}|undefined,explicitCheckpoint:boolean):boolean {
 return idleAvailable(names,selected)&&!explicitCheckpoint&&(!checkpoint||(checkpoint.animation==='idle'&&(checkpoint.time??0)===0&&!checkpoint.axis));
}
/** Whether opening the page may start the idle preview. A restored inspection keeps its paused frame in the
 * standalone review; a job rig subject (#709) keeps idle looping, because the restored frame there is only the
 * previous visit's view, not a frame the reviewer chose for this decision. */
export function idlePreviewOnOpen(restored:boolean,hosted:boolean):boolean {return hosted||!restored;}
/** Whether a restored inspection keeps its saved camera. The standalone review restores it always; a job rig subject
 * (#709) opens at Fit, because the saved camera belongs to the previous visit's window size. A view link followed after
 * opening still restores its camera in both. */
export function bookmarkCameraKept(opening:boolean,hosted:boolean):boolean {return !(opening&&hosted);}

/** Finite composition: target rig; compare/Parts/job compatibility expires at steps 3/2/5. */
export interface ViewSwitchMode {
 id:string;labelKey:string;pressed:boolean;hidden?:boolean;
 /** Producer text kept verbatim after the localized label. */
 labelSuffix?:string;
 /** Localized explanation shown on the disabled choice. */
 disabledReason?:string;
}
export interface ViewSwitchGroup {modes:readonly ViewSwitchMode[];hidden?:boolean;keepSummary?:boolean}
export interface ViewSwitchConfig {
 groups:readonly ViewSwitchGroup[];
 currentMode:string;
 /** Reserve the widest localized label among the modes that can name the summary. */
 reserveSummaryWidth?:boolean;
 disabled?:boolean;
 onChange?:(id:string)=>void;
}
/** The existing rig menu's single definition; layout ids and visible labels remain unchanged. */
export function inspectionViewSwitch(onChange?:((id:string)=>void),partsSetup=false,previousBuild=false):ViewSwitchConfig {
 return {currentMode:'compare',onChange,groups:[{modes:[
  {id:'compare',labelKey:'Side by side',pressed:true},
  ...(previousBuild?[{id:'previous-version',labelKey:'Previous version',pressed:false}]:[]),
  {id:'reference',labelKey:'Reference',pressed:false},
  {id:'rig',labelKey:'Rig',pressed:false},
  ...(partsSetup?[{id:'difference',labelKey:'Difference',pressed:false}]:[]),
 ]}]};
}
