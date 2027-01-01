import type {CropWorldMapping} from '../src/chest-regions.ts';
import {readStoredSetupMesh,setupModel} from '../src/setup-mesh.ts';
import {
 MESH_EDIT_CODES,MESH_EDIT_NO_MESH,MESH_EDIT_RIG_UNAVAILABLE,MESH_EDIT_SELECT_SLOT,
 affineOf,applyAffine,invertAffine,meshEditBinding,meshEditText,type MeshEditDocument,type MeshSource,type Vec,
} from '../src/mesh-edit.ts';
import type {SetupPose} from './setup-pose.ts';

/** World → crop through the inverse of the crop mapping (crop px, x right, y down), unrounded: the producer holds a `move.from` to 1e-3 px. */
export function cropFromWorld(mapping:Extract<CropWorldMapping,{available:true}>):((x:number,y:number)=>Vec)|null {
 if(![mapping.crop.w,mapping.crop.h].every(size=>Number.isFinite(size)&&size>0))return null;
 const inverse=invertAffine(affineOf((x,y)=>mapping.toWorld(x,y)));if(!inverse||!Object.values(inverse).every(Number.isFinite))return null;
 return (x,y)=>{const p=applyAffine(inverse,x,y);return [p.x,p.y];};
}
export type SourceResult={ok:true;source:Omit<MeshSource,'hash'>;entry:unknown;world:number[]}|{ok:false;code:string};
/**
 * The selected slot's mesh in setup space: its attachment's entry in the hash-verified compiled model document (the
 * attachment the public setup identity resolves), its public readSetupMesh vertices (`world`, flat x, y)
 * and mapped to crop px. Refuses, in order: no model document (`MESH_EDIT_MODEL_UNAVAILABLE`), whole rig, no setup pose,
 * a non-mesh or linked attachment, no crop mapping.
 */
export function meshEditSource(input:{slot:string|null;model:unknown;pose:(slot:string)=>SetupPose|null;mapping:CropWorldMapping}):SourceResult {
 const available=setupModel(input.model,MESH_EDIT_CODES);if(!available.ok)return available;
 const {slot}=input;if(!slot)return {ok:false,code:`${MESH_EDIT_SELECT_SLOT}: ${MESH_EDIT_CODES.selectText}`};
 let pose:SetupPose|null;
 try{pose=input.pose(slot);}catch(error){return {ok:false,code:`${MESH_EDIT_RIG_UNAVAILABLE}: ${error instanceof Error?error.message:String(error)}`};}
 if(!pose)return {ok:false,code:`${MESH_EDIT_RIG_UNAVAILABLE}: no rig loaded`};
 const read=readStoredSetupMesh(input.model,slot,pose.identity,MESH_EDIT_CODES);if(!read.ok)return !pose.identity&&pose.reason?{ok:false,code:`${read.code} (${pose.reason})`}:read;
 const mesh=read.mesh,noMesh=(why:string)=>({ok:false as const,code:`${MESH_EDIT_NO_MESH} ${slot}: ${why}`});
 if(mesh.linked)return noMesh(`${mesh.skin} / ${mesh.attachment} is a linked mesh of ${mesh.source.slot} / ${mesh.source.attachment}; edit its source mesh`);
 if(!input.mapping.available)return {ok:false,code:`${input.mapping.reason}: mesh edit needs the crop mapping`};
 let geometry:ReturnType<SetupPose['readMesh']>;
 try{geometry=pose.readMesh();}catch(error){return {ok:false,code:`${MESH_EDIT_RIG_UNAVAILABLE}: ${error instanceof Error?error.message:String(error)}`};}
 const count=mesh.vertices.length;
 if(!geometry||geometry.slot!==slot||geometry.skin!==mesh.skin||geometry.attachment!==mesh.attachment||
    geometry.vertices.length!==count*2||!geometry.vertices.every(Number.isFinite)||
    geometry.hull!==null&&(!Number.isSafeInteger(geometry.hull)||geometry.hull<0||geometry.hull>count)||
    geometry.triangles.length%3||!geometry.triangles.every(i=>Number.isSafeInteger(i)&&i>=0&&i<count))return {ok:false,code:`MESH_EDIT_SOURCE_MISMATCH: ${slot} setup geometry does not match its stored identity or vertex count`};
 if(geometry.hull===null)return noMesh('the model entry stores no hull');
 const world=geometry.vertices;
 const toCrop=cropFromWorld(input.mapping);if(!toCrop)return {ok:false,code:'MESH_EDIT_MAPPING_SINGULAR'};
 const vertices:Vec[]=[];
 for(let i=0;i<world.length;i+=2){
  const point=toCrop(world[i]!,world[i+1]!);
  if(!point.every(Number.isFinite))return {ok:false,code:'MESH_EDIT_MAPPING_SINGULAR'};
  vertices.push(point);
 }
 return {ok:true,source:{slot,skin:mesh.skin,attachment:mesh.attachment,vertices,triangles:geometry.triangles,hull:geometry.hull},entry:mesh.entry,world};
}

export async function sha256Hex(text:string):Promise<string> {return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(b=>b.toString(16).padStart(2,'0')).join('');}

export interface EditExportHost {
 /** Read original provenance and the screen's setup mapping after the file bytes have been hashed. */
 source:()=>Pick<Parameters<typeof meshEditBinding>[0],'sourceHash'|'reviewedSource'>&{mapping:CropWorldMapping};
 download:(name:string,content:string,mime:string)=>void;
}

/** Setup's mesh edit: the selected slot's actual mesh as a typed delta. A two-file client download; nothing reaches the session or the package. */
export async function exportMesh(doc:MeshEditDocument,host:EditExportHost&{complete:(opCount:number)=>void}):Promise<void> {
 const text=meshEditText(doc),digest=await sha256Hex(text);
 const {sourceHash,reviewedSource,mapping}=host.source();
 const binding=meshEditBinding({
  fileSha256:digest,sourceHash,reviewedSource,exportedAt:new Date().toISOString(),mapping:mapping.available?mapping.basis:mapping.reason,
  attachment:{slot:doc.slot,skin:doc.skin,name:doc.attachment,sha256:doc.source.hash},
 });
 host.download('mesh-edit.json',text,'application/json');
 host.download('mesh-edit.binding.json',JSON.stringify(binding,null,2)+'\n','application/json');
 host.complete(doc.ops.length);
}
