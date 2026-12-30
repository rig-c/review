/** Show the producer handoff and refresh the baseline, inspected check and requirements. */
import type {InspectedCheckView} from '../src/physics-tuning.ts';
import type {JobUiSink,ScopedJobUiSink} from './rebuild-client-job-ui.ts';
import {wait,type JobApi} from './rebuild-client-requests.ts';
import {NO_CONTOUR_CODE} from './rebuild-client-results.ts';
import type {RebuildStatusView} from './rebuild-client-types.ts';
import type {RequirementsCatalogView,RequirementsPanel} from './requirements-panel.ts';

/**
 * The editor bar's handoff line, shown before any Apply: how the config was found (declared, or discovered — and
 * outside the opened folder when it is the `../config.json` beside an opened out/), its path and hash, then the
 * baseline. Without a handoff it is the refusal naming where it was looked for and how to declare it.
 */
export function handoffText(status:Pick<RebuildStatusView,'handoff'|'draft'|'baseline'|'reason'|'viewOnly'>&Partial<Pick<RebuildStatusView,'producer'|'compiler'>>):{text:string;error:boolean} {
 const d=status.draft;
 if(d){
  const reason=status.reason&&status.reason!==NO_CONTOUR_CODE?status.reason:null;
  const installed=status.producer&&status.compiler?` · installed ${status.producer.package} ${status.producer.version} · ${status.compiler.package} ${status.compiler.version}`:'';
  const tail=reason?`${installed} · ${reason}`:installed;
  return {
   text:`Draft ${d.id} (${d.producer.name} ${d.producer.version}): ${d.config.path} sha256 ${d.config.sha256.slice(0,12)}… · parts ${d.parts.path}${tail}`,
   error:!d.editable||Boolean(reason),
  };
 }
 const h=status.handoff;
 if(!h)return status.viewOnly?{text:status.reason??'view only, no producer handoff',error:false}:{text:status.reason??'MODELING_HANDOFF_MISSING',error:true};
 const how=h.how==='declared'?`declared (${h.via})`:h.outside?'discovered outside the opened folder':'discovered';
 const parts=h.parts?` · parts ${h.parts==='.'?'(the opened folder)':h.parts}`:'';
 const base=status.baseline?` · ${status.baseline.wallMs!==null&&status.baseline.status!=='running'?`${status.baseline.line} (${(status.baseline.wallMs/1000).toFixed(1)} s)`:status.baseline.line}`:' · baseline: waits for the producer';
 return {text:`Handoff ${how}: ${h.config.path} sha256 ${h.config.sha256.slice(0,12)}…${parts}${base}`,error:!!status.baseline&&['not-reproduced','refused','failed'].includes(status.baseline.status)};
}

/** One display-owned baseline refresh timer per screen, shared by its bound status ports. */
export function createHandoffRefresh(line:()=>HTMLElement) {
 let timer:ReturnType<typeof setTimeout>|null=null;
 const cancel=()=>{if(timer)clearTimeout(timer);timer=null;};
 function bind({api,path,read,save,ui,sleep=wait}:JobApi&{
  read:()=>RebuildStatusView|null;save:(next:RebuildStatusView)=>void;ui:JobUiSink;
 }) {
  function renderHandoff(status:RebuildStatusView):void {
   ui.render(()=>{
    const node=line(),shown=handoffText(status);
    node.textContent=shown.text;node.title=shown.text;node.classList.toggle('error',shown.error);
   });
   ui.poll(()=>{
    cancel();
    if(status.baseline?.status!=='running')return;
    timer=setTimeout(()=>{
     void api<RebuildStatusView>(path).then(next=>{
      save(next);
      renderHandoff(next);
     }).catch(()=>{});
    },2000);
   });
  }

  async function followInspectedCheck(show:()=>void,display=ui):Promise<void> {
   // Required polling and cache writes stay with the origin when the screen switches.
   const pending=(status:RebuildStatusView|null)=>!status?.inspectedCheck||status.inspectedCheck.status==='running';
   for(let i=0;i<120&&pending(read());i++){
    try{save(await api<RebuildStatusView>(path));}catch{return;}
    display.render(show);
    const status=read();
    if(!pending(status)||(!status?.inspectedCheck&&status?.baseline?.status!=='running'))return;
    await sleep(3000);
   }
  }
  return {renderHandoff,followInspectedCheck};
 }
 return {bind,cancel};
}

/** Requirements (#113): the producer's spec, or the refusal in the same catalog slot. */
export function bindRequirementsCatalog({api,path,save,panel,ui,root=document}:JobApi&{
 root?:Pick<Document,'getElementById'>;
 save?:(catalog:RequirementsCatalogView)=>void;panel:()=>RequirementsPanel|null;ui:ScopedJobUiSink;
}):()=>Promise<void> {
 const clear=()=>{
  const line=root.getElementById('requirements-state');
  if(!line)return;
  line.textContent='Reading the producer handoff…';
  line.classList.remove('error');
 };
 return async()=>{
  ui.clearOutcome('requirements');
  try{
   const catalog=await api<RequirementsCatalogView>(path);
   save?.(catalog);
   ui.render(()=>panel()?.load(catalog,catalog.reason));
  }catch(error){
   const reason=`REQUIREMENTS_UNAVAILABLE: ${error instanceof Error?error.message:String(error)}`;
   ui.outcome('requirements',()=>panel()?.load(null,reason),clear);
  }
 };
}

/** The inspected build's check as the last `GET /api/rebuild` returned it. */
export function inspectedCheckView(status:Pick<RebuildStatusView,'inspectedCheck'>|null|undefined):InspectedCheckView|null {
 return status?.inspectedCheck??null;
}
