import {expect,test} from 'bun:test';
import type {PosedFrame} from '@rig-c/play';
import {
 MESH_EDIT_INVALID_OP,
 MeshEditSession,
 applyMeshOps,
 draftKey,
 draftOps,
 hitMesh,
 invertAffine,
 parseMeshDraft,
 screenDeltaToCrop,
 sourceEdges,
 verticesInBox,
 writeMeshDraft,
 type Affine,
 type MeshHit,
 type MeshSource,
 type Vec,
} from '../src/mesh-edit.ts';
import {
 RigOverlays,
 captureRigGeometry,
 circleLabelRects,
 projectCircle,
 type CircleLabelInput,
 type OverlayPlayer,
 type OverlayPoint,
} from '../web/rig-overlays.ts';

const square=():MeshSource=>({
 slot:'panel',skin:'default',attachment:'panel',
 vertices:[[0,0],[10,0],[10,10],[0,10],[5,5]],
 triangles:[0,1,4,1,2,4,2,3,4,3,0,4],
 hull:4,
 hash:'0'.repeat(61)+'abc',
});

test('sourceEdges ignores sparse holes, non-integer/non-finite triangle indices, and non-finite hull without hanging',()=>{
 const sparse=[0,1,4,,2,4,NaN,3,4,1.5,0,4] as unknown as number[];
 const edges=sourceEdges({vertices:square().vertices,triangles:sparse,hull:Infinity});
 expect(edges.map(e=>`${e.a}:${e.b}`).sort()).toEqual(['0:1','0:4','1:4','2:4','3:4']);
 const floatHull=sourceEdges({vertices:square().vertices,triangles:[0,1,2],hull:3.5});
 expect(floatHull.every(e=>e.kind==='interior')).toBe(true);
});

test('applyMeshOps rejects sparse ops holes, sparse Vec tuples, and sparse source vertex holes',()=>{
 const sparseOps=[,{op:'add',at:[1,2]}] as unknown as Parameters<typeof applyMeshOps>[1];
 expect(()=>applyMeshOps(square(),sparseOps)).toThrow(MESH_EDIT_INVALID_OP);
 const sparseAt=[1,,] as unknown as Vec;
 expect(()=>applyMeshOps(square(),[{op:'add',at:sparseAt}])).toThrow(MESH_EDIT_INVALID_OP);
 expect(()=>applyMeshOps(square(),[{op:'move',v:0,from:[0,0],to:[1,,] as unknown as Vec}])).toThrow(MESH_EDIT_INVALID_OP);
 const sparseVerts:Vec[]=[,,[10,10],[0,10],[5,5]] as unknown as Vec[];
 const source={...square(),vertices:sparseVerts};
 expect(()=>applyMeshOps(source,[{op:'move',v:0,from:[0,0],to:[1,1]}])).toThrow(MESH_EDIT_INVALID_OP);
});

test('moveOps skips invalid ids, sparse vertices, and overflow additions',()=>{
 const session=new MeshEditSession({...square(),vertices:[[1e308,0],[10,0],[10,10],[0,10],[5,5]]});
 expect(session.moveOps([0],1e308,0)).toEqual([]);
 // Finite value near MAX_VALUE must not overflow to Infinity during 100x rounding.
 const safe=session.moveOps([0],0,1);
 expect(safe).toEqual([{op:'move',v:0,from:[1e308,0],to:[1e308,1]}]);
 expect(Number.isFinite(safe[0]!.op==='move'?safe[0]!.to[0]:NaN)).toBe(true);
 expect(session.moveOps([-1,1.5,NaN,99],1,0)).toEqual([]);
 const sparseBase={...session.view(),vertices:[,,session.view().vertices[2]!] as (Vec|null)[]};
 expect(session.moveOps([0,1],1,0,sparseBase)).toEqual([]);
});

test('hitMesh and verticesInBox guard non-finite coordinates, sparse holes, and huge edge lengths',()=>{
 expect(hitMesh([{x:0,y:0}],[],{x:NaN,y:0})).toBeNull();
 const sparsePts=[,{x:0,y:0}] as unknown as (OverlayPoint|null)[];
 expect(hitMesh(sparsePts,[{a:0,b:1},{a:1.5,b:1},{a:-1,b:1},{a:0,b:9}],{x:0,y:0})).toEqual({kind:'vertex',v:1});
 // Edge length 2e160 would overflow dx*dx+dy*dy to Infinity.
 const edgeHit:MeshHit|null=hitMesh([{x:-1e160,y:0},{x:1e160,y:0}],[{a:0,b:1}],{x:0,y:2});
 expect(edgeHit).toEqual({kind:'edge',a:0,b:1,t:0.5,at:{x:0,y:0}});
 expect(verticesInBox([{x:1,y:1},{x:NaN,y:1}],{x:0,y:0},{x:10,y:10})).toEqual([0]);
 expect(verticesInBox([{x:1,y:1}],{x:NaN,y:0},{x:10,y:10})).toEqual([]);
 expect(verticesInBox(sparsePts,{x:-1,y:-1},{x:1,y:1})).toEqual([1]);
});

test('invertAffine and screenDeltaToCrop reject non-finite entries and overflowed inverses',()=>{
 const badOffset:Affine={a:1,b:0,c:0,d:1,e:NaN,f:0};
 expect(invertAffine(badOffset)).toBeNull();
 expect(invertAffine({a:1e-10,b:0,c:0,d:1,e:1e308,f:0})).toBeNull();
 expect(screenDeltaToCrop({a:1,b:0,c:0,d:1,e:0,f:0},Infinity,0)).toBeNull();
 expect(screenDeltaToCrop({a:1e-10,b:0,c:0,d:1e-10,e:0,f:0},1e305,0)).toBeNull();
});

test('draftOps ignores prototype-inherited entries and writeMeshDraft avoids mutating prototype',()=>{
 const source=square();
 const proto=Object.create(null) as Record<string,{hash:string;ops:[]}>;
 proto[draftKey(source)]={hash:source.hash,ops:[]};
 const draft={...parseMeshDraft(''),entries:Object.create(proto) as Record<string,{hash:string;ops:[]}>};
 expect(draftOps(draft,source)).toBeNull();
 const protoTarget={...source,skin:'__proto__',slot:'__proto__',attachment:'__proto__'};
 const written=writeMeshDraft(parseMeshDraft(''),protoTarget,[{op:'add',at:[1,2]}]);
 expect(written.length).toBeGreaterThan(0);
 expect(Object.getPrototypeOf(parseMeshDraft(written).entries)).toBe(Object.prototype);
 expect(({} as Record<string,unknown>).hash).toBeUndefined();
});

test('projectCircle rejects non-finite, negative, and overflowed geometry',()=>{
 const id=(x:number,y:number)=>({x,y});
 expect(projectCircle(id,{center:{x:NaN,y:0},r:10,band:5})).toBeNull();
 expect(projectCircle(id,{center:{x:0,y:0},r:-1,band:5})).toBeNull();
 expect(projectCircle(id,{center:{x:0,y:0},r:10,band:-2})).toBeNull();
 expect(projectCircle(id,{center:{x:0,y:0},r:10,band:5,ry:-1})).toBeNull();
 const overflowProject=(x:number,y:number)=>({x:x<=0?-1e308:1e308,y});
 expect(projectCircle(overflowProject,{center:{x:0,y:0},r:10,band:5})).toBeNull();
 expect(projectCircle(id,{center:{x:0,y:0},r:1e308,band:1e308})).toBeNull();
});

test('circleLabelRects always terminates even with degenerate height or extreme coordinates',()=>{
 const overlappingInput:CircleLabelInput[]=[
  {center:{x:100,y:100},pxBand:10,width:40,height:15,row:0},
  {center:{x:100,y:100},pxBand:10,width:40,height:15,row:0},
 ];
 const overlapping=circleLabelRects(overlappingInput);
 expect(overlapping).toHaveLength(2);
 expect(overlapping[1]!.y).toBe(overlapping[0]!.y+overlapping[0]!.h+2);
 const zeroH=circleLabelRects([
  {center:{x:100,y:100},pxBand:10,width:40,height:0,row:0},
  {center:{x:100,y:100},pxBand:10,width:40,height:0,row:0},
 ]);
 expect(zeroH).toHaveLength(2);
 const huge=circleLabelRects([
  {center:{x:0,y:1e17},pxBand:10,width:40,height:15,row:0},
  {center:{x:0,y:1e17},pxBand:10,width:40,height:15,row:0},
 ]);
 expect(huge).toHaveLength(2);
 const negH=circleLabelRects([
  {center:{x:100,y:100},pxBand:10,width:40,height:-5,row:0},
  {center:{x:100,y:100},pxBand:10,width:40,height:-5,row:0},
 ]);
 expect(negH).toHaveLength(2);
});

test('captureRigGeometry diagnoses sparse triangles and rejects overflowed bone length',()=>{
 const sparseTri=[0,,2] as unknown as number[];
 const frame={order:[{slot:'m',kind:'mesh',vertices:[0,0,10,0,0,10],triangles:sparseTri}]} as unknown as PosedFrame;
 const player:OverlayPlayer={
  posedFrame:()=>frame,
  bone:()=>({x:1e308,y:0,a:1,b:0,c:0,d:1,active:true} as never),
 };
 const geometry=captureRigGeometry(player,[{name:'b',length:1e308}],{mesh:true,bones:true});
 expect(geometry.warnings.some(w=>w.includes('triangle index outside'))).toBe(true);
 expect(geometry.warnings.some(w=>w.includes('invalid declared length'))).toBe(true);
 expect(geometry.bones).toEqual([]);
});

test('RigOverlays.redraw guards overflow canvas bounds, restores ctx on projection throw, and ignores sparse/non-finite overlays',()=>{
 let saved=0,restored=0;
 const ctx={
  save(){saved++;},
  restore(){restored++;},
  setTransform(){},
  clearRect(){},
  beginPath(){},
  rect(){},
  clip(){},
  moveTo(){},
  lineTo(){},
  closePath(){},
  fill(){},
  stroke(){},
  fillRect(){},
  strokeRect(){},
  setLineDash(){},
  arc(){},
  ellipse(){},
  measureText:()=>({width:10}),
  fillText(){},
 };
 const canvas={style:{pointerEvents:'auto'},clientWidth:100,clientHeight:100,width:100,height:100,getContext:()=>ctx} as unknown as HTMLCanvasElement;
 const rigRoot={style:{visibility:'visible'}} as unknown as HTMLElement;
 const overlays=new RigOverlays({canvas,rigRoot});
 const settings={images:true,mesh:false,bones:false,meshOpacity:1};
 const player:OverlayPlayer={posedFrame:()=>({order:[]}),bone(){throw new Error('unused');}};
 try{
  // Overflow canvas pixel width/height returns OVERLAY_BOUNDS_INVALID without throwing.
  (canvas as {clientWidth:number}).clientWidth=1e308;
  const overflow=overlays.refresh({player,bones:[],project:(x,y)=>({x,y}),settings,dpr:10});
  expect(overflow.available).toBe(false);
  expect(overflow.warnings).toContain('OVERLAY_BOUNDS_INVALID');

  // Sparse region points and non-finite edit.box do not throw.
  (canvas as {clientWidth:number}).clientWidth=100;
  const colors={veil:'rgba(0,0,0,0.5)',edge:'#00f',hull:'#f00',constraint:'#0f0',removed:'#ff0',vertex:'#fff',ink:'#000',selected:'#f0f',added:'#0ff',hover:'#fff',box:'#888',boxFill:'#888'};
  const ok=overlays.refresh({
   player,bones:[],project:(x,y)=>({x,y}),settings,dpr:1,
   clip:{x:NaN,y:0,width:10,height:10},
   regions:[{name:'r',points:[{x:0,y:0},,{x:10,y:10}] as OverlayPoint[],stroke:'#f00',fill:'#f00'}],
   meshEdit:{triangles:[[{x:0,y:0},,{x:10,y:10}] as OverlayPoint[]],edges:[],ghosts:[],vertices:[],box:{from:{x:NaN,y:0},to:{x:10,y:10}},colors},
  });
  expect(ok.available).toBe(true);

  // Exception inside project still restores canvas context.
  const beforeSaved=saved,beforeRestored=restored;
  expect(()=>overlays.redraw({
   player,bones:[],settings,dpr:1,
   regions:[{name:'boom',points:[{x:0,y:0},{x:1,y:0},{x:0,y:1}],stroke:'#f00',fill:'#f00'}],
   project(){throw new Error('PROJECT_BOOM');},
  } as never)).toThrow('PROJECT_BOOM');
  expect(saved-beforeSaved).toBe(1);
  expect(restored-beforeRestored).toBe(1);
 }finally{overlays.dispose();}
});
