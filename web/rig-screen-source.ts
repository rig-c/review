import type {Reference} from '../src/manifest.ts';
import type {RigScreenPorts} from './rig-screen-ports.ts';

type RequestPorts = Pick<RigScreenPorts,
 'managed'|'lifecycle'|'host'|'access'|'paired'|'pairSidePrefix'|'editSide'|'waitForActive'>;

/** Read the current publication and selected side at request time, including after a host replacement. */
export async function requestRigData<T>(live: RequestPorts, path: string, init?: RequestInit): Promise<T> {
  const {managed,lifecycle,host,access,paired,pairSidePrefix,waitForActive}=live;
  if(managed)lifecycle.signal.throwIfAborted();
  const method = (init?.method ?? 'GET').toUpperCase();
  const hosted = host?.read(path, method); if (hosted) return await hosted as T;
  const route=paired&&path.startsWith('/api/')&&!path.startsWith('/api/compare')&&path!=='/api/access'?pairSidePrefix(live.editSide)+path.slice('/api'.length):path;
  const request=method==='GET'||method==='HEAD'?init:{...init,headers:access.headers(init?.headers)};
  const signal=managed?(init?.signal?AbortSignal.any([init.signal,lifecycle.signal]):lifecycle.signal):init?.signal;
  try{
   const response=await fetch(access.route(route),managed?{...request,signal}:request);
   if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
   return await response.json() as T;
  }finally{if(managed)await waitForActive();}
}

export function rigReferenceUrl({data,access,assetUrl}:Pick<RigScreenPorts,'data'|'access'|'assetUrl'>,reference:Reference):string {
  if(data.explicitReference?.id===reference.id)return access.route(data.explicitReference.url);
  if(data.sourcePainting?.id===reference.id)return access.route(data.sourcePainting.url);
  return assetUrl(reference.path);
}

export function rigAssetUrl(path: string, base: string): string {
  if (!path || path.startsWith('/') || /[\\%?#\x00-\x1f]/.test(path) || /^[a-zA-Z]:/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error(`Unsupported package asset path: ${path}`);
  return base + path.split('/').map(encodeURIComponent).join('/');
}
