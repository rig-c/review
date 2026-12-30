import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {type InputCdpSession} from '../parts-explorer-browser.ts';

/** Positive existing-publication control: same page/prompt, one test-only CSS declaration removed then restored. */
export async function unchangedPublishedHeight(page:InputCdpSession,out:string){
 await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
 const sample=()=>page.evaluate<{row:{height:number};prompt:string;viewport:number[];answers:{id:string;text:string}[];barMinHeight:string;controlHeight:string}>(`(()=>{
  const row=document.querySelector('#workspace-act-row'),bar=document.querySelector('#workspace-review-act');
  const askAnswers=[...row.querySelectorAll('#save,#request-changes,#workspace-pending-ask')].filter(node=>node.checkVisibility());
  const answers=(askAnswers.length?askAnswers:[...row.querySelectorAll('#send-comments')].filter(node=>node.checkVisibility())).map(node=>({id:node.id,text:node.textContent}));
  return {row:row.getBoundingClientRect().toJSON(),prompt:document.querySelector('#workspace-ask-headline').textContent,
    viewport:[innerWidth,innerHeight],answers,
    barMinHeight:getComputedStyle(bar).minHeight,controlHeight:getComputedStyle(document.documentElement).getPropertyValue('--control-height').trim()};
 })()`);
 const finalBefore=await sample();assert.ok(finalBefore.row.height>0&&finalBefore.answers.length>0,'positive control has a visible pending publication and answer');let baseline:Awaited<ReturnType<typeof sample>>|undefined;
 try{
  console.log('ACT_ROW_BASELINE_OVERRIDE_BEGIN '+JSON.stringify({out,method:'same page; test-only min-height:initial override; no source mutation'}));
  await page.evaluate(`(()=>{const style=document.createElement('style');style.id='review904-baseline-height';style.textContent='.workspace-act-row .workspace-act-bar{min-height:initial!important}';document.head.append(style);})()`);
  await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);baseline=await sample();
  await writeFile(join(out,'already-published-before-minheight.png'),await page.screenshot());
 }finally{await page.evaluate(`document.getElementById('review904-baseline-height')?.remove()`);}
 await page.evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);const final=await sample();
 await writeFile(join(out,'already-published-height-control.json'),JSON.stringify({method:'same-page controlled style override, baseline min-height:initial (old CSS default) then restored final declaration',finalBefore,baseline,final},null,2));
 assert.ok(baseline);assert.ok(['auto','0px'].includes(baseline.barMinHeight),'baseline uses the CSS initial minimum, not the new control-height minimum');assert.equal(final.barMinHeight,final.controlHeight);
 assert.equal(final.prompt,baseline.prompt);assert.deepEqual(final.viewport,baseline.viewport);assert.deepEqual(final.answers,baseline.answers);
 assert.equal(final.row.height,baseline.row.height,'STOP_AFTER_PUBLICATION_HEIGHT_CHANGED');assert.deepEqual(final,finalBefore,'final style restored without state drift');
 console.log('ACT_ROW_BASELINE_OVERRIDE_RESTORED '+JSON.stringify({out,before:baseline.row.height,after:final.row.height}));
 await writeFile(join(out,'already-published-after-minheight.png'),await page.screenshot());
}
