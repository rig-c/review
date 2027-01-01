import { lstat, readFile, readdir, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, posix, relative, resolve } from 'node:path';
import { isBuildRoot, type Handoff } from './handoff.ts';
import type { Reference, ReviewManifest } from './manifest-fields.ts';
import { packagePath } from './manifest-path.ts';
import { fail } from './report.ts';

/** Manifest paths are literal portable relative paths, never encoded URLs. */
export async function safeFile(root: string, path: string): Promise<string> {
  packagePath(path); const full = await realpath(resolve(root, path)); const rel = relative(root, full);
  if (!rel || rel.startsWith('..' + '/') || rel === '..' || isAbsolute(rel)) fail(path, 'file inside package (symlinks may not escape)');
  if (!(await stat(full)).isFile()) fail(path, 'regular file'); return full;
}

/** #329: the reference id and served path of the handoff's source painting; the path is a name, never a package file. */
export const SOURCE_PAINTING_ID='source-painting';
export const SOURCE_PAINTING_PATH='__review_source_painting__.png';
export interface SourcePainting {id:string;path:string;sha256:string}
/**
 * #329: when the handoff knows the source painting (declared `source`, or `painting.png` beside a discovered config),
 * it becomes the first reference, labelled as the original, and — for the folder adapter, whose checkpoints are one per
 * reference — the first checkpoint, so it is the reference selected on open. The manifest is changed in place before it
 * is hashed; with no painting nothing is added. `path` is the handoff record's own display path.
 */
export function sourcePainting(manifest:ReviewManifest,handoff:Handoff|null,folder:boolean):SourcePainting|null{
  const record=handoff?.record.source;if(!record)return null;
  if(manifest.references.some(r=>r.id===SOURCE_PAINTING_ID)||manifest.checkpoints.some(c=>c.id===SOURCE_PAINTING_ID))fail(`references ${SOURCE_PAINTING_ID}`,'an id the handoff source painting does not take');
  const reference:Reference={id:SOURCE_PAINTING_ID,label:'Original painting · '+posix.basename(record.path),type:'image',path:SOURCE_PAINTING_PATH};
  manifest.references.unshift(reference);
  if(folder)manifest.checkpoints.unshift({id:reference.id,title:'Inspect '+reference.label,reference:reference.id,workspace:'motion'});
  return {id:reference.id,path:record.path,sha256:record.sha256};
}

export const BUILD_MODEL_PATH = 'build/skeleton.model.json';

/**
 * #149: the `check/` package of a rig-parts build root ({@link isBuildRoot}), when the folder has neither of the two
 * adapter model paths itself (a folder that does keeps opening as before). Fixed names, no search.
 */
export async function buildCheckPackage(dir:string):Promise<string|null>{
  for(const candidate of ['skeleton.model.json',BUILD_MODEL_PATH]){try{await lstat(resolve(dir,candidate));return null;}catch(e){if(!['ENOENT','ENOTDIR'].includes((e as NodeJS.ErrnoException).code??''))throw e;}}
  return await isBuildRoot(dir)?resolve(dir,'check'):null;
}
/** Same text for every command; `root` lets the open launcher name the refused input. */
export class UnrecognizedOutputError extends Error {
  constructor(readonly root:string){super('Output folder: no recognized skeleton.*, build/skeleton.model.json, rig-parts build root (check/build/skeleton.model.json), motion.json, report.json, source video, pose sequence or contact strip');}
}
/** An adapter over an existing output directory; never writes a manifest there. */
export async function folderManifest(
  root: string, parseManifest: (input: unknown) => ReviewManifest, playbackOnly = false, strictFile?: (path: string) => string,
): Promise<ReviewManifest> {
  const entries=(await readdir(root,{withFileTypes:true})).filter(v=>v.isFile()||v.isSymbolicLink()).map(v=>v.name).sort();
  if(playbackOnly&&entries.length)fail('output folder','build playback without top-level files');
  const has=(name:string)=>entries.includes(name);const references:Reference[]=[];
  // Sealed playback validates the fixed model through assetFile before any lookup.
  let model:string|undefined=playbackOnly?BUILD_MODEL_PATH:undefined;
  // These are named layouts, not a recursive search. Check existence separately
  // so an existing broken symlink is refused rather than treated as absent.
  for(const candidate of playbackOnly?[]:['skeleton.model.json',BUILD_MODEL_PATH]){
    try{await lstat(resolve(root,candidate));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')continue;throw e;}
    if(strictFile)strictFile(candidate);else await safeFile(root,candidate);model=candidate;break;
  }
  for(const name of entries){
    if(/\.(mp4|webm|mov)$/i.test(name))references.push({id:`video-${references.length+1}`,label:name,type:'video',path:name});
    if(/(strip|contact|sheet|띠|filmstrip)/i.test(name)&&/\.(png|jpe?g|webp|svg)$/i.test(name))references.push({id:`strip-${references.length+1}`,label:name,type:'image',path:name});
    if(/pose/i.test(name)&&/\.json$/i.test(name)){const value=JSON.parse(await readFile(strictFile?strictFile(name):await safeFile(root,name),'utf8'));if(value?.spec==='rig-pose-sequence/1'||value?.schema==='rig-review-pose/1')references.push({id:`pose-${references.length+1}`,label:name,type:'pose',path:name});}
  }
  const name=basename(root);const packageId=name.replace(/[^a-zA-Z0-9._-]+/g,'-').replace(/^[^a-zA-Z0-9]+/,'').slice(0,128)||'output-bundle';
  const authoring=entries.filter(n=>n==='motion.json'||n==='report.json'||(/^skeleton\./i.test(n)&&n!=='skeleton.model.json')).map(path=>({label:path+' · read only',path}));
  if(!references.length&&!authoring.length&&!model)throw new UnrecognizedOutputError(root);
  return parseManifest({schema:'rig-review/1',id:packageId,title:name,revision:'folder-adapter/1',model,motion:has('motion.json')?'motion.json':undefined,references,authoring,checkpoints:references.map(r=>({id:r.id,title:'Inspect '+r.label,reference:r.id,workspace:'motion'}))});
}
