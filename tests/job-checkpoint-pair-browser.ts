/** Ordinary Nova acceptance for Review #716, using public synthetic PNGs and real retained jobs.
 * main: bun tests/job-checkpoint-pair-browser.ts --baseline --out <baseline-dir>
 * head: bun tests/job-checkpoint-pair-browser.ts --compare <baseline-dir>/observations.json --out <head-dir>
 * #1258: run this same harness and helper files on both product revisions with --view-switch --out <run-dir>.
 * Add --view-switch-captures for separate owner-look replays at 1024×768 and 1440×900.
 */
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {launchCdpSession, type InputCdpSession} from './parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './helpers/parts-view-shots.ts';
import {type ViewObservation, bindCommand, showFixture, observe, capture, pairView, alignment} from './helpers/job-checkpoint-pair-view.ts';
import {checkpointSwitchBinding, checkpointViewSwitch} from './helpers/job-checkpoint-pair-switch.ts';
import {recordPairSelection, recordPairWithoutAsk, checkpointViewportControls, checkpointAskRefusalKeepsScreen} from './helpers/job-checkpoint-pair-selection.ts';
import {routes, type Variant, languages, openFixture, catalogs} from './helpers/job-checkpoint-pair-fixture.ts';
import {historicalReference, verifyPackageTilePinReplay, runRecordPair, runOutsidePairControl} from './helpers/job-checkpoint-pair-comments.ts';

function arg(name: string) {
    const position = Bun.argv.indexOf(name);
    if (position < 0) return undefined;
    const value = Bun.argv[position + 1];
    assert.ok(value && !value.startsWith('--'), name + ' requires a path');
    return value;
}

async function run() {
    const baseline = Bun.argv.includes('--baseline');
    const recordNoAskOnly = Bun.argv.includes('--record-no-ask');
    const viewSwitchCaptures = Bun.argv.includes('--view-switch-captures');
    const viewSwitchOnly = viewSwitchCaptures || Bun.argv.includes('--view-switch');
    const comparisonPath = arg('--compare');
    const output = resolve(arg('--out') ?? (viewSwitchOnly ? 'artifacts/1258' : baseline ? 'artifacts/716-baseline' : 'artifacts/716'));
    const captures = join(output, 'owner-look');
    await mkdir(captures, {recursive: true});
    const comparison = comparisonPath ? JSON.parse(await readFile(comparisonPath, 'utf8')) as {
        noPair: Record<string, ViewObservation>;
    } : null;
    const scratch = await mkdtemp(join(tmpdir(), 'review-716-browser-'));
    const results = {baseline, noPair: {} as Record<string, ViewObservation>, cases: {} as Record<string, unknown>};
    const replayFailures: string[] = [];
    const readyEvents = new EventTarget();
    let page: InputCdpSession | undefined;
    let active = '';
    try {
        page = await launchCdpSession(join(scratch, 'profile'), {sendDeadlineMs: 15_000, onEvent: async (event, send) => {
            if (event.sessionId) bindCommand(send);
            if (event.method === 'Runtime.bindingCalled' && event.params?.name === checkpointSwitchBinding)
                readyEvents.dispatchEvent(new Event(checkpointSwitchBinding));
            if (event.method !== 'Page.javascriptDialogOpening') return;
            assert.equal(event.params?.type, 'beforeunload', 'only departure with unsent test pins is allowed');
            await send('Page.handleJavaScriptDialog', {accept: true});
        }});
        if (Bun.argv.includes('--pair-selection') || Bun.argv.includes('--pair-selection-baseline')) {
            active = 'record-pair-selection';
            results.cases.recordPairSelection = await recordPairSelection(page, scratch, captures,
                Bun.argv.includes('--pair-selection-baseline'));
            await writeFile(join(output, 'observations.json'), JSON.stringify(results, null, 2) + '\n');
            return;
        }
        if (viewSwitchOnly) {
            active = 'checkpoint-view-switch';
            await checkpointViewSwitch(page, readyEvents, scratch, output, viewSwitchCaptures ? captures : undefined);
            return;
        }
        await page.setViewport(1440, 900);
        if (!baseline) {
            active = 'record-pair-no-ask';
            const noAskScratch = await mkdtemp(join(scratch, 'record-no-ask-'));
            try {
                results.cases.recordPairNoAsk = await recordPairWithoutAsk(page, noAskScratch, captures);
            } finally {
                await rm(noAskScratch, {recursive: true, force: true});
            }
            if (recordNoAskOnly) {
                await writeFile(join(output, 'observations.json'), JSON.stringify(results, null, 2) + '\n');
                return;
            }
            active = 'checkpoint-viewport-controls';
            const viewportScratch = await mkdtemp(join(scratch, 'viewport-controls-'));
            try {
                await checkpointViewportControls(page, viewportScratch);
            } finally {
                await rm(viewportScratch, {recursive: true, force: true});
            }
        }
        if (Bun.argv.includes('--viewport-controls')) return;
        for (const route of routes) {
            // #1229 owner ruling 11-25: deleted package-*-size-mismatch because packages no longer mount the checkpoint tile pair view;
            // plan-*-size-mismatch covers the pair Difference alignment refusal on records.
            const variants: Variant[] = baseline || route === 'package' ? ['no-pair', 'pair'] : ['no-pair', 'pair', 'size-mismatch'];
            for (const variant of variants) {
                for (const language of languages) {
                    active = route + '-' + language + '-' + variant;
                    const fixture = await openFixture(scratch, route, variant, language);
                    try {
                        const key = route + '-' + language;
                        let casePassed = true;
                        await showFixture(page, fixture, language);
                        if (baseline || variant === 'no-pair') {
                            const view = await observe(page, fixture.evidence, language);
                            assert.equal(view.language, language);
                            if (variant === 'no-pair') {
                                results.noPair[key] = view;
                                if (comparison) {
                                    const prior = comparison.noPair[key]!;
                                    const expected = route === 'plan' ? {...prior, controls: prior.controls.map(control => ({...control, disabled: true}))} : prior;
                                    assert.deepEqual(view, expected, active + ' matches baseline with the record viewport availability change');
                                }
                            }
                            assert.equal(view.tiles.length, 0, active + ' evidence tiles drawn');
                            assert.equal(view.differenceCanvases, 0, active + ' Difference canvases');
                            assert.equal(view.differenceEnabled, false, active + ' Difference enabled');
                            results.cases[active] = view;
                            await capture(page, captures, route + '-' + variant + '-' + language);
                            console.log('CHECKPOINT_PAIR_COUNTS ' + JSON.stringify({case: active, tiles: view.tiles.length,
                                canvases: view.differenceCanvases, differenceEnabled: view.differenceEnabled}));
                            if (!baseline && variant === 'no-pair' && route === 'package' && language === 'en')
                                results.cases.historicalManifestReference = await historicalReference(page, fixture);
                        } else if (variant === 'pair' && route === 'package') {
                            // #1229 owner ruling 11-25: converted package-*-pair from mounting the removed tile pair view to verifying
                            // the package keeps its old rig/reference screen while retaining tile-bound pin labels and pin replay.
                            const view = await observe(page, fixture.evidence, language);
                            assert.equal(view.language, language);
                            assert.equal(view.tiles.length, 0, active + ' package does not mount checkpoint pair tiles');
                            assert.equal(view.differenceCanvases, 0, active + ' package has no tile Difference canvas');
                            assert.deepEqual(view.menu.map(option => option.id), ['compare', 'reference', 'rig', 'difference'],
                                active + ' package keeps its standard view switch without pair entries');
                            await capture(page, captures, route + '-pair-removed-' + language);
                            console.log('CHECKPOINT_PAIR_COUNTS ' + JSON.stringify({case: active, tiles: view.tiles.length,
                                canvases: view.differenceCanvases, differenceEnabled: view.differenceEnabled}));
                            const tileReplay = language === 'en' ? await verifyPackageTilePinReplay(page, fixture) : undefined;
                            results.cases[active] = {view, ...(tileReplay ? {tileReplay} : {})};
                        } else if (variant === 'pair') {
                            const result = await runRecordPair(page, fixture, language, captures);
                            results.cases[active] = result;
                            console.log('CHECKPOINT_PAIR_COUNTS ' + JSON.stringify({case: active, ...result.counts}));
                            const replay = result.postSubmitReplay;
                            console.log('CHECKPOINT_PAIR_POST_SUBMIT ' + JSON.stringify({case: active, submittedAct: result.submittedAct, ...replay}));
                            const failedPins = replay.pins.filter(pin => pin.error).map(pin => active + '/' + pin.mode);
                            if (replay.releaseError) replayFailures.push(active + '/release');
                            replayFailures.push(...failedPins);
                            casePassed = replay.released && failedPins.length === 0;
                        } else {
                            const view = await pairView(page, fixture, language, 'after', false);
                            const difference = view.menu.find(option => option.id === 'difference');
                            assert.equal(difference?.reason, catalogs[language][alignment], active + ' names existing size refusal');
                            await click(page, '#view-menu summary');
                            await capture(page, captures, route + '-size-mismatch-' + language);
                            results.cases[active] = view;
                        }
                        if (casePassed) console.log('CHECKPOINT_PAIR_PASS ' + active);
                        await page.goto('about:blank');
                    } finally {
                        await fixture.close();
                    }
                }
            }
        }
        active = 'post-submit-replay';
        if (replayFailures.length) throw new Error('CHECKPOINT_PAIR_POST_SUBMIT_REPLAY ' + replayFailures.join(', '));
        if (!baseline) {
            active = 'outside-pair-control';
            results.cases.outsidePair = await runOutsidePairControl(page, scratch);
            active = 'refused-checkpoint-ask-screen';
            results.cases.refusedCheckpointAskScreen = await checkpointAskRefusalKeepsScreen(page, scratch);
            active = 'record-pair-selection';
            results.cases.recordPairSelection = await recordPairSelection(page, scratch, captures, false);
            active = 'checkpoint-view-switch';
            results.cases.checkpointViewSwitch = await checkpointViewSwitch(page, readyEvents, scratch, output);
        }
        await writeFile(join(output, 'observations.json'), JSON.stringify(results, null, 2) + '\n');
    } catch (error) {
        const detail = String(error).replace(/#cap=[^\s"']+/g, '#cap=<redacted>');
        await writeFile(join(output, 'failure.json'), JSON.stringify({active, detail, ...results}, null, 2) + '\n');
        if (page && active !== 'post-submit-replay')
            await page.screenshot().then(png => writeFile(join(output, 'failure.png'), png)).catch(() => {});
        throw new Error(detail);
    } finally {
        try {await page?.close();}
        finally {await rm(scratch, {recursive: true, force: true});}
    }
}

if (import.meta.main) await run();
