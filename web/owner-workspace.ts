import {WORKSPACE_TARGET_LIMIT, WORKSPACE_SCHEMA, WORKSPACE_TARGET_DOMAIN,
  type WorkspaceList, type WorkspaceTargetView} from '../src/open-workspace-contract.ts';
import {bindDomI18n, getLanguage, onLanguageChange, setLanguagePreference, setLinkLanguage, tr, unbindDomI18n} from './i18n.ts';
import {hashCapabilityAccess, instanceAccess, type InstanceAccess} from './instance-access.ts';
import {connectLiveWindow} from './live-connection.ts';
import {bindInspectorTabs, panelMake, type InspectorTabItem} from './view-controls.ts';
import {mountStatusBar, mountWorkspaceShell} from './workspace-ui.ts';

type RigScreen = {dispose(): void; suspend(): void; resume(): void | Promise<void>; ready: Promise<unknown>};
type MountRigScreen = (options: {root: HTMLElement; url: URL; access: InstanceAccess}) => RigScreen;
type TargetRevision = {incarnation: string; target: WorkspaceTargetView};
type RetainedTarget = TargetRevision & {root: HTMLElement; screen?: RigScreen; committed: boolean};

const emptyNotice = 'Select a target. Drafts stay with their original source.';
const sameRevision = (a: WorkspaceTargetView, b?: WorkspaceTargetView) =>
  a.key === b?.key && a.contentHash === b.contentHash && a.entry === b.entry;

function targetURL({incarnation, target}: TargetRevision): URL {
  const url = new URL(target.entry, location.origin);
  if (url.origin !== location.origin || url.pathname !== '/instances/' + target.key + '/' ||
      url.searchParams.get('handoff') !== target.key || url.searchParams.get('input') !== target.contentHash ||
      url.searchParams.get('workspace') !== incarnation) throw new Error('WORKSPACE_HOST_MISMATCH');
  return url;
}

async function targetGrant(secret: string, {incarnation, target}: TargetRevision): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(WORKSPACE_TARGET_DOMAIN + '\0' + incarnation + '\0' + target.key));
  return [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('');
}

export function mountOwnerWorkspace(root: HTMLElement, mountRigScreen: MountRigScreen): () => void {
  const shell = mountWorkspaceShell({compatibility: 'owner'});
  shell.title.hidden = true;
  shell.modeSwitch!.hidden = true;
  const tabs = panelMake('nav', {className: 'workspaces', hidden: true});
  tabs.classList.add('owner-tabs');
  tabs.setAttribute('role', 'tablist');
  const {message: noticeNode} = mountStatusBar({placement: 'inline', message: panelMake('p', {id: 'owner-notice', className: 'hint'})});
  const empty = panelMake('main', {className: 'owner-empty'}, noticeNode);
  const titleElement = document.head.querySelector('title');
  const titleTranslation = titleElement?.getAttribute('translate');
  titleElement?.setAttribute('translate', 'no');
  root.dataset.ownerWorkspace = 'empty';
  root.replaceChildren(shell.header, empty);

  let storage: Storage | null = null;
  try {storage = sessionStorage;} catch {}
  const capability = hashCapabilityAccess(new URL(location.href), 'rig-review-owner-workspace/1:' + location.origin,
    () => storage, href => history.replaceState(history.state, '', href), {strip: 'always-after-storage', storedValue: 'preserve', fallback: ''});
  const cancellation = new AbortController();
  const retained = new Map<string, RetainedTarget>();
  const items: InspectorTabItem[] = [];
  let current: WorkspaceList | null = null, selected: RetainedTarget | null = null, shown: RetainedTarget | null = null;
  let intent: TargetRevision | null = null, displayedRoot = root, notice = '', disposed = false;
  let activation: void | Promise<void>;
  let tabOffset = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookup = (key: string) => current?.targets.find(target => target.key === key);
  const isLatest = (request: TargetRevision) => {
    const latest = lookup(request.target.key);
    return !disposed && request === intent && current?.incarnation === request.incarnation &&
      !!latest && !latest.unavailable && sameRevision(request.target, latest);
  };

  function renderNotice() {
    const host = shown?.root ?? empty;
    noticeNode.classList.toggle('sr-only', !!shown);
    if (noticeNode.parentElement !== host) host.append(noticeNode);
    const message = tr(notice || (shown ? '' : emptyNotice));
    if (noticeNode.textContent !== message) noticeNode.textContent = message;
  }

  function paintSelection(cursor?: HTMLButtonElement) {
    const active = items.find(item => item.id === selected?.target.key)?.button;
    const panel = shown?.root.querySelector<HTMLElement>(':scope>.layout');
    if (panel && active && shown === selected) {
      panel.id ||= 'owner-target-panel';
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', active.id);
      active.setAttribute('aria-controls', panel.id);
    }
    const tabbable = cursor ?? active ?? items[0]?.button;
    for (const {button} of items) {
      button.setAttribute('aria-selected', String(button === active));
      button.tabIndex = button === tabbable ? 0 : -1;
      if (button !== active || !panel || shown !== selected) button.removeAttribute('aria-controls');
    }
  }

  function renderTabs() {
    const previous = new Map(items.map(item => [item.id, item]));
    const focused = items.find(item => item.button === document.activeElement)?.button;
    const next = (current?.targets ?? []).map((target, index): InspectorTabItem => {
      let item = previous.get(target.key);
      if (!item) {
        const title = panelMake('span'), status = panelMake('span');
        title.dataset.title = '';
        status.dataset.status = '';
        const button = panelMake('button', {id: 'owner-tab-' + target.key, type: 'button'}, title, status);
        button.dataset.targetKey = target.key;
        button.setAttribute('role', 'tab');
        button.setAttribute('translate', 'no');
        item = {id: target.key, button, panels: [], attribute: 'aria-selected'};
      }
      previous.delete(target.key);
      const {button} = item;
      button.title = target.title;
      button.firstElementChild!.textContent = target.title;
      const status = button.lastElementChild!;
      status.textContent = tr(target.unavailable ?? '');
      status.toggleAttribute('hidden', !target.unavailable);
      if (tabs.children[index] !== button) tabs.insertBefore(button, tabs.children[index] ?? null);
      return item;
    });
    for (const {button} of previous.values()) button.remove();
    items.splice(0, items.length, ...next);
    tabs.setAttribute('aria-label', tr('Review targets'));
    tabs.hidden = items.length === 0;
    displayedRoot.toggleAttribute('data-owner-multiple', items.length >= 2);
    paintSelection(tabs.contains(focused ?? null) ? focused : undefined);
  }

  function placeChrome() {
    renderNotice();
    displayedRoot.toggleAttribute('data-owner-multiple', items.length >= 2);
    const header = displayedRoot.querySelector<HTMLElement>(':scope>.topbar');
    if (!header) return;
    const title = header.querySelector<HTMLElement>('#package-title');
    const name = shown && (lookup(shown.target.key)?.title ?? shown.target.title);
    if (title && name != null) {
      title.setAttribute('translate', 'no');
      if (title.textContent !== name) title.textContent = name;
    }
    if (tabs.parentElement !== header) {
      header.append(tabs);
      tabs.scrollLeft = tabOffset;
    }
    const documentTitle = name ?? tr('rig review');
    if (titleElement && titleElement.textContent !== documentTitle) titleElement.textContent = documentTitle;
    paintSelection(items.find(item => item.button === document.activeElement)?.button);
  }

  function showNotice(message: string) {
    notice = message;
    renderNotice();
  }

  const chromeWatch = new MutationObserver(placeChrome);
  const watchChrome = () => {
    chromeWatch.disconnect();
    chromeWatch.observe(displayedRoot, {childList: true});
    if (titleElement) chromeWatch.observe(titleElement, {childList: true, characterData: true, subtree: true});
  };
  function present(entry: RetainedTarget | null, mount?: () => RigScreen): void | Promise<void> {
    if (shown === entry) return activation;
    const focused = items.find(item => item.button === document.activeElement)?.button;
    if (tabs.isConnected) tabOffset = tabs.scrollLeft;
    shown?.screen?.suspend();
    const next = entry?.root ?? root;
    displayedRoot.replaceWith(next);
    displayedRoot = next;
    shown = entry;
    activation = undefined;
    watchChrome();
    if (entry && mount) entry.screen = mount();
    placeChrome();
    focused?.focus({preventScroll: true});
    if (!mount) activation = entry?.screen?.resume();
    return activation;
  }

  async function restoreSelection() {
    const entry = selected;
    try {await present(entry);} catch {
      if (!disposed && selected === entry && shown === entry && !intent && !notice) showNotice('WORKSPACE_REQUEST_REFUSED');
    }
  }

  async function select(request: TargetRevision) {
    const {target} = request;
    let entry = retained.get(target.key);
    try {
      if (!entry) {
        const url = targetURL(request);
        const token = await targetGrant(capability, request);
        if (!isLatest(request)) return;
        if (retained.size >= WORKSPACE_TARGET_LIMIT) {refuseTarget('WORKSPACE_TARGET_LIMIT'); return;}
        url.hash = '#cap=' + token;
        const access = instanceAccess(url.href, storage, href => {url.href = href;});
        const targetRoot = panelMake('div', {id: root.id});
        targetRoot.dataset.ownerWorkspace = target.mode;
        if (target.mode === 'compare') targetRoot.dataset.reviewScreen = 'compare';
        entry = {...request, root: targetRoot, committed: false};
        retained.set(target.key, entry);
        present(entry, () => mountRigScreen({root: targetRoot, url, access}));
      } else {
        await present(entry);
        if (!isLatest(request)) return;
      }
      await entry.screen!.ready;
      if (!isLatest(request) || entry !== shown || entry !== retained.get(target.key)) return;
      entry.committed = true;
      selected = entry;
      intent = null;
      showNotice('');
      placeChrome();
    } catch {
      if (!isLatest(request)) return;
      intent = null;
      void restoreSelection();
      if (entry && entry !== selected) {
        retained.delete(target.key);
        entry.screen?.dispose();
      }
      bindDomI18n(document);
      showNotice('WORKSPACE_REQUEST_REFUSED');
    }
  }

  function refuseTarget(reason: string) {
    intent = null;
    void restoreSelection();
    showNotice(reason);
  }

  function requestTarget(key: string) {
    const target = lookup(key);
    if (disposed || !target || !current) return;
    if (target.unavailable) {refuseTarget(target.unavailable); return;}
    if (shown !== selected && shown?.target.key !== key) void restoreSelection();
    const request = {incarnation: current.incarnation, target};
    intent = request;
    void select(request);
  }

  function applyList(value: WorkspaceList) {
    const chooseInitial = !current?.targets.length;
    const previousSelection = selected;
    let refusal = '';
    current = value;
    if (intent && !isLatest(intent)) {
      refusal = lookup(intent.target.key)?.unavailable ?? 'WORKSPACE_SOURCE_CHANGED';
      intent = null;
    }
    const removed: RetainedTarget[] = [];
    for (const [key, entry] of retained) {
      const target = lookup(key);
      if (entry.incarnation === value.incarnation && sameRevision(entry.target, target) && (!target?.unavailable || entry.committed)) {
        if (selected === entry && target?.unavailable) refusal ||= target.unavailable;
        continue;
      }
      if (selected === entry) selected = null;
      retained.delete(key);
      removed.push(entry);
    }
    if (!intent || shown && removed.includes(shown)) void restoreSelection();
    for (const entry of removed) entry.screen?.dispose();
    if (removed.length) bindDomI18n(document);
    renderTabs();
    placeChrome();
    if (refusal) showNotice(refusal);
    if ((chooseInitial || previousSelection) && !selected && !intent && value.targets[0]) requestTarget(value.targets[0].key);
  }

  async function refresh() {
    try {
      if (!capability) {showNotice('WORKSPACE_CAPABILITY_REQUIRED'); return;}
      const response = await fetch('/workspace/api/targets', {
        headers: {'X-Review-Capability': capability}, signal: AbortSignal.any([cancellation.signal, AbortSignal.timeout(5000)]),
      });
      const value = await response.json() as WorkspaceList & {error?: string};
      if (disposed) return;
      if (!response.ok) {showNotice(value.error ?? 'WORKSPACE_REQUEST_REFUSED'); return;}
      if (value.schema !== WORKSPACE_SCHEMA || !Array.isArray(value.targets) || value.targets.length > WORKSPACE_TARGET_LIMIT ||
          current && current.incarnation !== value.incarnation) {refuseTarget('WORKSPACE_HOST_MISMATCH'); return;}
      if (JSON.stringify(value) !== JSON.stringify(current)) applyList(value);
    } catch {if (!disposed) showNotice('WORKSPACE_REQUEST_REFUSED');}
    finally {if (!disposed) timer = setTimeout(() => {void refresh();}, 1000);}
  }

  const tabEvents = bindInspectorTabs(() => {}, () => {}, {tabs: items, panels: [], root: tabs, activateRequest: requestTarget});
  tabs.addEventListener('scroll', () => {if (tabs.isConnected) tabOffset = tabs.scrollLeft;}, {passive: true});
  tabs.addEventListener('focusin', event => {
    const item = items.find(item => item.button === event.target);
    if (!item) return;
    paintSelection(item.button);
    item.button.scrollIntoView({block: 'nearest', inline: 'nearest'});
    const refusal = lookup(item.id)?.unavailable;
    if (refusal) refuseTarget(refusal);
  });
  tabs.addEventListener('focusout', event => {
    if (!(event.relatedTarget instanceof Node) || !tabs.contains(event.relatedTarget)) paintSelection();
  });

  const language = shell.language!;
  language.onchange = () => {setLinkLanguage(null); setLanguagePreference(language.value === 'ko' ? 'ko' : 'en');};
  const renderLanguage = () => {language.value = getLanguage(); renderTabs(); placeChrome();};
  const unlocalize = onLanguageChange(renderLanguage);
  const disconnect = connectLiveWindow({route: () => '/workspace/live'});
  const stop = () => {
    if (disposed) return;
    disposed = true;
    clearTimeout(timer);
    cancellation.abort();
    disconnect();
    unlocalize();
    chromeWatch.disconnect();
    tabEvents.dispose();
    shown?.screen?.suspend();
    for (const entry of retained.values()) entry.screen?.dispose();
    retained.clear();
    language.onchange = null;
    if (titleTranslation == null) titleElement?.removeAttribute('translate');
    else titleElement?.setAttribute('translate', titleTranslation);
    shell.dispose();
    unbindDomI18n();
    window.removeEventListener('pagehide', stop);
  };
  window.addEventListener('pagehide', stop, {once: true});
  renderLanguage();
  watchChrome();
  bindDomI18n(document);
  void refresh();
  return stop;
}
