import type {AnimationEditGate,AnimationOpBuilder,AnimationSourceOp} from '../src/animation-ops.ts';
import {AnimationDraftCache} from './animation-draft-cache.ts';
import type {SelectedAnimationKey} from './animation-inspection-state.ts';
import {formatSeconds} from './format-seconds.ts';

type AnimationEditResult={ok:true;ops:readonly AnimationSourceOp[]}|{ok:false;error:string};

interface AnimationOpsHost {
 readonly animation:string;
 readonly builder:AnimationOpBuilder|null;
 readonly sourceAvailable:boolean;
 readonly selectedKeys:readonly SelectedAnimationKey[];
 gateInfo():AnimationEditGate;
 pause():void;
 refreshEdit(rebuild:boolean):void;
 setEditorStatus(text:string,error?:boolean):void;
 clearSelection():void;
}

export function buildSetKeyValueOp(
 animation:string,
 trackIndex:number,
 keyIndex:number,
 channel:number|undefined,
 value:number|readonly number[],
):AnimationSourceOp{
 return channel!==undefined
  ?{op:'set_key_value',animation,track:trackIndex,key:keyIndex,channel,value:value as number}
  :{op:'set_key_value',animation,track:trackIndex,key:keyIndex,value:value as readonly number[]};
}

function runPanelEdit(
 host:AnimationOpsHost,
 command:Parameters<typeof AnimationDraftCache.runEdit>[0],
):AnimationEditResult{
 return AnimationDraftCache.runEdit(
  command,
  host.gateInfo(),
  host.builder,
  host.sourceAvailable,
  (text,error)=>host.setEditorStatus(text,error),
 );
}

export function executeAnimationOp(
 host:AnimationOpsHost,
 op:AnimationSourceOp,
 opts:{skipTimelineDomRebuild?:boolean}={},
):AnimationEditResult{
 return runPanelEdit(host,builder=>{
  host.pause();
  builder.apply(op);
  host.refreshEdit(!opts.skipTimelineDomRebuild);
  const ops=builder.ops;
  return {ops,status:`Applied ${op.op} on ${op.animation} track ${op.track} (${ops.length} pending op(s), preview active).`};
 });
}

export function executeDeleteSelection(
 host:AnimationOpsHost,
 selections?:ReadonlyArray<{track:number;key:number}>,
):AnimationEditResult{
 return runPanelEdit(host,builder=>{
  const targets=selections??host.selectedKeys
   .filter(s=>s.animation===host.animation)
   .map(s=>({track:s.trackIndex,key:s.keyIndex}));
  if(targets.length===0)throw new Error('ANIMATION_KEY_OUT_OF_RANGE: no keys selected to delete');
  host.pause();
  builder.deleteSelection(host.animation,targets);
  host.clearSelection();
  host.refreshEdit(true);
  const ops=builder.ops;
  return {ops,status:`Deleted ${targets.length} selected key(s) (${ops.length} pending op(s)).`};
 });
}

export function executeMoveSelection(
 host:AnimationOpsHost,
 selections:ReadonlyArray<{track:number;key:number}>,
 deltaTime:number,
):AnimationEditResult{
 return runPanelEdit(host,builder=>{
  host.pause();
  builder.moveSelection(host.animation,selections,deltaTime);
  host.refreshEdit(false);
  const ops=builder.ops;
  return {ops,status:`Moved ${selections.length} selected key(s) by ${formatSeconds(deltaTime)} s (${ops.length} pending op(s)).`};
 });
}

export function executeUndoOp(host:AnimationOpsHost):boolean{
 if(!host.builder)return false;
 const undone=host.builder.undo();
 if(!undone)return false;
 host.refreshEdit(true);
 host.setEditorStatus(`Undid last pending op (${host.builder.ops.length} pending op(s) remaining).`,false);
 return true;
}
