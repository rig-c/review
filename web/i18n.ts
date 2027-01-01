import { createDomI18n } from './i18n-binding.ts';
import { CONTEXT_LOWER_KEYS } from './i18n-dom.ts';
import { enCatalog } from './catalog-en.ts';
import { koCatalog } from './catalog-ko.ts';
import type { WorkspaceLanguage } from './workspace-preferences.ts';
import { currentLanguage, updateLanguage, type NavigatorLanguageLike, type ResolvedLanguage } from './i18n-language.ts';
import { getEnToKoMap, getKoToEnMap, getPatterns } from './i18n-patterns.ts';

export { CONTEXT_LOWER_KEYS, isExemptElement } from './i18n-dom.ts';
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
  domI18n.refresh();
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

const domI18n = createDomI18n(tr);

export function applyDomI18n(root: Document | Element | undefined = undefined): void {
  domI18n.applyDomI18n(root);
}

export function bindDomI18n(root?: Document | Element | null): void {
  domI18n.bindDomI18n(root);
}

export function unbindDomI18n(): void {
  domI18n.unbindDomI18n();
}

export function sourceTextContent(node: Node | null | undefined): string {
  return domI18n.sourceTextContent(node);
}

export function setSourceText(node: Element, value: string): boolean {
  return domI18n.setSourceText(node, value);
}

export function sourceAttribute(el: Element, attr: string): string | null {
  return domI18n.sourceAttribute(el, attr);
}

export function setSourceAttribute(el: Element, attr: string, value: string): boolean {
  return domI18n.setSourceAttribute(el, attr, value);
}
