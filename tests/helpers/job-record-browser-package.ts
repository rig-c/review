import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JOB_ACT_SCHEMA, JOB_API_SCHEMA, startJobHost } from '@rig-c/review/job-host';
import { jobFixture } from './job-api-fixture.ts';
import { type InputCdpSession } from '../parts-explorer-browser.ts';
import { sha256 } from './job-record-browser-archive.ts';

export async function checkPackageEntry({ page, wait, language, record, pkgHost, pkgFixture, browserExceptions }: {
  page: InputCdpSession;
  browserExceptions: readonly unknown[];
  wait: (expression: string, what: string) => Promise<void>;
  language: 'en' | 'ko';
  record: (name: string, value: unknown) => Promise<void>;
  pkgHost: Awaited<ReturnType<typeof startJobHost>>;
  pkgFixture: Awaited<ReturnType<typeof jobFixture>>;
}) {
  const pkgAgent = pkgHost.session.hostCredentials().agent;
  const recordSha = sha256(await readFile(join(pkgFixture.root, 'record.json')));
  const pkgPubRes = await fetch(`${pkgHost.origin}/jobs/${pkgHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pkgAgent}` },
    body: JSON.stringify({
      schema: JOB_API_SCHEMA,
      jobId: pkgHost.session.jobId,
      requestId: randomUUID(),
      verb: 'publish',
      expectedGeneration: 0,
      idempotencyKey: 'pkg-publish-1',
      result: { path: 'out', selector: { kind: 'rig', version: 1 } },
      freeze: { kind: 'producer-held', holdId: 'pkg-hold-1', record: { path: 'record.json', sha256: recordSha } },
    }),
  });
  assert.equal(pkgPubRes.status, 200);
  const pkgPubBody = await pkgPubRes.json();
  assert.equal(pkgPubBody.schema, JOB_API_SCHEMA);
  assert.equal(pkgPubBody.ok, true);

  const pkgOwnerUrl = new URL(pkgHost.ownerUrl);
  pkgOwnerUrl.searchParams.set('lang', language);
  await page.goto(pkgOwnerUrl.href);
  await wait(
    `document.getElementById('package-title')?.textContent===${JSON.stringify(pkgPubBody.value.label)}&&!!document.querySelector('#rig-root canvas')`,
    'package normal entry rendered with canvas',
  );

  const pkgDom = await page.evaluate<{
    headerTitle: string;
    visibleModelHash: string|null;
    hasPackageField: boolean;
    hasModelField: boolean;
    canvasCount: number;
  }>(`(async()=>{
    const source=await (await fetch(${JSON.stringify(`/jobs/${pkgHost.session.jobId}/publications/${pkgPubBody.value.publicationId}/instances/${pkgPubBody.value.instanceKey}/api/review`)})).json();
    const visible=JSON.parse(document.getElementById('provenance-full').textContent);
    return {
      headerTitle: document.querySelector('#package-title').textContent,
      hasPackageField:source.manifest?.id===${JSON.stringify(pkgPubBody.value.source.package.id)},
      hasModelField:source.reviewedSource?.rig?.sha256===${JSON.stringify(pkgPubBody.value.source.model.sha256)},
      visibleModelHash:visible.reviewedSource?.rig?.sha256??null,
      canvasCount: document.querySelectorAll('#rig-root canvas').length,
    };
  })()`);
  assert.equal(pkgDom.headerTitle, pkgPubBody.value.label);
  assert.equal(pkgDom.hasPackageField, true);
  assert.equal(pkgDom.hasModelField, true);
  assert.equal(pkgDom.visibleModelHash,pkgPubBody.value.source.model.sha256);
  assert.ok(pkgDom.canvasCount >= 1);

  // #796 / 368ffec shared-screen refusal: no model/reference/pending dialog names JOB_MODEL_MISSING (web/job-rig-screen.ts:54).
  const emptyPkgRes = await fetch(`${pkgHost.origin}/jobs/${pkgHost.session.jobId}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pkgAgent}` },
    body: JSON.stringify({
      schema: JOB_API_SCHEMA,
      jobId: pkgHost.session.jobId,
      requestId: randomUUID(),
      verb: 'publish',
      expectedGeneration: 1,
      idempotencyKey: 'pkg-publish-empty',
      result: { path: 'out-empty', selector: { kind: 'rig', version: 1 } },
      freeze: { kind: 'producer-held', holdId: 'pkg-hold-empty', record: { path: 'record.json', sha256: recordSha } },
    }),
  });
  assert.equal(emptyPkgRes.status, 200);
  await wait(
    `document.querySelector('#workspace-act-row #review-message')?.title.includes('JOB_MODEL_MISSING') ||
      document.querySelector('#workspace-act-row #review-message')?.textContent?.includes('JOB_MODEL_MISSING')`,
    'model-less package publication names JOB_MODEL_MISSING',
  );

  assert.equal(browserExceptions.length, 0, `unexpected browser exceptions: ${JSON.stringify(browserExceptions)}`);
  await record('package-regression-verified', { pkgDom, actSchema: JOB_ACT_SCHEMA });
}
