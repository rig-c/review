import {expect, expectTypeOf, test} from 'bun:test';
import {
    appliedCheckState, assembledRecord, chestSeed, directJobUiSink, isPatchJob, makePatch, retargetOutcomeLine,
    type AnimationRequestBody, type AnimationSourceOp, type AssembledJobView, type BustSpec,
    type CheckSummary, type ChestKeptRegion, type ChestSeed, type ChestSeedRow, type DeltaRequestBody,
    type DraftStatusView, type HandoffView, type JobUiSink, type PatchJobView, type PatchOp,
    type PatchRequestBody, type RebuildDeps, type RebuildRequestBody, type RebuildStatusView, type RetargetRequestBody,
} from '../web/rebuild-client.ts';

test('the rebuild client entry retains the request, draft and receipt types used by callers', () => {
    expectTypeOf<Parameters<RebuildDeps['post']>[0]>().toEqualTypeOf<RebuildRequestBody | PatchRequestBody>();
    expectTypeOf<Extract<RebuildRequestBody, {bust: BustSpec}>['bust']>().toEqualTypeOf<BustSpec>();
    expectTypeOf<Parameters<typeof makePatch>[1]>().toEqualTypeOf<PatchOp[]>();
    expectTypeOf<AnimationRequestBody['animation']['ops']>().toEqualTypeOf<AnimationSourceOp[]>();
    expectTypeOf<DeltaRequestBody['configHash']>().toEqualTypeOf<RetargetRequestBody['retarget']['configHash']>();
    expectTypeOf<RebuildStatusView['draft']>().toEqualTypeOf<DraftStatusView | null | undefined>();
    expectTypeOf<RebuildStatusView['handoff']>().toEqualTypeOf<HandoffView | null>();
    expectTypeOf<ReturnType<typeof chestSeed>>().toEqualTypeOf<ChestSeed>();
    expectTypeOf<ChestSeed['rows']>().toEqualTypeOf<ChestSeedRow[]>();
    expectTypeOf<ChestSeed['kept']>().toEqualTypeOf<ChestKeptRegion[]>();
    expectTypeOf<PatchJobView['assembled']>().toEqualTypeOf<AssembledJobView | undefined>();
    expectTypeOf<Parameters<typeof assembledRecord>[0]>().toEqualTypeOf<PatchJobView>();
    expectTypeOf<Parameters<typeof appliedCheckState>[0]>().toEqualTypeOf<CheckSummary | null | undefined>();
    const sink: JobUiSink = directJobUiSink;
    const states: string[] = [];
    sink.status(() => states.push(appliedCheckState(null)));
    expect(states).toEqual(['unavailable']);
    expect(retargetOutcomeLine({status: 'refused', error: 'REBUILD_BUSY', producerLine: null}))
        .toEqual({text: 'REBUILD_BUSY', error: true});
    expectTypeOf(isPatchJob).guards.toEqualTypeOf<PatchJobView>();
});
