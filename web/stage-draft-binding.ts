import type {InstanceAccess} from './instance-access.ts';
import {isPlainObject} from '../src/value-checks.ts';

export interface StageDraftModelTarget {buildId:string;url:string;prefix:string;sha256:string}
export interface StageDraftTransition {
 kind:'open'|'apply'|'undo'|'reset';
 token:number;
 priorBuildId:string;
 priorPart:string|null;
 expectedPart?:string|null;
 expectedSourceHash?:string;
 instrument?:string;
}
export interface DraftMapping {part:string;slot:string;skin:string;attachment:string}

const mismatch='STAGE_DRAFT_MISMATCH';
function hasName(row:Record<string,unknown>,key:string):boolean {
 return Object.hasOwn(row,key)&&typeof row[key]==='string'&&row[key].length>0;
}

function isMapping(row:unknown):row is DraftMapping {
 return isPlainObject(row)&&['part','slot','skin','attachment'].every(key=>hasName(row,key))&&
  ['vertices','triangles'].every(key=>Object.hasOwn(row,key)&&typeof row[key]==='number'&&Number.isSafeInteger(row[key])&&row[key]>=0);
}

/** Check the full producer list before choosing a part. A second occurrence cannot bind a unique correction. */
export function stageDraftBinding(value:unknown,buildId:string,part:string|null,expectedHash?:string,previous?:DraftMapping){
 const stale=previous?'STAGE_DRAFT_STALE':mismatch;
 if(!isPlainObject(value))throw new Error(stale);
 const reason=Object.hasOwn(value,'draftUnavailable')&&typeof value.draftUnavailable==='string'?value.draftUnavailable:null;
 const draft=Object.hasOwn(value,'draft')?value.draft:null;
 if(!isPlainObject(draft)||!Object.hasOwn(draft,'buildId')||draft.buildId!==buildId)throw new Error(reason??stale);
 if(Object.hasOwn(draft,'inspectionOnly')){
  if(draft.inspectionOnly===true)throw new Error('PARTS_VERDICT_READ_ONLY: Stage 1 draft is inspection-only');
  if(draft.inspectionOnly!==false)throw new Error(mismatch);
 }
 const sourceHash=value.sourceHash;
 if(!Object.hasOwn(value,'sourceHash')||typeof sourceHash!=='string'||!sourceHash||
   expectedHash!==undefined&&sourceHash!==expectedHash)throw new Error(reason??stale);
 const rows=draft.mappings;
 if(!Object.hasOwn(draft,'mappings')||!Array.isArray(rows))throw new Error(mismatch);
 const seen=new Set<string>();
 let mapping:DraftMapping|undefined;
 for(let i=0;i<rows.length;i++){
  if(!Object.hasOwn(rows,i))throw new Error(mismatch);
  const row:unknown=rows[i];
  if(!isMapping(row)||seen.has(row.part))throw new Error(mismatch);
  seen.add(row.part);
  if(part===null?i===0:row.part===part)mapping=row;
 }
 if(!mapping||mapping.slot!==mapping.part||previous&&(mapping.slot!==previous.slot||mapping.skin!==previous.skin||
    mapping.attachment!==previous.attachment))throw new Error(reason??mismatch);
 return {sourceHash,mapping};
}

export function builtModelUrl(job:unknown,id:string,hash:string):unknown {
 if(!isPlainObject(job)||!hasName(job,'id')||job.id!==id||!hasName(job,'status')||job.status!=='built'||
   !Object.hasOwn(job,'build')||!isPlainObject(job.build)||!hasName(job.build,'modelHash')||
   job.build.modelHash!==hash||!hasName(job.build,'modelUrl'))throw new Error(mismatch);
 return job.build.modelUrl;
}

export function scratchModelTarget(buildId:unknown,modelUrl:unknown,modelHash:unknown,access:InstanceAccess,screenUrl:URL):StageDraftModelTarget{
 if(typeof buildId!=='string'||!/^[a-f0-9]{64}$/.test(buildId)||typeof modelUrl!=='string'||modelUrl!==`/rebuild/${buildId}/skeleton.model.json`||
    typeof modelHash!=='string'||!/^[a-f0-9]{64}$/.test(modelHash))throw new Error('STAGE_DRAFT_MISMATCH');
 return {buildId,url:new URL(access.route(modelUrl),screenUrl.href).href,prefix:access.route(`/rebuild/${buildId}/`),sha256:modelHash};
}
