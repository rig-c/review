import {panelBounds,defaultWorkspacePanels} from './workspace-preferences.ts';
import {allocateWorkspaceLayout,defaultWorkspaceColumns,type DesiredWorkspacePanels,type SeparatorRange,type WorkspaceColumns,type WorkspaceLayoutSpace,type WorkspacePanel} from './workspace-layout.ts';

const invalidRange='WORKSPACE_SEPARATOR_RANGE: finite ordered range required';

/** Reachable effective bounds, accounting for the other panel's saved desired size. */
export function workspaceResizeRange(available:WorkspaceLayoutSpace,desired:DesiredWorkspacePanels,panel:WorkspacePanel,columns:WorkspaceColumns=defaultWorkspaceColumns):SeparatorRange {
 if(typeof panel!=='string'||!Object.hasOwn(panelBounds,panel))throw new Error(invalidRange);
 const base=allocateWorkspaceLayout(available,desired,columns),range=base.separators[panel];if(!range.enabled)return range;
 const low=allocateWorkspaceLayout(available,{...desired,[panel]:panelBounds[panel].min},columns)[panel],high=allocateWorkspaceLayout(available,{...desired,[panel]:panelBounds[panel].max},columns)[panel];
 return {min:low,max:high,value:base[panel],enabled:high>low};
}
/** Invert the allocator instead of storing an already-clamped pixel value as a desktop desire. */
export function workspaceResizeTarget(available:WorkspaceLayoutSpace,desired:DesiredWorkspacePanels,panel:WorkspacePanel,target:number,columns:WorkspaceColumns=defaultWorkspaceColumns):number {
 if(!Number.isFinite(target))throw new Error(invalidRange);
 const range=workspaceResizeRange(available,desired,panel,columns);if(!range.enabled)return desired[panel]??defaultWorkspacePanels[panel];
 if(target<=range.min)return panelBounds[panel].min;if(target>=range.max)return panelBounds[panel].max;
 let low:number=panelBounds[panel].min,high:number=panelBounds[panel].max;
 for(let i=0;i<48;i++){const mid=(low+high)/2,value=allocateWorkspaceLayout(available,{...desired,[panel]:mid},columns)[panel];if(value<target)low=mid;else high=mid;}
 return (low+high)/2;
}
