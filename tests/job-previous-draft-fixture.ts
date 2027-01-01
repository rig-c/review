import {PNG} from 'pngjs';
import {JOB_PREVIOUS_DRAFT_SCHEMA, type JobPreviousDraft, type JobPublishedContext} from '../src/job-host.ts';
import {jobFixture, syntheticJobParts} from './helpers/job-api-fixture.ts';
import {makeSyntheticPngBytes, writeWorkspaceFile} from './helpers/job-record-fixture.ts';

export type Fixture = Awaited<ReturnType<typeof jobFixture>>;
export const cleanups: Fixture[] = [];

export async function fixture() {
  const f = await jobFixture();
  cleanups.push(f);
  const parts = await syntheticJobParts(f, {project: true});
  const manifest = writeWorkspaceFile(f.root, parts.manifest.path, JSON.stringify({rig_size: [2, 2]}));
  const current = writeWorkspaceFile(f.root, 'current/render/recomposite_rig.png', makeSyntheticPngBytes());
  const previousRaster = PNG.sync.read(makeSyntheticPngBytes());
  previousRaster.data[3] = 91;
  const previous = writeWorkspaceFile(f.root, 'previous/render/recomposite_rig.png', PNG.sync.write(previousRaster));
  const previousDraft: JobPreviousDraft = {schema: JOB_PREVIOUS_DRAFT_SCHEMA,
    draft: {id: 'accepted-draft', revision: 'b'.repeat(64)}, composites: {current, previous}};
  const context: JobPublishedContext = {...f.getContext(), parts: {...parts, manifest}, files: [current, previous], previousDraft};
  f.setContext(context);
  return {f, context, previousDraft};
}
