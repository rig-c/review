import { afterEach, describe, expect, test } from 'bun:test';
import { AnimationStage } from '../web/animation-panel-stage.ts';
import { bindEnvironmentCheck, type EnvironmentCheckView } from '../web/environment-world.ts';
import { PartExplorer, type PartEntry, type PartPlayer, type PartThumbnailSource } from '../web/part-selection.ts';
import { directJobUiSink } from '../web/rebuild-client.ts';

type Listener = (event: unknown) => void;

class FakeNode {
  textContent = '';
  title = '';
  hidden = false;
  disabled = false;
  checked = false;
  value = '';
  className = '';
  type = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  onclick: ((event?: unknown) => void) | null = null;
  onchange: ((event?: unknown) => void) | null = null;
  listeners = new Map<string, Set<Listener>>();

  constructor(public tagName = 'DIV') {}

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const payload = { preventDefault() {}, stopPropagation() {}, ...event };
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(payload);
  }

  append(...nodes: FakeNode[]): void {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: FakeNode[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter(child => child !== this);
    this.parentElement = null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasPointerCapture(): boolean {
    return false;
  }

  releasePointerCapture(): void {}

  setPointerCapture(): void {}

  getBoundingClientRect() {
    return { x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 };
  }

  querySelectorAll(selector: string): FakeNode[] {
    if (selector === 'button') {
      const out: FakeNode[] = [];
      const walk = (node: FakeNode) => {
        for (const child of node.children) {
          if (child.tagName === 'BUTTON') out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    return [];
  }

  querySelector(selector: string): FakeNode | null {
    if (selector === 'button') return this.querySelectorAll('button')[0] ?? null;
    const match = selector.match(/^\[([a-z-]+)\]$/);
    if (!match) return null;
    const attr = match[1]!;
    const found: FakeNode[] = [];
    const walk = (node: FakeNode) => {
      for (const child of node.children) {
        if (child.attributes.has(attr)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found[0] ?? null;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    return this.children.some(child => child.contains(target));
  }

  focus(): void {}
}

function createFakeDocument(host?: FakeNode) {
  return {
    activeElement: null as FakeNode | null,
    createElement: (tag: string) => new FakeNode(tag.toUpperCase()),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag.toUpperCase()),
    querySelector: (selector: string) => host?.querySelector(selector) ?? null,
    body: host ?? new FakeNode('BODY'),
  };
}

function makePartHost() {
  const host = new FakeNode('DIV');
  const detail = new FakeNode('DIV');
  const search = new FakeNode('INPUT');
  search.setAttribute('data-part-search', '');
  const list = new FakeNode('UL');
  list.setAttribute('data-part-list', '');
  const solo = new FakeNode('INPUT');
  solo.setAttribute('data-part-solo', '');
  const whole = new FakeNode('BUTTON');
  whole.setAttribute('data-part-whole', '');
  const status = new FakeNode('P');
  status.setAttribute('data-part-status', '');
  host.append(search, list, solo, whole, status);
  return { host, detail, search, list, solo, whole, status };
}

function makeThumbnails(label: string, disposed: string[]): PartThumbnailSource {
  return {
    show: () => `icon: ${label}`,
    dispose: () => {
      disposed.push(label);
    },
  };
}

function makePlayer(): PartPlayer {
  return {
    posedFrame: () => ({ generation: 0, order: [] }),
    slotIdentity: () => ({ generation: 0, set: null, sets: [], skin: 'default', slots: [] }),
    generation: 0,
    skin: 'default',
    set: null,
    renderer: { render: () => {} },
  };
}

const sampleEntries: PartEntry[] = [
  { slot: 'body', bone: 'root', setup: null, declarations: [{ skin: 'default', attachment: 'body', kind: 'region', path: 'body' }] },
];

const originalDocument = (globalThis as { document?: unknown }).document;
const originalHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;
const originalSetTimeout = globalThis.setTimeout;
const originalClearTimeout = globalThis.clearTimeout;

afterEach(() => {
  (globalThis as { document?: unknown }).document = originalDocument;
  (globalThis as { HTMLElement?: unknown }).HTMLElement = originalHTMLElement;
  globalThis.setTimeout = originalSetTimeout;
  globalThis.clearTimeout = originalClearTimeout;
});

function installFakeTimers(startId: number) {
  let nextTimerId = startId;
  const scheduled = new Map<number, () => void>();
  const cleared: number[] = [];
  globalThis.setTimeout = ((fn: () => void) => {
    const id = nextTimerId++;
    scheduled.set(id, fn);
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
    const numeric = id as unknown as number;
    cleared.push(numeric);
    scheduled.delete(numeric);
  }) as unknown as typeof clearTimeout;
  return { scheduled, cleared };
}

describe('Wave A lifecycle cleanup (#1528)', () => {
  test('PartExplorer disposes replaced, cleared, refused, and torn-down thumbnail sources without leaking listeners', () => {
    const dom = makePartHost();
    (globalThis as { document?: unknown }).document = createFakeDocument(dom.host);
    (globalThis as { HTMLElement?: unknown }).HTMLElement = FakeNode;
    const disposed: string[] = [];
    const explorer = new PartExplorer(
      dom.host as unknown as HTMLElement,
      dom.detail as unknown as HTMLElement,
      () => {},
    );
    expect(dom.search.listenerCount('input')).toBe(1);
    expect(dom.search.listenerCount('keydown')).toBe(1);
    expect(dom.list.listenerCount('keydown')).toBe(1);
    expect(dom.whole.onclick).not.toBeNull();
    expect(dom.solo.onchange).not.toBeNull();

    const first = makeThumbnails('first', disposed);
    const second = makeThumbnails('second', disposed);
    const shared = makeThumbnails('shared', disposed);

    // Reload replaces previous single-mode thumbnail instance immediately.
    explorer.register('single', sampleEntries, makePlayer(), first);
    explorer.register('single', sampleEntries, makePlayer(), second);
    expect(disposed).toEqual(['first']);

    // Re-registering the exact same instance does not self-dispose it.
    explorer.register('single', sampleEntries, makePlayer(), second);
    expect(disposed).toEqual(['first']);

    // Refusing or clearing disposes the active thumbnail instance.
    explorer.refuseCatalog('single', new Error('CATALOG_REFUSED'));
    expect(disposed).toEqual(['first', 'second']);

    // Shared instance stays alive until all referencing sides drop it.
    explorer.register('a', sampleEntries, makePlayer(), shared);
    explorer.register('b', sampleEntries, makePlayer(), shared);
    explorer.clear('a');
    expect(disposed).toEqual(['first', 'second']);

    explorer.dispose();
    explorer.dispose();
    expect(disposed).toEqual(['first', 'second', 'shared']);
    expect(dom.search.listenerCount('input')).toBe(0);
    expect(dom.search.listenerCount('keydown')).toBe(0);
    expect(dom.list.listenerCount('keydown')).toBe(0);
    expect(dom.whole.onclick).toBeNull();
    expect(dom.solo.onchange).toBeNull();

    // Late register after dispose immediately disposes the unowned thumbnail source.
    const late = makeThumbnails('late', disposed);
    explorer.register('single', sampleEntries, makePlayer(), late);
    expect(disposed).toEqual(['first', 'second', 'shared', 'late']);
  });

  test('AnimationStage clears its deferred suppressNextBoneClick timer on dispose and blocks post-dispose rescheduling', () => {
    const stageEl = new FakeNode('DIV');
    (globalThis as { document?: unknown }).document = createFakeDocument(stageEl);

    const { scheduled, cleared } = installFakeTimers(10);

    const panel = {
      gateInfo: () => ({ editable: false, code: 'LOCKED', reason: 'read-only' }),
      tracksInfo: () => [],
      setEditorStatus: () => {},
      value: () => null,
      select: () => {},
      stagePoseMode: () => 'rotate' as const,
    };
    const view = {
      at: 0,
      animation: 'idle',
      inspection: {
        bones: [{ name: 'hip', parent: null, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 }],
        tracks: [],
        slots: [],
      },
      options: {
        host: new FakeNode('DIV') as unknown as HTMLElement,
        stage: stageEl as unknown as HTMLElement,
        project: (x: number, y: number) => ({ x, y }),
        enabled: () => true,
      },
      source: null,
      builder: null,
      readDraftTrackKeys: () => [],
      selectedKey: null,
      selectedKeys: [],
      isBusy: false,
    };

    const stage = new AnimationStage(
      panel as unknown as ConstructorParameters<typeof AnimationStage>[0],
      view as unknown as ConstructorParameters<typeof AnimationStage>[1],
      () => false,
      () => false,
      () => null,
      () => {},
    );
    stage.capture(
      { bone: () => ({ x: 10, y: 20, active: true, a: 1, b: 0, c: 0, d: 1 }) } as unknown as Parameters<AnimationStage['capture']>[0],
      { order: [], bounds: null } as unknown as Parameters<AnimationStage['capture']>[1],
    );

    const picks = stageEl.children[0]!;
    const boneButton = picks.children[0]!;
    boneButton.dispatch('pointerdown', { isPrimary: true, button: 0, pointerId: 1, clientX: 0, clientY: 0, altKey: false });
    boneButton.dispatch('pointermove', { pointerId: 1, clientX: 10, clientY: 0, altKey: false });
    boneButton.dispatch('pointerup', { pointerId: 1 });
    expect(scheduled.size).toBe(1);
    const [timerId] = [...scheduled.keys()];

    stage.dispose();
    expect(cleared).toContain(timerId!);
    expect(scheduled.size).toBe(0);

    // Post-dispose drag completion must not schedule a fresh timer.
    boneButton.dispatch('pointerdown', { isPrimary: true, button: 0, pointerId: 2, clientX: 0, clientY: 0, altKey: false });
    boneButton.dispatch('pointermove', { pointerId: 2, clientX: 10, clientY: 0, altKey: false });
    boneButton.dispatch('pointerup', { pointerId: 2 });
    expect(scheduled.size).toBe(0);
  });

  test('bindEnvironmentCheck aborts polling promptly, clears its timeout, and resets busy state', async () => {
    const { scheduled, cleared } = installFakeTimers(100);

    const controller = new AbortController();
    const out = new FakeNode('DIV');
    (globalThis as { document?: unknown }).document = createFakeDocument(out);
    let busy = false;
    const apiCalls: string[] = [];
    const runningJob: EnvironmentCheckView = {
      id: 'env-job-1',
      status: 'running',
      build: 'inspected',
      buildId: null,
      schedule: { sha256: 'a'.repeat(64), size: 1, steps: 1 },
      producer: { package: '@rig-c/parts', version: '2.80.0' },
      exitCode: null,
      wallMs: null,
      check: null,
      environment: null,
      environmentLine: null,
      bars: [],
      error: null,
      lines: [],
    };
    const runner = bindEnvironmentCheck({
      api: async <T>(path: string): Promise<T> => {
        apiCalls.push(path);
        return runningJob as unknown as T;
      },
      path: '/api/environment-check',
      ui: directJobUiSink,
      out: () => out as unknown as HTMLElement,
      paintBusy: () => {},
      busy: () => busy,
      setBusy: value => {
        busy = value;
      },
      animation: () => 'idle',
      worldFor: () => ({
        schedule: { version: 1, duration: 1, dt: 0.1, gravity: [0, 1], steps: [{ t: 0, wind: [0, 0] }] },
        text: '{}',
        sha256: 'a'.repeat(64),
        summary: 'test world',
        export: { form: 'schedule', tolerance: 0 },
      } as unknown as ReturnType<Parameters<typeof bindEnvironmentCheck>[0]['worldFor']>),
      applied: () => false,
      before: () => null,
      baseline: () => null,
      inspected: () => null,
      follow: async () => {},
      scratchLabel: () => 'scratch',
      missingDefault: (_name, line) => line,
      initial: () => 'starting',
      signal: controller.signal,
    });

    const pending = runner();
    await Promise.resolve();
    await Promise.resolve();
    expect(apiCalls).toEqual(['/api/environment-check']);
    expect(busy).toBe(true);
    expect(scheduled.size).toBe(1);
    const [pollTimerId] = [...scheduled.keys()];

    controller.abort();
    const result = await pending;
    expect(result).toBeNull();
    expect(cleared).toContain(pollTimerId!);
    expect(scheduled.size).toBe(0);
    expect(busy).toBe(false);
    expect(apiCalls).toEqual(['/api/environment-check']);

    // Already-aborted signal must refuse before calling api.
    expect(await runner()).toBeNull();
    expect(apiCalls).toEqual(['/api/environment-check']);
  });
});
