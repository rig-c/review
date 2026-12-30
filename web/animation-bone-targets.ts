import type {AnimationInspection,InspectionTarget} from '../src/animation-inspection.ts';

type PoseMode='rotate'|'translate';
type Point={x:number;y:number};

interface BoneView {
 bones():ReadonlyMap<string,Point>;
 inspection():AnimationInspection|null;
 selection():InspectionTarget;
 hasLayout(name:string):boolean;
 project(x:number,y:number):Point;
 editable():boolean;
 tracks():readonly {targetKind:string;target:string;editable:boolean;property:string;trackIndex:number}[];
}

/** Resolve overlapping stage handles against the current pose and editable tracks. */
export class AnimationBoneTargets {
 constructor(private view:BoneView){}

 isBoneEditableInMode(boneName:string,mode:PoseMode):boolean{
  if(!this.view.editable())return false;
  const props=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
  return this.view.tracks().some(
   c=>c.targetKind==='bone'&&c.target===boneName&&c.editable&&props.includes(c.property),
  );
 }

 firstEditableTrackIndexForBone(boneName:string,mode:PoseMode):number{
  const props=mode==='rotate'?['rotate']:['translate','translatex','translatey'];
  const hit=this.view.tracks().find(
   c=>c.targetKind==='bone'&&c.target===boneName&&c.editable&&props.includes(c.property),
  );
  return hit?hit.trackIndex:Number.MAX_SAFE_INTEGER;
 }

 private overlappingBonesFor(boneName:string,maxScreenDistPx:number):string[]{
  const origin=this.view.bones().get(boneName);
  if(!origin)return [boneName];
  const originScreen=this.view.project(origin.x,origin.y);
  const hasRealDomLayout=this.view.hasLayout(boneName);
  const out:string[]=[];
  for(const [name,p] of this.view.bones()){
   const worldDist=Math.hypot(p.x-origin.x,p.y-origin.y);
   if(worldDist<=1e-3){
    out.push(name);
    continue;
   }
   if(hasRealDomLayout&&maxScreenDistPx>0){
    const sc=this.view.project(p.x,p.y);
    if(Math.hypot(sc.x-originScreen.x,sc.y-originScreen.y)<=maxScreenDistPx){
     out.push(name);
    }
   }
  }
  return out.length>0?out:[boneName];
 }

 private sortOverlappingBones(candidates:readonly string[],mode:PoseMode):string[]{
  const otherMode:'rotate'|'translate'=mode==='rotate'?'translate':'rotate';
  const boneOrder=new Map((this.view.inspection()?.bones??[]).map((b,i)=>[b.name,i]));
  return [...candidates].sort((a,b)=>{
   const aEdit=this.isBoneEditableInMode(a,mode);
   const bEdit=this.isBoneEditableInMode(b,mode);
   if(aEdit!==bEdit)return aEdit?-1:1;
   if(aEdit&&bEdit){
    const ta=this.firstEditableTrackIndexForBone(a,mode);
    const tb=this.firstEditableTrackIndexForBone(b,mode);
    if(ta!==tb)return ta-tb;
   }
   const aOther=this.isBoneEditableInMode(a,otherMode);
   const bOther=this.isBoneEditableInMode(b,otherMode);
   if(aOther!==bOther)return aOther?-1:1;
   return (boneOrder.get(a)??0)-(boneOrder.get(b)??0);
  });
 }

 resolveBoneForStageDrag(boneName:string,mode:PoseMode):string{
  const selected=this.view.selection();
  const exactGroup=this.overlappingBonesFor(boneName,2);
  const editableExact=this.sortOverlappingBones(
   exactGroup.filter(n=>this.isBoneEditableInMode(n,mode)),
   mode,
  );
  if(editableExact.length>0){
   if(selected?.kind==='bone'&&editableExact.includes(selected.name)){
    return selected.name;
   }
   return editableExact[0]!;
  }
  const hitboxGroup=this.overlappingBonesFor(boneName,12);
  const editableNearby=this.sortOverlappingBones(
   hitboxGroup.filter(n=>this.isBoneEditableInMode(n,mode)),
   mode,
  );
  if(editableNearby.length>0){
   if(selected?.kind==='bone'&&editableNearby.includes(selected.name)){
    return selected.name;
   }
   return editableNearby[0]!;
  }
  return boneName;
 }

 resolveBoneForStageClick(boneName:string,mode:PoseMode):string{
  const group=this.overlappingBonesFor(boneName,2);
  const candidates=group.length>1?group:this.overlappingBonesFor(boneName,10);
  if(candidates.length<=1)return boneName;
  const ordered=this.sortOverlappingBones(candidates,mode);
  const selected=this.view.selection();
  const curIdx=selected?.kind==='bone'?ordered.indexOf(selected.name):-1;
  if(curIdx<0)return ordered[0]!;
  return ordered[(curIdx+1)%ordered.length]!;
 }
}
