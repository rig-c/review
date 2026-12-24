import ts from 'typescript-api';

/** Read one named production declaration without evaluating its adjacent bindings. */
export function sourceFunction(source:string,name:string):string {
 const file=ts.createSourceFile('probe.ts',source,ts.ScriptTarget.Latest,true);
 const matches=file.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name&&node.body);
 if(matches.length!==1)throw new Error(`Expected one production function ${name}, found ${matches.length}`);
 return matches[0]!.getText(file);
}

/** Keep the real stage accessors for the ports used by an isolated rig probe. */
export function rigStagePorts(source:string,names:readonly string[]):string {
 const file=ts.createSourceFile('main.ts',source,ts.ScriptTarget.Latest,true);
 const mounts=file.statements.filter(ts.isFunctionDeclaration).filter(node=>node.name?.text==='mountRigScreen'&&node.body);
 if(mounts.length!==1)throw new Error('Expected one mountRigScreen declaration');
 const declarations=mounts[0]!.body!.statements.filter(ts.isVariableStatement)
  .flatMap(node=>[...node.declarationList.declarations])
  .filter(node=>ts.isIdentifier(node.name)&&node.name.text==='stage');
 const stage=declarations[0]?.initializer;
 if(declarations.length!==1||!stage||!ts.isObjectLiteralExpression(stage))throw new Error('Expected one rig stage object');
 const ports=stage.properties.filter(property=>property.name&&ts.isIdentifier(property.name)&&names.includes(property.name.text));
 for(const name of names)if(!ports.some(property=>property.name!.getText(file)===name))throw new Error(`Missing rig stage port ${name}`);
 return 'const stage={\n'+ports.map(property=>property.getText(file)).join(',\n')+'\n};';
}
