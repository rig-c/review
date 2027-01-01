import { parseHandoffDeclaration } from './handoff.ts';
import { parsePanelComposition, type JobPanelComposition } from './job-contract-panels.ts';
import {
  choice, id, list, manifestObject, numberField as number, optionalNumber, optionalString, type ReviewManifest,
} from './manifest-fields.ts';
import { type packagePath, string } from './manifest-path.ts';
import { fail } from './report.ts';

export function parseManifestFields(
  input: unknown, parsePath: typeof packagePath,
  parseSceneReportPointer: (value: unknown, path: typeof packagePath) => NonNullable<ReviewManifest['sceneReport']>,
  parsePreviousBuild: (value: unknown) => NonNullable<ReviewManifest['previousBuild']>,
): ReviewManifest {
  const m = manifestObject(input, 'review'); if (m.schema !== 'rig-review/1') fail('schema', 'rig-review/1');
  const audio = m.audio === undefined ? {} : manifestObject(m.audio, 'audio');
  let panels: JobPanelComposition | undefined;
  if (m.panels !== undefined) {
    try { panels = parsePanelComposition(m.panels); }
    catch { panels = undefined; }
  }
  return {
    schema: 'rig-review/1', id: id(m.id, 'id'), title: string(m.title, 'title'), revision: string(m.revision, 'revision'),
    model: m.model === undefined ? undefined : parsePath(m.model, 'model'),
    ...(Object.hasOwn(m, 'sceneReport') ? {sceneReport: parseSceneReportPointer(m.sceneReport, parsePath)} : {}),
    ...(Object.hasOwn(m, 'previousBuild') ? {previousBuild: parsePreviousBuild(m.previousBuild)} : {}),
    ...(m.frames===undefined?{}:{frames:parsePath(m.frames,'frames')}),
    ...(m.direction===undefined?{}:{direction:parsePath(m.direction,'direction')}),
    ...(m.scene===undefined?{}:{scene:parsePath(m.scene,'scene')}),
    ...(m.sets===undefined?{}:{sets:parsePath(m.sets,'sets')}),
    motion:m.motion===undefined?undefined:parsePath(m.motion,'motion'),
    references: list(m.references, 'references', (v,f) => ({ id:id(v.id,f+'.id'), label:string(v.label,f+'.label'), type:choice(v.type,['image','video','pose'],f+'.type'), path:parsePath(v.path,f+'.path'), width:v.width===undefined?undefined:number(v.width,f+'.width',Number.EPSILON), height:v.height===undefined?undefined:number(v.height,f+'.height',Number.EPSILON) })),
    animations: list(m.animations,'animations',(v,f) => ({id:id(v.id,f+'.id'),label:optionalString(v.label,f+'.label'),duration:optionalNumber(v.duration,f+'.duration')})),
    checkpoints: list(m.checkpoints,'checkpoints',(v,f) => ({id:id(v.id,f+'.id'),title:string(v.title,f+'.title'),time:optionalNumber(v.time,f+'.time'),animation:optionalString(v.animation,f+'.animation'),reference:optionalString(v.reference,f+'.reference'),note:optionalString(v.note,f+'.note'),workspace:v.workspace === undefined ? undefined : choice(v.workspace,['modeling','motion'] as const,f+'.workspace'),axis:v.axis===undefined?undefined:(()=>{const a=manifestObject(v.axis,f+'.axis');return {id:id(a.id,f+'.axis.id'),value:number(a.value,f+'.axis.value',-Number.MAX_VALUE)};})(),camera:v.camera === undefined ? undefined : (() => {const c=manifestObject(v.camera,f+'.camera'); const zoom=number(c.zoom,f+'.camera.zoom',Number.EPSILON); return {zoom,x:number(c.x,f+'.camera.x',-Number.MAX_VALUE),y:number(c.y,f+'.camera.y',-Number.MAX_VALUE)};})()})),
    authoring:list(m.authoring,'authoring',(v,f)=>({label:string(v.label,f+'.label'),path:parsePath(v.path,f+'.path')})),
    axes:list(m.axes,'axes',(v,f)=>({id:id(v.id,f+'.id'),label:string(v.label,f+'.label'),animation:string(v.animation,f+'.animation'),min:number(v.min,f+'.min',-Number.MAX_VALUE),max:number(v.max,f+'.max',-Number.MAX_VALUE)})),
    ...(m.producer===undefined?{}:{producer:parseHandoffDeclaration(m.producer)}),
    ...(panels===undefined?{}:{panels}),
    audio:{clips:list(audio.clips,'audio.clips',(v,f)=>({id:id(v.id,f+'.id'),label:optionalString(v.label,f+'.label'),path:parsePath(v.path,f+'.path')})),cues:list(audio.cues,'audio.cues',(v,f)=>({id:id(v.id,f+'.id'),clip:string(v.clip,f+'.clip'),time:number(v.time,f+'.time'),animation:optionalString(v.animation,f+'.animation')}))}
  };
}
