import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { AnimationOpBuilder } from '../src/animation-ops.ts';
import { sha256, StubElement } from './helpers/animation-ops-fixture.ts';
import { checkOverlappingBones } from './animation-ops-gestures-overlap.ts';
import { checkCompareIsolation } from './animation-ops-gestures-compare.ts';
import { checkResetAndPlayback } from './animation-ops-gestures-playback.ts';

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

    await checkOverlappingBones();
    await checkCompareIsolation();
    await checkResetAndPlayback();
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else Reflect.deleteProperty(globalThis, 'document');
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
