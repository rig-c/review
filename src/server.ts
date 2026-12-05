import { interviewRequest, interviewRoutes } from './interview-routes.ts';
import { directionStale, interviewUnavailable, interviewStale, type JoinedProject } from './joined-project.ts';
import {appliedValue} from './correction-handoff.ts';
import {stagePartsRoutes} from './stage-parts.ts';
import {createControlServer,type ControlIdentity} from './control-server.ts';
import { readFile } from 'node:fs/promises';
import { JobError } from './job-validation.ts';
import { appRoot, buildWeb, entryHtml } from './build.ts';
import { packagePath, previousBuildFiles, reviewProducerStarts, safeFile, type ReviewPackage } from './manifest.ts';
import { exportReviewStrip, stripJson } from './strip-export.ts';
import {assertReviewUnchanged,referenceBinding,safeSelectedReference,servePreviousBuildAsset,serveReference} from './reference.ts';
import {openGate,staleOpenStatus,accessGate,openNonceGate,openNonceHeader,sameSecret,stampOpen,type OpenIdentity} from './open-protocol.ts';
import { readSession } from './session.ts';
import { createRebuilds, draftRebuildOption, RebuildError } from './rebuild.ts';
import { DENSITY_STRIP_LIMIT } from './density-strip.ts';
import { createReadings } from './readings-run.ts';
import { ReadingsError } from './readings.ts';
import { BONES_CHECK_LIMIT, createBonesCheck } from './bones-check.ts';
import { createRequirementsCheck } from './requirements-run.ts';
import { REQUIREMENTS_LIMIT, RequirementsError } from './requirements.ts';
import { createEnvironmentCheck, ENVIRONMENT_CHECK_LIMIT, EnvironmentCheckError } from './environment-check.ts';
import { createLiveLifecycle, LIVE_PATH, type LiveExitInfo, type LiveLifecycle, type UpgradableServer } from './live-lifecycle.ts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PACKAGE_COMMENTS_BODY_LIMIT, savePackageComments } from './local-comments.ts';
import { bodyJson, headers, json, MALFORMED, matchReviewWrite } from './review-route-response.ts';

/** `capability` (open workers and foreground CLI serving) gates every non-GET request; tests may omit it.
 * `cwd` is where the producer is looked for after the package's own directories (review's working directory by default). */
export interface ReviewServerOptions {
  port?: number;
  stateDir?: string;
  joined?: JoinedProject;
  open?: OpenIdentity;
  initialAnimation?: string;
  activity?: () => void;
  control?: ControlIdentity;
  capability?: string;
  cwd?: string;
  stripConcurrency?: number;
  graceMs?: number;
  unopenedTimeoutMs?: number;
  exitOnClose?: boolean;
  onClose?: (info: LiveExitInfo) => void | Promise<void>;
  log?: (line: string) => void;
  viewOnly?: boolean;
}

export interface ReviewRequestContextOptions extends ReviewServerOptions {
  lifecycle?: LiveLifecycle;
  bundle?: Blob;
  stopServer?: () => void | Promise<void>;
}

export function upgradeReviewLive(req: Request, srv: UpgradableServer, live: LiveLifecycle, origin: string,
  {open, activity}: Pick<ReviewServerOptions, 'open' | 'activity'>, allowAnyLiveOrigin: boolean) {
  if(!allowAnyLiveOrigin){
    const sentOrigin=req.headers.get('origin');
    const fromFront=sentOrigin===null&&open&&sameSecret(req.headers.get(openNonceHeader),open.nonce);
    if(!fromFront&&sentOrigin!==origin)return json({error:'Same-origin Origin required'},403);
  }
  activity?.();
  return live.upgrade(req,srv,headers,open?.key);
}

type ProducerTools = {
  rebuilds: ReturnType<typeof createRebuilds>;
  readings: ReturnType<typeof createReadings>;
  bonesCheck: ReturnType<typeof createBonesCheck>;
  requirements: ReturnType<typeof createRequirementsCheck>;
  environmentCheck: ReturnType<typeof createEnvironmentCheck>;
};

type ProducerPost = (req: Request, tools: ProducerTools) => Promise<Response>;
const producerPosts: Partial<Record<string, ProducerPost>> = {
  // Apply · Rebuild (#99 regions, #102 {patch}): typed data, never a path; the server runs the installed producer into scratch.
  async '/api/rebuild'(req, {rebuilds}) {
    try{const result=await rebuilds.start(await bodyJson(req,64*1024,'REBUILD_BODY_LIMIT: maximum 64 KiB'));return json(result.body,result.status);}
    // A refusal is an outcome the page shows verbatim (200), so the managed front passes its text through; only a malformed request is a 400.
    catch(e){if(e instanceof RebuildError)return json({status:'refused',error:e.message,producerLine:null},MALFORMED.has(e.code)?400:200);throw e;}
  },
  // #166: undo the last Apply — {from: <the build id on the stage>}; nothing is read from the client but that id.
  async '/api/rebuild/undo'(req, {rebuilds}) {
    try{const result=await rebuilds.undo(await bodyJson(req,1024,'REBUILD_BODY_LIMIT: maximum 1 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof RebuildError)return json({status:'refused',error:e.message,producerLine:null},MALFORMED.has(e.code)?400:200);throw e;}
  },
  // #173: a density strip — 2–5 Mesh-panel patches built side by side, none applied; and closing it (its scratch removed).
  async '/api/density-strip'(req, {rebuilds}) {
    try{const result=await rebuilds.startStrip(await bodyJson(req,DENSITY_STRIP_LIMIT,'DENSITY_STRIP_BODY_LIMIT: maximum 320 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof RebuildError)return json({status:'refused',error:e.message,producerLine:null},MALFORMED.has(e.code)?400:200);throw e;}
  },
  async '/api/density-strip/close'(req, {rebuilds}) {
    try{const result=await rebuilds.closeStrip(await bodyJson(req,1024,'DENSITY_STRIP_BODY_LIMIT: maximum 1 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof RebuildError)return json({status:'refused',error:e.message,producerLine:null},MALFORMED.has(e.code)?400:200);throw e;}
  },
  async '/api/bones-check'(req, {bonesCheck}) {
    try{return json(await bonesCheck.run(await bodyJson(req,BONES_CHECK_LIMIT,'BONES_CHECK_BODY_LIMIT: maximum 64 KiB')));}
    catch(e){if(e instanceof RebuildError)return json({status:'refused',error:e.message},MALFORMED.has(e.code)?400:200);throw e;}
  },
  async '/api/requirements'(req, {requirements}) {
    try{const result=await requirements.start(await bodyJson(req,REQUIREMENTS_LIMIT,'REQUIREMENTS_BODY_LIMIT: maximum 64 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof RequirementsError)return json({status:'refused',error:e.message},e.code==='REQUIREMENTS_REQUEST_INVALID'?400:200);throw e;}
  },
  async '/api/environment-check'(req, {environmentCheck}) {
    try{const result=await environmentCheck.start(await bodyJson(req,ENVIRONMENT_CHECK_LIMIT,'ENVIRONMENT_CHECK_BODY_LIMIT: maximum 64 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof EnvironmentCheckError)return json({status:'refused',error:e.message},e.code==='ENVIRONMENT_CHECK_REQUEST_INVALID'?400:200);throw e;}
  },
  async '/api/readings'(req, {readings}) {
    try{const result=await readings.start(await bodyJson(req,64*1024,'READINGS_BODY_LIMIT: maximum 64 KiB'));return json(result.body,result.status);}
    catch(e){if(e instanceof ReadingsError)return json({status:'refused',error:e.message},e.code==='READINGS_REQUEST_INVALID'?400:200);throw e;}
  },
};

async function serveProducerScratch(req: Request, lookup: () => Promise<string>) {
  let full:string;
  try{full=await lookup();}catch(e){return json({error:e instanceof Error?e.message:'Not found'},404);}
  const file=Bun.file(full);return new Response(req.method==='HEAD'?null:file,{headers:{...headers,'Content-Security-Policy':"default-src 'none'; script-src 'none'; sandbox",'Content-Type':file.type||'application/octet-stream','Content-Length':String(file.size)}});
}

/** Dispatch a canonical producer path with the original request and the caller's selected tools.
 * If supplied, refusePost runs only for a matched mutation. */
export function dispatchProducer(
  req: Request, path: string, tools: ProducerTools, refusePost?: () => Response | undefined,
): Response | Promise<Response> | undefined {
  if(req.method==='POST'){
    const post=producerPosts[path];
    if(post)return refusePost?.()??post(req,tools);
    return;
  }
  if(req.method!=='GET'&&req.method!=='HEAD')return;
  const {rebuilds,requirements,environmentCheck,readings}=tools;
  if(path==='/api/rebuild')return rebuilds.describe().then(data=>json(data));
  if(path==='/api/rebuild/history')return rebuilds.history().then(data=>json(data));
  if(path==='/api/density-strip')return json({strip:rebuilds.readStrip()});
  const stripStatus=/^\/api\/density-strip\/([a-f0-9]{64})(?:\/([a-f0-9]{64}))?$/.exec(path);
  if(stripStatus){try{return json(stripStatus[2]?rebuilds.stripJob(stripStatus[1]!,stripStatus[2]):rebuilds.readStrip(stripStatus[1]!));}catch(e){if(e instanceof RebuildError)return json({error:e.message},404);throw e;}}
  const stripFile=/^\/density-strip\/([a-f0-9]{64})\/([a-f0-9]{64})\/(.+)$/.exec(path);
  if(stripFile)return serveProducerScratch(req,()=>rebuilds.stripFile(stripFile[1]!,stripFile[2]!,decodeURIComponent(stripFile[3]!)));
  const rebuildStatus=/^\/api\/rebuild\/([a-f0-9]{64})$/.exec(path);
  if(rebuildStatus){try{return json(rebuilds.read(rebuildStatus[1]!));}catch(e){if(e instanceof RebuildError)return json({error:e.message},404);throw e;}}
  if(path==='/api/requirements')return requirements.describe().then(data=>json(data));
  const requirementsStatus=/^\/api\/requirements\/([a-f0-9]{64})$/.exec(path);
  if(requirementsStatus){try{return json(requirements.read(requirementsStatus[1]!));}catch(e){if(e instanceof RequirementsError)return json({error:e.message},404);throw e;}}
  const environmentCheckStatus=/^\/api\/environment-check\/([a-f0-9]{64})$/.exec(path);
  if(environmentCheckStatus){try{return json(environmentCheck.read(environmentCheckStatus[1]!));}catch(e){if(e instanceof EnvironmentCheckError)return json({error:e.message},404);throw e;}}
  const readingsStatus=/^\/api\/readings\/([a-f0-9]{64})$/.exec(path);
  if(readingsStatus){try{return json(readings.read(readingsStatus[1]!));}catch(e){if(e instanceof ReadingsError)return json({error:e.message},404);throw e;}}
  const rebuildFile=/^\/rebuild\/([a-f0-9]{64})\/(.+)$/.exec(path);
  if(rebuildFile)return serveProducerScratch(req,()=>rebuilds.file(rebuildFile[1]!,decodeURIComponent(rebuildFile[2]!)));
}

/** Package-scoped routes without a listener. An injected lifecycle belongs to its caller. */
export async function createReviewRequestContext(p: ReviewPackage | null, options: ReviewRequestContextOptions = {}, allowAnyLiveOrigin = false) {
  const joined = options.joined;
  if(!p&&(!joined||!('interviewOnly' in joined)))throw new Error(interviewUnavailable);
  if (joined && !options.capability) throw new Error('Joined interview requires an instance capability');
  const interview = joined && interviewRoutes(joined.opened.root, options.capability!,
    {...joined, sourceHash:p?.sourceHash??(joined as import('./joined-project.ts').JoinedInterview).sourceHash, version:joined.designation.version,draftId:joined.designation.draftId});
  const bundle=options.bundle??await buildWeb();
  const unchanged=()=>p?assertReviewUnchanged(p):joined!.assertCurrent();
  const services=p?(()=>{
  const stateDir=options.stateDir??process.env.RIG_REVIEW_STATE_DIR??join(homedir(),'.local','state','rig-c-review'),starts=reviewProducerStarts(p,options.cwd);
  const rebuilds=createRebuilds(p,{stateDir,starts,unchanged,bones:p.feedbackCatalog.bones,...(options.stripConcurrency?{stripConcurrency:options.stripConcurrency}:{}),...(options.viewOnly??p.viewOnly?{viewOnly:true}:{}),...(joined?.draft?{draft:draftRebuildOption(joined,starts)}:{})});
  const stageParts=stagePartsRoutes({single:p},undefined,rebuilds.stageDraft,joined?.draft?{
    joined,viewOnly:options.viewOnly??p.viewOnly??false,
  }:undefined);
  // Readings (#108): rigc render's readings on the inspected build and on the latest scratch build, into scratch.
  const readings=createReadings(p,{stateDir,starts,unchanged,latest:rebuilds.latest});
  // Bones check (#109): propose --from-config and compare on a scratch copy of the patched handoff config.
  const bonesCheck=createBonesCheck(p,{stateDir,starts,unchanged});
  // Declared requirements (#113): review writes the file into scratch; the installed producer's check measures it.
  const requirements=createRequirementsCheck(p,{stateDir,starts,unchanged,latest:rebuilds.latest});
  // Check under this world (#112): the exported schedule written into scratch; the installed producer's check --environment reads it.
  const environmentCheck=createEnvironmentCheck(p,{stateDir,starts,unchanged,latest:rebuilds.latest});
  const control=options.control?createControlServer({identity:options.control,sourceHash:p.sourceHash,mode:'single',unchanged,activity:options.activity}):null;
  return {rebuilds,stageParts,readings,bonesCheck,requirements,environmentCheck,control,
    busy:()=>Boolean(rebuilds.busy()||readings.running()||requirements.running()||environmentCheck.running()||bonesCheck.running())};
  })():null;
  const busy=()=>services?.busy()??false;
  const ownsLifecycle=options.lifecycle===undefined;
  const live=options.lifecycle??createLiveLifecycle({
    label:'review',
    graceMs:options.graceMs,
    unopenedTimeoutMs:options.unopenedTimeoutMs,
    exitOnClose:options.exitOnClose,
    onClose:options.onClose,
    log:options.log,
    busy,
    stopServer:options.stopServer,
  });
  const handle=async(req:Request,port:number|undefined,srv:UpgradableServer):Promise<Response|undefined>=>{try {
      const url=new URL(req.url);const origin=`http://127.0.0.1:${port}`;
      if(url.origin!==origin)return json({error:'Loopback host required'},403);
      const refused=openNonceGate(req,options.open)??accessGate(req,options.capability,!!services?.control);if(refused)return refused;
      if(req.method==='GET'&&url.pathname===LIVE_PATH)return upgradeReviewLive(req,srv,live,origin,options,allowAnyLiveOrigin);
      live.onRequestStart(url.pathname);
      try {
    const path = url.pathname;
    if (interviewRequest(path)) {
      return await interview?.(req, origin) ?? json({error:interviewUnavailable},404);
    }
    options.activity?.();const gate=openGate(req,options.open);if(gate){if(gate.status===200){try{await unchanged();}catch(error){
      return staleOpenStatus(options.open!,error instanceof JobError&&error.code==='JOB_PREVIOUS_BUILD_INVALID'
        ? {error:error.code,detail:error.message}:undefined);}
      if(!live.rearmUnopened())return json({error:'Server is closing'},503);}return gate;}
    if(req.method==='GET'||req.method==='HEAD'){
      if(url.pathname==='/main.js')return new Response(req.method==='HEAD'?null:bundle,{headers:{...headers,'Content-Type':'text/javascript'}});
      if(url.pathname==='/'||url.pathname==='/index.html')return new Response(req.method==='HEAD'?null:await entryHtml('rig'),{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
      if(url.pathname==='/styles.css')return new Response(req.method==='HEAD'?null:await readFile(appRoot+'web/styles.css'),{headers:{...headers,'Content-Type':'text/css'}});
    }
    if(!p){
      await unchanged();
      if((req.method==='GET'||req.method==='HEAD')&&path==='/api/review'){
        const source=joined as import('./joined-project.ts').JoinedInterview;
        return json({subject:'interview',project:{path:'project.json',sha256:source.opened.hash},
          label:typeof source.opened.project.name==='string'?source.opened.project.name:source.opened.root.split('/').at(-1),sourceHash:source.sourceHash,
          capabilities:{interview:true,playback:false,modeling:false,motion:false,feedback:false,audio:false},unavailable:'MODEL_UNAVAILABLE'});
      }
      return /^\/api\/(?:session|stage-parts|rebuild|density-strip|bones-check|requirements|environment-check|readings|strip|control)(?:\/|$)/.test(path)?json({error:'MODEL_UNAVAILABLE'},409):json({error:'Not found'},404);
    }
    const {rebuilds,stageParts,control}=services!;
    if (joined && /^\/api\/stage-parts(?:\/|$)/.test(path)) {
      try {await joined.assertCurrent();}
      catch {return json({error:interviewStale},409);}
    }
    const stageResponse=await stageParts(req);if(stageResponse)return stageResponse;

      const controlled=await control?.(req,origin);if(controlled)return controlled;

      const comments = matchReviewWrite('single', req, path);
      if(comments){
        if(joined?.draft)return json({error:'MODEL_UNAVAILABLE'},409);
        if(req.headers.get('origin')!==origin)return json({error:'Same-origin Origin required'},403);
        const input=await bodyJson(comments.request,PACKAGE_COMMENTS_BODY_LIMIT,'LOCAL_COMMENTS_BODY_LIMIT');
        return json(await savePackageComments(p,input,options.stateDir,unchanged,async feedback => {
          await rebuilds.validateApplied(appliedValue(feedback));
        }));
      }

    if(req.method==='POST'){
      const producer=dispatchProducer(req,path,services!,()=>req.headers.get('origin')!==origin
        ?json({error:'Same-origin Origin required'},403):undefined);
      if(producer)return await producer;
    }
    if(req.method==='POST'&&url.pathname==='/api/strip'){
      if(req.headers.get('origin')!==origin)return json({error:'Same-origin Origin required'},403);
      const result=await exportReviewStrip(p,await bodyJson(req));
      return new Response(result.png?new Uint8Array(result.png):stripJson(result),{headers:{...headers,'Content-Type':result.png?'image/png':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="review-strip.${result.png?'png':'json'}"`}});
    }
      if(req.method!=='GET'&&req.method!=='HEAD')return json({error:'Method not allowed'},405);
      if(url.pathname==='/api/review'){await unchanged();return json({manifest:p.manifest,...(p.scene?{scene:p.scene}:{}),...(p.direction?{direction:p.direction}:{}),...(p.setsHash?{setsHash:p.setsHash}:{}),initialAnimation:options.initialAnimation??null,sourceHash:p.sourceHash,reviewedSource:p.reviewedSource,...(referenceBinding(p)?{referenceBinding:referenceBinding(p),explicitReference:{...referenceBinding(p)!.reference,url:'/review-reference'}}:{}),...(p.sourcePainting?{sourcePainting:{...p.sourcePainting,url:'/review-painting'}}:{}),referenceHashes:{...p.referenceHashes,...(referenceBinding(p)?{[referenceBinding(p)!.reference.id]:referenceBinding(p)!.reference.sha256}:{})},report:p.report,feedbackCatalog:p.feedbackCatalog,assetsBase:'/assets/',capabilities:{...(joined?.available?{interview:true}:{}),...(joined?.draft?{preRig:true}:{}),playback:!!p.manifest.model,modeling:false,motion:false,feedback:!joined?.draft,audio:true}});}
      if(url.pathname==='/api/session'){await unchanged();return json(await readSession(p,options.stateDir));}
      const producer=dispatchProducer(req,path,services!);
      if(producer)return await producer;
      if(url.pathname==='/review-reference')return await serveReference(req,await safeSelectedReference(p),referenceBinding(p)!.reference.sha256,headers);
      // #329: the handoff's source painting sits outside the package, so it is served by its pinned hash at one fixed route.
      if(url.pathname==='/review-painting'&&p.sourcePainting&&p.handoff?.source)return await serveReference(req,p.handoff.source,p.sourcePainting.sha256,headers);
      if(url.pathname.startsWith('/assets/')){
        const path=packagePath(decodeURIComponent(url.pathname.slice('/assets/'.length)));
        const previous=p.manifest.previousBuild&&previousBuildFiles(p.manifest.previousBuild).find(file=>file.path===path);
        if(previous)return await servePreviousBuildAsset(req,p.root,previous,headers);
        if(!p.files.has(path))return json({error:'Asset not declared by package'},404);
        const file=Bun.file(await safeFile(p.root,path));const size=file.size;
        const assetHeaders={...headers,'Content-Security-Policy':"default-src 'none'; script-src 'none'; sandbox",'Content-Type':file.type||'application/octet-stream','Accept-Ranges':'bytes'};
        const range=req.headers.get('range');
        if(range){
          const match=/^bytes=(\d*)-(\d*)$/.exec(range);let start=0;let end=size-1;
          if(!match||(!match[1]&&!match[2]))return new Response(null,{status:416,headers:{...assetHeaders,'Content-Range':`bytes */${size}`}});
          if(!match[1])start=Math.max(0,size-Number(match[2]));else {start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
          if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return new Response(null,{status:416,headers:{...assetHeaders,'Content-Range':`bytes */${size}`}});
          return new Response(req.method==='HEAD'?null:file.slice(start,end+1),{status:206,headers:{...assetHeaders,'Content-Range':`bytes ${start}-${end}/${size}`,'Content-Length':String(end-start+1)}});
        }
        return new Response(req.method==='HEAD'?null:file,{headers:{...assetHeaders,'Content-Length':String(size)}});
      }
      return json({error:'Not found'},404);
      } finally { live.onRequestEnd(url.pathname); }
    }catch(e){
      if(e instanceof JobError&&e.code==='JOB_PREVIOUS_BUILD_INVALID')return json({error:e.code,detail:e.message},409);
      const message=e instanceof Error?e.message:'Request failed';
      return json({error:message},message===directionStale || message.startsWith(interviewStale) || message.includes('inputs changed') ||
        message.startsWith('JOB_ACT_SOURCE_STALE') || message==='JOB_IDEMPOTENCY_CONFLICT'?409:400);
    }};
  return {
    live,
    busy,
    async handle(req: Request, port: number | undefined, srv: UpgradableServer): Promise<Response | undefined> {
      const response=await handle(req,port,srv);
      return response?stampOpen(req,response,options.open):undefined;
    },
    stop() { if(ownsLifecycle)live.stop(); },
  };
}

export async function startServer(p: ReviewPackage | null, options: ReviewServerOptions = {}) {
  let rawStop:((closeActiveConnections?:boolean)=>void)|null=null;
  // Open workers can remove their registry record when the last socket closes.
  const allowAnyLiveOrigin=!(options.open||options.onClose||options.activity);
  const context=await createReviewRequestContext(p,{...options,stopServer:()=>{rawStop?.(true);}},allowAnyLiveOrigin);
  const server=bindLocalServer(options.port??4317,context.live,context.handle);
  rawStop=server.stop.bind(server);
  server.stop=((closeActiveConnections?:boolean)=>{context.stop();return rawStop!(closeActiveConnections);}) as typeof server.stop;
  return Object.assign(server,{live:context.live});
}

export function bindLocalServer(port: number, live: LiveLifecycle, handle: (
  request: Request, port: number | undefined, server: UpgradableServer
) => Promise<Response | undefined>) {
  return Bun.serve({hostname:'127.0.0.1',port,websocket:live.websocket,async fetch(req,srv){return await handle(req,srv.port,srv) as Response;}});
}
