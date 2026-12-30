import { type ReviewPackage, safeFile } from './manifest.ts';
import { type RebuildOptions } from './rebuild-inputs.ts';
import { join, dirname } from 'node:path';
import { type ApplyJob } from './rebuild-jobs.ts';
import { RebuildError } from './rebuild-common.ts';
import { rebuildDir, keptRoot } from './rebuild-history.ts';
import { stageInputDigest, hashBuild } from './rebuild-config.ts';
import { isDeepStrictEqual } from 'node:util';
import { sha256 } from './retarget.ts';
import { recordFor, type AnyJobView } from '../web/rebuild-client.ts';
import { mkdir, writeFile, rename, rm, realpath, lstat, readFile } from 'node:fs/promises';
import { patchSha256 } from './config-patch.ts';

/** Seal settled jobs and read the same package-bound evidence after restart. */
export function createAppliedEvidence(p: ReviewPackage, options: RebuildOptions, assetPrefix: string) {

  /** Historical evidence is independent of the disposable Undo cache; current-stage reads still use stageDraft. */
  const evidenceBinding={id:p.manifest.id,revision:p.manifest.revision,sourceHash:p.sourceHash,reviewedSource:p.reviewedSource};
  const evidencePath=(id:string)=>join(options.stateDir,'applied-evidence',p.sourceHash,id+'.json');
  const evidenceLimit=1024*1024;
  async function sealApplied(job:ApplyJob):Promise<void>{
    if(!job.build||job.status!=='built')throw new RebuildError('STAGE_DRAFT_STALE','only a settled applied build can be sealed');
    const dir=rebuildDir(options.stateDir,p.sourceHash,job.id);
    const spec=join(dir,!('kind' in job)?'revision':job.op==='build'||(job.kind==='patch'&&job.cloth?.route==='build')?'out/rig':'rig');
    const inputHash='stageInputHash' in job?job.stageInputHash??null:null;
    if(inputHash&&await stageInputDigest(dir,spec)!==inputHash)throw new RebuildError('STAGE_DRAFT_CHANGED','scratch inputs differ before evidence settlement');
    const now=await hashBuild(join(dir,'build'),job.id,assetPrefix);
    if(!isDeepStrictEqual(now.files,job.build.files))throw new RebuildError('STAGE_DRAFT_CHANGED','compiled files differ before evidence settlement');
    const body={schema:'rig-review-applied-evidence/1',binding:evidenceBinding,buildId:job.id,operation:!('kind' in job)?'regions':job.kind==='patch'?job.op:job.kind,inputHash,outputHash:sha256(JSON.stringify(now.files)),modelHash:now.modelHash,check:'check' in job?job.check:null,record:recordFor(job as AnyJobView)};
    const text=JSON.stringify({body,digest:sha256(JSON.stringify(body))})+'\n';
    if(Buffer.byteLength(text)>evidenceLimit)throw new RebuildError('STAGE_DRAFT_STALE','applied evidence exceeds the bounded record size');
    const file=evidencePath(job.id);await mkdir(dirname(file),{recursive:true,mode:0o700});
    const temporary=file+'.'+crypto.randomUUID()+'.tmp';
    try{await writeFile(temporary,text,{mode:0o600,flag:'wx'});await rename(temporary,file);}finally{await rm(temporary,{force:true});}
  }
  /** A made claim names historical settled evidence, not a claim that its build is still current or on disk. */
  async function validateApplied(value:unknown):Promise<void>{
    if(!value||typeof value!=='object'||!('stageInputHash' in value))return;
    const v=value as Record<string,unknown>;
    if(!['rig-review-applied/1','rig-review-applied/3'].includes(String(v.schema))&&!(v.schema==='rig-review-applied/2'&&v.op==='remesh'))return;
    await readAppliedSeal(v);
  }
  async function readAppliedSeal(v:Record<string,unknown>) {
    if(typeof v.buildId!=='string'||!/^[a-f0-9]{64}$/.test(v.buildId))throw new RebuildError('STAGE_DRAFT_STALE','invalid applied identity');
    try{
      const root=await realpath(options.stateDir);
      const directory=join(root,'applied-evidence',p.sourceHash);
      if(await realpath(directory)!==directory)throw new Error('redirected evidence');
      const file=await safeFile(directory,v.buildId+'.json');
      if((await lstat(file)).size>evidenceLimit)throw new Error('oversized evidence');
      const seal=JSON.parse(await readFile(file,'utf8')),body=seal.body;
      if(!body||body.schema!=='rig-review-applied-evidence/1'||seal.digest!==sha256(JSON.stringify(body))||!isDeepStrictEqual(body.binding,evidenceBinding)||body.buildId!==v.buildId||body.inputHash!==(v.stageInputHash??null)||body.modelHash!==v.modelHash||!isDeepStrictEqual(body.check,v.check)||!isDeepStrictEqual(body.record,v))throw new Error('evidence mismatch');
      return body;
    }catch{throw new RebuildError('STAGE_DRAFT_STALE','the made claim has no matching sealed applied evidence');}
  }
  /** Fresh handoff requires the retained result as well as the historical seal. */
  async function correctionEvidence(value:unknown) {
    if(!value||typeof value!=='object'||(value as Record<string,unknown>).schema!=='rig-review-applied/2')return undefined;
    const applied=value as unknown as import('./applied-context.ts').AppliedPatch;
    const body=await readAppliedSeal(value as Record<string,unknown>);
    try{
      const root=await realpath(options.stateDir);
      const active=rebuildDir(root,p.sourceHash,applied.buildId);
      const kept=join(keptRoot(root,p.sourceHash),applied.buildId);
      let dir=active;
      try{await lstat(active);}catch(error){
        if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
        dir=kept;
      }
      if(await realpath(dir)!==dir||await realpath(join(dir,'build'))!==join(dir,'build'))throw new Error('redirected scratch');
      if(applied.stageInputHash&&await stageInputDigest(dir,join(dir,applied.op==='build'||applied.cloth?.route==='build'?'out/rig':'rig'))!==applied.stageInputHash)throw new Error('scratch inputs changed');
      const actual=await hashBuild(join(dir,'build'),applied.buildId);
      if(actual.modelHash!==body.modelHash||sha256(JSON.stringify(actual.files))!==body.outputHash)throw new Error('scratch model changed');
      return {source:evidenceBinding,applied:body.record,operationSha256:patchSha256(applied.patch),modelSha256:actual.modelHash};
    }catch{throw new RebuildError('CORRECTION_RESULT_STALE','the sealed scratch result is missing or changed');}
  }
  return { sealApplied, validateApplied, correctionEvidence };
}
