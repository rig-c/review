import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';

test('Slice 3b: formatSeconds, buildRulerTicks, horizontal zoom, unselected key single-gesture drag, and planted mutants for PR #255 findings', async () => {
  const { AnimationInspectionPanel, formatSeconds, buildRulerTicks } = await import('../web/animation-inspection.ts');

  // Bar 7: Clean human-readable time labels (no Float32 noise)
  expect(formatSeconds(1.600000023841858)).toBe('1.6');
  expect(formatSeconds(0.3500000238418579)).toBe('0.35');
  expect(formatSeconds(-0)).toBe('0');
  expect(formatSeconds(NaN)).toBe('0');

  // Bar 2 & 9: Ruler ticks scale with horizontal zoom and always include 0 and clean end
  const ticks1x = buildRulerTicks(1.600000023841858, 1);
  const ticks4x = buildRulerTicks(1.600000023841858, 4);
  expect(ticks1x[0]).toBe(0);
  expect(ticks1x.at(-1)).toBe(1.6);
  expect(ticks4x.length).toBeGreaterThan(ticks1x.length);
  expect(ticks4x.at(-1)).toBe(1.6);

  // jscpd:ignore-start -- isolated per-test DOM stub, Float32-duration model fixture, and panel setup for Slice 3b
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const winTarget = new EventTarget();
  Object.defineProperty(globalThis, 'document', {
    value: {
      activeElement: null,
      createElement: (tag: string) => new StubElement(tag),
      createElementNS: (_ns: string, tag: string) => new StubElement(tag),
    },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: winTarget,
    configurable: true,
    writable: true,
  });

  try {
    const demoText = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
    const demoHash = sha256(demoText);
    const model = {
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100 },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'hip', parent: 'root', x: 0, y: 10, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'chest', parent: 'hip', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'chest', x: 0, y: 30, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      slots: [],
      skins: [{ name: 'default', attachments: {} }],
      animations: [
        {
          name: 'tilt',
          duration: 1.600000023841858,
          bones: [
            {
              name: 'head',
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0 },
                    { time: 0.3500000238418579, value: 10 },
                    { time: 0.95, value: 8.5 },
                    { time: 1.3, value: -1.2 },
                    { time: 1.600000023841858, value: 0 },
                  ],
                },
              ],
            },
          ],
          slots: [],
        },
      ],
    };

    const host = new StubElement('section');
    const stage = new StubElement('div');
    const panel = new AnimationInspectionPanel({
      host: host as unknown as HTMLElement,
      stage: stage as unknown as HTMLElement,
      select: () => {},
      seek: () => {},
      project: (x, y) => ({ x, y }),
      enabled: () => true,
      preview: () => {},
      apply: async () => {},
    });
    panel.loadSource({
      available: true,
      reason: null,
      path: 'animations.json',
      sha256: demoHash,
      text: demoText,
      easings: {},
    });
    // jscpd:ignore-end
    panel.model(model, 'tilt');
    panel.update(0, 1.600000023841858);

    // Verify clean time labels in ruler axis and key titles (no Float32 noise)
    const axis = host.querySelector('.animation-axis')!;
    expect(axis.textContent).toBe('0 s → 1.6 s');
    const marksBefore = host.querySelectorAll('.animation-key');
    expect(marksBefore.length).toBe(5);
    expect(marksBefore[1]!.title).toContain('0.35 s');
    expect(marksBefore[4]!.title).toContain('1.6 s');
    expect(marksBefore[4]!.title).not.toContain('1.600000');

    // Bar 6: Single-gesture press-and-drag on an UNSELECTED key (selectedKey starts null)
    expect(panel.selectedKeyInfo()).toBeNull();
    const unselectedMark = marksBefore[1]!;
    const emitPointer = (type: string, clientX: number) => {
      const ev = new Event(type, { cancelable: true });
      Object.assign(ev, { isPrimary: true, button: 0, pointerId: 7, clientX });
      unselectedMark.dispatchEvent(ev);
    };
    emitPointer('pointerdown', 175);
    // Immediately selected on pointerdown without recreating .animation-key DOM nodes
    expect(panel.selectedKeyInfo()?.keyIndex).toBe(1);
    expect(host.querySelectorAll('.animation-key')[1]).toBe(unselectedMark);

    emitPointer('pointermove', 250); // 250 / 800 * 1.6 = 0.5 s
    emitPointer('pointerup', 250);
    expect(panel.ops()).toEqual([{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.5 }]);
    expect(host.querySelectorAll('.animation-key')[1]).toBe(unselectedMark);

    // Bar 9: Horizontal zoom updates zoomLevel and ruler ticks
    panel.setZoom(4);
    expect(panel.zoomLevel()).toBe(4);
    const zoomedLane = host.querySelector('.animation-lane')!;
    expect(zoomedLane.style.width).toContain('* 4');

    panel.dispose();

    // Planted mutants for PR #255 Finding 1 & Finding 2
    const srcText = readFileSync(new URL('../web/animation-inspection.ts', import.meta.url), 'utf8');
    const stateText = readFileSync(new URL('../web/animation-inspection-state.ts', import.meta.url), 'utf8');
    expect(stateText).toContain('if(hasPreview&&input.builder){');

    const toDataUrl = (source: string) => {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
      const resolved = js
        .replaceAll('../src/', new URL('../src/', import.meta.url).href)
        .replaceAll('./', new URL('../web/', import.meta.url).href);
      return 'data:text/javascript;base64,' + Buffer.from(resolved).toString('base64');
    };
    const mutantStateUrl = toDataUrl(stateText.replace('if(hasPreview&&input.builder){', 'if(hasPreview&&input.builder&&input.builder.dirty){'));
    const mod1 = await import(toDataUrl(srcText.replace('./animation-inspection-state.ts', mutantStateUrl)));
    const mHost1 = new StubElement('section');
    const mStage1 = new StubElement('div');
    const mPanel1 = new mod1.AnimationInspectionPanel({
      host: mHost1,
      stage: mStage1,
      select: () => {},
      seek: () => {},
      project: (x: number, y: number) => ({ x, y }),
      enabled: () => true,
      preview: () => {},
      apply: async () => {},
    });
    mPanel1.loadSource({ available: true, reason: null, path: 'animations.json', sha256: demoHash, text: demoText, easings: {} });
    mPanel1.model(model, 'tilt');
    mPanel1.setKeyValue(0, 1, 0, 14.5);
    mPanel1.markApplied(mPanel1.ops(), 'Built');
    const rebuiltModel = structuredClone(model);
    rebuiltModel.animations[0]!.bones[0]!.timelines[0]!.keys[1]!.value = 14.5;
    mPanel1.model(rebuiltModel, 'tilt');
    mPanel1.undoOp();
    // Mutant 1 fails to overlay baseText onto baseInspection, leaving 14.5 instead of 10!
    expect(mPanel1.overlaidInspection().tracks[0].keys[1].value).toBe(14.5);
    mPanel1.dispose();
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
