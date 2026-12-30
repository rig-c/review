import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AnimationOpBuilder } from '../src/animation-ops.ts';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';

test('PR #260 findings: Shift-click 150ms hold does not undo selection, and distinct undo gestures never merge across apply, moveSelection, or deleteSelection', async () => {
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const winTarget = new EventTarget();
  const docTarget = new EventTarget();
  Object.assign(docTarget, {
    createElement: (tag: string) => new StubElement(tag),
    createElementNS: (_ns: string, tag: string) => new StubElement(tag),
  });
  Object.defineProperty(globalThis, 'document', {
    value: docTarget,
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

    // Finding 2a: Two withUndoGroup() calls with values 10 and 20 must undo to 10, not to the base value (0)
    {
      const builder = new AnimationOpBuilder(demoText);
      const g1 = builder.beginUndoGroup();
      builder.withUndoGroup(g1, () => {
        builder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [10] });
      });
      const g2 = builder.beginUndoGroup();
      builder.withUndoGroup(g2, () => {
        builder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [20] });
      });
      expect(builder.undo()).toBe(true);
      const afterFirstUndo = JSON.parse(builder.text).animations.tilt.tracks[0].keys[0].v;
      expect(afterFirstUndo).toEqual([10]);
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(demoText);
    }

    // Finding 2b: Stage drag (withUndoGroup) after a numeric edit (ungrouped) on the same key must undo only the stage drag
    {
      // jscpd:ignore-start -- symmetric undo-boundary assertion mirrors Finding 2a with ungrouped first edit
      const builder = new AnimationOpBuilder(demoText);
      builder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [10] });
      const g1 = builder.beginUndoGroup();
      builder.withUndoGroup(g1, () => {
        builder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [20] });
      });
      expect(builder.undo()).toBe(true);
      const afterFirstUndo = JSON.parse(builder.text).animations.tilt.tracks[0].keys[0].v;
      expect(afterFirstUndo).toEqual([10]);
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(demoText);
      // jscpd:ignore-end
    }

    // Finding 2c: moveSelection across two distinct explicit undo groups (or after a single-key move) must not merge
    {
      const builder = new AnimationOpBuilder(demoText);
      const sel = [
        { track: 0, key: 1 },
        { track: 1, key: 1 },
      ];
      const g1 = builder.beginUndoGroup();
      builder.withUndoGroup(g1, () => {
        builder.moveSelection('smile', sel, 0.05); // 0.25 -> 0.30
      });
      const g2 = builder.beginUndoGroup();
      builder.withUndoGroup(g2, () => {
        builder.moveSelection('smile', sel, 0.05); // 0.30 -> 0.35
      });
      expect(builder.undo()).toBe(true);
      const parsedAfterUndo1 = JSON.parse(builder.text).animations.smile.tracks;
      expect(parsedAfterUndo1[0].keys[1].t).toBe(0.3);
      expect(parsedAfterUndo1[1].keys[1].t).toBe(0.3);
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(demoText);

      // Single-key move on (0, 1) followed by group move on [(0, 1), (1, 1)] must not coalesce the single-key move into the group move
      builder.apply({ op: 'set_key_time', animation: 'smile', track: 0, key: 1, time: 0.3 });
      builder.moveSelection('smile', sel, 0.05);
      expect(builder.undo()).toBe(true);
      const parsedAfterGroupUndo = JSON.parse(builder.text).animations.smile.tracks;
      expect(parsedAfterGroupUndo[0].keys[1].t).toBe(0.3);
      expect(parsedAfterGroupUndo[1].keys[1].t).toBe(0.25);
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(demoText);
    }

    // Finding 2d: deleteSelection (and apply) returning text to baseText after an earlier gesture must not wipe earlier history
    {
      const builder = new AnimationOpBuilder(demoText);
      const g1 = builder.beginUndoGroup();
      builder.withUndoGroup(g1, () => {
        builder.apply({ op: 'insert_key', animation: 'smile', track: 0, time: 0.6, value: [1, 1] });
        builder.apply({ op: 'insert_key', animation: 'smile', track: 1, time: 0.6, value: [0] });
      });
      const textAfterInsert = builder.text;
      // Now deleteSelection removes the two newly inserted keys at index 2, returning text to demoText
      builder.deleteSelection('smile', [
        { track: 0, key: 2 },
        { track: 1, key: 2 },
      ]);
      expect(builder.text).toBe(demoText);
      // Undo must undo the deleteSelection and restore the two inserted keys!
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(textAfterInsert);
      expect(builder.undo()).toBe(true);
      expect(builder.text).toBe(demoText);
    }

    // Finding 1: Holding Shift+pointerdown for 150ms before pointerup+click must NOT double-toggle and undo selection
    {
      const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
      const model = {
        spec: 'rigc-compiled/3',
        skeleton: { width: 100, height: 100 },
        pages: [],
        bones: [
          { name: 'head', x: 0, y: 30, rotation: 0, scaleX: 1, scaleY: 1 },
          { name: 'brow_r', parent: 'head', x: 10, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
        ],
        slots: [],
        skins: [{ name: 'default', attachments: {} }],
        animations: [
          {
            name: 'smile',
            duration: 1.6,
            bones: [
              {
                name: 'head',
                timelines: [{ name: 'rotate', keys: [{ time: 0, value: 0 }, { time: 0.3, value: 3 }, { time: 1.6, value: 0 }] }],
              },
              {
                name: 'brow_r',
                timelines: [{ name: 'translate', keys: [{ time: 0, x: 0, y: 0 }, { time: 0.3, x: 0, y: 2.2 }, { time: 1.6, x: 0, y: 0 }] }],
              },
            ],
            slots: [],
          },
        ],
      };
      const smileSourceText = JSON.stringify(
        {
          spec: 'rigc-motion/1',
          animations: {
            smile: {
              duration: 1.6,
              loop: false,
              tracks: [
                { bone: 'head', property: 'rotate', keys: [{ t: 0, v: [0] }, { t: 0.3, v: [3] }, { t: 1.6, v: [0] }] },
                { bone: 'brow_r', property: 'translate', keys: [{ t: 0, v: [0, 0] }, { t: 0.3, v: [0, 2.2] }, { t: 1.6, v: [0, 0] }] },
              ],
            },
          },
        },
        null,
        2,
      );
      // jscpd:ignore-start -- isolated stub panel instantiation kept self-contained for 6-bone capture test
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
      // jscpd:ignore-end
      panel.loadSource({
        available: true,
        reason: null,
        path: 'animations.json',
        sha256: sha256(smileSourceText),
        text: smileSourceText,
        easings: {},
      });
      panel.model(model, 'smile');
      panel.update(0.3, 1.6);

      expect(panel.selectKey(0, 1)).toBe(true);
      expect(panel.selectedKeysInfo()).toHaveLength(1);

      const track1Marks = host.querySelectorAll('.animation-key').filter((m) => m.dataset.sourceTrack === '1');
      const mark = track1Marks[1]!;

      const downEv = Object.assign(new Event('pointerdown', { cancelable: true }), {
        isPrimary: true,
        button: 0,
        pointerId: 11,
        shiftKey: true,
        clientX: 50,
      });
      mark.dispatchEvent(downEv);
      expect(panel.selectedKeysInfo()).toHaveLength(2);

      // Hold the mouse button for 150ms (realistic human press duration)
      await new Promise((r) => setTimeout(r, 150));

      const upEv = Object.assign(new Event('pointerup', { cancelable: true }), {
        isPrimary: true,
        button: 0,
        pointerId: 11,
        shiftKey: true,
        clientX: 50,
      });
      mark.dispatchEvent(upEv);
      const clickEv = Object.assign(new Event('click', { cancelable: true }), {
        shiftKey: true,
      });
      mark.dispatchEvent(clickEv);

      // Selection must still have 2 keys (not undone by the click on release)!
      expect(panel.selectedKeysInfo()).toHaveLength(2);
      panel.dispose();

      // Planted mutant for Finding 1: re-introduce setTimeout(..., 0) in if(e.shiftKey) -> 150ms hold undoes selection!
      const webSrc = readFileSync(new URL('../web/animation-panel-timeline.ts', import.meta.url), 'utf8');
      expect(webSrc).toContain('if(e.shiftKey){\n    this.panel.toggleKeySelection(trackIndex,liveIdx,trackPointer);\n    this.view.renderChannels();\n    return;\n   }');
      const mutantWebTs = webSrc
        .replace(
          'if(this.suppressNextKeyClick||(isEditable&&cls&&(e?.detail??0)>0)){',
          'if(this.suppressNextKeyClick){',
        )
        .replace(
          'if(e.shiftKey){\n    this.panel.toggleKeySelection(trackIndex,liveIdx,trackPointer);\n    this.view.renderChannels();\n    return;\n   }',
          'if(e.shiftKey){\n    this.panel.toggleKeySelection(trackIndex,liveIdx,trackPointer);\n    this.view.renderChannels();\n    setTimeout(()=>{this.suppressNextKeyClick=false;},0);\n    return;\n   }',
        );
      const mutantWebJs = new Bun.Transpiler({ loader: 'ts' })
        .transformSync(mutantWebTs)
        .replaceAll('../src/', new URL('../src/', import.meta.url).href)
        .replaceAll('./', new URL('../web/', import.meta.url).href);
      const timelineUrl = 'data:text/javascript;base64,' + Buffer.from(mutantWebJs).toString('base64');
      const panelSource = readFileSync(new URL('../web/animation-inspection.ts', import.meta.url), 'utf8');
      const panelJs = new Bun.Transpiler({loader:'ts'}).transformSync(panelSource.replace('./animation-panel-timeline.ts', timelineUrl))
        .replaceAll('../src/', new URL('../src/', import.meta.url).href)
        .replaceAll('./', new URL('../web/', import.meta.url).href);
      const modWebMutant = await import(
        'data:text/javascript;base64,' + Buffer.from(panelJs).toString('base64')
      );
      const mHost = new StubElement('section');
      const mStage = new StubElement('div');
      const mPanel = new modWebMutant.AnimationInspectionPanel({
        host: mHost,
        stage: mStage,
        select: () => {},
        seek: () => {},
        project: (x: number, y: number) => ({ x, y }),
        enabled: () => true,
        preview: () => {},
        apply: async () => {},
      });
      mPanel.loadSource({
        available: true,
        reason: null,
        path: 'animations.json',
        sha256: sha256(smileSourceText),
        text: smileSourceText,
        easings: {},
      });
      mPanel.model(model, 'smile');
      mPanel.update(0.3, 1.6);
      mPanel.selectKey(0, 1);
      const mMark = mHost.querySelectorAll('.animation-key').filter((m) => m.dataset.sourceTrack === '1')[1]!;
      mMark.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 12, shiftKey: true, clientX: 50 }));
      await new Promise((r) => setTimeout(r, 150));
      mMark.dispatchEvent(Object.assign(new Event('pointerup', { cancelable: true }), { isPrimary: true, button: 0, pointerId: 12, shiftKey: true, clientX: 50 }));
      mMark.dispatchEvent(Object.assign(new Event('click', { cancelable: true }), { shiftKey: true }));
      expect(mPanel.selectedKeysInfo()).toHaveLength(1);
      mPanel.dispose();

      // Planted mutant for Finding 2: remove last.undoGroupId === this.activeUndoGroupId check -> undo merges 10 and 20 to 0!
      const opsSrc = readFileSync(new URL('../src/animation-ops.ts', import.meta.url), 'utf8');
      expect(opsSrc).toContain('last.undoGroupId === this.activeUndoGroupId &&');
      const mutantOpsTs = opsSrc.replaceAll('last.undoGroupId === this.activeUndoGroupId &&', '');
      const mutantOpsJs = new Bun.Transpiler({ loader: 'ts' })
        .transformSync(mutantOpsTs)
        .replaceAll('./', new URL('../src/', import.meta.url).href);
      const modOpsMutant = await import(
        'data:text/javascript;base64,' + Buffer.from(mutantOpsJs).toString('base64')
      );
      const mBuilder = new modOpsMutant.AnimationOpBuilder(demoText);
      const mg1 = mBuilder.beginUndoGroup();
      mBuilder.withUndoGroup(mg1, () => {
        mBuilder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [10] });
      });
      const mg2 = mBuilder.beginUndoGroup();
      mBuilder.withUndoGroup(mg2, () => {
        mBuilder.apply({ op: 'set_key_value', animation: 'tilt', track: 0, key: 0, value: [20] });
      });
      mBuilder.undo();
      expect(JSON.parse(mBuilder.text).animations.tilt.tracks[0].keys[0].v).toEqual([0]);
    }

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

    // 10. PR #262 Finding 2 (P2): Resetting an applied Build A and picking Build B during the async
    //     resetRebuild() await must not wipe Build B's pending edits or copy Build B's builder into Build A.
    const compiledTilt6Bones = {
      spec: 'rigc-compiled/3',
      skeleton: { width: 100, height: 100 },
      pages: [],
      bones: [
        { name: 'root', x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'hip', parent: 'root', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'chest', parent: 'hip', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'head', parent: 'chest', x: 0, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'brow_r', parent: 'head', x: 6, y: 6, rotation: 0, scaleX: 1, scaleY: 1 },
        { name: 'brow_l', parent: 'head', x: -6, y: 6, rotation: 0, scaleX: 1, scaleY: 1 },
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
            {
              name: 'chest',
              timelines: [
                {
                  name: 'rotate',
                  keys: [
                    { time: 0, value: 0 },
                    { time: 0.45, value: 3.5 },
                    { time: 1.6, value: 0 },
                  ],
                },
              ],
            },
          ],
          slots: [],
        },
      ],
    };
    {
      const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
      const demoText = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
      const demoHash = sha256(demoText);
      const source = { available: true, reason: null, path: 'animations.json', sha256: demoHash, text: demoText, easings: {} };
      const compiled = compiledTilt6Bones;

      // Planted mutant control first: unconditional resetEdits() + exportSideState() after await wipes B and corrupts A
      {
        const hostM = new StubElement('section');
        const stageM = new StubElement('div');
        const sideStatesM: Record<'a' | 'b', import('../web/animation-inspection.ts').AnimationSideState | null> = { a: null, b: null };
        const panelM = new AnimationInspectionPanel({
          host: hostM as unknown as HTMLElement,
          stage: stageM as unknown as HTMLElement,
          select: () => {},
          seek: () => {},
          project: (x, y) => ({ x, y }),
          enabled: () => true,
          preview: () => {},
          apply: async () => {},
        });
        panelM.loadSource(source);
        panelM.model(compiled, 'tilt');
        panelM.setKeyValue(0, 1, 0, 18);
        panelM.reconcileStageApplied({ ops: [...panelM.ops()] } as unknown as Parameters<typeof panelM.reconcileStageApplied>[0]);
        sideStatesM.a = panelM.exportSideState();

        // Simulate user starting reset on A, then switching to B and editing B during await
        panelM.importSideState(sideStatesM.b);
        panelM.loadSource(source);
        panelM.model(compiled, 'tilt');
        panelM.setKeyValue(0, 1, 0, 33);
        sideStatesM.b = panelM.exportSideState();
        expect(panelM.ops()).toHaveLength(1);

        // Mutant completion of A's reset touches shared panelM unconditionally and exports into A:
        panelM.resetEdits();
        sideStatesM.a = panelM.exportSideState();
        expect(panelM.ops()).toHaveLength(0); // Mutant wiped B's pending edit!
        panelM.dispose();
      }

      // Fixed side-bound completion: reset on A updates A's sideState and only touches the shared panel if pickedSide === 'a'
      {
        const host = new StubElement('section');
        const stage = new StubElement('div');
        let picked: 'a' | 'b' = 'a';
        const sideStates: Record<'a' | 'b', import('../web/animation-inspection.ts').AnimationSideState | null> = { a: null, b: null };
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
        panel.loadSource(source);
        panel.model(compiled, 'tilt');
        panel.setKeyValue(0, 1, 0, 18);
        panel.reconcileStageApplied({ ops: [...panel.ops()] } as unknown as Parameters<typeof panel.reconcileStageApplied>[0]);
        sideStates.a = panel.exportSideState();

        let resolveReset!: () => void;
        const resetPromise = new Promise<void>((r) => {
          resolveReset = r;
        });

        const resetAnimationBuildForSide = async () => {
          const side = picked;
          panel.resetEdits();
          sideStates[side] = panel.exportSideState();
          await resetPromise;
          if (sideStates[side]) {
            sideStates[side] = {
              ...sideStates[side]!,
              appliedOps: [],
              editorStatus: { text: 'Showing inspected build.', error: false },
            };
          }
          if (picked === side) {
            panel.resetEdits();
            panel.setEditorStatus('Showing inspected build.', false);
            sideStates[side] = panel.exportSideState();
          }
        };

        const inflight = resetAnimationBuildForSide();

        // While A's resetRebuild is awaiting, switch to B and make a pending edit (33 deg)
        picked = 'b';
        panel.importSideState(sideStates.b);
        panel.loadSource(source);
        panel.model(compiled, 'tilt');
        const editB = panel.setKeyValue(0, 1, 0, 33);
        expect(editB.ok).toBe(true);
        sideStates.b = panel.exportSideState();

        // Complete A's resetRebuild while B is still picked
        resolveReset();
        await inflight;

        // B's pending edit on the visible panel is untouched, and A's sideState has 0 ops!
        expect(panel.ops()).toHaveLength(1);
        expect((panel.ops()[0] as { value?: number }).value).toBe(33);
        expect(sideStates.a?.appliedOps).toEqual([]);
        expect(sideStates.a?.builder?.ops).toEqual([]);

        // Switching back to A shows 0 ops on A
        sideStates.b = panel.exportSideState();
        picked = 'a';
        panel.importSideState(sideStates.a);
        panel.loadSource(source);
        panel.model(compiled, 'tilt');
        expect(panel.ops()).toHaveLength(0);
        panel.dispose();
      }
    }

    // 11. PR #262 Finding 3 (P2): redraw() during playback must not re-parse the motion document
    //     on every frame per bone (0 JSON.parse calls per presented playback frame, whether bonePoints
    //     are hidden or shown).
    {
      const { AnimationInspectionPanel } = await import('../web/animation-inspection.ts');
      const demoText = readFileSync(new URL('./fixtures/motion/demo.json', import.meta.url), 'utf8');
      const demoHash = sha256(demoText);
      const source = { available: true, reason: null, path: 'animations.json', sha256: demoHash, text: demoText, easings: {} };
      const compiled = compiledTilt6Bones;
      const boneNames = ['root', 'hip', 'chest', 'head', 'brow_r', 'brow_l'];

      // jscpd:ignore-start -- isolated stub panel instantiation kept self-contained for 6-bone capture test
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
      // jscpd:ignore-end

      panel.loadSource(source);
      panel.model(compiled, 'tilt');

      const stubPlayer = {
        bone: (_name: string) => ({ x: 0, y: 10, active: true, a: 1, b: 0, c: 0, d: 1 }),
      } as unknown as Pick<import('@rig-c/play').RigPlayer, 'bone'>;
      const stubFrame = {} as unknown as import('@rig-c/play').PosedFrame;

      // Warm initial render / classification cache once outside the frame loop
      panel.capture(stubPlayer, stubFrame);
      panel.redraw(true);

      const origParse = JSON.parse;
      let parseCountHidden = 0;
      let parseCountVisible = 0;

      // Planted mutant control: uncached per-bone classification in redraw() parses (4*B + E) = 26 times per redraw
      // (52 times per 2-redraw presented playback frame on the 6-bone tilt rig where B=6, E=2).
      const runUncachedMutantRedraw = () => {
        let mutantParses = 0;
        for (const bName of boneNames) {
          // isBoneEditableInMode(bName, 'rotate'): gateInfo (1 parse) + tracksInfo (1 parse) = 2 parses
          origParse(demoText);
          origParse(demoText);
          // isBoneEditableInMode(bName, 'translate'): gateInfo (1 parse) + tracksInfo (1 parse) = 2 parses
          origParse(demoText);
          origParse(demoText);
          mutantParses += 4;
          if (bName === 'head' || bName === 'chest') {
            // firstEditableTrackIndexForBone(bName, 'rotate'): tracksInfo (1 parse)
            origParse(demoText);
            mutantParses += 1;
          }
        }
        return mutantParses;
      };
      expect(runUncachedMutantRedraw() * 2).toBe(52);

      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
        parseCountHidden++;
        return origParse(...args);
      }) as typeof JSON.parse;
      try {
        for (let frame = 0; frame < 10; frame++) {
          const t = (frame * 0.1) % 1.6;
          panel.update(t, 1.6);
          panel.capture(stubPlayer, stubFrame);
          panel.redraw(false);
        }
      } finally {
        JSON.parse = origParse;
      }
      expect(parseCountHidden).toBe(0);

      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
        parseCountVisible++;
        return origParse(...args);
      }) as typeof JSON.parse;
      try {
        for (let frame = 0; frame < 10; frame++) {
          const t = (frame * 0.1) % 1.6;
          panel.update(t, 1.6);
          panel.capture(stubPlayer, stubFrame);
          panel.redraw(true);
        }
      } finally {
        JSON.parse = origParse;
      }
      expect(parseCountVisible).toBe(0);

      // When an edit mutates builder.text, subsequent redraw(true) calls reuse the cached draftDocument/gate/tracks (0 parses)
      const res = panel.setKeyValue(0, 1, 0, 22);
      expect(res.ok).toBe(true);
      let parseCountAfterEditRedraw = 0;
      JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
        parseCountAfterEditRedraw++;
        return origParse(...args);
      }) as typeof JSON.parse;
      try {
        panel.redraw(true);
        panel.redraw(true);
      } finally {
        JSON.parse = origParse;
      }
      expect(parseCountAfterEditRedraw).toBe(0);
      panel.dispose();
    }
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
