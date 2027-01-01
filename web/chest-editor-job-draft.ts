/** Per-attachment landmark form state, validation, persistence, and accepted-edit cleanup. */
import {BUST_DEFAULTS,deriveBust,parseBustSpec,type BustDerivation,type BustLandmarks} from '../src/chest-landmarks.ts';
import {canonicalJson} from '../src/canonical-json.ts';
import {LANDMARK_SLIDERS,readLandmarkPoints} from './chest-editor-landmarks.ts';
import {LANDMARKS,type LandmarkKey,landmarkInputId,landmarkNumbers,landmarkBones,bustLandmarkFields} from './rebuild-client-landmarks.ts';

interface ChestDraftEdit {
 readonly bust:Readonly<BustLandmarks>;
 readonly source:{readonly frame:{readonly width:number;readonly height:number}};
}

const landmarkFieldIds=[...LANDMARKS.flatMap(({key})=>[landmarkInputId(key,'x'),landmarkInputId(key,'y')]),
 ...[...landmarkNumbers,...landmarkBones].map(key=>`lm-${key}`)];

type JobLandmarkRead={spec:BustLandmarks;derived:BustDerivation|null}|{missing:LandmarkKey[]}|{error:string};
function readJobLandmarks(fields:Record<string,string>,seed:ChestDraftEdit):JobLandmarkRead {
 const value=(id:string)=>(fields[id]??'').trim();
 const result=readLandmarkPoints(value,true);if('error' in result)return result;
 const {points,missing}=result;
 if(missing.length)return {missing};
 const {width,height}=seed.source.frame;
 if(Object.values(points).some(([x,y])=>x<0||x>width||y<0||y>height))return {error:'JOB_ACT_INVALID'};
 const candidate:Record<string,unknown>={...points,...(seed.bust.spacing===undefined?{}:{spacing:seed.bust.spacing})};
 for(const key of landmarkNumbers){
  const n=Number(value(`lm-${key}`));
  if(!Number.isFinite(n)||(key==='alpha'&&n<=0))return {error:'JOB_ACT_INVALID'};
  if(n!==BUST_DEFAULTS[key]||seed.bust[key]!==undefined)candidate[key]=n;
 }
 for(const key of landmarkBones){
  const bone=value(`lm-${key}`);if(bone)candidate[key]=bone;
  if(bone.length>128)return {error:'JOB_ACT_INVALID'};
 }
 const spec=parseBustSpec(candidate,'bust',true);
 return {spec,derived:spec.cleavage?deriveBust({...spec,cleavage:spec.cleavage}):null};
}

type JobChestFields=Record<string,string>;
/** Keep all edited attachments in the source-scoped inspection draft's UI state. */
export function bindJobChestDraft<Edit extends ChestDraftEdit,Seed extends Edit>(
 field:(id:string)=>HTMLInputElement|null,
 {seeds,selected,keyFor,createEdit}:{
  seeds:()=>readonly Seed[];
  selected:()=>Seed|undefined;
  keyFor:(seed:Edit)=>string;
  createEdit:(seed:Seed,bust:BustLandmarks)=>Edit;
 },
){
 const snapshot=()=>Object.fromEntries(landmarkFieldIds.map(id=>[id,field(id)?.value??'']));
 const restore=(values:JobChestFields)=>{
  for(const key of landmarkNumbers){
   const node=field(`lm-${key}`),seed=target?.bust[key];
   if(!node)continue;
   const {min,max,step}=LANDMARK_SLIDERS[key];
   node.min=String(Math.min(min,seed??min));node.max=String(Math.max(max,seed??max));
   node.step=seed===undefined||Math.abs((seed-Number(node.min))/step-Math.round((seed-Number(node.min))/step))<1e-9?String(step):'any';
  }
  for(const id of landmarkFieldIds){const node=field(id);if(node)node.value=values[id]??node.defaultValue;}
 };
 let target:Seed|undefined,drafts=new Map<string,JobChestFields>();
 const reset=()=>{
  if(!target)return;
  drafts.delete(keyFor(target));
  restore(bustLandmarkFields(target.bust));
 };
 const bindTarget=(force=false)=>{
  const next=selected();
  if(!force&&target===next)return false;
  target=next;
  restore(next?drafts.get(keyFor(next))??bustLandmarkFields(next.bust):{});
  return true;
 };
 const restoreDraft=(text:string|null|undefined)=>{
  drafts.clear();
  try{
   const stored:unknown=JSON.parse(text??'[]');
   if(Array.isArray(stored))seeds().forEach(seed=>{
    const key=keyFor(seed);
    const entry=stored.find(row=>Array.isArray(row)&&row[0]===key)?.[1];
    if(entry&&landmarkFieldIds.every(id=>typeof entry[id]==='string'))drafts.set(key,entry);
   });
  }catch{/* An unreadable local form never supplies a submitted edit. */}
  bindTarget(true);
 };
 const changed=()=>{
  if(!target)return;
  drafts.set(keyFor(target),snapshot());
 };
 const read=()=>target?readJobLandmarks(snapshot(),target):null;
 const pendingFor=(seed:Seed)=>{
  const key=keyFor(seed),values=drafts.get(key);if(!values)return null;
  const result=readJobLandmarks(values,seed);
  if(!('spec' in result)||result.derived?.refusal||canonicalJson(result.spec)===canonicalJson(seed.bust))return null;
  return {key,values,edit:createEdit(seed,result.spec)};
 };
 // The live readout needs only the selected attachment. Submission still snapshots every pending edit.
 const pendingTarget=()=>target?pendingFor(target)?.edit:undefined;
 const edits=()=>{
  const pending=seeds().flatMap(seed=>pendingFor(seed)??[]);
  return {edits:pending.map(row=>row.edit),clear:(accepted:readonly Edit[])=>{
   const acknowledged=new Set(accepted.map(keyFor));
   for(const {key,values} of pending)if(acknowledged.has(key)&&drafts.get(key)===values)drafts.delete(key);
   bindTarget(true);
  }};
 };
 return {bindTarget,restoreDraft,reset,changed,read,edits,pendingTarget,target:()=>target,text:()=>drafts.size?JSON.stringify([...drafts]):null};
}
