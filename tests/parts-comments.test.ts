import {useTemporaryReviewState} from './helpers/temporary-review-state.ts';
useTemporaryReviewState();
import {beforeAll,expect,test} from 'bun:test';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {writePartsPackage} from './helpers/parts-package.ts';
import {buildVerdict,loadPartsView,readVerdict,readPartsVerdictExport,verdictSource,exportPartsVerdict,partsViewJson,type PartsViewPackage} from '../src/parts-view.ts';
import {preparePartsComment,validateStoredPartsComment} from '../src/parts-comment-crops.ts';
import {resolvedCropPath,storePngCrop,validatePngCrop,validatePngCropMetadata} from '../src/comment-crops.ts';
import {parsePartsComment,parsePartsIssue,assertPartsIssueBinding,snapImageRegion} from '../src/parts-comment.ts';
import {parseStageComment} from '../src/stage-comment.ts';
import {commentFixture,candidate,legacyCandidate} from './helpers/parts-comments-package.ts';
import {seedPartsVerdictFixture} from './helpers/parts-verdict-fixture.ts';
import {parseCommentsAct,parseCommentsPartsVerdict} from '../src/job-host.ts';
import commentsLegacy from './fixtures/comments-contract-legacy.json';

test('#646 crop metadata and actual PNG validation share the existing bounded identity rules', () => {
 const png=PNG.sync.write(new PNG({width:2,height:3})),sha256=createHash('sha256').update(png).digest('hex');
 const metadata={path:`comment-crops/${sha256}.png`,sha256,width:2,height:3};
 expect(()=>validatePngCropMetadata(metadata)).not.toThrow();
 expect(validatePngCrop({...metadata,png:'data:image/png;base64,'+png.toString('base64')})).toEqual(png);
 for(const change of [{width:0},{height:16385},{width:4097,height:4097},{path:'other.png'},{sha256:'bad'}]) {
  expect(()=>validatePngCropMetadata({...metadata,...change})).toThrow('COMMENT_CROP_INVALID: bounded content-addressed PNG required');
  expect(()=>validatePngCrop({...metadata,...change,png:'data:image/png;base64,'+png.toString('base64')})).toThrow('COMMENT_CROP_INVALID: bounded content-addressed PNG required');
 }
});

test('#646 literal Parts/4 normal reader retains original saved-file hash and never rewrites history', async () => {
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'646-literal-parts-'));
 try {
  const literal=commentsLegacy.records.parts,raw=JSON.parse(literal.raw),file=raw.source.files[0],verdictPath=join(root,'parts-review.json');
  await writeFile(join(root,'parts.json'),'{}');await writeFile(verdictPath,literal.raw);
  // Metadata-only control: exercises the actual file reader/exporter, with no image/render claim.
  const pkg={mode:'parts',items:[],flags:[],files:[{abs:join(root,'parts.json'),bytes:file.bytes,sha256:file.sha256}],flagFiles:[],verdictPath,imagePaths:[]} as unknown as PartsViewPackage;
  expect((await readVerdict(pkg)).verdict!.schema).toBe('rig-review-parts-verdict/4');
  expect(JSON.parse((await readPartsVerdictExport(pkg,'json'))!).savedFileSha256).toBe(literal.sha256);
  expect(await readFile(verdictPath,'utf8')).toBe(literal.raw);
  expect(await readFile(join(root,'parts.json'),'utf8')).toBe('{}');
 } finally {await rm(root,{recursive:true,force:true});}
});

test('#646 Parts anchor reuses native crop codec, declared source and exact text limits', async () => {
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'646-parts-'));
 try {
  const pkg=await commentFixture(root),one=await preparePartsComment(pkg,candidate(pkg)),{summary,...anchor}=one;
  const old=JSON.parse(commentsLegacy.records['@5'].raw);
  const source={...old.source,sourceHash:one.sourceHash,parts:{...old.source.parts,images:one.parts.map(part=>({role:'part',path:`parts/${part.name}.png`,sha256:part.imageHash}))}};
  const act={...old,schema:'rig-review/act@6',source,value:{verdict:'changes-requested',comments:[{text:summary,anchor}]}};
  expect(parseCommentsAct(act).value.comments[0]!.anchor).toEqual(anchor);
  expect(()=>parseCommentsAct({...act,value:{...act.value,comments:[{text:'x'.repeat(1001),anchor}]}})).toThrow('JOB_ACT_INVALID');
  expect(()=>parseCommentsAct({...act,value:{verdict:'approved',comments:act.value.comments}})).toThrow('JOB_ACT_INVALID');
  expect(()=>parseCommentsAct({...act,source:{...source,sourceHash:'0'.repeat(64)}})).toThrow('JOB_ACT_INVALID');
  expect(()=>parseCommentsAct({...act,source:{...source,parts:{...source.parts,images:[]}}})).toThrow('JOB_ACT_INVALID');
  expect(()=>parseCommentsAct({...act,value:{...act.value,comments:[{text:summary,anchor:{...anchor,crop:{...anchor.crop,sha256:'0'.repeat(64)}}}]}})).toThrow('JOB_ACT_INVALID');
  const sourceIdentity=verdictSource(pkg);
  const verdict={schema:'rig-review-parts-verdict/5',mode:'parts',tool:{name:'@rig-c/review',version:'2.11.0'},source:sourceIdentity,status:'changes-requested',comments:[{text:summary,anchor}],updatedAt:'2020-01-03T00:00:00.000Z'};
  expect(parseCommentsPartsVerdict(verdict).comments).toEqual(verdict.comments);
 } finally {await rm(root,{recursive:true,force:true});}
});
// Prime the implicit spawn environment before any per-test state exists; children must get explicit state.
beforeAll(async()=>{const warmup=Bun.spawn([process.execPath,'-e','void 0'],{stdout:'ignore',stderr:'pipe'});expect(await warmup.exited).toBe(0);});
test('parts issues (/2): item and assembled multi-part records round-trip in verdict/4 and both exports; decoded server native RGBA equals original subrect including alpha',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-comments-'));try{const pkg=await commentFixture(root),before=await Promise.all(pkg.files.map(f=>readFile(f.abs))),one=await preparePartsComment(pkg,candidate(pkg)),frontHash=pkg.files.find(f=>f.abs===pkg.imagePaths[2])!.sha256,two=await preparePartsComment(pkg,{...candidate(pkg),id:'comment-two',summary:'Assembled multi-part seam',parts:[{name:'back_defect',imageHash:one.parts[0]!.imageHash},{name:'front',imageHash:frontHash}],imageRegion:null,rigRegion:{x:2,y:11,width:8,height:9},nativeCrop:null,view:{...one.view,mode:'assembled',camera:{...one.view.camera,zoom:0.25}}});
 expect(two.nativeCrop).toBeNull();
 expect(two.view.camera.zoom).toBe(0.25);
 const body={status:'changes-requested',issues:[one,two]};
 const saved=await seedPartsVerdictFixture(pkg,body);expect(saved.schema).toBe('rig-review-parts-verdict/4');
 const anonymous=(await readVerdict(pkg)).verdict!;expect(anonymous.issues).toEqual([one,two]);expect(anonymous.by).toBeUndefined();
 await seedPartsVerdictFixture(pkg,body,'alice');expect((await readVerdict(pkg)).verdict).toEqual({...saved,by:'alice'});
 expect(buildVerdict(pkg,{...body,by:'forged-browser-by'},'test').by).toBeUndefined();
 const crop=PNG.sync.read(await readFile(resolvedCropPath(one.nativeCrop!.path))),original=PNG.sync.read(await readFile(pkg.imagePaths[0]!));const expected=[];for(let y=3;y<12;y++)expected.push(...original.data.subarray((y*30+2)*4,(y*30+10)*4));expect([...crop.data]).toEqual(expected);expect(new Set([...crop.data].filter((_,i)=>i%4===3)).size).toBeGreaterThan(2);
 for(const format of ['json','issue'] as const){const out=exportPartsVerdict(saved,format);expect(out).toContain('back_defect');expect(out).toContain('front');for(const c of [one,two]){expect(out).toContain(c.summary);expect(out).toContain(c.crop.sha256);expect(out).toContain(c.crop.path);}expect(out).toContain(one.nativeCrop!.sha256);expect(out).toContain(one.nativeCrop!.path);expect(out).toContain('2.125');expect(out).toContain('11.375');expect(out).not.toContain('data:image');}
 expect(await Promise.all(pkg.files.map(f=>readFile(f.abs)))).toEqual(before);
 const cleanParts=Object.fromEntries(pkg.items.map(i=>[i.name,{outcome:'clean',note:''}]));
 await writeFile(pkg.verdictPath,JSON.stringify({schema:'rig-review-parts-verdict/1',mode:'parts',tool:saved.tool,source:saved.source,status:'approved',parts:cleanParts,updatedAt:saved.updatedAt}));
 expect((await readVerdict(pkg)).verdict).toMatchObject({schema:'rig-review-parts-verdict/4',status:'approved',issues:[]});
 const legacyComment={...legacyCandidate(pkg),nativeCrop:one.nativeCrop};
 await writeFile(pkg.verdictPath,JSON.stringify({schema:'rig-review-parts-verdict/2',mode:'parts',tool:saved.tool,source:saved.source,status:'changes-requested',parts:{...cleanParts,back_defect:{outcome:'flagged',note:'covered by comment'}},comments:[legacyComment],updatedAt:saved.updatedAt}));
 expect((await readVerdict(pkg)).verdict!.issues).toEqual([one]);
 await writeFile(pkg.verdictPath,JSON.stringify({schema:'rig-review-parts-verdict/2',mode:'parts',tool:saved.tool,source:saved.source,status:'changes-requested',parts:{...cleanParts,back_defect:{outcome:'flagged',note:'bare flagged note'},front:{outcome:'flagged',note:'second bare note'}},comments:[legacyComment],updatedAt:saved.updatedAt}));
 const legacyRead=await readVerdict(pkg);expect(legacyRead.verdict).toBeNull();expect(legacyRead.legacy).toEqual({schema:'rig-review-parts-verdict/2',status:'changes-requested',readOnly:true,code:'PARTS_VERDICT_LEGACY_FORMAT',flaggedCount:1,flaggedParts:[{name:'front',note:'second bare note'}],issues:[one]});
 expect(partsViewJson(pkg,legacyRead)).toMatchObject({verdict:null,legacyVerdict:legacyRead.legacy});
 const legacyJson=JSON.parse((await readPartsVerdictExport(pkg,'json'))!);
 expect(legacyJson).toMatchObject({schema:'rig-review-parts-verdict/2',status:'changes-requested',parts:{front:{outcome:'flagged',note:'second bare note'}}});
 const pendingParts=Object.fromEntries(pkg.items.map(i=>[i.name,{outcome:'pending',note:''}]));
 await writeFile(pkg.verdictPath,JSON.stringify({schema:'rig-review-parts-verdict/1',mode:'parts',tool:saved.tool,source:saved.source,status:'pending',parts:pendingParts,updatedAt:saved.updatedAt}));
 expect(JSON.parse((await readPartsVerdictExport(pkg,'json'))!)).toMatchObject({schema:'rig-review-parts-verdict/1',status:'pending'});
 }finally{await rm(root,{recursive:true,force:true});}
});
test('parts closed codec refuses empty, fractional, OOB, stale, tampered viewport/native crops, duplicate parts, and rig schema remains closed',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-negatives-'));try{const pkg=await commentFixture(root),c=candidate(pkg),old=legacyCandidate(pkg);
 expect(parsePartsComment(old,false)).toEqual(old);
 expect(parsePartsIssue(old,false,true)).toEqual(c);
 expect(()=>parsePartsIssue(old,false,false)).toThrow('PARTS_COMMENT_INVALID');
 expect(()=>parsePartsIssue({...c,parts:[]},false)).toThrow('PARTS_COMMENT_INVALID');
 expect(()=>parsePartsIssue({...c,parts:[c.parts[0]!,c.parts[0]!]},false)).toThrow('PARTS_COMMENT_INVALID');
 expect(()=>parsePartsIssue({...c,view:{...c.view,mode:'item'},imageRegion:null},false)).toThrow('PARTS_COMMENT_INVALID');
 expect(()=>parsePartsIssue({...c,view:{...c.view,mode:'assembled'}},false)).toThrow('PARTS_COMMENT_INVALID');
 expect(()=>parsePartsIssue({...c,imageRegion:null,view:{...c.view,mode:'assembled'}},false)).toThrow('PARTS_COMMENT_FRACTIONAL');
 expect(()=>parsePartsIssue({...c,imageRegion:{...c.imageRegion!,width:0}},false)).toThrow('PARTS_COMMENT_EMPTY');
 expect(()=>parsePartsIssue({...c,imageRegion:{...c.imageRegion!,x:2.5}},false)).toThrow('PARTS_COMMENT_FRACTIONAL');
 expect(()=>parsePartsIssue({...c,frame:0},false)).toThrow('PARTS_COMMENT_INVALID');expect(()=>parseStageComment(c)).toThrow('COMMENT_MODE_MISSING');
 await expect(preparePartsComment(pkg,{...c,imageRegion:{...c.imageRegion!,x:29},rigRegion:{...c.rigRegion,x:29.125}})).rejects.toThrow('PARTS_COMMENT_OUT_OF_BOUNDS');
 await expect(preparePartsComment(pkg,{...c,imageRegion:null,rigRegion:{x:50,y:50,width:10,height:10},view:{...c.view,mode:'assembled'}})).rejects.toThrow('PARTS_COMMENT_OUT_OF_BOUNDS');
 await expect(preparePartsComment(pkg,{...c,imageRegion:null,rigRegion:{x:2,y:11,width:8,height:9},view:{...c.view,mode:'assembled',camera:{...c.view.camera,zoom:0}}})).rejects.toThrow('PARTS_CAMERA_RANGE');
 await expect(preparePartsComment(pkg,{...c,imageRegion:null,rigRegion:{x:2,y:11,width:8,height:9},view:{...c.view,mode:'assembled',camera:{...c.view.camera,zoom:16.01}}})).rejects.toThrow('PARTS_CAMERA_RANGE');
 await expect(preparePartsComment(pkg,{...c,parts:[{name:'back_defect',imageHash:'0'.repeat(64)}]})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
 await expect(preparePartsComment(pkg,{...c,rigRegion:{...c.rigRegion,x:Math.round(c.rigRegion.x)}})).rejects.toThrow('PARTS_COMMENT_RIG_REGION');
 await expect(preparePartsComment(pkg,{...c,crop:{...c.crop,sha256:'0'.repeat(64),path:'comment-crops/'+ '0'.repeat(64)+'.png'}})).rejects.toThrow('COMMENT_CROP_INVALID');
 const ready=await preparePartsComment(pkg,c),altered=PNG.sync.read(await readFile(resolvedCropPath(ready.nativeCrop!.path)));altered.data[0]^=1;const png=PNG.sync.write(altered),sha256=createHash('sha256').update(png).digest('hex'),nativeCrop={...ready.nativeCrop!,sha256,path:`comment-crops/${sha256}.png`};await storePngCrop({...nativeCrop,png:'data:image/png;base64,'+png.toString('base64')});await expect(preparePartsComment(pkg,{...ready,nativeCrop},true)).rejects.toThrow('PARTS_COMMENT_NATIVE_CROP_TAMPERED');
 const hugePkg={...pkg,items:pkg.items.map((it,i)=>i===0?{...it,w:5000,h:5000}:it)};
 await expect(preparePartsComment(hugePkg,{...c,imageRegion:{x:0,y:0,width:4097,height:4097},rigRegion:{x:c.rigRegion.x-c.imageRegion!.x,y:c.rigRegion.y-c.imageRegion!.y,width:4097,height:4097}})).rejects.toThrow('PARTS_COMMENT_CROP_LIMIT');
 const origFront=await readFile(pkg.imagePaths[2]!);await writeFile(pkg.imagePaths[2]!,Buffer.from('changed-unreferenced'));await expect(preparePartsComment(pkg,c)).rejects.toThrow('PARTS_VIEW_SOURCE_CHANGED');await writeFile(pkg.imagePaths[2]!,origFront);
 const changedPng=PNG.sync.write(new PNG({width:pkg.items[0]!.w,height:pkg.items[0]!.h})),forgedHash=createHash('sha256').update(changedPng).digest('hex');await writeFile(pkg.imagePaths[0]!,changedPng);
 await expect(preparePartsComment(pkg,{...c,parts:[{name:'back_defect',imageHash:forgedHash}]})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
 await expect(preparePartsComment(pkg,c)).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('drag snapping is integer only; preserves fractional placement by later exact addition and keeps zero regions empty',()=>{
 expect(snapImageRegion({x:2.2,y:3.9,width:4.1,height:5.2})).toEqual({x:2,y:3,width:5,height:7});
 expect(snapImageRegion({x:2.2,y:3.9,width:0,height:0})).toEqual({x:2,y:3,width:0,height:0});
});
test('#1382 1x1 point comments prepare and validate native RGBA and assembled bounds while stored empty regions still refuse',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-point-1382-'));
 try{
  const pkg=await commentFixture(root),base=candidate(pkg),original=PNG.sync.read(await readFile(pkg.imagePaths[0]!));
  const itemPoint=await preparePartsComment(pkg,{...base,id:'point-item',imageRegion:{x:7,y:9,width:1,height:1},rigRegion:{x:7.125,y:17.375,width:1,height:1}});
  expect(itemPoint.nativeCrop).toMatchObject({width:1,height:1});
  expect(await validateStoredPartsComment(pkg,itemPoint)).toEqual(itemPoint);
  const pixel=PNG.sync.read(await readFile(resolvedCropPath(itemPoint.nativeCrop!.path)));
  const offset=(9*original.width+7)*4;
  expect([...pixel.data]).toEqual([...original.data.subarray(offset,offset+4)]);
  const frontHash=pkg.files.find(f=>f.abs===pkg.imagePaths[2])!.sha256;
  const assembledPoint=await preparePartsComment(pkg,{...base,id:'point-assembled',parts:[{name:'front',imageHash:frontHash}],imageRegion:null,rigRegion:{x:20,y:22,width:1,height:1},nativeCrop:null,view:{...base.view,mode:'assembled'}});
  expect(assembledPoint.nativeCrop).toBeNull();
  expect(await validateStoredPartsComment(pkg,assembledPoint)).toEqual(assembledPoint);
  expect(()=>parsePartsIssue({...assembledPoint,rigRegion:{x:20,y:22,width:0,height:0}},false)).toThrow('PARTS_COMMENT_EMPTY');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('optional painting is hashed and protected; wrong canvas is refused before launch',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-painting-'));try{await writePartsPackage(root);const painting=join(root,'rig','painting.png');await writeFile(painting,PNG.sync.write(new PNG({width:63,height:64})));await expect(loadPartsView(root,{painting})).rejects.toThrow('PARTS_PAINTING_SIZE');await writeFile(painting,PNG.sync.write(new PNG({width:64,height:64})));const pkg=await loadPartsView(root,{painting});expect(pkg.files.some(f=>f.abs===pkg.painting!.abs)).toBe(true);await expect(loadPartsView(root,{painting,verdict:painting})).rejects.toThrow('PARTS_VERDICT_INPUT_COLLISION');
 }finally{await rm(root,{recursive:true,force:true});}
});

import {startPartsServer} from '../src/parts-server.ts';
test('parts comment HTTP routes enforce origin/capability/closed paths and CLI exports both crops from a historical verdict',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-comment-http-'));const pkg=await commentFixture(root),capability='b'.repeat(64),server=await startPartsServer(pkg,{port:0,capability,exitOnClose:false});try{
 const origin=`http://127.0.0.1:${server.port}`,headers={'Content-Type':'application/json',Origin:origin,'X-Review-Capability':capability},post=(body:unknown,h=headers)=>fetch(origin+'/api/parts/comment',{method:'POST',headers:h,body:JSON.stringify(body)}),c=candidate(pkg);
 expect((await post(c,{'Content-Type':'application/json',Origin:origin} as any)).status).toBe(403);expect((await post(c,{...headers,Origin:'http://elsewhere'})).status).toBe(403);
 const pathInjection=await post({...c,crop:{...c.crop,path:'../../outside.png'}});expect(pathInjection.status).toBe(400);expect((await pathInjection.json()).error).toContain('PARTS_COMMENT_CROP_INVALID');
 for(const [body,name]of [[{...c,parts:[{name:'back_defect',imageHash:'0'.repeat(64)}]},'PARTS_COMMENT_STALE_SOURCE'],[{...c,imageRegion:{...c.imageRegion!,x:1.5}},'PARTS_COMMENT_FRACTIONAL'],[{...c,crop:{...c.crop,png:c.crop.png!.replace('AAAA','BBBB')}},'COMMENT_CROP_INVALID'],[{...c,view:{...c.view,camera:{...c.view.camera,zoom:17}}},'PARTS_CAMERA_RANGE'],[{...c,view:{...c.view,camera:{...c.view.camera,unknown:1}}},'PARTS_COMMENT_INVALID']] as const){const res=await post(body);expect(res.status).toBe(400);expect((await res.json()).error).toContain(name);}
 const res=await post(c);expect(res.status).toBe(200);const one=(await res.json()).comment;await seedPartsVerdictFixture(pkg,{status:'changes-requested',issues:[one]});
 const cliState=process.env.RIG_REVIEW_STATE_DIR!;
 for(const format of ['json','issue']){const proc=Bun.spawn([process.execPath,'src/cli.ts','parts',root,'--format',format],{env:{...process.env,RIG_REVIEW_STATE_DIR:cliState},stdout:'pipe',stderr:'pipe'}),text=await new Response(proc.stdout).text(),error=await new Response(proc.stderr).text();expect(await proc.exited,error).toBe(0);expect(error).toBe('');expect(text).toContain(one.nativeCrop.sha256);expect(text).toContain(one.crop.sha256);expect(text).not.toContain('data:image');}
 expect((await fetch(origin+'/api/parts/comment-crops/../../outside.png')).status).toBe(404);
 }finally{server.stop(true);await rm(root,{recursive:true,force:true});}
});

test('native evidence accepts distinct PNG encoding with identical RGBA; read never writes or resets a verdict on missing state',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-read-evidence-'));let server:Awaited<ReturnType<typeof startPartsServer>>|undefined;try{
 const pkg=await commentFixture(root),one=await preparePartsComment(pkg,candidate(pkg)),pixels=PNG.sync.read(await readFile(resolvedCropPath(one.nativeCrop!.path))),alternate=PNG.sync.write(pixels,{filterType:0,deflateLevel:0}),sha256=createHash('sha256').update(alternate).digest('hex');expect(sha256).not.toBe(one.nativeCrop!.sha256);
 const nativeCrop={...one.nativeCrop!,sha256,path:`comment-crops/${sha256}.png`};await storePngCrop({...nativeCrop,png:'data:image/png;base64,'+alternate.toString('base64')});
 await seedPartsVerdictFixture(pkg,{status:'changes-requested',issues:[{...one,nativeCrop}]});
 const saved=(await readVerdict(pkg)).verdict!;expect(saved.issues[0]!.nativeCrop).toEqual(nativeCrop);expect(saved.status).toBe('changes-requested');
 const before=await readFile(pkg.verdictPath),missing=resolvedCropPath(one.crop.path);await rm(missing);server=await startPartsServer(pkg,{port:0,exitOnClose:false});const origin=`http://127.0.0.1:${server.port}`,res=await fetch(origin+'/api/parts'),body=await res.json();expect(res.status).toBe(400);expect(body.error).toContain('COMMENT_CROP_STATE_UNAVAILABLE');expect(body.error).not.toContain(root);
 await expect(readVerdict(pkg)).rejects.toThrow('COMMENT_CROP_STATE_UNAVAILABLE');
 await expect(readPartsVerdictExport(pkg,'json')).rejects.toThrow('COMMENT_CROP_STATE_UNAVAILABLE');
 await expect(readFile(missing)).rejects.toThrow();expect(await readFile(pkg.verdictPath)).toEqual(before);
 }finally{server?.stop(true);await rm(root,{recursive:true,force:true});}
});

test('read propagates a native-pixel validation error and keeps saved outcomes intact; real source staleness stays separate',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-read-tamper-'));try{const pkg=await commentFixture(root),one=await preparePartsComment(pkg,candidate(pkg)),saved=await seedPartsVerdictFixture(pkg,{status:'changes-requested',issues:[one]});
 const altered=PNG.sync.read(await readFile(resolvedCropPath(one.nativeCrop!.path)));altered.data[0]=altered.data[0]!^1;const png=PNG.sync.write(altered),sha256=createHash('sha256').update(png).digest('hex'),nativeCrop={...one.nativeCrop!,sha256,path:`comment-crops/${sha256}.png`};await storePngCrop({...nativeCrop,png:'data:image/png;base64,'+png.toString('base64')});await writeFile(pkg.verdictPath,JSON.stringify({...saved,issues:[{...one,nativeCrop}]}));const before=await readFile(pkg.verdictPath);
 await expect(readVerdict(pkg)).rejects.toThrow('PARTS_COMMENT_NATIVE_CROP_TAMPERED');expect(await readFile(pkg.verdictPath)).toEqual(before);
 await writeFile(pkg.verdictPath,JSON.stringify({...saved,source:{...saved.source,sha256:'0'.repeat(64)}}));expect(await readVerdict(pkg)).toEqual({verdict:null,stale:'files'});
 }finally{await rm(root,{recursive:true,force:true});}
});

test('painting refuses external, symlink escape and non-PNG inputs by name; hashes the same accepted PNG buffer',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-painting-contract-'));try{await writePartsPackage(root);const outside=join(root,'outside.png'),inside=join(root,'rig','painting.png'),png=PNG.sync.write(new PNG({width:64,height:64}));await writeFile(outside,png);await expect(loadPartsView(root,{painting:outside})).rejects.toThrow('PARTS_PAINTING_OUTSIDE');
 await writeFile(inside,'not a PNG');await expect(loadPartsView(root,{painting:inside})).rejects.toThrow('PARTS_PAINTING_PNG');await rm(inside);const {symlink}=await import('node:fs/promises');await symlink(outside,inside);await expect(loadPartsView(root,{painting:inside})).rejects.toThrow('PARTS_PAINTING_OUTSIDE');await rm(inside);await writeFile(inside,png);
 const pkg=await loadPartsView(root,{painting:inside});expect(pkg.painting!.sha256).toBe(createHash('sha256').update(png).digest('hex'));expect([pkg.painting!.width,pkg.painting!.height]).toEqual([64,64]);expect(verdictSource(pkg).files.some(f=>f.path==='painting.png')).toBe(true);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('selected pre-rig comment exports the same part image and exact original evidence',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-correction-'));
 try{
  const pkg=await commentFixture(root),comment=await preparePartsComment(pkg,candidate(pkg));
  await seedPartsVerdictFixture(pkg,{status:'changes-requested',issues:[comment]});
  const cli=Bun.spawn([process.execPath,'src/cli.ts','parts',root,'--correction',comment.id,'--parts-file','evidence/parts.json','--format','issue'],{env:{...process.env,RIG_REVIEW_STATE_DIR:process.env.RIG_REVIEW_STATE_DIR!},stdout:'pipe',stderr:'pipe'});
  const [out,err,exit]=await Promise.all([new Response(cli.stdout).text(),new Response(cli.stderr).text(),cli.exited]);
  expect({exit,err}).toEqual({exit:0,err:''});
  expect(out).toContain('Unresolved request');expect(out).toContain(comment.parts[0]!.imageHash);expect(out).toContain(comment.summary);expect(out).toContain('--parts-file');expect(out).not.toContain('--version');
  const json=Bun.spawn([process.execPath,'src/cli.ts','parts',root,'--correction',comment.id,'--parts-file','evidence/parts.json','--format','json'],{env:{...process.env,RIG_REVIEW_STATE_DIR:process.env.RIG_REVIEW_STATE_DIR!},stdout:'pipe',stderr:'pipe'});
  const [bytes,diagnostic,jsonExit]=await Promise.all([new Response(json.stdout).text(),new Response(json.stderr).text(),json.exited]);
  expect({jsonExit,diagnostic}).toEqual({jsonExit:0,diagnostic:''});
  expect(JSON.parse(bytes)).toMatchObject({issues:[comment],correction:{path:'described',itemId:comment.id,part:comment.parts[0]!.name,imageHash:comment.parts[0]!.imageHash,outcome:null}});

 }finally{await rm(root,{recursive:true,force:true});}
});

test('preparePartsComment and validateStoredPartsComment default to verdictSource(pkg).sha256 and accept server-trusted options.sourceHash for job stage-parts',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'parts-sourcehash-'));
 try{
  const pkg=await commentFixture(root),c=candidate(pkg),standaloneHash=verdictSource(pkg).sha256,retainedHash='e'.repeat(64);
  expect(retainedHash).not.toBe(standaloneHash);
  const standaloneReady=await preparePartsComment(pkg,c);
  expect(standaloneReady.sourceHash).toBe(standaloneHash);
  expect(await validateStoredPartsComment(pkg,standaloneReady)).toEqual(standaloneReady);
  await expect(preparePartsComment(pkg,{...c,sourceHash:retainedHash})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
  await expect(validateStoredPartsComment(pkg,{...standaloneReady,sourceHash:retainedHash})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');

  const jobReady=await preparePartsComment(pkg,{...c,id:'job-comment-1',sourceHash:retainedHash},false,{sourceHash:retainedHash});
  expect(jobReady.sourceHash).toBe(retainedHash);
  expect(jobReady.nativeCrop).not.toBeNull();
  expect(await validateStoredPartsComment(pkg,jobReady,false,{sourceHash:retainedHash})).toEqual(jobReady);
  await expect(preparePartsComment(pkg,c,false,{sourceHash:retainedHash})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
  await expect(validateStoredPartsComment(pkg,standaloneReady,false,{sourceHash:retainedHash})).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
  await expect(validateStoredPartsComment(pkg,jobReady)).rejects.toThrow('PARTS_COMMENT_STALE_SOURCE');
 }finally{await rm(root,{recursive:true,force:true});}
});


test('#652 visible layer grammar, binding refusals and absent-field bytes',async()=>{
 const root=await mkdtemp(join(process.env.RIG_REVIEW_STATE_DIR!,'visible-layers-'));
 try{
  const {writeComparisonPackage}=await import('./helpers/parts-comparison-package.ts');
  await writeComparisonPackage(root);
  const pkg=await loadPartsView(root),issue=candidate(pkg),item=pkg.items[0]!;
  issue.parts=[{name:item.name,imageHash:pkg.files.find(file=>file.abs===pkg.imagePaths[item.index])!.sha256}];
  issue.view.mode='assembled';issue.imageRegion=null;issue.rigRegion={x:15,y:9,width:3,height:3};
  const bytes=JSON.stringify(issue);
  expect(JSON.stringify(parsePartsIssue(JSON.parse(bytes),false))).toBe(bytes);
  const layers=issue.parts.map(part=>({...part}));
  const current={...issue,view:{...issue.view,visibleLayers:layers}};
  const items=new Map(pkg.items.map(item=>[item.name,{...item,imageHash:pkg.files.find(file=>file.abs===pkg.imagePaths[item.index])!.sha256}]));
  expect(parsePartsIssue(current,false)).toBe(current);
  expect(()=>assertPartsIssueBinding(current,items,issue.sourceHash)).not.toThrow();
  for(const visibleLayers of [null,{},[...layers,...layers],[{...layers[0],imageHash:'invalid'}],[{...layers[0],extra:true}]]){
   expect(()=>parsePartsIssue({...issue,view:{...issue.view,visibleLayers}},false)).toThrow('PARTS_COMMENT_INVALID');
  }
  expect(()=>parsePartsIssue({...current,view:{...current.view,mode:'item'}},false)).toThrow('PARTS_COMMENT_INVALID');
  for(const layer of [{name:'missing',imageHash:layers[0]!.imageHash},{...layers[0]!,imageHash:'f'.repeat(64)}]){
   expect(()=>assertPartsIssueBinding({...current,view:{...current.view,visibleLayers:[layer]}},items,issue.sourceHash)).toThrow();
  }
  expect(()=>assertPartsIssueBinding(current,items,'f'.repeat(64))).toThrow('PARTS_COMMENT_STALE_SOURCE');
  const empty={...current,view:{...current.view,visibleLayers:[]}};
  expect(parsePartsIssue(empty,false)).toBe(empty);
 }finally{await rm(root,{recursive:true,force:true});}
});
