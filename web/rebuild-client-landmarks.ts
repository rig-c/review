/** Shared landmark fields for editor input and rebuild draft restoration. */
import type {BustLandmarks} from '../src/chest-landmarks.ts';

export const LANDMARKS=[{key:'apex_r',tag:"Right apex (character's right, image left)"},{key:'apex_l',tag:"Left apex (character's left, image right)"},{key:'cleavage',tag:'Cleavage'}] as const;
export type LandmarkKey=typeof LANDMARKS[number]['key'];
export const landmarkInputId=(key:LandmarkKey,axis:'x'|'y')=>`lm-${key}-${axis}`;
export const landmarkNumbers=['alpha','clearance'] as const;
export const landmarkBones=['bone_r','bone_l'] as const;

export function bustLandmarkFields(bust:Partial<Record<keyof BustLandmarks,unknown>>):Record<string,string> {
 const values:Record<string,string>={};
 for(const {key} of LANDMARKS){
  const point=bust[key];if(!Array.isArray(point)||point.length!==2)continue;
  values[landmarkInputId(key,'x')]=String(point[0]);values[landmarkInputId(key,'y')]=String(point[1]);
 }
 for(const key of landmarkNumbers)if(typeof bust[key]==='number')values[`lm-${key}`]=String(bust[key]);
 for(const key of landmarkBones)if(typeof bust[key]==='string')values[`lm-${key}`]=bust[key];
 return values;
}
