import { expect, test } from 'bun:test';
import { rigPaneLabel } from '../src/frame-clock.ts';
import {
  applyDomI18n, bindDomI18n, getLanguagePreference, getLinkLanguage, setLanguagePreference,
  setLinkLanguage, setSourceAttribute, setSourceText, sourceAttribute, sourceTextContent, t, tr, unbindDomI18n,
} from '../web/i18n.ts';
import { getPatterns } from '../web/i18n-patterns.ts';
import { makeTestDoc } from './helpers/i18n-dom.ts';

test('#1482 required literals exclude punctuation misses and retain leading and trailing captures', () => {
  for (const lang of ['en', 'ko'] as const) {
    const patterns = getPatterns(lang);
    expect(patterns.length).toBeGreaterThan(0);
    expect(patterns.filter(p => '—'.includes(p.requiredLiteral))).toHaveLength(0);
    expect(tr('—', lang)).toBe('—');
    for (const key of ['{0} still bone', 'Explicit time {0} s is outside the current range of {1} s. No substitute time was used.']) {
      const args = [5, 4];
      const input = t(key, args, lang === 'ko' ? 'en' : 'ko');
      const output = t(key, args, lang);
      expect(output).not.toBe(input);
      expect(tr(input, lang)).toBe(output);
    }
  }
});

// Record every setter argument. A final-value check alone misses the transient English write.
function withLabel(check: (label: Element, writes: string[]) => void) {
  const { doc, root } = makeTestDoc();
  const label = doc.createElement('span');
  label.textContent = '—';
  root.append(label);
  const text = label.childNodes[0];
  if (!text || !('nodeValue' in text)) throw new Error('Missing text fixture');
  let shown = text.nodeValue;
  const writes: string[] = [];
  Object.defineProperty(text, 'nodeValue', {
    get: () => shown,
    set(value: string) { writes.push('text=' + value); shown = value; },
  });
  const set = label.setAttribute.bind(label);
  label.setAttribute = (key, value) => { writes.push(key + '=' + value); set(key, value); };

  const preference = getLanguagePreference(), link = getLinkLanguage();
  const observer = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  try {
    Object.defineProperty(globalThis, 'MutationObserver', {
      configurable: true, value: class { observe() {} disconnect() {} },
    });
    setLinkLanguage(null);
    setLanguagePreference('ko');
    bindDomI18n(root as unknown as Element);
    check(label as unknown as Element, writes);
  } finally {
    unbindDomI18n();
    if (observer) Object.defineProperty(globalThis, 'MutationObserver', observer);
    else Reflect.deleteProperty(globalThis, 'MutationObserver');
    setLinkLanguage(link);
    setLanguagePreference(preference);
  }
}

test('#1482 translated labels and titles write only the final value and keep the source across language changes', () => {
  withLabel((label, writes) => {
    const child = label.childNodes[0];
    for (const [source, shown] of [['Play', '재생'], ['Pause', '일시정지']] as const) {
      expect(setSourceText(label, source)).toBe(true);
      expect(setSourceAttribute(label, 'title', source)).toBe(true);
      expect(label.childNodes[0]).toBe(child);
      expect([label.textContent, label.getAttribute('title')]).toEqual([shown, shown]);
      expect([sourceTextContent(label), sourceAttribute(label, 'title')]).toEqual([source, source]);
      expect(writes.splice(0)).toEqual(['text=' + shown, 'title=' + shown]);
      expect(setSourceText(label, source)).toBe(false);
      expect(setSourceAttribute(label, 'title', source)).toBe(false);
      applyDomI18n(label);
      expect(writes).toEqual([]);
    }
    setLanguagePreference('en');
    expect([label.textContent, label.getAttribute('title')]).toEqual(['Pause', 'Pause']);
    expect(writes.sort()).toEqual(['text=Pause', 'title=Pause']);
  });
});

test('#1482 raw then translated writes double the setter count for the same rig frames', () => {
  withLabel((label, writes) => {
    const frames = Array.from({ length: 32 }, (_, i) =>
      rigPaneLabel({ hasPlayer: true, animation: 'dance', time: (i + 1) / 24, frame: null }));
    const control = frames.map(source => {
      label.childNodes[0]!.nodeValue = source;
      label.setAttribute('title', source);
      applyDomI18n(label);
      expect(label.textContent).not.toBe(source);
      return [label.textContent, label.getAttribute('title')];
    });
    const counts = () => ['text=', 'title='].map(prefix => writes.filter(w => w.startsWith(prefix)).length);
    expect(counts()).toEqual([64, 64]);
    writes.length = 0;
    for (const [i, source] of frames.entries()) {
      setSourceText(label, source);
      setSourceAttribute(label, 'title', source);
      expect([label.textContent, label.getAttribute('title')]).toEqual(control[i]);
      expect([sourceTextContent(label), sourceAttribute(label, 'title')]).toEqual([source, source]);
    }
    expect(counts()).toEqual([32, 32]);
  });
});

test('#1482 source writes respect translation exclusions and clear blank attributes', () => {
  withLabel((label, writes) => {
    label.setAttribute('translate', 'no');
    writes.length = 0;
    setSourceText(label, 'Play');
    setSourceAttribute(label, 'aria-label', 'Play');
    expect(writes.splice(0)).toEqual(['text=Play', 'aria-label=Play']);
    label.removeAttribute('translate');
    setSourceAttribute(label, 'aria-label', 'Pause');
    setSourceAttribute(label, 'aria-label', '');
    expect(writes).toEqual(['aria-label=일시정지', 'aria-label=']);
    expect(sourceAttribute(label, 'aria-label')).toBe('');
  });
});

test('#1482 translating one attribute also settles a pending sibling and preserves unrelated data', () => {
  withLabel((label, writes) => {
    label.setAttribute('aria-label', 'Play');
    writes.length = 0;
    setSourceAttribute(label, 'title', 'Pause');
    expect(writes.sort()).toEqual(['aria-label=재생', 'title=일시정지']);
    expect(sourceAttribute(label, 'aria-label')).toBe('Play');
    setSourceAttribute(label, 'data-id', 'Play');
    expect(label.getAttribute('data-id')).toBe('Play');
  });
});

test('#1482 an option with an implicit value is exempt based on the incoming text', () => {
  withLabel(() => {
    const { doc } = makeTestDoc();
    const select = doc.createElement('select'), option = doc.createElement('option');
    select.id = 'animation';
    option.textContent = ' ';
    Object.defineProperty(option, 'value', { get: () => option.textContent.trim() });
    select.append(option);
    setSourceText(option as unknown as Element, 'Play');
    expect(option.textContent).toBe('Play');
  });
});
