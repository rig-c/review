import { expect, test } from 'bun:test';
import { AnimationInspectionPanel } from '../web/animation-inspection.ts';
import { selectedTilt } from './animation-selected-tilt.ts';
import type { StubElement } from './helpers/animation-ops-fixture.ts';

function pointer(node: StubElement, type: string, clientX = 120, clientY = 80) {
  const event = new Event(type, { cancelable: true });
  Object.assign(event, { pointerId: 7, isPrimary: true, button: 0, clientX, clientY });
  node.dispatchEvent(event);
}

function curveFixture(low = 0, high = 10) {
  const f = selectedTilt(AnimationInspectionPanel);
  const keys = [{ time: 0, value: low, curve: [.0875, low, .2625, high] }, { time: .35, value: high }];
  const bones = [{ name: 'head', timelines: [{ name: 'rotate', keys }] }];
  f.panel.model({ ...f.model, animations: [{ name: 'tilt', duration: 1.6, slots: [], bones }] }, 'tilt');
  const plot = f.host.querySelector('[data-curve-plot]')!;
  Object.assign(plot, { getScreenCTM: () => ({ inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) }) });
  return { ...f, plot, handle: () => plot.querySelector('[data-curve-handle="1"]')! };
}

test('equal clock samples do not write either time input or the cursor twice', () => {
  using f = curveFixture();
  f.panel.update(.12, 1.6);
  const writes: string[] = [];
  for (const selector of ['[data-curve-time]', '[data-insert-time]']) {
    const node = f.host.querySelector(selector)!;
    let value = node.value;
    Object.defineProperty(node, 'value', { get: () => value, set(next: string) { writes.push(selector); value = next; } });
  }
  const cursor = f.plot.children.at(-1)!;
  const write = cursor.setAttribute.bind(cursor);
  cursor.setAttribute = (key, value) => { writes.push(key); write(key, value); };
  f.panel.update(.12, 1.6);
  expect(writes).toEqual([]);
  f.panel.update(.17, 1.6);
  expect(writes).toEqual(['[data-curve-time]', '[data-insert-time]', 'cx', 'cy']);
});

test('losing capture ends the edit and a fresh drag can reach either endpoint', () => {
  using f = curveFixture();
  pointer(f.handle(), 'pointerdown');
  pointer(f.plot, 'lostpointercapture');
  pointer(f.plot, 'pointermove', 170);
  expect(f.panel.ops()).toEqual([]);
  pointer(f.handle(), 'pointerdown');
  for (const [x, expected] of [[-1e20, 0], [1e20, .35]]) {
    pointer(f.plot, 'pointermove', x);
    const op = f.panel.ops()[0];
    if (op?.op !== 'set_key_curve' || !Array.isArray(op.curve)) throw new Error('missing cubic');
    expect(op.curve[0]).toBe(expected);
  }
});

test('a busy transition cancels capture and detached handles cannot start a new edit', () => {
  using f = curveFixture();
  const old = f.handle();
  pointer(old, 'pointerdown');
  f.panel.busy(true);
  f.panel.busy(false);
  pointer(f.plot, 'pointermove');
  expect(f.panel.ops()).toEqual([]);
  pointer(old, 'pointerdown');
  pointer(f.plot, 'pointermove');
  expect(f.panel.ops()).toEqual([]);
});

test('repeating a handle coordinate preserves the plot and pending operation', () => {
  using f = curveFixture();
  pointer(f.handle(), 'pointerdown');
  pointer(f.plot, 'pointermove');
  const handle = f.handle(), ops = structuredClone(f.panel.ops());
  expect(ops).toHaveLength(1);
  pointer(f.plot, 'pointermove');
  expect(f.handle() === handle).toBe(true);
  expect(f.panel.ops()).toEqual(ops);
});

test('opposite finite extremes keep both ends of the stored SVG cubic and hide an unrepresentable cursor', () => {
  using f = curveFixture(-Number.MAX_VALUE, Number.MAX_VALUE);
  f.panel.update(.2, 1.6);
  const circles = f.plot.children.filter(node => node.getAttribute('class') === 'animation-curve-key');
  expect(circles.map(node => node.getAttribute('cy'))).toEqual(['195', '35']);
  for (const node of f.plot.children) {
    for (const attr of ['d', 'cx', 'cy']) expect(node.getAttribute(attr) ?? '').not.toMatch(/NaN|Infinity/);
  }
  expect(f.plot.children.at(-1)?.getAttribute('visibility')).toBe('hidden');
});

test('segment selection and easing controls still follow draft edits and an empty channel', () => {
  using f = curveFixture();
  const ease = f.host.querySelector('[data-curve-ease]')!;
  const segment = f.host.querySelector('[data-curve-segment]')!;
  expect(segment.options.map(node => node.textContent)).toEqual(['#0 · 0s → 0.35s']);
  expect(ease.value).toBe('cubic');
  expect(ease.options.slice(0, 3).map(node => node.value)).toEqual(['linear', 'cubic', 'stepped']);
  segment.value = '0';
  segment.onchange!();
  expect(f.panel.selectedKeyInfo()?.time).toBe(0);
  for (const mode of ['stepped', 'linear', 'cubic']) {
    ease.value = mode;
    ease.onchange!();
    expect(ease.value).toBe(mode);
    // Overlaying the full source also draws subsequent cubic segments.
    const first = f.plot.querySelectorAll('[data-curve-handle]').filter(node => node.dataset.segment === '0');
    expect(first).toHaveLength(mode === 'cubic' ? 2 : 0);
  }
  f.panel.loadSource(null);
  f.panel.model({ ...f.model, animations: [{ name: 'tilt', duration: 1, slots: [], bones: [] }] }, 'tilt');
  expect(segment.options.map(node => node.textContent)).toEqual(['No segments']);
  expect(ease.disabled).toBe(true);
  expect(f.plot.children).toHaveLength(0);
});
