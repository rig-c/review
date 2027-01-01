import {expect, test} from 'bun:test';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {retainedPublicationRoutes} from '../src/job-front.ts';
import type {JobSession} from '../src/job-session.ts';
import {createSyntheticOptionSetsRecordWorkspace} from './helpers/job-record-fixture.ts';
import {parseDifferenceQuery} from '../src/job-front-publications-difference.ts';

test('retained Difference refuses ambiguous parameters before choosing a painting or draft', () => {
  const parse = (suffix: string, index = '0') =>
    parseDifferenceQuery(new URLSearchParams('threshold=0&footprints=false' + suffix), index);
  expect(parse('')).toEqual({threshold: 0, footprints: false, operand: null});
  expect(parse('&operand=previous-draft')).toEqual({threshold: 0, footprints: false, operand: 'previous-draft'});
  expect(parse('&operand=previous-draft', '1')).toBeNull();
  expect(parse('&operand=previous-draft&operand=previous-draft')).toBeNull();
  expect(['&threshold=1', '&%66ootprints=true'].map(suffix => parse(suffix))).toEqual([null, null]);
});

// A retained-reader double permits historical and malformed rows that a fresh publish would not create.
async function withQuestions(run: (read: (path: string) => Promise<Response>, hashes: string[]) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'job-questions-'));
  try {
    const w = createSyntheticOptionSetsRecordWorkspace(root, {count: 4});
    const image = {name: 'reference.png', ref: w.inputImage};
    const refs = w.result.sets!;
    class Images extends Array<typeof image> { get 1() { return image; } }
    const questions = refs.map(({questionId, setId}, i) => ({
      ref: w.optionSetFiles[i], set: {question: questionId, id: setId},
      images: i < 2 ? [] : new Images(image),
      ...(i < 2 ? {missingPicture: 'scene'} : {}),
    }));
    class Tiles extends Array<typeof w.inputImage> { get 1() { return w.inputImage; } }
    const checkpointEvidence = [{checkpointId: 'step', tiles: new Tiles(w.inputImage)}];
    const retained = {
      kind: 'record', snapshotRoot: root, seals: w.files, record: w.record, questions, subjects: [],
      source: {checkpointEvidence, subject: 'option-set', selection: {...w.result, sets: refs.slice(0, 3)}, files: w.files},
    };
    const routes = retainedPublicationRoutes({
      jobId: 'job', displayPublication: () => ({publication: {instanceKey: 'key'}}),
      readPublicationResponse: (_id: string, read: (value: typeof retained) => Promise<Response>) => read(retained),
    } as unknown as JobSession);
    await run(path => routes('job', 'publication', 'key', path, new Request('http://localhost/' + path)),
      w.optionSetFiles.map(file => file.sha256));
  } finally { await rm(root, {recursive: true, force: true}); }
}

test('every advertised fallback painting resolves against its own question URL', () => withQuestions(async read => {
  const response = await read('api/interview');
  expect(response.status).toBe(200);
  const {questions} = await response.json();
  const urls = questions.slice(0, 2).map((q: {images: {url: string}[]}) => q.images[0]!.url);
  expect(new Set(urls).size).toBe(2);
  for (const url of urls) expect((await read(url.slice(1))).status).toBe(200);
}));

test('an image omitted from the publication cannot be read by its historical address', () => withQuestions(async (read, hashes) => {
  const {questions} = await (await read('api/interview')).json();
  expect(questions[3].images).toEqual([]);
  const response = await read('api/interview/image/' + hashes[3] + '/0');
  expect(response.status).toBe(404);
  expect((await response.json()).error.code).toBe('JOB_SOURCE_UNRETAINABLE');
}));

test('an image index must bind an own element within the advertised list', () => withQuestions(async (read, hashes) => {
  const path = 'api/interview/image/' + hashes[2] + '/';
  expect((await read(path + '0')).status).toBe(200);
  for (const index of ['9007199254740992', '9'.repeat(320), '1']) {
    expect((await read(path + index)).status).toBe(404);
  }
}));

test('checkpoint tile addresses cannot select inherited members', () => withQuestions(async read => {
  const path = 'api/checkpoint-evidence/step/tiles/';
  expect((await read(path + '0')).status).toBe(200);
  expect((await read(path + '1')).status).toBe(404);
}));
