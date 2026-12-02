/** Test-bundle instrumentation stays inside the existing per-publication mount closure. */
export function instrumentRigMount(source:string, probe:string):string {
 const anchor=/return \{dispose:disposeScreen(?:,[^}\n]*)?\};/g;
 if([...source.matchAll(anchor)].length!==1)throw Error('RIG_MOUNT_PROBE_ANCHOR');
 return source.replace(anchor,statement=>probe+'\n'+statement);
}
