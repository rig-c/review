import { expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';

export async function checkCompareIsolation(): Promise<void> {
  // 4. Compare per-side editing isolation (failing control first: switching sides without per-side state leaks Side B's pending ops, preview, and undo onto Side A)
  {
    const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
    const demoText = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
    const demoHash = sha256(demoText);
    // jscpd:ignore-start -- isolated compare per-side compiled-model factory kept self-contained for side-state test
    const makeCompiled = (tag: string) => ({
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100, tag },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'root', x: 0, y: 60, rotation: 0, scaleX: 1, scaleY: 1 },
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
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0, curve: [0.1, 0, 0.25, 10] },
                    { time: 0.35, value: 10, curve: [0.55, 10, 0.75, 8.5] },
                    { time: 0.95, value: 8.5 },
                    { time: 1.3, value: -1.2 },
                    { time: 1.6, value: 0 },
                  ],
                },
              ],
            },
          ],
          slots: [],
        },
      ],
    });
    // jscpd:ignore-end
    const modelA = makeCompiled('A');
    const modelB = makeCompiled('B');
    const sourceA = { available: true, reason: null, path: 'animations.json', sha256: demoHash, text: demoText, easings: {} };
    const sourceB = { available: true, reason: null, path: 'animations.json', sha256: demoHash, text: demoText, easings: {} };

    const host = new StubElement('section');
    const stage = new StubElement('div');
    let picked: 'a' | 'b' = 'b';
    let readOnlyDynamic: string | null = null;
    const previews: Record<'a' | 'b', unknown> = { a: null, b: null };
    const sideStates: Record<'a' | 'b', import('../web/animation-inspection.ts').AnimationSideState | null> = { a: null, b: null };
    const panel = new AnimationInspectionPanel({
      host: host as unknown as HTMLElement,
      stage: stage as unknown as HTMLElement,
      select: () => {},
      seek: () => {},
      project: (x, y) => ({ x, y }),
      enabled: () => true,
      readOnlyReason: () => readOnlyDynamic,
      preview: (fn) => {
        previews[picked] = fn;
      },
      apply: async () => {},
    });

    // Start on Side B and perform two distinct edits on key 1 (20 deg, then 25 deg via stage pose)
    panel.loadSource(sourceB);
    panel.model(modelB, 'tilt');
    panel.update(0.35, 1.6);
    expect(panel.gateInfo().editable).toBe(true);
    const editB1 = panel.setKeyValue(0, 1, 0, 20);
    expect(editB1.ok).toBe(true);
    const editB2 = panel.poseBoneOnStage('head', 'rotate', 25, 85);
    expect(editB2.ok).toBe(true);
    expect(panel.ops()).toHaveLength(2);
    expect(previews.b).toBeTruthy();
    expect(previews.a).toBeNull();

    // Switch to Side A with per-side state export/import: Side A has 0 pending ops, base key 1 = 10 deg, and undoOp() returns false without touching Side B
    sideStates.b = panel.exportSideState();
    picked = 'a';
    panel.importSideState(sideStates.a);
    panel.loadSource(sourceA);
    panel.model(modelA, 'tilt');
    sideStates.a = panel.exportSideState();
    expect(panel.ops()).toHaveLength(0);
    expect(previews.a).toBeNull();
    expect(previews.b).toBeTruthy(); // Side B's preview stays intact on Side B
    expect((panel.overlaidInspection()?.tracks[0]?.keys[1] as { value?: number } | undefined)?.value).toBe(10);
    expect(panel.undoOp()).toBe(false);

    // Switch back to Side B: Side B's 2 ops and undo history are restored intact; one undoOp() steps back to 20 deg!
    sideStates.a = panel.exportSideState();
    picked = 'b';
    panel.importSideState(sideStates.b);
    panel.loadSource(sourceB);
    panel.model(modelB, 'tilt');
    expect(panel.ops()).toHaveLength(2);
    expect(panel.undoOp()).toBe(true);
    expect(panel.ops()).toHaveLength(1);
    expect((panel.overlaidInspection()?.tracks[0]?.keys[1] as { value?: number } | undefined)?.value).toBe(20);

    // Dynamic readOnlyReason function also gates editing when set
    readOnlyDynamic = 'READ_ONLY_SESSION: comparison is locked';
    expect(panel.gateInfo().editable).toBe(false);
    expect(panel.gateInfo().code).toBe('ANIMATION_COMPARE_READ_ONLY');

    // Planted mutant control: omitting importSideState leaks Side B's pending ops onto Side A
    readOnlyDynamic = null;
    picked = 'a';
    panel.loadSource(sourceA);
    panel.model(modelA, 'tilt');
    expect(panel.ops()).toHaveLength(1); // Mutant leaks Side B's op onto Side A!
    panel.dispose();
  }

  // 9. PR #262 Finding 1 (P1): importSideState with different bones across builds (b_only_bone on Build B)
  //    must not evaluate Build B's preview against Build A's baseInspection, nor fail with
  //    ANIMATION_INSPECTION_UNAVAILABLE: unknown bone when Build B's model is loaded on switch.
  {
    const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
    const docA = {
      spec: 'rigc-motion/1',
      animations: {
        tilt: {
          duration: 1,
          tracks: [
            {
              bone: 'head',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 0.5, v: [10] },
                { t: 1, v: [0] },
              ],
            },
          ],
        },
      },
    };
    const docB = {
      spec: 'rigc-motion/1',
      animations: {
        tilt: {
          duration: 1,
          tracks: [
            {
              bone: 'head',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 0.5, v: [10] },
                { t: 1, v: [0] },
              ],
            },
            {
              bone: 'b_only_bone',
              property: 'rotate',
              keys: [
                { t: 0, v: [0] },
                { t: 0.5, v: [15] },
                { t: 1, v: [0] },
              ],
            },
          ],
        },
      },
    };
    const textA = JSON.stringify(docA, null, 2) + '\n';
    const textB = JSON.stringify(docB, null, 2) + '\n';
    const sourceA = { available: true, reason: null, path: 'animations.json', sha256: sha256(textA), text: textA, easings: {} };
    const sourceB = { available: true, reason: null, path: 'animations.json', sha256: sha256(textB), text: textB, easings: {} };
    // jscpd:ignore-start -- modelA vs modelB intentionally differ only by extra b_only_bone track on Build B (#262)
    const modelA = {
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100 },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'root', x: 0, y: 60, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      slots: [],
      skins: [{ name: 'default', attachments: {} }],
      animations: [
        {
          name: 'tilt',
          duration: 1,
          bones: [
            {
              name: 'head',
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0 },
                    { time: 0.5, value: 10 },
                    { time: 1, value: 0 },
                  ],
                },
              ],
            },
          ],
          slots: [],
        },
      ],
    };
    // jscpd:ignore-end
    const modelB = {
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100 },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'root', x: 0, y: 60, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'b_only_bone', parent: 'head', x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
      ],
      slots: [],
      skins: [{ name: 'default', attachments: {} }],
      animations: [
        {
          name: 'tilt',
          duration: 1,
          bones: [
            {
              name: 'head',
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0 },
                    { time: 0.5, value: 10 },
                    { time: 1, value: 0 },
                  ],
                },
              ],
            },
            {
              name: 'b_only_bone',
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0 },
                    { time: 0.5, value: 15 },
                    { time: 1, value: 0 },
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
    let picked: 'a' | 'b' = 'b';
    const activeBones: Record<'a' | 'b', Record<string, { x: number; y: number; rotation: number; scaleX: number; scaleY: number; shearX: number; shearY: number }>> = {
      a: {
        root: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 },
        head: { x: 0, y: 60, rotation: 10, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 },
      },
      b: {
        root: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 },
        head: { x: 0, y: 60, rotation: 10, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 },
        b_only_bone: { x: 10, y: 20, rotation: 15, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0 },
      },
    };
    const sideStates: Record<'a' | 'b', import('../web/animation-inspection.ts').AnimationSideState | null> = { a: null, b: null };
    const panel = new AnimationInspectionPanel({
      host: host as unknown as HTMLElement,
      stage: stage as unknown as HTMLElement,
      select: () => {},
      seek: () => {},
      project: (x, y) => ({ x, y }),
      enabled: () => true,
      preview: (fn) => {
        if (!fn) return;
        fn(
          {
            bone: (name: string) => {
              const b = activeBones[picked][name];
              if (!b) throw new Error(`ANIMATION_INSPECTION_UNAVAILABLE: unknown bone "${name}"`);
              return b;
            },
          } as unknown as Parameters<import('@rig-c/play').BoneAdjust>[0],
          { trackTime: 0.5, animation: 'tilt' } as unknown as Parameters<import('@rig-c/play').BoneAdjust>[1],
        );
      },
      apply: async () => {},
    });

    // Edit b_only_bone (track 1, key 1 -> 42 deg) on Build B at t = 0.5
    panel.loadSource(sourceB);
    panel.model(modelB, 'tilt');
    panel.update(0.5, 1);
    const editBOnly = panel.setKeyValue(1, 1, 0, 42);
    expect(editBOnly.ok).toBe(true);
    expect(activeBones.b.b_only_bone.rotation).toBe(42);
    sideStates.b = panel.exportSideState();

    // Switch to Build A (which has no b_only_bone)
    picked = 'a';
    panel.importSideState(sideStates.a);
    panel.loadSource(sourceA);
    panel.model(modelA, 'tilt');
    sideStates.a = panel.exportSideState();
    expect(panel.ops()).toHaveLength(0);

    // Planted mutant control first: if importSideState leaves baseInspection pointing at Build A's skeleton
    // (which lacks b_only_bone) and immediately runs syncEffectiveInspection(true), it throws
    // ANIMATION_INSPECTION_UNAVAILABLE: unknown bone "b_only_bone".
    expect(() =>
      panel.importSideState({
        ...sideStates.b!,
        baseInspection: sideStates.a!.baseInspection,
      }),
    ).toThrow(/ANIMATION_INSPECTION_UNAVAILABLE: unknown bone b_only_bone/);
    // Restore clean Side A state after mutant control
    panel.importSideState(sideStates.a);

    // Reset b_only_bone pose to 15 before switching back to Build B
    activeBones.b.b_only_bone.rotation = 15;
    picked = 'b';
    // Case 1: Destination baseInspection restored by importSideState before model() runs
    expect(() => panel.importSideState(sideStates.b)).not.toThrow();
    panel.loadSource(sourceB);
    panel.model(modelB, 'tilt');
    expect(panel.ops()).toHaveLength(1);
    expect(activeBones.b.b_only_bone.rotation).toBe(42);

    // Case 2: Destination model changed while B was unpicked (baseInspection cleared to null before importSideState)
    picked = 'a';
    panel.importSideState(sideStates.a);
    panel.loadSource(sourceA);
    panel.model(modelA, 'tilt');
    activeBones.b.b_only_bone.rotation = 15;
    picked = 'b';
    const invalidatedStateB: import('../web/animation-inspection.ts').AnimationSideState = {
      ...sideStates.b!,
      document: null,
      baseInspection: null,
    };
    expect(() => panel.importSideState(invalidatedStateB)).not.toThrow();
    panel.loadSource(sourceB);
    panel.model(modelB, 'tilt');
    expect(panel.ops()).toHaveLength(1);
    expect(activeBones.b.b_only_bone.rotation).toBe(42);
    panel.dispose();
  }
}
