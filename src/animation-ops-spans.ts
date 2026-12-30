export interface JsonSpan {
  start: number;
  end: number;
  keyStart?: number;
  keyEnd?: number;
}

interface ObjectMemberSpan {
  key: string;
  keyStart: number;
  keyEnd: number;
  colonIndex: number;
  valueStart: number;
  valueEnd: number;
}

export interface ParsedObjectSpan {
  kind: 'object';
  start: number;
  end: number;
  members: ObjectMemberSpan[];
}

interface ParsedArraySpan {
  kind: 'array';
  start: number;
  end: number;
  elements: JsonSpan[];
}

interface ParsedPrimitiveSpan {
  kind: 'primitive';
  start: number;
  end: number;
}

type ParsedNodeSpan = ParsedObjectSpan | ParsedArraySpan | ParsedPrimitiveSpan;

function isWhitespace(ch: number): boolean {
  return ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d;
}

function skipWhitespace(text: string, index: number): number {
  let i = index;
  while (i < text.length && isWhitespace(text.charCodeAt(i))) i++;
  return i;
}

function scanString(text: string, start: number): { value: string; end: number } {
  if (text.charCodeAt(start) !== 0x22 /* " */) {
    throw new Error(`ANIMATION_JSON_PARSE: expected string at offset ${start}`);
  }
  let i = start + 1;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (ch === 0x22 /* " */) {
      const raw = text.slice(start, i + 1);
      return { value: JSON.parse(raw) as string, end: i + 1 };
    }
    if (ch === 0x5c /* \ */) {
      i += 2;
      continue;
    }
    i++;
  }
  throw new Error(`ANIMATION_JSON_PARSE: unterminated string at offset ${start}`);
}

function scanPrimitive(text: string, start: number): ParsedPrimitiveSpan {
  let i = start;
  while (i < text.length) {
    const ch = text.charCodeAt(i);
    if (
      isWhitespace(ch) ||
      ch === 0x2c /* , */ ||
      ch === 0x5d /* ] */ ||
      ch === 0x7d /* } */ ||
      ch === 0x3a /* : */
    ) {
      break;
    }
    i++;
  }
  if (i === start) {
    throw new Error(`ANIMATION_JSON_PARSE: unexpected token at offset ${start}`);
  }
  return { kind: 'primitive', start, end: i };
}

export function scanNode(text: string, startIndex: number): ParsedNodeSpan {
  const start = skipWhitespace(text, startIndex);
  if (start >= text.length) {
    throw new Error('ANIMATION_JSON_PARSE: unexpected end of input');
  }
  const ch = text.charCodeAt(start);
  if (ch === 0x22 /* " */) {
    const str = scanString(text, start);
    return { kind: 'primitive', start, end: str.end };
  }
  if (ch === 0x7b /* { */) {
    const members: ObjectMemberSpan[] = [];
    const names = new Set<string>();
    let i = skipWhitespace(text, start + 1);
    if (i < text.length && text.charCodeAt(i) === 0x7d /* } */) {
      return { kind: 'object', start, end: i + 1, members };
    }
    while (i < text.length) {
      const keyStart = skipWhitespace(text, i);
      const parsedKey = scanString(text, keyStart);
      // JSON.parse keeps the last occurrence. A span must never point at a shadowed member.
      if (names.has(parsedKey.value)) {
        throw new Error(`ANIMATION_JSON_PARSE: unexpected token at offset ${keyStart}`);
      }
      names.add(parsedKey.value);
      const keyEnd = parsedKey.end;
      const colonIndex = skipWhitespace(text, keyEnd);
      if (text.charCodeAt(colonIndex) !== 0x3a /* : */) {
        throw new Error(`ANIMATION_JSON_PARSE: expected ':' at offset ${colonIndex}`);
      }
      const valueNode = scanNode(text, colonIndex + 1);
      members.push({
        key: parsedKey.value,
        keyStart,
        keyEnd,
        colonIndex,
        valueStart: valueNode.start,
        valueEnd: valueNode.end,
      });
      i = skipWhitespace(text, valueNode.end);
      const nextCh = text.charCodeAt(i);
      if (nextCh === 0x2c /* , */) {
        i = skipWhitespace(text, i + 1);
        continue;
      }
      if (nextCh === 0x7d /* } */) {
        return { kind: 'object', start, end: i + 1, members };
      }
      throw new Error(`ANIMATION_JSON_PARSE: expected ',' or '}' at offset ${i}`);
    }
    throw new Error(`ANIMATION_JSON_PARSE: unterminated object at offset ${start}`);
  }
  if (ch === 0x5b /* [ */) {
    const elements: JsonSpan[] = [];
    let i = skipWhitespace(text, start + 1);
    if (i < text.length && text.charCodeAt(i) === 0x5d /* ] */) {
      return { kind: 'array', start, end: i + 1, elements };
    }
    while (i < text.length) {
      const elemNode = scanNode(text, i);
      elements.push({ start: elemNode.start, end: elemNode.end });
      i = skipWhitespace(text, elemNode.end);
      const nextCh = text.charCodeAt(i);
      if (nextCh === 0x2c /* , */) {
        i = skipWhitespace(text, i + 1);
        continue;
      }
      if (nextCh === 0x5d /* ] */) {
        return { kind: 'array', start, end: i + 1, elements };
      }
      throw new Error(`ANIMATION_JSON_PARSE: expected ',' or ']' at offset ${i}`);
    }
    throw new Error(`ANIMATION_JSON_PARSE: unterminated array at offset ${start}`);
  }
  return scanPrimitive(text, start);
}

/**
 * Locate the `[start, end)` UTF-16 offsets of the JSON value at `path`
 * without reformatting or parsing unrelated subtrees into a new string.
 */
export function jsonValueSpan(
  text: string,
  path: readonly (string | number)[],
): JsonSpan | null {
  let cursor = skipWhitespace(text, 0);
  let keyStart: number | undefined;
  let keyEnd: number | undefined;

  for (let depth = 0; depth < path.length; depth++) {
    const step = path[depth]!;
    const node = scanNode(text, cursor);
    if (typeof step === 'string') {
      if (node.kind !== 'object') return null;
      const member = node.members.find((m) => m.key === step);
      if (!member) return null;
      keyStart = member.keyStart;
      keyEnd = member.keyEnd;
      cursor = member.valueStart;
      if (depth === path.length - 1) {
        return {
          start: member.valueStart,
          end: member.valueEnd,
          keyStart,
          keyEnd,
        };
      }
    } else {
      if (node.kind !== 'array' || !Number.isInteger(step) || step < 0 || step >= node.elements.length) {
        return null;
      }
      const elem = node.elements[step]!;
      keyStart = undefined;
      keyEnd = undefined;
      cursor = elem.start;
      if (depth === path.length - 1) {
        return { start: elem.start, end: elem.end };
      }
    }
  }

  const root = scanNode(text, cursor);
  return { start: root.start, end: root.end };
}

export function resolveObjectNode(text: string, path: readonly (string | number)[]): ParsedObjectSpan {
  const span = jsonValueSpan(text, path);
  if (!span) {
    throw new Error(`ANIMATION_SPAN_NOT_FOUND: /${path.join('/')}`);
  }
  const node = scanNode(text, span.start);
  if (node.kind !== 'object') {
    throw new Error(`ANIMATION_SPAN_NOT_OBJECT: /${path.join('/')}`);
  }
  return node;
}

export function resolveArrayNode(text: string, path: readonly (string | number)[]): ParsedArraySpan {
  const span = jsonValueSpan(text, path);
  if (!span) {
    throw new Error(`ANIMATION_SPAN_NOT_FOUND: /${path.join('/')}`);
  }
  const node = scanNode(text, span.start);
  if (node.kind !== 'array') {
    throw new Error(`ANIMATION_SPAN_NOT_ARRAY: /${path.join('/')}`);
  }
  return node;
}

export function readRawArrayElements(
  baseText: string | undefined,
  path: readonly (string | number)[],
): string[] | undefined {
  if (!baseText) return undefined;
  const span = jsonValueSpan(baseText, path);
  if (!span) return undefined;
  const node = scanNode(baseText, span.start);
  if (node.kind !== 'array') return undefined;
  return node.elements.map((e) => baseText.slice(e.start, e.end));
}
