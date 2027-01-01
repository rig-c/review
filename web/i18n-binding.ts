import { allowsTextTranslation, applyMutations, applySubtree, isExemptElement } from './i18n-dom.ts';
import { currentLanguage, type ResolvedLanguage } from './i18n-language.ts';
import { getKoToEnMap } from './i18n-patterns.ts';
import { koCatalog } from './catalog-ko.ts';

// #342: `aria-description` carries a disabled control's reason (the chest tools, unavailable layouts), so it follows the language too.
const TRANSLATED_ATTRS = ['aria-label', 'title', 'placeholder', 'aria-valuetext', 'aria-description'] as const;

function normalizeHtmlKey(html: string): string {
  return html.replace(/\s+/g, ' ').trim();
}

export function createDomI18n(tr: (raw: string, lang: ResolvedLanguage) => string) {
  let boundRoot: Document | Element | null = null;
  let domObserver: MutationObserver | null = null;
  let isApplyingDom = false;

  const textNodeSource = new WeakMap<Node, { en: string; lastApplied: string }>();
  const elementHintSource = new WeakMap<Element, { enHtml: string; lastAppliedHtml: string }>();
  const elementAttrSource = new WeakMap<Element, Map<string, { en: string; lastApplied: string }>>();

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
    if (parentTagUpper === 'PRE' || parentTagUpper === 'TEXTAREA' ||
        (parent.closest && parent.closest('pre, textarea'))) {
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

    if (!allowsTextTranslation(parent, enText)) return raw;

    const nextText = lang === 'ko' ? tr(enText, 'ko') : enText;
    textNodeSource.set(node, { en: enText, lastApplied: nextText });
    return nextText;
  }

  function sourceTextContent(node: Node | null | undefined): string {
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
  function setSourceText(node: Element, value: string): boolean {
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
  function sourceAttribute(el: Element, attr: string): string | null {
    const current = typeof el.getAttribute === 'function' ? el.getAttribute(attr) : null;
    const entry = elementAttrSource.get(el)?.get(attr);
    return entry && current === entry.lastApplied ? entry.en : current;
  }

  /** #347: the attribute counterpart of `setSourceText`, for attributes the DOM observer translates. */
  function setSourceAttribute(el: Element, attr: string, value: string): boolean {
    if (sourceAttribute(el, attr) === value) return false;
    // Resolve the changed attribute from its source before writing, still settling its siblings and rich hints.
    if (value.trim() && TRANSLATED_ATTRS.some(name => name === attr) &&
        translateNow(() => applyElementI18n(el, currentLanguage, { attr, value }))) return true;
    el.setAttribute(attr, value);
    translateNow(() => applyElementI18n(el, currentLanguage));
    return true;
  }

  const domVisitor = { element: applyElementI18n, text: applyTextNodeI18n, settled: settledRecord };

  function applyDomI18n(root: Document | Element = boundRoot ?? document): void {
    if (!root || isApplyingDom) return;
    isApplyingDom = true;
    try {
      const lang = currentLanguage;
      if ('documentElement' in root && root.documentElement && root.documentElement.lang !== lang) {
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

      applySubtree(rootEl, lang, domVisitor, root as Document);
    } finally {
      isApplyingDom = false;
    }
  }

  /** Stop following DOM writes (the counterpart of `bindDomI18n`). */
  function unbindDomI18n(): void {
    domObserver?.disconnect();
    domObserver = null;
    boundRoot = null;
  }

  function bindDomI18n(root?: Document | Element | null): void {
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
            applyMutations(mutations, lang, domVisitor);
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

  function refresh(): void {
    if (boundRoot) applyDomI18n(boundRoot);
  }

  return { applyDomI18n, bindDomI18n, refresh, setSourceAttribute, setSourceText, sourceAttribute, sourceTextContent, unbindDomI18n };
}
