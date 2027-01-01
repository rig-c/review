import { openCompareCamera } from './helpers/compare-camera-687.ts';
import { syncStageLayout } from '../web/view-controls.ts';
import { createViewportController, createViewportState } from '../web/viewport-controller.ts';
import { createRigViewportProvider } from '../web/rig-viewport-provider.ts';
import { singleCameraWiring } from './helpers/viewport-387-wiring.ts';
import {
  cameraFrame,
  cameraSignature,
  cameraFromSignature,
  assertCameraView,
  boundsFitSignature,
  dragSignature,
  zoomSignature,
} from '../web/camera-view.ts';
import { test, expect } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { feedbackTargetNames } from '../src/feedback-validation.ts';
import { eventSelection } from '../web/report-view.ts';

test('actual single camera adapters synchronize normalized views by default, then preserve independent panes and active toolbar behavior',async()=>{
 const functions=singleCameraWiring;
 const script=`function open(deps){const {createViewportController,createViewportState,createRigViewportProvider,cameraFrame,cameraSignature,cameraFromSignature,assertCameraView,boundsFitSignature,dragSignature,zoomSignature}=deps;let zoom=1,referenceZoom=1,cameraCenter=null,referenceCenter=null,cameraSync=true,activeCamera='rig';let selected=null,selectedBounds=null;const statuses=[];const parts={value:()=>selected,bounds:()=>selectedBounds},message=(value,error=false)=>{statuses.push({value,error});};const cameraFrames={},referenceSize={width:1920,height:1080},player={},assets={stage:{x:-300,y:80,width:200,height:600}};let fits=0;const nodes=new Map();const el=id=>{if(!nodes.has(id))nodes.set(id,{clientWidth:id.startsWith('rig')?600:300,clientHeight:id.startsWith('rig')?400:800,hidden:false,checked:true,textContent:''});return nodes.get(id);};const input=el,button=el,text=(id,value)=>{el(id).textContent=value;},fitCamera=()=>{fits++;};${functions};return {edge:()=>{referenceSize.width=2*Number.MAX_SAFE_INTEGER-1000;referenceCenter=null;},wheel:zoomViewport,pan:panCamera,sync:setCameraSync,zoom:zoomCamera,fit:fitActiveCamera,part:(value,bounds)=>{selected=value;selectedBounds=bounds;},status:()=>statuses.at(-1),hide:target=>{el(target+'-pane').hidden=true;},state:()=>({sync:cameraSync,active:activeCamera,rig:{zoom,center:cameraCenter},reference:{zoom:referenceZoom,center:referenceCenter},rigSignature:cameraSignature(paneCamera('rig'),paneFrame('rig',true)),referenceSignature:cameraSignature(paneCamera('reference'),paneFrame('reference',true))})};}`;
 const code=new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(script);
 type State={sync:boolean;active:string;rig:{zoom:number;center:{x:number;y:number}|null};reference:{zoom:number;center:{x:number;y:number}|null};rigSignature:{zoom:number;pan:{x:number;y:number}};referenceSignature:{zoom:number;pan:{x:number;y:number}}};
 const app=new Function('deps',code+';return open(deps);')({createViewportController,createViewportState,createRigViewportProvider,cameraFrame,cameraSignature,cameraFromSignature,assertCameraView,boundsFitSignature,dragSignature,zoomSignature}) as {edge():void;wheel(target:string,delta:number):void;pan(target:string,dx:number,dy:number):void;sync(value:boolean):void;zoom(value:number):void;fit(target?:string):void;part(value:unknown,bounds:unknown):void;status():{value:string;error:boolean}|undefined;hide(target:string):void;state():State};
 app.wheel('reference',-1);expect(app.state()).toMatchObject({sync:true,active:'reference',rig:{zoom:1.1},reference:{zoom:1.1}});
 app.pan('rig',120,60);expect(app.state().rigSignature.pan.x).toBeCloseTo(.2,12);expect(app.state().referenceSignature.pan.x).toBeCloseTo(.2,12);expect(app.state().referenceSignature.pan.y).toBeCloseTo(.15,12);expect(app.state().rig.center!.y).toBeGreaterThan(380);expect(app.state().reference.center!.y).toBeLessThan(540);
 app.sync(false);const prior=app.state().rig;app.wheel('reference',-1);app.pan('reference',30,-40);expect(app.state().rig).toEqual(prior);const ref=app.state().reference;app.zoom(1.25);expect(app.state().reference.zoom).toBeCloseTo(ref.zoom*1.25,12);expect(app.state().rig).toEqual(prior);
 app.sync(true);expect(app.state().rigSignature.zoom).toBe(app.state().referenceSignature.zoom);expect(app.state().rigSignature.pan.x).toBeCloseTo(app.state().referenceSignature.pan.x,12);app.fit();expect(app.state().rigSignature.pan).toEqual({x:0,y:0});expect(app.state().referenceSignature.pan).toEqual({x:0,y:0});
 app.sync(false);app.hide('reference');const hidden=app.state().reference;app.wheel('rig',-1);expect(app.state().reference).toEqual(hidden);for(let n=0;n<100;n++)app.wheel('rig',-1);expect(app.state().rig.zoom).toBe(8);for(let n=0;n<100;n++)app.wheel('rig',1);expect(app.state().rig.zoom).toBe(.25);
 const selected=new Function('deps',code+';return open(deps);')({createViewportController,createViewportState,createRigViewportProvider,cameraFrame,cameraSignature,cameraFromSignature,assertCameraView,boundsFitSignature,dragSignature,zoomSignature}) as typeof app;selected.part({side:'single',slot:'mesh',mode:'context'},{x:-160,y:200,width:20,height:80});selected.fit('rig');expect(selected.state().rig.center!.x).toBeCloseTo(-150,10);expect(selected.state().rig.center!.y).toBeCloseTo(240,10);expect(selected.state().referenceSignature.pan.x).toBeCloseTo(selected.state().rigSignature.pan.x,10);selected.sync(false);const selectedRef=selected.state().reference;selected.part({side:'single',slot:'mesh',mode:'solo'},{x:-100,y:300,width:40,height:100});selected.fit('rig');expect(selected.state().reference).toEqual(selectedRef);const absent=selected.state();selected.part({side:'single',slot:'hidden',mode:'solo'},null);selected.fit('rig');expect(selected.state()).toEqual(absent);expect(selected.status()).toEqual({value:'PART_FIT_UNAVAILABLE: selected slot has no positive drawn bounds.',error:true});const refusal=selected.status();selected.zoom(1.1);expect(selected.status()).toEqual(refusal);const priorFailure=selected.state();selected.part({side:'single',slot:'extreme',mode:'solo'},{x:1e20,y:300,width:40,height:100});expect(()=>selected.fit('rig')).toThrow('VIEW_CAMERA_RANGE');expect(selected.state()).toEqual(priorFailure);expect(selected.status()).toEqual(refusal);selected.part({side:'single',slot:'mesh',mode:'solo'},{x:-100,y:300,width:40,height:100});selected.fit('rig');expect(selected.status()).toEqual({value:'Selected slot fitted.',error:false});
 const overflow=new Function('deps',code+';return open(deps);')({createViewportController,createViewportState,createRigViewportProvider,cameraFrame,cameraSignature,cameraFromSignature,assertCameraView,boundsFitSignature,dragSignature,zoomSignature}) as typeof app;overflow.edge();const before=overflow.state();expect(()=>overflow.pan('rig',-65536,0)).toThrow('VIEW_CAMERA_RANGE');expect(overflow.state()).toEqual(before);overflow.sync(false);overflow.pan('rig',-65536,0);const independent=overflow.state();expect(()=>overflow.sync(true)).toThrow('VIEW_CAMERA_RANGE');expect(overflow.state()).toEqual(independent);
});

test('a report marker selects its declared bone or slot in the existing rig selection',async()=>{
 const source=await readFile(new URL('../web/main.ts',import.meta.url),'utf8');
 const report=await readFile(new URL('../web/report-view.ts',import.meta.url),'utf8');
 const start=report.indexOf('function selectReportTarget('),end=report.indexOf('function chooseReportEvent(',start);
 expect(start).toBeGreaterThan(0);expect(end).toBeGreaterThan(start);
 const stageSelection=source.match(/selectTarget:(target=>\{if\(target\.kind==='bone'\)[^\n]+\}),/);
 expect(stageSelection).not.toBeNull();
 const code=new Bun.Transpiler({loader:'ts'}).transformSync('const selectTarget='+stageSelection![1]+';'+report.slice(start,end));
 const selected:unknown[]=[];
 const scope={
  selectedReportEvent:{targets:[{kind:'bone',name:'elbow'},{kind:'slot',name:'shirt'}]},
  selectedReportTarget:undefined as number|undefined,eventSelection,feedbackTargetNames,
  catalog:()=>({rig:'actual-rig',bones:['elbow'],slots:['shirt']}),
  animationPanel:{select:(target:unknown)=>selected.push(target)},
  parts:{value:()=>({mode:'solo'}),select:(target:unknown)=>selected.push(target)},
 };
 const select=new Function('scope','with(scope){'+code+';return selectReportTarget;}')(scope);
 select();expect(selected).toEqual([]);
 scope.selectedReportTarget=0;select();
 scope.selectedReportTarget=1;select();
 scope.selectedReportEvent.targets[1]!.name='missing';select();
 expect(selected).toEqual([{kind:'bone',name:'elbow'},{side:'single',slot:'shirt',mode:'solo'}]);
});

test('synchronous aspect refresh uses the same stable orientation as resize observation',()=>{const area={clientWidth:628,clientHeight:789,dataset:{orientation:'horizontal'}};expect(syncStageLayout(area)).toBe(true);expect(area.dataset.orientation).toBe('vertical');expect(syncStageLayout(area)).toBe(false);area.clientWidth=900;expect(syncStageLayout(area)).toBe(true);expect(area.dataset.orientation).toBe('horizontal');});

test('actual compare camera adapters keep A/B/reference independent OFF, synchronize ON and restore divergent legacy regions',async()=>{
 const app=await openCompareCamera();
 app.pan('reference',60,120);for(const target of ['a','b']){expect(app.signature(target).pan.x).toBeCloseTo(.2,12);expect(app.signature(target).pan.y).toBeCloseTo(.15,12);}expect(app.state().scales.a).not.toBe(app.state().scales.b);
 app.sync(false);const frozen=structuredClone(app.state().view.cameras);app.pan('b',40,-60);expect(app.state().view.cameras.a).toEqual(frozen.a);expect(app.state().view.cameras.reference).toEqual(frozen.reference);expect(app.state().view.cameras.b).not.toEqual(frozen.b);
 await app.remote({type:'camera',target:'a',zoom:2,pan:{x:120,y:80}});expect(app.signature('a').pan.x).toBeCloseTo(.2,12);expect(app.signature('b').zoom).toBe(1);const priorReference=app.state().view.cameras.reference;
 await app.remote({type:'camera',target:'rig',zoom:3,pan:{x:60,y:40}});expect(app.signature('a').zoom).toBe(3);expect(app.signature('b').zoom).toBe(3);expect(app.signature('a').pan.x).toBeCloseTo(app.signature('b').pan.x,12);expect(app.state().view.cameras.reference).toEqual(priorReference);
 app.pan('b',80,30);const bookmark=app.bookmark(),legacy={...bookmark,view:{...bookmark.view}};delete legacy.view.cameraSync;delete legacy.view.activeCamera;
 app.sync(true);expect(app.state().view.activeCamera).toBe('b');for(const target of ['a','reference'])expect(app.signature(target).pan.x).toBeCloseTo(app.signature('b').pan.x,12);
 await app.restore(legacy);expect(app.state().view.cameraSync).toBe(false);for(const target of ['a','b','reference'] as const){expect(app.state().view.cameras[target]!.center.x).toBeCloseTo(bookmark.view.cameras[target]!.center.x,10);expect(app.state().view.cameras[target]!.center.y).toBeCloseTo(bookmark.view.cameras[target]!.center.y,10);expect(app.state().view.cameras[target]!.zoom).toBeCloseTo(bookmark.view.cameras[target]!.zoom,10);}
 app.part({side:'b',slot:'mesh',mode:'context'},{x:-150,y:200,width:30,height:90});app.sync(false);const fixedA=structuredClone(app.state().view.cameras.a),fixedRef=structuredClone(app.state().view.cameras.reference);app.fit('b');expect(app.state().view.cameras.b!.center.x).toBeCloseTo(-135,10);expect(app.state().view.cameras.b!.center.y).toBeCloseTo(245,10);expect(app.state().view.cameras.a).toEqual(fixedA);expect(app.state().view.cameras.reference).toEqual(fixedRef);app.sync(true);app.fit('b');expect(app.signature('a').pan.x).toBeCloseTo(app.signature('b').pan.x,10);expect(app.signature('reference').pan.y).toBeCloseTo(app.signature('b').pan.y,10);app.part({side:'b',slot:'hidden',mode:'solo'},null);const noBounds=app.state();app.fit('b');expect(app.state()).toEqual(noBounds);expect(app.status()).toEqual({value:'PART_FIT_UNAVAILABLE: selected slot has no positive drawn bounds.',error:true});const refusal=app.status();app.zoom(1.1,'b');expect(app.status()).toEqual(refusal);const failedState=app.state();app.part({side:'b',slot:'extreme',mode:'solo'},{x:1e20,y:200,width:30,height:90});expect(()=>app.fit('b')).toThrow('VIEW_CAMERA_RANGE');expect(app.state()).toEqual(failedState);expect(app.status()).toEqual(refusal);app.part({side:'b',slot:'mesh',mode:'solo'},{x:-150,y:200,width:30,height:90});app.fit('b');expect(app.status()).toEqual({value:'Selected slot fitted.',error:false});app.part(null,null);
 const before=app.state();const invalid={...legacy,view:{...legacy.view,cameras:{...legacy.view.cameras,b:{...legacy.view.cameras.b!,visible:{...legacy.view.cameras.b!.visible,width:1e12,height:1e12}}}}};await expect(app.restore(invalid)).rejects.toThrow('VIEW_CAMERA_RANGE');expect(app.state().view).toEqual(before.view);
 app.sync(true);app.edge();const groupBefore=app.state().view;await expect(app.remote({type:'camera',target:'a',zoom:1,pan:{x:-65536,y:0}})).rejects.toThrow('VIEW_CAMERA_RANGE');expect(app.state().view).toEqual(groupBefore);
 app.sync(false);await app.remote({type:'camera',target:'a',zoom:1,pan:{x:-65536,y:0}});const offBefore=app.state().view;await expect(app.remote({type:'camera-sync',value:true})).rejects.toThrow('VIEW_CAMERA_RANGE');expect(app.state().view).toEqual(offBefore);
});
