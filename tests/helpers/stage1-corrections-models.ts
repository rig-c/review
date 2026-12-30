import {readFile} from 'node:fs/promises';

export async function previewModels(){
 // Build real compiled model documents (clipped inspected, clipped scratch, unclipped scratch) backed by strip-probe PNG pages.
 const stripBase=new URL('../fixtures/strip-probe/build/',import.meta.url);
 const pageBytes=new Map<string,Buffer>();
 for(const name of ['rigid.png','mesh.png'])pageBytes.set(name,await readFile(new URL(name,stripBase)));
 const baseModel=JSON.parse(await readFile(new URL('skeleton.model.json',stripBase),'utf8'));
 const makeDoc=(
  bones:Array<{name:string;parent?:string;x?:number;y?:number}>,
  triangles:number[],
  opts?:{clipPolygon?:number[];animationName?:string},
 )=>{
  const doc=structuredClone(baseModel);
  doc.stage={x:-32,y:0,width:64,height:64};
  doc.bones=bones;
  const hasClip=Array.isArray(opts?.clipPolygon)&&opts!.clipPolygon!.length>=6;
  doc.slots=[
   ...(hasClip?[{name:'clip_mask',bone:'root',setup:'clip_mask'}]:[]),
   {name:'torso',bone:'torso_bone',setup:'torso'},
  ];
  doc.skins=[{
   name:'default',
   bones:[],
   constraints:{ik:[],transform:[],path:[],physics:[],slider:[]},
   attachments:{
    ...(hasClip?{
     clip_mask:{
      clip_mask:{
       kind:'clipping',
       end:'torso',
       vertexCount:opts!.clipPolygon!.length/2,
       vertices:{weighted:false,xy:opts!.clipPolygon!},
      },
     },
    }:{}),
    torso:{
     torso:{
      kind:'mesh',
      path:'mesh',
      uvs:[0,0,1,0,1,1,0,1,0.5,0.5],
      triangles,
      hull:4,
      vertices:{weighted:false,xy:[-10,10,10,10,10,-10,-10,-10,0.25,-0.5]},
      width:20,
      height:20,
     },
    },
   },
  }];
  doc.animations=opts?.animationName?[{
   name:opts.animationName,
   duration:1,
   bones:[{name:'root',timelines:[{name:'translatex',keys:[{time:0,value:0},{time:1,value:0}]}]}],
   slots:[],
   constraints:{ik:[],transform:[],path:[],physics:[],slider:[]},
   attachments:[],
   drawOrder:[],
   events:[],
  }]:[];
  doc.editorOrder={
   skins:[{name:'default',slots:hasClip?['clip_mask','torso']:['torso']}],
   animations:opts?.animationName?[opts.animationName]:[],
  };
  return doc;
 };
 const sha256Hex=(bytes:Uint8Array)=>new Bun.CryptoHasher('sha256').update(bytes).digest('hex');
 const inspectedClipPolygon=[-12,12,12,12,12,-12,-12,-12];
 const inspectedClipCss='polygon(-12px -12px,12px -12px,12px 12px,-12px 12px)';
 const inspectedDoc=makeDoc(
  [{name:'root',x:0,y:0},{name:'torso_bone',parent:'root',x:2,y:4}],
  [0,1,4,1,2,4,2,3,4,3,0,4],
  {clipPolygon:inspectedClipPolygon,animationName:'idle_inspected'},
 );
 const inspectedBytes=new TextEncoder().encode(JSON.stringify(inspectedDoc));
 const inspectedHash=sha256Hex(inspectedBytes);

 const scratchId='a'.repeat(64);
 const scratchClipPolygon=[-20,18,20,18,20,-18,-20,-18];
 const scratchClipCss='polygon(-20px -18px,20px -18px,20px 18px,-20px 18px)';
 const scratchDoc=makeDoc(
  [{name:'root',x:0,y:0},{name:'torso_bone',parent:'root',x:2,y:4},{name:'scratch_rib',parent:'torso_bone',x:1,y:2}],
  [0,1,4,1,2,4,2,3,4],
  {clipPolygon:scratchClipPolygon,animationName:'idle_scratch'},
 );
 const scratchBytes=new TextEncoder().encode(JSON.stringify(scratchDoc));
 const scratchHash=sha256Hex(scratchBytes);

 const unclippedScratchId='b'.repeat(64);
 const unclippedScratchDoc=makeDoc(
  [{name:'root',x:0,y:0},{name:'torso_bone',parent:'root',x:2,y:4}],
  [0,1,4,1,2,4,2,3,4],
 );
 const unclippedScratchBytes=new TextEncoder().encode(JSON.stringify(unclippedScratchDoc));
 const unclippedScratchHash=sha256Hex(unclippedScratchBytes);
 return {
  pageBytes,inspectedClipPolygon,inspectedClipCss,inspectedDoc,inspectedBytes,
  inspectedHash,scratchId,scratchClipPolygon,scratchClipCss,scratchDoc,
  scratchBytes,scratchHash,unclippedScratchId,unclippedScratchBytes,
  unclippedScratchHash,
 };
}
