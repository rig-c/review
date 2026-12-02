import type {CompareResponse} from '../src/compare.ts';
import type {CompareFeedback,CompareSession} from '../src/compare-session.ts';
import {appliedCheckRefusal} from '../src/applied-context.ts';
import {panelMake,actionButton} from './view-controls.ts';
import {tr} from './i18n.ts';

type PairReviewHost={
 data:CompareResponse;initial:CompareSession;
 el:<T extends HTMLElement=HTMLElement>(id:string)=>T;
 api:<T>(path:string,init?:RequestInit)=>Promise<T>;
 text:(id:string,value:string)=>void;message:(value:string,error?:boolean)=>void;
 download:(name:string,content:string,mime:string)=>void;
 readOnly:()=>string|null;conflicting:()=>boolean;
 refreshComments:()=>void;saveDraft:()=>void;submitted:(session:CompareSession)=>Promise<unknown>|undefined;
};

/** Compare's ordered feedback and exports use the existing session and act row. */
export function bindPairReview(host:PairReviewHost) {
 const {data,el,api,text,message,download}=host;
 const button=(id:string)=>el<HTMLButtonElement>(id);
 const describe=(value:unknown)=>value instanceof Error?value.message:String(value);
 let session=host.initial,submittedBaseline=structuredClone(session),saving=false,dirty=false;
 function savedState():void {
  text('save-state',dirty?'Unsubmitted changes':session.updatedAt?'Submitted':'Not submitted');
  el('save-state').classList.toggle('dirty',dirty);
  button('submit').disabled=saving||host.conflicting()||!!host.readOnly()||session.feedbackWarnings.length>0;
  button('submit').title=tr(host.readOnly()??(session.feedbackWarnings.length?'Delete feedback with validation warnings, then add it again with a valid target.':''));
 }
function provenance(): void {
  const brief = el('provenance-brief'); brief.replaceChildren();
  for (const side of ['a', 'b'] as const) { const value = data[side].reviewedSource; const p = document.createElement('p'); p.textContent = `${side.toUpperCase()} · ${value.packageRevision} / rig ${value.rig?.sha256.slice(0, 12) ?? 'Not supplied'} / motion ${value.motion?.sha256.slice(0, 12) ?? 'Not supplied'}`; brief.append(p); }
  const p = document.createElement('p'); p.textContent = `REF · ${data.reference.sha256.slice(0, 12)}`; brief.append(p); text('provenance-full', JSON.stringify(session.binding, null, 2));
}

function renderFeedback(): void {
  host.refreshComments();
  const list = el('feedback-list'); list.replaceChildren();
  const warnings = el('feedback-warnings'); warnings.hidden = session.feedbackWarnings.length === 0;
  const unchecked = session.feedback.map(f => appliedCheckRefusal((f.context as Record<string, unknown> | undefined)?.applied)).find(Boolean) ?? null;
  const appliedCheck = document.getElementById('feedback-applied-check');
  if (appliedCheck) { appliedCheck.hidden = !unchecked; appliedCheck.textContent = unchecked ? `${unchecked} · Submit refuses this review; delete the entry written on that build or Apply a build that passes check.` : ''; }
  warnings.textContent = session.feedbackWarnings.length ? `${session.feedbackWarnings.length} validation warnings in existing feedback · original records are preserved. Review the marked entries, delete them and add valid replacements before submitting. JSON and Markdown exports preserve both the original records and warnings.` : '';
  for (const feedback of session.feedback) {
    const row = document.createElement('div'); row.className = 'feedback-item'; const title = document.createElement('strong'); title.className = 'feedback-heading'; title.textContent = `${feedback.side.toUpperCase()} · ${feedback.category} · ${feedback.target.kind}:${feedback.target.name} · F${feedback.frameStart}–${feedback.frameEnd}`; const summary = document.createElement('span'); summary.className = 'feedback-summary'; summary.textContent = feedback.summary;
    row.append(title, summary);
    for (const warning of session.feedbackWarnings.filter(value => value.id === feedback.id)) { const note = document.createElement('p'); note.className = 'hint'; note.textContent = `Validation warning · ${warning.error}`; row.append(note); }
    const details = document.createElement('details'), heading = document.createElement('summary'), source = document.createElement('pre'); heading.textContent = 'Saved feedback and inspection context'; source.className = 'feedback-json'; source.textContent = JSON.stringify(feedback, null, 2); details.append(heading, source);
    const remove = actionButton('Delete', () => { session.feedback = session.feedback.filter(value => value.id !== feedback.id); session.feedbackWarnings = session.feedbackWarnings.filter(warning => warning.id !== feedback.id); changed(); });
    row.append(details);if((feedback.context as any)?.comment?.schema!=='rig-review-comment/1'||!submittedBaseline?.feedback.some(f=>f.id===feedback.id))row.append(remove); list.append(row);
  }
  savedState();
}

const md = (value: string) => value.replace(/[\\`*_{}\[\]<>]/g, '\\$&');
function issue(feedback: CompareFeedback) {
  const title = `[${feedback.category}][${feedback.side.toUpperCase()}] ${feedback.target.kind}:${feedback.target.name} F${feedback.frameStart}–${feedback.frameEnd} · ${feedback.summary}`;
  const body = [`Side: ${feedback.side.toUpperCase()}`, `Frames: ${feedback.frameStart}–${feedback.frameEnd} (inclusive; explicit producer frame numbers)`, `Target: ${feedback.target.kind} / ${md(feedback.target.name)}`, '', md(feedback.summary), '', 'Ordered compare provenance:', ...JSON.stringify(session.binding, null, 2).split('\n').map(line => '    ' + line), '', 'Inspection context:', ...JSON.stringify(feedback.context ?? null, null, 2).split('\n').map(line => '    ' + line), '', 'Validation warnings (must be corrected before submission):', ...JSON.stringify(session.feedbackWarnings.filter(warning => warning.id === feedback.id), null, 2).split('\n').map(line => '    ' + line)].join('\n');
  return { title, body, labels: [feedback.category] };
}

 function submission(value:CompareSession):string {
  const {schema,id,revision,sourceHash,binding,feedback}=value;
  return JSON.stringify({schema,id,revision,sourceHash,binding,feedback});
 }
 button('submit').onclick=async()=>{
  const readOnly=host.readOnly();
  if(readOnly){message(readOnly,true);return;}
  if(host.conflicting()){message('Resolve the saved local draft conflict before submitting.',true);return;}
  if(session.feedbackWarnings.length){
   message('Resolve validation warnings in existing feedback before submitting. Delete the marked entries and add valid replacements.',true);
   return;
  }
  const unchecked=session.feedback.map(f=>appliedCheckRefusal((f.context as Record<string,unknown>|undefined)?.applied)).find(Boolean);
  if(unchecked){message(unchecked,true);return;}
  if(saving)return;
  saving=true;savedState();
  const payload=submission(session),feedback=session.feedback;
  try{
   const saved=await api<CompareSession>('/api/compare/session',{
    method:'PUT',headers:{'Content-Type':'application/json'},body:payload,
   });
   if(session.feedback===feedback&&submission(session)===payload){session=saved;dirty=false;}
   else session.updatedAt=saved.updatedAt;
   submittedBaseline=structuredClone(saved);host.refreshComments();
   await host.submitted(saved);
   renderFeedback();
   message(dirty?'Changes were made during submission. Submit again.':'Submitted');
  }catch(error){message(`Submission failed: ${describe(error)}`,true);}
  finally{saving=false;savedState();}
 };
  button('export-json').onclick = () => { download(`${session.id}-feedback.json`, JSON.stringify({ ...session, schema: 'rig-review-compare-feedback/1', issues: session.feedback.map(issue) }, null, 2) + '\n', 'application/json'); };
  button('export-markdown').onclick = () => { download(`${session.id}-issues.md`, [`# ${md(data.title)}`, '', 'Ordered A/B and reference provenance:', ...JSON.stringify(session.binding, null, 2).split('\n').map(line => '    ' + line), '', 'Validation warnings:', ...JSON.stringify(session.feedbackWarnings, null, 2).split('\n').map(line => '    ' + line), '', ...session.feedback.flatMap(feedback => { const entry = issue(feedback); return [`## ${md(entry.title)}`, '', entry.body, '', '---', '']; })].join('\n'), 'text/markdown'); };

 function changed():void {dirty=true;renderFeedback();host.saveDraft();}
 provenance();renderFeedback();
 return {get session(){return session;},get baseline(){return submittedBaseline;},get dirty(){return dirty;},
  get saving(){return saving;},
  restore:(value:CompareSession,isDirty:boolean)=>{session=value;dirty=isDirty;provenance();renderFeedback();},
  changed,savedState};
}

export function mountPairReview(panel:HTMLElement,act:HTMLElement,view:HTMLElement,transport:HTMLElement,readouts:HTMLElement):void {
 const provenance=panelMake('section',{className:'provenance'},panelMake('h2',{},'Source provenance'),
  panelMake('div',{id:'provenance-brief'}),panelMake('details',{},
   panelMake('summary',{},'Both builds, versions and reference video hash'),panelMake('pre',{id:'provenance-full'})));
 const status=panelMake('section',{},panelMake('output',{id:'sync-status'},'Presentation pending'),
  panelMake('p',{id:'sync-warning',className:'hint'}),panelMake('p',{id:'domain',className:'hint'}),
  panelMake('p',{id:'clock-source',className:'hint'}),panelMake('details',{className:'trace'},
   panelMake('summary',{},'Synchronization trace'),panelMake('pre',{id:'trace'},'No frame presented yet.')));
 const strip=panelMake('details',{id:'strip-panel',className:'trace'},panelMake('summary',{},'Export frame strip'),
  panelMake('label',{},'Export range',' ',panelMake('select',{id:'strip-scope'},panelMake('option',{value:'feedback'},'All feedback ranges'))),
  panelMake('label',{},'Format',' ',panelMake('select',{id:'strip-format'},
   panelMake('option',{value:'png'},'PNG strip'),panelMake('option',{value:'json'},'JSON frames and provenance'))),
  panelMake('p',{className:'hint'},'The same frame number in A and B is not assumed to mean the same time. Batch export uses each feedback side as its frame basis. Without frameTimes, PNG is refused and JSON preserves time: null.'),
  panelMake('button',{id:'strip-export',type:'button',disabled:true},'Download strip'),
  panelMake('p',{id:'strip-status',className:'hint'}));
 panel.append(provenance,status,strip,panelMake('p',{id:'feedback-warnings',className:'hint',hidden:true}),
  panelMake('p',{id:'feedback-applied-check',className:'hint',hidden:true}),panelMake('div',{id:'feedback-list'}));
 const copy=actionButton('Copy view link',null);copy.id='copy-view';view.prepend(copy);
 for(const [id,label] of [['export-json','Feedback JSON'],['export-markdown','Issue Markdown'],['submit','Send comments']] as const){
  const action=actionButton(label,null);action.id=id;if(id==='submit')action.classList.add('primary');act.append(action);
 }
 act.prepend(panelMake('span',{id:'save-state',className:'hint'},'Loading…'));
 const frame=panelMake('div',{className:'transport'});
 const basis=panelMake('select',{id:'frame-basis'},panelMake('option',{value:'a'},'A explicit samples'),panelMake('option',{value:'b'},'B explicit samples'));
 const frameInput=panelMake('input',{id:'frame-input',type:'number',min:'0',step:'1',disabled:true});
 frameInput.setAttribute('aria-label','Explicit producer frame');
 frame.append(panelMake('label',{},'Review frame',' ',basis),frameInput,panelMake('button',{id:'frame-seek',type:'button',disabled:true},'Inspect frame'),
  panelMake('label',{},panelMake('input',{id:'reference-audio',type:'checkbox'}),'Video audio'),
  panelMake('span',{id:'frame-index-status',className:'hint'}));
 const seconds=panelMake('input',{id:'time-input',type:'number',min:'0',step:'0.0001',placeholder:'Seconds',disabled:true});
 seconds.setAttribute('aria-label','Reference video time to inspect');
 transport.insertBefore(seconds,transport.firstChild);
 seconds.after(panelMake('button',{id:'seek',type:'button',disabled:true},'Go to time'));
 transport.after(frame);
 for(const side of ['a','b'] as const){
  const backend=panelMake('span',{id:side+'-renderer',className:'hint'},'Not rendered');
  backend.setAttribute('aria-label',side==='a'?'A last draw backend':'B last draw backend');
  readouts.append(panelMake('span',{},panelMake('strong',{},side==='a'?'Build A':'Build B'),' · ',backend));
 }
}
