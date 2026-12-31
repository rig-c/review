import type {CdpPageEvent} from './parts-explorer-cdp.ts';
import type {JobDisplayAcknowledgment,JobDisplayReceipt,JobResult} from '../../src/job-contract.ts';

export type ObservedPost={id:string;postData?:string;networkId?:string};
export function observeMixedDisplay(owner:URL){
 const url=new URL('ui/displayed',owner).href,actUrl=new URL('ui/acts',owner).href;
 let onHeld!:(post:ObservedPost)=>void,onFinished!:(failure?:string)=>void;
 const held=new Promise<ObservedPost>(resolve=>{onHeld=resolve;});
 const finished=new Promise<string|undefined>(resolve=>{onFinished=resolve;});
 const requests:ObservedPost[]=[],acts:ObservedPost[]=[];
 let status:number|undefined;
 return {url,held,finished,requests,acts,get status(){return status;},observe({method,params}:CdpPageEvent){
  if(!params)return;
  const id=String(params.requestId),request=params.request as {method:string;url:string;postData?:string}|undefined;
  if(request?.method==='POST'){
   const post={id,postData:request.postData};
   if(method==='Fetch.requestPaused'&&request.url===url)onHeld({...post,networkId:params.networkId as string|undefined});
   if(method==='Network.requestWillBeSent'){
    if(request.url===url)requests.push(post);
    if(request.url===actUrl)acts.push(post);
   }
  }
  if(id!==requests[0]?.id)return;
  if(method==='Network.responseReceived')status=(params.response as {status:number}).status;
  if(method==='Network.loadingFinished')onFinished();
  if(method==='Network.loadingFailed')onFinished(String(params.errorText));
 }};
}
export function observeRecordDisplay(url:string,publicationId:string,sourceHash:string,selector:string){
 const fetcher=window.fetch.bind(window);
 let settle!:(failure:string|null)=>void;
 const ready=new Promise<string|null>(resolve=>{settle=resolve;});
 Object.assign(window,{__recordCommentsReady715:ready,fetch(input:RequestInfo|URL,init?:RequestInit){
  const pending=fetcher(input,init);
  if(typeof input!=='string'||init?.method!=='POST'||typeof init.body!=='string'||new URL(input,location.href).href!==url)return pending;
  const request=JSON.parse(init.body) as JobDisplayAcknowledgment;
  if(request.publicationId!==publicationId||request.sourceHash!==sourceHash||!request.pageId)return pending;
  return pending.then(response=>{
   if(response.status!==200||response.url!==url)return response;
   const json=response.json.bind(response);
   response.json=async()=>{
    const result=await json() as JobResult<JobDisplayReceipt>;
    if(result.ok&&result.value.publicationId===publicationId&&result.value.pageId===request.pageId&&result.value.displayedNonce){
     const original=document.querySelector<HTMLButtonElement>(selector),list=original?.parentElement;
     if(!original||!list)settle('Add general missing before display receipt');
     else{
      let removed=false;
      const observer=new MutationObserver(records=>{
       removed ||= records.some(record=>Array.from(record.removedNodes).includes(original));
      });
      observer.observe(list,{childList:true});
      // Yield the real receipt to the app. Its acknowledgment continuations run before the next task.
      const {port1,port2}=new MessageChannel();
      port1.onmessage=()=>{
       observer.disconnect();port1.close();port2.close();
       const current=document.querySelector<HTMLButtonElement>(selector);
       settle(!init.signal?.aborted&&removed&&!original.isConnected&&current?.parentElement===list&&!current.disabled
        ?null:'Add general was not replaced with an enabled button after display receipt');
      };
      port2.postMessage(null);
     }
    }
    return result;
   };
   return response;
  });
 }});
}
export function watchOpenComposer(selector:string,generalButton:string){
 const form=document.querySelector<HTMLFormElement>(selector)!;
 const field=form.querySelector<HTMLInputElement>('input')!;
 const list=document.getElementById('stage-comment-list')!;
 const pane=form.parentElement;
 const rowSelector=':scope > :is([data-comment-id], p)';
 const add=document.querySelector(generalButton);
 const row=list.querySelector(rowSelector);
 const tracked=new Set<Node>([field,form]);
 for(let ancestor=pane;ancestor;ancestor=ancestor.parentElement)tracked.add(ancestor);
 let removals=0,focusLosses=0,trustedInputs=0;
 const observe=(records:MutationRecord[])=>{
  for(const {removedNodes} of records)for(const node of Array.from(removedNodes))if(tracked.has(node))removals++;
 };
 // Observe ancestors too. Comparing connected nodes only before and after would miss a remove/reinsert.
 const observer=new MutationObserver(observe);
 observer.observe(document,{childList:true,subtree:true});
 field.addEventListener('blur',()=>focusLosses++);
 field.addEventListener('input',event=>{if(event.isTrusted)trustedInputs++;});
 return ()=>{
  observe(observer.takeRecords());
  return {sameForm:document.querySelector(selector)===form,sameField:form.querySelector('input')===field,
   connected:form.isConnected&&field.isConnected,location:form.parentElement?.id,focused:document.activeElement===field,
   editable:!field.readOnly&&!field.disabled,text:field.value,selection:[field.selectionStart,field.selectionEnd],
   removals,focusLosses,trustedInputs,listRefreshed:!!add&&!add.isConnected&&!!row&&!row.isConnected&&
    !!document.querySelector(generalButton)&&!!list.querySelector(rowSelector)};
 };
}
