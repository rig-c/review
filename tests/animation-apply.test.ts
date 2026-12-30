import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evaluateBoneLocals, readAnimationInspection } from '../src/animation-inspection.ts';
import { animationOpsText, MAX_ANIMATION_OPS, overlayDraftOnInspection, type AnimationSourceOp } from '../src/animation-ops.ts';
import { applyAnimationOps } from './helpers/animation-inspection.ts';
import { animationPreviewAdjust } from '../web/preview.ts';
import { APPLIED_ANIMATION_SCHEMA, appliedCheckRefusal, appliedSummary, parseAppliedContext } from '../src/applied-context.ts';
import { loadCompare } from '../src/compare.ts';
import { startCompareServer } from '../src/compare-server.ts';
import { loadReview } from '../src/manifest.ts';
import { animationId } from '../src/rebuild.ts';
import { startServer } from '../src/server.ts';
import {
  animationAppliedRecord,
  animationOutcomeLine,
  parseApplied,
  recordFor,
  type AnimationJobView,
  type UndoView,
} from '../web/rebuild-client.ts';
import {
  treeSha256,
  assertCompiledMatchesDraftUnderH5,
  createAnimationApplyFixture,
  installStandinProducer,
} from './helpers/animation-apply-fixture.ts';

// #1081: this case took 10.05 s on macOS across 46 fixture subprocesses and two server bundles.
test('Slice 2 Apply: retime, delete, insert, value, curve match H5; cumulative second Apply vs control [op2]; kept and evicted Undo restore scratch text and build byte-for-byte; pack flags, no-op, stale hash and t > duration; compare mode isolates sides', async () => {
  const root = mkdtempSync(join(tmpdir(), 'review-anim-apply-'));
  try {
    installStandinProducer(root);
    const { pkgDir, configHash, animationsFromHash, demoAnimText } = createAnimationApplyFixture(root, 'pkg');
    const stateDir = join(root, 'state');
    const beforePkgTree = treeSha256(pkgDir);

    const pkg = await loadReview(pkgDir);
    const server = await startServer(pkg, { port: 0, stateDir, cwd: root });
    const base = `http://127.0.0.1:${server.port}`;

    try {
      const api = async <T = any>(path: string, body?: unknown): Promise<T> => {
        const res = await fetch(`${base}${path}`, {
          method: body !== undefined ? 'POST' : 'GET',
          headers: { Origin: base, 'Content-Type': 'application/json' },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return (await res.json()) as T;
      };
      const settle = async (job: AnimationJobView): Promise<AnimationJobView> => {
        let cur = job;
        for (let i = 0; cur.status === 'running' && i < 200; i++) {
          await Bun.sleep(20);
          cur = await api<AnimationJobView>(`/api/rebuild/${cur.id}`);
        }
        return cur;
      };

      // 0. GET /api/rebuild returns animations source status (path, sha256, text) for Slice 3 dopesheet editing
      const rebuildDescribe = await api<{
        animations: { available: boolean; reason: string | null; path: string | null; sha256: string | null; text: string | null };
      }>('/api/rebuild');
      expect(rebuildDescribe.animations.available).toBe(true);
      expect(rebuildDescribe.animations.reason).toBeNull();
      expect(rebuildDescribe.animations.path).toBe('animations.json');
      expect(rebuildDescribe.animations.sha256).toBe(animationsFromHash);
      expect(rebuildDescribe.animations.text).toBe(demoAnimText);

      // 1. Required animationsFromHash validation, stale hash refusal, MAX_ANIMATION_OPS cap, and no-op Apply refusals
      const tooManyOpsReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          animationsFromHash,
          ops: Array.from({ length: MAX_ANIMATION_OPS + 1 }, (_, i) => ({
            op: 'set_key_value' as const,
            animation: 'tilt',
            track: 0,
            key: 1,
            channel: 0,
            value: 5 + i * 0.01,
          })),
        },
      });
      expect(tooManyOpsReply.status).toBe('refused');
      expect(tooManyOpsReply.error).toStartWith('ANIMATION_OPS_TOO_MANY:');
      const missingHashReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 }],
        },
      });
      expect(missingHashReply.status).toBe('refused');
      expect(missingHashReply.error).toStartWith('REBUILD_REQUEST_INVALID:');

      for (const flag of ['constructor', '__proto__', 'toString']) {
        const malformed = await api<{ status: string; error: string }>('/api/rebuild', {
          animation: {
            configHash, animationsFromHash, args: [flag, 'ctl'],
            ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 }],
          },
        });
        expect(malformed.status).toBe('refused');
        expect(malformed.error).toStartWith(`REBUILD_REQUEST_INVALID: args: ${flag} is not a flag`);
      }

      const staleHashReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          animationsFromHash: '0'.repeat(64),
          ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 }],
        },
      });
      expect(staleHashReply.status).toBe('refused');
      expect(staleHashReply.error).toStartWith('REBUILD_ANIMATIONS_STALE:');

      const emptyReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: { configHash, animationsFromHash, ops: [] },
      });
      expect(emptyReply.status).toBe('refused');
      expect(emptyReply.error).toStartWith('ANIMATION_OPS_EMPTY:');

      const sameTimeReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          animationsFromHash,
          ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.35 }],
        },
      });
      expect(sameTimeReply.status).toBe('refused');
      expect(sameTimeReply.error).toStartWith('ANIMATION_OPS_NOOP:');

      const coalescedNoopReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          animationsFromHash,
          ops: [
            { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.48 },
            { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.35 },
          ],
        },
      });
      expect(coalescedNoopReply.status).toBe('refused');
      expect(coalescedNoopReply.error).toStartWith('ANIMATION_OPS_NOOP:');
      expect(existsSync(join(stateDir, 'rebuild'))).toBe(false);
      expect(treeSha256(pkgDir)).toBe(beforePkgTree);

      // 2. Out-of-bounds key (t > duration) is refused by name with nothing landed
      const oobJob = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: {
            configHash,
            animationsFromHash,
            ops: [{ op: 'set_key_time', animation: 'tilt', track: 0, key: 4, time: 2.5 }],
          },
        }),
      );
      expect(oobJob.status).toBe('refused');
      expect(oobJob.producerLine).toContain('CE_COMPILE_KEY_AFTER_DURATION');
      expect(existsSync(join(stateDir, 'rebuild', pkg.sourceHash, oobJob.id))).toBe(false);
      expect((await api<{ depth: number }>('/api/rebuild/history')).depth).toBe(0);

      // 3. Each of retime, delete, insert, value, and curve builds a revision matching H5 via readAnimationInspection
      const cases: Array<{ label: string; op: AnimationSourceOp; anim: string; track: number }> = [
        {
          label: 'retime',
          op: { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 },
          anim: 'tilt',
          track: 0,
        },
        {
          label: 'delete',
          op: { op: 'delete_key', animation: 'tilt', track: 0, key: 2 },
          anim: 'tilt',
          track: 0,
        },
        {
          label: 'insert',
          op: {
            op: 'insert_key',
            animation: 'tilt',
            track: 0,
            time: 0.68,
            value: [6.25],
            curve: [0.75, 6.25, 0.85, 8.5],
          },
          anim: 'tilt',
          track: 0,
        },
        {
          label: 'value',
          op: { op: 'set_key_value', animation: 'hop', track: 2, key: 1, channel: 0, value: 1.08 },
          anim: 'hop',
          track: 2,
        },
        {
          label: 'curve',
          op: { op: 'set_key_curve', animation: 'tilt', track: 0, key: 0, curve: 'stepped' },
          anim: 'tilt',
          track: 0,
        },
      ];

      for (const item of cases) {
        const histBefore = await api<{ depth: number; records: Array<{ id: string }> }>('/api/rebuild/history');
        if (histBefore.depth > 0) {
          await api('/api/rebuild/undo', { from: histBefore.records.at(-1)!.id });
        }
        const job = await settle(
          await api<AnimationJobView>('/api/rebuild', {
            animation: { configHash, animationsFromHash, ops: [item.op] },
          }),
        );
        expect(job.status, item.label).toBe('built');
        expect(job.kind).toBe('animation');
        expect(job.op).toBe('rig');
        expect(job.check?.pass).toBe(true);
        expect(job.id).toBe(
          animationId({
            sourceHash: pkg.sourceHash,
            configHash,
            animationsFromHash,
            opsText: animationOpsText([item.op]),
            producer: '@rig-c/parts@2.0.0',
            compiler: 'rig-c@3.0.0',
          }),
        );

        const expectedText = applyAnimationOps(demoAnimText, [item.op]).text;
        const scratchAnimPath = join(stateDir, 'rebuild', pkg.sourceHash, job.id, 'animations.json');
        expect(readFileSync(scratchAnimPath, 'utf8')).toBe(expectedText);

        const compiledModel = await (await fetch(`${base}${job.build!.modelUrl}`)).json();
        assertCompiledMatchesDraftUnderH5(compiledModel, expectedText, item.anim, item.track);

        // Slice 3 Bar 3: Pending preview pose (overlayDraftOnInspection + animationPreviewAdjust on the base model)
        // matches the post-Apply compiled model's bone locals within Math.fround (0 ULP difference) at all sample times
        const baseModel = JSON.parse(readFileSync(join(pkgDir, 'skeleton.model.json'), 'utf8'));
        const baseInsp = readAnimationInspection(baseModel, item.anim);
        const overlaidInsp = overlayDraftOnInspection(baseInsp, expectedText);
        const compiledInsp = readAnimationInspection(compiledModel, item.anim);
        const previewAdjust = animationPreviewAdjust(
          overlaidInsp,
          new Set(compiledInsp.bones.map((b) => b.name)),
          false,
        )!;
        expect(previewAdjust).toBeFunction();
        for (let stepIdx = 0; stepIdx <= 20; stepIdx++) {
          const sampleT = Number(((stepIdx / 20) * 1.2).toFixed(4));
          const previewBones = new Map(
            baseInsp.bones.map((b) => [
              b.name,
              {
                rotation: b.rotation ?? 0,
                x: b.x ?? 0,
                y: b.y ?? 0,
                scaleX: b.scaleX ?? 1,
                scaleY: b.scaleY ?? 1,
                shearX: b.shearX ?? 0,
                shearY: b.shearY ?? 0,
              },
            ]),
          );
          previewAdjust(
            {
              names: [...previewBones.keys()],
              bone: (name: string) => previewBones.get(name)!,
            },
            { animation: item.anim, trackTime: sampleT, globalTime: sampleT },
          );
          for (const b of compiledInsp.bones) {
            const pLocals = previewBones.get(b.name)!;
            const cLocals = evaluateBoneLocals(compiledInsp, b.name, sampleT);
            for (const ch of ['rotation', 'x', 'y', 'scaleX', 'scaleY', 'shearX', 'shearY'] as const) {
              expect(Math.fround(pLocals[ch]), `${item.label} ${b.name}.${ch} at t=${sampleT}`).toBe(
                Math.fround(cLocals[ch]),
              );
            }
          }
        }

        // Verify AppliedAnimation schema ('rig-review-applied/5') & client helpers
        const record = animationAppliedRecord(job);
        expect(record.schema).toBe(APPLIED_ANIMATION_SCHEMA);
        expect(record.args).toEqual([]);
        expect(recordFor(job)).toEqual(record);
        expect(parseApplied(JSON.stringify(record))).toEqual(record);
        expect(() => parseAppliedContext(record)).not.toThrow();
        expect(appliedSummary(record)).toContain(`(1 op(s) on ${item.anim}; animations.json`);
        expect(appliedCheckRefusal(record)).toBeNull();
        expect(animationOutcomeLine(job).error).toBe(false);
      }

      // Reset stack before testing cumulative 2nd Apply, control [op2], and kept/evicted Undo
      {
        const h = await api<{ depth: number; records: Array<{ id: string }> }>('/api/rebuild/history');
        if (h.depth > 0) await api('/api/rebuild/undo', { from: h.records.at(-1)!.id });
      }

      // 4. Second Apply with cumulative [op1, op2] preserves first; control with [op2] alone builds only second;
      //    Undo restores kept build byte-for-byte, and evicted Undo re-runs pred.body and restores byte-for-byte
      const op1: AnimationSourceOp = { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 };
      const op2: AnimationSourceOp = {
        op: 'set_key_value',
        animation: 'hop',
        track: 2,
        key: 1,
        channel: 0,
        value: 1.08,
      };

      const job1 = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: { configHash, animationsFromHash, ops: [op1] },
        }),
      );
      expect(job1.status).toBe('built');
      const scratch1Text = readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'animations.json'), 'utf8');
      const build1Bytes = readFileSync(
        join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'build', 'skeleton.model.json'),
      );

      // Second Apply sends cumulative ops [op1, op2] against handoff animationsFromHash
      const job2 = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: { configHash, animationsFromHash, ops: [op1, op2] },
        }),
      );
      expect(job2.status).toBe('built');
      expect(job2.request.ops).toEqual([op1, op2]);
      const expectedCombinedText = applyAnimationOps(demoAnimText, [op1, op2]).text;
      const scratch2Text = readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job2.id, 'animations.json'), 'utf8');
      expect(scratch2Text).toBe(expectedCombinedText);
      const compiledModel2 = await (await fetch(`${base}${job2.build!.modelUrl}`)).json();
      assertCompiledMatchesDraftUnderH5(compiledModel2, expectedCombinedText, 'tilt', 0);
      assertCompiledMatchesDraftUnderH5(compiledModel2, expectedCombinedText, 'hop', 2);

      // Kept Undo from job2 -> restores job1 scratch text and build byte-for-byte
      const undoKept = await api<UndoView>('/api/rebuild/undo', {
        from: job2.id,
      });
      expect(undoKept.status).toBe('built');
      if (undoKept.status === 'built') {
        expect(undoKept.undone).toBe(job2.id);
        expect(undoKept.job.id).toBe(job1.id);
      }
      expect(readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'animations.json'), 'utf8')).toBe(
        scratch1Text,
      );
      expect(
        readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'build', 'skeleton.model.json')).equals(
          build1Bytes,
        ),
      ).toBe(true);

      // Control: a request carrying only [op2] builds only the second edit (tilt track 0 stays at base 0.35s, not 0.42s)
      const jobControl = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: { configHash, animationsFromHash, ops: [op2] },
        }),
      );
      expect(jobControl.status).toBe('built');
      expect(jobControl.request.ops).toEqual([op2]);
      const expectedOnlyOp2Text = applyAnimationOps(demoAnimText, [op2]).text;
      const scratchControlText = readFileSync(
        join(stateDir, 'rebuild', pkg.sourceHash, jobControl.id, 'animations.json'),
        'utf8',
      );
      expect(scratchControlText).toBe(expectedOnlyOp2Text);
      expect(scratchControlText).not.toBe(expectedCombinedText);
      const compiledControl = await (await fetch(`${base}${jobControl.build!.modelUrl}`)).json();
      assertCompiledMatchesDraftUnderH5(compiledControl, demoAnimText, 'tilt', 0);
      assertCompiledMatchesDraftUnderH5(compiledControl, expectedOnlyOp2Text, 'hop', 2);

      // Evict job1 from rebuild-kept, then Undo from jobControl -> server re-runs job1's recorded body and restores it byte-for-byte
      const keptJob1Dir = join(stateDir, 'rebuild-kept', pkg.sourceHash, job1.id);
      expect(existsSync(keptJob1Dir)).toBe(true);
      rmSync(keptJob1Dir, { recursive: true, force: true });
      const histWithEvicted = await api<{ records: Array<{ id: string; kept: boolean }> }>('/api/rebuild/history');
      expect(histWithEvicted.records[0]!.id).toBe(job1.id);
      expect(histWithEvicted.records[0]!.kept).toBe(false);

      const undoEvicted = await api<UndoView>('/api/rebuild/undo', { from: jobControl.id });
      expect(undoEvicted.status === 'running' || undoEvicted.status === 'built').toBe(true);
      if (undoEvicted.status === 'running' || undoEvicted.status === 'built') {
        expect(undoEvicted.undone).toBe(jobControl.id);
        const rerunJob1 = await settle(undoEvicted.job as AnimationJobView);
        expect(rerunJob1.id).toBe(job1.id);
        expect(rerunJob1.status).toBe('built');
        expect(readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'animations.json'), 'utf8')).toBe(
          scratch1Text,
        );
        expect(
          readFileSync(join(stateDir, 'rebuild', pkg.sourceHash, job1.id, 'build', 'skeleton.model.json')).equals(
            build1Bytes,
          ),
        ).toBe(true);
      }

      // Undo from job1 -> returns to inspected build, leaving package byte-identical
      const undoToInspected = await api<{ status: string; undone: string; history: { depth: number } }>(
        '/api/rebuild/undo',
        { from: job1.id },
      );
      expect(undoToInspected.status).toBe('inspected');
      expect(undoToInspected.history.depth).toBe(0);
      expect(treeSha256(pkgDir)).toBe(beforePkgTree);

      // 5. Pack flags (args) are validated against PATCH_FLAGS and forwarded to both rig-parts rig and rigc build
      const badArgsReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: {
          configHash,
          animationsFromHash,
          ops: [op1],
          args: ['--unknown-flag', 'val'],
        },
      });
      expect(badArgsReply.status).toBe('refused');
      expect(badArgsReply.error).toStartWith('REBUILD_REQUEST_INVALID:');

      const customFlagsJob = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: {
            configHash,
            animationsFromHash,
            ops: [op1],
            args: ['--page-edges', 'pot', '--pack-shape', 'rect'],
          },
        }),
      );
      expect(customFlagsJob.status).toBe('built');
      expect(customFlagsJob.request.args).toEqual(['--page-edges', 'pot', '--pack-shape', 'rect']);
      expect(customFlagsJob.lines.some((l) => l.includes('page-edges=pot, pack-shape=rect'))).toBe(true);
      const customRecord = animationAppliedRecord(customFlagsJob);
      expect(customRecord.args).toEqual(['--page-edges', 'pot', '--pack-shape', 'rect']);
      expect(parseApplied(JSON.stringify(customRecord))).toEqual(customRecord);
      await api('/api/rebuild/undo', { from: customFlagsJob.id });

      // 5b. Defect 1: Animation Apply with an active environment schedule ({animation, environment})
      const envSchedule = {
        spec: 'rigc-environment/1' as const,
        steps: [
          { t: 0, wind: [25, 0] as [number, number], gravity: [0, 1] as [number, number] },
          { t: 0.5, wind: [40, 0] as [number, number], gravity: [0, 1.2] as [number, number] },
        ],
      };
      const envJob = await settle(
        await api<AnimationJobView>('/api/rebuild', {
          animation: {
            configHash,
            animationsFromHash,
            ops: [op1],
          },
          environment: envSchedule,
        }),
      );
      expect((envJob as unknown as { error?: string }).error).toBeUndefined();
      expect(envJob.status).toBe('built');
      expect(envJob.environment).toBeDefined();
      expect(envJob.environment!.steps).toBe(2);
      expect(envJob.environment!.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(envJob.lines.some((l) => l.includes('[env=environment.json]'))).toBe(true);
      const envRecord = animationAppliedRecord(envJob);
      expect(envRecord.environment).toEqual(envJob.environment);
      expect(parseApplied(JSON.stringify(envRecord))).toEqual(envRecord);
      expect(() => parseAppliedContext(envRecord)).not.toThrow();
      expect(appliedSummary(envRecord)).toContain(
        `under the exported world (2 step(s), sha256 ${envJob.environment!.sha256.slice(0, 16)})`,
      );
      expect(animationOutcomeLine(envJob).text).toContain(
        `under the exported world (2 step(s), sha256 ${envJob.environment!.sha256.slice(0, 16)})`,
      );
      // Planted mutant control: extra unknown top-level field alongside {animation, environment} is refused
      const badEnvKeysReply = await api<{ status: string; error: string }>('/api/rebuild', {
        animation: { configHash, animationsFromHash, ops: [op1] },
        environment: envSchedule,
        extraField: 1,
      });
      expect(badEnvKeysReply.status).toBe('refused');
      expect(badEnvKeysReply.error).toBe(
        'REBUILD_REQUEST_INVALID: expected exactly {animation} or {animation, environment}',
      );
      await api('/api/rebuild/undo', { from: envJob.id });
    } finally {
      server.stop();
    }

    // 6. Compare mode (/api/compare/a/rebuild) runs on side A and leaves side B untouched
    const sideA = createAnimationApplyFixture(root, 'cmp-a');
    const sideB = createAnimationApplyFixture(root, 'cmp-b');
    const refVideo = join(root, 'ref.mp4');
    writeFileSync(refVideo, 'mp4');
    const cmpState = join(root, 'cmp-state');
    const beforeATree = treeSha256(sideA.pkgDir);
    const beforeBTree = treeSha256(sideB.pkgDir);

    const cmpPkg = await loadCompare({
      a: sideA.pkgDir,
      b: sideB.pkgDir,
      reference: refVideo,
      animation: 'tilt',
    });
    const cmpServer = await startCompareServer(cmpPkg, { port: 0, stateDir: cmpState, cwd: root });
    const cmpBase = `http://127.0.0.1:${cmpServer.port}`;
    try {
      const cmpApi = async <T = any>(path: string, body?: unknown): Promise<T> => {
        const res = await fetch(`${cmpBase}${path}`, {
          method: body !== undefined ? 'POST' : 'GET',
          headers: { Origin: cmpBase, 'Content-Type': 'application/json' },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return (await res.json()) as T;
      };
      const opA: AnimationSourceOp = { op: 'set_key_time', animation: 'tilt', track: 0, key: 1, time: 0.42 };
      let jobA = await cmpApi<AnimationJobView>('/api/compare/a/rebuild', {
        animation: {
          configHash: sideA.configHash,
          animationsFromHash: sideA.animationsFromHash,
          ops: [opA],
        },
      });
      for (let i = 0; jobA.status === 'running' && i < 200; i++) {
        await Bun.sleep(20);
        jobA = await cmpApi<AnimationJobView>(`/api/compare/a/rebuild/${jobA.id}`);
      }
      expect(jobA.status).toBe('built');
      expect(jobA.build!.modelUrl).toStartWith(`/compare-rebuild/a/${jobA.id}/`);

      const histA = await cmpApi<{ depth: number }>('/api/compare/a/rebuild/history');
      const histB = await cmpApi<{ depth: number }>('/api/compare/b/rebuild/history');
      expect(histA.depth).toBe(1);
      expect(histB.depth).toBe(0);
      expect(existsSync(join(cmpState, 'compare', 'b'))).toBe(false);

      const undoA = await cmpApi<{ status: string }>('/api/compare/a/rebuild/undo', { from: jobA.id });
      expect(undoA.status).toBe('inspected');

      // Side B (/api/compare/b/rebuild) also runs independently and leaves Side A's history and files untouched
      const opB: AnimationSourceOp = { op: 'set_key_value', animation: 'tilt', track: 0, key: 1, value: [24] };
      let jobB = await cmpApi<AnimationJobView>('/api/compare/b/rebuild', {
        animation: {
          configHash: sideB.configHash,
          animationsFromHash: sideB.animationsFromHash,
          ops: [opB],
        },
      });
      for (let i = 0; jobB.status === 'running' && i < 200; i++) {
        await Bun.sleep(20);
        jobB = await cmpApi<AnimationJobView>(`/api/compare/b/rebuild/${jobB.id}`);
      }
      expect(jobB.status).toBe('built');
      expect(jobB.build!.modelUrl).toStartWith(`/compare-rebuild/b/${jobB.id}/`);
      const histAAfterB = await cmpApi<{ depth: number }>('/api/compare/a/rebuild/history');
      const histBAfterB = await cmpApi<{ depth: number }>('/api/compare/b/rebuild/history');
      expect(histAAfterB.depth).toBe(0);
      expect(histBAfterB.depth).toBe(1);
      const undoB = await cmpApi<{ status: string }>('/api/compare/b/rebuild/undo', { from: jobB.id });
      expect(undoB.status).toBe('inspected');
      expect(treeSha256(sideA.pkgDir)).toBe(beforeATree);
      expect(treeSha256(sideB.pkgDir)).toBe(beforeBTree);
    } finally {
      cmpServer.stop();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 20_000);
