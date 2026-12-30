import { getLanguagePreference, setLanguagePreference, t, tr } from '../web/i18n.ts';
import { catalogShards, readCatalogSource, WEB_STRING_EXEMPTIONS, assertCatalogParity, checkWebHardcodedStrings } from './helpers/i18n-test-helpers.ts';
import { rigWorkspaceMarkup, rigReviewDialogMarkup, rigLayerControlsMarkup, sharedViewToolsMarkup, sharedCommentMarkup } from '../src/rig-workspace-markup.ts';
import { expect, test } from 'bun:test';
import { readdir, readFile } from 'node:fs/promises';
import { enCatalog } from '../web/catalog-en.ts';
import { koCatalog } from '../web/catalog-ko.ts';
import { jobSubmissionRefusal } from '../web/job-session.ts';

test('#839 Korean saved readback aliases use the requested conversational ending',()=>{
 for(const key of ['Human action saved.','job.saved']){
  expect(koCatalog[key]).toBe('사용자 작업을 저장했어요.');
  expect(enCatalog[key]).toBe('Human action saved.');
 }
});

test('#788 Setup and historical still refusals retain paired EN/KO messages without exemptions',()=>{
 for(const code of ['JOB_STILL_CAMERA_NOT_FIXED','JOB_STILL_VIEW_UNSUPPORTED','JOB_STILL_BINDING_MISMATCH','JOB_ACT_NOTHING_TO_SUBMIT','Record checkpoint notes and outcomes.','PARTS_VERDICT_READ_ONLY: a pending parts review and an explicit verdict output directory are required.'])for(const catalog of [enCatalog,koCatalog]) {
  expect(catalog[code]).toBeUndefined();
 }
 for(const code of ['job.submit.JOB_STILL_BINDING_MISMATCH','job.submit.JOB_ACT_NOTHING_TO_SUBMIT'])for(const catalog of [enCatalog,koCatalog]) {
  expect(catalog[code]).toBeUndefined();
 }
 expect(enCatalog['job.refusal.JOB_MODEL_MISSING']).toBe('This request has no compiled model.');
 expect(koCatalog['job.refusal.JOB_MODEL_MISSING']).toBe('이 요청에는 컴파일된 모델이 없어요.');
 expect(enCatalog['Send comments']).toBe('Send comments');
 expect(koCatalog['Send comments']).toBe('코멘트 보내기');
 for(const code of ['JOB_STILL_CAPTURE_FAILED',
  'JOB_STILL_UNAVAILABLE','JOB_STILL_OUTPUT_FAILED']) {
  expect(enCatalog[code]).toBeDefined();expect(koCatalog[code]).toBeDefined();
  expect(enCatalog[code]!.startsWith(code+' · ')).toBe(true);
  expect(koCatalog[code]!.startsWith(code+' · ')).toBe(true);
  expect(t(code,undefined,'en')).toBe(enCatalog[code]);
  expect(t(code,undefined,'ko')).toBe(koCatalog[code]);
  expect(koCatalog[code]).toMatch(/[가-힣]/);
 }
 expect(WEB_STRING_EXEMPTIONS.some(row=>row.file==='web/job-rig-capture.ts')).toBe(false);
});

for(const [language,catalog] of [['en',enCatalog],['ko',koCatalog]] as const){
 test(`#1166 historical still refusal codes retain specific ${language} copy`,()=>{
  const previous=getLanguagePreference();
  try{
   setLanguagePreference(language);
   const codes=['JOB_STILL_CAMERA_NOT_FIXED','JOB_STILL_VIEW_UNSUPPORTED'];
   expect(codes.map(code=>jobSubmissionRefusal(new Error(code)).text)).toEqual(codes.map(code=>
    catalog['Review was not submitted: {0}']!.replace('{0}',catalog['job.submit.'+code]??code)));
   expect(jobSubmissionRefusal(new Error('JOB_ACT_NOTHING_TO_SUBMIT'))).toMatchObject({
    code:'JOB_ACT_NOTHING_TO_SUBMIT',
    text:catalog['Review was not submitted: {0}']!.replace('{0}',catalog['No comments yet.']!),
   });
  }finally{setLanguagePreference(previous);}
 });
}

test('Korean catalogue calls a comment 코멘트 everywhere and never 댓글',()=>{
 expect(Object.values(koCatalog).filter(value=>value.includes('댓글'))).toEqual([]);
 expect(Object.values({...koCatalog,planted:'이 댓글'}).filter(value=>value.includes('댓글'))).toEqual(['이 댓글']);
});

test('Bar 1: English and Korean catalogues hold the exact same key and placeholder set, and a planted missing key fails it',()=>{
 expect(()=>assertCatalogParity(enCatalog,koCatalog)).not.toThrow();
 expect(Object.keys(enCatalog).length).toBe(Object.keys(koCatalog).length);

 // Planted missing key in Korean catalogue must fail the parity check.
 const missingKo={...koCatalog} as Record<string,string>;
 delete missingKo['Write review'];
 expect(()=>assertCatalogParity(enCatalog,missingKo)).toThrow('CATALOG_MISSING_KEY: koCatalog is missing key "Write review"');

 // Planted extra key in Korean catalogue must fail the parity check.
 const extraKo={...koCatalog,'Planted extra key':'심어진 추가 키'};
 expect(()=>assertCatalogParity(enCatalog,extraKo)).toThrow('CATALOG_EXTRA_KEY: koCatalog has key absent from enCatalog: "Planted extra key"');

 // Planted placeholder mismatch must fail the parity check.
 const brokenPlaceholderKo={...koCatalog,'Resize {0}':'크기 조절'};
 expect(()=>assertCatalogParity(enCatalog,brokenPlaceholderKo)).toThrow('CATALOG_PLACEHOLDER_MISMATCH: key "Resize {0}"');
});

test('catalog shards match across languages and each barrel contains every entry exactly once',async()=>{
 const [en,ko]=await Promise.all([catalogShards('en'),catalogShards('ko')]);
 expect(en.map(file=>file.href.replace(/-en\.ts$/, '-ko.ts'))).toEqual(ko.map(file=>file.href));
 for(const [files,catalog] of [[en,enCatalog],[ko,koCatalog]] as const){
  const entries=await Promise.all(files.map(async file=>{
   const [shard]=Object.values(await import(file.href));
   return Object.entries(shard as Record<string,string>);
  }));
  const all=entries.flat();
  expect(all.length).toBe(Object.keys(catalog).length);
  expect(Object.fromEntries(all)).toEqual(catalog);
 }
});

test('Bar 2: checkWebHardcodedStrings passes on web/, lists every exemption with its reason, and catches planted hardcoded strings',async()=>{
 const webDir=new URL('../web/',import.meta.url);
 const entries=await readdir(webDir,{recursive:true});
 const files:Array<{path:string;content:string}>=[];
 for(const name of entries.sort()){
  if(name.endsWith('.html')||name.endsWith('.ts')){
   files.push({path:`web/${name}`,content:await readFile(new URL(name,webDir),'utf8')+(name==='index.html'?rigWorkspaceMarkup+rigReviewDialogMarkup+rigLayerControlsMarkup+sharedViewToolsMarkup+sharedCommentMarkup:'')});
  }
 }
 const clean=checkWebHardcodedStrings(files);
 expect(clean.violations).toEqual([]);
 expect(clean.ok).toBe(true);

 // Every exemption has a non-empty reason, and the temporary #276 stage-comments exemptions are removed.
 expect(WEB_STRING_EXEMPTIONS.length).toBeGreaterThan(0);
 for(const exemption of WEB_STRING_EXEMPTIONS){
  expect(exemption.reason.trim().length).toBeGreaterThan(10);
 }
 expect(WEB_STRING_EXEMPTIONS.some(e=>e.file==='web/stage-comments.ts')).toBe(false);
 expect(WEB_STRING_EXEMPTIONS.some(e=>e.match.includes('Comment'))).toBe(false);

 // An exemption without a reason is refused.
 expect(()=>checkWebHardcodedStrings(files,{exemptions:[...WEB_STRING_EXEMPTIONS,{file:'web/main.ts',match:'foo',reason:'   '}]})).toThrow('I18N_EXEMPTION_REASON_REQUIRED');

 // Planted control 1: hardcoded visible text in HTML fails.
 const plantedHtml=files.map(f=>f.path==='web/index.html'?{...f,content:f.content.replace('</body>','<button type="button">Planted hardcoded button label</button></body>')}:f);
 const resHtml=checkWebHardcodedStrings(plantedHtml);
 expect(resHtml.ok).toBe(false);
 expect(resHtml.violations.some(v=>v.file==='web/index.html'&&v.kind==='html-text'&&v.text==='Planted hardcoded button label')).toBe(true);

 // Planted control 2: hardcoded visible attribute in shared entry markup fails.
 const plantedAttr=files.map(f=>f.path==='web/index.html'?{...f,content:f.content.replace('</body>','<input aria-label="Planted hardcoded aria label"></body>')}:f);
 const resAttr=checkWebHardcodedStrings(plantedAttr);
 expect(resAttr.ok).toBe(false);
 expect(resAttr.violations.some(v=>v.file==='web/index.html'&&v.kind==='html-attr'&&v.text==='Planted hardcoded aria label')).toBe(true);

 // Planted control 3: hardcoded visible string literal in TypeScript fails.
 const plantedTs=files.map(f=>f.path==='web/main.ts'?{...f,content:f.content+'\nconst plantedVisibleWarning = "Planted hardcoded status message";\nvoid plantedVisibleWarning;\n'}:f);
 const control=plantedTs.find(f=>f.path==='web/main.ts')!;
 for(const path of ['web/catalog/helper.ts','web/catalog/nested/ui-en.ts','web/catalog/ui-fr.ts']){
  expect(checkWebHardcodedStrings([{...control,path}]).violations.some(v=>v.text==='Planted hardcoded status message')).toBe(true);
 }
 const resTs=checkWebHardcodedStrings(plantedTs);
 expect(resTs.ok).toBe(false);
 expect(resTs.violations.some(v=>v.file==='web/main.ts'&&v.kind==='ts-string'&&v.text==='Planted hardcoded status message')).toBe(true);
});

test('Bar 2 entity decoding: &amp;lt; decodes once to &lt;, while &lt; decodes to < and &amp; to &',()=>{
 const res=checkWebHardcodedStrings([
  {
   path:'web/planted.html',
   content:'<button type="button">Double &amp;lt; escaped</button><button type="button">Single &lt; tag</button><button type="button">Bare &amp; sign</button>',
  },
 ],{catalog:{},exemptions:[]});
 expect(res.ok).toBe(false);
 expect(res.violations.map(v=>v.text)).toEqual([
  'Double &lt; escaped',
  'Single < tag',
  'Bare & sign',
 ]);
});

test('#1037 F17: KO catalog drops bracketed English UI labels (grep count 0) while preserving real file, code, and unit brackets',async()=>{
 const koSource=await readCatalogSource('ko');
 const bracketedUiRe=/": ".*[가-힣][^"]*\((Apply|Reset|REGIONS|Solo|Turn|Idle|[A-Z][a-z]+)\)/;
 const hits=koSource.split('\n').filter(line=>bracketedUiRe.test(line));
 expect(hits).toEqual([]);
 expect(koCatalog['REGIONS']).toBe('영역');
 expect(koCatalog['Gust']).toBe('돌풍');
 expect(koCatalog['Linear']).toBe('선형');
 expect(koCatalog['SEAM PAIR']).toBe('심 쌍');
 expect(koCatalog['Cloth links']).toBe('천 링크');
 expect(koCatalog['Cloth {0}']).toBe('천 {0}');
 // Kept real-name brackets: files, codes, and units stay intact.
 expect(koCatalog['v / t (remesh.json)']).toContain('(remesh.json)');
 expect(koCatalog['{0}: the package supplies no compiled model document (skeleton.model.json); {1} read from it']).toContain('(skeleton.model.json)');
 expect(koCatalog['frame is unavailable: no explicit producer frame index at this time (COMMENT_FRAME_UNAVAILABLE)']).toContain('(COMMENT_FRAME_UNAVAILABLE)');
 expect(koCatalog['how far the silhouette grows before it is traced, px: 0, or 1 or more']).toContain('(px)');
 expect(koCatalog['flip degrees']).toContain('(°)');
});

test('#1037 KO catalog uses 레퍼런스 for the noun reference and keeps 참조 only on explicit verb/see entries',()=>{
 const allowedVerbKeys=new Set([
  'Comparison and submission session refer to different source identities. Reopen the review.',
  "Review's pre-check refuses the pending idle (lines above); the producer would refuse it by the same name",
  '{0} physics constraints editable from the handoff config · {1} not editable (reasons below) · {2} chains from bone parentage',
 ]);
 const hits=Object.entries(koCatalog).filter(([,v])=>v.includes('참조')).map(([k])=>k);
 const unexpected=hits.filter(k=>!allowedVerbKeys.has(k));
 expect(unexpected).toEqual([]);
 expect(hits.sort()).toEqual([...allowedVerbKeys].sort());
 expect(t('job.imageRole.reference',undefined,'ko')).toBe(t('Reference',undefined,'ko'));
 expect(tr('1600% · Reference','ko')).toBe(`1600% · ${t('Reference',undefined,'ko')}`);
 expect(tr('reference.png · Reference','ko')).toBe(`reference.png · ${t('Reference',undefined,'ko')}`);
});
