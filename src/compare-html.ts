import {expandViewportPair} from '../web/viewport-pair.ts';
import {compareWorkspaceMarkup} from '../web/compare-markup.ts';
import {rigWorkspaceMarkup} from './rig-workspace-markup.ts';
export const legacyCompareLayerControlsMarkup = "<fieldset id=\"layer-controls\"><legend>Rig layers</legend><label><input id=\"layer-images\" type=\"checkbox\" checked disabled>Images</label><label><input id=\"layer-mesh\" type=\"checkbox\" disabled>Mesh edges</label><label><input id=\"layer-bones\" type=\"checkbox\" disabled>Bone points</label></fieldset>";
export const legacyCompareHeaderContent = {"modeSwitch": "<div class=\"mode-switch\" role=\"group\" aria-label=\"Mode\"><button type=\"button\" data-mode=\"rig\" aria-pressed=\"false\">Setup</button><button type=\"button\" data-mode=\"playback\" aria-pressed=\"false\">Animate</button><button type=\"button\" data-mode=\"compare\" aria-pressed=\"true\">Compare</button></div>", "buildPicker": "<div id=\"mode-build-picker\" class=\"mode-build-picker\" role=\"group\" aria-label=\"Picked build for Setup and Animate\" hidden><span class=\"eyebrow\">Editing</span><button type=\"button\" data-build-side=\"a\" aria-pressed=\"true\">Build A</button><button type=\"button\" data-build-side=\"b\" aria-pressed=\"false\">Build B</button><span id=\"picked-build-label\" class=\"picked-build-label\" role=\"status\" aria-live=\"polite\">Build A</span></div>", "actions": "<div class=\"actions\"><span id=\"save-state\" class=\"hint\">Loading…</span><button id=\"export-json\">Feedback JSON</button><button id=\"export-markdown\">Issue Markdown</button><button id=\"submit\" class=\"primary\" disabled>Send comments</button></div>"};

export interface SharedWorkspaceMarkup {
  stageBars: string;
  stageHandles: string;
  appliedRecords: string;
  setupBlockRow: string;
  setupPanels: string;
  animateBlockRow: string;
  transportStrips: string;
  animatePanels: string;
}

const REGIONS: readonly {
  key: keyof SharedWorkspaceMarkup;
  placeholder: string;
  start: string;
  end: string;
  compareEnd: string;
}[] = [
  {
    key: 'stageBars',
    placeholder: '<!-- shared:stage-bars -->',
    start: '<div id="chest-editor-bar"',
    end: '<div id="stage-layout"',
    compareEnd: '<div id="stage-layout"',
  },
  {
    key: 'stageHandles',
    placeholder: '<!-- shared:stage-handles -->',
    start: '<div id="idle-handles"',
    end: '<div id="rig-empty"',
    compareEnd: '<p id="a-empty"',
  },
  {
    key: 'appliedRecords',
    placeholder: '<!-- shared:applied-records -->',
    start: '<section id="applied-records"',
    end: '<section id="inspector-rig"',
    compareEnd: '<section id="inspector-view"',
  },
  {
    key: 'setupBlockRow',
    placeholder: '<!-- shared:setup-block-row -->',
    start: '<nav class="block-row" role="tablist" aria-label="Setup blocks">',
    end: '<section id="selected-part"',
    compareEnd: '<section id="selected-part"',
  },
  {
    key: 'setupPanels',
    placeholder: '<!-- shared:setup-panels -->',
    start: '<section id="modeling-tools"',
    end: '</section><section id="inspector-playback"',
    compareEnd: '</section><section id="inspector-playback"',
  },
  {
    key: 'animateBlockRow',
    placeholder: '<!-- shared:animate-block-row -->',
    start: '<nav class="block-row" role="tablist" aria-label="Animate blocks">',
    end: '<div id="animation-dock"',
    compareEnd: '<div id="animation-dock"',
  },
  {
    key: 'transportStrips',
    placeholder: '<!-- shared:transport-strips -->',
    start: '<div id="reading-ticks"',
    end: '</section><section id="frame-controls"',
    compareEnd: '</section><section id="animation-inspection"',
  },
  {
    key: 'animatePanels',
    placeholder: '<!-- shared:animate-panels -->',
    start: '<section id="motion-tools"',
    end: '</section></div></section></main>',
    compareEnd: '</section><section id="inspector-feedback"',
  },
];

function sliceRegion(html: string, start: string, end: string, label: string): string {
  const a = html.indexOf(start);
  if (a < 0) throw new Error(`COMPARE_SHARED_MARKUP_MISSING: ${label} start landmark not found (${start})`);
  const b = html.indexOf(end, a);
  if (b < a) throw new Error(`COMPARE_SHARED_MARKUP_MISSING: ${label} end landmark not found (${end})`);
  return html.slice(a, b);
}

export function extractSharedWorkspaceMarkup(content: string = rigWorkspaceMarkup): SharedWorkspaceMarkup {
  content=expandViewportPair(content);
  const out = {} as Record<keyof SharedWorkspaceMarkup, string>;
  for (const r of REGIONS) out[r.key] = sliceRegion(content, r.start, r.end, r.key);
  return out;
}

function assertNoDuplicateIds(html: string, label = 'Compare markup'): void {
  const seen = new Set<string>();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    const id = m[1]!;
    if (seen.has(id)) throw new Error(`COMPARE_DUPLICATE_ID: duplicate id="${id}" in ${label}`);
    seen.add(id);
  }
}

export function assertSharedCompareMarkup(compareHtml: string, content: string = rigWorkspaceMarkup): void {
  const shared = extractSharedWorkspaceMarkup(content);
  for (const r of REGIONS) {
    const piece = shared[r.key].trim();
    let actual: string;
    try {
      actual = sliceRegion(compareHtml, r.start, r.compareEnd, r.key).trim();
    } catch {
      throw new Error(`COMPARE_SHARED_MARKUP_DRIFT: ${r.key} in compare markup differs from canonical workspace content`);
    }
    if (actual !== piece) {
      throw new Error(`COMPARE_SHARED_MARKUP_DRIFT: ${r.key} in compare markup differs from canonical workspace content`);
    }
  }
  assertNoDuplicateIds(compareHtml, 'rendered compare HTML');
}

export function renderCompareHtml(compareTemplate: string = compareWorkspaceMarkup, content: string = rigWorkspaceMarkup): string {
  const shared = extractSharedWorkspaceMarkup(content);
  let out = compareTemplate;
  for (const r of REGIONS) {
    if (!out.includes(r.placeholder)) {
      throw new Error(`COMPARE_SHARED_MARKUP_MISSING: placeholder ${r.placeholder} missing in Compare markup`);
    }
    out = out.replace(r.placeholder, shared[r.key]);
  }
  if (out.includes('<!-- shared:')) {
    throw new Error('COMPARE_SHARED_MARKUP_MISSING: unreplaced shared placeholder in Compare markup');
  }
  assertSharedCompareMarkup(out, content);
  return out;
}
