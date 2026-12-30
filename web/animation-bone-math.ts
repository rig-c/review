import {evaluateBoneLocals,type AnimationInspection} from '../src/animation-inspection.ts';

/** Compose local transforms when no captured player matrix is available. */
export function inspectionBoneMatrix(inspection:AnimationInspection,boneName:string,at:number){
 const chain:string[]=[];
 let curr:string|undefined=boneName;
 const visited=new Set<string>();
 while(curr&&!visited.has(curr)){
  visited.add(curr);
  chain.unshift(curr);
  const b=inspection.bones.find(x=>x.name===curr);
  curr=b?.parent;
 }
 let wa=1,wb=0,wc=0,wd=1,wx=0,wy=0;
 for(const name of chain){
  const locals=evaluateBoneLocals(inspection,name,at);
  const rx=(locals.rotation+locals.shearX)*(Math.PI/180);
  const ry=(locals.rotation+90+locals.shearY)*(Math.PI/180);
  const la=Math.cos(rx)*locals.scaleX;
  const lb=Math.cos(ry)*locals.scaleY;
  const lc=Math.sin(rx)*locals.scaleX;
  const ld=Math.sin(ry)*locals.scaleY;
  const nx=wa*locals.x+wb*locals.y+wx;
  const ny=wc*locals.x+wd*locals.y+wy;
  const na=wa*la+wb*lc;
  const nb=wa*lb+wb*ld;
  const nc=wc*la+wd*lc;
  const nd=wc*lb+wd*ld;
  wx=nx;wy=ny;wa=na;wb=nb;wc=nc;wd=nd;
 }
 return {x:wx,y:wy,a:wa,b:wb,c:wc,d:wd};
}
