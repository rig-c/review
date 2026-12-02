/** The live presenter wiring, kept separate from the source-bound submission functions. */
export function rigActBindingSource(source:string):string {
  const start=source.indexOf('const rigAct=bindRigAct(');
  const last='}=rigAct;';
  const end=source.indexOf(last,start);
  if(start<0||end<=start)throw new Error('RIG_ACT_BINDING_SOURCE_ANCHOR');
  return source.slice(start,end+last.length);
}
