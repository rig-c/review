import {expect,test} from 'bun:test';
import {applyDomI18n,getLanguage,getLanguagePreference,getLinkLanguage,setLanguagePreference,setLinkLanguage,unbindDomI18n} from '../web/i18n.ts';
import {makeTestDoc} from './helpers/i18n-dom.ts';
import {bindHeaderModeAvailability} from '../web/workspace-ui.ts';
import {openHost} from './workspace-ui-host.ts';

test('#1487 reapplying a locale only writes a changed document language',()=>{
 const {doc,root}=makeTestDoc();
 let language='',writes=0;
 Object.defineProperty(root,'lang',{get:()=>language,set:(value:string)=>{language=value;writes++;}});
 const apply=()=>applyDomI18n(doc as unknown as Document);
 apply();apply();
 expect([language,writes]).toEqual([getLanguage(),1]);
 language='';
 apply();
 expect([language,writes]).toEqual([getLanguage(),2]);
});

function workspace(){
 const preference=getLanguagePreference(),link=getLinkLanguage(),language=getLanguage();
 const app=openHost({bottomPanel:true});
 return {...app,[Symbol.dispose](){
  app.close();
  unbindDomI18n();
  setLinkLanguage(link);
  setLanguagePreference(preference,{language});
 }};
}

for(const replaced of [false,true])test(`#1487 disposal ${replaced?'preserves replacement':'releases owned'} settings and collapse handlers`,()=>{
 using app=workspace();
 const controls=[
  ...['theme','sync','idle','language'].map(id=>[app.get('settings-'+id),'onchange'] as const),
  ...[app.get('settings-reset'),app.get('settings-toggle'),app.bottomPanel!.collapse].map(node=>[node,'onclick'] as const),
 ];
 const replacement=()=>{};
 for(const [node,key] of controls){
  expect(typeof Reflect.get(node,key)).toBe('function');
  if(replaced)Reflect.set(node,key,replacement);
 }
 app.ui.dispose();
 for(const [node,key] of controls)expect(Reflect.get(node,key)).toBe(replaced?replacement:null);
});

test('#1487 unchanged layouts retain the collapse control text and attributes',()=>{
 using app=workspace();
 const button=app.bottomPanel!.collapse;
 let text=button.textContent,writes=0;
 const set=button.setAttribute.bind(button);
 Object.defineProperty(button,'textContent',{get:()=>text,set:(next:string)=>{text=next;writes++;}});
 button.setAttribute=(key,value)=>{writes++;set(key,value);};
 app.ui.layoutNow();
 expect(writes).toBe(0);
 button.click();
 expect(writes).toBeGreaterThan(0);
 expect(text).toBe('⌃');
});

test('#1487 header refusal reasserts a changed state without rewriting stable reasons',()=>{
 using app=workspace();
 const button=app.get('settings-reset');
 const root={querySelectorAll:()=>[button]} as unknown as Pick<Document,'querySelectorAll'>;
 const writes:string[]=[];
 const set=button.setAttribute.bind(button);
 button.setAttribute=(name,value)=>{writes.push(name);set(name,value);};
 const dispose=bindHeaderModeAvailability({model:false,root});
 try{
  expect(writes).toEqual(['title','aria-description','aria-pressed']);
  writes.length=0;
  button.click();
  expect(writes).toEqual([]);
  button.attrs.set('aria-pressed','true');
  button.click();
  expect(writes).toEqual(['aria-pressed']);
 }finally{dispose();}
 expect(button.getAttribute('title')).toBeNull();
 button.attrs.set('aria-pressed','true');
 button.click();
 expect(button.getAttribute('aria-pressed')).toBe('true');
});
