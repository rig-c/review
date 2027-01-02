import {panelMake} from './view-controls.ts';
import {mountStatusBar} from './workspace-ui.ts';

/** Mount the shared status bar footer into the rig workspace shell and wire its ARIA roles. */
export function mountMainStatusBar(
  app: HTMLElement,
  el: <T extends HTMLElement = HTMLElement>(id: string) => T,
  paired: boolean,
): ReturnType<typeof mountStatusBar> {
  const rigStatusBar=mountStatusBar({
   ...(paired?{container:'div' as const}:{}),
   message:'Loading local review package…',
   readouts:[
    panelMake('span',{id:'player-state',className:'subtle',textContent:'No rig supplied'}),
    panelMake('span',{id:'layout-state',className:'subtle',textContent:'Loading inputs…'}),
    panelMake('span',{id:'renderer-state',className:'subtle',title:'DOM images for rigid parts; WebGL meshes when available, Canvas2D fallback.',textContent:'Not rendered'}),
    panelMake('span',{id:'layer-state',className:'hint',textContent:'No rig supplied'}),
    panelMake('span',{id:'idle-state',className:'hint',textContent:'Idle preview unavailable'}),
    panelMake('span',{id:'control-state',className:'hint'}),
    panelMake('div',{className:'draft-notice'},panelMake('span',{id:'draft-state'}),panelMake('div',{id:'draft-recovery'})),
   ],
   source:panelMake('div',{className:'status-source'},
    panelMake('details',{className:'view-region'},panelMake('summary',{},'View region'),
     panelMake('div',{className:'view-region-body'},
      panelMake('span',{className:'hint',textContent:'Numeric source region · opening this link restores a paused inspection'}),
      panelMake('pre',{id:'view-coordinates',className:'numeric-view'}),
      panelMake('p',{className:'hint',textContent:'Sync cameras links fit-relative zoom and viewport-relative pan across visible panes. Turn it off to inspect each pane independently. Toolbar zoom and Fit use the last active pane. Hold Space while dragging a video to pan without taking over its native controls.'}))),
    panelMake('span',{id:'source-hash',className:'subtle'})),
  });
  app.querySelector<HTMLElement>('[data-workspace-status]')!.replaceWith(rigStatusBar.footer);
  for(const id of ['layout-state','idle-state','control-state','draft-state'])el(id).setAttribute('role','status');
  el('layout-state').setAttribute('aria-label','Effective layout');el('renderer-state').setAttribute('aria-label','Last draw backend');el('draft-state').setAttribute('aria-live','polite');el('view-coordinates').setAttribute('aria-label','Current numeric inspection region');
  return rigStatusBar;
}
