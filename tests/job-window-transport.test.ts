import { describe, expect, test } from 'bun:test';
import { jobPublicationRoutes, jobWindowAccess, jobWindowEvents, jobWindowRefusal } from '../web/job-session.ts';
import { createJobWindowFixture, fixturePublication, frontHarness } from './helpers/job-window-fixture.ts';
import { t } from '../web/i18n.ts';
import { checkWebHardcodedStrings } from './helpers/i18n-test-helpers.ts';
import { readFile, readdir } from 'node:fs/promises';

test('C4 panel parser shares one browser-safe implementation with manifest compatibility exports', async () => {
    const contract = await import('../src/job-contract.ts');
    const manifest = await import('../src/manifest.ts');
    expect(manifest.parsePanelComposition).toBe(contract.parsePanelComposition);
    expect<unknown>(contract.parsePanelComposition({schema: contract.JOB_PANEL_COMPOSITION_SCHEMA,
        stage: ['future.component'], side: ['act.submit']})).toEqual({
        schema: contract.JOB_PANEL_COMPOSITION_SCHEMA, stage: ['future.component'], side: ['act.submit'],
    });
});

test('C4 job browser runtime graph excludes the server manifest and Node imports and rejects a planted edge', async () => {
    const entry = new URL('../web/job-session.ts', import.meta.url);
    const manifest = new URL('../src/manifest.ts', import.meta.url).href;
    const transpiler = new Bun.Transpiler({loader: 'ts', target: 'browser'});
    // The session mount loads the shared rig composition (web/main.ts) lazily for rig publications (#709).
    // Walk the composition separately to check the browser boundary of the job-only graph.
    const rigComposition = new URL('../web/main.ts', import.meta.url).href;
    async function runtimeGraph(extraEntryImport = '', start = entry, skip = rigComposition) {
        const pending = [start];
        const files = new Set<string>();
        const imports = new Set<string>();
        while (pending.length) {
            const file = pending.pop()!;
            if (files.has(file.href)) continue;
            files.add(file.href);
            if (!file.pathname.endsWith('.ts') && !file.pathname.endsWith('.js')) continue;
            const source = await Bun.file(file).text();
            const javascript = transpiler.transformSync(source + (file.href === start.href ? extraEntryImport : ''));
            for (const dependency of transpiler.scan(javascript).imports) {
                if (dependency.path.startsWith('.') && new URL(dependency.path, file).href === skip) continue;
                imports.add(dependency.path);
                if (dependency.path.startsWith('.')) pending.push(new URL(dependency.path, file));
            }
        }
        return {files, imports};
    }
    function assertBrowserBoundary(graph: Awaited<ReturnType<typeof runtimeGraph>>) {
        expect(graph.files.has(manifest)).toBe(false);
        expect([...graph.imports].filter(path => path.startsWith('node:'))).toEqual([]);
    }
    const graph = await runtimeGraph();
    expect(graph.files.has(new URL('../src/job-contract.ts', import.meta.url).href)).toBe(true);
    // The job graph reaches the viewport only through the shared composition below.
    expect(graph.files.has(new URL('../web/parts-viewport-provider.ts', import.meta.url).href)).toBe(false);
    expect(graph.files.has(new URL('../web/parts.ts', import.meta.url).href)).toBe(false);
    // Only contract re-exports may load at runtime. Each target must still be dependency-free.
    const contract = new URL('../src/job-contract.ts', import.meta.url);
    const contractSource = await Bun.file(contract).text();
    const targets = transpiler.scan(transpiler.transformSync(contractSource)).imports;
    expect(targets.length).toBeGreaterThan(0);
    for (const {path} of targets) {
        expect(path).toMatch(/^\.\/job-contract-[a-z-]+\.ts$/);
        const source = await Bun.file(new URL(path, contract)).text();
        expect(transpiler.scan(transpiler.transformSync(source)).imports).toEqual([]);
    }
    assertBrowserBoundary(graph);
    const mutant = await runtimeGraph("\nvoid import('../src/manifest.ts');");
    expect(mutant.files.has(manifest)).toBe(true);
    expect([...mutant.imports]).toContain('node:fs/promises');
    expect(() => assertBrowserBoundary(mutant)).toThrow();
    const mount = new URL('../web/job-session-mount.ts', import.meta.url);
    expect(await Bun.file(mount).text()).toContain("import('./main.ts')");
    const rig = await runtimeGraph('', new URL(rigComposition), '');
    expect(rig.files.has(manifest)).toBe(false);
    expect(rig.files.has(new URL('../web/parts-viewport-provider.ts', import.meta.url).href)).toBe(true);
    // Pinned: the standalone rig screen's existing value imports (config-patch, producer, retarget). A new one fails.
    expect([...rig.imports].filter(path => path.startsWith('node:')).sort()).toEqual(['node:crypto', 'node:fs', 'node:path']);
});

test('window refusals retain registered codes and bound arbitrary runtime prose', () => {
    const originalError = console.error;
    const calls: unknown[][] = [];
    console.error = (...args: unknown[]) => { calls.push(args); };
    try {
        expect(jobWindowRefusal(new Error('INTERVIEW_OPTIONS_STALE'))).toBe(t('INTERVIEW_OPTIONS_STALE'));
        expect(jobWindowRefusal('JOB_CAPABILITY_REQUIRED')).toBe(t('JOB_CAPABILITY_REQUIRED'));
        expect(calls).toEqual([]);

        const boom = new Error('boom');
        expect(jobWindowRefusal(boom)).toBe(t('JOB_WINDOW_FAILED'));
        expect(calls).toEqual([['[job-window]', 'JOB_WINDOW_FAILED', boom]]);
        expect((calls[0]![2] as Error).name).toBe('Error');
        expect((calls[0]![2] as Error).message).toBe('boom');
        expect(typeof (calls[0]![2] as Error).stack).toBe('string');

        calls.length = 0;
        const machine = new Error('UNREGISTERED_MACHINE_CODE');
        expect(jobWindowRefusal(machine, 'JOB_VISUAL_UNAVAILABLE')).toBe(t('JOB_VISUAL_UNAVAILABLE'));
        expect(calls).toEqual([['[job-window]', 'JOB_VISUAL_UNAVAILABLE', machine]]);

        calls.length = 0;
        expect(jobWindowRefusal(null, 'JOB_ACT_INVALID')).toBe(t('JOB_ACT_INVALID'));
        expect(calls).toEqual([['[job-window]', 'JOB_ACT_INVALID', null]]);
    } finally {
        console.error = originalError;
    }
});

describe('disjoint job front', () => {
    test('owner HTML permits only the default or one exact English/Korean language query', async () => {
        const h = frontHarness();
        for (const method of ['GET', 'HEAD']) {
            for (const query of ['', '?lang=en', '?lang=ko', '#cap=' + 'c'.repeat(64),
                '?lang=en#review=' + 'd'.repeat(64), '?lang=ko#cap=' + 'c'.repeat(64)]) {
                const response = await h.front.fetch(h.request(query, {method}));
                expect(response?.status).toBe(200);
                expect(response?.headers.get('content-type')).toBe('text/html; charset=utf-8');
                expect(await response?.text()).toBe(method === 'HEAD' ? '' : 'index.html');
            }
            for (const query of ['?lang=', '?lang=ja', '?lang=EN', '?unknown=en', '?en',
                '?lang=en&lang=en', '?lang=en&lang=ko', '?lang=en&unknown=1',
                '?unknown=1&lang=ko', '?lang=%65n', '?%6cang=en', '?lang=en&']) {
                const response = await h.front.fetch(h.request(query, {method}));
                expect(response?.status).toBe(400);
            }
        }
    });
    test('language queries are rejected on resource, publication, event and mutation routes', async () => {
        const h = frontHarness();
        for (const route of ['main.js', 'styles.css', 'publications/publication-1',
            'publications/publication-1/instances/' + 'a'.repeat(64) + '/api/review', 'events', 'unknown']) {
            for (const query of ['?lang=en', '?lang=ko', '?unknown=1']) {
                expect((await h.front.fetch(h.request(route + query)))?.status).toBe(400);
            }
        }
        for (const route of ['api', 'ui/displayed', 'ui/acts']) {
            expect((await h.front.fetch(h.request(route + '?lang=en', {method: 'POST', body: '{}',
                headers: {Origin: 'http://127.0.0.1:4318', 'Content-Type': 'application/json'}})))?.status).toBe(405);
        }
        expect(h.fixture.apiRequests).toHaveLength(0);
        expect(h.fixture.acknowledgments).toHaveLength(0);
        expect(h.fixture.submissions).toHaveLength(0);
    });
    test('legacy paths fall through and job resources use a closed name set', async () => {
        const h = frontHarness();
        expect(await h.front.fetch(new Request('http://127.0.0.1:4318/instances/legacy/'))).toBe(null);
        expect(await (await h.front.fetch(h.request('')))?.text()).toBe('index.html');
        expect((await h.front.fetch(h.request('main.js')))?.status).toBe(200);
        expect((await h.front.fetch(h.request('unknown')))?.status).toBe(404);
        expect((await h.front.fetch(h.request('publications/%2f')))?.status).toBe(404);
    });
    test('UI mutations forward the raw Request to the authenticated port', async () => {
        const h = frontHarness();
        const body = JSON.stringify({ publicationId: 'publication-1', pageId: 'page' });
        const request = h.request('ui/displayed', { method: 'POST', body,
            headers: { origin: 'https://foreign.invalid', 'content-type': 'application/json', 'X-Review-Capability': 'ui-only' } });
        const response = await h.front.fetch(request);
        expect(response?.status).toBe(200);
        expect(h.fixture.acknowledgments[0]?.request).toBe(request);
        expect(h.fixture.acknowledgments[0]?.request.headers.get('X-Review-Capability')).toBe('ui-only');
    });
    test('agent verbs stay on their own raw-request port', async () => {
        const h = frontHarness();
        const request = h.request('api', { method: 'POST', headers: { authorization: 'Bearer agent-fixture' }, body: '{}' });
        expect((await h.front.fetch(request))?.status).toBe(501);
        expect(h.fixture.apiRequests[0]).toBe(request);
        expect(h.fixture.acknowledgments).toHaveLength(0);
        expect(h.fixture.submissions).toHaveLength(0);
    });
    test('publication reads and event replay use the frozen ports', async () => {
        const h = frontHarness();
        const display = fixturePublication(1);
        h.fixture.publish(display);
        const publication = await h.front.fetch(h.request('publications/publication-1'));
        expect(await publication?.json()).toEqual({ ok: true, value: display });
        h.fixture.close(2);
        const response = await h.front.fetch(h.request('events'));
        const lines = (await response!.text()).trim().split('\n').map(line => JSON.parse(line));
        expect(lines.map(line => line.type)).toEqual(['published', 'closed']);
        expect((await h.front.fetch(h.request('events?after=1&after=2')))?.status).toBe(400);
        h.front.stop();
    });
});
describe('job browser transport boundaries', () => {
    test('a stable owner link consumes its capability once and scopes it by job', () => {
        const values = new Map<string, string>();
        const storage = { getItem: (key: string) => values.get(key) ?? null,
            setItem: (key: string, value: string) => { values.set(key, value); } };
        let replaced = '';
        const capability = 'b'.repeat(64);
        const access = jobWindowAccess('http://127.0.0.1:4318/jobs/job-one/#cap=' + capability, storage, href => { replaced = href; });
        expect(replaced).toBe('http://127.0.0.1:4318/jobs/job-one/');
        expect(access.headers().get('X-Review-Capability')).toBe(capability);
        expect(access.route('ui/displayed')).toBe('/jobs/job-one/ui/displayed');
        expect(jobWindowAccess(replaced, storage, () => { }).capability).toBe(capability);
        expect(jobWindowAccess('http://127.0.0.1:4318/jobs/job-two/', storage, () => { }).capability).toBe(null);
        expect(() => access.route('../api')).toThrow('JOB_REQUEST_INVALID');
    });
    test('jobWindowAccess delegates #cap= handoff and slot recovery to the shared hashCapabilityAccess core', async () => {
        const { spyOn } = await import('bun:test');
        const instanceAccessModule = await import('../web/instance-access.ts');
        const spy = spyOn(instanceAccessModule, 'hashCapabilityAccess');
        try {
            const values = new Map<string, string>();
            const storage = { getItem: (key: string) => values.get(key) ?? null,
                setItem: (key: string, value: string) => { values.set(key, value); } };
            const replaced: string[] = [];
            const replace = (href: string) => { replaced.push(href); };
            const capability = 'c'.repeat(64);
            const access = jobWindowAccess('http://127.0.0.1:4318/jobs/job-shared/#cap=' + capability, storage, replace);
            expect(access.capability).toBe(capability);
            expect(replaced).toEqual(['http://127.0.0.1:4318/jobs/job-shared/']);
            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy.mock.calls[0]?.[1]).toBe('rig-review-job-capability/1:job-shared');
            expect(spy.mock.calls[0]?.[2]?.()).toBe(storage);
            expect(spy.mock.calls[0]?.[3]).toBe(replace);
            expect(spy.mock.calls[0]?.[4]).toEqual({ strip: 'cap-before-storage', storedValue: 'validate', fallback: null });
        } finally {
            spy.mockRestore();
        }
    });
    test('publication assets, forms and metadata resolve under the exact instance', () => {
        const display = fixturePublication(1);
        const routes = jobPublicationRoutes(display, 'http://127.0.0.1:4318');
        expect(routes.api('review')).toBe('http://127.0.0.1:4318' + display.routes.apiBase + 'review');
        expect(routes.asset('images/그림.png')).toContain('/images/%EA%B7%B8%EB%A6%BC.png');
        expect(() => routes.asset('../model.json')).toThrow('JOB_DISPLAY_MISMATCH');
        expect(() => routes.assertAsset('http://attacker.example' + display.routes.assetsBase + 'image.png')).toThrow('JOB_DISPLAY_MISMATCH');
        expect(() => jobPublicationRoutes({ ...display, routes: { ...display.routes, assetsBase: '/current/assets/' } }, 'http://127.0.0.1:4318')).toThrow('JOB_DISPLAY_MISMATCH');
        expect(() => jobPublicationRoutes({ ...display, routes: { ...display.routes, apiBase: display.routes.entry + '%2e%2e/api/' } }, 'http://127.0.0.1:4318')).toThrow('JOB_DISPLAY_MISMATCH');
    });
    test('the browser event reader preserves Unicode and only yields complete events', async () => {
        const h = frontHarness();
        const original = fixturePublication(1);
        h.fixture.publish({ ...original, publication: { ...original.publication, label: '부품 · 원문 😀' } });
        h.fixture.close(2);
        const access = jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => { });
        const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => (await h.front.fetch(new Request(new URL(String(input), 'http://127.0.0.1:4318'), init)))!) as typeof fetch;
        const events = [];
        for await (const event of jobWindowEvents(access, null, new AbortController().signal, fetcher))
            events.push(event);
        expect(events.map(event => event.type)).toEqual(['published', 'closed']);
        expect(events[0]).toMatchObject({ publication: { label: '부품 · 원문 😀' } });
        h.front.stop();
    });
});

test('the new job web module passes the existing i18n scanner without exemptions', async () => {
    const web = new URL('../web/', import.meta.url);
    const files = (await readdir(web)).filter(name => /^job-session(?:-.+)?\.ts$/.test(name)).sort();
    const sources = await Promise.all(files.map(async name => ({
        path: 'web/' + name,
        content: await readFile(new URL(name, web), 'utf8'),
    })));
    const result = checkWebHardcodedStrings(sources, { exemptions: [] });
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
});

test('event decoding retains a multibyte character split across network chunks', async () => {
    const fixture = createJobWindowFixture();
    const display = fixturePublication(1);
    fixture.publish({ ...display, publication: { ...display.publication, label: '한😀' } });
    const bytes = new TextEncoder().encode(JSON.stringify(fixture.events[0]) + '\n');
    const split = bytes.indexOf(0xed) + 1;
    expect(split).toBeGreaterThan(0);
    const access = jobWindowAccess('http://127.0.0.1:4318/jobs/window-fixture/', null, () => {});
    const fetcher = (async () => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(bytes.slice(0, split));
            controller.enqueue(bytes.slice(split));
            controller.close();
        },
    }))) as unknown as typeof fetch;
    const received = [];
    for await (const event of jobWindowEvents(access, null, new AbortController().signal, fetcher)) received.push(event);
    expect(received[0]).toMatchObject({ publication: { label: '한😀' } });
});

describe('thin entry compatibility', () => {
    async function command(file: string, args: string[], extra: Record<string, string> = {}) {
        const child = Bun.spawn([process.execPath, file, ...args], {stdout: 'pipe', stderr: 'pipe',
            env: {...process.env, ...extra}});
        const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
        return {stdout, stderr, exit};
    }
    test('legacy argv output and exit behavior are identical through the dispatcher', async () => {
        for (const args of [['--help'], ['--version'], ['--', '--version'], ['check', 'examples/demo/review.json'], ['unknown-entry-input']]) {
            const legacy = await command('src/cli.ts', args);
            const entry = await command('src/entry.ts', args);
            expect(entry).toEqual(legacy);
        }
    });
    test('only the session namespace uses the new semantic command entry', async () => {
        const session = await command('src/entry.ts', ['session', '--help']);
        expect(session.exit).toBe(0);
        expect(session.stdout).toContain('session publish');
        const packageFile = JSON.parse(await readFile('package.json', 'utf8'));
        expect(packageFile.bin['rig-review']).toBe('src/entry.ts');
        expect(packageFile.scripts.review).toBe('bun src/entry.ts');
        const refused = await command('src/entry.ts', ['session', 'fetch-act', 'http://127.0.0.1:4318/jobs/one/']);
        expect(refused.exit).toBe(1);
        expect(refused.stderr).toContain('JOB_REQUEST_INVALID');
    });
});
