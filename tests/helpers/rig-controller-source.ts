import {readFileSync} from 'node:fs';
import ts from 'typescript-api';

type Controller = 'player-screen' | 'playback-screen' | 'feedback-screen'
 | 'record-screen' | 'inspection-screen' | 'stage-jobs-screen' | 'stage-draft' | 'strip-export-controls';

/** The slice fixtures supply lexical variables. Resolve each live port through the
 * mount's actual forwarding getter, leaving literals, local names and keys intact. */
export function controllerSource(...controllers:Controller[]):string {
 const main=readFileSync(new URL('../../web/main.ts',import.meta.url),'utf8');
 const mainPorts=readFileSync(new URL('../../web/main-ports.ts',import.meta.url),'utf8');
 const startPorts=mainPorts.indexOf('const ports: RigScreenPorts = {');
 const endPorts=mainPorts.indexOf('\n  };',startPorts);
 if(startPorts<0||endPorts<startPorts)throw Error('Missing rig screen ports');
 const ports=mainPorts.slice(startPorts,endPorts)+'\n'+main.slice(main.indexOf('const ports:RigScreenPorts='),main.indexOf(',()=>controllers,()=>pairScreen);'));
 const getterPattern=(key:string)=>new RegExp(`\\bget ${key}\\(\\)\\{return [\\w.()]+;\\}`);
 const setterPattern=(key:string)=>new RegExp(`\\bset ${key}\\((?:value|v)\\)\\{[\\w.]+=\\s*(?:value|v);\\}`);
 return controllers.map(name=>{
  let source=readFileSync(new URL('../../web/'+name+'.ts',import.meta.url),'utf8');
  if(name==='record-screen'){
   // Follow the actual bindings so source slices also exercise the extracted controllers.
   const drafts=readFileSync(new URL('../../web/record-comment-drafts.ts',import.meta.url),'utf8');
   const first=drafts.indexOf('function restoreRecordComments('),last=drafts.indexOf(' return {restoreRecordComments,',first);
   const draftBinding=/ const \{[^}]+\}=bindRecordCommentDrafts\(live\);/;
   if(first<0||last<first||!draftBinding.test(source))throw Error('Unbound record comment drafts');
   source=source.replace(draftBinding,()=>drafts.slice(first,last));
   const parts=readFileSync(new URL('../../web/record-parts.ts',import.meta.url),'utf8');
   const start=parts.indexOf('async function startParts('),end=parts.indexOf(' return startParts;',start);
   const binding=/ const startParts=bindRecordParts\(live,\{[^}]+\}\);/;
   if(start<0||end<start||!binding.test(source))throw Error('Unbound record parts');
   source=source.replace(binding,()=>parts.slice(start,end));
  }
  const file=ts.createSourceFile(name+'.ts',source,ts.ScriptTarget.Latest,true);
  const factory=file.statements.find(ts.isFunctionDeclaration);
  if(!factory?.body||!factory.name||!(mainPorts+main).includes('= '+factory.name.text+'(ports)')&&!(mainPorts+main).includes('='+factory.name.text+'(ports)'))throw Error('Unbound controller '+name);
  const statements=factory.body.statements;
  const result=statements.at(-1);
  if(!result||!ts.isReturnStatement(result))throw Error('Missing controller result '+name);
  let start=statements[0]!.end;
  let text='';
  function visit(node:ts.Node){
   if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='live'){
    const key=node.name.text;
    if(!getterPattern(key).test(ports))throw Error('Unexpected port binding '+key);
    const parent=node.parent;
    const writes=ts.isBinaryExpression(parent)&&parent.left===node&&parent.operatorToken.kind===ts.SyntaxKind.EqualsToken
     ||ts.isPostfixUnaryExpression(parent)
     ||ts.isPrefixUnaryExpression(parent)&&(parent.operator===ts.SyntaxKind.PlusPlusToken||parent.operator===ts.SyntaxKind.MinusMinusToken);
    if(writes&&!setterPattern(key).test(ports))throw Error('Unexpected port write '+key);
    text+=source.slice(start,node.getStart(file))+key;
    start=node.end;
   }else ts.forEachChild(node,visit);
  }
  for(const statement of statements.slice(1,-1))visit(statement);
  return text+source.slice(start,result.getStart(file));
 }).join('\n');
}
