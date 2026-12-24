/** Review #1347. Run with `bun tests/job-inspector-drawer-browser.ts`. */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {scriptedJobWindowFixture} from './helpers/job-window-fixture.ts';
import {clickPartsViewControl as click} from './helpers/parts-view-shots.ts';
import {launchCdpSession, type InputCdpSession} from './parts-explorer-browser.ts';

const viewport = {width: 1440, height: 600, dpr: 1};

interface DrawerReadback {
  window: {width: number; height: number; dpr: number};
  drawerOpen: boolean;
  openDrawerIds: string[];
  bodyParentId: string | null;
  separatorHidden: HTMLElement['hidden'];
  inspectorCollapsed: string | null;
  headingHeight: number;
  modePressed: string | null;
  playbackHidden: HTMLElement['hidden'];
  rigHidden: HTMLElement['hidden'];
  selectedBlockTab: string | null;
  playbackVisibleInDrawer: boolean;
  stageHitId: string | null;
}

async function waitFor(page: InputCdpSession, expression: string, label: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await page.evaluate<boolean>(expression)) return;
    await Bun.sleep(25);
  }
  const notice = await page.evaluate<string>(`document.querySelector('#review-message')?.textContent ?? ''`);
  throw new Error(`JOB_INSPECTOR_DRAWER_WAIT ${label}: ${notice}`);
}

async function readDrawerState(): Promise<DrawerReadback> {
  await document.fonts.ready;
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const drawer = document.querySelector<HTMLDialogElement>('#workspace-drawer-inspectorHeight')!;
  const body = document.querySelector<HTMLElement>('.inspector-body')!;
  const separator = document.querySelector<HTMLElement>('.workspace-inspectorHeight')!;
  const inspector = document.getElementById('workspace-inspector')!;
  const heading = document.querySelector<HTMLElement>('.inspector-heading')!;
  const playback = document.getElementById('inspector-playback')!;
  const rig = document.getElementById('inspector-rig')!;
  const row = document.querySelector<HTMLElement>('.workspace-bottom-tabs > .block-row:not([hidden])');
  const selectedTab = row?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  const stage = document.getElementById('rig-viewport')!;
  const rect = stage.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return {
    window: {width: innerWidth, height: innerHeight, dpr: devicePixelRatio},
    drawerOpen: drawer.open,
    openDrawerIds: [...document.querySelectorAll<HTMLDialogElement>('dialog.workspace-drawer[open]')].map(node => node.id),
    bodyParentId: body.parentElement?.id ?? null,
    separatorHidden: separator.hidden,
    inspectorCollapsed: inspector.dataset.collapsed ?? null,
    headingHeight: heading.getBoundingClientRect().height,
    modePressed: document.querySelector<HTMLElement>('[data-mode][aria-pressed="true"]')?.dataset.mode ?? null,
    playbackHidden: playback.hidden,
    rigHidden: rig.hidden,
    selectedBlockTab: selectedTab?.dataset.blockTarget ?? null,
    playbackVisibleInDrawer: drawer.contains(playback) && playback.checkVisibility() && playback.getBoundingClientRect().height > 0,
    stageHitId: hit?.id ?? null,
  };
}

const outIndex = Bun.argv.indexOf('--out');
const outDir = outIndex >= 0 && Bun.argv[outIndex + 1] ? resolve(Bun.argv[outIndex + 1]!) : null;
if (outDir) await mkdir(outDir, {recursive: true});

const scratch = await mkdtemp(join(tmpdir(), 'review-1347-'));
let fixture: Awaited<ReturnType<typeof scriptedJobWindowFixture>> | undefined;
let browser: InputCdpSession | undefined;
try {
  fixture = await scriptedJobWindowFixture({scratchParent: scratch});
  const publication = await fixture.publish('direction');
  const url = new URL(fixture.host.ownerUrl);
  url.searchParams.set('lang', 'en');

  const page = browser = await launchCdpSession(join(scratch, 'profile'), {sendDeadlineMs: 10_000});
  await page.setViewport(viewport.width, viewport.height, viewport.dpr);
  await page.goto(url.href, 'en');
  await waitFor(page, `document.body.dataset.ready === 'true' && !document.body.inert &&
    !!document.querySelector('#direction-panel:not([hidden])') &&
    !!document.querySelector('#send-comments:not([hidden])') &&
    !!document.querySelector('#rig-root canvas') &&
    document.getElementById('message')?.textContent === ${JSON.stringify(publication.label)}`, 'direction job load');

  const initial = await page.evaluate<DrawerReadback>(`(${readDrawerState})()`);
  console.log('JOB_INSPECTOR_DRAWER_LOAD', JSON.stringify(initial));
  if (outDir) await writeFile(join(outDir, 'observations.json'), JSON.stringify({initial}, null, 2) + '\n');

  assert.deepEqual(initial.window, viewport);
  assert.equal(initial.bodyParentId, 'workspace-drawer-inspectorHeight', 'inspector is in drawer mode');
  assert.equal(initial.separatorHidden, true, 'docked resize separator is hidden in drawer mode');
  assert.equal(initial.inspectorCollapsed, 'true', 'bottom bar keeps compact heading in drawer mode');
  assert.ok(initial.headingHeight > 0, 'compact bottom heading remains visible');
  assert.equal(initial.modePressed, 'playback', 'Playback mode tab is selected on load');
  assert.equal(initial.playbackHidden, false, 'Playback inspector panel is active');
  assert.equal(initial.rigHidden, true, 'Setup inspector panel stays hidden');
  assert.equal(initial.selectedBlockTab, 'animation-dock', 'Playback Timeline block tab is selected');
  assert.equal(initial.drawerOpen, false, 'inspector drawer dialog must not open on load');
  assert.deepEqual(initial.openDrawerIds, [], 'no workspace drawer dialog is open on load');
  assert.equal(initial.stageHitId, 'rig-viewport', 'main rig viewport is visible and unobstructed');

  await click(page, '[data-mode="playback"]');
  const opened = await page.evaluate<DrawerReadback>(`(${readDrawerState})()`);
  console.log('JOB_INSPECTOR_DRAWER_OPENED', JSON.stringify(opened));
  if (outDir) await writeFile(join(outDir, 'observations.json'), JSON.stringify({initial, opened}, null, 2) + '\n');

  assert.equal(opened.drawerOpen, true, 'clicking the Playback mode trigger opens the inspector drawer');
  assert.deepEqual(opened.openDrawerIds, ['workspace-drawer-inspectorHeight']);
  assert.equal(opened.playbackVisibleInDrawer, true, 'Playback inspector body is visible inside the open drawer');
} finally {
  try {
    await browser?.close();
  } finally {
    try {
      await fixture?.close();
    } finally {
      await rm(scratch, {recursive: true, force: true});
    }
  }
}
