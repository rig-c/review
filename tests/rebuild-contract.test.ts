import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as rebuild from '../src/rebuild.ts';
import ts from 'typescript-api';
import {
  type AnimationJob, type AnimationRequest, type AnimationSourceStatus, type AppliedHistory, type AppliedOp,
  type ApplyWorld, type AssembledView, type BuildPlan, type ClothJob, type ClothPlan, type ContourPart,
  type DeltaJob, type DeltaRequest, type DensityStripView, type DraftRebuildOption, type PatchJob,
  type ProducerInputs, type ProducerRegion, type RebuildBuild, type RebuildJob, type RebuildOptions,
  type RebuildRequest, type RetargetJob, type RetargetSequence,
  type buildPlan, type contourParts, type createRebuilds, type draftRebuildOption, type meshEntryText,
  type parseDeltaRequest, type parseRebuildRequest, type producerInputs,
} from '../src/rebuild.ts';

type Runner = ReturnType<typeof createRebuilds>;
type Status = Awaited<ReturnType<Runner['describe']>>;
type Job = RebuildJob | PatchJob | DeltaJob | RetargetJob | AnimationJob;
type Same<A, B> = [A, B] extends [B, A] ? true : false;

// Keep the public types importable and tied to the actual parsers, jobs and readouts.
type AssertAll<T extends true[]> = T;
export type RebuildContracts = AssertAll<[
  Same<RebuildOptions, Parameters<typeof createRebuilds>[1]>,
  Same<DraftRebuildOption | undefined, ReturnType<typeof draftRebuildOption>>,
  Same<ProducerInputs, Awaited<ReturnType<typeof producerInputs>>>,
  Same<ContourPart[], ReturnType<typeof contourParts>>,
  Same<ProducerRegion, Parameters<typeof meshEntryText>[2][number]>,
  Same<RebuildRequest, ReturnType<typeof parseRebuildRequest>>,
  Same<DeltaRequest, ReturnType<typeof parseDeltaRequest>>,
  Same<AnimationRequest['ops'], AnimationJob['request']['ops']>,
  Same<Job, ReturnType<Runner['read']>>,
  Same<RebuildBuild | null, Job['build']>,
  Same<AppliedOp, PatchJob['op']>,
  Same<ApplyWorld['record'] | undefined, PatchJob['environment']>,
  Same<ClothJob | undefined, PatchJob['cloth']>,
  Same<ClothPlan['targets'], string[]>,
  Same<BuildPlan, Awaited<ReturnType<typeof buildPlan>>>,
  Same<BuildPlan['inputs'], AssembledView['inputs']>,
  Same<AnimationSourceStatus, Status['animations']>,
  Same<RetargetSequence[], Status['retarget']['sequences']>,
  Same<AppliedHistory, Awaited<ReturnType<Runner['history']>>>,
  Same<DensityStripView | null, ReturnType<Runner['readStrip']>>,
]>;

test('#1436 rebuild entry preserves its runtime exports', () => {
  expect(Object.keys(rebuild).sort()).toEqual([
    'MAX_KEPT_BUILDS', 'RebuildError', 'animationId', 'assertNamedFilesHeld',
    'boundedStripConcurrency', 'buildPlan', 'bustEntryText', 'clothAssemblyChanges',
    'clothTargets', 'configCuts', 'configMeshes', 'contourParts',
    'createRebuilds', 'defaultStripConcurrency', 'deltaId', 'designationId',
    'draftProducerInputs', 'draftRebuildOption', 'handoffGap', 'keptRoot',
    'meshEntryText', 'parseDeltaRequest', 'parseRebuildRequest', 'patchId',
    'producerInputs', 'rebuildDir', 'scratchConfigText', 'verifyHandoffReadiness',
  ]);
});

test('#1436 rebuild imports and re-exports form a DAG including type edges', () => {
  const dir = join(import.meta.dir, '../src');
  const files = readdirSync(dir).filter(name => /^rebuild.*\.ts$/.test(name));
  const graph = new Map<string, string[]>();
  for (const file of files) {
    const source = ts.createSourceFile(file, readFileSync(join(dir, file), 'utf8'), ts.ScriptTarget.Latest);
    const edges: string[] = [];
    function visit(node: ts.Node) {
      if (node.kind === ts.SyntaxKind.AnyKeyword) throw new Error('Unexpected any in ' + file);
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const spec = node.moduleSpecifier;
        if (spec && ts.isStringLiteral(spec) && spec.text.startsWith('./rebuild')) edges.push(spec.text.slice(2));
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    graph.set(file, edges);
  }
  const seen = new Set<string>();
  function walk(file: string, path: string[]) {
    if (path.includes(file)) throw new Error([...path, file].join(' -> '));
    if (seen.has(file)) return;
    for (const next of graph.get(file)!) walk(next, [...path, file]);
    seen.add(file);
  }
  walk('rebuild.ts', []);
  expect([...seen].sort()).toEqual(files.sort());
  console.log('Rebuild modules:', seen.size, 'edges:', [...graph.values()].flat().length);
});
