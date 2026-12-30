import assert from 'node:assert/strict';
import {type InputCdpSession} from '../parts-explorer-browser.ts';
import {clickPartsViewControl as click} from './parts-view-shots.ts';
import {recordViewportControls} from './record-viewport-controls.ts';
import {languages, openFixture, checkpointId, secondCheckpointId, catalogs, routes} from './job-checkpoint-pair-fixture.ts';
import {showFixture, pairView, capture, chooseView, waitFor, differenceBytes, startCapture, placePin, verifyReplay, alignment, command, inspectionErrors, observe, composer} from './job-checkpoint-pair-view.ts';
import {submitPairComments} from './job-checkpoint-pair-comments.ts';

/** #1253 uses the same sealed fixtures on the base and the candidate at the owner's viewport size. */
export async function recordPairSelection(page: InputCdpSession, scratch: string, captures: string, baseline: boolean) {
    const size = [1280, 800] as const;
    const pairId = (id: string) => 'checkpoint-pair-' + id;
    const menuHtml = () => page.evaluate<string>(`document.querySelector('#view-menu').outerHTML`);
    const observations: Record<string, {singleMenu: string; twoPairMenu: string; pairTwoMenu?: string}> = {};
    await page.setViewport(...size);
    for (const language of languages) {
        const single = await openFixture(scratch, 'plan', 'pair', language);
        let singleMenu: string;
        try {
            await showFixture(page, single, language);
            await pairView(page, single, language, 'after');
            await click(page, '#view-menu summary');
            await capture(page, captures, 'single-pair-' + language, [...size]);
            singleMenu = await menuHtml();
        } finally {
            await page.goto('about:blank');
            await single.close();
        }
        const multi = await openFixture(scratch, 'plan', 'two-pairs', language);
        try {
            const evidence = multi.secondEvidence;
            assert.ok(evidence);
            const first = pairId(checkpointId), second = pairId(secondCheckpointId);
            await showFixture(page, multi, language);
            assert.equal(await page.evaluate<number>(`document.querySelectorAll('form[data-job-ask]').length`), 0);
            const opening = await pairView(page, multi, language, 'after', true, 6_000, baseline ? undefined : first);
            await click(page, '#view-menu summary');
            await capture(page, captures, 'two-pairs-' + language, [...size]);
            const twoPairMenu = await menuHtml();
            observations[language] = {singleMenu, twoPairMenu};
            if (baseline) {
                assert.equal(twoPairMenu, singleMenu, 'the base does not expose the second pair');
            } else {
                const labels = language === 'en' ? ['Pair 1', 'Pair 2'] : ['쌍 1', '쌍 2'];
                assert.deepEqual(opening.menu.slice(4).map(({id, text}) => [id, text]),
                    [[first, labels[0] + ' · ' + checkpointId], [second, labels[1] + ' · ' + secondCheckpointId]]);
                assert.ok(await page.evaluate<boolean>(`(() => {
                    const separators = document.querySelectorAll('#view-menu [role="separator"]');
                    return separators.length === 1 && separators[0].getBoundingClientRect().width >=
                        document.querySelector('#view-menu [data-view]').getBoundingClientRect().width;
                })()`), 'one visible full-width separator');
                for (const mode of ['after', 'compare', 'before', 'difference'] as const) {
                    // Hold pair one's fetch until pair two paints to prove the choice carries the pending mode.
                    if (mode === 'difference') await page.evaluate(`(() => {
                        const original = window.fetch;
                        const gate = new Promise(resolve => {window.releaseFirstPairDifference = resolve;});
                        window.fetch = async (input, init) => {
                            if (String(input).endsWith('/checkpoint-evidence/${checkpointId}/difference')) {
                                window.fetch = original;
                                document.body.dataset.firstPairDifferencePending = 'true';
                                await gate;
                            }
                            return original.call(window, input, init);
                        };
                    })()`);
                    try {
                        await chooseView(page, mode);
                        if (mode === 'difference') await waitFor(language + ' first pair Difference requested', () =>
                            page.evaluate<boolean>(`document.body.dataset.firstPairDifferencePending === 'true'`));
                        await chooseView(page, second);
                        await pairView(page, {evidence}, language, mode, true, 6_000, second);
                    } finally {
                        if (mode === 'difference') await page.evaluate('window.releaseFirstPairDifference()');
                    }
                    if (mode === 'after') {
                        await click(page, '#view-menu summary');
                        await capture(page, captures, 'pair-two-' + language, [...size]);
                        observations[language]!.pairTwoMenu = await menuHtml();
                    }
                    if (mode === 'difference') await differenceBytes(page, evidence);
                    await chooseView(page, first);
                    await pairView(page, multi, language, mode, true, 6_000, first);
                }
                await chooseView(page, second);
                await chooseView(page, 'after');
                await startCapture(page);
                const {id} = await placePin(page, 'Second pair pin', 'after', 0.5);
                await chooseView(page, first);
                await verifyReplay(page, id, 'Second pair pin');
                await pairView(page, {evidence}, language, 'after', true, 6_000, second);
            }
            console.log('1253_RECORD_PAIR_SELECTION_PASS ' + language + (baseline ? ' baseline' : ' candidate'));
        } finally {
            await page.goto('about:blank');
            await multi.close();
        }
        if (!baseline) {
            const mismatch = await openFixture(scratch, 'plan', 'two-pairs', language, true, 'size-mismatch');
            try {
                const evidence = mismatch.secondEvidence;
                assert.ok(evidence);
                await showFixture(page, mismatch, language);
                await chooseView(page, 'difference');
                await pairView(page, mismatch, language, 'difference', true, 6_000, pairId(checkpointId));
                await chooseView(page, pairId(secondCheckpointId));
                const view = await pairView(page, {evidence}, language, 'after', false, 6_000, pairId(secondCheckpointId));
                assert.equal(view.menu.find(option => option.id === 'difference')?.reason, catalogs[language][alignment]);
                console.log('1253_RECORD_PAIR_UNALIGNED_PASS ' + language);
            } finally {
                await page.goto('about:blank');
                await mismatch.close();
            }
        }
    }
    return observations;
}

/** #1229 fail-first case (owner ruling 11-25): a record publication with a declared pair and NO checkpoint ask
 * mounts and switches the pair view from the start. Fails on 8ee04367 where pair mounting required a pending ask. */
export async function recordPairWithoutAsk(page: InputCdpSession, scratch: string, captures: string) {
    const out: Record<string, unknown> = {};
    for (const language of languages) {
        const fixture = await openFixture(scratch, 'plan', 'pair', language, true);
        try {
            await showFixture(page, fixture, language, false);
            assert.equal(await page.evaluate<number>(`document.querySelectorAll('form[data-job-ask]').length`), 0,
                'record has no pending checkpoint ask');
            const after = await pairView(page, fixture, language, 'after', true, 6_000);
            await capture(page, captures, 'plan-no-ask-opening-' + language);
            await chooseView(page, 'compare');
            await pairView(page, fixture, language, 'compare');
            await chooseView(page, 'difference');
            await pairView(page, fixture, language, 'difference');
            const rgba = await differenceBytes(page, fixture.evidence);
            out[language] = {tiles: after.tiles.length, differenceSha256: rgba.sha256};
            console.log('1229_RECORD_PAIR_NO_ASK_PASS ' + language);
        } finally {
            await page.goto('about:blank');
            await fixture.close();
        }
    }
    return out;
}

export async function checkpointViewportControls(page: InputCdpSession, scratch: string) {
    for (const language of languages) {
        // #1128 empty record controls check uses no-pair, because under #1229 owner ruling 11-25 a declared pair is up from the start.
        const emptyFixture = await openFixture(scratch, 'plan', 'no-pair', language, true);
        try {
            await showFixture(page, emptyFixture, language, false);
            await waitFor('1128 empty record without pair', () => page.evaluate<boolean>(`document.body.dataset.ready === 'true' &&
                document.querySelector('#rig-empty')?.checkVisibility() && !!document.querySelector('#view-menu [data-view="compare"]')`));
            await recordViewportControls(page, command!, language, true);
        } finally {
            await page.goto('about:blank');
            await emptyFixture.close();
        }
        const fixture = await openFixture(scratch, 'plan', 'pair', language, true);
        try {
            const url = new URL(fixture.host.ownerUrl);
            url.searchParams.set('lang', language);
            await page.goto(url.href, language);
            // #1229: on a record, the first declared pair is up from the start with no checkpoint form;
            // a producer checkpoint ask refuses JOB_REQUEST_INVALID while shared viewport controls keep working.
            await pairView(page, fixture, language, 'after');
            await recordViewportControls(page, command!, language, false);
            const refused = await fixture.refuseAsk();
            assert.equal(refused.status, 400);
            assert.equal(refused.body.ok, false);
            assert.equal(refused.body.error.code, 'JOB_REQUEST_INVALID');
            assert.equal(refused.body.error.message, 'Unknown job verb: ask');
            await pairView(page, fixture, language, 'after');
            await recordViewportControls(page, command!, language, false);
            const scale = () => page.evaluate<number>("new DOMMatrix(getComputedStyle(document.querySelector('#reference-content')).transform).a");
            await click(page, '#fit');
            const fit = await scale();
            await click(page, '#native-one');
            assert.equal(await scale(), 1);
            await click(page, '#zoom-in');
            assert.ok(await scale() > 1);
            await click(page, '#zoom-out');
            assert.equal(await scale(), 1);
            await click(page, '#fit');
            assert.equal(await scale(), fit);
            await chooseView(page, 'before');
            await pairView(page, fixture, language, 'before');
            await recordViewportControls(page, command!, language, false);
            console.log('1128_CHECKPOINT_PASS ' + language);
        } finally {
            await page.goto('about:blank');
            await fixture.close();
        }
    }
}

/** #1225 / #1229 owner check: a producer that still sends a checkpoint ask receives JOB_REQUEST_INVALID,
 * and the browser page still renders the record pair or package rig screen plus Send comments without breaking. */
export async function checkpointAskRefusalKeepsScreen(page: InputCdpSession, scratch: string) {
    const out: Record<string, unknown> = {};
    for (const route of routes) {
        const fixture = await openFixture(scratch, route, 'pair', 'en', true);
        try {
            const refused = await fixture.refuseAsk();
            assert.equal(refused.status, 400, route + ' checkpoint ask HTTP 400');
            assert.equal(refused.body.ok, false);
            assert.equal(refused.body.error.code, 'JOB_REQUEST_INVALID', route + ' named refusal');
            assert.equal(refused.body.error.message, 'Unknown job verb: ask');
            await showFixture(page, fixture, 'en');
            assert.deepEqual(await inspectionErrors(page), [], route + ' renders without error banner after refused ask');
            assert.equal(await page.evaluate<number>(`document.querySelectorAll('form[data-job-ask],[id="job-record-asks"],[id="workspace-pending-record-ask"]').length`), 0);
            if (route === 'plan') {
                await pairView(page, fixture, 'en', 'after');
            } else {
                const view = await observe(page, fixture.evidence, 'en');
                assert.equal(view.tiles.length, 0, 'package keeps rig/reference screen');
                assert.ok(await page.evaluate<boolean>(`!!document.querySelector('#rig-root canvas')`), 'package rig canvas drawn');
            }
            const commentText = 'Owner comment after refused checkpoint ask · ' + route;
            if (route === 'package') await click(page, '#stage-comment');
            await page.evaluate(`document.querySelector('[data-comment-general]').click()`);
            await waitFor('general comment input', () => page.evaluate<boolean>(`!!document.querySelector(${JSON.stringify(composer + ' input')})`));
            await page.evaluate(`(() => { const f = document.querySelector(${JSON.stringify(composer)}); f.querySelector('input').value = ${JSON.stringify(commentText)}; f.requestSubmit(); })()`);
            await waitFor('general comment saved', () => page.evaluate<boolean>(`!document.querySelector(${JSON.stringify(composer)})`));
            const {actId} = await submitPairComments(page, fixture, route, [{text: commentText}], '[general]\n' + commentText);
            out[route] = {refusal: refused.body.error.code, actId};
            console.log('1225_REFUSAL_SCREEN_PASS ' + route);
        } finally {
            await page.goto('about:blank');
            await fixture.close();
        }
    }
    return out;
}
