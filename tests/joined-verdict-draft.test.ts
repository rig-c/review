import {useTemporaryReviewState} from './helpers/temporary-review-state.ts';
useTemporaryReviewState();
import {expect,spyOn,test} from 'bun:test';
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {digest} from '../src/interview-project.ts';
import {locateInstalledParts} from './helpers/installed-parts.ts';
import {loadOpenPackage} from '../src/open.ts';
import {draftProducerInputs,draftRebuildOption} from '../src/rebuild.ts';
import {joinedVerdictFixture} from './helpers/joined-verdict-fixture.ts';

test('draft source identity includes the project hash independently of the package',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-project-'));
  try{
    const f=await joinedVerdictFixture(root);
    const before=await loadOpenPackage({input:f.input});
    const file=join(root,'project.json'),bytes=await readFile(file);
    try{
      // A whitespace-only project change leaves every recorded artifact and the package identity intact.
      await writeFile(file,Buffer.concat([bytes,Buffer.from('\n')]));
      const standalone=await loadOpenPackage({input:f.input});
      const joined=await loadOpenPackage({input:f.input,project:f.project});
      if(joined.mode!=='single'||!joined.joined?.draft)throw new Error('Expected joined draft');
      expect(standalone.contentHash).toBe(before.contentHash);
      expect(joined.joined.opened.hash).not.toBe(f.joined.opened.hash);
      expect(joined.contentHash).not.toBe(f.p.sourceHash);
    }finally{await writeFile(file,bytes);}
    await f.assertFixture();
  }finally{await rm(root,{recursive:true,force:true});}
});

test('joined draft binds the same inventory through project and package aliases', async () => {
  const scratch = await mkdtemp(join(await realpath(tmpdir()), 'review-draft-alias-'));
  try {
    const f = await joinedVerdictFixture(join(scratch, 'project'));
    const projectAlias = join(scratch, 'project-alias'), packageAlias = join(scratch, 'package-alias');
    await symlink(f.project.root, projectAlias, 'dir');
    await symlink(f.input, packageAlias, 'dir');
    const opened = await loadOpenPackage({ input: packageAlias, project: { ...f.project, root: projectAlias } });
    if (opened.mode !== 'single' || !opened.joined?.draft) throw new Error('Expected joined draft through both aliases');
    expect(opened.joined.draft).toEqual(f.draft);
    expect(opened.contentHash).toBe(f.p.sourceHash);
    await opened.joined.assertCurrent();
    await f.assertFixture();
    expect(await readdir(f.output)).toEqual([]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('draft source identity includes the package hash independently of the project',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-package-'));
  try{
    const f=await joinedVerdictFixture(join(root,'project'));
    const before=await loadOpenPackage({input:f.input});
    // Open's explicit reference changes package identity without editing the draft or its project.
    const reference=join(root,'identity-reference.mp4');
    await writeFile(reference,'Reference bytes for package identity');
    const standalone=await loadOpenPackage({input:f.input,reference});
    const joined=await loadOpenPackage({input:f.input,project:f.project,reference});
    if(joined.mode!=='single'||!joined.joined?.draft)throw new Error('Expected joined draft');
    expect(standalone.contentHash).not.toBe(before.contentHash);
    expect(joined.joined.opened.hash).toBe(f.joined.opened.hash);
    expect(joined.contentHash).not.toBe(f.p.sourceHash);
    await f.assertFixture();
  }finally{await rm(root,{recursive:true,force:true});}
});

test('#562A reopened history binds its selected original draft without producer jobs',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-reopened-draft-'));
  const asynchronous=spyOn(Bun,'spawn');
  const synchronous=spyOn(Bun,'spawnSync');
  try{
    // This retained four-version, region-only archive is a binding control, not five-version mesh acceptance.
    const fixture=await joinedVerdictFixture(root,'reopened');
    const record=fixture.joined.opened.project.drafts as unknown[];
    expect(fixture.joined.opened.project.versions).toHaveLength(4);
    expect(fixture.draft).toMatchObject({record:record[0],editable:true});
    expect(fixture.joined.verdictDirectory?.()).toBe(fixture.output);
    const original=await loadOpenPackage({input:fixture.input});
    expect(fixture.p.sourceHash).toBe(digest(JSON.stringify({schema:'rig-review-joined-draft/1',
      draftId:'example',projectHash:fixture.joined.opened.hash,packageSourceHash:original.contentHash})));
    expect(fixture.p.manifest.model).toBeUndefined();
    expect(fixture.p.handoff).toBeNull();
    const ordered=(record[0] as {config:unknown;config_inputs:unknown[];parts:{files:unknown[]};files:unknown[]});
    expect([...fixture.draft.files.values()]).toEqual([
      ordered.config,...ordered.config_inputs,...ordered.parts.files,...ordered.files,
    ].map(ref=>(ref as {sha256:string}).sha256));
    await fixture.joined.assertCurrent();
    await fixture.assertFixture();
    expect(await readdir(fixture.output)).toEqual([]);
    await expect(readdir(join(root,'reviewer-picks'))).rejects.toMatchObject({code:'ENOENT'});
    expect(asynchronous).not.toHaveBeenCalled();
    expect(synchronous.mock.calls).toHaveLength(1);
    expect(synchronous.mock.calls[0]![0]).toEqual(['tar','-xzf','-','-C',root]);
  }finally{
    asynchronous.mockRestore();
    synchronous.mockRestore();
    await rm(root,{recursive:true,force:true});
  }
});

test('#562A retains published reference order and rejects incomplete or ambiguous bindings',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-bindings-'));
  try{
    const fixture=await joinedVerdictFixture(root);
    const path=join(root,'project.json'),bytes=await readFile(path);
    // Metadata variants are local negative controls over retained producer bytes.
    const changed=async(edit:(project:any)=>void)=>{
      const project=JSON.parse(bytes.toString());
      edit(project);
      await writeFile(path,JSON.stringify(project));
      return loadOpenPackage({input:fixture.input,project:fixture.project});
    };
    try{
      const ordered=await changed(project=>{
        project.drafts[0].parts.files.reverse();
        project.drafts[0].files.reverse();
      });
      if(ordered.mode!=='single'||!ordered.joined?.draft)throw new Error('Expected ordered draft');
      const selected=(ordered.joined.opened.project.drafts as unknown[])[0];
      expect(JSON.stringify(ordered.joined.draft.record)).toBe(JSON.stringify(selected));
      expect(ordered.joined.draft.editable).toBe(true);
      expect(ordered.joined.draft.record.producer).toEqual(fixture.draft.record.producer);
      expect(ordered.p.reviewedSource).toEqual(fixture.p.reviewedSource);
      for(const edit of [
        (project:any)=>{project.versions=null;},
        (project:any)=>{project.drafts.push(project.drafts[0]);},
        (project:any)=>{delete project.drafts[0].config_inputs;},
        (project:any)=>{project.drafts[0].config_inputs=[];},
        (project:any)=>{project.drafts[0].parts.files.splice(1,1);},
        (project:any)=>{project.drafts[0].files=project.drafts[0].files.filter((file:{path:string})=>!file.path.includes('/images/'));},
        (project:any)=>{project.drafts[0].config.sha256='0'.repeat(64);},
        (project:any)=>{project.drafts[0].files.find((file:{path:string})=>file.path.endsWith('/skeleton.model.json')).sha256='0'.repeat(64);},
        (project:any)=>{project.drafts[0].config_inputs[0].path='../outside.json';},
        (project:any)=>{delete project.drafts[0].producer;},
      ])await expect(changed(edit)).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
    }finally{await writeFile(path,bytes);}
    const extra=join(root,'derived/drafts/chain/out/unrecorded.json');
    await writeFile(extra,'{}\n');
    try{
      await expect(loadOpenPackage({input:fixture.input,project:fixture.project})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
      await expect(fixture.joined.assertCurrent()).rejects.toThrow('INTERVIEW_OPTIONS_STALE');
    }finally{await rm(extra);}
    await fixture.joined.assertCurrent();
    await fixture.assertFixture();
  }finally{await rm(root,{recursive:true,force:true});}
});

test('#562A optional config dependencies require their own raw bindings',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-config-inputs-'));
  try{
    const fixture=await joinedVerdictFixture(root);
    const projectPath=join(root,'project.json'),projectBytes=await readFile(projectPath);
    const configPath=join(root,fixture.draft.record.config.path),configBytes=await readFile(configPath);
    const inputPath=join(root,'derived/drafts/chain/motion-input.json');
    const inputBytes=await readFile(join(root,'derived/drafts/chain/out/motion.json'));
    await writeFile(inputPath,inputBytes);
    try{
      const project=JSON.parse(projectBytes.toString()),record=project.drafts[0];
      const config=JSON.parse(configBytes.toString());
      config.motion.animations_from='motion-input.json';
      const text=JSON.stringify(config);
      await writeFile(configPath,text);
      record.config.sha256=digest(text);
      await writeFile(projectPath,JSON.stringify(project));
      await expect(loadOpenPackage({input:fixture.input,project:fixture.project})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
      record.config_inputs.push({path:'derived/drafts/chain/motion-input.json',sha256:digest(inputBytes)});
      await writeFile(projectPath,JSON.stringify(project));
      const bound=await loadOpenPackage({input:fixture.input,project:fixture.project});
      if(bound.mode!=='single'||!bound.joined?.draft)throw new Error('Expected bound config input');
      expect(bound.joined.draft.record.config_inputs).toEqual(record.config_inputs);
      await bound.joined.assertCurrent();
      await writeFile(inputPath,Buffer.concat([inputBytes,Buffer.from(' ')]));
      await expect(bound.joined.assertCurrent()).rejects.toThrow('INTERVIEW_OPTIONS_STALE');

      // A dependency-free legacy config may omit the optional inventory altogether.
      delete config.motion.animations_from;
      delete config.requirements;
      config.generation={control:{skeleton:'stand_sides'}};
      const independent=JSON.stringify(config);
      await writeFile(configPath,independent);
      record.config.sha256=digest(independent);
      delete record.config_inputs;
      await writeFile(projectPath,JSON.stringify(project));
      const legacy=await loadOpenPackage({input:fixture.input,project:fixture.project});
      if(legacy.mode!=='single'||!legacy.joined?.draft)throw new Error('Expected dependency-free draft');
      expect(Object.hasOwn(legacy.joined.draft.record,'config_inputs')).toBe(false);
      expect(legacy.joined.draft.record.producer).toEqual(fixture.draft.record.producer);
    }finally{
      await writeFile(projectPath,projectBytes);
      await writeFile(configPath,configBytes);
      await rm(inputPath);
    }
    await fixture.assertFixture();
  }finally{await rm(root,{recursive:true,force:true});}
});

test('#562A current stage and effective approval chronology determine editability',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-eligibility-'));
  try{
    const fixture=await joinedVerdictFixture(root,'reopened');
    const path=join(root,'project.json'),bytes=await readFile(path);
    const original=JSON.parse(bytes.toString());
    const prior=original.signoffs.find((entry:{stage:string})=>entry.stage==='parts-review');
    const after=new Date(Date.parse(original.reopens[0].at)+1000).toISOString();
    const cases:[string,boolean,(project:any)=>void][]=[
      ['covering reopen',true,()=>{}],
      ['no reopen',false,project=>{project.reopens=[];}],
      ['later human approval',false,project=>{project.signoffs.push({...prior,at:after});}],
      ['downstream reopen',false,project=>{project.reopens[0].stage='rig-review';}],
      ['covering amendment',true,project=>{project.amendments=[{target:{stage:'parts-review'},at:project.reopens[0].at}];project.reopens=[];}],
      ['checkpoint only',true,project=>{project.signoffs=project.signoffs.map((entry:any)=>entry.stage==='parts-review'?{...entry,checkpoint:'assemble'}:entry);} ],
      ['rig review stage',false,project=>{project.stage='rig-review';}],
      ['accepted stage',false,project=>{project.stage='accepted';}],
      ['malformed approval time',false,project=>{project.signoffs.push({...prior,at:'invalid'});}],
      ['malformed reopen time',false,project=>{project.reopens[0].at='invalid';}],
      ['malformed reopen collection',false,project=>{project.reopens={};}],
    ];
    try{
      for(const [name,editable,edit] of cases){
        const project=JSON.parse(bytes.toString());
        edit(project);
        await writeFile(path,JSON.stringify(project));
        const opened=await loadOpenPackage({input:fixture.input,project:fixture.project});
        if(opened.mode!=='single'||!opened.joined?.draft)throw new Error('Expected selected draft');
        expect(opened.joined.draft.editable,name).toBe(editable);
        expect(Boolean(opened.joined.verdictDirectory),name).toBe(editable);
        expect(opened.joined.draft.record,name).toEqual(project.drafts[0]);
        expect(opened.joined.opened.project.versions,name).toEqual(original.versions);
        expect(opened.joined.opened.project.signoffs,name).toEqual(project.signoffs);
      }
    }finally{await writeFile(path,bytes);}
    await fixture.assertFixture();
  }finally{await rm(root,{recursive:true,force:true});}
});

test('#591 Stage 1 draft config_inputs binds assemble.occluders image and plate directory receipt (create#326 93b361f shape) and enforces draftProducerInputs consistency across logical options.cwd',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-occluders-'));
  try{
    const fixture=await joinedVerdictFixture(root,'reopened');
    const projectPath=join(root,'project.json'),projectBytes=await readFile(projectPath);
    const configPath=join(root,fixture.draft.record.config.path),configBytes=await readFile(configPath);
    const draftDir=join(root,'derived/drafts/example');
    const occluderDir=join(draftDir,'occluders');
    const plateDir=join(draftDir,'plates/front');
    await mkdir(occluderDir,{recursive:true});
    await mkdir(plateDir,{recursive:true});
    const imagePath=join(occluderDir,'front.png'),imageBytes=Buffer.from('png-occluder-front');
    const receiptPath=join(plateDir,'receipt.json');
    const receiptBytes=Buffer.from(JSON.stringify({spec:'rig-parts-plate-receipt/1',mode:'occluder',plate:'plate.png',mask:'mask.png'},null,2)+'\n');
    const siblingPath=join(plateDir,'plate.png');
    await writeFile(imagePath,imageBytes);
    await writeFile(receiptPath,receiptBytes);
    await writeFile(siblingPath,'sibling-plate-v1');

    const config=JSON.parse(configBytes.toString());
    config.assemble={
      ...(config.assemble??{}),
      occluders:[{part:'torso',image:'occluders/front.png',plate:'plates/front'}],
    };
    const configText=JSON.stringify(config);
    await writeFile(configPath,configText);

    const baseProject=JSON.parse(projectBytes.toString());
    baseProject.drafts[0].config.sha256=digest(configText);
    const imageEntry={path:'derived/drafts/example/occluders/front.png',sha256:digest(imageBytes)};
    const plateEntry={
      path:'derived/drafts/example/plates/front/receipt.json',
      sha256:digest(receiptBytes),
      directory:'derived/drafts/example/plates/front',
      spec:'rig-parts-plate-receipt/1',
    };

    // With an older loader stub (2.25.1) in project ancestry, declared occluder inputs are refused instead of falling back to OWN_ROOT.
    const stubParts=join(root,'node_modules/@rig-c/parts');
    await mkdir(join(stubParts,'src'),{recursive:true});
    await writeFile(join(stubParts,'package.json'),JSON.stringify({name:'@rig-c/parts',version:'2.25.1'}));
    await writeFile(join(stubParts,'src/config.ts'),`export function configFileReferences(raw){
      const out=[];
      if(raw&&typeof raw==='object'){
        if(typeof raw.requirements==='string'&&raw.requirements)out.push({at:'requirements',value:raw.requirements,set(v){raw.requirements=v;}});
        if(raw.motion&&typeof raw.motion.animations_from==='string'&&raw.motion.animations_from)out.push({at:'motion.animations_from',value:raw.motion.animations_from,set(v){raw.motion.animations_from=v;}});
      }
      return out;
    }\n`);
    const withEntries=structuredClone(baseProject);
    withEntries.drafts[0].config_inputs.push(imageEntry,plateEntry);
    await writeFile(projectPath,JSON.stringify(withEntries));
    await expect(loadOpenPackage({input:fixture.input,project:fixture.project})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
    await rm(join(root,'node_modules'),{recursive:true,force:true});

    // Missing image or plate entry in config_inputs is refused under installed @rig-c/parts@2.35.0.
    const missingPlate=structuredClone(baseProject);
    missingPlate.drafts[0].config_inputs.push(imageEntry);
    await writeFile(projectPath,JSON.stringify(missingPlate));
    await expect(loadOpenPackage({input:fixture.input,project:fixture.project})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');

    // Wrong spec on plate entry is refused.
    const wrongSpec=structuredClone(baseProject);
    wrongSpec.drafts[0].config_inputs.push(imageEntry,{...plateEntry,spec:'wrong-spec/1'});
    await writeFile(projectPath,JSON.stringify(wrongSpec));
    await expect(loadOpenPackage({input:fixture.input,project:fixture.project})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');

    // Exact create#326 (93b361f) shape succeeds across joinProject, assertCurrent, and draftProducerInputs via logical options.cwd.
    const externalCwd=join(root,'external-cwd');
    await mkdir(join(externalCwd,'node_modules/@rig-c'),{recursive:true});
    await symlink(locateInstalledParts(),join(externalCwd,'node_modules/@rig-c/parts'));
    await writeFile(projectPath,JSON.stringify(withEntries));
    const opened=await loadOpenPackage({input:fixture.input,project:fixture.project},{cwd:externalCwd});
    if(opened.mode!=='single'||!opened.joined?.draft)throw new Error('Expected joined draft with occluders');
    expect(opened.joined.draft.record.config_inputs).toContainEqual(imageEntry);
    expect(opened.joined.draft.record.config_inputs).toContainEqual(plateEntry);
    await opened.joined.assertCurrent();

    // Changing sibling plate.png does not invalidate assertCurrent or draftProducerInputs.
    await writeFile(siblingPath,'sibling-plate-v2');
    await opened.joined.assertCurrent();
    const opt=draftRebuildOption(opened.joined)!;
    await expect(draftProducerInputs(opt,true)).resolves.toMatchObject({
      config:configPath,
      configHash:digest(configText),
    });

    // Mutating receipt.json or image invalidates assertCurrent and draftProducerInputs.
    await writeFile(receiptPath,Buffer.concat([receiptBytes,Buffer.from(' ')]));
    await expect(opened.joined.assertCurrent()).rejects.toThrow('INTERVIEW_OPTIONS_STALE');
    await expect(draftProducerInputs(opt,true)).rejects.toThrow('REBUILD_INPUTS_CHANGED');
    await writeFile(receiptPath,receiptBytes);
    await opened.joined.assertCurrent();

    await writeFile(imagePath,Buffer.concat([imageBytes,Buffer.from('x')]));
    await expect(opened.joined.assertCurrent()).rejects.toThrow('INTERVIEW_OPTIONS_STALE');
    await expect(draftProducerInputs(opt,true)).rejects.toThrow('REBUILD_INPUTS_CHANGED');
    await writeFile(imagePath,imageBytes);
    await opened.joined.assertCurrent();
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});

test('#708 a draft recorded with the default --parts (the draft directory itself) joins, as cg-miko accepted-v6 does',async()=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'review-draft-default-parts-'));
  try{
    const f=await joinedVerdictFixture(root);
    const draft=join(root,'derived/drafts/chain'),input=join(draft,'input');
    for(const entry of await readdir(input))await Bun.$`mv ${join(input,entry)} ${join(draft,entry)}`.quiet();
    await rm(input,{recursive:true});
    const path=join(root,'project.json'),project=JSON.parse(await readFile(path,'utf8'));
    project.drafts[0].parts.path='derived/drafts/chain';
    for(const file of project.drafts[0].parts.files)file.path=file.path.replace('derived/drafts/chain/input/','derived/drafts/chain/');
    await writeFile(path,JSON.stringify(project,null,2)+'\n');
    const opened=await loadOpenPackage({input:f.input,project:{root,draftId:'chain'}});
    if(opened.mode!=='single')throw new Error('Expected a single joined package');
    expect(opened.joined?.draft).toBeDefined();
    project.drafts[0].parts.path='derived/drafts/chainx';
    await writeFile(path,JSON.stringify(project,null,2)+'\n');
    await expect(loadOpenPackage({input:f.input,project:{root,draftId:'chain'}})).rejects.toThrow('INTERVIEW_SOURCE_MISMATCH');
  }finally{await rm(root,{recursive:true,force:true});}
});
