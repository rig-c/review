import { enCatalog } from '../../web/catalog-en.ts';
import { koCatalog } from '../../web/catalog-ko.ts';
import { isExemptElement, tr } from '../../web/i18n.ts';

interface WebStringExemption {
  readonly file: string;
  readonly match: string;
  readonly reason: string;
}

interface HardcodedStringViolation {
  readonly file: string;
  readonly line: number;
  readonly kind: 'html-text' | 'html-attr' | 'ts-string';
  readonly text: string;
}

export const WEB_STRING_EXEMPTIONS: readonly WebStringExemption[] = [
  {
    file: 'web/index.html',
    match: 'boob_r',
    reason: 'Canonical rig bone identifier example on chest region right bone input.'
  },
  {
    file: 'web/index.html',
    match: 'boob_l',
    reason: 'Canonical rig bone identifier example on chest region left bone input.'
  },
  {
    file: 'web/index.html',
    match: '● R',
    reason: 'Right chest region compact coordinate symbol badge.'
  },
  {
    file: 'web/index.html',
    match: '● L',
    reason: 'Left chest region compact coordinate symbol badge.'
  },
  {
    file: 'web/compare.ts',
    match: 'Frames: {0}–{1} (inclusive; explicit producer frame numbers)',
    reason: 'Exported Markdown issue body stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Inspection context:',
    reason: 'Exported Markdown issue body heading stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Ordered A/B and reference provenance:',
    reason: 'Exported Markdown issue body heading stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Ordered compare provenance:',
    reason: 'Exported Markdown issue body heading stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Side: {0}',
    reason: 'Exported Markdown issue body field stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Target: {0} / {1}',
    reason: 'Exported Markdown issue body field stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Validation warnings (must be corrected before submission):',
    reason: 'Exported Markdown issue body heading stays English and byte-identical across languages (Bar 6).'
  },
  {
    file: 'web/compare.ts',
    match: 'Validation warnings:',
    reason: 'Exported Markdown issue body heading stays English and byte-identical across languages (Bar 6).'
  }
];

// Bar 1: Catalogue parity check
export function assertCatalogParity(
  en: Readonly<Record<string, string>> = enCatalog,
  ko: Readonly<Record<string, string>> = koCatalog
): void {
  const enKeys = Object.keys(en);
  const koKeys = new Set(Object.keys(ko));
  for (const key of enKeys) {
    if (!koKeys.has(key)) {
      throw new Error(`CATALOG_MISSING_KEY: koCatalog is missing key ${JSON.stringify(key)}`);
    }
  }
  const enKeySet = new Set(enKeys);
  for (const key of koKeys) {
    if (!enKeySet.has(key)) {
      throw new Error(`CATALOG_EXTRA_KEY: koCatalog has key absent from enCatalog: ${JSON.stringify(key)}`);
    }
  }
  const phRe = /\{\d+\}/g;
  for (const key of enKeys) {
    const enVal = en[key]!;
    const koVal = ko[key]!;
    if (!koVal || typeof koVal !== 'string') {
      throw new Error(`CATALOG_EMPTY_VALUE: koCatalog key ${JSON.stringify(key)} has empty value`);
    }
    const enPh = [...new Set(enVal.match(phRe) ?? [])].sort().join(',');
    const koPh = [...new Set(koVal.match(phRe) ?? [])].sort().join(',');
    if (enPh !== koPh) {
      throw new Error(
        `CATALOG_PLACEHOLDER_MISMATCH: key ${JSON.stringify(key)} has placeholders [${enPh}] in en vs [${koPh}] in ko`
      );
    }
  }
}

// Bar 2: Hardcoded visible string check across web/*.html and web/*.ts
function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

function isSingleSymbolOrKeycap(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.length === 1) return true;
  if (/^[-0-9.,:/×°%+–—?·✓○↗◇●\s]+$/.test(t)) return true;
  return false;
}

function isExemptString(
  file: string,
  text: string,
  exemptions: readonly WebStringExemption[]
): boolean {
  for (const ex of exemptions) {
    if (ex.file === file && (ex.match === '*' || ex.match === text)) {
      return true;
    }
  }
  return false;
}

function tokenizeTsStrings(source: string): ReadonlyArray<{ line: number; norm: readonly string[]; contextBefore: string }> {
  const results: Array<{ line: number; norm: readonly string[]; contextBefore: string }> = [];
  let i = 0;
  const n = source.length;
  let line = 1;

  function canStartRegex(pos: number): boolean {
    let j = pos - 1;
    while (j >= 0 && /\s/.test(source[j]!)) j--;
    if (j < 0) return true;
    const ch = source[j]!;
    if ('([{,;:=!&|?+-*~^%<>'.includes(ch)) return true;
    const wordMatch = /[A-Za-z_$][A-Za-z0-9_$]*$/.exec(source.slice(Math.max(0, j - 15), j + 1));
    if (wordMatch && ['return', 'throw', 'case', 'typeof', 'void', 'delete', 'in', 'of', 'new'].includes(wordMatch[0])) {
      return true;
    }
    return false;
  }

  function skipTemplateExpr(start: number): { end: number; expr: string; lines: number } {
    let j = start;
    let depth = 1;
    let addedLines = 0;
    while (j < n && depth > 0) {
      const ch = source[j]!;
      if (ch === '\n') addedLines++;
      if (ch === "'" || ch === '"' || ch === '`') {
        const q = ch;
        j++;
        while (j < n && source[j] !== q) {
          if (source[j] === '\n') addedLines++;
          if (source[j] === '\\') {
            j += 2;
            continue;
          }
          if (q === '`' && source[j] === '$' && source[j + 1] === '{') {
            const sub = skipTemplateExpr(j + 2);
            addedLines += sub.lines;
            j = sub.end;
            continue;
          }
          j++;
        }
        j++;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      j++;
    }
    return { end: j, expr: source.slice(start, j - 1), lines: addedLines };
  }

  while (i < n) {
    const ch = source[i]!;
    if (ch === '\n') {
      line++;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i + 1 < n && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === '/' && canStartRegex(i)) {
      i++;
      let inClass = false;
      while (i < n) {
        if (source[i] === '\n' && !inClass) break;
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        else if (source[i] === '/' && !inClass) {
          i++;
          while (i < n && /[a-z]/i.test(source[i]!)) i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const startLine = line;
      const contextBefore = source.slice(Math.max(0, i - 48), i);
      const q = ch;
      i++;
      let val = '';
      while (i < n && source[i] !== q) {
        if (source[i] === '\n') line++;
        if (source[i] === '\\') {
          const next = source[i + 1];
          if (next === 'n') val += '\n';
          else if (next === 't') val += '\t';
          else if (next !== undefined) val += next;
          i += 2;
          continue;
        }
        val += source[i]!;
        i++;
      }
      i++;
      results.push({ line: startLine, norm: [val], contextBefore });
      continue;
    }
    if (ch === '`') {
      const startLine = line;
      const contextBefore = source.slice(Math.max(0, i - 48), i);
      i++;
      let variants: Array<{ text: string; nextIdx: number }> = [{ text: '', nextIdx: 0 }];
      while (i < n && source[i] !== '`') {
        if (source[i] === '\n') line++;
        if (source[i] === '\\') {
          const next = source[i + 1];
          const app = next === 'n' ? '\n' : next === 't' ? '\t' : (next ?? '');
          variants = variants.map((v) => ({ text: v.text + app, nextIdx: v.nextIdx }));
          i += 2;
          continue;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          const sub = skipTemplateExpr(i + 2);
          line += sub.lines;
          i = sub.end;
          const pluralMatch = /\?\s*(['"])(|s|es)\1\s*:\s*(['"])(|s|es)\3\s*$/.exec(sub.expr.trim());
          if (pluralMatch) {
            const a = pluralMatch[2]!;
            const b = pluralMatch[4]!;
            const expanded: Array<{ text: string; nextIdx: number }> = [];
            for (const v of variants) {
              expanded.push({ text: v.text + a, nextIdx: v.nextIdx });
              expanded.push({ text: v.text + b, nextIdx: v.nextIdx });
            }
            variants = expanded;
          } else {
            variants = variants.map((v) => ({ text: `${v.text}{${v.nextIdx}}`, nextIdx: v.nextIdx + 1 }));
          }
          continue;
        }
        const c = source[i]!;
        variants = variants.map((v) => ({ text: v.text + c, nextIdx: v.nextIdx }));
        i++;
      }
      i++;
      results.push({ line: startLine, norm: variants.map((v) => v.text), contextBefore });
      continue;
    }
    i++;
  }
  return results;
}

function isNonVisibleTsToken(s: string, contextBefore: string): boolean {
  const t = s.trim();
  if (!t || !/[A-Za-z]{2,}/.test(t)) return true;
  if (/(?:from\s+|import\s*\(\s*)$/.test(contextBefore)) return true;
  if (/(?:querySelector(?:All)?|closest|matches|getElementById|createElement(?:NS)?|getAttribute|setAttribute|removeAttribute|hasAttribute|addEventListener|removeEventListener|classList\.(?:add|remove|toggle|contains))\s*\(\s*$/.test(contextBefore)) {
    return true;
  }
  if (/\.className\s*=\s*$/.test(contextBefore)) return true;
  if (!s.includes(' ')) {
    // Single-token string without spaces: only capitalized UI words (>= 2 letters) are visible labels
    if (!/^[A-Z][a-z]+$/.test(s)) return true;
    if (
      s === 'AbortError' ||
      s === 'Canvas2D' ||
      s === 'WebGL' ||
      s === 'Bearer' ||
      s === 'Space' ||
      s === 'Backspace' ||
      s === 'Enter' ||
      s === 'Escape' ||
      s === 'Home' ||
      s === 'End'
    ) {
      return true;
    }
    return false;
  }
  if (
    s.startsWith('[data-') ||
    s.startsWith('.animation-') ||
    s.startsWith('.mode-switch') ||
    s.startsWith('#') ||
    s.startsWith('(prefers-') ||
    s.startsWith('input[') ||
    s.startsWith('option[') ||
    s.startsWith('button,input') ||
    s.startsWith('textarea,select') ||
    s.startsWith('dialog[open]') ||
    s.startsWith('[role=separator]') ||
    s.startsWith('calc(') ||
    s.startsWith('minmax(') ||
    s.startsWith('radial-gradient(') ||
    s.startsWith('translate(') ||
    s.startsWith('scale(') ||
    s.startsWith('var(')
  ) {
    return true;
  }
  if (
    s === ' workspace-side-' ||
    s === 'workspace-separator workspace-' ||
    s === '|inspector-' ||
    s === 'sticky-header settings-header' ||
    s === 'sticky-header workspace-drawer-header' ||
    s === 'animation-key-lane readonly-lane-track' ||
    s === 'animation-readonly-badge animation-readonly-subrow' ||
    s === 'error idle-refusal' ||
    s === 'hint animation-key-empty' ||
    s === 'hint error physics-reason' ||
    s === 'hint pending' ||
    s === 'hint rebuild-drop-notice' ||
    s === 'mesh-region selected' ||
    s === 'physics-control idle-period' ||
    s === 'physics-control idle-period pending' ||
    s === 'physics-control mesh-param' ||
    s === 'physics-control mesh-param pending' ||
    s === 'physics-control pending' ||
    s === 'physics-table idle-table' ||
    s === 'physics-table physics-locked-table' ||
    s === 'physics-toggle mesh-param-toggle' ||
    s === 'physics-toggle pending' ||
    s === 'reading-tick {0}' ||
    s === 'readings-line scratch' ||
    s === 'readings-line {0}{1}' ||
    s === 'rig-fields-arc inward' ||
    s === 'rig-fields-arc outward' ||
    s === 'rig-fields-handle {0}' ||
    s === 'row requirements-bar' ||
    s === 'row retarget-translate' ||
    s === 'tick-swatch scratch' ||
    s === 'tick-swatch {0}' ||
    s === 'bones-anchor pending' ||
    s === 'cloth-field pending' ||
    s === '0px 0px' ||
    s === '600 11px ui-monospace, monospace' ||
    s === '.json,application/json' ||
    s === 'Bearer ' ||
    s === ' C{0} {1} {2} {3} {4} {5}' ||
    s === ' H{0} V{1}' ||
    s === ' s⁻¹' ||
    s === ' ms' ||
    s === 'a, b, …' ||
    s === '{0}px {1}px minmax(0,1fr) {2}px {3}px'
  ) {
    return true;
  }
  return false;
}

export function checkWebHardcodedStrings(
  files: ReadonlyArray<{ path: string; content: string }>,
  options?: {
    readonly catalog?: Readonly<Record<string, string>>;
    readonly exemptions?: readonly WebStringExemption[];
  }
): {
  readonly ok: boolean;
  readonly violations: readonly HardcodedStringViolation[];
  readonly exemptions: readonly WebStringExemption[];
} {
  const catalog = options?.catalog ?? enCatalog;
  const exemptions = options?.exemptions ?? WEB_STRING_EXEMPTIONS;

  for (const ex of exemptions) {
    if (!ex.file || !ex.match || !ex.reason || !ex.reason.trim()) {
      throw new Error(`I18N_EXEMPTION_REASON_REQUIRED: exemption for ${ex.file} (${ex.match}) is missing a reason`);
    }
  }

  const violations: HardcodedStringViolation[] = [];

  for (const file of files) {
    const relPath = file.path.replace(/\\/g, '/');
    if (
      relPath === 'web/catalog-en.ts' ||
      relPath === 'web/catalog-ko.ts' ||
      relPath === 'web/i18n.ts' ||
      isExemptString(relPath, '*', exemptions)
    ) {
      continue;
    }

    if (relPath.endsWith('.html')) {
      const src = file.content;
      // 1. Check attributes (aria-label, title, placeholder)
      const attrRe = /\b(aria-label|title|placeholder)="([^"]+)"/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(src)) !== null) {
        const rawVal = m[2]!.replace(/\s+/g, ' ').trim();
        const decodedVal = decodeHtmlEntities(rawVal);
        if (isSingleSymbolOrKeycap(decodedVal)) continue;
        if (catalog[rawVal] !== undefined || catalog[decodedVal] !== undefined) continue;
        if (isExemptString(relPath, rawVal, exemptions) || isExemptString(relPath, decodedVal, exemptions)) continue;
        const line = src.slice(0, m.index).split('\n').length;
        violations.push({ file: relPath, line, kind: 'html-attr', text: decodedVal });
      }

      // 2. Check rich <p class="hint"> blocks and strip matched ones before text-node scan
      const strippedHints = src.replace(/<p class="hint[^"]*">([\s\S]*?)<\/p>/g, (full, inner: string) => {
        const normInner = inner.replace(/\s+/g, ' ').trim();
        const decodedInner = decodeHtmlEntities(normInner);
        if (catalog[normInner] !== undefined || catalog[decodedInner] !== undefined) {
          return '\n'.repeat(full.split('\n').length - 1);
        }
        return full;
      });

      // 3. Check remaining text nodes
      const textRe = />([^<]+)</g;
      while ((m = textRe.exec(strippedHints)) !== null) {
        const normTxt = decodeHtmlEntities(m[1]!.replace(/\s+/g, ' ').trim());
        if (isSingleSymbolOrKeycap(normTxt)) continue;
        if (catalog[normTxt] !== undefined) continue;
        if (isExemptString(relPath, normTxt, exemptions)) continue;
        const line = strippedHints.slice(0, m.index).split('\n').length;
        violations.push({ file: relPath, line, kind: 'html-text', text: normTxt });
      }
    } else if (relPath.endsWith('.ts')) {
      const tokens = tokenizeTsStrings(file.content);
      for (const tok of tokens) {
        for (const variant of tok.norm) {
          if (variant.startsWith('<') && variant.includes('>')) {
            // Inline HTML snippet in TS: check its attributes and text nodes
            const subRes = checkWebHardcodedStrings(
              [{ path: `${relPath}#inline.html`, content: variant }],
              { catalog, exemptions }
            );
            for (const v of subRes.violations) {
              violations.push({ file: relPath, line: tok.line, kind: 'ts-string', text: v.text });
            }
            continue;
          }
          if (isNonVisibleTsToken(variant, tok.contextBefore)) continue;
          if (catalog[variant] !== undefined) continue;
          if (isExemptString(relPath, variant, exemptions)) continue;
          violations.push({ file: relPath, line: tok.line, kind: 'ts-string', text: variant });
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    exemptions
  };
}

interface KoreanDomViolation {
  readonly kind: 'text' | 'title' | 'aria-label' | 'placeholder';
  readonly reason: 'half-translated' | 'untranslated-english';
  readonly tag: string;
  readonly id: string;
  readonly text: string;
}

interface KoreanDomContext {
  readonly kind?: 'text' | 'title' | 'aria-label' | 'placeholder';
  readonly tag?: string;
  readonly id?: string;
  readonly cls?: string;
}

const CONTEXT_LOWER_KEYS = new Set('back bone box from front root silhouette slot tip to turbulence vs'.split(' '));

const SINGLE_WORD_FIELD_IDS = new Set([
  'strength',
  'damping',
  'inertia',
  'mass',
  'wind',
  'gravity',
  'mix',
  'limit',
  'chains',
  'links',
  'translate',
  'part',
  'parts',
  'grid',
  'stray',
  'exponent',
  'rule',
  'floor',
  'amp',
  'period',
  'phase',
  'base',
  'lag',
  'squash',
  'brow_drop',
  'loop',
  'legs',
  'rest',
  'as',
  'short',
  'bends',
  'stance',
  'x',
  'y',
  'rotate',
  'rx',
  'ry',
  'rz',
  'tx',
  'ty',
  'sx',
  'sy',
  'dx',
  'dy'
]);

const ENGLISH_PROSE_WORDS = new Set([
  'no',
  'not',
  'the',
  'by',
  'of',
  'in',
  'to',
  'for',
  'with',
  'from',
  'at',
  'on',
  'is',
  'are',
  'was',
  'were',
  'be',
  'or',
  'and',
  'then',
  'into',
  'across',
  'built',
  'accepts',
  'installed',
  'reader',
  'compiled',
  'binding',
  'regions',
  'stops',
  'sequence',
  'absent',
  'blink',
  'image',
  'video',
  'pose',
  'inspect',
  'planted',
  'untranslated'
]);

let koCatalogValueSet: Set<string> | null = null;
function getKoCatalogValueSet(): Set<string> {
  if (!koCatalogValueSet) {
    const vals: string[] = [];
    for (const v of Object.values(koCatalog)) {
      vals.push(v.replace(/\s+/g, ' ').trim());
      if (v.includes('<') || v.includes('&')) {
        vals.push(
          decodeHtmlEntities(v.replace(/<[^>]+>/g, ''))
            .replace(/\s+/g, ' ')
            .trim()
        );
      }
    }
    koCatalogValueSet = new Set(vals);
  }
  return koCatalogValueSet;
}

function isAllowedPureEnglishSegment(s: string, ctx?: KoreanDomContext): boolean {
  const t = s.trim().replace(/^[◈◇●·]\s*/, '').replace(/\s*\*$/, '');
  if (!t || !/[A-Za-z]/.test(t)) return true;
  const tagUpper = ctx?.tag?.toUpperCase();
  if (tagUpper === 'CODE' || tagUpper === 'KBD') return true;
  if (tr(t, 'ko') !== t) {
    if (ctx?.kind === 'text' && (CONTEXT_LOWER_KEYS.has(t) || (/^[a-z0-9_.-]+$/.test(t) && t !== 'none'))) {
      const allow =
        tagUpper === 'LABEL' ||
        (tagUpper === 'SPAN' && t === 'vs') ||
        (tagUpper === 'OPTION' &&
          (t === 'silhouette' || t === 'box' || t === 'front' || t === 'back' || ctx.id === 'cuts-add'));
      if (!allow) return true;
    }
    return false;
  }
  if (/^[A-Z][A-Z0-9_]{2,}(?::\s*[\s\S]*|\*?)$/.test(t)) return true;
  if (
    t === 'a, b, …' ||
    /^(?:Space|Shift|Alt|Ctrl|Cmd|Meta|Tab|Enter|Esc|Escape|Backspace|Delete|Home|End|English|WebGL|Canvas2D|CLEAN|RETARGET|FPS|JSON|PNG|SVG)$/.test(
      t
    )
  ) {
    return true;
  }
  if (/^-?\d+(?:\.\d+)?\s*(?:px|ms|fps|Hz|s⁻¹|%|°|×)$/.test(t)) return true;
  if (/^(?:yaw|pitch|body) · [a-z0-9_]+ \[-?\d+, -?\d+\] °$/.test(t)) return true;
  if (/^[a-z0-9_]+ -?\d+(?:\.\d+)?°$/.test(t)) return true;
  if (/^[a-z0-9_.-]+ → [a-z0-9_.-]+$/.test(t)) return true;
  if (/^(?:rotate|x|y) \(-?\d+(?:\.\d+)?\)$/.test(t)) return true;
  if (
    /^(?:back hair|front hair|rig --config|rig-parts build|rig-parts rig|default \/ [a-z0-9_.-]+|[a-z0-9_.-]+ \/ default \/ [a-z0-9_.-]+)$/.test(
      t
    )
  ) {
    return true;
  }
  const fieldMatch = /^(?:[a-z0-9_.-]+|back hair|front hair) ([a-z0-9_.-]+)$/i.exec(t);
  if (fieldMatch && SINGLE_WORD_FIELD_IDS.has(fieldMatch[1]!)) return true;
  if (/^(?:#\d+ )?[a-z0-9_.-]+(?: · [a-zA-Z0-9_.-]+)+$/.test(t)) {
    const parts = t.replace(/^#\d+ /, '').split(' · ');
    if (parts.every((p) => /^[a-zA-Z0-9_.-]+$/.test(p) && !ENGLISH_PROSE_WORDS.has(p.toLowerCase()))) {
      return true;
    }
  }
  if (!t.includes(' ')) {
    if (ENGLISH_PROSE_WORDS.has(t.toLowerCase())) return false;
    if (/^[A-Z][a-z]{2,}$/.test(t)) return false;
    return true;
  }
  return false;
}

export function classifyKoreanDomString(
  rawText: string,
  ctx?: KoreanDomContext
): 'ok' | 'half-translated' | 'untranslated-english' {
  const t = rawText.replace(/\s+/g, ' ').trim();
  if (!t || !/[A-Za-z]/.test(t)) return 'ok';
  if (!/[가-힣]/.test(t)) {
    return isAllowedPureEnglishSegment(t, ctx) ? 'ok' : 'untranslated-english';
  }
  if (getKoCatalogValueSet().has(t)) return 'ok';
  const enRound = tr(t, 'en');
  if (enRound === t || tr(enRound, 'ko') !== t) return 'half-translated';
  const segments = t.split(' · ');
  for (let i = 0; i < segments.length; i++) {
    const cleanSeg = segments[i]!.trim().replace(/^[◈◇●]\s*/, '');
    if (!cleanSeg || !/[A-Za-z]/.test(cleanSeg)) continue;
    if (!/[가-힣]/.test(cleanSeg)) {
      if (i === 0 && /^[a-z0-9_.-]+$/.test(cleanSeg) && !ENGLISH_PROSE_WORDS.has(cleanSeg)) continue;
      if (!isAllowedPureEnglishSegment(cleanSeg, ctx)) return 'half-translated';
      continue;
    }
    const stripped = cleanSeg
      .replace(/\([^()]*\)/g, ' ')
      .replace(/@[a-z0-9_-]+\/[a-z0-9_-]+/gi, ' ')
      .replace(/[a-z0-9_]+(?:[/.][a-z0-9_]+)+/gi, ' ')
      .replace(/--[a-z0-9-]+/g, ' ')
      .replace(/<[a-z0-9_-]+>/g, ' ');
    const words = stripped.match(/\b[A-Za-z]{2,}\b/g) ?? [];
    for (const w of words) {
      if (ENGLISH_PROSE_WORDS.has(w.toLowerCase()) || w === 'hold') return 'half-translated';
    }
  }
  return 'ok';
}

export function checkKoreanDomI18n(root: Document | Element): {
  readonly ok: boolean;
  readonly violations: readonly KoreanDomViolation[];
} {
  const violations: KoreanDomViolation[] = [];
  const rootEl: Element | null =
    'documentElement' in root && root.documentElement
      ? root.documentElement
      : 'body' in root && (root as Document).body
        ? (root as Document).body
        : 'getAttribute' in root
          ? (root as Element)
          : null;
  if (!rootEl) return { ok: true, violations };

  function nearestId(el: Element | null): string {
    let cur = el;
    while (cur) {
      if (cur.id) return cur.id;
      cur = cur.parentElement;
    }
    return '';
  }

  const allElements: Element[] = [rootEl];
  if (typeof rootEl.querySelectorAll === 'function') {
    allElements.push(...Array.from(rootEl.querySelectorAll('*')));
  } else if ('children' in rootEl) {
    const stack: Element[] = [...Array.from(rootEl.children)];
    while (stack.length > 0) {
      const cur = stack.shift()!;
      allElements.push(cur);
      if (cur.children) stack.push(...Array.from(cur.children));
    }
  }

  for (const el of allElements) {
    if (isExemptElement(el)) continue;
    const tag = el.tagName?.toUpperCase() ?? '';
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'PRE' || tag === 'TEXTAREA') continue;
    const id = nearestId(el);
    const cls = typeof el.className === 'string' ? el.className : '';
    for (const attr of ['title', 'aria-label', 'placeholder'] as const) {
      const val = el.getAttribute(attr);
      if (!val || !val.trim()) continue;
      const verdict = classifyKoreanDomString(val, { kind: attr, tag, id, cls });
      if (verdict !== 'ok') {
        violations.push({ kind: attr, reason: verdict, tag, id, text: val.replace(/\s+/g, ' ').trim() });
      }
    }
  }

  function walkTextNodes(el: Element): void {
    if (isExemptElement(el)) return;
    const tag = el.tagName?.toUpperCase() ?? '';
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'PRE' || tag === 'TEXTAREA') return;
    if (tag === 'P' && el.classList?.contains('hint') && el.children.length > 0) {
      const txt = el.textContent ?? '';
      if (txt.trim()) {
        const id = nearestId(el);
        const cls = typeof el.className === 'string' ? el.className : '';
        const verdict = classifyKoreanDomString(txt, { kind: 'text', tag, id, cls });
        if (verdict !== 'ok') {
          violations.push({ kind: 'text', reason: verdict, tag, id, text: txt.replace(/\s+/g, ' ').trim() });
        }
      }
      return;
    }
    const id = nearestId(el);
    const cls = typeof el.className === 'string' ? el.className : '';
    for (const child of Array.from(el.childNodes ?? [])) {
      if (child.nodeType === 3) {
        const raw = child.nodeValue ?? '';
        if (!raw.trim()) continue;
        const verdict = classifyKoreanDomString(raw, { kind: 'text', tag, id, cls });
        if (verdict !== 'ok') {
          violations.push({ kind: 'text', reason: verdict, tag, id, text: raw.replace(/\s+/g, ' ').trim() });
        }
      } else if (child.nodeType === 1) {
        walkTextNodes(child as Element);
      }
    }
  }

  walkTextNodes(rootEl);

  return {
    ok: violations.length === 0,
    violations
  };
}
