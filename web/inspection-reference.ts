import {readPose,readSequence} from './reference-pane.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type ReferencePorts=Pick<RigScreenPorts,'data'|'select'|'referenceSize'|'video'|'sequence'|'referenceUrl'>;

export function bindInspectionReference(live:ReferencePorts,waitReferenceMetadata:(media:HTMLVideoElement,signal:AbortSignal)=>Promise<void>){
 const {select,referenceUrl}=live;

async function inspectionReferenceInfo(id:string|null,signal:AbortSignal):Promise<{width:number;height:number;duration:number|null;people:string[]}> {
 if(signal.aborted)throw new Error('Inspection restore superseded');
 if(!id)return {width:0,height:0,duration:null,people:[]};
 const reference=live.data.manifest.references.find(r=>r.id===id);if(!reference)throw new Error('Saved reference is not declared');
 if(id===select('reference-select').value&&live.referenceSize)return {...live.referenceSize,duration:reference.type==='video'&&live.video?live.video.duration:live.sequence?live.sequence.frames[live.sequence.frames.length-1]!.t-live.sequence.frames[0]!.t:null,people:live.sequence?[...new Set(live.sequence.frames.flatMap(f=>f.people.map(p=>p.id)))]:[]};
 if(reference.type==='pose'){const response=await fetch(referenceUrl(reference),{signal});if(!response.ok)throw new Error('Saved pose reference is unavailable');const value:unknown=await response.json(),canonical=readSequence(value);if(canonical)return {width:canonical.width,height:canonical.height,duration:canonical.frames[canonical.frames.length-1]!.t-canonical.frames[0]!.t,people:[...new Set(canonical.frames.flatMap(f=>f.people.map(p=>p.id)))]};const pose=readPose(value);return {width:pose.width,height:pose.height,duration:null,people:[]};}
 if(reference.type==='image')return await new Promise((resolve,reject)=>{const image=new Image(),clean=()=>{clearTimeout(timer);signal.removeEventListener('abort',fail);image.onload=null;image.onerror=null;},fail=()=>{clean();reject(new Error('Saved reference image unavailable'));},timer=setTimeout(fail,10000);image.onload=()=>{clean();resolve({width:image.naturalWidth,height:image.naturalHeight,duration:null,people:[]});};image.onerror=fail;signal.addEventListener('abort',fail,{once:true});try{image.src=referenceUrl(reference);}catch(error){clean();reject(error);}});
 const media=document.createElement('video');media.preload='metadata';media.muted=true;
 try{media.src=referenceUrl(reference);await waitReferenceMetadata(media,signal);return {width:media.videoWidth,height:media.videoHeight,duration:media.duration,people:[]};}finally{media.pause();media.removeAttribute('src');media.load();}
}

 return inspectionReferenceInfo;
}
