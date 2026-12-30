import {enCatalog} from './catalog-en.ts';
import {koCatalog} from './catalog-ko.ts';
import {t} from './i18n.ts';
import {createJobRigScreen, type JobRigScreenPrepared} from './job-rig-screen.ts';
import {startJobWindowEvents} from './job-session-events.ts';
import {createJobFormDrafts, createJobFormHelpers, type JobForm, type JobFormDependencies} from './job-session-forms.ts';
import {jobWindowRefusal} from './job-session-refusals.ts';
import {assertJobAskSource} from './job-session-source.ts';
import {createJobWindowTransport, jobPublicationRoutes, jobWindowAccess} from './job-session-transport.ts';
import {createJobWindow} from './job-session-window.ts';

/** Host supported publications through the existing transaction/stream modules before mounting any screen. */
export async function mountJobScreen(host:HTMLElement):Promise<()=>void> {
    let storage:Storage|null=null;try{storage=sessionStorage;}catch{/* Keep the capability in memory. */}
    const access=jobWindowAccess(location.href,storage,href=>history.replaceState(history.state,'',href)),pageId=crypto.randomUUID(),abort=new AbortController();
    const language=new URL(location.href).searchParams.get('lang');
    const i18n=await import('./i18n.ts');if(language==='en'||language==='ko')i18n.setLanguagePreference(language);
    const node=<Tag extends keyof HTMLElementTagNameMap>(tag:Tag,key?:string)=>{const value=document.createElement(tag);if(key){value.dataset.jobText=key;value.textContent=t(key);}return value;};
    const helpers=createJobFormHelpers(node,t),emptyForms=new Map<string,JobForm>();
    const modalState=()=>{const prepared=rigScreen.mounted();return prepared?.record??prepared?.modals;};
    const drafts=createJobFormDrafts({jobId:access.jobId,current:()=>modalState()?.inspection??null,forms:()=>modalState()?.forms??emptyForms,storage:()=>localStorage});
    const transport=createJobWindowTransport(access);
    let stopped=false;
    const dependencies:JobFormDependencies={node,translate:t,helpers:{...helpers,assertJobAskSource},draftStorage:()=>localStorage,...drafts,access,pageId,
        window:{state:()=>window.state(),submit:input=>window.submit(input)}};
    const rigScreen=createJobRigScreen({host,pageId,access,translate:(key,values)=>i18n.t(key,values,'en'),refusal:jobWindowRefusal,formDependencies:dependencies,
        window:{state:()=>window.state(),submit:input=>window.submit(input)},readPublication:(id,signal)=>transport.readPublication(id,signal),
        routes:display=>jobPublicationRoutes(display,location.origin),load:async()=>(await import('./main.ts')).mountRigScreen()});
    let bootstrapNotice:HTMLElement|null=null,bootstrapStream=false,bootstrapPrior:{text:string;title:string}|null=null;
    const report=(failure:unknown,fallback?:string)=>{
        const reason=failure instanceof Error?failure.message:failure;
        const error=!access.capability&&reason==='JOB_CAPABILITY_REQUIRED'?'JOB_CAPABILITY_LINK_LOST':failure;
        const stream=fallback==='JOB_STREAM_FAILED';if(rigScreen.mounted()){rigScreen.report(error,fallback);return;}if(!bootstrapNotice){bootstrapNotice=node('p');bootstrapNotice.setAttribute('role','status');bootstrapNotice.setAttribute('translate','no');host.prepend(bootstrapNotice);}const text=jobWindowRefusal(error,fallback),code=error instanceof Error?error.message:error,title=typeof code==='string'&&/^[A-Z][A-Z0-9_]*$/.test(code)&&Object.hasOwn(enCatalog,code)&&Object.hasOwn(koCatalog,code)?code:fallback??'JOB_WINDOW_FAILED';if(stream)bootstrapStream=true;else{bootstrapStream=false;bootstrapPrior={text,title};}bootstrapNotice.textContent=text;bootstrapNotice.title=title;};
    const clear=()=>{rigScreen.clearReport?.();if(!bootstrapStream)return;bootstrapStream=false;if(bootstrapPrior&&bootstrapNotice){bootstrapNotice.textContent=bootstrapPrior.text;bootstrapNotice.title=bootstrapPrior.title;return;}if(bootstrapNotice){bootstrapNotice.textContent='';bootstrapNotice.title='';bootstrapNotice.remove?.();bootstrapNotice=null;}};
    const window=createJobWindow<JobRigScreenPrepared|null>({jobId:access.jobId,pageId,transport,adapter:{
        async prepare(display,signal){return rigScreen.prepare(display,signal);},
        captureDraft(){drafts.saveDraft();const forms=modalState()?.forms;const dirty=forms?[...forms].filter(([,entry])=>entry.dirty):[];return dirty.length?dirty.map(([askId,entry])=>({askId,value:entry.read()})):null;},
        commit:prepared=>prepared?rigScreen.commit(prepared):{rollback(){},finalize(){}},
        async painted(prepared,signal){if(stopped||signal.aborted)return;if(prepared)await rigScreen.painted(prepared,signal);},
        discard:prepared=>{const modal=prepared?.record??prepared?.modals;for(const entry of modal?.forms.values()??[])entry.dispose?.();modal?.inspection.dispose();},
        changed(state){rigScreen.changed(state);if(!state.error&&rigScreen.mounted())bootstrapPrior=null;if(state.error&&(!rigScreen.mounted()||rigScreen.mounted()?.record))report(state.failure??state.error);},
    }});
    const localize=i18n.onLanguageChange(()=>{for(const element of host.querySelectorAll<HTMLElement>('[data-job-text]'))element.textContent=t(element.dataset.jobText!);});
    await rigScreen.waiting();
    startJobWindowEvents({access,signal:abort.signal,event:event=>window.event(event),progress:value=>rigScreen.progress(value),refused:error=>report(error,'JOB_STREAM_FAILED'),connected:clear});
    const stop=()=>{if(stopped)return;stopped=true;drafts.saveDraft();abort.abort();window.stop();const modal=modalState();for(const entry of modal?.forms.values()??[])entry.dispose?.();modal?.inspection.dispose();localize();globalThis.removeEventListener('pagehide',stop);};
    globalThis.addEventListener('pagehide',stop,{once:true});return stop;
}
