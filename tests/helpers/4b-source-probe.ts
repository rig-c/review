import {readFileSync} from 'node:fs';
import ts from 'typescript-api';

/** Read one named production declaration without evaluating its adjacent bindings. */
export function sourceFunction(source:string,name:string):string {
 const file=ts.createSourceFile('probe.ts',source,ts.ScriptTarget.Latest,true);
 const matches=file.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name&&node.body);
 if(matches.length!==1)throw new Error(`Expected one production function ${name}, found ${matches.length}`);
 return matches[0]!.getText(file);
}

function stageObjectFromFactory():{file:ts.SourceFile;stage:ts.ObjectLiteralExpression;fromFactory:true} {
 const source=readFileSync(new URL('../../web/main-stage-context.ts',import.meta.url),'utf8');
 const file=ts.createSourceFile('main-stage-context.ts',source,ts.ScriptTarget.Latest,true);
 const fn=file.statements.filter(ts.isFunctionDeclaration).find(node=>node.name?.text==='createRigStageContext'&&node.body);
 const ret=fn?.body?.statements.filter(ts.isReturnStatement).at(-1)?.expression;
 if(!ret||!ts.isObjectLiteralExpression(ret))throw new Error('Expected one rig stage object');
 return {file,stage:ret,fromFactory:true};
}

/** Keep the real stage accessors for the ports used by an isolated rig probe. */
export function rigStagePorts(source:string,names:readonly string[]):string {
 const file=ts.createSourceFile('main.ts',source,ts.ScriptTarget.Latest,true);
 const mounts=file.statements.filter(ts.isFunctionDeclaration).filter(node=>node.name?.text==='mountRigScreen'&&node.body);
 if(mounts.length!==1)throw new Error('Expected one mountRigScreen declaration');
 const declarations=mounts[0]!.body!.statements.filter(ts.isVariableStatement)
  .flatMap(node=>[...node.declarationList.declarations])
  .filter(node=>ts.isIdentifier(node.name)&&node.name.text==='stage');
 const init=declarations[0]?.initializer;
 if(declarations.length!==1||!init)throw new Error('Expected one rig stage object');
 const resolved=ts.isObjectLiteralExpression(init)
  ?{file,stage:init,fromFactory:false}
  :ts.isCallExpression(init)&&ts.isIdentifier(init.expression)&&(init.expression.text==='createRigStageContext'||init.expression.text==='createMainStageContext')
   ?stageObjectFromFactory()
   :null;
 if(!resolved)throw new Error('Expected one rig stage object');
 const ports=resolved.stage.properties.filter(property=>property.name&&ts.isIdentifier(property.name)&&names.includes(property.name.text));
 for(const name of names)if(!ports.some(property=>property.name!.getText(resolved.file)===name))throw new Error(`Missing rig stage port ${name}`);
 const entries=ports.map(property=>{
  if(!resolved.fromFactory)return property.getText(resolved.file);
  const name=property.name!.getText(resolved.file);
  if(ts.isGetAccessorDeclaration(property))return `get ${name}(){return ${name};}`;
  if(ts.isSetAccessorDeclaration(property))return `set ${name}(value){${name}=value;}`;
  if(ts.isPropertyAssignment(property)){
   const initText=property.initializer.getText(resolved.file);
   return initText.includes('direct.')||initText.includes('getPorts(')?name:property.getText(resolved.file);
  }
  return name;
 });
 return 'const stage={\n'+entries.join(',\n')+'\n};';
}
