import {readFileSync} from 'node:fs';
import {createViewControls,inspectionViewSwitch} from '../../web/view-controls.ts';
import {sourceFunction} from './4b-source-probe.ts';

/** Run the real rig call with the caller's numeric DOM and the production shared menu definition. */
export function createRigViewControls(setView:(id:string)=>void=()=>{},partsOnly=false,paired=false) {
 const source=sourceFunction(readFileSync(new URL('../../web/view-controls.ts',import.meta.url),'utf8'),'mountRigViewControls');
 const start=source.indexOf("createViewControls({layout:'rigStep1'"),end=source.indexOf(';\n const cameraControls=',start);
 if(start<0||end<start)throw new Error('Rig control constructor boundary missing');
 const call=new Bun.Transpiler({loader:'ts'}).transformSync('return '+source.slice(start,end));
 return new Function('createViewControls','inspectionViewSwitch','chooseInspectionView','partsOnly','paired',call)(createViewControls,inspectionViewSwitch,setView,partsOnly,paired) as ReturnType<typeof createViewControls>;
}
