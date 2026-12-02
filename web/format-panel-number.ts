export const shown=(value:number|undefined)=>value===undefined?'—':String(Number(value.toPrecision(6)));
