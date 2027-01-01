import {controllerSource} from './rig-controller-source.ts';

/** The suite reads immutable production sources. Cache only validated text, never a mounted controller. */
export function suiteControllerSource():typeof controllerSource {
 const sources=new Map<string,string>();
 return (...controllers)=>controllers.map(name=>{
  let source=sources.get(name);
  if(source===undefined){
   source=controllerSource(name);
   sources.set(name,source);
  }
  return source;
 }).join('\n');
}
