import {expect,test} from 'bun:test';
import {getLanguage,getLanguagePreference,getLinkLanguage,setLanguagePreference,setLinkLanguage,t} from '../web/i18n.ts';
import {reconcilePanelStatuses} from '../src/applied-blocks.ts';
import {sampleRecords} from './helpers/cross-panel-records.ts';
import {createJobUiState} from '../web/rebuild-client.ts';

test('#1446 missing keys stay literal across language switches, including inherited names',()=>{
 const preference=getLanguagePreference(),link=getLinkLanguage(),language=getLanguage();
 try {
  setLinkLanguage(null);
  for(const lang of ['ko','en','ko'] as const){
   setLanguagePreference(lang);
   expect(getLanguage()).toBe(lang);
   expect(t('Reset')).toBe(lang==='en'?'Reset':'초기화');
   expect(t('probe {left} {right}',{left:0})).toBe('probe 0 {right}');
   for(const key of ['unknown-key-1446','constructor','toString','__proto__']){
    expect(t(key)).toBe(key);
    expect(t(key,{})).toBe(key);
   }
  }
 } finally {
  setLinkLanguage(link);
  setLanguagePreference(preference,{language});
 }
});

test('#1446 rapid A/B switches replay only the latest outcome of the selected side',()=>{
 let side:'a'|'b'='a';
 const ui=createJobUiState<'a'|'b'>(()=>side);
 let visible='';
 const report=(origin:'a'|'b',value:string)=>ui.outcome(origin,'mesh',()=>{visible=value;},()=>{visible='';});
 report('a','old');
 ui.leave(side);side='b';ui.enter(side);
 report('b','B');
 report('a','late');
 report('a','latest');
 expect(visible).toBe('B');
 ui.leave(side);side='a';ui.enter(side);
 expect(visible).toBe('latest');
 ui.leave(side);side='b';ui.enter(side);
 expect(visible).toBe('B');
});

test('#1446 partial panel status drops stale success and keeps an unrelated refusal',()=>{
 const input={mesh:'CONFIG_MESH_SPACING: refused',physics:'Applied patch physics'};
 const next=reconcilePanelStatuses(input,sampleRecords.bones.record);
 expect(next.mesh).toBe(input.mesh);
 expect(next.physics).toBe('');
 expect(input.physics).toBe('Applied patch physics');
});
