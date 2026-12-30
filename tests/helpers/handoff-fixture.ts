import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile} from 'node:fs/promises';
import {join, relative} from 'node:path';
import {tmpdir} from 'node:os';

export const config={key:'k',motion:{animations_from:'clips.json'},meshes:{topwear:{contour:{tolerance:2,margin:2,spacing:28,maxEdge:45,stray:300,bridges:true,regions:[{name:'bust',shape:'circle',cx:414,cy:342,r:50,bone:'chest_jiggle',spacing:13,band:30}]},r:15}}};
export const sha=(bytes:string|Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
/** A stand-in `rig-parts rig` (copies <parts>/rig to --out; FAKE_PERTURB writes a different rig.json) and `rigc`. */
const fakeParts=`const fs=require('fs'),path=require('path');const a=process.argv.slice(2);const f=n=>a[a.indexOf(n)+1];
if(a[0]==='rig'){const out=f('--out'),src=path.join(f('--parts'),'rig');fs.mkdirSync(out,{recursive:true});for(const n of fs.readdirSync(src))if(fs.statSync(path.join(src,n)).isFile())fs.copyFileSync(path.join(src,n),path.join(out,n));if(process.env.FAKE_PERTURB)fs.writeFileSync(path.join(out,'rig.json'),'{"perturbed":true}');console.log('rig-parts rig: wrote');process.exit(0);}
process.exit(3);`;
export async function install(root:string){
 await mkdir(join(root,'node_modules/@rig-c/parts/bin'),{recursive:true});await mkdir(join(root,'node_modules/rig-c/bin'),{recursive:true});
 await writeFile(join(root,'node_modules/@rig-c/parts/package.json'),JSON.stringify({name:'@rig-c/parts',version:'1.42.0',bin:{'rig-parts':'./bin/rig-parts.cjs'}}));
 await writeFile(join(root,'node_modules/@rig-c/parts/bin/rig-parts.cjs'),fakeParts);
 await writeFile(join(root,'node_modules/rig-c/package.json'),JSON.stringify({name:'rig-c',version:'2.64.1',bin:{rigc:'./bin/rigc.cjs'}}));
 await writeFile(join(root,'node_modules/rig-c/bin/rigc.cjs'),'process.exit(0)');
}
/** `rig-parts build` output at `<base>/<out>`: parts.json, parts/a.png, rig/{rig,motion,mesh_report}.json. */
export async function buildOutput(dir:string){
 await mkdir(join(dir,'rig'),{recursive:true});await mkdir(join(dir,'parts'),{recursive:true});
 await writeFile(join(dir,'parts.json'),JSON.stringify({parts:[{name:'a'}]}));await writeFile(join(dir,'parts/a.png'),'png-a');
 for(const name of ['rig.json','motion.json','mesh_report.json'])await writeFile(join(dir,'rig',name),`{"${name}":1}`);
}
export async function scratch(){const root=await realpath(await mkdtemp(join(tmpdir(),'review-handoff-')));return {root,state:join(root,'state'),done:()=>rm(root,{recursive:true,force:true})};}
/** A folder-adapter package (motion.json is recognized) with its config at `configAt` and build output under `out`. */
export async function pkg(root:string,configAt:'config.json'|'rig/config.json'){
 const dir=join(root,'pkg'),cfg=join(dir,configAt),base=join(cfg,'..');await mkdir(base,{recursive:true});
 await writeFile(join(dir,'motion.json'),'{}');await writeFile(cfg,JSON.stringify(config,null,1));await writeFile(join(base,'clips.json'),'{"clips":1}');await buildOutput(join(base,'out'));
 return dir;
}
export async function treeMd5(dir:string):Promise<string>{const hash=createHash('md5');const walk=async(d:string)=>{for(const e of (await readdir(d,{withFileTypes:true})).sort((a,b)=>a.name<b.name?-1:1)){const full=join(d,e.name);if(e.isDirectory())await walk(full);else{hash.update(relative(dir,full));hash.update(await readFile(full));}}};await walk(dir);return hash.digest('hex');}
