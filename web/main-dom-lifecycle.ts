import {connectControl} from './control.ts';
import {onLanguageChange} from './i18n.ts';
import {clearPairCommentDetails} from './stage-comments.ts';

type ScreenDomLike = Pick<Document, 'getElementById' | 'querySelector' | 'querySelectorAll'>;

export interface ScreenLanguageRegistry {
  onScreenLanguage(refresh: () => void): () => void;
  setLanguageOnScreen(): void;
  dispose(): void;
}

/** Tracks language refresh callbacks per mounted screen so teardown releases every subscription. */
export function createScreenLanguageRegistry(
  isActive: () => boolean,
  applyDom: () => void,
  subscribe: (listener: () => void) => () => void = onLanguageChange,
): ScreenLanguageRegistry {
  const refreshers = new Set<() => void>();
  const unsubscribers = new Map<() => void, {release: () => void; unbind: () => void}>();
  let disposed = false;

  const onScreenLanguage = (refresh: () => void): (() => void) => {
    if (disposed) return () => {};
    const existing = unsubscribers.get(refresh);
    if (existing) return existing.release;
    refreshers.add(refresh);
    const unbind = subscribe(() => {
      if (!disposed && isActive()) refresh();
    });
    const entry = {
      unbind,
      release: () => {
        if (unsubscribers.get(refresh) !== entry) return;
        unsubscribers.delete(refresh);
        refreshers.delete(refresh);
        unbind();
      },
    };
    unsubscribers.set(refresh, entry);
    return entry.release;
  };

  const setLanguageOnScreen = (): void => {
    if (disposed) return;
    applyDom();
    for (const refresh of [...refreshers]) {
      if (!disposed) refresh();
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    const unbinds = [...unsubscribers.values()].map(entry => entry.unbind);
    unsubscribers.clear();
    refreshers.clear();
    for (const unbind of unbinds) unbind();
  };

  return {onScreenLanguage, setLanguageOnScreen, dispose};
}

/** Pause and release every active audio clip owned by a mounted screen. */
export function disposeAudioElements(audioPlaying: Set<HTMLAudioElement>): void {
  const active = [...audioPlaying];
  audioPlaying.clear();
  for (const audio of active) audio.pause();
}

/** Assign an event handler property and clear it on disposal only if it has not been replaced. */
export function bindOwnedHandler<T extends object, K extends keyof T>(
  target: T,
  key: K,
  handler: T[K] extends ((...args: infer A) => infer R) | null ? (...args: A) => R : Exclude<T[K], null>,
): () => void {
  const assigned = handler as T[K];
  target[key] = assigned;
  return () => {
    if (target[key] === assigned) target[key] = null as T[K];
  };
}

/** Schedule the next animation frame only when the screen remains eligible after stepping. */
export function scheduleNextFrame(
  canContinue: () => boolean,
  request: (callback: FrameRequestCallback) => number,
  callback: FrameRequestCallback,
): number {
  return canContinue() ? request(callback) : 0;
}

/** Hide single-rig chrome and relabel shared comparison transport controls when paired. */
export function mountPairedChromeCleanup(
  app: HTMLElement,
  el: (id: string) => HTMLElement,
  screenDom: ScreenDomLike,
): void {
  clearPairCommentDetails(screenDom);
  app.querySelector('.stage-footer')?.remove();
  for (const selector of ['.review-summary', '#checkpoint-detail', '#correction-controls', '#proposal-boundary', '#frame-controls']) {
    app.querySelector<HTMLElement>(selector)?.setAttribute('hidden', '');
  }
  el('time-label').id = 'time';
  el('scrub').setAttribute('aria-label', 'Shared comparison time');
  for (const id of ['animation-select', 'frame-label', 'frame-number', 'frame-jump', 'frame-scrub', 'package-context', 'block-tab-report-panel']) {
    app.querySelector<HTMLElement>('#' + id)?.setAttribute('hidden', '');
  }
}

export interface ManagedControlBinder {
  bind(adapter: Parameters<typeof connectControl>[0]): void;
  dispose(): void;
}

/** Connect agent control for a screen and dispose any previous binding before replacing it. */
export function createManagedControlBinder(options: {
  managed: boolean;
  screenRoot: HTMLElement;
  isActive: () => boolean;
  onWorkChange: (delta: number) => void;
  connect?: typeof connectControl;
}): ManagedControlBinder {
  const connect = options.connect ?? connectControl;
  let current: (() => void) | null = null;

  const dispose = (): void => {
    const previous = current;
    current = null;
    previous?.();
  };

  const bind = (adapter: Parameters<typeof connectControl>[0]): void => {
    dispose();
    if (!options.managed) {
      current = connect(adapter);
      return;
    }
    current = connect({
      ...adapter,
      root: options.screenRoot,
      visible: options.isActive,
      apply: async (command, signal) => {
        options.onWorkChange(1);
        try {
          await adapter.apply(command, signal);
        } finally {
          options.onWorkChange(-1);
        }
      },
    });
  };

  return {bind, dispose};
}
