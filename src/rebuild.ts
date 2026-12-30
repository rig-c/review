/**
 * Apply · Rebuild (issue #99): the user's chest-region designation goes to the installed producer as one mesh entry,
 * `rig-parts remesh` re-fits that one part of the package's gated rig into a scratch revision, `rigc build` compiles
 * the revision the way remesh's own gate did, and the compiled scratch build is served read-only for the viewer to
 * load in place. Review builds nothing itself, writes nothing into the package and takes no path from the client:
 * the producer inputs are the package's resolved handoff (#101, `src/handoff.ts`: declared, else the fixed discovery
 * order), the scratch directory is `<state>/rebuild/<package hash>/<designation hash>/` (no clock), and an identical
 * designation reuses its build. Once per session the baseline (`src/baseline.ts`) rebuilds the whole rig from the
 * handoff and says whether it reproduces the inspected rig.
 */
export { RebuildError } from './rebuild-common.ts';
export { type ProducerRegion, type RebuildRequest, parseRebuildRequest, meshEntryText, bustEntryText, designationId, type ApplyWorld, type AppliedOp, type DeltaRequest, parseDeltaRequest, deltaId, type AnimationRequest, animationId, patchId } from './rebuild-requests.ts';
export { type ProducerInputs, handoffGap, producerInputs, type DraftRebuildOption, draftRebuildOption, draftProducerInputs, verifyHandoffReadiness, type ContourPart, configCuts, configMeshes, contourParts, type RebuildOptions } from './rebuild-inputs.ts';
export { type ClothPlan, clothTargets, scratchConfigText, assertNamedFilesHeld, type BuildPlan, clothAssemblyChanges, buildPlan } from './rebuild-config.ts';
export { rebuildDir, keptRoot, MAX_KEPT_BUILDS, type AppliedHistory } from './rebuild-history.ts';
export { type RebuildBuild, type RebuildJob, type PatchJob, type ClothJob, type AssembledView, type RetargetJob, type RetargetSequence, type DeltaJob, type AnimationJob, type AnimationSourceStatus } from './rebuild-jobs.ts';
export { defaultStripConcurrency, boundedStripConcurrency, type DensityStripView } from './rebuild-strip.ts';
export { createRebuilds } from './rebuild-runner.ts';
