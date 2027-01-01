import {expect,test} from 'bun:test';
import {workspaceResizeRange,workspaceResizeTarget} from '../web/workspace-ui.ts';
import type {WorkspacePanel} from '../web/workspace-layout.ts';
import {openHost} from './workspace-ui-host.ts';

const available={width:1600,height:900};
const desired={leftWidth:310,rightWidth:460,inspectorHeight:280};

test('nonfinite resize targets never resolve to a saved endpoint',()=>{
 const range=workspaceResizeRange(available,desired,'rightWidth');
 expect(range.enabled).toBe(true);
 for(const target of [NaN,Infinity,-Infinity,Number.MAX_VALUE*2]){
  expect(()=>workspaceResizeTarget(available,desired,'rightWidth',target)).toThrow('WORKSPACE_SEPARATOR_RANGE');
 }
 expect(workspaceResizeTarget(available,desired,'rightWidth',range.value)).toBeCloseTo(desired.rightWidth,8);
});

test('unknown and prototype resize panel names receive the range refusal',()=>{
 for(const name of ['missing','__proto__','constructor','toString']){
  const panel=name as WorkspacePanel;
  expect(()=>workspaceResizeRange(available,desired,panel)).toThrow('WORKSPACE_SEPARATOR_RANGE');
  expect(()=>workspaceResizeTarget(available,desired,panel,280)).toThrow('WORKSPACE_SEPARATOR_RANGE');
 }
});

test('invalid draft scroll wire leaves the newer queued snapshot intact',()=>{
 const app=openHost();
 try{
  const view=app.panels.view!;
  view.scrollHeight=1400;
  view.scrollWidth=1200;
  app.ui.restoreScroll('{"view":{"x":24,"y":480}}');
  app.ui.restoreScroll('{"view":{"x":12,"y":260}}');
  for(const wire of [
   '{"__proto__":{"x":20,"y":20}}',
   '{"constructor":{"x":20,"y":20}}',
   '{"view":{"x":1e999,"y":20}}',
   '{"view":{"x":10000001,"y":20}}',
   '{"view":{"x":2}}',
   '{"view":[20,20]}',
  ]){
   expect(()=>app.ui.restoreScroll(wire)).toThrow('INSPECTOR_SCROLL');
  }
  expect(()=>app.ui.restoreScroll('{"view":')).toThrow(SyntaxError);
  app.flush();
  expect([view.scrollLeft,view.scrollTop]).toEqual([12,260]);
  expect(JSON.parse(app.ui.scroll()).view).toEqual({x:12,y:260});
 }finally{app.close();}
});
