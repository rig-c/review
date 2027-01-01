import {expect,test} from 'bun:test';
import {harness} from './job-record-harness.ts';

test('record backdrop traversal refuses invalid generations even when the previous id matches',async()=>{
 const app=await harness(true);
 try{
  const {backdrop,display,fake}=app.f;
  if(!backdrop)throw new Error('Expected a published backdrop');
  const accepted:number[]=[];
  for(const generation of [-1,0.5,NaN,-Infinity,-(2**53)]){
   const previous={...backdrop,publication:{...backdrop.publication,generation}};
   fake.publications.set(previous.publication.publicationId,previous);
   try{
    const prepared=await app.screen.prepare(display,new AbortController().signal);
    prepared?.record?.inspection.dispose();
    accepted.push(generation);
   }catch(error){
    expect((error as Error).message).toBe('JOB_DISPLAY_MISMATCH');
   }
  }
  expect(accepted).toEqual([]);
  expect(app.screen.mounted()).toBeNull();
 }finally{await app.close();}
});
