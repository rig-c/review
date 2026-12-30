import { expect } from 'bun:test';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';

export async function checkOverlappingBones(): Promise<void> {
  // Slice 4c Eye Defect 1 control: overlapping bone points on stage reach an editable bone in current mode,
  // and when two editable bones share a point, clicking cycles to the second editable bone so dragging edits it
  {
    const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
    const overlapModel = {
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100 },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'neck', parent: 'root', x: -1, y: 988, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head_ctl', parent: 'neck', x: 0, y: 31, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'head_ctl', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head_alt', parent: 'head_ctl', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head_up', parent: 'head_ctl', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      slots: [],
      skins: [{ name: 'default', attachments: {} }],
      animations: [
        {
          name: 'tilt',
          duration: 1.6,
          bones: [
            {
              name: 'head',
              timelines: [{ name: 'rotate', keys: [{ time: 0, value: 0 }, { time: 0.35, value: 10 }, { time: 1.6, value: 0 }] }],
            },
            {
              name: 'head_alt',
              timelines: [{ name: 'rotate', keys: [{ time: 0, value: 0 }, { time: 0.35, value: -5 }, { time: 1.6, value: 0 }] }],
            },
          ],
          slots: [],
        },
      ],
    };
    const overlapSourceText = JSON.stringify(
      {
        spec: 'rigc-motion/1',
        animations: {
          tilt: {
            duration: 1.6,
            loop: false,
            tracks: [
              { bone: 'head', property: 'rotate', keys: [{ t: 0, v: [0] }, { t: 0.35, v: [10] }, { t: 1.6, v: [0] }] },
              { bone: 'head_alt', property: 'rotate', keys: [{ t: 0, v: [0] }, { t: 0.35, v: [-5] }, { t: 1.6, v: [0] }] },
            ],
          },
        },
      },
      null,
      2,
    );
    const host = new StubElement('section');
    const stage = new StubElement('div');
    let selectedBoneName = '';
    const panel = new AnimationInspectionPanel({
      host: host as unknown as HTMLElement,
      stage: stage as unknown as HTMLElement,
      select: (s) => {
        selectedBoneName = s?.kind === 'bone' ? s.name : '';
      },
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
      sha256: sha256(overlapSourceText),
      text: overlapSourceText,
      easings: {},
    });
    panel.model(overlapModel, 'tilt');
    panel.update(0.35, 1.6);

    const boneMap: Record<string, { x: number; y: number; active: boolean; a: number; b: number; c: number; d: number }> = {
      root: { x: 0, y: 0, active: true, a: 1, b: 0, c: 0, d: 1 },
      neck: { x: -1, y: 988, active: true, a: 1, b: 0, c: 0, d: 1 },
      head_ctl: { x: -1, y: 1019, active: true, a: 1, b: 0, c: 0, d: 1 },
      head: { x: -1, y: 1019, active: true, a: 1, b: 0, c: 0, d: 1 },
      head_alt: { x: -1, y: 1019, active: true, a: 1, b: 0, c: 0, d: 1 },
      head_up: { x: -1, y: 1019, active: true, a: 1, b: 0, c: 0, d: 1 },
    };
    const mockPlayer = {
      bone: (name: string) => boneMap[name] ?? { x: 0, y: 0, active: false, a: 1, b: 0, c: 0, d: 1 },
    } as unknown as import('@rig-c/play').RigPlayer;
    panel.capture(mockPlayer, {} as unknown as import('@rig-c/play').PosedFrame);

    // 1. Even if pointerdown lands on `head_up` (top in source order, no track), dragging poses the first editable bone `head` (track 0) instead of refusing with ANIMATION_BONE_NO_TRACK!
    const headUpBtn = stage.querySelectorAll('.animation-bone-pick').find((b) => b.dataset.bone === 'head_up')!;
    expect(headUpBtn).toBeTruthy();
    headUpBtn.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 31, clientX: -1, clientY: 1019 }));
    headUpBtn.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 31, clientX: 25, clientY: 1040 }));
    headUpBtn.dispatchEvent(Object.assign(new Event('pointerup', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 31, clientX: 25, clientY: 1040 }));
    expect(panel.ops()).toHaveLength(1);
    expect(panel.ops()[0]!.track).toBe(0); // `head.rotate`
    expect(selectedBoneName).toBe('head');
    expect(panel.undoOp()).toBe(true);

    // 2. When two editable bones (`head` and `head_alt`) share (-1, 1019), clicking the overlapping point cycles selection from `head` to `head_alt`, and the next drag edits `head_alt` (track 1)!
    await new Promise((r) => setTimeout(r, 10));
    headUpBtn.dispatchEvent(new Event('click', { cancelable: true }));
    expect(selectedBoneName).toBe('head_alt');
    headUpBtn.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 32, clientX: -1, clientY: 1019 }));
    headUpBtn.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 32, clientX: -25, clientY: 1040 }));
    headUpBtn.dispatchEvent(Object.assign(new Event('pointerup', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 32, clientX: -25, clientY: 1040 }));
    expect(panel.ops()).toHaveLength(1);
    expect(panel.ops()[0]!.track).toBe(1); // `head_alt.rotate`
    panel.dispose();
  }
}
