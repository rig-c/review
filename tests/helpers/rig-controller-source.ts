import {readFileSync} from 'node:fs';
import ts from 'typescript-api';

type Controller = 'record-screen' | 'inspection-screen' | 'stage-jobs-screen' | 'stage-draft' | 'strip-export-controls';

/** The slice fixtures supply lexical variables. Resolve each live port through the
 * mount's actual forwarding getter, leaving literals, local names and keys intact. */
export function controllerSource(...controllers:Controller[]):string {
 const main=readFileSync(new URL('../../web/main.ts',import.meta.url),'utf8');
 const ports=main.slice(main.indexOf('const ports:RigScreenPorts={'),main.indexOf('}=bindStageDraft(ports)'));
 return controllers.map(name=>{
  const source=readFileSync(new URL('../../web/'+name+'.ts',import.meta.url),'utf8');
  const file=ts.createSourceFile(name+'.ts',source,ts.ScriptTarget.Latest,true);
  const factory=file.statements.find(ts.isFunctionDeclaration);
  if(!factory?.body||!factory.name||!main.includes('='+factory.name.text+'(ports)'))throw Error('Unbound controller '+name);
  const statements=factory.body.statements;
  const result=statements.at(-1);
  if(!result||!ts.isReturnStatement(result))throw Error('Missing controller result '+name);
  let start=statements[0]!.end;
  let text='';
  function visit(node:ts.Node){
   if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='live'){
    const key=node.name.text;
    if(!ports.includes('get '+key+'(){return '+key+';}'))throw Error('Unexpected port binding '+key);
    const parent=node.parent;
    const writes=ts.isBinaryExpression(parent)&&parent.left===node&&parent.operatorToken.kind===ts.SyntaxKind.EqualsToken
     ||ts.isPostfixUnaryExpression(parent)
     ||ts.isPrefixUnaryExpression(parent)&&(parent.operator===ts.SyntaxKind.PlusPlusToken||parent.operator===ts.SyntaxKind.MinusMinusToken);
    if(writes&&!ports.includes('set '+key+'(value){'+key+'=value;}'))throw Error('Unexpected port write '+key);
    text+=source.slice(start,node.getStart(file))+key;
    start=node.end;
   }else ts.forEachChild(node,visit);
  }
  for(const statement of statements.slice(1,-1))visit(statement);
  return text+source.slice(start,result.getStart(file));
 }).join('\n');
}
