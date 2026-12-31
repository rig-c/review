import { expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';

export type PanelClass = typeof import('../web/animation-inspection.ts').AnimationInspectionPanel;

export function selectedTilt(Panel: PanelClass) {
  const host = new StubElement('section');
  const create = (tag: string) => new StubElement(tag);
  const saved = ['document', 'window'].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const doc = { createElement: create, createElementNS: (_ns: string, tag: string) => create(tag), activeElement: null };
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  Object.defineProperty(globalThis, 'window', { value: new EventTarget(), configurable: true });
  const panel = new Panel({
    host: host as unknown as HTMLElement, stage: create('main') as unknown as HTMLElement,
    enabled: () => true, project: (x, y) => ({ x, y }), seek() {}, select() {}, preview() {}, async apply() {},
  });
  const text = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
  const source = { available: true, text, sha256: sha256(text), path: 'demo.json', reason: null, easings: {} };
  const keys = [{ time: 0, value: 0 }, { time: 0.35, value: 10 }, { time: 0.95, value: 8.5 }];
  const bones = [{ name: 'head', timelines: [{ name: 'rotate', keys }] }];
  const model = {
    spec: 'rigc-compiled/3', bones: [{ name: 'head' }], slots: [],
    animations: ['tilt', 'look_l'].map(name => ({ name, duration: 1.6, bones, slots: [] })),
  };
  panel.loadSource(source);
  panel.model(model, 'tilt');
  panel.update(0.35, 1.6);
  expect(panel.selectKey(0, 1)).toBe(true);
  return {
    host, panel, model, source,
    [Symbol.dispose]() {
      panel.dispose();
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}
