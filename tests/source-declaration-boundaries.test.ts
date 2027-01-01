import {expect,test} from 'bun:test';
import {parseHandoffDeclaration} from '../src/handoff.ts';
import {captureJobRoot,prepareJobSource} from '../src/job-source.ts';
import {sourceFixtures} from './helpers/job-source-fixtures.ts';

const {fixture}=sourceFixtures();

test('producer declaration requires its own config and reads only declared optional paths',()=>{
 const prototype={config:'inherited.json',source:'inherited.png',parts:'other'};
 expect(()=>parseHandoffDeclaration(Object.create(prototype))).toThrow('producer.config');
 const declared=Object.setPrototypeOf({config:'own.json'},prototype);
 expect(parseHandoffDeclaration(declared)).toEqual({config:'own.json'});
 for(const key of ['__proto__','constructor'])expect(()=>parseHandoffDeclaration({config:'own.json',[key]:prototype})).toThrow('unknown key');
});

test('package publication ignores inherited chest landmarks just like other optional evidence',async()=>{
 const f=await fixture(),request=await f.publishRequest();
 if(request.verb!=='publish')throw new Error('Expected a publication');
 const context=Object.setPrototypeOf({...f.getContext()},{chestLandmarks:[],previousBuild:[]});
 const prepared=await prepareJobSource({
  request,root:captureJobRoot(f.root),stateRoot:f.state,fingerprint:'f'.repeat(64),
  readPublished:async()=>context,
 });
 expect(Object.hasOwn(prepared,'chestLandmarks')).toBe(false);
 expect(Object.hasOwn(prepared,'previousBuild')).toBe(false);
});
