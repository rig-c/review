import {CHANNELS,readAnimationInspection} from '../src/animation-inspection.ts';

/** Array predicates in the reader skip holes. Tree and stage consumers iterate every entry. */
export function readPanelInspection(doc:unknown,animation:string){
 const inspection=readAnimationInspection(doc,animation);
 for(const catalog of [inspection.bones,inspection.slots]){
  for(let i=0;i<catalog.length;i++){
   if(!Object.hasOwn(catalog,i))throw new Error('ANIMATION_INSPECTION_UNAVAILABLE: '+'invalid bone/slot catalog');
  }
 }
 // A keyless timeline bypasses the reader's per-key channel lookup.
 for(const track of inspection.tracks){
  if(track.kind==='bone'&&track.name in CHANNELS&&!Object.hasOwn(CHANNELS,track.name)){
   throw new Error('ANIMATION_INSPECTION_UNAVAILABLE: '+'invalid timeline');
  }
 }
 return inspection;
}
