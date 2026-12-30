/** Seed and read chest regions and landmarks for producer requests. */
import {deriveBust,parseBustSpec} from '../src/chest-landmarks.ts';
import {ellipsePolygon,fitChestEllipse,CHEST_ELLIPSE_MIN_POINTS} from '../src/chest-regions.ts';
import {bustLandmarkFields} from './rebuild-client-landmarks.ts';
import {
 type ChestFieldReader, chestRegionRows, chestRowId, chestRegionFields, chestContourFields,
} from './chest-regions-tool.ts';
import type {RegionEntry,RebuildStatusView,RebuildRequestBody} from './rebuild-client-types.ts';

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
