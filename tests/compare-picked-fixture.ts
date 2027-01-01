import {controllerSource} from './helpers/rig-controller-source.ts';
import { readFile } from 'node:fs/promises';

export const workspaceSource = await readFile(new URL('../web/main.ts', import.meta.url), 'utf8')+controllerSource('playback-screen','stage-jobs-screen');
export const pairSource = await readFile(new URL('../web/pair-screen.ts', import.meta.url), 'utf8');
export const transpiler = new Bun.Transpiler({ loader: 'ts' });

export function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end <= start) {
    throw new Error(`Slice markers not found: ${startMarker} .. ${endMarker}`);
  }
  return source.slice(start, end);
}

export class MockOption {
  value: string;
  textContent: string;
  constructor(value: string, label: string) {
    this.value = value;
    this.textContent = label;
  }
}

export class MockElement {
  id: string;
  tagName: string;
  type = 'text';
  checked = false;
  readOnly = false;
  disabled = false;
  hidden = false;
  textContent = '';
  title = '';
  dataset: Record<string, string> = {};
  children: MockOption[] = [];
  private _value = '';
  private classes = new Set<string>();

  classList = {
    add: (...names: string[]) => { for (const n of names) this.classes.add(n); },
    remove: (...names: string[]) => { for (const n of names) this.classes.delete(n); },
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
    contains: (name: string) => this.classes.has(name),
  };

  constructor(id: string, tagName = 'INPUT') {
    this.id = id;
    this.tagName = tagName;
  }

  get value(): string {
    return this._value;
  }

  set value(next: string) {
    if (this.tagName === 'SELECT') {
      if (this.children.some(opt => opt.value === next)) {
        this._value = next;
      } else if (next === '') {
        this._value = this.children[0]?.value ?? '';
      }
      return;
    }
    this._value = next;
  }

  replaceChildren(...nodes: MockOption[]): void {
    this.children = [...nodes];
    if (this.tagName === 'SELECT') {
      this._value = this.children[0]?.value ?? '';
    }
  }

  append(...nodes: MockOption[]): void {
    const wasEmpty = this.children.length === 0;
    this.children.push(...nodes);
    if (this.tagName === 'SELECT' && wasEmpty && this._value === '' && this.children.length > 0) {
      this._value = this.children[0]!.value;
    }
  }
}
