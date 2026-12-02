/**
 * Apply · Rebuild, page side (#99): the chest editor's rows become the producer's region entries, one typed request
 * goes to `/api/rebuild`, the job's lines stream back by polling, and the applied state is recorded. The client formats
 * the applied history for the page; the server owns every path and the producer's flags.
 */
import {setSourceText,sourceTextContent} from './i18n.ts';
import {bustLandmarkFields,type ChestEditor} from './chest-editor.ts';
import {ellipsePolygon,fitChestEllipse,CHEST_ELLIPSE_MIN_POINTS} from '../src/chest-regions.ts';
import {deriveBust,parseBustSpec,type BustSpec} from '../src/chest-landmarks.ts';
import {CONFIG_PATCH_SCHEMA,type ConfigPatch,type PatchCmd,type PatchOp} from '../src/config-patch.ts';
import {APPLIED_ANIMATION_SCHEMA,APPLIED_DELTA_SCHEMA,APPLIED_PATCH_SCHEMA,APPLIED_RETARGET_SCHEMA,filesDiffText,type AppliedAnimation,type AppliedAssembled,type AppliedDelta,type AppliedPatch,type AppliedRetarget,type CheckSummary,type FilesDiff} from '../src/applied-context.ts';
import {appliedBuildOwner,appliedPanelOps,reconcilePanelStatuses,recordBlock,staleReadouts,type AppliedPatchPanel,type RebuildPanelKind,type RestoredPanelOutcome} from '../src/applied-blocks.ts';
import {meshApplyOutcome,meshMode,triangleAgreement,type MeshEntry} from '../src/mesh-entry.ts';
import type {AnimationSourceOp} from '../src/animation-ops.ts';
import type {MotionSummary,RetargetFlags,RetargetLine,RetargetRecord} from '../src/retarget.ts';
export type {ConfigPatch,PatchOp,AppliedPatch,AppliedDelta,AppliedRetarget,AppliedAnimation,AnimationSourceOp,CheckSummary,BustSpec};
import {chestContourFields,chestRegionFields,chestRegionRows,chestRowId,type ChestFieldReader} from './chest-regions-tool.ts';
import {readoutRows,type InspectedCheckView} from '../src/physics-tuning.ts';
import {IDLE_READOUT_BARS} from '../src/idle-tracks.ts';
import {assertRigFieldOps,RIG_FIELDS_READOUT_BARS} from '../src/rig-fields.ts';
import type {StageWorld,WorldExport} from './environment-world.ts';
import type {DensityStripViewLike} from './density-strip-panel.ts';
import {samplesClock,type StageClock} from '../src/frame-clock.ts';
import {worstLine,type ReadingsRequest} from '../src/readings.ts';
import type {RequirementsCatalogView,RequirementsPanel} from './requirements-panel.ts';
import type {ReadingsJobView,ReadingsRefusal} from './readings-panel.ts';
import type {AnimationInspectionPanel} from './animation-inspection.ts';
import type {BonesPanel} from './bones-panel.ts';
import type {ClothPanel} from './cloth-panel.ts';
import type {CutsPanel} from './cuts-panel.ts';
import type {IdlePanel} from './idle-panel.ts';
import type {MeshEditor} from './mesh-editor.ts';
import type {MeshPanel} from './mesh-panel.ts';
import type {PhysicsPanel} from './physics-panel.ts';
import type {RetargetPanel} from './retarget-panel.ts';
import type {RigFieldsPanel} from './rig-fields-panel.ts';

export type RegionEntry=
 |{name:string;shape:'circle';cx:number;cy:number;r:number;bone:string;spacing:number;band:number}
 |{name:string;bone:string;shape:'polygon';points:[number,number][];spacing:number;band:number};
/** The producer handoff (#101) as `/api/rebuild` reports it: paths relative to the package root, how it was found. */
export interface HandoffView {how:'declared'|'discovered';via:string;outside:boolean;config:{path:string;sha256:string};parts:string|null;rig:string|null;files:{path:string;sha256:string}[];missing:string[]}
export interface BaselineView {status:'running'|'reproduced'|'not-reproduced'|'refused'|'failed';firstDifference:string|null;hashes:{baseline:{rigJson:string|null;tree:string};inspected:{rigJson:string|null;tree:string}}|null;line:string;wallMs:number|null}
export interface RetargetStatusView {available:boolean;reason:string|null;producer:{package:string;version:string}|null;compiler:{package:string;version:string}|null;rig:string|null;sequences:{id:string;label:string;path:string;cleaned:boolean;frames:number;people:string[]}[];bones:string[];animations:string[]}
export type AnimationSourceView=import('../src/rebuild.ts').AnimationSourceStatus;
export interface DraftStatusView {id:string;kind:'draft-rig';at:string;producer:{name:string;version:string};editable:boolean;config:{path:string;sha256:string};config_inputs?:{path:string;sha256:string}[];parts:{path:string;files:{path:string;sha256:string}[]};files:{path:string;sha256:string}[]}
export interface RebuildStatusView {retarget?:RetargetStatusView;animations?:AnimationSourceView|null;available:boolean;viewOnly?:boolean;handoff:HandoffView|null;draft?:DraftStatusView|null;baseline:BaselineView|null;inputs:{config:string;parts:string|null;rig:string|null;configHash:string}|null;parts:{name:string;regions:unknown[]}[];contour:Record<string,Record<string,unknown>>;meshes?:Record<string,unknown>;constraints?:unknown[]|null;bones?:unknown[]|null;fields?:Record<string,unknown>|null;cuts?:{config:Record<string,unknown>;build:string|null}|null;inspectedCheck?:InspectedCheckView|null;idle?:import('../src/idle-tracks.ts').IdleStatus|null;cloth?:ClothStatusView|null;producer:{package:string;version:string}|null;compiler:{package:string;version:string}|null;reason:string|null}
/** #111: the cloth recipe form's status — the reader's tags, the recipes as written, each tag's parts and chains, the keypoints, the route and why Apply cannot run. */
export interface ClothStatusView {targets:string[];targetsRead:boolean;targetsReason?:string|null;recipes:Record<string,unknown>|null;tags:import('../src/cloth-recipe.ts').ClothTagView[];keypoints:{path:string;sha256:string}|null;route:'build'|'rig';reason:string|null}
export interface RebuildJobView {stageInputHash?:string;files?:FilesDiff|null;remesh?:import('../src/mesh-entry.ts').RemeshCounts|null;check?:CheckSummary|null;id:string;status:'running'|'built'|'refused'|'failed';reused:boolean;lines:string[];producerLine:string|null;hint?:string;exitCode:number|null;wallMs:{remesh:number|null;compile:number|null};build:{modelUrl:string;modelHash:string;files:Record<string,string>}|null;request:{part:string;regions:RegionEntry[];configHash:string;entrySha256:string;bust?:BustSpec};producer:{package:string;version:string};compiler:{package:string;version:string}}
export interface RebuildRefusal {status:'refused';error:string;producerLine:string|null}
/** #99 regions or #105 landmarks: exactly one of `regions` and `bust`. */
export type RebuildRequestBody={part:string;regions:RegionEntry[];configHash:string}|{part:string;bust:BustSpec;configHash:string};
/** What the draft keeps and the feedback context carries: the exact last applied inputs and the producer's line. */
export interface AppliedRecord {stageInputHash?:string;files?:FilesDiff|null;mesh?:{part:string;before:import('../src/mesh-entry.ts').MeshCounts;after:import('../src/mesh-entry.ts').MeshCounts};check?:CheckSummary|null;schema:'rig-review-applied/1';buildId:string;part:string;regions:RegionEntry[];bust?:BustSpec;configHash:string;entrySha256:string;producer:{package:string;version:string};compiler:{package:string;version:string};line:string|null;modelHash:string}

const number=(read:ChestFieldReader,id:string)=>{const raw=(read(id)?.value??'').trim();if(!raw)return null;const value=Number(raw);return Number.isFinite(value)?value:Number.NaN;};

/**
 * Rows with a centre x are designated; a row with equal semi-axes and no clip is the config's circle, else the 32-sample
 * polygon. With the config's seed (#315), a row whose fields still equal what the config seeded sends the config's own
 * polygon verbatim (an untouched Apply rebuilds the inspected rig), and a refused row left empty keeps its region as written.
 * #317: the regions the rows do not show (`seed.kept`) follow as written, in their config order; one that cannot be sent
 * back as written, a row left empty over such a region, or two regions of one name refuse Apply by name.
 */
export function designatedRegions(read:ChestFieldReader,seed:ChestSeed|null=null):{regions:RegionEntry[]}|{error:string} {
 const regions:RegionEntry[]=[];
 for(const row of chestRegionRows){
  const seeded=seed?.rows.find(r=>r.row===row);
  if(number(read,chestRowId(row,'cx'))===null){if(seeded?.refusal){if(seeded.unsendable)return {error:seeded.refusal};regions.push(seeded.region);}continue;}
  if(seeded&&!seeded.refusal&&seeded.region.shape==='polygon'&&chestRegionFields.every(f=>(read(chestRowId(row,f))?.value??'').trim()===(seeded.fields[chestRowId(row,f)]??''))){regions.push(seeded.region);continue;}
  const name=(read(chestRowId(row,'name'))?.value??'').trim(),bone=(read(chestRowId(row,'bone'))?.value??'').trim(),tag=`row ${row+1}`;
  if(!name)return {error:`REBUILD_REGION_INCOMPLETE: ${tag} name`};if(!bone)return {error:`REBUILD_REGION_INCOMPLETE: ${name} bone`};
  const values:Record<string,number|null>={};
  for(const field of ['cx','cy','ax','ay','spacing','band','clip'] as const){values[field]=number(read,chestRowId(row,field));if(Number.isNaN(values[field]))return {error:`REBUILD_REGION_INCOMPLETE: ${name} ${field}`};}
  for(const field of ['cy','ax','spacing','band'] as const)if(values[field]===null)return {error:`REBUILD_REGION_INCOMPLETE: ${name} ${field}`};
  const {cx,cy,ax,spacing,band,clip}=values as Record<string,number>,ay=values.ay??ax;
  if(ax===ay&&values.clip===null)regions.push({name,shape:'circle',cx,cy,r:ax,bone,spacing,band});
  else regions.push({name,bone,shape:'polygon',points:ellipsePolygon([cx,cy],[ax,ay],32,values.clip===null?undefined:clip),spacing,band});
 }
 if(!regions.length)return {error:'REBUILD_REGION_INCOMPLETE: no region has a centre'};
 for(const kept of seed?.kept??[]){if(kept.refusal)return {error:kept.refusal};keptRegions.add(kept.region);regions.push(kept.region);}
 const names=new Set<string>();for(const r of regions){if(names.has(r.name))return {error:`REBUILD_REGION_DUPLICATE: ${r.name} (two regions of the chest part carry this name)`};names.add(r.name);}
 return {regions};
}

/** #320: the config regions `designatedRegions` appended as kept (#317), by identity; they never name the part to rebuild. */
const keptRegions=new WeakSet<object>();
/** #314: the two circles the producer derives from a contour's `contour.bust`, or none when it states none or one the loader would refuse. */
function derivedBust(contour:unknown):readonly RegionEntry[] {
 const bust=contour&&typeof contour==='object'?(contour as Record<string,unknown>).bust:undefined;
 if(!bust||typeof bust!=='object')return [];
 try{return deriveBust(parseBustSpec(bust)).regions;}catch{return [];}
}
/** #314: a part's regions as the producer reads them: the regions it writes, then the two it derives from `contour.bust`. */
const producerRegions=(status:Partial<Pick<RebuildStatusView,'contour'>>,part:{name:string;regions:unknown[]}):readonly unknown[]=>[...part.regions,...derivedBust(status.contour?.[part.name]?.contour)];
/**
 * The contour part to rebuild: the one whose regions name the designated bones, else the only one, else none. A part's
 * regions are the producer's reading of them, so the circles derived from `contour.bust` count (#314). Only the rows
 * count on the designation side: a region carried back as kept (#317, #320) takes no part in the inference.
 */
export function pickPart(status:Pick<RebuildStatusView,'parts'>&Partial<Pick<RebuildStatusView,'contour'>>,regions:readonly RegionEntry[]):string|null {
 const bones=new Set(regions.filter(r=>!keptRegions.has(r)).map(r=>r.bone));
 const named=status.parts.filter(p=>producerRegions(status,p).some(r=>!!r&&typeof r==='object'&&bones.has(String((r as {bone?:unknown}).bone))));
 if(named.length===1)return named[0]!.name;
 return status.parts.length===1?status.parts[0]!.name:null;
}

/** The part a landmarks Apply rebuilds: the contour part whose entry already states `contour.bust`, else as for regions. */
export function pickBustPart(status:Pick<RebuildStatusView,'parts'|'contour'>,derived:readonly RegionEntry[]):string|null {
 const stated=status.parts.filter(p=>{const c=status.contour[p.name]?.contour;return !!c&&typeof c==='object'&&'bust' in (c as Record<string,unknown>);});
 return stated.length===1?stated[0]!.name:pickPart(status,derived);
}
/**
 * A landmarks Apply (#105): `{part, bust, configHash}`, or the line that refuses it before anything is sent — a point not
 * placed, or review's pre-check of the producer's `CONFIG_BUST_CLEARANCE` on the same numbers. Bone names are the
 * producer's to resolve (`CONFIG_NAME_RESOLVES` comes back verbatim).
 */
export function landmarksRequest(status:Pick<RebuildStatusView,'parts'|'contour'|'inputs'>,read:import('./chest-editor.ts').LandmarkRead):{body:RebuildRequestBody;part:string}|{error:string} {
 if('error' in read)return {error:read.error};
 if('missing' in read)return {error:`LANDMARKS_INCOMPLETE: place ${read.missing.join(', ')}`};
 if(read.derived.refusal)return {error:read.derived.refusal};
 if(!status.inputs)return {error:'REBUILD_STATUS_UNAVAILABLE'};
 const part=pickBustPart(status,read.derived.regions);
 if(!part)return {error:`REBUILD_PART_AMBIGUOUS: the config states ${status.parts.length} contour meshes and the landmark bones name none of them alone`};
 return {part,body:{part,bust:read.spec,configHash:status.inputs.configHash}};
}

/** #315: one config region as a chest row: its field values, the region as the producer reads it, or the refusal that names it. */
export interface ChestSeedRow {row:number;fields:Record<string,string>;region:RegionEntry;refusal:string|null;unsendable?:true}
/** #317: a config region beyond the editor's rows: sent back as written, or the refusal that names why it cannot be. */
export interface ChestKeptRegion {region:RegionEntry;refusal:string|null}
/** #315: what the config seeds the chest editor with: the chest part, its rows, every region refused by name, and (#317) the regions the rows do not show. */
export interface ChestSeed {part:string|null;rows:ChestSeedRow[];refusals:string[];kept:ChestKeptRegion[]}
const REGION_KEYS={circle:'band,bone,cx,cy,name,r,shape,spacing',polygon:'band,bone,name,points,shape,spacing'} as const;
/** #317: why a config region cannot go back to the producer as written (the server's key and shape rule), or null. */
function notSendable(value:unknown,index:number):string|null {
 const v=value as Record<string,unknown>,named=!!v&&typeof v==='object'&&typeof v.name==='string'&&v.name?v.name:`regions[${index}]`;
 if(!v||typeof v!=='object'||Array.isArray(v))return `CHEST_REGION_NOT_KEPT: ${named} (not an object; Apply would drop it)`;
 const shape=v.shape,keys=Object.keys(v).sort().join(',');
 if(shape!=='circle'&&shape!=='polygon')return `CHEST_REGION_NOT_KEPT: ${named} (shape ${JSON.stringify(shape??null)}; Apply sends back circle and polygon regions only)`;
 if(keys!==REGION_KEYS[shape])return `CHEST_REGION_NOT_KEPT: ${named} (${shape} with keys ${keys}; Apply sends back ${REGION_KEYS[shape]} only)`;
 return null;
}
const readable=(r:unknown)=>{const v=r as Record<string,unknown>;return !!v&&typeof v==='object'&&(v.shape==='circle'||(v.shape==='polygon'&&Array.isArray(v.points)&&fitChestEllipse(v.points as [number,number][]).ok));};
/**
 * The chest part (#315): the contour part stating `contour.bust` (#314: it names the chest in the producer's own words,
 * so another part's readable circles do not displace it), else the first with a region the editor can read (a circle or
 * an axis-aligned ellipse polygon), else the first with any region (whose polygons are then refused by name).
 */
function chestPart(status:Pick<RebuildStatusView,'parts'|'contour'>){
 const bust=(p:{name:string})=>{const c=status.contour[p.name]?.contour;return !!c&&typeof c==='object'&&'bust' in (c as Record<string,unknown>);};
 return status.parts.find(bust)??status.parts.find(p=>p.regions.some(readable))??status.parts.find(p=>p.regions.length);
}
/** The fields and kept-region seed must use the same explicit part as Stage 1's correction request. */
export function chestStatusForPart<T extends Pick<RebuildStatusView,'parts'|'contour'>>(status:T,part:string|null):T {
 return part?{...status,parts:status.parts.filter(p=>p.name===part),contour:Object.fromEntries(Object.entries(status.contour).filter(([name])=>name===part))}:status;
}
export function chestPartFields(status:Pick<RebuildStatusView,'parts'|'contour'>,part:string):{fields:Record<string,string>;mode:'circles'|'landmarks';seed:ChestSeed} {
 const scoped=chestStatusForPart(status,part),empty=()=>undefined,landmarks=seedLandmarks(scoped,empty);
 return {fields:{...(seedFields(scoped,empty)??{}),...(landmarks??{})},mode:landmarks?'landmarks':'circles',seed:chestSeed(scoped)};
}
/** The config's regions as chest rows (at most two), read by measurement, never by point count. Pure: Apply recomputes it. */
export function chestSeed(status:Pick<RebuildStatusView,'parts'|'contour'>):ChestSeed {
 const part=chestPart(status),entry=part?status.contour[part.name]:undefined;if(!part||!entry)return {part:null,rows:[],refusals:[],kept:[]};
 const contour=(entry.contour??{}) as Record<string,unknown>;
 // An invalid bust spec leaves the rows empty.
 const regions:readonly unknown[]=part.regions.length?part.regions:derivedBust(contour);
 const rows:ChestSeedRow[]=[];
 regions.slice(0,chestRegionRows.length).forEach((value,row)=>{
  const r=value as Record<string,unknown>,fields:Record<string,string>={},id=(f:typeof chestRegionFields[number])=>chestRowId(row,f);
  for(const [field,key] of [['name','name'],['bone','bone'],['spacing','spacing'],['band','band']] as const)if(r[key]!==undefined)fields[id(field)]=String(r[key]);
  if(r.shape==='circle'){
   for(const [field,key] of [['cx','cx'],['cy','cy'],['ax','r'],['ay','r']] as const)if(r[key]!==undefined)fields[id(field)]=String(r[key]);
   rows.push({row,fields,region:r as unknown as RegionEntry,refusal:null});return;
  }
  if(r.shape!=='polygon'||!Array.isArray(r.points)){rows.push({row,fields:{},region:value as RegionEntry,refusal:notSendable(value,row)??`CHEST_REGION_NOT_KEPT: ${String(r?.name??`regions[${row}]`)} (polygon without points)`,unsendable:true});return;}
  const points=r.points as [number,number][],region:RegionEntry={name:String(r.name),bone:String(r.bone),shape:'polygon',points,spacing:r.spacing as number,band:r.band as number};
  const fit=fitChestEllipse(points);
  if(!fit.ok){
   const name=String(r.name),count=points.length;
   const refusal=fit.points<CHEST_ELLIPSE_MIN_POINTS?`CHEST_REGION_NOT_ELLIPSE: ${name} (polygon, ${count} points, below the ${CHEST_ELLIPSE_MIN_POINTS} a fit needs)`
    :fit.maxOff===null?`CHEST_REGION_NOT_ELLIPSE: ${name} (polygon, ${count} points, no ellipse fits)`
    :`CHEST_REGION_NOT_ELLIPSE: ${name} (polygon, ${count} points, max off-ellipse ${fit.maxOff.toFixed(1)} px)`;
   rows.push({row,fields:{},region,refusal});return;
  }
  fields[id('cx')]=String(fit.cx);fields[id('cy')]=String(fit.cy);fields[id('ax')]=String(fit.ax);fields[id('ay')]=String(fit.ay);
  if(fit.clip!==undefined)fields[id('clip')]=String(fit.clip);
  rows.push({row,fields,region,refusal:null});
 });
 // #317: only regions the config writes are kept; regions derived from contour.bust are never sent back.
 const kept:ChestKeptRegion[]=regions===part.regions?regions.slice(chestRegionRows.length).map((value,i)=>({region:value as RegionEntry,refusal:notSendable(value,chestRegionRows.length+i)})):[];
 return {part:part.name,rows,refusals:[...rows,...kept].flatMap(r=>r.refusal?[r.refusal]:[]),kept};
}

/**
 * Field values that start the editor from the producer config: the chest part's circle and ellipse-polygon regions (at
 * most two rows, #315) and its contour numbers. Only for an untouched editor — `null` once any row has a centre. A
 * refused polygon leaves its row empty; `chestSeed(status).refusals` names it.
 */
export function seedFields(status:Pick<RebuildStatusView,'parts'|'contour'>,read:ChestFieldReader):Record<string,string>|null {
 if(chestRegionRows.some(row=>(read(chestRowId(row,'cx'))?.value??'').trim()))return null;
 const part=chestPart(status),entry=part?status.contour[part.name]:undefined;if(!part||!entry)return null;
 const out:Record<string,string>={},contour=(entry.contour??{}) as Record<string,unknown>;
 for(const row of chestSeed(status).rows)Object.assign(out,row.fields);
 for(const [key,id] of chestContourFields)if(typeof contour[key]==='number')out[id]=String(contour[key]);
 if(typeof contour.bridges==='boolean')out['chest-bridges']=String(contour.bridges);
 if(typeof entry.r==='number')out['chest-r']=String(entry.r);
 if(Array.isArray(entry.segments))out['chest-segments']=JSON.stringify(entry.segments);
 return Object.keys(out).length?out:null;
}

/**
 * Landmark field values (#105) from a config entry that already states `contour.bust`, for an untouched Landmarks mode
 * only (`null` once any landmark has a value). Absent alpha / clearance seed the producer's defaults.
 */
export function seedLandmarks(status:Pick<RebuildStatusView,'parts'|'contour'>,read:ChestFieldReader):Record<string,string>|null {
 if(['apex_r','apex_l','cleavage'].some(k=>(read(`lm-${k}-x`)?.value??'').trim()||(read(`lm-${k}-y`)?.value??'').trim()))return null;
 for(const p of status.parts){
  const bust=(status.contour[p.name]?.contour as Record<string,unknown>|undefined)?.bust as Record<string,unknown>|undefined;if(!bust||typeof bust!=='object')continue;
  const out=bustLandmarkFields(bust);
  return Object.keys(out).length?out:null;
 }
 return null;
}

export const appliedRecord=(job:RebuildJobView):AppliedRecord=>({schema:'rig-review-applied/1',...(job.stageInputHash?{stageInputHash:job.stageInputHash}:{}),...(job.files!==undefined?{files:job.files}:{}),...(job.remesh?{mesh:{part:job.remesh.part,before:job.remesh.before,after:job.remesh.after}}:{}),...(Object.hasOwn(job,'check')?{check:job.check}:{}),buildId:job.id,part:job.request.part,regions:job.request.regions,...(job.request.bust?{bust:job.request.bust}:{}),configHash:job.request.configHash,entrySha256:job.request.entrySha256,producer:job.producer,compiler:job.compiler,line:job.producerLine,modelHash:job.build!.modelHash});
export function parseApplied(text:string):AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation|null {try{const value=JSON.parse(text);return value?.schema==='rig-review-applied/1'||value?.schema===APPLIED_PATCH_SCHEMA||value?.schema===APPLIED_DELTA_SCHEMA||value?.schema===APPLIED_RETARGET_SCHEMA||value?.schema===APPLIED_ANIMATION_SCHEMA?value as AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation:null;}catch{return null;}}

/** A patch Apply's job (#102): the patch and its hash, the op/compile/check wall clocks, check's summary and the rig.json diff. */
/** #115: a build job's assemble readout (`AssembledView` in src/rebuild.ts). */
export type AssembledJobView=import('../src/rebuild.ts').AssembledView;
export interface PatchJobView {stageInputHash?:string;id:string;kind:'patch';op?:'rig'|'retune'|'remesh'|'build'|'cloth';assembled?:AssembledJobView;cloth?:import('../src/rebuild.ts').ClothJob;status:'running'|'built'|'refused'|'failed';reused:boolean;lines:string[];producerLine:string|null;hint?:string;exitCode:number|null;wallMs:{op:number|null;compile:number|null;check:number|null};check:CheckSummary|null;diff:{count:number;paths:string[]}|null;files?:FilesDiff|null;remesh?:import('../src/mesh-entry.ts').RemeshCounts&{modelTriangles:number|null}|null;build:{modelUrl:string;modelHash:string;files:Record<string,string>}|null;request:{patch:ConfigPatch;patchSha256:string;configHash:string};producer:{package:string;version:string};compiler:{package:string;version:string};environment?:{sha256:string;steps:number}}
/** #112: `environment` is the exported `rigc-environment/1` schedule Apply's check reads, when "Use for readings" is on. */
export interface PatchRequestBody {patch:ConfigPatch;environment?:import('../src/environment-schedule.ts').EnvironmentSchedule}
/** Edit Mesh's delta Apply (#135): `remesh --delta`, the per-file diff and the part's counts; remesh's own gate holds check. */
export interface DeltaJobView {stageInputHash?:string;check?:CheckSummary|null;id:string;kind:'delta';op:'remesh';status:'running'|'built'|'refused'|'failed';reused:boolean;lines:string[];producerLine:string|null;hint?:string;exitCode:number|null;wallMs:{op:number|null;compile:number|null};files:FilesDiff|null;remesh:import('../src/mesh-entry.ts').RemeshCounts&{modelTriangles:number|null}|null;build:{modelUrl:string;modelHash:string;files:Record<string,string>}|null;request:{part:string;delta:Record<string,unknown>;deltaSha256:string;configHash:string};producer:{package:string;version:string};compiler:{package:string;version:string}}
export const MESH_DELTA_APPLIED_SOURCE = 'MESH_DELTA_APPLIED_SOURCE: Edit Mesh starts from the inspected draft. Export the delta and rebuild the prior revision (including any Mesh Parameters patch) first.';
/** `{part, delta, configHash}`: the server owns every path and flag; the delta is the editor's export as it stands. */
export interface DeltaRequestBody {part:string;delta:import('../src/mesh-edit.ts').MeshEditDocument;configHash:string}
/** A retarget Apply's job (#114): clean, retarget, compile; every FAIL line of the step that refused, verbatim; the listed lines. */
export interface RetargetJobView {id:string;kind:'retarget';op:'retarget';status:'running'|'built'|'refused'|'failed';reused:boolean;lines:string[];producerLine:string|null;refusals:string[];exitCode:number|null;wallMs:{clean:number|null;retarget:number|null;compile:number|null};files:FilesDiff|null;motion:MotionSummary|null;readings:RetargetLine[];frameTimes?:number[]|null;build:{modelUrl:string;modelHash:string;files:Record<string,string>}|null;request:{record:RetargetRecord;recordSha256:string;configHash:string};producer:{package:string;version:string};compiler:{package:string;version:string}}
/** `{retarget: {sequence, map, flags, configHash}}`: a declared reference id, the map by content and typed flags — no path, no flag string. */
export interface RetargetRequestBody {retarget:{sequence:string;map:Record<string,unknown>;flags:RetargetFlags;configHash:string}}
/** What the draft keeps and `context.applied` carries for a retarget: the record, the producer's line, the motion summary, the diff and the lines. */
export const retargetAppliedRecord=(job:RetargetJobView):AppliedRetarget=>({schema:APPLIED_RETARGET_SCHEMA,buildId:job.id,retarget:JSON.parse(JSON.stringify(job.request.record)),recordSha256:job.request.recordSha256,configHash:job.request.configHash,producer:job.producer,compiler:job.compiler,line:job.producerLine,motion:JSON.parse(JSON.stringify(job.motion)),files:job.files,readings:job.readings.map(r=>({...r})),modelHash:job.build!.modelHash});
/** A retarget job's status line: built (wall clocks, the new animation, the diff) or the producer's line verbatim. */
export function retargetOutcomeLine(result:RetargetJobView|RebuildRefusal):{text:string;error:boolean} {
 if(!('id' in result))return {text:result.producerLine??result.error,error:true};
 if(result.status!=='built')return {text:result.producerLine??`REBUILD_FAILED: exit ${result.exitCode}`,error:true};
 const r=result.request.record,wall=result.reused?'reused the scratch build of this exact retarget':`${r.op.clean?`clean ${seconds(result.wallMs.clean)} + `:''}retarget ${seconds(result.wallMs.retarget)} + compile ${seconds(result.wallMs.compile)}`;
 const kept=result.motion?(result.motion.kept?'the rig\'s own animations unchanged':`changed: ${result.motion.changed.join(', ')}`):'';
 return {text:`Retargeted "${r.flags.animation}" from ${r.sequence.reference} with ${result.producer.package} ${result.producer.version} · ${wall} · ${kept} · ${result.files?filesDiffText(result.files):'no diff'} · Reset returns to the inspected build`,error:!!result.motion&&!result.motion.kept};
}
/** A keyed animation Apply's job (#235): spliced animations_from, `rig-parts rig`, compile, `rig-parts check`, per-file diff. */
export interface AnimationJobView {id:string;kind:'animation';op:'rig';status:'running'|'built'|'refused'|'failed';reused:boolean;lines:string[];producerLine:string|null;hint?:string;exitCode:number|null;wallMs:{op:number|null;compile:number|null;check:number|null};check:CheckSummary|null;files:FilesDiff|null;build:{modelUrl:string;modelHash:string;files:Record<string,string>}|null;request:{configHash:string;animationsFrom:{path:string;beforeSha256:string;afterSha256:string};ops:AnimationSourceOp[];opsSha256:string;args?:string[]};producer:{package:string;version:string};compiler:{package:string;version:string};environment?:{sha256:string;steps:number}}
export interface AnimationRequestBody {animation:{configHash:string;animationsFromHash:string;ops:AnimationSourceOp[];args?:string[]};environment?:import('../src/environment-schedule.ts').EnvironmentSchedule}
export const animationAppliedRecord=(job:AnimationJobView):AppliedAnimation=>({schema:APPLIED_ANIMATION_SCHEMA,buildId:job.id,configHash:job.request.configHash,animationsFrom:{...job.request.animationsFrom},ops:JSON.parse(JSON.stringify(job.request.ops)),opsSha256:job.request.opsSha256,args:[...(job.request.args??[])],producer:job.producer,compiler:job.compiler,line:job.producerLine,check:job.check,files:job.files,modelHash:job.build!.modelHash,...(job.environment?{environment:{...job.environment}}:{})});
export function animationOutcomeLine(result:AnimationJobView|RebuildRefusal):{text:string;error:boolean} {
 if(!('id' in result))return {text:result.producerLine??result.error,error:true};
 if(result.status!=='built')return {text:refusedText(result),error:true};
 const check=result.check?(result.check.pass===null?`check refused: ${result.check.line??`exit ${result.check.exitCode}`}`:`check ${result.check.pass?'PASS':'FAIL'}`):'check not run';
 const wall=result.reused?'reused':`rig ${seconds(result.wallMs.op)} + compile ${seconds(result.wallMs.compile)} + check ${seconds(result.wallMs.check)}`;
 const anims=[...new Set(result.request.ops.map(o=>o.animation))];
 const env=result.environment?` under the exported world (${result.environment.steps} step(s), sha256 ${result.environment.sha256.slice(0,16)})`:'';
 const diff=result.files?(()=>{
  const changed=result.files.documents.filter(d=>d.count>0);
  const docs=changed.length?changed.map(d=>`${d.file} Δ${d.count}`).join(', '):'documents unchanged';
  const imgs=result.files.images.changed>0?`, ${result.files.images.changed} image(s) changed`:'';
  return `${docs}${imgs}`;
 })():'no diff';
 return {text:`Applied ${result.request.opsSha256.slice(0,12)}… (${result.request.ops.length} op(s) on ${anims.join(', ')}) with ${result.producer.package} ${result.producer.version} · ${wall} · ${check}${env} · ${diff}`,error:!!result.check&&result.check.pass!==true};
}
export type AnyJobView=RebuildJobView|PatchJobView|DeltaJobView|RetargetJobView|AnimationJobView;
export const isPatchJob=(job:AnyJobView):job is PatchJobView=>(job as PatchJobView).kind==='patch';

export interface RebuildDeps<B=RebuildRequestBody|PatchRequestBody,J extends AnyJobView=AnyJobView> {post:(body:B)=>Promise<J|RebuildRefusal>;get:(id:string)=>Promise<J>;onLine:(line:string,index:number)=>void;sleep:(ms:number)=>Promise<void>;intervalMs?:number}
/** One Apply: post, then poll until the job leaves `running`, handing every new line over once, in order. */
export async function runRebuild<B,J extends AnyJobView>(body:B,deps:RebuildDeps<B,J>):Promise<J|RebuildRefusal> {
 const job=await deps.post(body);
 return 'id' in job?followRebuild(job,deps):job;
}
async function followRebuild<J extends AnyJobView>(job:J,deps:Omit<RebuildDeps<unknown,J>,'post'>,showLines?:()=>boolean):Promise<J> {
 let seen=0;const deliver=(lines:string[])=>{for(;seen<lines.length;seen++)deps.onLine(lines[seen]!,seen);};
 if(!showLines)deliver(job.lines);
 while(job.status==='running'){
  await deps.sleep(deps.intervalMs??700);
  job=await deps.get(job.id);
  if(!showLines||showLines())deliver(job.lines);
 }
 return job;
}

interface JobApi {path:string;api:<T>(path:string,init?:RequestInit)=>Promise<T>;sleep?:(ms:number)=>Promise<void>}
const wait=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export const jsonPost=(body:unknown):RequestInit=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const stripResponseStatus=(error:unknown)=>(error instanceof Error?error.message:String(error)).replace(/^\d+: /,'');
export function refusalBodyText(text:string):string {
 try{return (JSON.parse(text) as {error?:string}).error??text;}catch{return text;}
}
export const requestRefusalText=(error:unknown):string=>refusalBodyText(stripResponseStatus(error));
/** Run an Apply against the selected rebuild endpoint and resolve its outcome before the caller updates the stage. */
export async function runRebuildApply<B,J extends AnyJobView>(body:B,options:JobApi&{
 onLine:RebuildDeps<B,J>['onLine'];
 formatOutcome:(result:J|RebuildRefusal)=>{text:string;error:boolean};
}) {
 const {path,api,onLine,formatOutcome,sleep=wait}=options;
 const result=await runRebuild<B,J>(body,{
  post:value=>api<J|RebuildRefusal>(path,jsonPost(value)),
  get:id=>api<J>(`${path}/${id}`),
  onLine,sleep,
 });
 const outcome=formatOutcome(result),next=stageModel(result,{url:'',hash:''});
 return {result,outcome,next:next.id!==null&&'id' in result?{job:result,id:next.id,url:next.url,hash:next.hash}:null};
}

/**
 * A patch from the config the status read: `config_sha256` is the handoff config's hash and the producer is the
 * installed one, so an edit card only states its ops and the op. Null when Apply cannot run here.
 */
export function makePatch(status:Pick<RebuildStatusView,'inputs'|'producer'>,ops:PatchOp[],op:{cmd:PatchCmd;args?:string[]}={cmd:'rig'}):ConfigPatch|null {
 if(!status.inputs||!status.producer)return null;
 return {schema:CONFIG_PATCH_SCHEMA,config_sha256:status.inputs.configHash,ops:ops.map(o=>({...o})),producer:{name:status.producer.package,version:status.producer.version},op:{cmd:op.cmd,args:[...(op.args??[])]}};
}
/** What the draft keeps and `context.applied` carries for a patch: the patch, its hash, the producer's line and check's summary. */
export const patchAppliedRecord=(job:PatchJobView):AppliedPatch=>({schema:APPLIED_PATCH_SCHEMA,...(job.stageInputHash?{stageInputHash:job.stageInputHash}:{}),buildId:job.id,patch:job.request.patch,patchSha256:job.request.patchSha256,configHash:job.request.configHash,producer:job.producer,compiler:job.compiler,line:job.producerLine,check:job.check,diff:job.diff,...(job.files?{files:job.files}:{}),modelHash:job.build!.modelHash,...(job.op?{op:job.op}:{}),...(job.remesh?{mesh:{part:job.remesh.part,before:{...job.remesh.before},after:{...job.remesh.after}}}:{}),...(job.op==='cloth'&&job.cloth?{cloth:{route:job.cloth.route,keypoints:{...job.cloth.inputs.keypoints},written:{count:job.cloth.written?.count??0,paths:[...(job.cloth.written?.paths??[])]}}}:{}),...(job.op==='build'||(job.op==='cloth'&&job.cloth?.route==='build')?{assembled:assembledRecord(job)}:{}),...(job.environment?{environment:{...job.environment}}:{})});
/** #115: what a build Apply records: the build's own wall clock, the recomposite figures, the parts it changed and its `seam pair` lines. */
export function assembledRecord(job:PatchJobView):AppliedAssembled {
 const a=job.assembled,fig=(f:Record<string,number>|null|undefined)=>f?{...f}:null;
 return {wallMs:job.op==='cloth'?job.cloth?.wallMs.build??null:job.wallMs.op,recomposite:{before:fig(a?.recomposite.before as Record<string,number>|null),after:fig(a?.recomposite.after as Record<string,number>|null)},partsChanged:[...(a?.parts?.changed??[])],seamPairs:(a?.seamPairs??[]).slice(0,64)};
}
/** What the draft keeps and `context.applied` carries for a delta: the document and its hash, the producer's line, op "remesh", the diff and the counts. */
export const deltaAppliedRecord=(job:DeltaJobView):AppliedDelta=>({schema:APPLIED_DELTA_SCHEMA,...(job.stageInputHash?{stageInputHash:job.stageInputHash}:{}),...(Object.hasOwn(job,'check')?{check:job.check}:{}),buildId:job.id,part:job.request.part,delta:JSON.parse(JSON.stringify(job.request.delta)),deltaSha256:job.request.deltaSha256,configHash:job.request.configHash,producer:job.producer,compiler:job.compiler,line:job.producerLine,op:'remesh',files:job.files,...(job.remesh?{mesh:{part:job.remesh.part,before:{...job.remesh.before},after:{...job.remesh.after}}}:{}),modelHash:job.build!.modelHash});
/** A delta job's status line: built (wall clocks, counts, the per-file diff) or the producer's line verbatim. */
export function deltaOutcomeLine(result:DeltaJobView|RebuildRefusal):{text:string;error:boolean} {
 if(!('id' in result))return {text:result.producerLine??result.error,error:true};
 if(result.status!=='built')return {text:refusedText(result),error:true};
 const ops=Array.isArray(result.request.delta.ops)?result.request.delta.ops.length:0;
 const wall=result.reused?'reused the scratch build of this exact delta':`remesh --delta ${seconds(result.wallMs.op)} + compile ${seconds(result.wallMs.compile)}`;
 const counts=result.remesh?` · ${result.remesh.part} v ${result.remesh.before.vertices} t ${result.remesh.before.triangles} → v ${result.remesh.after.vertices} t ${result.remesh.after.triangles}`:'';
 return {text:`Applied mesh edit ${result.request.deltaSha256.slice(0,12)}… (${ops} op(s) on ${result.request.part}) with ${result.producer.package} ${result.producer.version} · ${wall}${counts} · ${result.files?filesDiffText(result.files):'no diff'} · Reset returns to the inspected build`,error:false};
}
/**
 * What the stage draws after an Apply: the scratch build when the job built one, else what it drew before — a
 * refusal, a failure or a busy reply leaves the stage's model (and its hash) as it was.
 */
export function stageModel(result:AnyJobView|RebuildRefusal,current:{url:string;hash:string}):{url:string;hash:string;id:string|null} {
 if('id' in result&&result.status==='built'&&result.build)return {url:result.build.modelUrl,hash:result.build.modelHash,id:result.id};
 return {...current,id:null};
}
/** #148: a refused job's line — the producer's line as printed, then review's reading of it when the server added one. */
export const refusedText=(job:{producerLine:string|null;exitCode:number|null;hint?:string}):string=>`${job.producerLine??`REBUILD_FAILED: exit ${job.exitCode}`}${job.hint?` · review: ${job.hint}`:''}`;
const seconds=(ms:number|null)=>ms===null?'—':`${(ms/1000).toFixed(1)} s`;
/** A patch job's status line: built (wall clocks, check's verdict, the per-file diff — #125) or the producer's line verbatim. */
export function patchOutcomeLine(result:PatchJobView|RebuildRefusal):{text:string;error:boolean} {
 if(!('id' in result))return {text:result.producerLine??result.error,error:true};
 if(result.status!=='built')return {text:refusedText(result),error:true};
 const check=result.check?(result.check.pass===null?`check refused: ${result.check.line??`exit ${result.check.exitCode}`}`:`check ${result.check.pass?'PASS':'FAIL'}${result.check.source==='retune'||result.check.source==='remesh'?` (${result.check.source}'s own check of this revision, not run again)`:''}`):'check not run';
 // #115: a build's own wall clock covers assemble, rig and check; the recorded figure is the same number.
 const building=result.op==='build'||(result.op==='cloth'&&result.cloth?.route==='build');
 const propose=result.op==='cloth'&&result.cloth?`propose ${seconds(result.cloth.wallMs.propose)} (wrote a config differing at ${result.cloth.written?.count??'?'} path(s)) + `:'';
 const wall=building?`${result.reused?'reused the scratch build of this exact patch · ':''}${propose}build ${seconds(result.op==='cloth'?result.cloth?.wallMs.build??null:result.wallMs.op)} (assemble → rig → check) + compile ${seconds(result.wallMs.compile)}`:result.reused?'reused the scratch build of this exact patch':`${propose}${result.op==='cloth'?'rig':result.op??result.request.patch.op.cmd} ${seconds(result.op==='cloth'?result.cloth?.wallMs.build??null:result.wallMs.op)} + compile ${seconds(result.wallMs.compile)}${result.check?.source==='retune'||result.check?.source==='remesh'?'':` + check ${seconds(result.wallMs.check)}`}`;
 return {text:`Applied patch ${result.request.patchSha256.slice(0,12)}… (${result.request.patch.ops.length} op(s)) with ${result.producer.package} ${result.producer.version} · ${wall} · ${check}${result.environment?` under the exported world (${result.environment.steps} step(s), sha256 ${result.environment.sha256.slice(0,16)})`:''} · ${result.files?filesDiffText(result.files):`rig.json differs at ${result.diff?.count??'?'} path(s)`} · Reset returns to the inspected build`,error:!!result.check&&result.check.pass!==true};
}
/** The server's code when the config states no contour mesh (`src/rebuild.ts`); kept on the notice's last line for the record. */
export const NO_CONTOUR_CODE='REBUILD_INPUTS_UNAVAILABLE: the config states no contour mesh';
/**
 * #342: why the chest tools cannot rebuild this rig, in words about the rig, or null when they can. A config with no
 * contour mesh is a valid handoff (`src/rebuild.ts`); the chest regions and `contour.bust` simply have no part to
 * target. The mesh kinds the config does state are counted from the config, never written into the text.
 */
export function noContourReason(status:Pick<RebuildStatusView,'inputs'|'parts'>&{meshes?:Record<string,unknown>}):{text:string;lines:string[]}|null {
 if(!status.inputs||status.parts.length)return null;
 const kinds=new Map<string,number>();
 for(const [part,entry] of Object.entries(status.meshes??{})){const m=meshMode(entry,part),kind='mode' in m?m.mode:'unreadable';kinds.set(kind,(kinds.get(kind)??0)+1);}
 const total=[...kinds.values()].reduce((a,b)=>a+b,0);
 const lines=['This rig has no contour mesh. Chest regions and bust motion need the torso built as a contour mesh, which the builder declares in the config. Nothing is wrong with this rig.',
  total?`The config states ${total} meshes, none of them contour: ${[...kinds].map(([kind,n])=>`${n} ${kind}`).join(', ')}`:'The config states no meshes.',
  NO_CONTOUR_CODE];
 return {text:lines.join('\n'),lines};
}
/** #342: a refusal a reviewer reads; REBUILD_PART_NOT_CONTOUR gets a statement about the rig first and keeps its line below. */
export function reviewerRefusal(text:string):string {
 if(!text.startsWith('REBUILD_PART_NOT_CONTOUR:'))return text;
 return ["This part is not a contour mesh, so chest regions and bust motion cannot be rebuilt on it. The builder chooses each part's mesh kind in the config. Nothing is wrong with this rig.",text].join('\n');
}
/** The status line after a job: built (with the wall clock and whether the scratch build was reused) or the producer's line verbatim. */
export function outcomeLine(result:RebuildJobView|RebuildRefusal):{text:string;error:boolean} {
 if(!('id' in result))return {text:reviewerRefusal(result.producerLine??result.error),error:true};
 if(result.status!=='built')return {text:refusedText(result),error:true};
 const wall=[result.wallMs.remesh,result.wallMs.compile].every(v=>v!==null)?` · remesh ${(result.wallMs.remesh!/1000).toFixed(1)} s + compile ${(result.wallMs.compile!/1000).toFixed(1)} s`:'';
 return {text:`Applied ${result.request.part} with ${result.producer.package} ${result.producer.version}${result.reused?' · reused the scratch build of this exact designation':wall} · Reset returns to the inspected build`,error:false};
}

/**
 * The editor bar's handoff line, shown before any Apply: how the config was found (declared, or discovered — and
 * outside the opened folder when it is the `../config.json` beside an opened out/), its path and hash, then the
 * baseline. Without a handoff it is the refusal naming where it was looked for and how to declare it.
 */
export function handoffText(status:Pick<RebuildStatusView,'handoff'|'draft'|'baseline'|'reason'|'viewOnly'>&Partial<Pick<RebuildStatusView,'producer'|'compiler'>>):{text:string;error:boolean} {
 const d=status.draft;
 if(d){
  const reason=status.reason&&status.reason!==NO_CONTOUR_CODE?status.reason:null;
  const installed=status.producer&&status.compiler?` · installed ${status.producer.package} ${status.producer.version} · ${status.compiler.package} ${status.compiler.version}`:'';
  const tail=reason?`${installed} · ${reason}`:installed;
  return {
   text:`Draft ${d.id} (${d.producer.name} ${d.producer.version}): ${d.config.path} sha256 ${d.config.sha256.slice(0,12)}… · parts ${d.parts.path}${tail}`,
   error:!d.editable||Boolean(reason),
  };
 }
 const h=status.handoff;
 if(!h)return status.viewOnly?{text:status.reason??'view only, no producer handoff',error:false}:{text:status.reason??'MODELING_HANDOFF_MISSING',error:true};
 const how=h.how==='declared'?`declared (${h.via})`:h.outside?'discovered outside the opened folder':'discovered';
 const parts=h.parts?` · parts ${h.parts==='.'?'(the opened folder)':h.parts}`:'';
 const base=status.baseline?` · ${status.baseline.wallMs!==null&&status.baseline.status!=='running'?`${status.baseline.line} (${(status.baseline.wallMs/1000).toFixed(1)} s)`:status.baseline.line}`:' · baseline: waits for the producer';
 return {text:`Handoff ${how}: ${h.config.path} sha256 ${h.config.sha256.slice(0,12)}…${parts}${base}`,error:!!status.baseline&&['not-reproduced','refused','failed'].includes(status.baseline.status)};
}

/** #166: `GET /api/rebuild/history` — the session's applied records in order; the last is on the stage; `kept`: its build is on disk. */
export type AppliedHistoryView = import('../src/rebuild.ts').AppliedHistory;

export function appliedCheckState(check:CheckSummary|null|undefined):'passed'|'failed'|'unavailable' {
 if(check?.pass==null)return 'unavailable';
 return check.pass&&check.exitCode===0?'passed':'failed';
}

/** Write English source text so the DOM locale machinery can translate and switch languages in place. */
export function renderHistoryCheck(node:HTMLElement, record:AppliedHistoryView['records'][number]):void {
 const state=appliedCheckState(record.check);
 node.dataset.checkVerdict=state;
 const label=state==='passed'?'Producer check passed':state==='failed'?'Producer check failed':'Producer check unavailable';
 const failedBars=record.failedBarLines;
 const details=state==='failed'&&failedBars?.length?failedBars
  :state!=='passed'&&record.check?.line?[record.check.line]:[];
 setSourceText(node,[label,...details].join(' · '));
}
/** #166: `POST /api/rebuild/undo {from}` — the predecessor's build (kept, or re-run and still running), the inspected build, or a refusal. */
export type UndoView=
 |{status:'inspected';undone:string;history:AppliedHistoryView}
 |{status:'built';undone:string;job:AnyJobView;history:AppliedHistoryView}
 |{status:'running';undone:string;job:AnyJobView}
 |RebuildRefusal;
export async function runRebuildUndo(from:string,{path,api,onLine,showLines=()=>true,sleep=wait}:JobApi&{onLine:(line:string)=>void;showLines?:()=>boolean}):Promise<Exclude<UndoView,{status:'running'}>> {
 const result=await api<UndoView>(`${path}/undo`,jsonPost({from}));
 if(result.status!=='running')return result;
 // An evicted predecessor re-runs its recorded step; its lines stream like an Apply's.
 // Replay starts streaming at its first poll. Hidden Compare lines stay pending.
 const job=await followRebuild(result.job,{get:id=>api<AnyJobView>(`${path}/${id}`),sleep,onLine:line=>onLine(line.trim()||'…')},showLines);
 if(job.status!=='built')return {status:'refused',error:refusedText(job),producerLine:job.producerLine};
 return {status:'built',undone:result.undone,job,history:await api<AppliedHistoryView>(`${path}/history`)};
}


/** One display-owned baseline refresh timer per screen, shared by its bound status ports. */
export function createHandoffRefresh(line:()=>HTMLElement) {
 let timer:ReturnType<typeof setTimeout>|null=null;
 const cancel=()=>{if(timer)clearTimeout(timer);timer=null;};
 function bind({api,path,read,save,ui,sleep=wait}:JobApi&{
  read:()=>RebuildStatusView|null;save:(next:RebuildStatusView)=>void;ui:JobUiSink;
 }) {
  function renderHandoff(status:RebuildStatusView):void {
   ui.render(()=>{
    const node=line(),shown=handoffText(status);
    node.textContent=shown.text;node.title=shown.text;node.classList.toggle('error',shown.error);
   });
   ui.poll(()=>{
    cancel();
    if(status.baseline?.status!=='running')return;
    timer=setTimeout(()=>{
     void api<RebuildStatusView>(path).then(next=>{
      save(next);
      renderHandoff(next);
     }).catch(()=>{});
    },2000);
   });
  }

  async function followInspectedCheck(show:()=>void,display=ui):Promise<void> {
   // Required polling and cache writes stay with the origin when the screen switches.
   const pending=(status:RebuildStatusView|null)=>!status?.inspectedCheck||status.inspectedCheck.status==='running';
   for(let i=0;i<120&&pending(read());i++){
    try{save(await api<RebuildStatusView>(path));}catch{return;}
    display.render(show);
    const status=read();
    if(!pending(status)||(!status?.inspectedCheck&&status?.baseline?.status!=='running'))return;
    await sleep(3000);
   }
  }
  return {renderHandoff,followInspectedCheck};
 }
 return {bind,cancel};
}

/** Requirements (#113): the producer's spec, or the refusal in the same catalog slot. */
export function bindRequirementsCatalog({api,path,save,panel,ui,root=document}:JobApi&{
 root?:Pick<Document,'getElementById'>;
 save?:(catalog:RequirementsCatalogView)=>void;panel:()=>RequirementsPanel|null;ui:ScopedJobUiSink;
}):()=>Promise<void> {
 const clear=()=>{
  const line=root.getElementById('requirements-state');
  if(!line)return;
  line.textContent='Reading the producer handoff…';
  line.classList.remove('error');
 };
 return async()=>{
  ui.clearOutcome('requirements');
  try{
   const catalog=await api<RequirementsCatalogView>(path);
   save?.(catalog);
   ui.render(()=>panel()?.load(catalog,catalog.reason));
  }catch(error){
   const reason=`REQUIREMENTS_UNAVAILABLE: ${error instanceof Error?error.message:String(error)}`;
   ui.outcome('requirements',()=>panel()?.load(null,reason),clear);
  }
 };
}

/** The folds reading (#108) has one summary line per inspected/scratch build. */
export function bindMeshFolds(ui:ScopedJobUiSink,animation:()=>string,
 read:(request:Pick<ReadingsRequest,'readings'>)=>Promise<ReadingsJobView|ReadingsRefusal|null>,panel:()=>MeshPanel|null,
):()=>Promise<string[]> {
 const clear=()=>panel()?.status('',false);
 const outcome=(text:string,error:boolean)=>ui.outcome('mesh',()=>panel()?.status(text,error),clear);
 return async()=>{
  const name=animation();
  ui.clearOutcome('mesh');
  ui.transient('mesh',()=>panel()?.status(`Running the folds reading of ${name}…`,false),clear);
  const job=await read({readings:[{kind:'folds'}]});
  if(!job||!('runs' in job)){
   const text=job&&'error' in job&&job.error?job.error:'READINGS_UNAVAILABLE: no reading ran';
   outcome(text,true);
   return [text];
  }
  const lines=job.runs.map(run=>{
   const result=run.results[0];
   return result?worstLine(run.build,result):`${run.build} · folds: not run`;
  });
  if(job.runs.length<2)lines.push('scratch · folds: no scratch build yet (Apply builds one)');
  outcome(lines.join(' | '),job.runs.some(run=>run.results.some(result=>result.status!=='read')));
  return lines;
 };
}

type ReadingsActions={onProgress?:(job:ReadingsJobView)=>void;onError?:(text:string)=>void};
export async function runReadingsRequest(body:ReadingsRequest,{path,api,onProgress,onError,sleep=wait}:JobApi&ReadingsActions):Promise<ReadingsJobView|ReadingsRefusal> {
 let job=await api<ReadingsJobView|ReadingsRefusal>(path,jsonPost(body)).catch(error=>({
  status:'refused' as const,error:stripResponseStatus(error),
 }));
 if(!('id' in job)){
  const error=refusalBodyText(job.error);
  onError?.(error);
  return {status:'refused',error};
 }
 while(job.status==='running'){
  onProgress?.(job);
  await sleep(800);
  job=await api<ReadingsJobView>(`${path}/${job.id}`);
 }
 if(job.status==='failed')onError?.(job.error??'READINGS_FAILED');
 return job;
}

/** #166: the applied record a job carries into `context.applied` (the same shapes each Apply records). */
export function recordFor(job:AnyJobView):AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation {
 const kind=(job as {kind?:string}).kind;
 return kind==='patch'?patchAppliedRecord(job as PatchJobView):kind==='delta'?deltaAppliedRecord(job as DeltaJobView):kind==='retarget'?retargetAppliedRecord(job as RetargetJobView):kind==='animation'?animationAppliedRecord(job as AnimationJobView):appliedRecord(job as RebuildJobView);
}
/**
 * What a retarget build on the stage sets beside its model (#164, #186): its new animation, to select, and that
 * animation's own clock (the run's report frameTimes) bound to the build's model hash. The same for an Apply and for an
 * Undo that restores a retarget build; null for any other job (it restores no retarget selection or clock).
 */
export function retargetStage(job:AnyJobView,modelHash:string):{animation:string;clock:StageClock|null}|null {
 if((job as {kind?:string}).kind!=='retarget')return null;
 const r=job as RetargetJobView,animation=r.request.record.flags.animation,own=samplesClock(r.frameTimes);
 return {animation,clock:own?{animation,modelHash,clock:own}:null};
}
/** #166: one record's line in the list: its place, what it applied, the op and the model; the stage's last is marked. */
export function historyRow(history:AppliedHistoryView,index:number):string {
 const r=history.records[index]!,last=index===history.records.length-1;
 return `${index+1}. ${r.kind} (${r.op}) · ${r.what} · model ${r.modelHash.slice(0,12)}…${last?' · on the stage':r.kept?'':' · build evicted, an undo to it re-runs its step'}`;
}
export function renderAppliedHistory(list:HTMLElement,history:AppliedHistoryView|null,stageId:string|null):void {
 const previousLast=(list.lastElementChild as HTMLElement|null)?.dataset.buildId;
 const {scrollLeft,scrollTop}=list;
 list.replaceChildren(...(history?.records??[]).map((record,index)=>{
  const row=list.ownerDocument.createElement('li');
  const verdict=list.ownerDocument.createElement('span');
  row.dataset.buildId=record.id;
  row.classList.toggle('on-stage',index===history!.records.length-1&&stageId===record.id);
  renderHistoryCheck(verdict,record);
  row.append(verdict,` · ${historyRow(history!,index)}`);
  return row;
 }));
 if(previousLast===history?.records.at(-1)?.id){
  list.scrollLeft=scrollLeft;
  list.scrollTop=scrollTop;
 }else{
  // Single review stacks rows vertically. Compare lays them out horizontally.
  const first=list.firstElementChild?.getBoundingClientRect();
  const last=list.lastElementChild?.getBoundingClientRect();
  list.scrollLeft=first&&last?last.left-first.left:0;
  list.scrollTop=first&&last?last.top-first.top:0;
 }
}
/** #166: the Undo control's label and whether it can run: the depth, and what the stage returns to. */
export function undoControl(history:AppliedHistoryView|null,stageId:string|null,busy:boolean):{label:string;enabled:boolean;title:string} {
 const depth=history?.depth??0,top=history?.records.at(-1)??null;
 const label=`Undo last Apply (${depth} deep)`;
 if(!top)return {label,enabled:false,title:'No Apply is on the stage'};
 if(stageId!==top.id)return {label,enabled:false,title:'The stage does not show the last Apply (Reset shows the inspected build); undo acts on the last Apply only'};
 const back=depth>1?`record ${depth-1} (model ${history!.records[depth-2]!.modelHash.slice(0,12)}…)`:'the inspected build';
 return {label,enabled:!busy,title:`Return the stage to ${back}; the package is unchanged`};
}
export function appliedStatus(node:HTMLElement,text:string,error=false):void {
 node.textContent=text;
 node.classList.toggle('error',error);
}

type PanelRebuildKey = AppliedPatchPanel | 'mesh';
type IdleKeys = 'ctl' | 'direct' | null;
type PanelReadout = ReturnType<typeof readoutRows>;
type PatchResult = PatchJobView | RebuildRefusal;

interface PanelRebuildEditors {
 bones:()=>BonesPanel|null;
 cloth:()=>ClothPanel|null;
 cuts:()=>CutsPanel|null;
 idle:()=>IdlePanel|null;
 mesh:()=>MeshPanel|null;
 physics:()=>PhysicsPanel|null;
 'rig-fields':()=>RigFieldsPanel|null;
}

interface PanelRebuildScreen<S> {
 origin:()=>S;
 sink:(origin:S)=>ScopedJobUiSink;
 status:(origin:S)=>RebuildStatusView|null;
 loadStatus:(origin:S)=>Promise<RebuildStatusView|null>;
 stageWorld:()=>StageWorld;
 canReset:(origin:S,key:PanelRebuildKey)=>boolean;
 apply:(origin:S,patch:ConfigPatch,world:StageWorld,ui:ScopedJobUiSink)=>Promise<PatchResult>;
 reset:(origin:S,world:StageWorld,ui:ScopedJobUiSink)=>Promise<void>;
 before:(origin:S)=>Parameters<typeof readoutRows>[0];
 inspected:(origin:S)=>InspectedCheckView|null;
 follow:(origin:S,show:()=>void,ui:ScopedJobUiSink)=>Promise<void>;
 redraw:()=>void;
 progress:(origin:S,key:AppliedPatchPanel,patch:ConfigPatch,status:RebuildStatusView|null,keys:IdleKeys)=>string;
}

const panelEmpty:Record<AppliedPatchPanel,string>={
 bones:'BONES_NOTHING_PENDING: no pending ops',
 cloth:'CLOTH_NOTHING_PENDING: no pending ops',
 cuts:'CUTS_NOTHING_PENDING: no pending ops',
 idle:'IDLE_NOTHING_PENDING: no pending ops',
 physics:'PHYSICS_NOTHING_PENDING: no pending ops',
 'rig-fields':'RIG_FIELDS_NOTHING_PENDING: no pending ops',
};

const panelReset:Partial<Record<PanelRebuildKey,string>>={
 idle:'Reset: the inspected build is on the stage; no pending ops; the preview is cleared.',
 mesh:'Reset: the inspected build is on the stage; the pending entry is the config\'s.',
 'rig-fields':'Reset: the inspected build is on the stage; no pending ops; the dial is at 0.',
};

export function preparePanelPatch(status:RebuildStatusView|null,ops:PatchOp[],empty:string,
 panel:{status(text:string,error:boolean):void},args?:string[]):ConfigPatch|null {
 const patch=status&&ops.length?makePatch(status,ops,{cmd:'rig',args}):null;
 if(!patch)panel.status(!ops.length?empty:status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);
 return patch;
}

/** BEFORE for the inspected build is its stored background check (#108, HQ ruling); re-read while it still runs. */
function followApplyReadout(
 before:Parameters<typeof readoutRows>[0],result:PatchJobView,inspected:()=>InspectedCheckView|null,
 show:(rows:ReturnType<typeof readoutRows>)=>void,follow:(refresh:()=>void)=>Promise<void>,
 bars?:readonly string[],
):void {
 const after={lines:[...result.lines],check:result.check};
 let last:InspectedCheckView|null|undefined;
 const refresh=()=>{
  const check=before?null:inspected();
  if(check===last)return;
  last=check;
  show(readoutRows(before,check,after,bars));
 };
 refresh();
 if(!before)void follow(refresh).then(refresh);
}

/** Captures the origin for each job while resolving the mounted editor at the time of the write. */
export function bindPanelRebuilds<S>(editors:PanelRebuildEditors,screen:PanelRebuildScreen<S>) {
 const readoutOwners=new WeakMap<ScopedJobUiSink,Map<PanelRebuildKey,symbol>>();

 function beginPanelRebuild<K extends PanelRebuildKey>(key:K) {
  const origin=screen.origin(),ui=screen.sink(origin),editor=editors[key];
  const clear=()=>editor()?.status('',false);
  const readoutKey=`${key}-readout`,owner=Symbol();
  ui.clearOutcome('message');
  ui.clearOutcome(key);
  const panel=editor();
  if(ui!==directJobUiSink&&panel&&'readout' in panel){
   // A prior Apply can still be following the inspected check on this side.
   ui.clearOutcome(readoutKey);
   let owners=readoutOwners.get(ui);
   if(!owners)readoutOwners.set(ui,owners=new Map());
   owners.set(key,owner);
  }
  const writeReadout=(rows:PanelReadout)=>{
   const mounted=editor();
   if(mounted&&'readout' in mounted)mounted.readout(rows);
  };
  return {
   key,origin,ui,
   busy:(value:boolean)=>ui.projectBusy(key,value,busy=>editor()?.busy(busy)),
   progress:(text:()=>string)=>ui.transient(key,()=>editor()?.status(text(),false),clear),
   status:(text:string,error:boolean)=>ui.outcome(key,()=>editor()?.status(text,error),clear),
   readout:(rows:PanelReadout)=>{
    if(ui===directJobUiSink||readoutOwners.get(ui)?.get(key)===owner)
     ui.outcome(readoutKey,()=>writeReadout(rows),()=>writeReadout([]));
   },
  };
 }

 type ApplyJob=ReturnType<typeof beginPanelRebuild<AppliedPatchPanel>>;
 function readsCheck(key:AppliedPatchPanel):boolean {
  return key==='physics'||key==='idle'||key==='rig-fields';
 }

 async function applyPanelPatch(job:ApplyJob,patch:ConfigPatch,status:RebuildStatusView|null,keys:IdleKeys,run:()=>Promise<PatchResult>):Promise<PatchResult> {
  const {key,origin,ui}=job;
  const before=readsCheck(key)?screen.before(origin):null;
  job.busy(true);
  job.progress(()=>screen.progress(origin,key,patch,status,keys));
  try{
   const result=await run();
   const {text,error}=patchOutcomeLine(result);
   job.status(text,error);
   if('id' in result&&result.status==='built'){
    if(key==='bones'||key==='physics'||key==='rig-fields')
     ui.render(()=>editors[key]()?.applied(result.request.patch.ops));
    if(key==='bones'||key==='cuts'||key==='cloth')ui.render(screen.redraw);
    if(readsCheck(key)){
     const bars=key==='idle'?IDLE_READOUT_BARS:key==='rig-fields'?RIG_FIELDS_READOUT_BARS:undefined;
     followApplyReadout(before,result,()=>screen.inspected(origin),job.readout,show=>screen.follow(origin,show,ui),bars);
    }
   }
   return result;
  }finally{job.busy(false);}
 }

 async function apply(key:AppliedPatchPanel,ops:PatchOp[],keys:IdleKeys=null):Promise<PatchResult|null> {
  const job=beginPanelRebuild(key),{origin,ui}=job;
  const status=screen.status(origin)??await screen.loadStatus(origin);
  if(key==='rig-fields'){
   try{assertRigFieldOps(ops);}catch(error){
    job.status(error instanceof Error?error.message:String(error),true);
    return null;
   }
  }
  const patch=preparePanelPatch(status,ops,panelEmpty[key],job,keys?['--idle-keys',keys]:undefined);
  if(!patch)return null;
  if(key==='physics')ui.render(()=>editors.physics()?.clearPreview());
  const world=readsCheck(key)?screen.stageWorld():null;
  return applyPanelPatch(job,patch,status,keys,()=>screen.apply(origin,patch,world??screen.stageWorld(),ui));
 }

 async function resetPanelBuild(key:PanelRebuildKey):Promise<void> {
  const job=beginPanelRebuild(key),{origin,ui}=job;
  ui.render(()=>{
   const panel=editors[key]();
   if(!panel)return;
   if('setDial' in panel)panel.setDial(0);
   if('clear' in panel)panel.clear();
   if('shown' in panel)panel.shown(null);
   else if('applied' in panel)panel.applied(null);
   if('counts' in panel)panel.counts([]);
   if('readout' in panel)panel.readout([]);
  });
  if(screen.canReset(origin,key)){
   job.busy(true);
   try{await screen.reset(origin,screen.stageWorld(),ui);}finally{job.busy(false);}
  }
  job.status(panelReset[key]??'Reset: the inspected build is on the stage; no pending ops.',false);
 }

 return {beginPanelRebuild,applyPanelPatch,apply,reset:resetPanelBuild};
}

export function renderApplied(
 renderBlocks:()=>void,
 readStage:()=>{appliedHistory:AppliedHistoryView|null;appliedOnStage:ReturnType<typeof parseApplied>},
 blocked:()=>boolean,
 el:<T extends HTMLElement=HTMLElement>(id:string)=>T,
 doc:Pick<Document,'getElementById'>=document,
):void {
 renderBlocks();
 const section=doc.getElementById('applied-records');if(!section)return;
 const stage=readStage(),h=stage.appliedHistory;
 section.hidden=!h||h.depth===0;
 renderAppliedHistory(el('applied-list'),h,stage.appliedOnStage?.buildId??null);
 const control=undoControl(h,stage.appliedOnStage?.buildId??null,blocked()),undo=el<HTMLButtonElement>('applied-undo');
 undo.textContent=control.label;undo.disabled=!control.enabled;undo.title=control.title;
}

/** The inspected build's check as the last `GET /api/rebuild` returned it. */
export function inspectedCheckView(status:Pick<RebuildStatusView,'inspectedCheck'>|null|undefined):InspectedCheckView|null {
 return status?.inspectedCheck??null;
}

/**
 * #183: a density-strip row pending on the stage after a stage change. Every landed Apply — whichever block sent it
 * (regions, any patch block, Edit Mesh's delta, retarget) — and every Reset and Undo replaces the stage the row was
 * loaded over and moves the server's stack, so the row stops being pending and Back has nothing to return to (returning
 * would restore a stale stage over the applied record). A refused or failed step leaves the stage, and the row, as they
 * were; only Load puts a row on the stage.
 */
export type StageChange<P>=
 |{kind:'apply';via:'regions'|'mesh'|'physics'|'idle'|'cuts'|'cloth'|'rig-fields'|'bones'|'patch'|'delta'|'retarget'|'animation'}
 |{kind:'reset'}|{kind:'undo'}|{kind:'refused'}
 |{kind:'load';row:P};

type StageRecord=AppliedRecord|AppliedPatch|AppliedDelta|AppliedRetarget|AppliedAnimation;
type StageCheck={lines:string[];check:CheckSummary|null};
type StageTarget={url:string;prefix:string;hash:string};
type ScratchTarget={id:string;url:string;hash:string};
type StagePending={index:number;id:string;candidate:string;back:StageTarget&{applied:StageRecord|null;check:StageCheck|null}};
type DraftRestore=(next:ScratchTarget|null,world?:StageWorld|null)=>Promise<void>;

interface RigStageDraftHook {
 canManage():boolean;
 deltaRefusal():string|null;
 begin(kind:'apply'|'reset'|'undo'):DraftRestore;
 refresh():void;
 regionStatus(loaded:RebuildStatusView|null):RebuildStatusView|null;
 regionRefusal():string|null;
}

export interface StageJobScreen extends JobApi {
 state:{
  inspectedModel:{url:string;prefix:string;sha256:string}|null;
  stageSource:StageTarget|null;stageModelHash:string|null;rebuildStatus:RebuildStatusView|null;
  appliedOnStage:StageRecord|null;stageCheck:StageCheck|null;appliedHistory:AppliedHistoryView|null;
  stripPending:StagePending|null;stripView:DensityStripViewLike|null;
 };
 readOnly():string|null;
 loadStatus():Promise<RebuildStatusView|null>;
 selected():boolean;
 busy():boolean;
 setBusy(value:boolean):void;
 setScopedBusy(value:boolean,ui?:ScopedJobUiSink):void;
 world():StageWorld|null;
 swap(target:StageTarget,world?:StageWorld|null,animation?:string):Promise<void>;
 target(next:ScratchTarget,stripId?:string):StageTarget;
 changed(change:StageChange<StagePending>):void;
 writeDraft():void;
 message(text:string,error?:boolean):void;
 chest():ChestEditor|null;
 chestField:ChestFieldReader;
 mesh():MeshPanel|null;
 meshNote(text:string):void;
 animation():AnimationInspectionPanel|null;
 retarget():RetargetPanel|null;
 schedule():WorldExport|{error:string}|null;
 draft?:RigStageDraftHook;
 inactive?(ops:readonly AnimationSourceOp[]|undefined,status?:{text:string;error:boolean},clearSelection?:boolean):void;
 buildLetter?:'A'|'B';
 chestOutput(ui?:ScopedJobUiSink):StageChestOutput;
 patchStart(patch:ConfigPatch):string;
 resetNote:string;
 resetMessage:string;
 finishReset?():void;
 undoStatus(text:string,error?:boolean):void;
 undoText(result:StageUndoResult):string;
 restoreUndoRetarget?(retarget:ReturnType<typeof retargetStage>):void;
 finishUndo(job:AnyJobView|null):void;
 undoReadouts(cuts:PatchJobView|null,cloth:PatchJobView|null):void;
 redrawUndo():void;
 setRetargetClock?(job:RetargetJobView,hash:string):void;
 selectRetargetPlayback?(job:RetargetJobView):void|Promise<void>;
 redrawStripBack():void;
 renderStrip():void;
 reportStrip(text:string,error:boolean,ui?:ScopedJobUiSink):void;
 animationApplyText(path:string,count:number):string;
 animationResetText:string;
 resetForAnimation():Promise<void>;
 beforeAnimationReset?():void;
 rememberAnimation?():void;
 stripLoad:StageStripPresentation;
}

async function loadStage(screen:StageJobScreen,next:ScratchTarget|null,world?:StageWorld|null,draft?:DraftRestore,animation?:string):Promise<void> {
 const inspected=screen.state.inspectedModel;
 if(!inspected&&draft)return draft(next,world);
 if(next)return screen.swap(screen.target(next),world,animation);
 if(inspected)return screen.swap({url:inspected.url,prefix:inspected.prefix,hash:inspected.sha256},world,animation);
}

export function writeRebuildDraft(node:HTMLTextAreaElement,record:StageRecord|null):void {
 node.value=record?JSON.stringify(record):'';
 node.dispatchEvent(new Event('input',{bubbles:true}));
}

interface StageChestOutput {
 progress(write:()=>void):void;
 notice(text:string,error:boolean,lines?:readonly string[]):void;
 message(text:string,error?:boolean):void;
}
type StageUndoResult=Extract<UndoView,{status:'inspected'|'built'}>;

const stageBuildErrorText=(error:unknown)=>error instanceof Error?error.message:String(error);

/**
 * Edit Mesh's Apply · Rebuild (#135): `{part, delta, configHash}` to `/api/rebuild`, where the server runs
 * `rig-parts remesh --delta` and the shared tail; on a built job the revision replaces the drawn rig in place under the
 * same world, and the draft keeps the applied delta (by content and hash), the producer's line, op "remesh", the
 * per-file diff and the part's counts. A refusal leaves the stage as it was and returns the producer's line verbatim.
 */
export async function stageApplyMeshDelta(screen:StageJobScreen,doc:DeltaRequestBody['delta'],line:(text:string)=>void):Promise<{built:boolean;text:string;error:boolean}> {
 if(screen.busy())return {built:false,text:'REBUILD_BUSY: an Apply is still running',error:true};
 const readOnly=screen.readOnly();
 if(readOnly)return {built:false,text:readOnly,error:true};
 const {state,draft}=screen;
 const beforeStatus=draft?.deltaRefusal();
 if(beforeStatus)return {built:false,text:beforeStatus,error:true};
 const status=state.rebuildStatus??await screen.loadStatus();
 const afterStatus=draft?.deltaRefusal();
 if(afterStatus)return {built:false,text:afterStatus,error:true};
 if(!status?.inputs)return {built:false,text:status?.reason??'REBUILD_STATUS_UNAVAILABLE',error:true};
 const body:DeltaRequestBody={part:doc.slot,delta:doc,configHash:status.inputs.configHash},world=screen.world();
 const restore=draft?.begin('apply');
 screen.setBusy(true);
 try{
  const {outcome,next}=await runRebuildApply(body,{api:screen.api,path:screen.path,formatOutcome:deltaOutcomeLine,
   onLine:text=>{if(screen.selected())line(text);}});
  if(!next){screen.message(outcome.text,true);return {built:false,text:outcome.text,error:true};}
  await loadStage(screen,next,world,restore);
  state.appliedOnStage=deltaAppliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'delta'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.meshNote(outcome.text);
   screen.writeDraft();
  }else screen.inactive?.([]);
  screen.message(outcome.text);
  return {built:true,text:outcome.text,error:false};
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  screen.message(text,true);
  return {built:false,text,error:true};
 }finally{screen.setBusy(false);}
}

/**
 * Apply a config patch (#102): the same stream, in-place reload and Reset as a region Apply. The patch goes to the
 * installed producer through `POST /api/rebuild {patch}`; on a built job the scratch build replaces the drawn rig with
 * the same camera, animation, time, set and environment, and the draft keeps the patch, its hash, the producer's line
 * and check's summary. A refusal leaves the stage as it was and shows the producer's line verbatim. No editing UI calls
 * this yet (#103+); `window.rigReviewEditor.applyPatch` is its entry point.
 */
export async function stageApplyPatch(screen:StageJobScreen,patch:ConfigPatch,world:StageWorld|null=null,ui?:ScopedJobUiSink):Promise<PatchJobView|RebuildRefusal> {
 if(screen.busy())return {status:'refused',error:'REBUILD_BUSY: an Apply is still running',producerLine:null};
 const output=screen.chestOutput(ui);
 ui?.clearOutcome('chest');
 const readOnly=screen.readOnly();
 if(readOnly){output.notice(readOnly,true);return {status:'refused',error:readOnly,producerLine:null};}
 const {state,draft}=screen,lines:string[]=[];
 const restore=draft?.begin('apply');
 screen.setScopedBusy(true,ui);
 output.progress(()=>screen.chest()?.notify(screen.patchStart(patch),false,[]));
 try{
  // #112: with "Use for readings" on, Apply's check reads the exported schedule of the clip check renders (its idle).
  const scheduled=screen.schedule();
  if(scheduled&&'error' in scheduled){
   output.notice(scheduled.error,true);output.message(scheduled.error,true);
   return {status:'refused',error:scheduled.error,producerLine:scheduled.error};
  }
  const {result,outcome,next}=await runRebuildApply({patch,...(scheduled?{environment:scheduled.schedule}:{})},{
   api:screen.api,path:screen.path,formatOutcome:patchOutcomeLine,
   onLine:line=>{lines.push(line);output.progress(()=>screen.chest()?.notify(line.trim()||'…',false,lines.slice(-6)));},
  });
  if(!next){output.notice(outcome.text,true,[...lines.slice(-5),outcome.text]);output.message(outcome.text,true);return result;}
  await loadStage(screen,next,world,restore);
  state.appliedOnStage=patchAppliedRecord(next.job);state.stageCheck={lines:[...next.job.lines],check:next.job.check};
  screen.changed({kind:'apply',via:'patch'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected())screen.writeDraft();else screen.inactive?.([]);
  output.notice(outcome.text,outcome.error,[]);output.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  output.notice(text,true);output.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setScopedBusy(false,ui);}
}

export async function stageResetRebuild(screen:StageJobScreen,world:StageWorld|null=null,ui?:ScopedJobUiSink):Promise<void> {
 const {state,draft}=screen;
 if(screen.busy()||(!state.appliedOnStage&&!state.stripPending)||!(draft?draft.canManage():state.inspectedModel))return;
 const restore=draft?.begin('reset');
 const output=screen.chestOutput(ui);
 ui?.clearOutcome('chest');
 screen.setScopedBusy(true,ui);
 try{
  await loadStage(screen,null,world,restore);
  state.appliedOnStage=null;state.stageCheck=null;screen.changed({kind:'reset'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.animation()?.reconcileStageApplied(null);
   screen.finishReset?.();
  }else screen.inactive?.([]);
  output.notice(screen.resetNote,false);
  output.message(screen.resetMessage);
 }catch(error){output.notice(`REBUILD_RESET_FAILED: ${stageBuildErrorText(error)}`,true);}
 finally{screen.setScopedBusy(false,ui);}
}

/**
 * #166: Undo last Apply — the last record leaves the server's stack and the stage returns to its predecessor's build
 * (kept on disk, or re-run from its record when evicted) or to the inspected build, under the same world. The feedback
 * context then carries the post-undo record (or null), never the reverted one. A refusal leaves the stage as it was.
 */
export async function stageUndoApply(screen:StageJobScreen):Promise<UndoView|null> {
 const {state,draft}=screen,from=state.appliedOnStage?.buildId;
 if(screen.busy()||screen.readOnly()||!from||!(draft?draft.canManage():state.inspectedModel))return null;
 const world=screen.world(),restore=draft?.begin('undo');
 screen.setBusy(true);screen.undoStatus('Undoing the last Apply…');
 try{
  const result=await runRebuildUndo(from,{api:screen.api,path:screen.path,onLine:line=>screen.undoStatus(line),
   ...(draft?{}:{showLines:()=>screen.selected()}),
  });
  if(result.status==='refused'){
   if(screen.selected())screen.undoStatus(result.error,true);
   screen.message(result.error,true);
   return result;
  }
  const job=result.status==='built'?result.job:null;
  if(job){
   if(!job.build)throw new Error('the restored job carries no build');
   const modelHash=job.build.modelHash;
   await loadStage(screen,{id:job.id,url:job.build.modelUrl,hash:modelHash},world,restore);
   state.appliedOnStage=recordFor(job);state.stageCheck=isPatchJob(job)?{lines:[...job.lines],check:job.check}:null;
   // #186: a restored retarget build gets what its Apply set — its own clock, then its animation selected.
   screen.restoreUndoRetarget?.(retargetStage(job,modelHash));
  }else{
   await loadStage(screen,null,world,restore);
   state.appliedOnStage=null;state.stageCheck=null;
  }
  if(!state.inspectedModel)draft?.refresh();
  screen.changed({kind:'undo'});
  if(!draft)state.appliedHistory=result.history;
  const earlyText=draft?null:screen.undoText(result),selected=screen.selected();
  if(selected){
   // The panels mark the ops the stage's build applied; the pending edits stay as they are.
   screen.finishUndo(job);
   // #172: the Cuts and Cloth readouts show the restored build's job when it is theirs, else nothing (never the reverted one).
   const restored=job&&isPatchJob(job)?job:null,block=recordBlock(state.appliedOnStage);
   screen.undoReadouts(block==='cuts'?restored:null,block==='cloth'?restored:null);
   screen.writeDraft();
  }else screen.inactive?.(state.appliedOnStage?.schema===APPLIED_ANIMATION_SCHEMA?state.appliedOnStage.ops:[]);
  if(draft)state.appliedHistory=result.history;
  const text=earlyText??screen.undoText(result);
  if(selected)screen.undoStatus(text);
  screen.message(text);screen.redrawUndo();
  return result;
 }catch(error){
  const text=`UNDO_FAILED: ${stageBuildErrorText(error)}`;
  if(screen.selected())screen.undoStatus(text,true);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setBusy(false);}
}

/** Apply · Rebuild: the rows go to the installed producer; on success its scratch build replaces the drawn rig in place. */
export async function stageApplyRebuild(screen:StageJobScreen):Promise<void> {
 if(screen.busy())return;
 const ro=screen.readOnly();
 if(ro){screen.chest()?.notify(ro,true);return;}
 const {state,draft,buildLetter}=screen;
 const loaded=state.rebuildStatus??await screen.loadStatus();
 if(!screen.selected())return;
 const status=draft?draft.regionStatus(loaded):loaded;
 const refusal=draft?.regionRefusal();
 if(refusal){screen.chest()?.notify(refusal,true);return;}
 const notify=(...args:Parameters<ChestEditor['notify']>)=>{if(screen.selected())screen.chest()?.notify(...args);};
 if(!status||!status.available||!status.inputs){
  const noContour=status?noContourReason(status):null,reason=noContour?.text??status?.reason??'REBUILD_STATUS_UNAVAILABLE';
  notify(reason,!noContour,noContour?.lines??[reason]);screen.message(reason,!noContour);return;
 }
 let part:string,body:RebuildRequestBody;
 const lines:string[]=[],chest=screen.chest();
 if(chest?.mode()==='landmarks'){
  // #105: refused here, before anything is sent, when a point is missing or the circles would not clear.
  const request=landmarksRequest(status,chest.landmarks());
  if('error' in request){
   if(screen.selected())chest.notify(request.error,true,[request.error]);
   screen.message(request.error,true);return;
  }
  ({part,body}=request);
 }else{
  const designated=designatedRegions(screen.chestField,chestSeed(status));
  if('error' in designated){notify(designated.error,true);return;}
  const picked=pickPart(status,designated.regions);
  if(!picked){notify(`REBUILD_PART_AMBIGUOUS: the config states ${status.parts.length} contour meshes and the designated bones name none of them alone`,true);return;}
  part=picked;body={part,regions:designated.regions,configHash:status.inputs.configHash};
 }
 const restore=draft?.begin('apply');
 screen.setBusy(true);
 notify(buildLetter===undefined?`Rebuilding ${part} with ${status.producer?.package} ${status.producer?.version}…`
  :`Rebuilding ${part} on Build ${buildLetter} with ${status.producer?.package} ${status.producer?.version}…`,false,[]);
 try{
  const {outcome,next}=await runRebuildApply(body,{api:screen.api,path:screen.path,formatOutcome:outcomeLine,
   onLine:line=>{lines.push(line);notify(line.trim()||'…',false,lines.slice(-6));},
  });
  // A refusal stays readable in full: the bar's status line is one line, so the log ends with the producer's line verbatim.
  if(!next){notify(outcome.text,true,[...lines.slice(-5),outcome.text]);screen.message(outcome.text,true);return;}
  await loadStage(screen,next,undefined,restore);
  state.appliedOnStage=appliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'regions'});
  if(!state.inspectedModel)draft?.refresh();
  if(screen.selected()){
   screen.writeDraft();
   // The log closes on success so nothing floats over the rebuilt stage; a refusal keeps it open.
   screen.chest()?.notify(outcome.text,false,[]);
  }else screen.inactive?.([]);
  screen.message(outcome.text);
 }catch(error){
  if(screen.selected())screen.chest()?.notify(`REBUILD_FAILED: ${stageBuildErrorText(error)}`,true);
  screen.message(`REBUILD_FAILED: ${stageBuildErrorText(error)}`,true);
 }finally{screen.setBusy(false);}
}

/**
 * Retarget Apply (#114): `{retarget: {sequence, map, flags, configHash}}` to `/api/rebuild`, where the server runs the
 * installed `rig-pose clean` and `rig-pose retarget` and the shared tail into scratch. On a built job the scratch build
 * replaces the drawn rig in place, the new animation is chosen and the sequence is shown as the reference beside it; the
 * draft keeps the record (map by content, flags and their argv), the producer's line, the motion summary and the lines.
 * A refusal leaves the stage as it was and shows every FAIL line verbatim.
 */
export async function stageApplyRetarget(screen:StageJobScreen,body:{
 sequence:string;map:import('./retarget-panel.ts').PoseMap;flags:RetargetFlags;
}):Promise<RetargetJobView|RebuildRefusal|null> {
 if(screen.busy()){screen.retarget()?.status('REBUILD_BUSY: an Apply is still running',true);return null;}
 const ro=screen.readOnly();
 if(ro){screen.retarget()?.status(ro,true);return null;}
 const {state,buildLetter}=screen;
 const status=state.rebuildStatus??await screen.loadStatus();
 if(!status?.inputs){
  if(screen.selected())screen.retarget()?.status(status?.reason??'REBUILD_STATUS_UNAVAILABLE',true);
  return null;
 }
 const request:RetargetRequestBody={retarget:{...body,configHash:status.inputs.configHash}};
 const world=screen.world();
 screen.setBusy(true);
 if(screen.selected()){
  screen.retarget()?.busy(true);screen.retarget()?.result(null);
  screen.retarget()?.status(buildLetter===undefined
   ?`Retargeting ${body.sequence} as "${body.flags.animation}" with ${status.retarget?.producer?.package??'@rig-c/pose'} ${status.retarget?.producer?.version??''}: ${body.flags.clean?'clean, ':''}retarget, compile…`
   :`Retargeting ${body.sequence} as "${body.flags.animation}" on Build ${buildLetter}…`,false);
 }
 try{
  const {result,outcome,next}=await runRebuildApply(request,{api:screen.api,path:screen.path,formatOutcome:retargetOutcomeLine,
   onLine:text=>{if(screen.selected())screen.retarget()?.line(text);},
  });
  if(screen.selected()){screen.retarget()?.result(result);screen.retarget()?.status(outcome.text,outcome.error);}
  if(!next){screen.message(outcome.text,true);return result;}
  const animation=buildLetter===undefined?undefined:next.job.request.record.flags.animation;
  await loadStage(screen,next,world,undefined,animation);
  // The new animation's own clock (the run's report frameTimes), bound to this build: the transport counter and the rig pane read it.
  screen.setRetargetClock?.(next.job,next.hash);
  state.appliedOnStage=retargetAppliedRecord(next.job);state.stageCheck=null;screen.changed({kind:'apply',via:'retarget'});
  if(screen.selected())screen.writeDraft();
  else screen.inactive?.([]);
  // The new animation plays against the reference: choose it, and show the sequence it was made from beside it.
  const reference=screen.selectRetargetPlayback?.(next.job);
  if(reference)await reference;
  screen.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  if(screen.selected())screen.retarget()?.status(text,true);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{screen.setBusy(false);screen.retarget()?.busy(false);}
}

export async function stageStripBack(screen:StageJobScreen,ui?:ScopedJobUiSink):Promise<void> {
 const {state,buildLetter}=screen,pending=state.stripPending;
 if(!pending||screen.busy())return;
 screen.setScopedBusy(true,ui);
 try{
  const {url,prefix,hash}=pending.back;
  await screen.swap({url,prefix,hash},screen.world());
  state.appliedOnStage=pending.back.applied;state.stageCheck=pending.back.check;state.stripPending=null;
  const write=()=>{screen.writeDraft();screen.mesh()?.counts([]);};
  if(ui)ui.render(write);
  else if(screen.selected())write();
  screen.redrawStripBack();
  screen.reportStrip(buildLetter===undefined
   ?`Back: the stage shows ${state.appliedOnStage?`the last applied record (model ${hash.slice(0,12)}…)`:`the inspected build (model ${hash.slice(0,12)}…)`}.`
   :`Back: Build ${buildLetter} shows ${state.appliedOnStage?'the last applied record':'the inspected build'}.`,false,ui);
 }catch(error){screen.reportStrip(`DENSITY_STRIP_BACK_FAILED: ${stageBuildErrorText(error)}`,true,ui);}
 finally{
  screen.setScopedBusy(false,ui);
  (ui??directJobUiSink).render(()=>screen.renderStrip());
 }
}

/**
 * Keyed animation Apply (#235): sends the entire cumulative pending op list with the handoff's `configHash` and
 * `animationsFromHash` to `POST /api/rebuild {animation}`. A second Apply sends the first edits too. On a built job the
 * scratch build reloads in place under the same world and the pending preview is cleared; a refusal leaves the stage and
 * the pending op list as they were and shows the producer/compiler refusal verbatim.
 */
export async function stageApplyAnimation(screen:StageJobScreen,ops:readonly AnimationSourceOp[]):Promise<AnimationJobView|RebuildRefusal|null> {
 if(screen.busy()){screen.animation()?.setEditorStatus('REBUILD_BUSY: an Apply is still running',true);return null;}
 const readOnly=screen.readOnly();
 if(readOnly){screen.animation()?.setEditorStatus(readOnly,true);return null;}
 if(!ops.length){screen.animation()?.setEditorStatus('ANIMATION_OPS_EMPTY: no pending animation ops to apply',true);return null;}
 const {state}=screen;
 const status=state.rebuildStatus??await screen.loadStatus();
 if(!status?.inputs){
  const reason=status?.reason??'REBUILD_STATUS_UNAVAILABLE';
  if(screen.selected())screen.animation()?.setEditorStatus(reason,true);
  return null;
 }
 const animSource=status.animations;
 if(!animSource?.available||!animSource.sha256){
  const reason=animSource?.reason??'ANIMATION_SOURCE_MISSING: config.json does not declare an "animations_from" motion spec file.';
  if(screen.selected())screen.animation()?.setEditorStatus(reason,true);
  return null;
 }
 const scheduled=screen.schedule();
 if(scheduled&&'error' in scheduled){
  if(screen.selected())screen.animation()?.setEditorStatus(scheduled.error,true);
  screen.message(scheduled.error,true);
  return {status:'refused',error:scheduled.error,producerLine:scheduled.error};
 }
 const keying=status.idle?.keying,keys=keying&&'keys' in keying?keying.keys:null;
 const request:AnimationRequestBody={
  animation:{configHash:status.inputs.configHash,animationsFromHash:animSource.sha256,ops:[...ops],...(keys?{args:['--idle-keys',keys]}:{})},
  ...(scheduled?{environment:scheduled.schedule}:{}),
 };
 const world=screen.world();
 screen.setBusy(true);
 if(screen.selected()){
  screen.animation()?.busy(true);
  screen.animation()?.setEditorStatus(screen.animationApplyText(animSource.path??'animations_from',ops.length),false);
 }
 try{
  const {result,outcome,next}=await runRebuildApply(request,{
   api:screen.api,path:screen.path,formatOutcome:animationOutcomeLine,
   onLine:line=>{if(screen.selected())screen.animation()?.setEditorStatus(line.trim()||'…',false);},
  });
  if(!next){
   if(screen.selected())screen.animation()?.setEditorStatus(outcome.text,true);
   screen.message(outcome.text,true);
   return result;
  }
  if(screen.selected())screen.animation()?.markApplied(ops,outcome.text,outcome.error);
  await loadStage(screen,next,world);
  state.appliedOnStage=animationAppliedRecord(next.job);
  state.stageCheck={lines:[...next.job.lines],check:next.job.check};
  screen.changed({kind:'apply',via:'animation'});
  if(screen.selected()){
   screen.writeDraft();
   screen.animation()?.setEditorStatus(outcome.text,outcome.error);
   screen.rememberAnimation?.();
  }else screen.inactive?.(ops,outcome);
  screen.message(outcome.text,outcome.error);
  return result;
 }catch(error){
  const text=`REBUILD_FAILED: ${stageBuildErrorText(error)}`;
  if(screen.selected())screen.animation()?.setEditorStatus(text,true);
  screen.message(text,true);
  return {status:'refused',error:text,producerLine:null};
 }finally{
  screen.setBusy(false);
  screen.animation()?.busy(false);
 }
}

/** Animation Reset: clears pending ops and preview, and restores the inspected build on stage. */
export async function stageResetAnimation(screen:StageJobScreen):Promise<void> {
 screen.animation()?.resetEdits();
 screen.beforeAnimationReset?.();
 if(screen.state.appliedOnStage){
  screen.animation()?.busy(true);
  try{await screen.resetForAnimation();}
  finally{
   screen.animation()?.busy(false);
   if(screen.selected())screen.animation()?.resetEdits();
   else screen.inactive?.([],undefined,true);
  }
 }
 const text=screen.animationResetText;
 if(screen.selected()){
  screen.animation()?.setEditorStatus(text,false);
  screen.rememberAnimation?.();
 }else screen.inactive?.(undefined,{text,error:false});
}

type StageStripRow=DensityStripViewLike['rows'][number];
interface StageStripPresentation {
 densityBusy():boolean;
 draw():void;
 triangles(part:string):number|null;
 pendingCount(view:DensityStripViewLike,row:StageStripRow):string;
 pendingStatus(view:DensityStripViewLike,row:StageStripRow,index:number,agreementLine:string):string;
}

export async function stageLoadStripRow(screen:StageJobScreen,index:number):Promise<{line:string;ok:boolean}|{error:string}> {
 const {state,stripLoad:options}=screen;
 const view=state.stripView,row=view?.rows[index];
 if(!view||!row)return {error:'DENSITY_STRIP_NOT_FOUND'};
 if(!row.modelUrl||!row.modelHash){
  const text=`DENSITY_STRIP_ROW_NOT_LOADABLE: ${row.value} — ${row.applied?'applied already':row.verdict}`;
  screen.reportStrip(text,true);
  return {error:text};
 }
 if(screen.busy()||options.densityBusy())return {error:'REBUILD_BUSY'};
 const back=state.stripPending?.back??{
  url:state.stageSource?.url??state.inspectedModel!.url,
  prefix:state.stageSource?.prefix??state.inspectedModel!.prefix,
  hash:state.stageSource?.hash??state.inspectedModel!.sha256,
  applied:state.appliedOnStage,
  check:state.stageCheck,
 };
 screen.setBusy(true);
 try{
  const target=screen.target({id:row.id,url:row.modelUrl,hash:row.modelHash},view.id);
  await screen.swap(target,screen.world());
  const pending:StagePending={index,id:view.id,candidate:row.id,back};
  state.stripPending=pending;
  // Pending, not applied: no record, no undo entry; the feedback context names no applied state while it is on the stage.
  state.appliedOnStage=null;state.stageCheck=null;
  if(screen.selected()){
   screen.writeDraft();
   screen.mesh()?.setEntry(row.entry as MeshEntry);
  }else screen.inactive?.([]);
  options.draw();
  const counts=row.counts?{vertices:row.counts.vertices,triangles:row.counts.triangles,hull:0}:null;
  const agree=triangleAgreement(counts?{part:view.part,before:counts,after:counts}:null,row.modelTriangles,options.triangles(view.part));
  if(screen.selected())screen.mesh()?.counts([
   {label:'PENDING',text:options.pendingCount(view,row)},
   {label:agree.ok?'AGREE':'DIFFER',text:agree.line,error:!agree.ok},
  ]);
  screen.reportStrip(options.pendingStatus(view,row,index,agree.line),!agree.ok);
  return {line:agree.line,ok:agree.ok};
 }catch(error){
  const text=`DENSITY_STRIP_LOAD_FAILED: ${stageBuildErrorText(error)}`;
  screen.reportStrip(text,true);
  return {error:text};
 }finally{
  screen.setBusy(false);
  screen.renderStrip();
 }
}

export function stripPendingAfter<P>(pending:P|null,change:StageChange<P>):P|null {
 if(change.kind==='load')return change.row;
 if(change.kind==='refused')return pending;
 return null;
}

/** #183: after every landed Apply, Reset or Undo the pending row and Back go (`stripPendingAfter`); the strip re-reads (a row Applied is marked). */
export function stageChanged<P>(stage:{stripPending:P|null},change:StageChange<P>,refresh:()=>Promise<void>):void {
 const next=stripPendingAfter(stage.stripPending,change);
 if(next===stage.stripPending)return;
 stage.stripPending=next;
 void refresh();
}

/** #250: the owning panel and status outcome line for a built job (used when Undo restores a previous Apply onto the stage). */
export function restoredOutcomeForJob(job:AnyJobView):(RestoredPanelOutcome&{error:boolean})|null {
 if(job.status!=='built'||!job.build)return null;
 const owner=appliedBuildOwner(recordFor(job));
 if(!owner)return null;
 const outcome=
  owner.panel==='chest'?outcomeLine(job as RebuildJobView)
  :owner.panel==='mesh-edit'?deltaOutcomeLine(job as DeltaJobView)
  :owner.panel==='mesh'?meshApplyOutcome(job as PatchJobView)
  :owner.panel==='retarget'?retargetOutcomeLine(job as RetargetJobView)
  :owner.panel==='animation'?animationOutcomeLine(job as AnimationJobView)
  :patchOutcomeLine(job as PatchJobView);
 return {panel:owner.panel,...(owner.part?{part:owner.part}:{}),text:outcome.text,error:outcome.error};
}

type AppliedPanelStage={
 readonly appliedOnStage:ReturnType<typeof parseApplied>;
 readoutStage:ReturnType<typeof parseApplied>;
 readonly stripPending:unknown;
};

type AppliedPanels={
 chestEditor?:Pick<ChestEditor,'noticeText'|'notify'>|null;
 meshEditor?:Pick<MeshEditor,'statusNote'|'setStatusNote'>|null;
 meshPanel?:Pick<MeshPanel,'status'|'counts'|'readout'>|null;
 bonesPanel?:Pick<BonesPanel,'applied'|'status'>|null;
 rigFieldsPanel?:Pick<RigFieldsPanel,'applied'|'status'|'readout'>|null;
 cutsPanel?:Pick<CutsPanel,'applied'|'status'|'shown'>|null;
 clothPanel?:Pick<ClothPanel,'applied'|'status'|'shown'>|null;
 physicsPanel?:Pick<PhysicsPanel,'applied'|'status'|'readout'>|null;
 idlePanel?:Pick<IdlePanel,'applied'|'status'|'readout'>|null;
 retargetPanel?:Pick<RetargetPanel,'status'|'result'>|null;
 animationPanel?:Pick<AnimationInspectionPanel,'reconcileStageApplied'>|null;
};

/** #172 / #250: every panel marks as applied only what the stage's applied record holds for that panel, and clears stale applied-outcome status text on non-owning panels (restoring it on Undo). */
export function renderAppliedBlocks(
 stage:AppliedPanelStage,
 panels:AppliedPanels,
 renderDropNotices:()=>void,
 restoredJob:AnyJobView|null=null,
 doc:Pick<Document,'getElementById'|'querySelector'>=document,
):void {
 const {chestEditor,meshEditor,meshPanel,bonesPanel,rigFieldsPanel,cutsPanel,clothPanel,physicsPanel,idlePanel,retargetPanel,animationPanel}=panels;
 const on=appliedPanelOps(stage.appliedOnStage);
 cutsPanel?.applied(on.cuts);clothPanel?.applied(on.cloth);
 physicsPanel?.applied(on.physics);bonesPanel?.applied(on.bones);
 const applied=stage.appliedOnStage;
 idlePanel?.applied(on.idle,appliedCheckState(applied&&'check' in applied?applied.check:null));
 rigFieldsPanel?.applied(on['rig-fields']);
 const restored=restoredJob?restoredOutcomeForJob(restoredJob):null;
 animationPanel?.reconcileStageApplied(
  stage.appliedOnStage?.schema===APPLIED_ANIMATION_SCHEMA?stage.appliedOnStage:null,
  restored?.panel==='animation'?{text:restored.text,error:restored.error}:null,
 );
 const statusText=(id:string)=>sourceTextContent(doc.getElementById(id));
 const reconciled=reconcilePanelStatuses(
  {
   chest:chestEditor?.noticeText()??'',
   'mesh-edit':meshEditor?.statusNote()??'',
   mesh:statusText('mesh-status'),
   bones:statusText('bones-status'),
   'rig-fields':statusText('rig-fields-status'),
   cuts:statusText('cuts-status'),
   cloth:statusText('cloth-status'),
   physics:statusText('physics-apply-status'),
   idle:statusText('idle-apply-status'),
   retarget:statusText('retarget-status'),
   animation:sourceTextContent(doc.querySelector('[data-animation-editor-status]')),
  },
  stage.appliedOnStage,
  restored,
 );
 const owner=appliedBuildOwner(stage.appliedOnStage);
 if(owner?.panel!=='chest'){
  if(reconciled.chest!==(chestEditor?.noticeText()??''))chestEditor?.notify(null,false,[]);
 }else if(restored?.panel==='chest'){
  chestEditor?.notify(restored.text,restored.error,[]);
 }
 if(owner?.panel!=='mesh-edit'){
  if(reconciled['mesh-edit']!==(meshEditor?.statusNote()??''))meshEditor?.setStatusNote('',false);
 }else if(restored?.panel==='mesh-edit'){
  meshEditor?.setStatusNote(restored.text,restored.error);
 }
 const syncPanelStatus=(panel:RebuildPanelKind,id:string,set:(t:string,e:boolean)=>void,clearExtra?:()=>void)=>{
  const cur=statusText(id),next=reconciled[panel];
  if(owner?.panel!==panel){
   if(next!==cur){set('',false);clearExtra?.();}
  }else if(restored?.panel===panel){
   set(restored.text,restored.error);
  }
 };
 syncPanelStatus('mesh','mesh-status',(t,e)=>meshPanel?.status(t,e),()=>{if(!stage.stripPending){meshPanel?.counts([]);meshPanel?.readout([]);}});
 syncPanelStatus('bones','bones-status',(t,e)=>bonesPanel?.status(t,e));
 syncPanelStatus('rig-fields','rig-fields-status',(t,e)=>rigFieldsPanel?.status(t,e),()=>rigFieldsPanel?.readout([]));
 syncPanelStatus('cuts','cuts-status',(t,e)=>cutsPanel?.status(t,e));
 syncPanelStatus('cloth','cloth-status',(t,e)=>clothPanel?.status(t,e));
 syncPanelStatus('physics','physics-apply-status',(t,e)=>physicsPanel?.status(t,e),()=>physicsPanel?.readout([]));
 syncPanelStatus('idle','idle-apply-status',(t,e)=>idlePanel?.status(t,e),()=>idlePanel?.readout([]));
 syncPanelStatus('retarget','retarget-status',(t,e)=>retargetPanel?.status(t,e),()=>retargetPanel?.result(null));
 if(restored?.panel==='retarget'&&restoredJob&&(restoredJob as RetargetJobView).kind==='retarget'){
  retargetPanel?.result(restoredJob as RetargetJobView);
 }
 renderDropNotices();
 // #186: when the stage record changes, a Cuts / Cloth readout the new record is not that block's names an older build.
 for(const block of staleReadouts(stage.readoutStage,stage.appliedOnStage))(block==='cuts'?cutsPanel:clothPanel)?.shown(null);
 stage.readoutStage=stage.appliedOnStage;
}

/** Synchronous UI delivery. Required requests, job polling and origin cache writes stay with the caller. */
export interface JobUiSink {
 status(write:()=>void):void;
 busy(write:()=>void):void;
 render(write:()=>void):void;
 poll(schedule:()=>void):void;
}

export interface ScopedJobUiSink extends JobUiSink {
 transient(key:string,write:()=>void,clear:()=>void):void;
 outcome(key:string,write:()=>void,clear:()=>void):void;
 clearOutcome(key:string):void;
 projectBusy(key:string,value:boolean,write:(value:boolean)=>void):void;
}

const writeJobUi=(write:()=>void):void=>write();
const showJobStatus=(_key:string,write:()=>void):void=>write();
export const directJobUiSink:ScopedJobUiSink={
 status:writeJobUi,busy:writeJobUi,render:writeJobUi,poll:writeJobUi,
 transient:showJobStatus,outcome:showJobStatus,clearOutcome:()=>{},
 projectBusy:(_key,value,write)=>write(value),
};

type JobStatusWrite={write:()=>void;clear:()=>void};
type JobBusyWrite=(value:boolean)=>void;
type JobBusyState<S>={active:Map<S,JobBusyWrite>;painted?:JobBusyWrite};

/** Call leave before switching sides, then enter after hydrating the newly selected side. */
export function createJobUiState<S>(selected:()=>S,trackOutcome?:(key:string,write:()=>void)=>void) {
 const outcomes=new Map<S,Map<string,JobStatusWrite>>();
 const displayed=new Map<string,{side:S;clear:()=>void}>();
 const busyByKey=new Map<string,JobBusyState<S>>();

 function showStatus(side:S,key:string,{write,clear}:JobStatusWrite):void {
  displayed.set(key,{side,clear});
  write();
 }

 function clearDisplayed(side:S,key:string):void {
  const current=displayed.get(key);
  if(!current||current.side!==side)return;
  displayed.delete(key);
  current.clear();
 }

 const state={
  sink(side:S):ScopedJobUiSink {
   const emit=(write:()=>void):void=>{if(selected()===side)write();};
   return {
    status:emit,busy:emit,render:emit,poll:emit,
    transient:(key,write,clear)=>state.transient(side,key,write,clear),
    outcome:(key,write,clear)=>state.outcome(side,key,write,clear),
    clearOutcome:key=>state.clearOutcome(side,key),
    projectBusy:(key,value,write)=>state.busy(side,key,value,write),
   };
  },
  transient(side:S,key:string,write:()=>void,clear:()=>void):void {
   if(selected()===side)showStatus(side,key,{write,clear});
  },
  outcome(side:S,key:string,write:()=>void,clear:()=>void):void {
   let sideOutcomes=outcomes.get(side);
   if(!sideOutcomes)outcomes.set(side,sideOutcomes=new Map());
   const terminal={write:trackOutcome?()=>trackOutcome(key,write):write,clear};
   sideOutcomes.set(key,terminal);
   if(selected()===side)showStatus(side,key,terminal);
  },
  clearOutcome(side:S,key:string):void {
   outcomes.get(side)?.delete(key);
   if(selected()===side)clearDisplayed(side,key);
  },
  busy(side:S,key:string,value:boolean,write:JobBusyWrite):void {
   let state=busyByKey.get(key);
   if(value){
    if(!state)busyByKey.set(key,state={active:new Map()});
    state.active.set(side,write);
   }else if(!state||!state.active.delete(side))return;
   const visible=selected()===side;
   if(visible)state.painted=value?write:undefined;
   if(!state.active.size&&!state.painted)busyByKey.delete(key);
   if(visible)write(value);
  },
  leave(side:S):void {
   for(const key of displayed.keys())clearDisplayed(side,key);
  },
  enter(side:S):void {
   if(selected()!==side)return;
   for(const [key,state] of busyByKey){
    const active=state.active.get(side);
    const write=active??state.painted??state.active.values().next().value;
    state.painted=active;
    // Once the last lease and its true paint are gone, hydration owns the control again.
    if(!state.active.size)busyByKey.delete(key);
    write?.(!!active);
   }
   const sideOutcomes=outcomes.get(side);
   if(sideOutcomes)for(const [key,terminal] of sideOutcomes)showStatus(side,key,terminal);
  },
 };
 return state;
}
