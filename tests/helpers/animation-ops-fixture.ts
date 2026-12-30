import { createHash } from 'node:crypto';

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export class StubElement extends EventTarget {
  tagName: string;
  id = '';
  hidden = false;
  disabled = false;
  value = '';
  type = '';
  step = '';
  min = '';
  max = '';
  title = '';
  textContent = '';
  selected = false;
  selectedIndex = 0;
  scrollLeft = 0;
  scrollTop = 0;
  clientWidth = 800;
  clientHeight = 200;
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classes = new Set<string>();
  children: StubElement[] = [];
  parentElement: StubElement | null = null;
  onclick: ((e?: Event) => void) | null = null;
  onchange: (() => void) | null = null;
  style: Record<string, string> = { left: '', top: '', width: '', height: '', zIndex: '' };
  constructor(tag = 'div') {
    super();
    this.tagName = tag.toUpperCase();
  }
  override dispatchEvent(event: Event): boolean {
    const res = super.dispatchEvent(event);
    if (event.type === 'click' && !event.defaultPrevented) this.onclick?.(event);
    return res;
  }
  get className() {
    return [...this.classes].join(' ');
  }
  set className(v: string) {
    this.classes = new Set(v.split(/\s+/).filter(Boolean));
  }
  classList = {
    add: (...names: string[]) => names.forEach((n) => this.classes.add(n)),
    remove: (...names: string[]) => names.forEach((n) => this.classes.delete(n)),
    toggle: (name: string, force?: boolean) => {
      const next = force ?? !this.classes.has(name);
      if (next) this.classes.add(name);
      else this.classes.delete(name);
      return next;
    },
    contains: (name: string) => this.classes.has(name),
  };
  get options(): StubElement[] {
    return this.children.filter((c) => c.tagName === 'OPTION');
  }
  append(...nodes: (StubElement | string)[]) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        this.textContent += n;
        continue;
      }
      n.remove();
      n.parentElement = this;
      this.children.push(n);
    }
  }
  prepend(...nodes: StubElement[]) {
    for (const n of [...nodes].reverse()) {
      n.remove();
      n.parentElement = this;
      this.children.unshift(n);
    }
  }
  replaceChildren(...nodes: StubElement[]) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this.textContent = '';
    this.append(...nodes);
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      this.dataset[camel] = v;
    }
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
    if (k.startsWith('data-')) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      delete this.dataset[camel];
    }
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight, width: this.clientWidth, height: this.clientHeight };
  }
  set innerHTML(html: string) {
    this.replaceChildren();
    const tagRe = /<([a-zA-Z0-9]+)\b([^>]*)>/g;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(html)) !== null) {
      const tag = m[1]!;
      const attrStr = m[2]!;
      const el = new StubElement(tag);
      for (const am of attrStr.matchAll(/([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g)) {
        const ak = am[1]!;
        const av = am[2] ?? '';
        if (ak === 'class') el.className = av;
        else if (ak === 'hidden') el.hidden = true;
        else if (ak === 'disabled') el.disabled = true;
        else el.setAttribute(ak, av);
      }
      this.append(el);
    }
  }
  all(): StubElement[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
  matches(sel: string): boolean {
    if (sel.includes(',')) return sel.split(',').some((s) => this.matches(s.trim()));
    if (sel.startsWith('.')) return this.classes.has(sel.slice(1));
    const attrM = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(sel);
    if (attrM) {
      const k = attrM[1]!;
      const v = attrM[2];
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
        if (!(camel in this.dataset)) return false;
        return v === undefined || this.dataset[camel] === v;
      }
      return v === undefined ? this.attrs.has(k) : this.attrs.get(k) === v;
    }
    return this.tagName === sel.toUpperCase();
  }
  closest<T = StubElement>(sel: string): T | null {
    let cur: StubElement | null = this;
    while (cur) {
      if (cur.matches(sel)) return cur as unknown as T;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelector<T = StubElement>(sel: string): T | null {
    return (this.all().find((el) => el.matches(sel)) as unknown as T) ?? null;
  }
  querySelectorAll<T = StubElement>(sel: string): T[] {
    return this.all().filter((el) => el.matches(sel)) as unknown as T[];
  }
}
