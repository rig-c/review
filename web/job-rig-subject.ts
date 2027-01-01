import type {DisplayPublicationV3, PendingAskV3, SourceV3} from '../src/job-contract.ts';

/** The shared screen hosts model packages and parts drafts; records have their own shared host seam. */
export function jobRigScreenSubject(source: SourceV3, rigDraftVerdict = false): boolean {
  if ('record' in source) return false;
  if((source.selector?.kind==='draft'||source.selector?.kind==='current'&&source.selector.output==='parts')&&source.parts)return true;
  return !!source.model && (source.direction
    ? source.selector?.kind === 'post' || source.selector?.kind === 'candidate' || (source.selector?.kind === 'current' && source.selector.output === 'direction')
    : source.selector === null || source.selector.kind === 'rig' || (source.selector.kind === 'current' && source.selector.output === 'rig') || (source.selector.kind === 'draft' && rigDraftVerdict));
}
/** Rig and direction verdict subjects still identify which pending asks can accompany the screen. */
export function jobRigScreenAnswers(ask: Pick<PendingAskV3, 'subject'>, _checkpoints: ReadonlySet<string>): boolean {
  const subject = ask.subject;
  return subject.kind === 'review-verdict' && (subject.stage === 'rig-review' || subject.stage === 'direction-review');
}
/** #1048: the sealed identities the server attached to the record's question images (none elsewhere). */
export function questionPictures(questions:readonly {readonly images:readonly {readonly name:string;readonly url:string;readonly path?:string;readonly sha256?:string}[]}[]|undefined,instance?:(url:string)=>string):{questionPictures?:{name:string;src?:string;path:string;sha256:string}[]} {
  const seen=new Set<string>(),rows:{name:string;src?:string;path:string;sha256:string}[]=[];
  for(const question of questions??[])for(const image of question.images){
    if(!image.path||!image.sha256)continue;
    const key=image.path+'\0'+image.sha256;if(seen.has(key))continue;seen.add(key);
    rows.push({name:image.name,...(instance?{src:instance(image.url)}:{}),path:image.path,sha256:image.sha256});
  }
  return rows.length?{questionPictures:rows}:{};
}
/** One ask-availability check for both the route and its retained modal forms. */
export function jobRigScreenAsk(display:DisplayPublicationV3,ask:PendingAskV3,checkpoints:ReadonlySet<string>):boolean {
  const source=display.publication.source;
  if(ask.subject.kind==='checkpoint')return false;
  return !!source.model&&jobRigScreenAnswers(ask,checkpoints)&&
    (ask.subject.kind!=='review-verdict'||ask.subject.stage===(source.direction?'direction-review':'rig-review'));
}
