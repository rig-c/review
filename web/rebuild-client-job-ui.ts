/** Deliver job UI updates to the selected side while retaining each side’s outcomes. */


/** Synchronous UI delivery. Required requests, job polling and origin cache writes stay with the caller. */
export interface JobUiSink {
 status(write:()=>void):void;
 busy(write:()=>void):void;
 render(write:()=>void):void;
 poll(schedule:()=>void):void;
}

export interface ScopedJobUiSink extends JobUiSink {
 transient(key:string,write:()=>void,clear:()=>void):void;
 outcome(key:string,write:()=>void,clear:()=>void):void;
 clearOutcome(key:string):void;
 projectBusy(key:string,value:boolean,write:(value:boolean)=>void):void;
}

const writeJobUi=(write:()=>void):void=>write();

const showJobStatus=(_key:string,write:()=>void):void=>write();

export const directJobUiSink:ScopedJobUiSink={
 status:writeJobUi,busy:writeJobUi,render:writeJobUi,poll:writeJobUi,
 transient:showJobStatus,outcome:showJobStatus,clearOutcome:()=>{},
 projectBusy:(_key,value,write)=>write(value),
};

type JobStatusWrite={write:()=>void;clear:()=>void};

type JobBusyWrite=(value:boolean)=>void;

type JobBusyState<S>={active:Map<S,JobBusyWrite>;painted?:JobBusyWrite};

/** Call leave before switching sides, then enter after hydrating the newly selected side. */
export function createJobUiState<S>(selected:()=>S,trackOutcome?:(key:string,write:()=>void)=>void) {
 const outcomes=new Map<S,Map<string,JobStatusWrite>>();
 const displayed=new Map<string,{side:S;clear:()=>void}>();
 const busyByKey=new Map<string,JobBusyState<S>>();

 function showStatus(side:S,key:string,{write,clear}:JobStatusWrite):void {
  displayed.set(key,{side,clear});
  write();
 }

 function clearDisplayed(side:S,key:string):void {
  const current=displayed.get(key);
  if(!current||current.side!==side)return;
  displayed.delete(key);
  current.clear();
 }

 const state={
  sink(side:S):ScopedJobUiSink {
   const emit=(write:()=>void):void=>{if(selected()===side)write();};
   return {
    status:emit,busy:emit,render:emit,poll:emit,
    transient:(key,write,clear)=>state.transient(side,key,write,clear),
    outcome:(key,write,clear)=>state.outcome(side,key,write,clear),
    clearOutcome:key=>state.clearOutcome(side,key),
    projectBusy:(key,value,write)=>state.busy(side,key,value,write),
   };
  },
  transient(side:S,key:string,write:()=>void,clear:()=>void):void {
   if(selected()===side)showStatus(side,key,{write,clear});
  },
  outcome(side:S,key:string,write:()=>void,clear:()=>void):void {
   let sideOutcomes=outcomes.get(side);
   if(!sideOutcomes)outcomes.set(side,sideOutcomes=new Map());
   const terminal={write:trackOutcome?()=>trackOutcome(key,write):write,clear};
   sideOutcomes.set(key,terminal);
   if(selected()===side)showStatus(side,key,terminal);
  },
  clearOutcome(side:S,key:string):void {
   outcomes.get(side)?.delete(key);
   if(selected()===side)clearDisplayed(side,key);
  },
  busy(side:S,key:string,value:boolean,write:JobBusyWrite):void {
   let state=busyByKey.get(key);
   if(value){
    if(!state)busyByKey.set(key,state={active:new Map()});
    state.active.set(side,write);
   }else if(!state||!state.active.delete(side))return;
   const visible=selected()===side;
   if(visible)state.painted=value?write:undefined;
   if(!state.active.size&&!state.painted)busyByKey.delete(key);
   if(visible)write(value);
  },
  leave(side:S):void {
   for(const key of displayed.keys())clearDisplayed(side,key);
  },
  enter(side:S):void {
   if(selected()!==side)return;
   for(const [key,state] of busyByKey){
    const active=state.active.get(side);
    const write=active??state.painted??state.active.values().next().value;
    state.painted=active;
    // Once the last lease and its true paint are gone, hydration owns the control again.
    if(!state.active.size)busyByKey.delete(key);
    write?.(!!active);
   }
   const sideOutcomes=outcomes.get(side);
   if(sideOutcomes)for(const [key,terminal] of sideOutcomes)showStatus(side,key,terminal);
  },
 };
 return state;
}
