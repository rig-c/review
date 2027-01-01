import {inspectorSource} from './helpers/inspector-source.ts';
import {createRigViewControls} from './helpers/rig-view-controls.ts';
import {composedRigMarkup} from './helpers/workspace-status-dom.ts';
import {t} from '../web/i18n.ts';
import {rigLayerControlsMarkup,sharedCommentMarkup} from '../src/rig-workspace-markup.ts';
import {expect,test} from 'bun:test';
import {workspacePreferenceKey} from '../web/workspace-preferences.ts';
import {readFile} from 'node:fs/promises';
import {controllerSource,mainSource,openHost,Host} from './workspace-ui-host.ts';

const indexHtml=composedRigMarkup;
const between=(html:string,start:string,end:string)=>{const a=html.indexOf(start),b=html.indexOf(end,a);if(a<0||b<a)throw new Error(`index.html region missing: ${start} … ${end}`);return html.slice(a,b+end.length);};

export function registerWorkspaceShell(){
 test('canonical rig content preserves both source sections and all 19 real tool tabs; C6 mounts the Review act separately',async()=>{
  const html=await indexHtml(),inspector=between(html,'<section class="inspector"','</main>');
  expect([...inspector.matchAll(/role="tab"[^>]*data-block-target="([^"]+)"/g)].map(m=>m[1])).toEqual(['selected-part','modeling-tools','chest-regions','mesh-panel','weights','bones-panel','rig-fields','cuts-panel','cloth-panel','animation-dock','motion-tools','sound-panel','environment','physics-panel','idle-tracks','readings','requirements','retarget','report-panel']);
  expect([...inspector.matchAll(/data-inspector-panel="([^"]+)"/g)].map(m=>m[1])).toEqual(['rig','playback']);
  const source=await readFile(new URL('../web/inspector-panel.ts',import.meta.url),'utf8');
  expect(source).toContain("feedback.removeAttribute('data-inspector-panel')");expect(source).toContain('body.append(feedback);dialog.remove()');expect(source).toContain("row:{tabs,panels:tabs.flatMap(tab=>tab.panels),initialize:true}");
 });
 /** Controls that seek or play the shared playhead. */
 const seekOrPlay=['play','animation-select','scrub','frame-number','frame-jump','frame-scrub','idle-repeat','axis-select','axis-value','report-seek','report-time'];
 test('Setup holds no control that seeks or plays: the angle tool and panel and every transport control are in Animate',async()=>{
  const html=await indexHtml(),setup=between(html,'<section id="inspector-rig"','<section id="inspector-playback"'),animate=between(html,'<section id="inspector-playback"','</main>');
  for(const id of seekOrPlay){expect(setup).not.toContain(`id="${id}"`);expect(animate).toContain(`id="${id}"`);}
  for(const marker of ['data-proposal="angle"','id="angle-panel"','id="axis-state"']){expect(setup).not.toContain(marker);expect(animate).toContain(marker);}
  for(const id of ['selected-part','modeling-tools','part-set'])expect(setup).toContain(`id="${id}"`);
  expect([...html.matchAll(/data-proposal="([^"]+)"/g)].map(match=>match[1])).toEqual(['angle']);
 });
 /** Static Comments controls that move with the rest of the review dialog. */
 const feedbackIds=['inspector-feedback','provenance-version','provenance-rig','provenance-motion','provenance-full','source-files','checkpoint-detail','detail-title','detail-note','checkpoint-note','proposal-panel','correction-controls','correction-stage','correction-selector','correction-model','correction-post-fields','comments-list-host','proposal-boundary','feedback-warnings','feedback-applied-check','proposal-list','strip-panel','strip-scope','strip-reference','strip-format','strip-export','strip-status'];
 test('review dialog actions move once to the act row alongside Send comments with no decision select or Submit button',async()=>{
  const html=await indexHtml(),dialog=between(html,'<dialog id="review-dialog"','</dialog>');
  for(const id of feedbackIds){expect(dialog).toContain(` id="${id}"`);expect(html.split(` id="${id}"`).length).toBe(2);}
  for(const id of ['review-status','save','feedback-start','feedback-end','feedback-range-hint','feedback-target-kind','feedback-target-name','feedback-target-names','feedback-target-hint','feedback-category','correction-path','correction-words','add-proposal'])expect(dialog).not.toContain(` id="${id}"`);
  expect(dialog).not.toContain('for="review-status"');
  const composition=await inspectorSource();
  expect(composition).not.toContain('review-status');expect(composition).not.toContain("getElementById('save')");expect(composition).toContain('bottom.actHome.append(act)');expect(composition).toContain('actHome:actHome??heading');expect(composition).toContain('dialog.remove()');
  const main=await mainSource()+controllerSource('inspection-screen','record-screen','stage-jobs-screen','stage-draft','feedback-screen','playback-screen','player-screen');
  expect(main).toContain("rigInspector.row.reveal=()=>");expect(main).not.toContain('dialog.showModal()');expect(main).not.toContain("button('write-review')");
  expect(main).toContain("onStatus:value=>{draftStatus=value;renderDraftState();}");expect(main).toContain('rigAct.renderDraftState(recordSubmission);');expect(composition).toContain('actBar.setSaveState(');for(const id of ['review-draft-state','draft-state'])expect(main+composition).not.toMatch(new RegExp(`text\\('${id}'|el\\('${id}'\\)\\.(title|textContent)`));expect(main).toContain("text('review-message', value);");
  for(const gone of ["button('export')","button('export-markdown')","select('review-status')","button('save')"])expect(main).not.toContain(gone);
  const answer=between(composition,'function renderAnswerControls(','function renderDraftState(');
  expect(answer).toContain('sendComments.hidden=');
  expect(main).toContain("mountRigActControls(rigInspector.act,el('review-draft-recovery'))");
  expect(composition).toContain('recovery.after(sendComments)');
 });
 test('Stage 1 Parts has no hidden verdict handler or verdict route',async()=>{
  const source=await mainSource()+controllerSource('record-screen','inspection-screen','stage-jobs-screen','stage-draft','feedback-screen','playback-screen','player-screen');
  const viewControls=await readFile(new URL('../web/view-controls.ts',import.meta.url),'utf8');
  const parts=between(source,'async function startParts(','bindPartsNavigation(stage)');
  const partsControls=between(viewControls,'export function bindPartsViewControls(','export function bindPartsNavigation(');
  expect(parts+partsControls).not.toMatch(/button\(['"]save['"]\)\.onclick\s*=\s*(?!\s|null\b)\S/);
  expect(source+partsControls).not.toContain('/api/stage-parts/verdict');
 });
 test('the left column is a fixed header row and one scrolling body: strip, parts and Settings scroll together',async()=>{
  const html=await indexHtml(),css=await stylesCss(),left=between(html,'<aside class="left-panel">','<main>');
  expect(left.startsWith('<aside class="left-panel"><div class="left-header parts-header"><h2>PARTS</h2>')).toBe(true);expect(between(left,'<div class="left-header','</div>')).toContain('id="part-search"');
  const rules=(selector:string)=>ruleBodies(css,selector).join(';');
  expect(rules('.workspace-layout>.left-panel')).toContain('overflow:hidden');expect(rules('.left-header')).toContain('flex:none');expect(rules('.workspace-sources')).toContain('overflow:auto');
  for(const selector of ['.left-header','.workspace-settings','.package-context #checkpoints','.left-panel .parts-explorer'])expect(rules(selector)).not.toMatch(/overflow\s*:\s*(auto|scroll)/);
  const app=openHost({explorerLeft:true,leftHeader:true,tabs:['rig','playback']});try{
   const column=app.get('workspace-left'),body=column.children[1]!;expect(column.children.map(node=>node.className)).toEqual(['left-header parts-header','workspace-sources']);
   expect(body.children.map(node=>node.id||node.className)).toEqual(['package-context','parts-explorer','workspace-settings']);
  }finally{app.close();}
 });
 test('a pressed header selector is the selected section for scroll memory',()=>{
  const app=openHost({explorerLeft:true,pressed:true,tabs:['rig','playback']});try{
   app.panels.rig!.scrollTop=40;app.activate('playback');app.panels.playback!.scrollTop=90;app.activate('rig');expect(app.panels.rig!.scrollTop).toBe(40);app.activate('playback');expect(app.panels.playback!.scrollTop).toBe(90);
   expect(JSON.parse(app.ui.scroll())).toEqual({rig:{x:0,y:40},playback:{x:0,y:90}});
  }finally{app.close();}
 });
 test('every footer status readout lives inside footer and the stage-meta row is gone',async()=>{
  const html=await indexHtml(),footer=between(html,'<footer','</footer>');
  for(const id of ['message','source-hash','player-state','layout-state','renderer-state','layer-state','control-state','idle-state','draft-state'])expect(footer).toContain(`id="${id}"`);
  expect(html).not.toContain('stage-meta');expect(html.match(/role="status"/g)?.length).toBe(10);
 });
 test('the parts explorer is the left column with checkpoints and reference folded above it',async()=>{
  const html=await indexHtml(),left=between(html,'<aside class="left-panel">','<main>');
  expect(left.indexOf('<details id="package-context"')).toBeLessThan(left.indexOf('<aside id="parts-explorer"'));for(const id of ['checkpoints','checkpoint-title','reference-select','person-select'])expect(between(left,'<details id="package-context"','</details>')).toContain(`id="${id}"`);
  expect(html.slice(html.indexOf('</main>'),html.indexOf('<footer'))).toBe('</main></div>');expect(html.match(/parts-explorer/g)?.length).toBe(2);
 });

 let stylesText:Promise<string>|undefined;
 const stylesCss=()=>stylesText??=readFile(new URL('../web/styles.css',import.meta.url),'utf8');
 /** Declarations of every rule whose selector list is exactly `selector`, in source order. */
 const ruleBodies=(css:string,selector:string)=>[...css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m=>m[1]!.trim()===selector).map(m=>m[2]!);

 test('no id appears twice in index.html; the view-bar appearance select and Copy view link are gone',async()=>{
  const html=await indexHtml(),ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]!),seen=new Set<string>(),twice=ids.filter(id=>seen.has(id)||!seen.add(id));
  expect(ids.length).toBeGreaterThan(100);expect(twice).toEqual([]);
  for(const gone of ['id="appearance"','id="copy-view"','Copy view link','Appearance','class="view-options"','class="segmented"'])expect(html).not.toContain(gone);
  // The page's only theme select is the one Settings builds; the per-inspection idle toggle is in Animate's transport row.
  expect(html).not.toContain('<option value="system">');expect(html.match(/id="idle-repeat"/g)?.length).toBe(1);
  expect(between(html,'<section id="transport"','</section>')).toContain('id="idle-repeat"');
  expect(between(html,'<div class="viewbar">','<div id="stage-layout"')).not.toContain('idle-repeat');
 });

 test('each panel header is the first child of its panel and carries the sticky class',async()=>{
  const html=await indexHtml(),css=await stylesCss();
  const firstChild=(open:string)=>{const at=html.indexOf(open);if(at<0)throw new Error('missing '+open);const rest=html.slice(html.indexOf('>',at)+1);return rest.slice(0,rest.indexOf('>')+1);};
  expect(firstChild('<aside class="left-panel"')).toBe('<div class="left-header parts-header">');
  const parts=between(html,'<div class="left-header parts-header">','</div>');expect(parts).toContain('<h2>PARTS</h2>');expect(parts).toContain('id="part-search"');
  expect(firstChild('<section class="inspector"')).toBe('<div class="inspector-heading sticky-header">');expect(between(html,'<div class="inspector-heading sticky-header">','</div>')).not.toContain('role="tablist"');
  const ui=await readFile(new URL('../web/workspace-ui.ts',import.meta.url),'utf8');expect(ui).toContain(`settingsHeader.className='sticky-header settings-header'`);expect(ui).toContain('settings.append(settingsHeader,settingsBody)');
  const sticky=ruleBodies(css,'.sticky-header');expect(sticky.length).toBe(1);expect(sticky[0]).toContain('position:sticky');expect(sticky[0]).toContain('top:0');
  const app=openHost({explorerLeft:true,tabs:['rig','playback','feedback']});try{
   for(const panel of ['rightWidth','inspectorHeight']){const dialog=app.get('workspace-drawer-'+panel),header=dialog.children[0]!;expect(header.classes.has('sticky-header')).toBe(true);expect(header.children.some(node=>node.classes.has('workspace-drawer-close'))).toBe(true);}
   app.layout.clientWidth=420;app.layout.clientHeight=300;app.ui.refresh();app.flush();const dialog=app.get('workspace-drawer-rightWidth');expect(dialog.children[0]!.classes.has('sticky-header')).toBe(true);expect(dialog.children[1]!.id).toBe('workspace-left');
  }finally{app.close();}
 });

 test('rig mounts distinct primary and secondary toolbar regions using the shared control constructor',async()=>{
  const html=await indexHtml();
  for(const seam of ['data-workspace-comment','data-workspace-layers','data-workspace-view-tools','data-workspace-camera'])expect(html).toContain(seam);
  const app=openHost({explorerLeft:true,tabs:['rig','playback']});try{
   for(const partsOnly of [false,true]){
    const changes:string[]=[],controls=createRigViewControls(id=>changes.push(id),partsOnly);
    expect(controls.viewModeIds).toEqual(['compare','reference','rig','difference']);
    const root=controls.viewSwitch as unknown as Host,list=root.children[1]!;root.open=true;list.children[2]!.click();
    expect(changes).toEqual(['rig']);expect(root.open).toBe(false);
    root.open=true;list.children[3]!.click();expect(changes).toEqual(['rig','difference']);expect(root.open).toBe(false);
    expect(list.children.filter(node=>node.tagName==='BUTTON').map(node=>node.textContent)).toEqual(['Side by side','Reference','Rig','Difference'].map(label=>t(label)));
   }
  }finally{app.close();}
  for(const id of ['layer-images','layer-mesh','layer-bones'])expect(rigLayerControlsMarkup).toContain(`id="${id}"`);
  expect(sharedCommentMarkup.match(/id="stage-comment"/g)?.length).toBe(1);
  const css=await stylesCss();expect(css).toContain('.workspace-main-toolbar');expect(css).toContain('.workspace-secondary-toolbar');
 });

 test('one thin scrollbar rule from theme tokens covers every scrolling region',async()=>{
  const css=await stylesCss();
  expect(ruleBodies(css,'*').join(';')).toContain('scrollbar-width:thin;scrollbar-color:var(--rv-scrollbar-thumb) var(--rv-scrollbar-track)');
  expect(ruleBodies(css,'*::-webkit-scrollbar')).toEqual(['width:6px;height:6px']);
  expect(ruleBodies(css,'*::-webkit-scrollbar-thumb')[0]).toContain('background:var(--rv-scrollbar-thumb)');
  // Firefox takes the standard properties; Chromium/WebKit take the 6px pseudo-element rule, which Chromium ignores once scrollbar-width is set.
  const bare=css.replace(/\/\*[\s\S]*?\*\//g,'');expect(bare).toContain('@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;');
  expect(bare.match(/scrollbar-width/g)?.length).toBe(1);expect(bare.match(/::-webkit-scrollbar\{/g)?.length).toBe(1);
 });

 test('Settings theme shows the current inspection appearance when the page supplies it',()=>{
  let current:'system'|'dark'|'light'='light';const app=openHost({currentTheme:()=>current});try{
   expect(app.ui.defaults().theme).toBe('system');expect(app.get('settings-theme').value).toBe('light');
   current='dark';app.get('settings-reset').click();app.flush();expect(app.get('settings-theme').value).toBe('dark');
  }finally{app.close();}
  const plain=openHost();try{expect(plain.get('settings-theme').value).toBe('system');}finally{plain.close();}
 });

 test('the parts header is one row: the title and the search are the only children of one flex row',async()=>{
  const html=await indexHtml(),css=await stylesCss(),header=between(html,'<div class="left-header parts-header">','</div>').slice('<div class="left-header parts-header">'.length);
  // Top-level elements of the header row, in order: no separate label line.
  expect([...header.matchAll(/<([a-z0-9]+)[\s>]/g)].map(m=>m[1])).toEqual(['h2','input']);
  expect(header).toContain('aria-label="Find slot"');expect(header).not.toContain('<label');
  const row=ruleBodies(css,'.parts-header').join(';');expect(row).toContain('display:flex');expect(row).toContain('flex-direction:row');expect(row).toContain('flex-wrap:nowrap');
  expect(ruleBodies(css,'.parts-header input[type=search]').join(';')).toContain('flex:1');
 });
 test('Settings collapses from its own header; the state is a workspace preference, collapsed by default',()=>{
  const app=openHost({explorerLeft:true,tabs:['rig','playback']});try{
   const toggle=app.get('settings-toggle'),body=app.get('settings-body');expect(toggle.parentElement!.classes.has('sticky-header')).toBe(true);expect(toggle.getAttribute('aria-controls')).toBe('settings-body');
   expect(body.hidden).toBe(true);expect(toggle.getAttribute('aria-expanded')).toBe('false');expect(app.ui.defaults().settingsCollapsed).toBe(true);expect(app.get('settings-theme')).not.toBeNull();
   toggle.click();expect(body.hidden).toBe(false);expect(toggle.getAttribute('aria-expanded')).toBe('true');expect(JSON.parse(app.values.get(workspacePreferenceKey)!).settingsCollapsed).toBe(false);
   app.get('settings-reset').click();expect(body.hidden).toBe(false);
   toggle.click();expect(body.hidden).toBe(true);expect(JSON.parse(app.values.get(workspacePreferenceKey)!).settingsCollapsed).toBe(true);
  }finally{app.close();}
 });
 test('the footer View region body is a fixed popover above the footer, bounded by the viewport',async()=>{
  const css=await stylesCss(),body=ruleBodies(css,'.view-region-body').join(';');
  expect(body).toContain('position:fixed');expect(body).not.toContain('position:absolute');expect(body).toContain('bottom:calc(40px + 6px)');expect(body).toContain('right:8px');
  expect(body).toMatch(/max-height:calc\(100dvh - 40px - \d+px\)/);expect(body).toMatch(/max-width:calc\(100vw - \d+px\)/);expect(body).toContain('overflow:auto');
  expect(ruleBodies(css,':is(footer,.status-bar)').join(';')).toContain('height:40px');
 });
}
