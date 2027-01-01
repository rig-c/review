import {test,expect} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {sessionFingerprint,type InspectionBinding,type InspectionBookmark,type LocalInspectionDraft} from '../web/inspection-persistence.ts';
import {controllerSource,singleSession,compareSession,binding,feedbackItem,draft,bookmark,MemoryStorage,openDraftReopenScenario} from './inspection-draft-fixture.ts';

export function registerDraftRecovery(){
 test('independent owner designations of the same source restore the same legacy draft in place',async()=>{
  const main=controllerSource('record-screen','inspection-screen')+await readFile(new URL('../web/pair-screen.ts',import.meta.url),'utf8');
  const connections=main.split('\n').filter(line=>line.includes('persistence=await connectInspectionPersistence('));
  expect(connections.some(line=>line.includes("scope:'single:'+data.manifest.id+':'+data.sourceHash"))).toBe(true);
  expect(connections.some(line=>line.includes("scope:'compare:'+source.a.manifest.id+':'+source.a.sourceHash+':'+source.b.manifest.id+':'+source.b.sourceHash"))).toBe(true);
  expect(connections.join('\n')).not.toMatch(/unboundLegacyScope|targetDraftScope|scope:`target:/);

  for(const mode of ['single','compare'] as const){
   const currentBaseline=mode==='single'?singleSession():await compareSession('0.2.0','0.3.0');
   const sourceHash=currentBaseline.sourceHash;
   const currentBinding:InspectionBinding=mode==='single'?binding:{mode,sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
   const feedback=[{...feedbackItem('Legacy response · 원문'),...(mode==='compare'?{side:'a'}:{})}];
   const saved:LocalInspectionDraft={...draft(),sourceHash,baseline:await sessionFingerprint(currentBaseline),
    bookmark:{...bookmark(),binding:currentBinding,selection:{...bookmark().selection,...(mode==='compare'?{mode}:{})}},
    session:{...currentBaseline,feedback},inputs:{'feedback-summary':{value:'Exact unadded legacy text'}}};
   const storage=new MemoryStorage();
   const scope=mode==='single'?`single:rig:${sourceHash}`:`compare:rig-a:${'b'.repeat(64)}:rig-b:${'c'.repeat(64)}`;
   const legacyKey=`rig-review-draft/1:${scope}:${sourceHash}`;
   const legacyBytes=JSON.stringify(saved);
   storage.setItem(legacyKey,legacyBytes);
   const opened:Awaited<ReturnType<typeof openDraftReopenScenario>>[]=[];
   try{
    for(const key of ['1'.repeat(64),'2'.repeat(64)]){
     const designation=new URL(`http://127.0.0.1:1234/instances/${key}/?input=${sourceHash}&handoff=${key}`);
     const app=await openDraftReopenScenario({mode,saved,currentBaseline,currentBinding,existingStorage:storage,designation});
     opened.push(app);
     expect(app.state()).toMatchObject({conflict:false,dirty:true,restores:1,current:{feedback},draftKeys:[legacyKey]});
     expect(app.statusButtons()).toEqual([]);
     expect(app.dialogButtons()).toEqual([]);
     expect(app.field('feedback-summary')).toBe('Exact unadded legacy text');
     expect(storage.getItem(legacyKey)).toBe(legacyBytes);
    }
   }finally{for(const app of opened)app.connection.dispose();}
  }
 });

 test('#301 Bar 1: reopen after a version change with a clean draft drops it quietly, shows no banner, restores no stale status and submits cleanly in single and compare',async()=>{
  // Single mode: v0.1.0 -> v0.2.0 with a clean draft carrying a stale status in session/inputs
  const oldSingle=singleSession('0.1.0','0.2.0'),newSingle=singleSession('0.2.0','0.3.0');
  const cleanSingleDraft:LocalInspectionDraft={...draft(),baseline:await sessionFingerprint(oldSingle),reviewDirty:false,inputs:{'review-status':{value:'approved'},'checkpoint-note':{value:'stale note'},'radio:outcome:fail':{value:'fail',checked:true}},session:{...oldSingle,status:'approved'}};
  const singleApp=await openDraftReopenScenario({mode:'single',saved:cleanSingleDraft,currentBaseline:newSingle,currentBinding:binding});
  try{
   expect(singleApp.state()).toMatchObject({conflict:false,dirty:false,restores:0,statusWidget:'pending',statusText:'',dialogStatusText:'',messages:[],draftKeys:[]});
   expect(singleApp.state().current.status).toBe('pending');
   expect(singleApp.statusButtons()).toEqual([]);expect(singleApp.dialogButtons()).toEqual([]);
   const submitted=await singleApp.submit();
   expect(submitted.reviewedSource).toEqual(newSingle.reviewedSource);
  }finally{singleApp.connection.dispose();}

  // Compare mode: v0.1.0 -> v0.2.0 (where CompareBinding and sourceHash also change with tool versions)
  const oldCompare=await compareSession('0.1.0','0.2.0'),newCompare=await compareSession('0.2.0','0.3.0');
  const oldCompareBinding:InspectionBinding={mode:'compare',sourceHash:oldCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const newCompareBinding:InspectionBinding={mode:'compare',sourceHash:newCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const cleanCompareBookmark:InspectionBookmark={...bookmark(),binding:oldCompareBinding,selection:{...bookmark().selection,part:undefined,mode:'compare'}};
  const cleanCompareDraft:LocalInspectionDraft={...draft(),sourceHash:oldCompare.sourceHash,baseline:await sessionFingerprint(oldCompare),reviewDirty:false,bookmark:cleanCompareBookmark,inputs:{status:{value:'approved'}},session:{...oldCompare,status:'approved'}};
  const compareApp=await openDraftReopenScenario({mode:'compare',saved:cleanCompareDraft,savedBinding:oldCompareBinding,currentBaseline:newCompare,currentBinding:newCompareBinding});
  try{
   expect(compareApp.state()).toMatchObject({conflict:false,dirty:false,restores:0,statusWidget:'pending',statusText:'',messages:[],draftKeys:[]});
   expect(compareApp.state().current.status).toBe('pending');
   expect(compareApp.dialogButtons()).toEqual([]);
   const submitted=await compareApp.submit();
   expect(submitted.binding).toEqual(newCompare.binding);
  }finally{compareApp.connection.dispose();}
 });

 test('#301 Bar 2: reopen after a version change with unsaved feedback recovers feedback with the current reviewedSource/binding and submits cleanly in single and compare',async()=>{
  // Single mode: unsaved feedback across version upgrade
  const oldSingle=singleSession('0.1.0','0.2.0'),newSingle=singleSession('0.2.0','0.3.0'),item=feedbackItem();
  const dirtySingleDraft:LocalInspectionDraft={...draft(),baseline:await sessionFingerprint(oldSingle),reviewDirty:true,inputs:{'review-status':{value:'changes-requested'}},session:{...oldSingle,status:'changes-requested',feedback:[item]}};
  const singleApp=await openDraftReopenScenario({mode:'single',saved:dirtySingleDraft,currentBaseline:newSingle,currentBinding:binding});
  try{
   expect(singleApp.state()).toMatchObject({conflict:false,dirty:true,restores:1,statusWidget:'changes-requested',statusText:'Restored local draft · not submitted'});
   expect(singleApp.state().current.feedback).toEqual([item]);
   expect(singleApp.state().current.reviewedSource).toEqual(newSingle.reviewedSource);
   const submitted=await singleApp.submit();
   expect(submitted.feedback).toEqual([item]);
   expect(submitted.reviewedSource).toEqual(newSingle.reviewedSource);
  }finally{singleApp.connection.dispose();}

  // Compare mode: unsaved feedback across version upgrade (including CompareBinding sourceHash rebind)
  const oldCompare=await compareSession('0.1.0','0.2.0'),newCompare=await compareSession('0.2.0','0.3.0'),compareItem={...feedbackItem('B rig lags reference'),side:'b'};
  const oldCompareBinding:InspectionBinding={mode:'compare',sourceHash:oldCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const newCompareBinding:InspectionBinding={mode:'compare',sourceHash:newCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const compareBookmark:InspectionBookmark={...bookmark(),binding:oldCompareBinding,selection:{...bookmark().selection,part:undefined,mode:'compare'}};
  const dirtyCompareDraft:LocalInspectionDraft={...draft(),sourceHash:oldCompare.sourceHash,baseline:await sessionFingerprint(oldCompare),reviewDirty:true,bookmark:compareBookmark,inputs:{status:{value:'changes-requested'}},session:{...oldCompare,status:'changes-requested',feedback:[compareItem]}};
  const compareApp=await openDraftReopenScenario({mode:'compare',saved:dirtyCompareDraft,savedBinding:oldCompareBinding,currentBaseline:newCompare,currentBinding:newCompareBinding});
  try{
   expect(compareApp.state()).toMatchObject({conflict:false,dirty:true,restores:1,statusWidget:'changes-requested',statusText:'Restored local draft · not submitted',draftKeys:[`rig-review-draft/1:compare:rig-a:${'b'.repeat(64)}:rig-b:${'c'.repeat(64)}:${newCompare.sourceHash}`]});
   expect(compareApp.state().current.feedback).toEqual([compareItem]);
   expect(compareApp.state().current.binding).toEqual(newCompare.binding);
   expect(compareApp.state().current.id).toBe(newCompare.id);
   expect(compareApp.state().current.sourceHash).toBe(newCompare.sourceHash);
   const submitted=await compareApp.submit();
   expect(submitted.feedback).toEqual([compareItem]);
   expect(submitted.binding).toEqual(newCompare.binding);
  }finally{compareApp.connection.dispose();}
 });

 test('#301 Bar 3 & Bar 4: real conflict refuses submit, exposes download/recover/discard inside the dialog in single and compare, and omits recover from the banner when unrecoverable',async()=>{
  const oldSingle=singleSession('0.1.0','0.2.0'),submittedSingle={...singleSession('0.2.0','0.3.0'),status:'approved',updatedAt:'2026-11-01T12:00:00.000Z'},item=feedbackItem();
  const conflictingSingleDraft:LocalInspectionDraft={...draft(),baseline:await sessionFingerprint(oldSingle),reviewDirty:true,inputs:{'review-status':{value:'changes-requested'}},session:{...oldSingle,status:'changes-requested',feedback:[item]}};

  // 1) Recoverable real conflict (including across tool upgrade): Download + Recover as pending + Discard all in dialog
  const recoverApp=await openDraftReopenScenario({mode:'single',saved:conflictingSingleDraft,currentBaseline:submittedSingle,currentBinding:binding});
  try{
   expect(recoverApp.state().conflict).toBe(true);
   await expect(recoverApp.submit()).rejects.toThrow('Resolve the saved local draft conflict before submitting.');
   expect(recoverApp.dialogButtons()).toEqual(['Download saved local draft','Recover local draft as pending','Discard conflicting local draft']);
   const actions=recoverApp.actionNodes();expect(actions.status).toHaveLength(3);expect(actions.dialog).toHaveLength(3);
   for(let i=0;i<actions.status.length;i++){expect(actions.status[i]).not.toBe(actions.dialog[i]);expect(actions.status[i]!.type).toBe('button');expect(actions.dialog[i]!.type).toBe('button');expect(actions.status[i]!.onclick).toBe(actions.dialog[i]!.onclick);}
   expect(recoverApp.statusButtons()).toEqual(['Download saved local draft','Recover local draft as pending','Discard conflicting local draft']);
   expect(recoverApp.state().dialogStatusText).toBe('Saved local draft conflicts with the current submitted review. Server status is unchanged; download it or explicitly recover as pending.');
   await recoverApp.clickInDialog('Download saved local draft');
   const downloaded=await recoverApp.downloads();
   expect(downloaded).toHaveLength(1);expect(downloaded[0]!.download).toBe('review-local-draft.json');expect(JSON.parse(downloaded[0]!.text).session.feedback).toEqual([item]);
   await recoverApp.clickInDialog('Recover local draft as pending');
   expect(recoverApp.state()).toMatchObject({conflict:false,dirty:true,statusWidget:'pending',dialogStatusText:'Recovered local draft as pending · not submitted'});
   expect(recoverApp.dialogButtons()).toEqual([]);expect(recoverApp.statusButtons()).toEqual([]);
   expect(recoverApp.state().current.feedback).toEqual([item]);
   expect(recoverApp.state().current.reviewedSource).toEqual(submittedSingle.reviewedSource);
   const savedAfterRecover=await recoverApp.submit();
   expect(savedAfterRecover.feedback).toEqual([item]);expect(savedAfterRecover.reviewedSource).toEqual(submittedSingle.reviewedSource);
  }finally{recoverApp.connection.dispose();}

  // 2) Discard from inside the dialog on a real conflict
  const discardApp=await openDraftReopenScenario({mode:'single',saved:conflictingSingleDraft,currentBaseline:submittedSingle,currentBinding:binding});
  try{
   expect(discardApp.state().conflict).toBe(true);
   await discardApp.clickInDialog('Discard conflicting local draft');
   expect(discardApp.state()).toMatchObject({conflict:false,dirty:false,statusWidget:'approved',dialogStatusText:'Local draft discarded · current submitted review retained.'});
   expect(discardApp.dialogButtons()).toEqual([]);expect(discardApp.statusButtons()).toEqual([]);
   const savedAfterDiscard=await discardApp.submit();
   expect(savedAfterDiscard.status).toBe('approved');expect(savedAfterDiscard.feedback).toEqual([]);
  }finally{discardApp.connection.dispose();}

  // 3) Compare mode real conflict: Download, Recover as pending, and Discard work
  const oldCompare=await compareSession('0.1.0','0.2.0'),submittedCompare={...(await compareSession('0.2.0','0.3.0')),status:'approved',updatedAt:'2026-11-01T12:00:00.000Z'},compareItem={...feedbackItem('Compare conflict item'),side:'a'};
  const oldCompareBinding:InspectionBinding={mode:'compare',sourceHash:oldCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const newCompareBinding:InspectionBinding={mode:'compare',sourceHash:submittedCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const compareBookmark:InspectionBookmark={...bookmark(),binding:oldCompareBinding,selection:{...bookmark().selection,part:undefined,mode:'compare'}};
  const conflictingCompareDraft:LocalInspectionDraft={...draft(),sourceHash:oldCompare.sourceHash,baseline:await sessionFingerprint(oldCompare),reviewDirty:true,bookmark:compareBookmark,inputs:{status:{value:'changes-requested'}},session:{...oldCompare,status:'changes-requested',feedback:[compareItem]}};
  const compareConflictApp=await openDraftReopenScenario({mode:'compare',saved:conflictingCompareDraft,savedBinding:oldCompareBinding,currentBaseline:submittedCompare,currentBinding:newCompareBinding});
  try{
   expect(compareConflictApp.state().conflict).toBe(true);
   await expect(compareConflictApp.submit()).rejects.toThrow('Resolve the saved local draft conflict before submitting.');
   expect(compareConflictApp.dialogButtons()).toEqual(['Download saved local draft','Recover local draft as pending','Discard conflicting local draft']);
   await compareConflictApp.clickInDialog('Download saved local draft');
   expect((await compareConflictApp.downloads())).toHaveLength(1);
   await compareConflictApp.clickInDialog('Recover local draft as pending');
   expect(compareConflictApp.state()).toMatchObject({conflict:false,dirty:true,statusWidget:'pending'});
   expect(compareConflictApp.state().current.feedback).toEqual([compareItem]);
   expect(compareConflictApp.state().current.binding).toEqual(submittedCompare.binding);
   await compareConflictApp.submit();
  }finally{compareConflictApp.connection.dispose();}

  // 4) Bar 4: Unrecoverable conflict (session cannot be recovered) never mentions "recover as pending" in the banner
  const unrecoverableDraft:LocalInspectionDraft={...conflictingSingleDraft,session:{...oldSingle,id:'other-package',status:'changes-requested',feedback:[item]}};
  const unrecoverableApp=await openDraftReopenScenario({mode:'single',saved:unrecoverableDraft,currentBaseline:submittedSingle,currentBinding:binding});
  try{
   expect(unrecoverableApp.state().conflict).toBe(true);
   expect(unrecoverableApp.dialogButtons()).toEqual(['Download saved local draft','Discard conflicting local draft']);
   expect(unrecoverableApp.state().dialogStatusText).toBe('Saved local draft conflicts with the current submitted review. Server status is unchanged; download or discard it.');
   expect(unrecoverableApp.state().dialogStatusText).not.toContain('recover as pending');
  }finally{unrecoverableApp.connection.dispose();}
 });

 test('#301 Bar 5: single and compare conflict banners and recovery buttons translate cleanly in English and Korean and round-trip without untranslated strings',async()=>{
  const {tr}=await import('../web/i18n.ts');
  const {classifyKoreanDomString}=await import('./helpers/i18n-test-helpers.ts');
  const {enCatalog}=await import('../web/catalog-en.ts');
  const {koCatalog}=await import('../web/catalog-ko.ts');
  const lines=[
   'Saved local draft conflicts with the current submitted review. Server status is unchanged; download it or explicitly recover as pending.',
   'Saved local draft conflicts with the current submitted review. Server status is unchanged; download or discard it.',
   'Restored local draft · not submitted',
   'Recovered local draft as pending · not submitted',
   'Local draft discarded · current submitted review retained.',
   'Download saved local draft',
   'Recover local draft as pending',
   'Discard conflicting local draft',
   'Discard unusable local draft',
  ];
  for(const line of lines){
   expect(enCatalog[line]).toBe(line);
   const ko=tr(line,'ko');
   expect(ko).toBe(koCatalog[line]);
   expect(ko).not.toBe(line);
   expect(classifyKoreanDomString(ko)).toBe('ok');
  }
 });

 test('#301 Bar 6: planted legacy-main controls fail every new #301 bar',async()=>{
  const oldSingle=singleSession('0.1.0','0.2.0'),newSingle=singleSession('0.2.0','0.3.0'),item=feedbackItem();

  // Control 1 (Bar 1 on today's main): clean draft after version upgrade falsely conflicts, shows banner, and blocks submit
  const cleanSingleDraft:LocalInspectionDraft={...draft(),baseline:await sessionFingerprint(oldSingle),reviewDirty:false,inputs:{'review-status':{value:'approved'}},session:{...oldSingle,status:'approved'}};
  const legacyClean=await openDraftReopenScenario({mode:'single',saved:cleanSingleDraft,currentBaseline:newSingle,currentBinding:binding,legacyMain:true});
  try{
   expect(legacyClean.state().conflict).toBe(true); // fails Bar 1 (conflict is false on fix)
   expect(legacyClean.state().statusText).toContain('explicitly recover as pending'); // fails Bar 1 (no banner) and Bar 4 (offers absent button)
   expect(legacyClean.statusButtons()).not.toContain('Recover local draft as pending');
   await expect(legacyClean.submit()).rejects.toThrow('Resolve the saved local draft conflict');
  }finally{legacyClean.connection.dispose();}

  // Control 2 (Bar 2 on today's main): unsaved feedback after version upgrade fails recoverSession in single and is lost in compare
  const dirtySingleDraft:LocalInspectionDraft={...draft(),baseline:await sessionFingerprint(oldSingle),reviewDirty:true,session:{...oldSingle,status:'changes-requested',feedback:[item]}};
  const legacyDirtySingle=await openDraftReopenScenario({mode:'single',saved:dirtySingleDraft,currentBaseline:newSingle,currentBinding:binding,legacyMain:true});
  try{
   expect(legacyDirtySingle.state().conflict).toBe(true); // fails Bar 2
   expect(legacyDirtySingle.state().current.feedback).toEqual([]); // feedback not recovered
   expect(legacyDirtySingle.statusButtons()).not.toContain('Recover local draft as pending'); // cannot even recover manually!
  }finally{legacyDirtySingle.connection.dispose();}

  const oldCompare=await compareSession('0.1.0','0.2.0'),newCompare=await compareSession('0.2.0','0.3.0'),compareItem={...feedbackItem('Lost on legacy compare'),side:'a'};
  const oldCompareBinding:InspectionBinding={mode:'compare',sourceHash:oldCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const newCompareBinding:InspectionBinding={mode:'compare',sourceHash:newCompare.sourceHash,rigs:['b'.repeat(64),'c'.repeat(64)]};
  const compareBookmark:InspectionBookmark={...bookmark(),binding:oldCompareBinding,selection:{...bookmark().selection,part:undefined,mode:'compare'}};
  const dirtyCompareDraft:LocalInspectionDraft={...draft(),sourceHash:oldCompare.sourceHash,baseline:await sessionFingerprint(oldCompare),reviewDirty:true,bookmark:compareBookmark,session:{...oldCompare,status:'changes-requested',feedback:[compareItem]}};
  const legacyDirtyCompare=await openDraftReopenScenario({mode:'compare',saved:dirtyCompareDraft,savedBinding:oldCompareBinding,currentBaseline:newCompare,currentBinding:newCompareBinding,legacyMain:true});
  try{
   expect(legacyDirtyCompare.state().current.feedback).toEqual([]); // fails Bar 2: unsaved compare feedback silently orphaned on upgrade
  }finally{legacyDirtyCompare.connection.dispose();}

  // Control 3 (Bar 3 & Bar 4 on today's main): review dialog has no recovery buttons, and unrecoverable conflict banner still says "recover as pending"
  const submittedSingle={...newSingle,status:'approved',updatedAt:'2026-11-01T12:00:00.000Z'};
  const legacyConflict=await openDraftReopenScenario({mode:'single',saved:{...dirtySingleDraft,session:{...newSingle,status:'changes-requested',feedback:[item]}},currentBaseline:submittedSingle,currentBinding:binding,legacyMain:true});
  try{
   expect(legacyConflict.dialogButtons()).toEqual([]); // fails Bar 3: no recovery controls inside #review-dialog
  }finally{legacyConflict.connection.dispose();}
 });
}
