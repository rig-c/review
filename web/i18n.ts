import { enCatalog } from './catalog-en.ts';
import { koCatalog } from './catalog-ko.ts';
import type { WorkspaceLanguage } from './workspace-preferences.ts';
import { currentLanguage, updateLanguage, type NavigatorLanguageLike, type ResolvedLanguage } from './i18n-language.ts';
import { getEnToKoMap, getKoToEnMap, getPatterns } from './i18n-patterns.ts';

export {
  getLanguage, getLanguagePreference, getLinkLanguage, languageFromSearch, resolveLanguage,
  setLinkLanguage, syncDocumentLanguage, type NavigatorLanguageLike, type ResolvedLanguage
} from './i18n-language.ts';

const listeners = new Set<(lang: ResolvedLanguage) => void>();

export function setLanguagePreference(
  preference: WorkspaceLanguage,
  nav?: NavigatorLanguageLike | null
): ResolvedLanguage {
  const resolved = updateLanguage(preference, nav);
  if (boundRoot) {
    applyDomI18n(boundRoot);
  }
  for (const listener of listeners) {
    listener(resolved);
  }
  return resolved;
}

export function onLanguageChange(listener: (lang: ResolvedLanguage) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function t(
  key: string,
  params?: Readonly<Record<string, string | number>> | readonly (string | number)[],
  lang: ResolvedLanguage = currentLanguage
): string {
  const catalog = lang === 'ko' ? koCatalog : enCatalog;
  if (!params) {
    const direct = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
    if (direct !== undefined) return direct;
    return tr(key, lang);
  }
  const template = Object.hasOwn(catalog, key) ? catalog[key] : Object.hasOwn(enCatalog, key) ? enCatalog[key] : key;
  return template.replace(/\{(\w+)\}/g, (full, token: string) => {
    if (Array.isArray(params)) {
      const idx = Number(token);
      return Number.isInteger(idx) && idx >= 0 && idx < params.length && Object.hasOwn(params, idx) ? String(params[idx]) : full;
    }
    const rec = params as Readonly<Record<string, string | number>>;
    return Object.hasOwn(rec, token) ? String(rec[token]) : full;
  });
}

const KNOWN_SHORT_PROSE = new Set([
  'applied',
  'pending',
  'reused',
  'keyed',
  'off',
  'active',
  'pass',
  'error',
  'none',
  'blink',
  'not read',
  'not drawn',
  'not loaded',
  'not set',
  'no diff',
  'no bone',
  'no blink',
  'no turn',
  'no ribs',
  'no range',
  'no counts',
  'no chain',
  'no base'
]);

function shouldTranslateCapturedArg(arg: string, lang: ResolvedLanguage): boolean {
  const trimmed = arg.trim();
  if (!trimmed) return false;
  if (/^-?\d+(\.\d+)?(\s*(s|ms|px|°|×))?$/.test(trimmed)) return false;
  if (/^[0-9a-f]{7,64}…?$/i.test(trimmed)) return false;
  if (lang === 'ko') {
    // Bare single-token lowercase identifier (like a bone/slot/animation name) stays untouched unless in KNOWN_SHORT_PROSE
    if (/^[a-z0-9_.-]+$/.test(trimmed) && !KNOWN_SHORT_PROSE.has(trimmed)) return false;
    if (Object.hasOwn(koCatalog, trimmed) && koCatalog[trimmed] !== trimmed) return true;
    if (Object.hasOwn(koCatalog, arg) && koCatalog[arg] !== arg) return true;
    if (/^[a-z0-9_.-]+$/i.test(trimmed) && !KNOWN_SHORT_PROSE.has(trimmed)) return false;
    return /[A-Za-z]{2,}/.test(trimmed) && (trimmed.includes(' ') || trimmed.includes('·') || trimmed.includes('('));
  }
  const koToEn = getKoToEnMap();
  if (koToEn.has(trimmed) || koToEn.has(arg)) return true;
  return /[가-힣]/.test(trimmed);
}

function translateCore(text: string, lang: ResolvedLanguage, depth: number): string {
  if (!text || depth > 4) return text;
  if (lang === 'ko') {
    if (getKoToEnMap().has(text)) return text;
    const exact = getEnToKoMap().get(text);
    if (exact !== undefined) return exact;
  } else {
    if (getEnToKoMap().has(text)) return text;
    const rev = getKoToEnMap().get(text);
    if (rev !== undefined) return rev;
  }

  // Preserve leading/trailing whitespace if the trimmed version matches
  const leadMatch = /^(\s+)([\s\S]*?)(\s*)$/.exec(text) || /^(\s*)([\s\S]*?)(\s+)$/.exec(text);
  if (leadMatch && (leadMatch[1] || leadMatch[3])) {
    const inner = leadMatch[2];
    if (inner) {
      const innerTranslated = translateCore(inner, lang, depth + 1);
      if (innerTranslated !== inner) {
        return `${leadMatch[1]}${innerTranslated}${leadMatch[3]}`;
      }
    }
  }

  // Preserve required-field ' *' suffix across translation
  if (text.endsWith(' *')) {
    const stem = text.slice(0, -2);
    if (stem) {
      const translatedStem = translateCore(stem, lang, depth + 1);
      if (translatedStem !== stem) {
        return `${translatedStem} *`;
      }
    }
  }

  // Bare seconds readout '<number> s' <-> '<number>초'
  if (lang === 'ko') {
    const secMatch = /^(-?\d+(?:\.\d+)?) s$/.exec(text);
    if (secMatch) return `${secMatch[1]}초`;
  } else {
    const secMatch = /^(-?\d+(?:\.\d+)?)초$/.exec(text);
    if (secMatch) return `${secMatch[1]} s`;
  }

  // Preserve ERROR_CODE: <detail> prefix before wildcard pattern matching
  const codeMatch = /^([A-Z][A-Z0-9_]{2,}):\s+([\s\S]+)$/.exec(text);
  if (codeMatch) {
    const code = codeMatch[1]!;
    const detail = codeMatch[2]!;
    const translatedDetail = translateCore(detail, lang, depth + 1);
    if (translatedDetail !== detail) {
      return `${code}: ${translatedDetail}`;
    }
  }

  // Try parameterized patterns
  const patterns = getPatterns(lang);
  for (const pat of patterns) {
    if (!text.includes(pat.requiredLiteral)) continue;
    const m = pat.regex.exec(text);
    if (!m) continue;
    const values = new Map<number, string>();
    for (let i = 0; i < pat.paramOrder.length; i++) {
      const idx = pat.paramOrder[i]!;
      const rawArg = m[i + 1] ?? '';
      const translatedArg = shouldTranslateCapturedArg(rawArg, lang)
        ? translateCore(rawArg, lang, depth + 1)
        : rawArg;
      values.set(idx, translatedArg);
    }
    return pat.targetTemplate.replace(/\{(\d+)\}/g, (full, d: string) => {
      const idx = Number(d);
      return values.has(idx) ? values.get(idx)! : full;
    });
  }

  // Compound delimiters: '\n', ' · ', '; '
  for (const sep of ['\n', ' · ', '; ']) {
    if (text.includes(sep)) {
      const parts = text.split(sep);
      let changed = false;
      const sidePrefix =
        sep === ' · ' && /^(?:[◈◇]\s+)?[AB]$/.test(parts[0]?.trim() ?? '');
      const slotIdx = sep === ' · ' ? (sidePrefix ? 1 : 0) : -1;
      const mapped = parts.map((part, idx) => {
        if (
          (idx === slotIdx && /^[a-z0-9_.-]+$/.test(part.trim()) && !KNOWN_SHORT_PROSE.has(part.trim())) ||
          (sep === ' · ' && CONTEXT_LOWER_KEYS.has(part.trim()))
        ) {
          return part;
        }
        if (sep === ' · ' && idx > slotIdx) {
          if (lang === 'ko' && part === 'drawn') {
            changed = true;
            return '그려짐';
          }
          if (lang === 'en' && part === '그려짐') {
            changed = true;
            return 'drawn';
          }
        }
        const next = translateCore(part, lang, depth + 1);
        if (next !== part) changed = true;
        return next;
      });
      if (changed) return mapped.join(sep);
    }
  }

  return text;
}

/**
 * #347: `tr` is pure over the catalogs, which are built once and never change. Animate re-applies the same
 * strings on every played frame (the DOM observer re-translates each rewritten title, label and text), and a
 * string with no exact entry walks every parameterized pattern, so the results are memoized per language.
 */
const TR_CACHE_LIMIT = 8192;
const trCache: Record<ResolvedLanguage, Map<string, string>> = { en: new Map(), ko: new Map() };

export function tr(raw: string, lang: ResolvedLanguage = currentLanguage): string {
  if (!raw) return raw;
  const cache = trCache[lang];
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  const out = translateCore(raw, lang, 0);
  if (cache.size >= TR_CACHE_LIMIT) cache.clear();
  cache.set(raw, out);
  return out;
}

// DOM binding state
let boundRoot: Document | Element | null = null;
let domObserver: MutationObserver | null = null;
let isApplyingDom = false;

const textNodeSource = new WeakMap<Node, { en: string; lastApplied: string }>();
const elementHintSource = new WeakMap<Element, { enHtml: string; lastAppliedHtml: string }>();
const elementAttrSource = new WeakMap<Element, Map<string, { en: string; lastApplied: string }>>();

// #342: `aria-description` carries a disabled control's reason (the chest tools, unavailable layouts), so it follows the language too.
const TRANSLATED_ATTRS = ['aria-label', 'title', 'placeholder', 'aria-valuetext', 'aria-description'] as const;

function normalizeHtmlKey(html: string): string {
  return html.replace(/\s+/g, ' ').trim();
}

export const CONTEXT_LOWER_KEYS = new Set([
  'back',
  'bone',
  'box',
  'from',
  'front',
  'root',
  'silhouette',
  'slot',
  'tip',
  'to',
  'turbulence',
  'vs'
]);

export function isExemptElement(el: Element | null): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (cur.getAttribute?.('translate') === 'no') return true;
    const id = cur.id;
    if (
      id === 'target-names' ||
      id === 'feedback-target-names' ||
      id === 'lm-bones' ||
      id === 'applied-diff' ||
      id === 'trace'
    ) {
      return true;
    }
    const cls = typeof cur.className === 'string' ? cur.className : '';
    if (
      cls.includes('feedback-summary') ||
      cls.includes('feedback-heading') ||
      cls.includes('feedback-json') ||
      cls.includes('stage-comment-summary') ||
      cls.includes('part-slot-name') ||
      cls.includes('animation-lane-label') ||
      cls.includes('animation-tree-bone-name') ||
      cls.includes('stage-comment-pin') ||
      cls.includes('stage-hover-label')
    ) {
      return true;
    }
    const tag = cur.tagName?.toUpperCase();
    const parentCls = typeof cur.parentElement?.className === 'string' ? cur.parentElement.className : '';
    if (tag === 'BUTTON' && parentCls.includes('stage-comment-item')) {
      return true;
    }
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'KBD') {
      return true;
    }
    if (tag === 'CODE') {
      const parentHint = cur.closest('p.hint');
      if (!parentHint) return true;
    }
    if (tag === 'OPTION') {
      const parentSelect = cur.parentElement;
      const selectId = parentSelect?.id;
      if (
        (selectId === 'animation' ||
          selectId === 'animation-select' ||
          selectId === 'bones-select' ||
          selectId === 'weights-bone' ||
          selectId === 'mesh-segment-bone' ||
          selectId === 'chest-0-bone' ||
          selectId === 'chest-1-bone' ||
          selectId === 'person-select' ||
          parentSelect?.getAttribute?.('data-cuts-add') === 'from' ||
          Boolean(parentSelect?.closest?.('#rig-fields-region'))) &&
        (cur as HTMLOptionElement).value !== ''
      ) {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

function applyElementI18n(el: Element, lang: ResolvedLanguage, pending?: { attr: string; value: string }): void {
  if (!el || typeof el.getAttribute !== 'function' || isExemptElement(el)) {
    if (pending) el.setAttribute(pending.attr, pending.value);
    return;
  }

  // Check attributes
  let attrMap = elementAttrSource.get(el);
  for (const attr of TRANSLATED_ATTRS) {
    const writing = pending?.attr === attr;
    const val = writing ? pending.value : el.getAttribute(attr);
    if (val === null || !val.trim()) continue;
    if (!attrMap) {
      attrMap = new Map();
      elementAttrSource.set(el, attrMap);
    }
    const existing = attrMap.get(attr);
    let enVal: string;
    if (!existing || (val !== existing.lastApplied && val !== existing.en)) {
      enVal = getKoToEnMap().get(val) ?? tr(val, 'en');
    } else {
      enVal = existing.en;
    }
    const nextVal = lang === 'ko' ? tr(enVal, 'ko') : enVal;
    attrMap.set(attr, { en: enVal, lastApplied: nextVal });
    if (writing || val !== nextVal) {
      el.setAttribute(attr, nextVal);
    }
  }

  // Check rich <p class="hint"> with inline markup
  if (el.tagName?.toUpperCase() === 'P' && el.classList?.contains('hint') && el.children.length > 0) {
    const currentHtml = normalizeHtmlKey(el.innerHTML);
    const existingHint = elementHintSource.get(el);
    let enHtml: string | undefined;
    if (existingHint && (currentHtml === existingHint.lastAppliedHtml || currentHtml === existingHint.enHtml)) {
      enHtml = existingHint.enHtml;
    } else if (Object.hasOwn(koCatalog, currentHtml)) {
      enHtml = currentHtml;
    } else {
      const rev = getKoToEnMap().get(currentHtml);
      if (rev !== undefined) enHtml = rev;
    }
    if (enHtml !== undefined) {
      const nextHtml = lang === 'ko' && Object.hasOwn(koCatalog, enHtml) ? koCatalog[enHtml] : enHtml;
      const normalizedNext = normalizeHtmlKey(nextHtml);
      elementHintSource.set(el, { enHtml, lastAppliedHtml: normalizedNext });
      if (currentHtml !== normalizedNext) {
        el.innerHTML = nextHtml;
      }
    }
  }
}

function applyTextNodeI18n(node: Node, lang: ResolvedLanguage): void {
  const raw = node.nodeValue;
  if (!raw) return;
  const nextText = translatedText(node, lang, raw);
  if (raw !== nextText) node.nodeValue = nextText;
}

function translatedText(node: Node, lang: ResolvedLanguage, raw: string): string {
  const parent = node.parentElement;
  if (!parent || isExemptElement(parent)) return raw;
  const parentTagUpper = parent.tagName?.toUpperCase();
  if (parentTagUpper === 'PRE' || parentTagUpper === 'TEXTAREA' || parent.closest?.('pre, textarea')) {
    return raw;
  }
  if (parentTagUpper === 'P' && parent.classList?.contains('hint') && elementHintSource.has(parent)) {
    return raw;
  }
  if (!raw.trim()) return raw;

  const existing = textNodeSource.get(node);
  let enText: string;
  if (!existing || (raw !== existing.lastApplied && raw !== existing.en)) {
    const trimmed = raw.trim();
    const revTrimmed = getKoToEnMap().get(trimmed);
    if (revTrimmed !== undefined) {
      const lead = /^(\s*)/.exec(raw)?.[1] ?? '';
      const trail = /(\s*)$/.exec(raw)?.[1] ?? '';
      enText = `${lead}${revTrimmed}${trail}`;
    } else {
      enText = tr(raw, 'en');
    }
  } else {
    enText = existing.en;
  }

  const enTrimmed = enText.trim().replace(/ \*$/, '');
  if (CONTEXT_LOWER_KEYS.has(enTrimmed) || (/^[a-z0-9_.-]+$/.test(enTrimmed) && enTrimmed !== 'none')) {
    const parentTag = parent.tagName?.toUpperCase();
    const allow =
      parentTag === 'LABEL' ||
      (parentTag === 'SPAN' && (enTrimmed === 'vs' || Boolean(parent.parentElement?.classList?.contains('cloth-field')))) ||
      (parentTag === 'OPTION' &&
        (enTrimmed === 'silhouette' ||
          enTrimmed === 'box' ||
          enTrimmed === 'front' ||
          enTrimmed === 'back' ||
          parent.parentElement?.id === 'cuts-add' ||
          parent.parentElement?.getAttribute?.('data-cuts-add') === 'draw'));
    if (!allow) return raw;
  }

  const nextText = lang === 'ko' ? tr(enText, 'ko') : enText;
  textNodeSource.set(node, { en: enText, lastApplied: nextText });
  return nextText;
}

export function sourceTextContent(node: Node | null | undefined): string {
  if (!node) return '';
  if (node.nodeType === 3) {
    const entry = textNodeSource.get(node);
    const raw = node.nodeValue ?? '';
    if (entry && (raw === entry.lastApplied || raw === entry.en)) return entry.en;
    return tr(raw, 'en');
  }
  const children = node.childNodes;
  if (children && children.length === 1 && children[0]?.nodeType === 3) {
    return sourceTextContent(children[0]);
  }
  const raw = node.textContent ?? '';
  return raw ? tr(raw, 'en') : '';
}

/**
 * #347: write `value` (English source) as the element's text only when its source text differs. Callers write
 * English and the DOM observer shows it translated, so comparing against `textContent` is always unequal under
 * a translated UI and a played frame would rewrite (and re-translate) unchanged text.
 */
export function setSourceText(node: Element, value: string): boolean {
  const count = node.childNodes?.length ?? 0;
  if (count <= 1 && sourceTextContent(node) === value) return false;
  // #356: a lone text child keeps its node (a characterData change, not a childList swap that wakes every
  // subtree observer), and the text is translated here, so the DOM observer has nothing left to do.
  const only = count === 1 ? node.childNodes[0] : null;
  if (only && only.nodeType === 3) {
    // An option's exemption can depend on its value, which can itself come from the new text.
    if (!node.closest?.('option') && translateNow(() => {
      only.nodeValue = translatedText(only, currentLanguage, value);
    })) return true;
    only.nodeValue = value;
  } else node.textContent = value;
  const written = node.childNodes?.[0];
  if (written && written.nodeType === 3) translateNow(() => applyTextNodeI18n(written, currentLanguage));
  return true;
}

/** #356: apply the observer's own translation at the write, so the frame's mutation records arrive already settled. */
function translateNow(apply: () => void): boolean {
  if (!domObserver || isApplyingDom) return false;
  isApplyingDom = true;
  try {
    apply();
    return true;
  } finally {
    isApplyingDom = false;
  }
}

/** #356: a record whose node already shows what the observer would write (it was translated at the write). */
function settledRecord(m: MutationRecord): boolean {
  if (m.type === 'characterData') {
    const entry = textNodeSource.get(m.target);
    return !!entry && m.target.nodeValue === entry.lastApplied;
  }
  if (m.type === 'attributes' && m.attributeName && m.target.nodeType === 1) {
    const entry = elementAttrSource.get(m.target as Element)?.get(m.attributeName);
    return !!entry && (m.target as Element).getAttribute(m.attributeName) === entry.lastApplied;
  }
  return false;
}

/** #347: an attribute's English source: what the caller last wrote, before the DOM observer translated it. */
export function sourceAttribute(el: Element, attr: string): string | null {
  const current = typeof el.getAttribute === 'function' ? el.getAttribute(attr) : null;
  const entry = elementAttrSource.get(el)?.get(attr);
  return entry && current === entry.lastApplied ? entry.en : current;
}

/** #347: the attribute counterpart of `setSourceText`, for attributes the DOM observer translates. */
export function setSourceAttribute(el: Element, attr: string, value: string): boolean {
  if (sourceAttribute(el, attr) === value) return false;
  // Resolve the changed attribute from its source before writing, still settling its siblings and rich hints.
  if (value.trim() && TRANSLATED_ATTRS.some(name => name === attr) &&
      translateNow(() => applyElementI18n(el, currentLanguage, { attr, value }))) return true;
  el.setAttribute(attr, value);
  translateNow(() => applyElementI18n(el, currentLanguage));
  return true;
}

export function applyDomI18n(root: Document | Element = boundRoot ?? document): void {
  if (!root || isApplyingDom) return;
  isApplyingDom = true;
  try {
    const lang = currentLanguage;
    if ('documentElement' in root && root.documentElement) {
      root.documentElement.lang = lang;
    }
    const rootEl: Element | null =
      'documentElement' in root && root.documentElement
        ? root.documentElement
        : 'body' in root && (root as Document).body
          ? (root as Document).body
          : 'getAttribute' in root
            ? (root as Element)
            : null;
    if (!rootEl) return;

    applyElementI18n(rootEl, lang);
    const elements = typeof rootEl.querySelectorAll === 'function' ? rootEl.querySelectorAll('*') : null;
    if (elements) {
      for (const el of elements) {
        applyElementI18n(el, lang);
      }
    }

    const doc = 'ownerDocument' in rootEl && rootEl.ownerDocument ? rootEl.ownerDocument : (root as Document);
    if (doc && typeof doc.createTreeWalker === 'function') {
      const walker = doc.createTreeWalker(rootEl, 4 /* NodeFilter.SHOW_TEXT */);
      let current: Node | null;
      while ((current = walker.nextNode())) {
        applyTextNodeI18n(current, lang);
      }
    }
  } finally {
    isApplyingDom = false;
  }
}

/** Stop following DOM writes (the counterpart of `bindDomI18n`). */
export function unbindDomI18n(): void {
  domObserver?.disconnect();
  domObserver = null;
  boundRoot = null;
}

export function bindDomI18n(root?: Document | Element | null): void {
  const target = root === undefined ? (typeof document !== 'undefined' ? document : null) : root;
  if (!target) return;
  boundRoot = target;
  applyDomI18n(target);

  if (domObserver) {
    domObserver.disconnect();
    domObserver = null;
  }
  if (typeof MutationObserver !== 'undefined') {
    const observeTarget =
      'documentElement' in target && target.documentElement
        ? target.documentElement
        : 'body' in target && (target as Document).body
          ? (target as Document).body
          : target;
    if (observeTarget) {
      domObserver = new MutationObserver((mutations) => {
        if (isApplyingDom) return;
        isApplyingDom = true;
        try {
          const lang = currentLanguage;
          for (const m of mutations) {
            if (settledRecord(m)) continue;
            if (m.type === 'characterData') {
              applyTextNodeI18n(m.target, lang);
            } else if (m.type === 'attributes' && m.target.nodeType === 1) {
              applyElementI18n(m.target as Element, lang);
            } else if (m.type === 'childList') {
              if (m.target.nodeType === 1) {
                applyElementI18n(m.target as Element, lang);
              }
              for (const added of m.addedNodes) {
                if (added.nodeType === 3) {
                  applyTextNodeI18n(added, lang);
                } else if (added.nodeType === 1) {
                  const el = added as Element;
                  applyElementI18n(el, lang);
                  const descendants = el.querySelectorAll?.('*');
                  if (descendants) {
                    for (const d of descendants) applyElementI18n(d, lang);
                  }
                  const doc = el.ownerDocument;
                  if (doc && typeof doc.createTreeWalker === 'function') {
                    const w = doc.createTreeWalker(el, 4);
                    let n: Node | null;
                    while ((n = w.nextNode())) applyTextNodeI18n(n, lang);
                  }
                }
              }
            }
          }
        } finally {
          isApplyingDom = false;
        }
      });
      domObserver.observe(observeTarget, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [...TRANSLATED_ATTRS]
      });
    }
  }
}

