import type { ResolvedLanguage } from './i18n-language.ts';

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

/** Lowercase identifiers belong to the source except in these label and option contexts. */
export function allowsTextTranslation(parent: Element, enText: string): boolean {
  const enTrimmed = enText.trim().replace(/ \*$/, '');
  if (CONTEXT_LOWER_KEYS.has(enTrimmed) || (/^[a-z0-9_.-]+$/.test(enTrimmed) && enTrimmed !== 'none')) {
    const parentTag = parent.tagName?.toUpperCase();
    return parentTag === 'LABEL' ||
      (parentTag === 'SPAN' && (enTrimmed === 'vs' || Boolean(parent.parentElement?.classList?.contains('cloth-field')))) ||
      (parentTag === 'OPTION' &&
        (enTrimmed === 'silhouette' ||
          enTrimmed === 'box' ||
          enTrimmed === 'front' ||
          enTrimmed === 'back' ||
          parent.parentElement?.id === 'cuts-add' ||
          parent.parentElement?.getAttribute?.('data-cuts-add') === 'draw'));
  }
  return true;
}

interface DomVisitor {
  element(el: Element, lang: ResolvedLanguage): void;
  text(node: Node, lang: ResolvedLanguage): void;
  settled(record: MutationRecord): boolean;
}

export function applySubtree(rootEl: Element, lang: ResolvedLanguage, visitor: DomVisitor, fallback?: Document): void {
  visitor.element(rootEl, lang);
  const elements = typeof rootEl.querySelectorAll === 'function' ? rootEl.querySelectorAll('*') : null;
  if (elements) {
    for (const el of elements) {
      visitor.element(el, lang);
    }
  }
  const doc = rootEl.ownerDocument ?? fallback;
  if (doc && typeof doc.createTreeWalker === 'function') {
    const walker = doc.createTreeWalker(rootEl, 4 /* NodeFilter.SHOW_TEXT */);
    let current: Node | null;
    while ((current = walker.nextNode())) {
      visitor.text(current, lang);
    }
  }
}

export function applyMutations(mutations: MutationRecord[], lang: ResolvedLanguage, visitor: DomVisitor): void {
  for (const m of mutations) {
    if (visitor.settled(m)) continue;
    if (m.type === 'characterData') {
      visitor.text(m.target, lang);
    } else if (m.type === 'attributes' && m.target.nodeType === 1) {
      visitor.element(m.target as Element, lang);
    } else if (m.type === 'childList') {
      if (m.target.nodeType === 1) {
        visitor.element(m.target as Element, lang);
      }
      for (const added of m.addedNodes) {
        if (added.nodeType === 3) {
          visitor.text(added, lang);
        } else if (added.nodeType === 1) {
          applySubtree(added as Element, lang, visitor);
        }
      }
    }
  }
}
