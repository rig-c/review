import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describeAppliedRecord, dropNoticeForPanel, isAppliedOutcomeStatus, reconcilePanelStatuses, REBUILD_PANEL_KINDS, appliedPanelOps, itemApplied, type RebuildPanelKind } from '../src/applied-blocks.ts';
import { APPLIED_PATCH_PANELS } from './helpers/applied-blocks.ts';
import { APPLIED_PATCH_SCHEMA } from '../src/applied-context.ts';
import { rigWorkspaceMarkup, rigReviewDialogMarkup } from '../src/rig-workspace-markup.ts';
import { type PatchOp } from '../src/config-patch.ts';
import { sampleRecords, handoffContext, makePatchRecord } from './helpers/cross-panel-records.ts';

test('#250 condition 1: every panel kind shows a plain-words statement beside its Apply button before the click when another panel is applied, none on initial/same-panel second Apply, no modal, and refuses unknown records by name (with failing control)', () => {
  const workspaceMarkup = rigWorkspaceMarkup + rigReviewDialogMarkup;
  const retargetSource = readFileSync(join(import.meta.dir, '../web/retarget-panel.ts'), 'utf8');
  const animSource = readFileSync(join(import.meta.dir, '../web/animation-panel-dock.ts'), 'utf8');
  const stylesSource = readFileSync(join(import.meta.dir, '../web/styles.css'), 'utf8');

  // Verify placement in the shared workspace: 9 static panels plus retarget and animation, with zero new modals.
  const staticPanels: RebuildPanelKind[] = ['chest', 'mesh-edit', 'mesh', 'bones', 'rig-fields', 'cuts', 'cloth', 'physics', 'idle'];
  for (const panel of staticPanels) {
    expect(workspaceMarkup).toContain(`data-rebuild-drop="${panel}"`);
  }
  expect(retargetSource).toContain("setAttribute('data-rebuild-drop','retarget')");
  expect(animSource).toContain('data-rebuild-drop="animation"');
  // Animation drop notice sits on its own full-width line in .animation-dock-status and never uses ellipsis or max-width clipping.
  expect(stylesSource).not.toContain('.animation-editor-actions .rebuild-drop-notice');
  expect(stylesSource).toContain('.animation-dock-status>[data-rebuild-drop="animation"]');
  expect([...workspaceMarkup.matchAll(/<dialog\b/g)].length).toBe(1);

  // Full 11x11 matrix across all panel kinds.
  for (const [ownerKind, { record, part, expectedSummary }] of Object.entries(sampleRecords) as [
    RebuildPanelKind,
    (typeof sampleRecords)[RebuildPanelKind],
  ][]) {
    const described = describeAppliedRecord(record, handoffContext);
    expect(described).toEqual({
      panel: ownerKind,
      ...(part ? { part } : {}),
      summary: expectedSummary,
    });

    for (const targetPanel of REBUILD_PANEL_KINDS) {
      // Nothing applied: no statement.
      expect(dropNoticeForPanel(null, targetPanel, { part, handoff: handoffContext })).toBe('');
      const notice = dropNoticeForPanel(record, targetPanel, { part, handoff: handoffContext });
      if (targetPanel === ownerKind) {
        // A panel's own second Apply (on the same part for per-part panels): no statement.
        expect(notice).toBe('');
      } else {
        expect(notice).toBe(`This rebuild starts from the handoff and drops: ${expectedSummary}`);
      }
    }
  }

  // Per-part panel switching to a different part warns that the applied part's edit will be dropped.
  expect(dropNoticeForPanel(sampleRecords.mesh.record, 'mesh', { part: 'hair_back', handoff: handoffContext })).toBe(
    'This rebuild starts from the handoff and drops: Mesh topwear spacing 28 → 20',
  );

  // Refusal by name when a statement cannot be derived.
  expect(() => describeAppliedRecord({ schema: 'rig-review-applied/99' })).toThrow(/APPLIED_DROP_STATEMENT_UNAVAILABLE/);
  expect(() => describeAppliedRecord({ schema: APPLIED_PATCH_SCHEMA, patch: { ops: [] } })).toThrow(
    /APPLIED_DROP_STATEMENT_UNAVAILABLE/,
  );
  expect(() =>
    describeAppliedRecord(makePatchRecord('bad', 'rig', [{ op: 'replace', path: '/unknown/0', value: 1 }])),
  ).toThrow(/APPLIED_DROP_STATEMENT_UNAVAILABLE/);
  expect(() => dropNoticeForPanel(sampleRecords.physics.record, 'unknown-panel' as RebuildPanelKind)).toThrow(
    /APPLIED_DROP_STATEMENT_UNAVAILABLE/,
  );

  // Control that fails first (planted mutant: silent fallback on unknown record or missing cross-panel notice).
  const checkCondition1Gate = (
    noticeFn: typeof dropNoticeForPanel,
  ): { ok: boolean; reason?: string } => {
    const cross = noticeFn(sampleRecords.physics.record, 'bones', { handoff: handoffContext });
    if (cross !== 'This rebuild starts from the handoff and drops: Physics damping 0.85 → 0.5') {
      return { ok: false, reason: `expected cross-panel notice, got ${JSON.stringify(cross)}` };
    }
    const self = noticeFn(sampleRecords.physics.record, 'physics', { handoff: handoffContext });
    if (self !== '') return { ok: false, reason: `expected empty self-notice, got ${JSON.stringify(self)}` };
    try {
      noticeFn({ schema: 'rig-review-applied/unknown' }, 'bones');
      return { ok: false, reason: 'silent on unparseable stage record' };
    } catch (e) {
      if (!String(e).includes('APPLIED_DROP_STATEMENT_UNAVAILABLE')) {
        return { ok: false, reason: `wrong refusal code: ${String(e)}` };
      }
    }
    return { ok: true };
  };
  // Planted mutant 1: pre-#250 behavior (no drop notice).
  expect(checkCondition1Gate(() => '')).toEqual({
    ok: false,
    reason: 'expected cross-panel notice, got ""',
  });
  // Planted mutant 2: warns even on a panel's own second Apply.
  expect(
    checkCondition1Gate((rec, _panel, opts) => {
      const d = describeAppliedRecord(rec, opts?.handoff);
      return d ? `This rebuild starts from the handoff and drops: ${d.summary}` : '';
    }),
  ).toEqual({
    ok: false,
    reason: 'expected empty self-notice, got "This rebuild starts from the handoff and drops: Physics damping 0.85 → 0.5"',
  });
  // Real implementation passes.
  expect(checkCondition1Gate(dropNoticeForPanel)).toEqual({ ok: true });
});

test('#250 condition 2: after a second panel applies, the superseded panel stops reading as applied and keeps its edits in the panel for re-Apply (with failing control)', () => {
  // Pending edits held in each patch panel's in-memory edit map.
  const pendingByPanel: Record<
    (typeof APPLIED_PATCH_PANELS)[number],
    PatchOp[]
  > = {
    physics: [{ op: 'replace', path: '/constraints/0/damping', value: 0.5, name: 'hairback_r0_phys' }],
    bones: [{ op: 'replace', path: '/bones/0/at', value: [416, 424], name: 'hip' }],
    idle: [{ op: 'replace', path: '/motion/tracks/0/amp', value: 2.5, name: 'chest' }],
    'rig-fields': [{ op: 'replace', path: '/regions/hair_back', value: 'neck' }],
    cuts: [{ op: 'replace', path: '/assemble/cuts/0/overlap', value: 4, name: 'ribbon_r' }],
    cloth: [{ op: 'replace', path: '/cloth/hair_back/translate', value: 0.25 }],
  };

  // Simulate panel state: each panel holds `edits` (its user edits) and `appliedOps` (what the stage build applied).
  const createPanels = () => {
    const state = {} as Record<
      (typeof APPLIED_PATCH_PANELS)[number],
      { edits: PatchOp[]; appliedOps: PatchOp[]; isMarkedApplied: () => boolean }
    >;
    for (const panel of APPLIED_PATCH_PANELS) {
      const entry = {
        edits: pendingByPanel[panel].map(o => ({ ...o })),
        appliedOps: [] as PatchOp[],
        isMarkedApplied: (): boolean => itemApplied(entry.edits, entry.appliedOps),
      };
      state[panel] = entry;
    }
    return state;
  };

  // Control that fails first: pre-#250 renderAppliedBlocks only updated `cuts` and `cloth`, leaving `physics` marked
  // ` · applied` even after `bones` or `animation` superseded the stage build.
  const verifySupersededReconcile = (
    reconcile: (panels: ReturnType<typeof createPanels>, stageRecord: unknown) => void,
  ): { ok: boolean; reason?: string } => {
    const panels = createPanels();
    // 1. Physics applies first.
    panels.physics.appliedOps = [...pendingByPanel.physics];
    reconcile(panels, sampleRecords.physics.record);
    if (!panels.physics.isMarkedApplied()) return { ok: false, reason: 'physics not marked applied after its own Apply' };
    // 2. Bones applies second, superseding Physics.
    panels.bones.appliedOps = [...pendingByPanel.bones];
    reconcile(panels, sampleRecords.bones.record);
    if (panels.physics.isMarkedApplied()) {
      return { ok: false, reason: 'superseded physics panel still reads as applied after bones Apply' };
    }
    if (panels.physics.edits.length !== 1 || panels.physics.edits[0]!.value !== 0.5) {
      return { ok: false, reason: 'superseded physics panel lost its pending edits' };
    }
    if (!panels.bones.isMarkedApplied()) {
      return { ok: false, reason: 'bones panel not marked applied after its own Apply' };
    }
    return { ok: true };
  };

  // Pre-#250 control (only cuts and cloth reconciled from stage): fails because physics stays marked applied!
  expect(
    verifySupersededReconcile((panels, stageRecord) => {
      const on = appliedPanelOps(stageRecord);
      panels.cuts.appliedOps = on.cuts;
      panels.cloth.appliedOps = on.cloth;
    }),
  ).toEqual({
    ok: false,
    reason: 'superseded physics panel still reads as applied after bones Apply',
  });

  // Real #250 reconciliation: updates all 6 patch panels while keeping `edits` intact in every superseded panel.
  expect(
    verifySupersededReconcile((panels, stageRecord) => {
      const on = appliedPanelOps(stageRecord);
      for (const p of APPLIED_PATCH_PANELS) panels[p].appliedOps = on[p];
    }),
  ).toEqual({ ok: true });

  // Verify every pair across all 6 patch panels + animation / retarget / mesh / chest / mesh-edit records.
  const allPanels = createPanels();
  for (const [ownerKind, { record }] of Object.entries(sampleRecords) as [
    RebuildPanelKind,
    (typeof sampleRecords)[RebuildPanelKind],
  ][]) {
    const on = appliedPanelOps(record);
    for (const p of APPLIED_PATCH_PANELS) {
      allPanels[p].appliedOps = on[p];
      expect(allPanels[p].isMarkedApplied()).toBe(p === ownerKind);
      // Pending edits in the panel are never wiped by another panel's Apply.
      expect(allPanels[p].edits).toEqual(pendingByPanel[p]);
    }
  }

  // Every panel's applied-build status line across all 11 panels: cleared when superseded, restored when Undo returns
  // to that panel's build, while non-applied status text (preview notes, pre-checks, errors) is untouched.
  const sampleAppliedOutcomes: Record<RebuildPanelKind, string> = {
    chest: 'Applied topwear with @rig-c/parts 2.0.0 · remesh 0.1 s + compile 0.1 s · Reset returns to the inspected build',
    'mesh-edit':
      'Applied mesh edit 222222222222… (1 op(s) on topwear) with @rig-c/parts 2.0.0 · remesh --delta 0.1 s + compile 0.1 s · no diff · Reset returns to the inspected build',
    mesh: 'Remeshed topwear: v 40 · t 60 → v 42 · t 64 (remesh.json) · Reset returns to the inspected build',
    bones:
      'Applied patch 444444444444… (1 op(s)) with @rig-c/parts 2.0.0 · rig 0.1 s + compile 0.1 s + check 0.1 s · check PASS · Reset returns to the inspected build',
    'rig-fields':
      'Applied patch 555555555555… (1 op(s)) with @rig-c/parts 2.0.0 · rig 0.1 s + compile 0.1 s + check 0.1 s · check PASS · Reset returns to the inspected build',
    cuts: 'Applied patch 666666666666… (1 op(s)) with @rig-c/parts 2.0.0 · build 0.2 s (assemble → rig → check) + compile 0.1 s · check PASS · Reset returns to the inspected build',
    cloth:
      'Applied patch 777777777777… (1 op(s)) with @rig-c/parts 2.0.0 · propose 0.1 s + rig 0.1 s + compile 0.1 s + check 0.1 s · check PASS · Reset returns to the inspected build',
    physics:
      'Applied patch b211f66de47c… (1 op(s)) with @rig-c/parts 2.0.0 · retune 0.0 s + compile 0.0 s + check 0.0 s · check PASS · rig.json Δ1 · Reset returns to the inspected build',
    idle: 'Applied patch 999999999999… (1 op(s)) with @rig-c/parts 2.0.0 · rig 0.1 s + compile 0.1 s + check 0.1 s · check PASS · Reset returns to the inspected build',
    retarget:
      'Retargeted "walk" from walk_pose with @rig-c/pose 1.0.0 · retarget 0.1 s + compile 0.1 s · the rig\'s own animations unchanged · no diff · Reset returns to the inspected build',
    animation:
      'Applied dddddddddddd… (1 op(s) on breath) with @rig-c/parts 2.0.0 · rig 0.1 s + compile 0.1 s + check 0.1 s · check PASS · motion.json Δ1',
  };

  for (const panel of REBUILD_PANEL_KINDS) {
    expect(isAppliedOutcomeStatus(panel, sampleAppliedOutcomes[panel])).toBe(true);
    expect(isAppliedOutcomeStatus(panel, '')).toBe(false);
    expect(isAppliedOutcomeStatus(panel, 'REBUILD_FAILED: exit 1')).toBe(false);
  }
  // Animation local preview note starts with "Applied " but is NOT a scratch-build outcome line.
  expect(
    isAppliedOutcomeStatus('animation', 'Applied set_key_value on idle track 0 (1 pending op(s), preview active).'),
  ).toBe(false);

  // Failing control for status-line reconciliation:
  // Mutant A leaves the superseded panel's "Applied patch …" status line in place when another panel's build lands.
  // Mutant B clears the superseded panel's status line on the second Apply, but fails to restore it on Undo.
  const verifyStatusLineGate = (
    reconcileFn: typeof reconcilePanelStatuses,
  ): { ok: boolean; reason?: string } => {
    for (const firstPanel of REBUILD_PANEL_KINDS) {
      for (const secondPanel of REBUILD_PANEL_KINDS) {
        if (firstPanel === secondPanel) continue;
        // Step 1: `firstPanel` applies; its status line holds its applied outcome.
        let statuses: Record<RebuildPanelKind, string> = {} as Record<RebuildPanelKind, string>;
        for (const p of REBUILD_PANEL_KINDS) statuses[p] = p === firstPanel ? sampleAppliedOutcomes[p] : '';
        statuses = reconcileFn(statuses, sampleRecords[firstPanel].record, null);
        if (statuses[firstPanel] !== sampleAppliedOutcomes[firstPanel]) {
          return { ok: false, reason: `${firstPanel} lost its own status line right after its Apply` };
        }
        // Step 2: `secondPanel` applies, superseding `firstPanel`.
        statuses[secondPanel] = sampleAppliedOutcomes[secondPanel];
        statuses = reconcileFn(statuses, sampleRecords[secondPanel].record, null);
        if (statuses[firstPanel] !== '') {
          return {
            ok: false,
            reason: `superseded ${firstPanel} kept applied status line after ${secondPanel} Apply: ${JSON.stringify(statuses[firstPanel])}`,
          };
        }
        if (statuses[secondPanel] !== sampleAppliedOutcomes[secondPanel]) {
          return { ok: false, reason: `${secondPanel} lost its own status line on Apply` };
        }
        // Step 3: Undo returns the stage to `firstPanel`'s build (`restored` outcome supplied).
        statuses = reconcileFn(statuses, sampleRecords[firstPanel].record, {
          panel: firstPanel,
          ...(sampleRecords[firstPanel].part ? { part: sampleRecords[firstPanel].part } : {}),
          text: sampleAppliedOutcomes[firstPanel],
        });
        if (statuses[firstPanel] !== sampleAppliedOutcomes[firstPanel]) {
          return {
            ok: false,
            reason: `${firstPanel} status line was not restored on Undo: got ${JSON.stringify(statuses[firstPanel])}`,
          };
        }
        if (statuses[secondPanel] !== '') {
          return {
            ok: false,
            reason: `undone ${secondPanel} kept applied status line after Undo: ${JSON.stringify(statuses[secondPanel])}`,
          };
        }
      }
    }
    return { ok: true };
  };

  // Control 1 (pre-fix bug caught on superseded-panel-keeps-edits-1440x900.png): leaves status lines untouched.
  expect(
    verifyStatusLineGate(current => {
      const out = {} as Record<RebuildPanelKind, string>;
      for (const p of REBUILD_PANEL_KINDS) {
        const v = current[p];
        out[p] = typeof v === 'string' ? v : (v?.text ?? '');
      }
      return out;
    }),
  ).toEqual({
    ok: false,
    reason: `superseded chest kept applied status line after mesh-edit Apply: ${JSON.stringify(sampleAppliedOutcomes.chest)}`,
  });

  // Control 2: clears superseded status lines, but forgets to restore the earlier panel's status line on Undo.
  expect(
    verifyStatusLineGate((current, record) => reconcilePanelStatuses(current, record, null)),
  ).toEqual({
    ok: false,
    reason: 'chest status line was not restored on Undo: got ""',
  });

  // Real implementation passes across all 11x10 ordered panel pairs.
  expect(verifyStatusLineGate(reconcilePanelStatuses)).toEqual({ ok: true });

  // Non-applied status text (e.g., Animation's local preview line or a pre-check refusal) is preserved when another panel applies.
  const withPreviewAndRefusal = reconcilePanelStatuses(
    {
      physics: sampleAppliedOutcomes.physics,
      animation: 'Applied set_key_value on idle track 0 (1 pending op(s), preview active).',
      mesh: 'CONFIG_MESH_SPACING: spacing must be >= 4 (review pre-check; nothing sent)',
    },
    sampleRecords.bones.record,
    null,
  );
  expect(withPreviewAndRefusal.physics).toBe('');
  expect(withPreviewAndRefusal.animation).toBe(
    'Applied set_key_value on idle track 0 (1 pending op(s), preview active).',
  );
  expect(withPreviewAndRefusal.mesh).toBe('CONFIG_MESH_SPACING: spacing must be >= 4 (review pre-check; nothing sent)');
});
