import {seedHistoricalDecisionAct} from './helpers/historical-decision-act.ts';
import verbatimRig from './fixtures/job-decision-1233/verbatim-rig.json';
import verbatimParts from './fixtures/job-decision-1233/verbatim-parts.json';
import {seedHistoricalVerdictAsk} from './helpers/historical-verdict-ask.ts';
import { afterEach, expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { JOB_COMMENTS_ACT_SCHEMA, type JobActValues, type JobEvent } from '../src/job-contract.ts';
import { jobHash } from '../src/job-api.ts';
import { jobCommand } from '../src/job-cli.ts';
import { readProject } from '../src/interview-project.ts';
import { jobFixture, jobInputHashes, syntheticJobParts } from './helpers/job-api-fixture.ts';
import { seedHistoricalCheckpointAct } from './helpers/historical-checkpoint-act.ts';
import { joinedVerdictFixture } from './helpers/joined-verdict-fixture.ts';
import {rigStillCapture} from './helpers/job-rig-still.ts';
import {PNG} from 'pngjs';
import {preparePartsComment} from '../src/parts-comment-crops.ts';
import {loadPartsView} from '../src/parts-view.ts';
import type {PartsIssue} from '../src/parts-comment.ts';
import {seedHistoricalPicksAct} from './helpers/historical-picks-act.ts';
import {useTemporaryReviewState} from './helpers/temporary-review-state.ts';
import {
  EXPECTED_AUTHORITY,
  assertNextVerbatimOracle,
  assertPlantedMutantRejectedBySameOracle,
  type ExpectedActOracleInput,
  type NamedMutantCase,
} from './job-next-verbatim-oracle.ts';

useTemporaryReviewState();

const fixtures: Awaited<ReturnType<typeof jobFixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});

async function fixture(options?: Parameters<typeof jobFixture>[0]) {
  const f = await jobFixture(options);
  fixtures.push(f);
  return f;
}

test('real semantic next preserves verbatim reviewer words across checkpoint and rig review-verdict and rejects named in-memory word mutations', async () => {
  const f = await fixture();
  const beforeHashes = await jobInputHashes(f.root);
  const publication = await f.publish();

  const checkpointWords =
    '  [검수/Checkpoint #1] 어깨 실루엣이 2px 어긋남 — needs exact hold! 🤔\n\t- line 2: 앞뒤 공백·탭·줄바꿈(CRLF 아님) & 기호(!@#$%^&*) 유지 ✨  ';
  const rigVerdictWords =
    '  "Rig 검수 완료?" 아니오: 호흡(idle) 전환 시 목 회전 각도 +3.5° 조정 필요 🛠️\n\t다음 패스에서 다시 확인!  ';

  // #1229: fresh checkpoint asks/submissions are retired; seed the historical act@6 checkpoint in its exact writer order alongside a live rig verdict.
  const page = await f.display(publication);
  const storedCheckpoint = seedHistoricalCheckpointAct(f.session, {
    ...page,
    expectedGeneration: f.session.status().generation,
    submissionId: 'verbatim-checkpoint',
    checkpointId: 'step-one',
    value: { checkpointId: 'step-one', outcome: 'fail', words: checkpointWords },
  });
  const verdictAsk = seedHistoricalVerdictAsk(f.session, publication.publicationId, { kind: 'review-verdict', stage: 'rig-review' });
  const rigCapture = rigStillCapture(publication, verdictAsk, page);

  const committedVerdict = seedHistoricalDecisionAct(f.session,verdictAsk,verbatimRig);

  const expectedActs: ExpectedActOracleInput[] = [
    {
      actId: storedCheckpoint.actId,
      jobId: f.session.jobId,
      askId: storedCheckpoint.askId,
      publicationId: publication.publicationId,
      kind: 'checkpoint',
      authority: EXPECTED_AUTHORITY,
      source: { ...publication.source, plan: { steps: [{ id: 'step-one', hash: '1'.repeat(64) }] } },
      value: { checkpointId: 'step-one', planStepId: 'step-one', outcome: 'fail', words: checkpointWords },
    },
    {
      actId: committedVerdict.actId,
      jobId: f.session.jobId,
      askId: verdictAsk.askId,
      publicationId: publication.publicationId,
      kind: 'review-verdict',
      authority: EXPECTED_AUTHORITY,
      source: {
        ...publication.source,
        model: publication.source.model!,
        selector: { kind: 'rig', version: 1 },
      },
      value: { stage: 'rig-review', verdict: 'changes-requested', words: rigVerdictWords },
      still: {path: rigCapture.sha256 + '.png', sha256: rigCapture.sha256, camera: 'fixed', frame: 'setup'},
    },
  ];

  // 1. Direct HTTP port call (`handleJobApi` with `verb: 'next'`)
  const rawNext = await (await f.call({ ...f.base(), verb: 'next', after: null, waitMs: 0 })).json();
  const genuineNext = assertNextVerbatimOracle(rawNext, f.session.jobId, expectedActs);

  // 2. Semantic CLI `next` path (`jobCommand`)
  const cliLines: string[] = [];
  const locator = `${f.origin}/jobs/${f.session.jobId}`;
  await jobCommand(['next', locator, '--wait-ms', '0'], {
    agentCapability: f.credentials.agent,
    write: line => cliLines.push(line),
    fetch: ((url, init) => f.ports.handleJobApi(new Request(url, init))) as typeof fetch,
  });
  expect(cliLines).toHaveLength(1);
  assertNextVerbatimOracle(JSON.parse(cliLines[0]!), f.session.jobId, expectedActs);

  // 3. Incremental cursor replay on real `next`
  const actEvents = genuineNext.value.events.filter(
    (event): event is Extract<JobEvent, { readonly type: 'act' }> => event.type === 'act',
  );
  const afterFirstAct = await (
    await f.call({ ...f.base(), verb: 'next', after: actEvents[0]!.cursor, waitMs: 0 })
  ).json();
  assertNextVerbatimOracle(afterFirstAct, f.session.jobId, expectedActs.slice(1));

  expect(await jobInputHashes(f.root)).toEqual(beforeHashes);

  // 4. Named in-memory mutations of the actual captured `next` output rejected by the SAME oracle
  const mutants: NamedMutantCase[] = [
    {
      name: 'planted-mutant:checkpoint-trimmed-whitespace-and-newlines',
      targetField: 'events[checkpoint].act.value.comments[0].text',
      originalWords: checkpointWords,
      mutatedWords: checkpointWords.trim().replace(/\s+/g, ' '),
      mutate(cloned) {
        const event = cloned.value.events.find(e => e.type === 'act' && e.act.kind === 'checkpoint');
        if (!event || event.type !== 'act' || event.act.kind !== 'checkpoint') throw new Error('Missing checkpoint act');
        (event.act.value as unknown as { comments: { text: string }[] }).comments[0]!.text = checkpointWords.trim().replace(/\s+/g, ' ');
      },
    },
    {
      name: 'planted-mutant:rig-review-paraphrased-reviewer-words',
      targetField: 'events[review-verdict].act.value.comments[0].text',
      originalWords: rigVerdictWords,
      mutatedWords: rigVerdictWords.replace('+3.5° 조정 필요 🛠️', '+3.5도 수정 요망'),
      mutate(cloned) {
        const event = cloned.value.events.find(e => e.type === 'act' && e.act.kind === 'review-verdict');
        if (!event || event.type !== 'act' || event.act.kind !== 'review-verdict') throw new Error('Missing review-verdict act');
        (event.act.value as unknown as { comments: { text: string }[] }).comments[0]!.text = rigVerdictWords.replace('+3.5° 조정 필요 🛠️', '+3.5도 수정 요망');
      },
    },
  ];

  for (const mutant of mutants) {
    assertPlantedMutantRejectedBySameOracle(genuineNext, f.session.jobId, expectedActs, mutant);
  }
});

test('real semantic next preserves verbatim issue summaries in act@6 parts-verdict and rejects named in-memory mutations', async () => {
  // Parts verdicts carry spatial issues. Preserve both human summaries and the final Words value.
  const partsFixture = await fixture();
  const partsIdentity = await syntheticJobParts(partsFixture, { project: true, painting: true });
  await writeFile(join(partsFixture.root, 'out/parts.json'), JSON.stringify({
    rig_size: [30, 20],
    parts: [
      {name: 'body', x: 0, y: 0, w: 20, h: 20},
      {name: 'head', x: 10, y: 0, w: 20, h: 20},
    ],
  }));
  partsIdentity.manifest.sha256 = jobHash(await readFile(join(partsFixture.root, 'out/parts.json')));
  partsFixture.setContext({...partsFixture.getContext(), parts: partsIdentity});
  const partsBeforeHashes = await jobInputHashes(partsFixture.root);
  const partsPublication = await partsFixture.publish();
  const retained = partsFixture.session.retainedSource(partsPublication.publicationId);
  const pkg = await loadPartsView(join(retained.snapshotRoot, 'out'));
  const partsAsk = seedHistoricalVerdictAsk(partsFixture.session, partsPublication.publicationId, { kind: 'parts-verdict', draftId: 'synthetic-draft' });

  const bodyPartNote = '  [몸통/Body] 외곽선 브릿지 1px 여백 확인 필요! 🔍\n\t(좌측 겨드랑이 라인)  ';
  const bodyMeshNote = '  [메쉬/Mesh] 삼각형 분할 밀도 부족 — add 2 edge loops 🔺\n';
  const partsSummaryWords = '  부품 & 메쉬 종합 의견: body 수정 후 재검수 요청합니다. 🚀\n  ';

  const original = PNG.sync.read(await readFile(join(retained.snapshotRoot, 'out/parts/body.png')));
  const native = new PNG({width: 1, height: 1});
  original.data.copy(native.data, 0, 0, 4);
  const png = PNG.sync.write(native);
  const sha256 = jobHash(png);
  const crop = {path: `comment-crops/${sha256}.png`, sha256, width: 1, height: 1};
  const body = partsIdentity.images.find(image => image.role === 'part' && image.path === 'parts/body.png')!;
  const unpreparedIssue: PartsIssue = {
    schema: 'rig-review-parts-comment/2', id: 'body-edge', summary: bodyPartNote,
    parts: [{name: 'body', imageHash: body.sha256}], sourceHash: partsPublication.source.sourceHash,
    imageRegion: {x: 0, y: 0, width: 1, height: 1}, rigRegion: {x: 0, y: 0, width: 1, height: 1},
    view: {mode: 'item', camera: {zoom: 1, center: {x: 0.5, y: 0.5}, viewport: {width: 32, height: 32}},
      cameraSync: false, referenceCamera: null, background: 'checker', alpha: false, footprints: false, mesh: false},
    crop: {...crop, png: 'data:image/png;base64,' + png.toString('base64')}, nativeCrop: null,
  };
  const prepared = await preparePartsComment(pkg, unpreparedIssue, false, {
    sourceHash: partsPublication.source.sourceHash,
  });
  const {png: _inlinePng, ...storedCrop} = prepared.crop;
  const issue = {...prepared, crop: storedCrop};
  expect(issue.nativeCrop).not.toBeNull();
  const partsValue: JobActValues['parts-verdict'] = {
    verdict: 'changes-requested',
    issues: [issue, {...issue, id: 'body-mesh', summary: bodyMeshNote}],
    words: partsSummaryWords,
  };

  const committedParts = seedHistoricalDecisionAct(partsFixture.session,partsAsk,verbatimParts);

  const expectedPartsActs: ExpectedActOracleInput<'parts-verdict'>[] = [
    {
      actId: committedParts.actId,
      jobId: partsFixture.session.jobId,
      askId: partsAsk.askId,
      publicationId: partsPublication.publicationId,
      kind: 'parts-verdict',
      authority: EXPECTED_AUTHORITY,
      source: {
        ...partsPublication.source,
        projectHash: partsPublication.source.projectHash!,
        selector: { kind: 'draft', id: 'synthetic-draft' },
        parts: partsIdentity,
      },
      value: partsValue,
    },
  ];

  const rawPartsNext = await (
    await partsFixture.call({ ...partsFixture.base(), verb: 'next', after: null, waitMs: 0 })
  ).json();
  const genuinePartsNext = assertNextVerbatimOracle(rawPartsNext, partsFixture.session.jobId, expectedPartsActs);
  expect(await jobInputHashes(partsFixture.root)).toEqual(partsBeforeHashes);

  assertPlantedMutantRejectedBySameOracle(genuinePartsNext, partsFixture.session.jobId, expectedPartsActs, {
    name: 'planted-mutant:parts-verdict-issue-summary-rewrite',
    targetField: 'events[parts-verdict].act.value.comments[1].text',
    originalWords: bodyMeshNote,
    mutatedWords: bodyMeshNote.trim(),
    mutate(cloned) {
      const event = cloned.value.events.find(e => e.type === 'act' && e.act.kind === 'parts-verdict');
      if (!event || event.type !== 'act' || event.act.kind !== 'parts-verdict' || event.act.schema !== JOB_COMMENTS_ACT_SCHEMA)
        throw new Error('Missing act@6 parts-verdict');
      (event.act.value.comments[1] as { text: string }).text = bodyMeshNote.trim();
    },
  });
});

test('#1230 real semantic next preserves verbatim nested human notes in a historical interview-picks act and rejects named in-memory mutations', async () => {
  // Part B: interview-picks on real joined project fixture with `otherText` and `note`. Fresh picks asks refuse
  // (#1230); the act is stored as a pre-refusal Review committed it, and `next` must still carry it verbatim.
  const interviewFixture = await fixture();
  await joinedVerdictFixture(interviewFixture.root, '2-rigging-answers');
  const openedProject = readProject(interviewFixture.root);
  const pendingQuestion = openedProject.questions.find(q => q.editable)!;
  expect(pendingQuestion).toBeDefined();
  interviewFixture.setRecordPath('project.json');
  interviewFixture.setContext({
    ...interviewFixture.getContext(),
    plan: null,
    subjects: [
      { kind: 'interview-picks', questionId: pendingQuestion.set.question, setId: pendingQuestion.set.id },
    ],
  });
  const interviewBeforeHashes = await jobInputHashes(interviewFixture.root);
  const interviewPublication = await interviewFixture.publish();
  const refusedAsk = await (await interviewFixture.call({ ...interviewFixture.base(), verb: 'ask',
    expectedGeneration: interviewFixture.session.status().generation, idempotencyKey: 'refused-picks',
    publicationId: interviewPublication.publicationId,
    subject: { kind: 'interview-picks', questionId: pendingQuestion.set.question, setId: pendingQuestion.set.id } })).json();
  expect(refusedAsk).toMatchObject({ ok: false, error: { code: 'JOB_REQUEST_INVALID', message: 'Unknown job verb: ask' } });
  const interviewPage = await interviewFixture.display(interviewPublication);

  const otherTextWords =
    '  [기타/Other] 사용자 직접 입력: 소매 끝단 흔들림을 0.8x로 감쇠 (damping=0.8) 🎐\n\t줄바꿈·기호 유지!  ';
  const interviewNoteWords =
    '  인터뷰 노트: 기본 추천안 대신 커스텀 감쇠값 적용 요청 📝\n\t(second line with spaces)  ';

  const selections = pendingQuestion.set.asks.map((askItem, index) => {
    if (index === 0) {
      const otherOption = askItem.options.find(option => option.kind === 'other')!;
      return { itemId: askItem.id, optionId: otherOption.id, otherText: otherTextWords };
    }
    const recommended = askItem.options.find(option => option.kind === 'value' && option.recommended)!;
    return { itemId: askItem.id, optionId: recommended.id, otherText: null };
  });

  const interviewValue: JobActValues['interview-picks'] = {
    questionId: pendingQuestion.set.question,
    selections,
    note: interviewNoteWords,
  };

  const committedInterview = seedHistoricalPicksAct(interviewFixture.session, {
    ...interviewPage,
    expectedGeneration: interviewFixture.session.status().generation,
    submissionId: 'verbatim-interview-picks',
    value: interviewValue,
    questionId: pendingQuestion.set.question,
    setId: pendingQuestion.set.id,
    optionSetSha256: pendingQuestion.ref.sha256,
  });

  const expectedInterviewActs: ExpectedActOracleInput<'interview-picks'>[] = [
    {
      actId: committedInterview.actId,
      jobId: interviewFixture.session.jobId,
      askId: committedInterview.askId,
      publicationId: interviewPublication.publicationId,
      kind: 'interview-picks',
      authority: EXPECTED_AUTHORITY,
      source: {
        ...interviewPublication.source,
        projectHash: openedProject.hash,
        optionSet: { id: pendingQuestion.set.id, sha256: pendingQuestion.ref.sha256 },
      },
      value: interviewValue,
    },
  ];

  const rawInterviewNext = await (
    await interviewFixture.call({ ...interviewFixture.base(), verb: 'next', after: null, waitMs: 0 })
  ).json();
  const genuineInterviewNext = assertNextVerbatimOracle(
    rawInterviewNext,
    interviewFixture.session.jobId,
    expectedInterviewActs,
  );
  expect(await jobInputHashes(interviewFixture.root)).toEqual(interviewBeforeHashes);

  assertPlantedMutantRejectedBySameOracle(
    genuineInterviewNext,
    interviewFixture.session.jobId,
    expectedInterviewActs,
    {
      name: 'planted-mutant:interview-picks-other-text-rewrite',
      targetField: 'events[interview-picks].act.value.selections[0].otherText',
      originalWords: otherTextWords,
      mutatedWords: otherTextWords.replace('0.8x로 감쇠 (damping=0.8) 🎐', '0.8배 감쇠'),
      mutate(cloned) {
        const event = cloned.value.events.find(e => e.type === 'act' && e.act.kind === 'interview-picks');
        if (!event || event.type !== 'act' || event.act.kind !== 'interview-picks') throw new Error('Missing interview-picks');
        (event.act.value.selections[0] as { otherText: string | null }).otherText = otherTextWords.replace(
          '0.8x로 감쇠 (damping=0.8) 🎐',
          '0.8배 감쇠',
        );
      },
    },
  );
});
