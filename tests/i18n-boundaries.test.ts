import { expect, test } from 'bun:test';
import {
  applyDomI18n, bindDomI18n, getLanguage, getLanguagePreference, getLinkLanguage, setLanguagePreference,
  setLinkLanguage, setSourceAttribute, sourceAttribute, sourceTextContent, t, tr, unbindDomI18n,
} from '../web/i18n.ts';
import { makeTestDoc } from './helpers/i18n-dom.ts';

test('catalog misses and interpolation leave inherited accessors and sparse slots alone', () => {
  const inherited = { get constructor(): never { throw new Error('inherited named parameter read'); } };
  const params = Object.create(inherited) as Record<string, string>;
  Object.defineProperty(params, '__proto__', { value: 'own', enumerable: true });
  class Slots extends Array<number> {
    get 0(): never { throw new Error('inherited positional parameter read'); }
  }
  const slots = new Slots(3);
  slots[1] = 0;
  for (const lang of ['en', 'ko'] as const) {
    expect(t('__proto__', undefined, lang)).toBe('__proto__');
    expect(tr('constructor', lang)).toBe('constructor');
    expect(t('{constructor}|{__proto__}', params, lang)).toBe('{constructor}|own');
    expect(t('{0}|{1}|{2}', slots, lang)).toBe('{0}|0|{2}');
  }
});

test('a new aria-description replaces its cached source while ID-reference and data attributes stay literal', () => {
  const { doc, root } = makeTestDoc();
  const button = doc.createElement('button');
  const pre = doc.createElement('pre'), literal = doc.createElement('span');
  literal.textContent = 'Play';
  pre.append(literal);
  button.textContent = 'Play';
  button.setAttribute('aria-description', 'Play');
  const technical = ['aria-describedby', 'aria-controls', 'data-reason'];
  for (const attr of technical) button.setAttribute(attr, 'Pause');
  root.append(button, pre);

  let watched: string[] | undefined;
  const observer = Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver');
  const preference = getLanguagePreference(), link = getLinkLanguage(), language = getLanguage();
  const element = button as unknown as Element;
  try {
    Object.defineProperty(globalThis, 'MutationObserver', {
      configurable: true,
      value: class {
        observe(_root: Node, options: MutationObserverInit) { watched = options.attributeFilter; }
        disconnect() {}
      },
    });
    setLinkLanguage(null);
    setLanguagePreference('ko');
    bindDomI18n(root as unknown as Element);
    expect(watched).toContain('aria-description');
    expect(button.getAttribute('aria-description')).toBe('재생');
    expect(sourceAttribute(element, 'aria-description')).toBe('Play');
    expect(sourceTextContent(element)).toBe('Play');
    expect(literal.textContent).toBe('Play');
    expect(setSourceAttribute(element, 'aria-description', 'Pause')).toBe(true);
    expect(button.getAttribute('aria-description')).toBe('일시정지');

    button.setAttribute('aria-description', 'Play');
    expect(sourceAttribute(element, 'aria-description')).toBe('Play');
    applyDomI18n(element);
    expect(button.getAttribute('aria-description')).toBe('재생');
    setLanguagePreference('en');
    expect(button.getAttribute('aria-description')).toBe('Play');
    for (const attr of technical) {
      expect(watched).not.toContain(attr);
      expect(button.getAttribute(attr)).toBe('Pause');
    }
  } finally {
    unbindDomI18n();
    if (observer) Object.defineProperty(globalThis, 'MutationObserver', observer);
    else Reflect.deleteProperty(globalThis, 'MutationObserver');
    setLinkLanguage(link);
    setLanguagePreference(preference, { language });
  }
});

test('a document with no root and an empty text source are harmless', () => {
  const empty = { documentElement: null, body: null } as unknown as Document;
  expect(() => applyDomI18n(empty)).not.toThrow();
  expect(sourceTextContent(null)).toBe('');
  expect(sourceTextContent({ nodeType: 3, nodeValue: null } as Node)).toBe('');
});
