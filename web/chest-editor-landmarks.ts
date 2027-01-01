/** Landmarks, producer derivation and field readout for the editor. */
import {BUST_DEFAULTS,deriveBust,type BustDerivation,type BustSpec,type RigPoint} from '../src/chest-landmarks.ts';
import {LANDMARKS,type LandmarkKey,landmarkInputId} from './rebuild-client-landmarks.ts';
import type {ChestFieldReader} from './chest-regions-tool.ts';

/** Slider ranges; the producer's defaults sit inside them. */
export const LANDMARK_SLIDERS={alpha:{min:0.05,max:0.95,step:0.01},clearance:{min:0,max:40,step:0.1}} as const;
export type LandmarkRead={spec:BustSpec;derived:BustDerivation}|{missing:LandmarkKey[]}|{error:string};
type LandmarkPoints = {points:Partial<Record<LandmarkKey,RigPoint>>;missing:LandmarkKey[]}|{error:string};

export function readLandmarkPoints(value:(id:string)=>string,optionalCleavage=false):LandmarkPoints {
 const points:Partial<Record<LandmarkKey,RigPoint>>={},missing:LandmarkKey[]=[];
 for(const {key} of LANDMARKS){
  const x=value(landmarkInputId(key,'x')),y=value(landmarkInputId(key,'y'));
  if(!x||!y){
   if(key!=='cleavage'||!optionalCleavage||x||y)missing.push(key);
   continue;
  }
  const p:RigPoint=[Number(x),Number(y)];
  if(!p.every(Number.isFinite))return {error:`LANDMARK_VALUE_INVALID: ${key}`};
  if(!p.every(n=>Number.isInteger(n*256)))return {error:`LANDMARK_VALUE_INVALID: ${key} is off the 1/256 px grid`};
  points[key]=p;
 }
 return {points,missing};
}
/**
 * The landmark fields → the `contour.bust` entry and the producer's derivation of it. Points are rig px (integers from a
 * click, any 1/256 value typed); alpha and clearance are always stated; an empty bone field is the producer's default.
 */
export function readLandmarks(read:ChestFieldReader):LandmarkRead {
 const value=(id:string)=>(read(id)?.value??'').trim();
 const result=readLandmarkPoints(value);if('error' in result)return result;
 const {points,missing}=result;
 if(missing.length)return {missing};
 const alpha=Number(value('lm-alpha')||BUST_DEFAULTS.alpha),clearance=Number(value('lm-clearance')||BUST_DEFAULTS.clearance);
 if(!Number.isFinite(alpha)||alpha<=0||alpha>=1)return {error:'LANDMARK_VALUE_INVALID: alpha is a core ratio in (0, 1)'};
 if(!Number.isFinite(clearance))return {error:'LANDMARK_VALUE_INVALID: clearance'};
 const spec:BustSpec={apex_r:points.apex_r!,apex_l:points.apex_l!,cleavage:points.cleavage!,alpha,clearance};
 for(const key of ['bone_r','bone_l'] as const){const bone=value(`lm-${key}`);if(bone)spec[key]=bone;}
 return {spec,derived:deriveBust(spec)};
}

/** Whole sentences per remaining set, so each one is a single catalog entry (no translated fragments). */
const LANDMARK_NEXT:Readonly<Record<string,string>>={
 "apex_r,apex_l,cleavage":"Click the part to place right apex → left apex → cleavage, in that order; drag a marker to move it",
 "apex_r,apex_l":"Click the part to place right apex → left apex, in that order; drag a marker to move it",
 "apex_r,cleavage":"Click the part to place right apex → cleavage, in that order; drag a marker to move it",
 "apex_l,cleavage":"Click the part to place left apex → cleavage, in that order; drag a marker to move it",
 apex_r:"Click the part to place the right apex (character's right, image left); drag its marker to move it",
 apex_l:"Click the part to place the left apex (character's left, image right); drag its marker to move it",
 cleavage:"Click the part to place the cleavage; drag its marker to move it",
};
/** The landmark bar's readout: the derived circles, the producer's refusal verbatim, or which click comes next. */
export function landmarkReadout(result:LandmarkRead):{text:string;error:boolean} {
 if('error' in result)return {text:result.error,error:true};
 if('missing' in result)return {text:LANDMARK_NEXT[result.missing.join(',')]??LANDMARK_NEXT[result.missing[0]!]!,error:false};
 if(result.derived.refusal)return {text:result.derived.refusal,error:true};
 const [r,l]=result.derived.regions;
 return {text:`bust_r (${r.cx},${r.cy}) r ${r.r} band ${r.band} → ${r.bone} · bust_l (${l.cx},${l.cy}) r ${l.r} band ${l.band} → ${l.bone} · D ${result.derived.D.toFixed(2)} px · the producer derives these again`,error:false};
}
/** The next point a click places: the armed one, else the first one not yet placed, else none. */
export function nextLandmark(armed:LandmarkKey|null,missing:readonly LandmarkKey[]):LandmarkKey|null {return armed??missing[0]??null;}
