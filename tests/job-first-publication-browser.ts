/** #900 direct Bun script; ordinary Nova only. Existing synthetic scripted inputs,
 * real owner stream and independent attached publisher's local ports, as in Create.
 * Also covers #904: the empty shared frame fills in place, with bilingual top prompt text.
 * Synthetic fixture only; real Create/public wind rehearsal is a separate receipt.
 * Run: bun tests/job-first-publication-browser.ts --out artifacts/job-first-publication-900
 */
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {runPublication} from './helpers/publication-stream.ts';
import {recordFill, legacyPicksAskRefusal} from './helpers/publication-record.ts';
import {ackRetry} from './helpers/publication-ack.ts';

const arg = (key: string) => {const i = Bun.argv.indexOf(key); return i < 0 ? undefined : Bun.argv[i + 1];};
const output = resolve(arg('--out') ?? 'artifacts/job-first-publication-904');
const language = arg('--lang') ?? 'both';
const observeWaitExpiry = Bun.argv.includes('--observe-wait-expiry');
assert.ok(['both', 'en', 'ko'].includes(language));
const languages = language === 'both' ? ['en', 'ko'] as const : [language as 'en' | 'ko'];
await mkdir(output, {recursive: true});

const results = [];
// Preserve normal-open/reload observations even when the late-publication case is RED.
for (const timing of ['already-published', 'first-publication'] as const) {
  for(const stage of ['parts','rig'] as const)for(const lang of languages)results.push(await runPublication(output,observeWaitExpiry,lang,timing,stage));
}
for(const lang of languages)results.push(await ackRetry(output,lang));
for(const kind of ['checkpoint','option-set'] as const)for(const lang of languages)results.push(await recordFill(output,lang,kind));
for(const lang of languages)results.push(await recordFill(output,lang,'option-set',true));
for(const lang of languages)results.push(await legacyPicksAskRefusal(output,lang));
await writeFile(join(output, 'results.json'), JSON.stringify(results, null, 2) + '\n');
assert.equal(results.filter(result => result.status === 'RED').length, 0, JSON.stringify(results));
