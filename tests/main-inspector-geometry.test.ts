import {expect, test} from 'bun:test';
import {readFileSync} from 'node:fs';
import type {PosedFrame} from '@rig-c/play';
import {inspectorBonePoints, inspectorSlotBox} from '../web/main-inspector-geometry.ts';

const source = readFileSync(new URL('../web/main.ts', import.meta.url), 'utf8');
// Stage 1 executes this slice alongside the draft controller without the entry's imports.
function readSetupChest(player: {bone(name:string):{x:number;y:number}}) {
  const start = source.indexOf('\nconst layers=');
  const end = source.indexOf('let referenceSize:', start);
  const body = new Bun.Transpiler({loader:'ts'}).transformSync(source.slice(start,end) + '\nconst point=readSetupChest(player);');
  return new Function('player', body + ';return point;')(player);
}
const project = (x:number, y:number) => ({x:2*x, y:-2*y});
const offset = {view:{left:10, top:-4}, pane:{left:12, top:20}};

test('idle and physics skip absent samples, preserving negative coordinates and literal bone names', () => {
  const calls:string[] = [];
  const player = {bone(name:string) {
    calls.push(name);
    if (name === 'missing') throw Error('not in this pose');
    return {x:-3, y:4};
  }};
  const names = new Array<string>(1);
  names.push('constructor', '__proto__', 'constructor', 'missing');
  expect(inspectorBonePoints(player, [], project).size).toBe(0);
  const handles = inspectorBonePoints(player, names, project);
  expect([...handles.keys()]).toEqual(['constructor', '__proto__']);
  expect(handles.get('__proto__')).toEqual({x:-6, y:-8});
  expect(calls).toEqual(['constructor', '__proto__', 'missing']);
  expect(inspectorBonePoints(player, names, project, offset).get('constructor')).toEqual({x:-8, y:-32});
  expect(readSetupChest(player)).toEqual({x:-3, y:4});
});

test('nonfinite world, projected or pane coordinates produce no handle or pick', () => {
  for (const n of [NaN, Infinity, -Infinity]) {
    const invalid = {bone: () => ({x:n, y:1})};
    const valid = {bone: () => ({x:0, y:1})};
    expect(readSetupChest(invalid)).toBeNull();
    expect(inspectorBonePoints(invalid, ['a'], () => ({x:1, y:2})).size).toBe(0);
    expect(inspectorBonePoints(valid, ['a'], () => ({x:0, y:n})).size).toBe(0);
    expect(inspectorBonePoints(valid, ['a'], project, {...offset, pane:{left:n, top:0}}).size).toBe(0);
  }
});

test('slot boxes require finite projected corners and valid mesh indices', () => {
  const box = (indices:number[], scale=2) => {
    const frame:PosedFrame = {order:[{
      kind:'mesh', slot:'constructor', vertices:[-4,-2,3,5,3,-2], triangles:indices, uvs:[0,1,1,0,1,1],
      z:0, blend:'Normal', page:'sheet.png', tint:[1,1,1,1], pma:false, sequence:0,
    }]};
    return inspectorSlotBox(frame, 'constructor', () => (x,y) => ({x:x*scale, y:-y}));
  };
  expect(box([0,1,2])).toEqual({left:-8, top:-5, right:6, bottom:2});
  for (const i of [-1, 3, 1.5, Infinity, NaN]) expect(box([0,1,i])).toBeNull();
  expect(box([0,1,2], Number.MAX_VALUE)).toBeNull();
});

test('suspending a hosted rig releases only its own editor, even if a replacement mounted first', () => {
  const body = source.slice(source.indexOf('function suspendScreen()'), source.indexOf('async function resumeScreen()'));
  const suspend = new Function('editorWindow', 'publicEditor', `
    const managed=false, disposed=false, partsOnly=true, controlWork=0, frameHandle=0;
    let suspended=false, hiddenControlPlayback=false, persistence=null;
    function stopProgressTimer() {}
    function cancelAnimationFrame() {}
    ${new Bun.Transpiler({loader:'ts'}).transformSync(body)}
    suspendScreen();
  `);
  const first = {}, next = {}, target = {rigReviewEditor:next};
  suspend(target, first);
  expect(target.rigReviewEditor).toBe(next);
  suspend(target, next);
  expect(Object.hasOwn(target, 'rigReviewEditor')).toBe(false);
});

test('the overlay uses the authored camera it already sampled and does not resample geometry', () => {
  const body = source.slice(source.indexOf('function rigProject('), source.indexOf('function redrawOverlay('));
  let samples = 0;
  const present = (_stage:object, authored:object|null = {sample:++samples}) => authored;
  const projectRig = new Function('stage', 'presentRigProject',
    new Bun.Transpiler({loader:'ts'}).transformSync(body) + ';return rigProject;')({}, present);
  const held = {sample:0};
  expect(projectRig(held)).toBe(held);
  expect(projectRig(null)).toBeNull();
  expect(samples).toBe(0);
  expect(projectRig()).toEqual({sample:1});
});
