import {expect, test} from 'bun:test';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {entryHtml, playBuildConditions} from '../src/build.ts';
import {WORKSPACE_SCHEMA, WORKSPACE_TARGET_DOMAIN, type WorkspaceTargetView} from '../src/open-workspace-contract.ts';
import {getLanguagePreference, getLinkLanguage, setLanguagePreference, setLinkLanguage, t, unbindDomI18n} from '../web/i18n.ts';
import {mountOwnerWorkspace} from '../web/owner-workspace.ts';
import {mountWorkspaceShell} from '../web/workspace-ui.ts';
import {statusDom} from './helpers/workspace-status-dom.ts';

const origin = 'http://127.0.0.1:4318', incarnation = '12345678-1234-1234-1234-123456789abc', capability = 'c'.repeat(64);
const first = 'a'.repeat(64), second = 'b'.repeat(64);
type Mount = Parameters<typeof mountOwnerWorkspace>[1];
const makeTarget = (key: string, contentHash = key): WorkspaceTargetView => ({
  key, contentHash, title: key === first ? 'Build A 원본' : 'Build B',
  mode: key === first ? 'single' : 'compare', animation: 'idle', viewOnly: true, unavailable: null,
  entry: '/instances/' + key + '/?input=' + contentHash + '&handoff=' + key + '&workspace=' + incarnation,
});

class Events extends EventTarget {
  handlers = new Map<string, Set<EventListenerOrEventListenerObject>>();
  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean) {
    if (listener) {
      if (!this.handlers.has(type)) this.handlers.set(type, new Set());
      this.handlers.get(type)!.add(listener);
    }
    super.addEventListener(type, listener, options);
  }
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) {
    if (listener) this.handlers.get(type)?.delete(listener);
    super.removeEventListener(type, listener, options);
  }
  count(type: string) {return this.handlers.get(type)?.size ?? 0;}
}

/** Extend the existing status DOM for the owner's native insertion, focus and removal operations. */
function ownerDom(doc: any, html: any) {
  const create = doc.createElement;
  doc.createElement = (tag: string) => {
    const node = create(tag), events = new Events(), append = node.append.bind(node), remove = node.remove.bind(node);
    node.classList.add = (name: string) => {if (!node.classList.contains(name)) node.className += ' ' + name;};
    node.classList.toggle = (name: string, enabled: boolean) => {
      if (enabled) node.classList.add(name);
      else node.className = node.className.split(/\s+/).filter((part: string) => part !== name).join(' ');
      return enabled;
    };
    node.querySelector = (selector: string) => {
      const directClass = /^:scope\s*>\s*\.([\w-]+)$/.exec(selector)?.[1];
      if (directClass) return node.children.find((child: any) => child.classList.contains(directClass)) ?? null;
      if (selector.startsWith('#')) return node.querySelectorAll('*').find((child: any) => child.id === selector.slice(1)) ?? null;
      return node.querySelectorAll(selector)[0] ?? null;
    };
    node.remove = () => {remove(); node.parentElement = null;};
    node.append = (...children: any[]) => {
      for (const child of children) child?.remove?.();
      append(...children);
    };
    node.insertBefore = (child: any, before: any) => {
      if (!before) {node.append(child); return;}
      child.remove();
      node.children.splice(node.children.indexOf(before), 0, child);
      node.childNodes.splice(node.childNodes.indexOf(before), 0, child);
      child.parentElement = node;
    };
    node.replaceWith = (replacement: any) => {
      if (replacement === node || !node.parentElement) return;
      node.parentElement.insertBefore(replacement, node);
      node.remove();
    };
    node.replaceChildren = (...children: any[]) => {
      for (const child of node.children) child.parentElement = null;
      node.children = []; node.childNodes = [];
      node.append(...children);
    };
    node.contains = (child: any) => child === node || node.querySelectorAll('*').includes(child);
    node.hasAttribute = (key: string) => node.attrs.has(key);
    node.toggleAttribute = (key: string, force = !node.hasAttribute(key)) => {
      if (force) node.setAttribute(key, ''); else node.removeAttribute(key);
      if (key === 'hidden') node.hidden = force;
      return force;
    };
    node.focus = () => {doc.activeElement = node;};
    node.scrollIntoView = () => {};
    node.scrollLeft = 0;
    node.addEventListener = events.addEventListener.bind(events);
    node.removeEventListener = events.removeEventListener.bind(events);
    node.dispatchEvent = events.dispatchEvent.bind(events);
    Object.defineProperties(node, {
      firstElementChild: {get: () => node.children[0] ?? null},
      lastElementChild: {get: () => node.children.at(-1) ?? null},
      isConnected: {get: () => html.querySelectorAll('*').includes(node)},
      options: {get: () => node.children},
    });
    return node;
  };
  doc.head = doc.createElement('head');
  doc.head.append(doc.createElement('title'));
  doc.body = doc.createElement('body');
  html.append(doc.head, doc.body);
  doc.querySelectorAll = (selector: string) => html.querySelectorAll(selector);
  doc.querySelector = (selector: string) => html.querySelectorAll(selector)[0] ?? null;
}

async function host(savedCapability?: string) {
  const {doc, root: html} = await statusDom();
  ownerDom(doc, html);
  const root = doc.createElement('div');
  root.id = 'app';
  doc.body.append(root);
  const language = getLanguagePreference(), linkLanguage = getLinkLanguage();
  setLinkLanguage(null); setLanguagePreference('en');
  const events = new Events(), documentEvents = new Events();
  doc.addEventListener = documentEvents.addEventListener.bind(documentEvents);
  doc.removeEventListener = documentEvents.removeEventListener.bind(documentEvents);
  const location = new URL(origin + '/?workspace=' + incarnation + '#cap=' + capability);
  const values = new Map<string, string>(), requests: {path: string; init?: RequestInit}[] = [];
  if (savedCapability !== undefined) {
    location.hash = '';
    values.set('rig-review-owner-workspace/1:' + origin, savedCapability);
  }
  const targets = [makeTarget(first), makeTarget(second)];
  const timers = new Map<number, {callback: () => void; delay: number}>();
  const sockets: {url: string; closed: boolean}[] = [];
  let timerId = 0;
  const globals = {
    document: doc, window: events, location,
    history: {state: {}, replaceState(_state: unknown, _title: string, href: string) {location.href = href;}},
    sessionStorage: {getItem: (slot: string) => values.get(slot) ?? null, setItem: (slot: string, value: string) => {values.set(slot, value);}},
    setTimeout: (callback: () => void, delay: number) => {timers.set(++timerId, {callback, delay}); return timerId;},
    clearTimeout: (id: number) => {timers.delete(id);},
    MutationObserver: class {observe() {} disconnect() {}},
    WebSocket: class {
      static CLOSED = 3; static CLOSING = 2; readyState = 1; closed = false;
      constructor(public url: string) {sockets.push(this);}
      close() {this.closed = true;}
    },
    fetch: async (path: string, init?: RequestInit) => {
      requests.push({path, init});
      return Response.json({schema: WORKSPACE_SCHEMA, incarnation, targets});
    },
  };
  const old = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(globals)) {
    old.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  }
  const hold = new Set<string>();
  const mounts: {options: Parameters<Mount>[0]; panel: HTMLElement; ready: () => void; suspended: number; resumed: number; disposed: number}[] = [];
  const mountRig: Mount = options => {
    const paired = options.root.dataset.reviewScreen === 'compare';
    const shell = mountWorkspaceShell({compatibility:'rigStep1', paired});
    const panel = doc.createElement('div');
    panel.className = 'layout';
    options.root.replaceChildren(shell.header, panel);
    let ready!: () => void;
    const pending = new Promise<void>(done => {ready = done;});
    const entry = {options,panel,ready,suspended:0,resumed:0,disposed:0};
    mounts.push(entry);
    if (!hold.has(options.url.searchParams.get('input')!)) ready();
    return {ready:pending, suspend() {entry.suspended++;}, resume() {entry.resumed++;}, dispose() {entry.disposed++;}};
  };
  let stop: (() => void) | undefined;
  const app = () => doc.getElementById('app');
  const rail = () => app().querySelector('.owner-tabs');
  function runTimer(delay: number) {
    const scheduled = [...timers.entries()].find(([,timer]) => timer.delay === delay);
    if (!scheduled) return false;
    timers.delete(scheduled[0]);
    scheduled[1].callback();
    return true;
  }
  return {doc,root,app,rail,location,targets,requests,events,documentEvents,timers,sockets,mounts,mountRig,hold,runTimer,
    mount() {stop = mountOwnerWorkspace(root, mountRig);},
    stop() {stop?.();},
    tab(index: number) {return rail().children[index];},
    chosen() {return rail()?.children.find((tab: any) => tab.getAttribute('aria-selected') === 'true')?.dataset.targetKey;},
    notice() {return app().querySelector('#owner-notice')?.textContent;},
    select(index: number) {
      const event = new Event('click');
      Object.defineProperty(event, 'target', {value: rail().children[index]});
      rail().dispatchEvent(event);
    },
    close() {
      stop?.();
      unbindDomI18n();
      for (const [key, descriptor] of old) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
      setLinkLanguage(linkLanguage); setLanguagePreference(language);
    },
  };
}
async function until(condition: () => unknown) {
  const deadline = Date.now() + 1500;
  while (!condition() && Date.now() < deadline) await Bun.sleep(1);
  expect(Boolean(condition())).toBe(true);
}

test('owner binds the canonical grant and exact source to one retained shell, without leaking it to the owner URL', async () => {
  const h = await host();
  try {
    h.mount();
    await until(() => h.chosen() === first);
    const {options,panel} = h.mounts[0]!;
    expect(options.root).toBe(h.app());
    expect(options.url.href).toBe(origin + h.targets[0]!.entry);
    expect(options.access.route('/api/review')).toBe('/instances/'+first+'/api/review');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(capability), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
    const token = Buffer.from(await crypto.subtle.sign('HMAC', key,
      new TextEncoder().encode(WORKSPACE_TARGET_DOMAIN + '\0' + incarnation + '\0' + first))).toString('hex');
    expect(options.access.headers().get('X-Review-Capability')).toBe(token);
    expect(h.location.hash).toBe('');
    expect(h.requests[0]!.init?.headers).toEqual({'X-Review-Capability':capability});
    expect(h.app().querySelectorAll('header')).toHaveLength(1);
    expect(h.app().querySelectorAll('iframe')).toHaveLength(0);
    expect(h.app().querySelector('#package-title').textContent).toBe(h.targets[0]!.title);
    expect(h.doc.head.querySelector('title').getAttribute('translate')).toBe('no');
    expect(panel.getAttribute('aria-labelledby')).toBe(h.tab(0).id);
    expect(h.tab(0).getAttribute('aria-controls')).toBe(panel.id);
    expect(h.tab(0).title).toBe(h.targets[0]!.title);
    expect(h.tab(0).firstElementChild.textContent).toBe(h.targets[0]!.title);
    expect(h.tab(0).lastElementChild.hidden).toBe(true);
    expect(h.tab(0).textContent).not.toContain(h.targets[0]!.animation!);
  } finally {h.close();}
});

test('owner A → B → A holds the original screen, its mode nodes and draft and resumes only the connected target', async () => {
  const h = await host();
  try {
    h.mount(); await until(() => h.chosen() === first);
    const a = h.mounts[0]!, tabs = h.rail();
    const originalModes = h.app().querySelector('.mode-switch');
    const draft = {value:'Exact user draft'};
    Object.assign(a.panel,{draft});
    h.select(1); await until(() => h.chosen() === second);
    const b = h.mounts[1]!;
    expect(b.options.root.dataset.reviewScreen).toBe('compare');
    expect(a.options.root.isConnected).toBe(false);
    expect(a.suspended).toBe(1);
    expect(h.rail()).toBe(tabs);
    expect(h.app().querySelectorAll('header')).toHaveLength(1);
    expect(h.app().querySelector('.mode-switch')).not.toBe(originalModes);
    h.select(0); await until(() => h.chosen() === first);
    expect(h.mounts).toHaveLength(2);
    expect(h.app() as HTMLElement).toBe(a.options.root);
    expect(h.app().querySelector('.mode-switch')).toBe(originalModes);
    expect(Reflect.get(a.panel,'draft')).toBe(draft);
    expect([a.resumed,b.suspended,b.disposed]).toEqual([1,1,0]);
    expect(b.options.root.isConnected).toBe(false);
  } finally {h.close();}
});

test('an unavailable tab remains activatable, announces the exact refusal and cannot steal selection', async () => {
  const h = await host();
  h.targets[1]!.unavailable = 'WORKSPACE_SOURCE_CHANGED';
  try {
    h.mount(); await until(() => h.chosen() === first);
    const active = h.app();
    expect(h.tab(1).disabled).toBe(false);
    expect(h.tab(1).lastElementChild.textContent).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    h.select(1);
    expect(h.chosen()).toBe(first);
    expect(h.app()).toBe(active);
    expect(h.mounts).toHaveLength(1);
    expect(h.notice()).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    setLanguagePreference('ko');
    expect(h.tab(1).firstElementChild.textContent).toBe(h.targets[1]!.title);
    expect(h.tab(1).lastElementChild.textContent).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    expect(h.notice()).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    h.select(0); await until(() => h.notice() === '');
  } finally {h.close();}
});

test('a delayed completion from an older target revision cannot select it or overwrite the replacement', async () => {
  const h = await host();
  const revised = makeTarget(second,'d'.repeat(64));
  h.hold.add(second);
  h.hold.add(revised.contentHash);
  try {
    h.mount(); await until(() => h.chosen() === first);
    const a = h.mounts[0]!;
    h.select(1); await until(() => h.mounts.length === 2);
    const superseded = h.mounts[1]!;
    expect(h.chosen()).toBe(first);
    h.targets[1] = revised;
    expect(h.runTimer(1000)).toBe(true);
    await until(() => h.app() === a.options.root && superseded.disposed === 1);
    expect(h.notice()).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    h.select(1); await until(() => h.mounts.length === 3);
    const newer = h.mounts[2]!;
    superseded.ready();
    await Promise.resolve(); await Promise.resolve();
    expect(h.chosen()).toBe(first);
    expect(h.app() as HTMLElement).toBe(newer.options.root);
    expect(h.notice()).toBe(t('WORKSPACE_SOURCE_CHANGED'));
    newer.ready(); await until(() => h.chosen() === second);
    expect(h.notice()).toBe('');
    expect(newer.options.url.searchParams.get('input')).toBe(revised.contentHash);
    expect(superseded.options.root.isConnected).toBe(false);
  } finally {h.close();}
});

test('owner disposal stops its only lease and cancels delayed work without applying a stale screen', async () => {
  const h = await host();
  h.hold.add(second);
  try {
    h.mount(); h.runTimer(0); await until(() => h.chosen() === first);
    h.select(1); await until(() => h.mounts.length === 2);
    expect(h.sockets.map(socket => new URL(socket.url).pathname)).toEqual(['/workspace/live']);
    expect(h.events.count('pagehide')).toBe(1);
    h.stop(); h.stop();
    h.mounts[1]!.ready();
    await Promise.resolve();
    expect(h.mounts.map(mount => mount.disposed)).toEqual([1,1]);
    expect(h.chosen()).toBe(first);
    expect(h.timers.size).toBe(0);
    expect(h.events.count('pagehide')).toBe(0);
    expect(h.documentEvents.count('visibilitychange')).toBe(0);
    expect(h.requests.every(request => request.init?.signal?.aborted)).toBe(true);
    expect(h.sockets.map(socket => socket.closed)).toEqual([true]);
  } finally {h.close();}
});

test('the empty owner keeps the normal notice and a malformed stored owner grant is transmitted unchanged', async () => {
  const h = await host('historical malformed value');
  h.targets.length = 0;
  try {
    h.mount(); await until(() => h.timers.size === 2);
    expect(h.app().querySelector('.owner-empty').textContent).toBe('Select a target. Drafts stay with their original source.');
    expect(h.rail().hidden).toBe(true);
    expect(h.mounts).toHaveLength(0);
    expect(h.requests[0]!.init?.headers).toEqual({'X-Review-Capability':'historical malformed value'});
  } finally {h.close();}
});

test('marked entry boots the owner mount once and the bare entry boots only the direct rig mount', async () => {
  const mainPath = fileURLToPath(new URL('../web/main.ts', import.meta.url));
  const main = await readFile(mainPath, 'utf8');
  const anchor = 'const screenRoot=options?.root??document.getElementById(\'app\')!;';
  expect(main.split(anchor)).toHaveLength(2);
  const conditions = playBuildConditions();
  const built = await Bun.build({
    entrypoints:[mainPath],target:'browser',format:'esm',...(conditions.length?{conditions}:{}),
    plugins:[{name:'boot-rig-probe',setup(build) {
      build.onLoad({filter:/[/\\]web[/\\]main\.ts$/},()=>({loader:'ts',contents:main.replace(anchor,
        'if ((globalThis as any).__rigMountProbe) return (globalThis as any).__rigMountProbe(options);\n'+anchor)}));
    }}],
  });
  expect(built.success).toBe(true);
  const bundle = await built.outputs[0]!.text();
  expect(await entryHtml('workspace')).toContain('<div id="app" data-review-screen="workspace"></div>');
  expect(await entryHtml('rig')).toContain('<div id="app"></div>');
  for (const marked of [true,false]) {
    const h = await host();
    const mounts: (Parameters<Mount>[0] | undefined)[] = [];
    const globals = globalThis as typeof globalThis & {__rigMountProbe?: (value?: Parameters<Mount>[0]) => ReturnType<Mount>};
    globals.__rigMountProbe = options => {
      mounts.push(options);
      return options ? h.mountRig(options) : {dispose(){},suspend(){},resume(){},ready:Promise.resolve()};
    };
    try {
      if (marked) h.root.dataset.reviewScreen = 'workspace';
      await import('data:text/javascript;base64,'+Buffer.from(bundle+'\n// marked='+marked).toString('base64'));
      await until(() => mounts.length > 0);
      if (marked) await until(() => h.chosen() === first);
      expect(mounts).toHaveLength(1);
      expect(mounts[0]?.access.key).toBe(marked?first:undefined);
      expect(h.requests).toHaveLength(marked?1:0);
    } finally {
      h.events.dispatchEvent(new Event('pagehide'));
      delete globals.__rigMountProbe;
      h.close();
    }
  }
});
