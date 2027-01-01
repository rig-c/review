import {expect,test} from 'bun:test';
import {bindMeshEditor,cropFromWorld,meshEditShortcut,meshEditSource,type MeshEditorHost} from '../web/mesh-editor.ts';
import {getLanguagePreference,setLanguagePreference,t} from '../web/i18n.ts';
import {TestElement} from './helpers/i18n-dom.ts';

const mapping={available:true as const,crop:{w:10,h:20},basis:'test',toWorld:(x:number,y:number)=>({x:x/2,y:-y})};
const geometry={slot:'__proto__',skin:'default',attachment:'constructor',vertices:[-3,0,5,0,0,5],triangles:[0,1,2],hull:3};
function source(changes:Partial<typeof geometry>={},crop=mapping.crop){
 const {slot,skin,attachment,vertices,triangles,hull}=geometry;
 const entry={kind:'mesh',vertices:{weighted:false,xy:vertices},triangles,hull};
 const model={spec:'rigc-compiled/3',slots:[{name:slot,bone:'root'}],skins:[{name:skin,attachments:{[slot]:{[attachment]:entry}}}]};
 return meshEditSource({slot,model,mapping:{...mapping,crop},
  pose:()=>({skin:null,identity:{skin,attachment},reason:null,readMesh:()=>({...geometry,...changes})})});
}

test('literal prototype names and negative crop coordinates survive a valid setup read',()=>{
 expect(source()).toMatchObject({ok:true,source:{slot:'__proto__',attachment:'constructor',vertices:[[-6,-0],[10,0],[0,-5]]}});
});
for(const key of ['__proto__','constructor']){
 test('inherited keyboard entry is not a mesh mode: '+key,()=>{
  expect(meshEditShortcut({key,target:null,shiftKey:false,altKey:false,metaKey:false,ctrlKey:false},
   {active:true,mode:'modify',selected:1})).toBeNull();
 });
}
test('non-finite public vertices are refused',()=>{
 for(const x of [NaN,Infinity,-Infinity])expect(source({vertices:[x,0,5,0,0,5]})).toMatchObject({ok:false,code:expect.stringContaining('MESH_EDIT_SOURCE_MISMATCH')});
});
test('inverse scaling cannot admit an overflowing finite setup coordinate',()=>{
 expect(source({vertices:[-Number.MAX_VALUE,0,5,0,0,5]})).toEqual({ok:false,code:'MESH_EDIT_MAPPING_SINGULAR'});
});
test('crop dimensions must be positive and finite even when the affine samples look valid',()=>{
 for(const extent of [-1,0,NaN,Infinity]){
  expect(cropFromWorld({...mapping,crop:{w:10,h:extent}})).toBeNull();
  expect(source({},{w:extent,h:5})).toEqual({ok:false,code:'MESH_EDIT_MAPPING_SINGULAR'});
 }
});
test('a public hull cannot be negative, fractional or extend beyond the vertex list',()=>{
 for(const hull of [-1,1.5,4,Infinity])expect(source({hull})).toMatchObject({ok:false,code:expect.stringContaining('MESH_EDIT_SOURCE_MISMATCH')});
});
test('incomplete triangles and invalid indices cannot enter a mesh session',()=>{
 for(const triangles of [[-1,1,2],[0,2],[0,1,3],[0,1,NaN]])expect(source({triangles})).toMatchObject({ok:false,code:expect.stringContaining('MESH_EDIT_SOURCE_MISMATCH')});
});

async function mountedEditor(check:(editor:ReturnType<typeof bindMeshEditor>,node:(id:string)=>TestElement,events:string[])=>void,job?:'read-only'){
 const saved=new Map<string,PropertyDescriptor|undefined>(),events:string[]=[];
 const globals={document:new EventTarget(),window:new EventTarget(),Element:TestElement,MutationObserver:class {observe(){}disconnect(){}}};
 const nodes=new Map<string,TestElement>();
 const node=(id:string)=>{
  const prior=nodes.get(id);if(prior)return prior;
  const target=new EventTarget(),element=new TestElement('button');
  Object.assign(element,{addEventListener:target.addEventListener.bind(target),removeEventListener:target.removeEventListener.bind(target),
   dispatchEvent:target.dispatchEvent.bind(target),setAttribute:(key:string,value:string)=>{events.push(id+'.'+key);element.attrs.set(key,value);},
   setPointerCapture:()=>events.push('captured'),hasPointerCapture:()=>true,releasePointerCapture:()=>events.push('released')});
  nodes.set(id,element);return element;
 };
 node('create').dataset.meshMode='create';
 node('mesh-editor-bar').querySelectorAll=()=>[node('create')];
 let entered!:()=>void;const ready=new Promise<void>(resolve=>{entered=resolve;});
 const host={job,root:{getElementById:node,querySelectorAll:()=>[]},pane:node('pane'),canvas:node('canvas'),
  source:()=>source(),inspector:()=> 'rig',mapping:()=>mapping,project:()=>mapping.toWorld,
  applied:()=>false,pause:()=>{},changed:()=>{events.push('changed');entered();},download:()=>events.push('download'),token:String};
 for(const [key,value] of Object.entries(globals)){
  saved.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
  Object.defineProperty(globalThis,key,{configurable:true,value});
 }
 try{
  const editor=bindMeshEditor(host as unknown as MeshEditorHost);
  try{
   node('mesh-edit').dispatchEvent(new Event('click'));
   await ready;
   expect(editor.active()).toBe(true);events.length=0;
   check(editor,node,events);
  }finally{editor.dispose();}
 }finally{
  for(const [key,descriptor] of saved)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else Reflect.deleteProperty(globalThis,key);
 }
}

test('unchanged editor sync preserves both button attributes and the status text node',async()=>{
 await mountedEditor((editor,node,events)=>{
  const status=node('mesh-editor-status'),text=status.childNodes[0];
  expect(text).toBeDefined();
  editor.sync();
  expect(events).toEqual([]);
  expect(status.childNodes[0]).toBe(text);
  node('create').dispatchEvent(new Event('click'));
  expect(node('create').getAttribute('aria-pressed')).toBe('true');
  expect(status.textContent).toContain('click empty space');
 });
});

test('disposing the editor retires mode, toggle and download callbacks on retained controls',async()=>{
 await mountedEditor((editor,node,events)=>{
  editor.dispose();events.length=0;
  for(const id of ['mesh-download','create','mesh-edit'])node(id).dispatchEvent(new Event('click'));
  expect(events).toEqual([]);
 });
});

const pointer=(type:string,x:number)=>Object.assign(new Event(type),{pointerId:1,isPrimary:true,button:0,clientX:x,clientY:100});
test('invalid pointer geometry cannot start a selection box',async()=>{
 await mountedEditor((editor,node,events)=>{
  node('pane').dispatchEvent(pointer('pointerdown',NaN));
  expect(editor.overlay()?.box).toBeUndefined();
  expect(events).toEqual([]);
 });
});
test('a finite drag whose width overflows never reaches the canvas box',async()=>{
 await mountedEditor((editor,node)=>{
  node('pane').dispatchEvent(pointer('pointerdown',-Number.MAX_VALUE));
  node('pane').dispatchEvent(pointer('pointermove',Number.MAX_VALUE));
  const box=editor.overlay()?.box;
  expect(box&&Number.isFinite(box.to.x-box.from.x)).toBe(true);
 });
});
test('disposal releases a held pointer even before pointerup',async()=>{
 await mountedEditor((editor,node,events)=>{
  node('pane').dispatchEvent(pointer('pointerdown',100));
  expect(events).toContain('captured');
  editor.dispose();
  expect(events).toContain('released');
 });
});

test('a repeated pointer position does not repaint an identical selection box',async()=>{
 await mountedEditor((_editor,node,events)=>{
  const pane=node('pane');pane.dispatchEvent(pointer('pointerdown',100));
  pane.dispatchEvent(pointer('pointermove',110));events.length=0;
  pane.dispatchEvent(pointer('pointermove',110));
  expect(events).toEqual([]);
 });
});
test('switching sub-mode releases the previous drag immediately',async()=>{
 await mountedEditor((editor,node,events)=>{
  node('pane').dispatchEvent(pointer('pointerdown',100));
  node('create').dispatchEvent(new Event('click'));
  expect(editor.overlay()?.box).toBeUndefined();
  expect(events).toContain('released');
 });
});

test('the pretranslated job readout returns to English after a language change',async()=>{
 const previous=getLanguagePreference();
 try{
  setLanguagePreference('en');
  await mountedEditor((editor,node)=>{
   const status=node('mesh-editor-status'),english=status.textContent;
   setLanguagePreference('ko');
   expect(status.textContent).toContain(t('JOB_REVIEW_READ_ONLY'));
   expect(status.textContent).not.toBe(english);
   const korean=status.childNodes[0];editor.sync();
   expect(status.childNodes[0]).toBe(korean);
   setLanguagePreference('en');
   expect(status.textContent).toBe(english);
  },'read-only');
 }finally{setLanguagePreference(previous);}
});
