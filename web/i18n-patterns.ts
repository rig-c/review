import { enCatalog } from './catalog-en.ts';
import { koCatalog } from './catalog-ko.ts';
import type { ResolvedLanguage } from './i18n-language.ts';

interface TranslationMaps {
  readonly enToKo: ReadonlyMap<string, string>;
  readonly koToEn: ReadonlyMap<string, string>;
}
let maps: TranslationMaps | undefined;

function ensureMaps(): TranslationMaps {
  if (maps) return maps;
  const enToKoMap = new Map<string, string>();
  const koToEnMap = new Map<string, string>();
  for (const [en, ko] of Object.entries(koCatalog)) {
    enToKoMap.set(en, ko);
    if (!koToEnMap.has(ko) || en === ko) {
      koToEnMap.set(ko, en);
    }
  }
  // Semantic keys have display values too; already rendered refusals must round-trip without expanding the key again.
  for (const [key, english] of Object.entries(enCatalog)) {
    if (english === key) continue;
    const korean = koCatalog[key];
    if (korean === undefined) continue;
    enToKoMap.set(english, korean);
    koToEnMap.set(korean, english);
  }
  for (const [en, ko] of Object.entries(koCatalog)) {
    if (en.startsWith(' · ') && ko.startsWith(' · ')) {
      const enSub = en.slice(3);
      const koSub = ko.slice(3);
      if (!enToKoMap.has(enSub)) enToKoMap.set(enSub, koSub);
      if (!koToEnMap.has(koSub)) koToEnMap.set(koSub, enSub);
    }
    if (/^ \([^(){}]+\)$/.test(en) && /^ \([^(){}]+\)$/.test(ko)) {
      const enPre = `{0}${en}`;
      const koPre = `{0}${ko}`;
      if (!enToKoMap.has(enPre)) enToKoMap.set(enPre, koPre);
      if (!koToEnMap.has(koPre)) koToEnMap.set(koPre, enPre);
    }
    const enCode = /^([A-Z][A-Z0-9_]{2,}):\s+([\s\S]+)$/.exec(en);
    const koCode = /^([A-Z][A-Z0-9_]{2,}):\s+([\s\S]+)$/.exec(ko);
    if (enCode && koCode && enCode[1] === koCode[1]) {
      const enDetail = enCode[2]!;
      const koDetail = koCode[2]!;
      if (!enToKoMap.has(enDetail)) enToKoMap.set(enDetail, koDetail);
      if (!koToEnMap.has(koDetail)) koToEnMap.set(koDetail, enDetail);
    }
    const enTrim = en.trim();
    const koTrim = ko.trim();
    if (enTrim && koTrim && (enTrim !== en || koTrim !== ko) && !/^[a-z0-9_.-]+$/.test(enTrim)) {
      if (!enToKoMap.has(enTrim)) enToKoMap.set(enTrim, koTrim);
      if (!koToEnMap.has(koTrim)) koToEnMap.set(koTrim, enTrim);
    }
    if (en.endsWith('.') && !en.endsWith('..') && ko.endsWith('.') && !ko.endsWith('..')) {
      const enNoDot = en.slice(0, -1);
      const koNoDot = ko.slice(0, -1);
      if (enNoDot && koNoDot) {
        if (!enToKoMap.has(enNoDot)) enToKoMap.set(enNoDot, koNoDot);
        if (!koToEnMap.has(koNoDot)) koToEnMap.set(koNoDot, enNoDot);
      }
    }
  }
  maps = { enToKo: enToKoMap, koToEn: koToEnMap };
  return maps;
}

export function getEnToKoMap(): ReadonlyMap<string, string> {
  return ensureMaps().enToKo;
}

export function getKoToEnMap(): ReadonlyMap<string, string> {
  return ensureMaps().koToEn;
}

interface CompiledPattern {
  readonly regex: RegExp;
  readonly requiredLiteral: string;
  readonly paramOrder: readonly number[];
  readonly targetTemplate: string;
  readonly literalLength: number;
}

let enToKoPatterns: readonly CompiledPattern[] | null = null;
let koToEnPatterns: readonly CompiledPattern[] | null = null;

function buildPatterns(fromCatalog: Readonly<Record<string, string>>, toCatalog: Readonly<Record<string, string>>): readonly CompiledPattern[] {
  const list: CompiledPattern[] = [];
  const tokenRe = /\{(\d+)\}/g;
  for (const key of Object.keys(fromCatalog)) {
    const srcPattern = fromCatalog[key];
    const dstPattern = toCatalog[key];
    if (!srcPattern || !dstPattern || srcPattern === dstPattern) continue;
    if (!srcPattern.includes('{0}')) continue;
    const literalOnly = srcPattern.replace(tokenRe, '').trim();
    const alphaKoOnly = literalOnly.replace(/[^A-Za-z가-힣]+/g, '');
    // Skip bare structural patterns that have no alphabetic or Korean words of their own
    if (alphaKoOnly.length === 0 || alphaKoOnly === '의') {
      continue;
    }
    const paramOrder: number[] = [];
    const hasDotSep = srcPattern.includes(' · ') && literalOnly.length > 8;
    const charUnit = hasDotSep
      ? '[\\s\\S]'
      : alphaKoOnly.length < 2
        ? '(?:(?!\\. |\\n| · )[\\s\\S])'
        : '(?:(?! · )[\\s\\S])';
    const isShortOpenEnded =
      /^\{\d+\} [A-Za-z가-힣()/+-]+ \{\d+\}$/.test(srcPattern) &&
      literalOnly.length < 10 &&
      !literalOnly.includes('·') &&
      !literalOnly.includes(':');
    let regexBody = '^';
    // Every chunk outside a placeholder is mandatory, even beside an optional capture.
    let requiredLiteral = '';
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let prevWasOptionalPrefix = false;
    tokenRe.lastIndex = 0;
    while ((match = tokenRe.exec(srcPattern)) !== null) {
      const literalChunk = srcPattern.slice(lastIndex, match.index);
      if (literalChunk.length > requiredLiteral.length) requiredLiteral = literalChunk;
      regexBody += literalChunk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      paramOrder.push(Number(match[1]));
      const tokenStart = match.index;
      lastIndex = match.index + match[0].length;
      const isAtEnd = lastIndex === srcPattern.length;
      const afterToken = srcPattern.slice(lastIndex);
      const beforeToken = srcPattern.slice(0, tokenStart);
      const nextIsToken = afterToken.startsWith('{');
      const isOptionalPrefix: boolean =
        (tokenStart === 0 || (beforeToken.endsWith('}') && prevWasOptionalPrefix)) &&
        (/^(?:Readings of |retarget |build |빌드 )/.test(afterToken) ||
          /^\{\d+\}(?: op\b| ops\b| 작업\b|build |빌드 | \{\d+\} \+ (?:compile|컴파일) | 측정: )/.test(afterToken));
      const prevIsNonPrefixToken = beforeToken.endsWith('}') && !prevWasOptionalPrefix;
      const isAttachedAfterWord = /(?:[a-z가-힣]|[A-Z]{2}|[)\]]|\}\u2026)$/.test(beforeToken);
      const isAttachedBeforePunct = /^(?:[.,):;]| · | — )/.test(afterToken);
      const isOptionalSuffix =
        prevIsNonPrefixToken ||
        (isAttachedAfterWord && (isAttachedBeforePunct || nextIsToken || isAtEnd));
      // A bare space opens a suffix only after a literal: beside another placeholder it would split that placeholder's value.
      const spaceDelim = beforeToken.endsWith('}') ? '' : '| ';
      const optDelim = '(?:|(?: · | — | \\(|, |; |\\[| —' + spaceDelim + ')' + charUnit + '*?)';
      const optDelimEnd = '(?:|(?: · | — | \\(|, |; |\\[| —' + spaceDelim + ')' + charUnit + '*)';
      regexBody += isShortOpenEnded
        ? '([^\\s]+)'
        : isOptionalPrefix
          ? `(${charUnit}*?)`
          : isOptionalSuffix
            ? isAtEnd
              ? `(${optDelimEnd})`
              : `(${optDelim})`
            : isAtEnd
              ? `(${charUnit}*)`
              : `(${charUnit}+?)`;
      prevWasOptionalPrefix = isOptionalPrefix;
    }
    const tail = srcPattern.slice(lastIndex);
    if (tail.length > requiredLiteral.length) requiredLiteral = tail;
    regexBody += tail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$';
    try {
      list.push({
        regex: new RegExp(regexBody),
        requiredLiteral,
        paramOrder,
        targetTemplate: dstPattern,
        literalLength: literalOnly.length
      });
    } catch {
      // Ignore malformed pattern
    }
  }
  list.sort((a, b) => b.literalLength - a.literalLength);
  return list;
}

export function getPatterns(lang: ResolvedLanguage): readonly CompiledPattern[] {
  // #356: return the compiled list before expanding the catalogs (that expansion walked every entry on each
  // uncached translation, and a string that changes every played frame is always uncached).
  const cached = lang === 'ko' ? enToKoPatterns : koToEnPatterns;
  if (cached) return cached;
  const { enToKo } = ensureMaps();
  const expandedEn: Record<string, string> = Object.create(null);
  const expandedKo: Record<string, string> = Object.create(null);
  for (const [en, ko] of enToKo.entries()) {
    expandedEn[en] = en;
    expandedKo[en] = ko;
  }
  if (lang === 'ko') {
    if (!enToKoPatterns) enToKoPatterns = buildPatterns(expandedEn, expandedKo);
    return enToKoPatterns;
  }
  if (!koToEnPatterns) koToEnPatterns = buildPatterns(expandedKo, expandedEn);
  return koToEnPatterns;
}
