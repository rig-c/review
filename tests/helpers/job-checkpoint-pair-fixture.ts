import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {PNG} from 'pngjs';
import {JOB_API_SCHEMA, JOB_API_V3_SCHEMA, JOB_RECORD_READER_ID, type JobCheckpointEvidence, type JobCheckpointTable, type JobPublication, type JobPublicationV3} from '../../src/job-contract.ts';
import {startJobHost} from '../../src/job-front.ts';
import {enCatalog} from '../../web/catalog-en.ts';
import {koCatalog} from '../../web/catalog-ko.ts';
import {createSyntheticPlanRecordWorkspace, createSyntheticRecordReader, writeWorkspaceFile} from './job-record-fixture.ts';
import {realJobWindowFixture} from './job-window-fixture.ts';

export type Route = 'plan' | 'package';
export type Variant = 'pair' | 'no-pair' | 'size-mismatch' | 'two-pairs';
export type Language = 'en' | 'ko';
type Host = Awaited<ReturnType<typeof startJobHost>>;
export const languages = ['en', 'ko'] as const;
export const routes = ['plan', 'package'] as const;
export const checkpointId = 'step-one';
export const secondCheckpointId = 'step-two';
export const width = 144, height = 104;
export const catalogs = {en: enCatalog, ko: koCatalog};
export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const sorted = <T extends {path: string}>(files: T[]) => files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function picture(kind: 'before' | 'after' | 'spare', w = width, offset = 0): Buffer {
    const png = new PNG({width: w, height});
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < w; x++) {
            const split = (kind === 'before' ? 58 : 82) + offset;
            const color = kind === 'spare' ? [31, 38, 51] : x < split ? [222, 77, 110] : [52, 164, 205];
            png.data.set([color[0]!, color[1]!, y < 40 ? color[2]! : 255 - color[2]!, 255], (y * w + x) * 4);
        }
    }
    return PNG.sync.write(png);
}

export function createEvidence(root: string, variant: Variant, id = checkpointId) {
    const directory = id === checkpointId ? 'evidence' : 'evidence/' + id;
    const offset = id === checkpointId ? 0 : -20;
    const bytes = {before: picture('before', width, offset), after: picture('after', variant === 'size-mismatch' ? width + 16 : width, offset),
        spare: picture('spare')};
    const tiles = (['after', 'spare', 'before'] as const).map(kind => ({
        id: 'tile-' + kind,
        // Duplicate labels and shuffled order force resolution by the declared seals.
        label: 'Synthetic checkpoint tile',
        ...writeWorkspaceFile(root, directory + '/' + kind + '.png', bytes[kind]),
    }));
    const [after, , before] = tiles;
    assert.ok(before && after);
    const table: JobCheckpointTable = {schema: 'rig-review-checkpoint-table/1', columns: ['Check'], rows: [['Public synthetic pair']]};
    const tableSeal = writeWorkspaceFile(root, directory + '/table.json', JSON.stringify(table));
    const packet: JobCheckpointEvidence = {schema: 'rig-review-checkpoint-evidence/1', checkpointId: id, planStepId: id,
        tiles, table: tableSeal, routesText: '(i) accept\n(ii) repair\n(iii) stop', recommendationText: '(ii) repair',
        ...(variant !== 'no-pair' ? {pair: {
            before: {id: before.id, sha256: before.sha256}, after: {id: after.id, sha256: after.sha256},
        }} : {}),
    };
    return {packet, before, after, bytes, files: [...tiles.map(({path, sha256}) => ({path, sha256})), tableSeal]};
}

export async function call<T>(host: Host, schema: typeof JOB_API_SCHEMA | typeof JOB_API_V3_SCHEMA, body: object): Promise<T> {
    const response = await fetch(host.origin + '/jobs/' + host.session.jobId + '/api', {
        method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + host.session.hostCredentials().agent},
        body: JSON.stringify({schema, jobId: host.session.jobId, requestId: randomUUID(), ...body}),
    });
    const result = await response.json();
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.value as T;
}

export async function openFixture(scratch: string, route: Route, variant: Variant, language?: Language, deferAsk = true,
    secondVariant: 'pair' | 'size-mismatch' = 'pair') {
    const pkg = route === 'package' ? await realJobWindowFixture({scratchParent: scratch}) : null;
    const name = variant + (language ? '-' + language : '') + (deferAsk ? '-no-ask' : '');
    const root = pkg?.input.root ?? join(scratch, 'plan-' + name + '-' + randomUUID().slice(0, 8));
    const subject = {kind: 'checkpoint' as const, checkpointId};
    const steps = [{id: checkpointId, hash: '1'.repeat(64)}];
    if (variant === 'two-pairs') steps.push({id: secondCheckpointId, hash: '2'.repeat(64)});
    let host: Host | undefined = pkg?.host;
    const close = async () => {if (pkg) await pkg.close(); else host?.stop();};
    try {
        if (!pkg) await mkdir(root);
        const plan = createSyntheticPlanRecordWorkspace(root, {
            steps, subjects: [subject],
            text: {does: 'Inspect the evidence', produces: 'Checkpoint decision', bar: 'Match the declared tiles', rests_on: []},
        });
        const evidence = createEvidence(root, variant);
        const secondEvidence = variant === 'two-pairs' ? createEvidence(root, secondVariant, secondCheckpointId) : undefined;
        const files = sorted([...plan.files, ...evidence.files, ...(secondEvidence?.files ?? [])]);
        const packets = [evidence.packet, ...(secondEvidence ? [secondEvidence.packet] : [])];
        let publication: JobPublication | JobPublicationV3;
        const schema = pkg ? JOB_API_SCHEMA : JOB_API_V3_SCHEMA;
        if (pkg) {
            pkg.input.setRecordPath('project.json');
            pkg.input.setContext({...pkg.input.getContext(), files, subjects: [subject], checkpointEvidence: packets});
            publication = await pkg.publish();
        } else {
            const context = {...plan.context, files, checkpointEvidence: packets};
            const {reader} = createSyntheticRecordReader({onPlan: () => structuredClone(context)});
            host = await startJobHost({root, stateDir: join(scratch, 'state-' + name + '-' + randomUUID().slice(0, 8)), fingerprint: 'a'.repeat(64),
                reviewer: {id: 'synthetic-owner', role: 'owner'}, publicationMode: 'record-and-package',
                readRecordPublished: reader, recordReaderId: JOB_RECORD_READER_ID, bindingId: 'synthetic-checkpoint-pair/1',
                installWriterBinding: () => {}});
            publication = await call<JobPublicationV3>(host, schema, {verb: 'publish', expectedGeneration: 0,
                idempotencyKey: randomUUID(), freeze: {kind: 'producer-held', holdId: 'synthetic', record: plan.record}, result: plan.result});
        }
        assert.ok(host);
        const mountedHost = host;
        // #1229: fresh checkpoint asks refuse JOB_REQUEST_INVALID; expose refuseAsk() so #1225/#1229 checks verify named refusal.
        const refuseAsk = async () => {
            const res = await fetch(mountedHost.origin + '/jobs/' + mountedHost.session.jobId + '/api', {
                method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + mountedHost.session.hostCredentials().agent},
                body: JSON.stringify({schema, jobId: mountedHost.session.jobId, requestId: randomUUID(), verb: 'ask',
                    expectedGeneration: mountedHost.session.status().generation, idempotencyKey: randomUUID(),
                    publicationId: publication.publicationId, subject}),
            });
            const body = await res.json();
            return {status: res.status, body};
        };
        if (!deferAsk) {
            const refused = await refuseAsk();
            assert.equal(refused.status, 400);
            assert.equal(refused.body.ok, false);
            assert.equal(refused.body.error.code, 'JOB_REQUEST_INVALID');
            assert.equal(refused.body.error.message, 'Unknown job verb: ask');
        }
        assert.deepEqual(publication.source.checkpointEvidence, packets, 'retained checkpoint evidence identity');
        const display = host.session.displayPublication(publication.publicationId);
        const base = host.origin + '/jobs/' + host.session.jobId + '/publications/' + publication.publicationId +
            '/instances/' + display.publication.instanceKey;
        const response = await fetch(base + '/api/review');
        assert.equal(response.status, 200);
        const metadata = await response.json();
        const retained = metadata.checkpointEvidence[0] as Omit<JobCheckpointEvidence, 'tiles'> & {
            tiles: (JobCheckpointEvidence['tiles'][number] & {url: string})[];
        };
        assert.deepEqual(retained.pair, evidence.packet.pair);
        for (const tile of evidence.packet.tiles) {
            const file = retained.tiles.find(candidate => candidate.id === tile.id);
            assert.ok(file);
            const res = await fetch(base + file.url);
            assert.equal(res.status, 200);
            assert.equal(sha256(Buffer.from(await res.arrayBuffer())), tile.sha256, tile.path);
        }
        return {host, publication, evidence, secondEvidence, close, refuseAsk, sourceHash: metadata.sourceHash as string};
    } catch (error) {
        await close();
        throw error;
    }
}

export type Fixture = Awaited<ReturnType<typeof openFixture>>;
