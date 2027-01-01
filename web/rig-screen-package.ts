import type {RigScreenPorts} from './rig-screen-ports.ts';
import {createPreviousBuildView} from './previous-build-view.ts';
import {inspectionViewSwitch} from './view-controls.ts';

type PreviousBuildPorts = Pick<RigScreenPorts,
  'data'|'access'|'assetUrl'|'screenUrl'|'el'|'lifecycle'|'stageLoadInputs'|
  'viewDisposers'|'controls'|'chooseInspectionView'>;

export function mountRigPackagePreviousBuild(live: PreviousBuildPorts): ReturnType<typeof createPreviousBuildView>|null {
  const previous = live.data.manifest?.previousBuild;
  if (!previous) return null;
  const {assetsBase} = live.data;
  const base = assetsBase === '/assets/' ? live.access.route(assetsBase) : assetsBase;
  const {signal} = live.lifecycle;
  const view = createPreviousBuildView(previous, {
    el:live.el, signal,
    url:path=>new URL(live.assetUrl(path,base),live.screenUrl.href).href,
    modelFetch:(url,hash)=>live.stageLoadInputs(url,hash,signal).fetch,
  });
  live.viewDisposers.push(view.dispose,live.controls.replaceViewSwitch(inspectionViewSwitch(live.chooseInspectionView,true,true)));
  return view;
}

type PackageChromePorts = Pick<RigScreenPorts,'data'|'el'|'select'|'option'|'text'|'assetUrl'|'setScreenTitle'>;

/** Populate the shared shell with the opened package's manifest. */
export function renderRigPackageChrome({data,el,select,option,text,assetUrl,setScreenTitle}: PackageChromePorts): void {
  const {title, revision, references, checkpoints, authoring} = data.manifest;
  text('package-title', title);
  text('revision', revision);
  setScreenTitle(`${title} · rig review`);
  text('source-hash', `source ${data.sourceHash.slice(0, 12)}`);

  const referenceSelect = select('reference-select');
  referenceSelect.replaceChildren();
  for (const reference of references) referenceSelect.append(option(reference.id, `${reference.label} · ${reference.type}`));
  for (const reference of references.filter(item=>item.type==='video')) select('strip-reference').append(option(reference.id,reference.label));
  if (!references.length) {
    referenceSelect.append(option('', 'No references supplied'));
    referenceSelect.disabled = true;
  }

  el<HTMLDetailsElement>('package-context').open = checkpoints.length > 0 || references.length > 0;
  const sourceFiles = el('source-files');
  for (const file of authoring) {
    const link = document.createElement('a');
    link.href = assetUrl(file.path);
    link.textContent = file.label;
    link.className = 'source-link';
    link.target = '_blank';
    link.rel = 'noopener';
    sourceFiles.append(link);
  }
  if (!authoring.length) sourceFiles.textContent = 'No source files supplied';
  sourceFiles.parentElement!.hidden = !authoring.length;
}
