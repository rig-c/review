import {expect} from 'bun:test';
import {Database} from 'bun:sqlite';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {startJobHost} from '../src/job-front.ts';
import {type JobCommentOnlyAct} from '../src/job-contract.ts';
import {feedbackContextComments} from '../src/stage-comment.ts';
import {jobFixture} from './helpers/job-api-fixture.ts';
import {syntheticPinnedFeedback} from './helpers/job-pinned-comments.ts';
import {
  staleHash, commentText, iso, uuid, ordinaryLimit, captureLimit, json, sha, octets, type Lane, type Refusal,
  type RequestCase, type Row, stableBytes, assertTime, pad, wire, uuidToken,
} from './comment-route-parity-wire.ts';

const jobError = (code: string) => json({ok: false, error: {code, message: code}});
export async function jobLane(rows: Row[], root: string) {
  const f = await jobFixture({scratchParent: root}), events: Refusal[] = [];
  try {
    const host = await startJobHost({root: f.root, stateDir: f.state, fingerprint: 'f'.repeat(64), port: 0,
      reviewer: {id: 'declared-owner', role: 'owner'}, onRefusal: event => events.push(event)});
    try {
      const jobId = host.session.jobId, jobPrefix = '/jobs/' + jobId;
      expect(jobId).toBe(f.session.jobId);
      const lane: Lane = {name: 'owner-job', origin: host.origin, prefix: '', capability: f.credentials.ui, policy: 'job'};
      const send = wire(rows, lane, 'POST', jobPrefix + '/ui/acts');
      const ref = async (label: string, request: RequestCase, status: number, code: Refusal['code'],
          observed: number | null, limit?: number) => {
        const before = events.length;
        const {row} = await send.exact(label, request, status, jobError(code));
        row.observer = events.slice(before);
        expect(row.observer, row.label).toEqual(observed === null ? [] :
          [{route: '/jobs/:jobId/ui/acts', code, bytes: observed, ...(limit === undefined ? {} : {limit})}]);
      };
      const publication = await f.publish(), page = await f.display(publication);
      const ordinary = {publicationId: publication.publicationId, pageId: page.pageId, displayedNonce: page.displayedNonce,
        expectedGeneration: host.session.status().generation, submissionId: 'ordinary-comment', kind: 'comments',
        value: {comments: [{text: commentText}]}};
      const body = json(ordinary);
      const ordinaryOverflow = pad(body, ordinaryLimit + 1);
      await ref('wrong-verb', {method: 'PUT', body}, 405, 'JOB_REQUEST_INVALID', null);
      await ref('invalid-job-grammar', {path: '/jobs/_invalid/ui/acts', body}, 404, 'JOB_REQUEST_INVALID', null);
      await ref('wrong-job', {path: '/jobs/unknown-job/ui/acts', capability: null, body}, 404, 'JOB_UNKNOWN', 0);
      await ref('query-before-origin-capability', {path: jobPrefix + '/ui/acts?unused=1', origin: null, capability: null, body},
        405, 'JOB_REQUEST_INVALID', 0);
      await ref('cross-site-invalid-query', {path: jobPrefix + '/ui/acts?unused=1', body, headers: {'Sec-Fetch-Site': 'cross-site'}},
        405, 'JOB_REQUEST_INVALID', 0);
      await ref('absent-capability', {capability: null, body: ordinaryOverflow}, 403, 'JOB_CAPABILITY_REQUIRED', 0);
      await ref('agent-capability', {capability: f.credentials.agent, body: ordinaryOverflow}, 403, 'JOB_CAPABILITY_REQUIRED', 0);
      await ref('invalid-media', {media: 'text/plain', body}, 400, 'JOB_REQUEST_INVALID', 0);
      await ref('empty-body', {}, 400, 'JOB_REQUEST_INVALID', 0);
      await ref('invalid-json', {body: body + '{'}, 400, 'JOB_REQUEST_INVALID', octets(body) + 1);
      await ref('ordinary-cap-plus-one', {body: ordinaryOverflow}, 413, 'JOB_BODY_LIMIT', ordinaryLimit + 1, ordinaryLimit);
      await ref('ordinary-chunked-cap-plus-one', {body: ordinaryOverflow, chunked: true}, 413, 'JOB_BODY_LIMIT', ordinaryLimit + 1, ordinaryLimit);
      const refuseAct = async (label: string, payload: object, code: Refusal['code']) => {
        const raw = json(payload);
        await ref(label, {body: raw}, 409, code, octets(raw));
      };
      await refuseAct('future-generation', {...ordinary, expectedGeneration: ordinary.expectedGeneration + 1}, 'JOB_GENERATION_STALE');
      await refuseAct('wrong-publication', {...ordinary, publicationId: 'unknown-publication'}, 'JOB_DISPLAY_MISMATCH');
      await refuseAct('wrong-displayed-nonce', {...ordinary, displayedNonce: 'wrong-nonce'}, 'JOB_DISPLAY_MISMATCH');
      await refuseAct('retired-kind', {...ordinary, kind: 'mesh-edit'}, 'JOB_ACT_KIND_DISABLED');
      await refuseAct('empty-comments', {...ordinary, value: {comments: []}}, 'JOB_ACT_INVALID');

      const manifestPath = join(f.root, 'out/review.json'), manifest = await readFile(manifestPath);
      await writeFile(manifestPath, json({...JSON.parse(manifest.toString()), revision: 'changed-source'}));
      try {await refuseAct('changed-retained-source', ordinary, 'JOB_SOURCE_MISMATCH');}
      finally {await writeFile(manifestPath, manifest);}

      const model = publication.source.model;
      if (!model) throw new Error('Expected retained job model');
      const pin = syntheticPinnedFeedback({...publication.source, model}, 1)[0]!;
      pin.summary = commentText;
      const secondPin = {...pin, id: 'pin-1', summary: '  같은 crop, second pin  '};
      const capture = {...ordinary, submissionId: 'inline-comment',
        value: {comments: feedbackContextComments([pin, secondPin])}};
      const captured = json(capture);
      expect(octets(captured)).toBeGreaterThan(ordinaryLimit);
      const outerOverflow = pad(captured, captureLimit + 1);
      const db = new Database(join(f.state, 'jobs.sqlite'), {readonly: true});
      try {
        const document = db.query<{document: string}, [string]>('SELECT document FROM jobs WHERE job_id = ?');
        const counts = () => ({acts: Object.keys(JSON.parse(document.get(jobId)!.document).acts).length,
          crops: db.query<{n: number}, []>('SELECT count(*) AS n FROM job_comment_crops').get()!.n});
        const before = document.get(jobId)!.document;
        await ref('capture-cap-plus-one', {body: outerOverflow}, 413, 'JOB_BODY_LIMIT', captureLimit + 1, captureLimit);
        await ref('capture-chunked-cap-plus-one', {body: outerOverflow, chunked: true}, 413, 'JOB_BODY_LIMIT', captureLimit + 1, captureLimit);
        expect(document.get(jobId)!.document).toBe(before);
        expect(counts()).toEqual({acts: 0, crops: 0});

        async function commit(label: string, request: RequestCase, payload: Pick<typeof ordinary, 'publicationId'> & {value: JobCommentOnlyAct['value']}) {
          const before = events.length;
          const {row, raw} = await send.read(label, request, 200, 'job');
          const {value: returned} = JSON.parse(raw) as {value: JobCommentOnlyAct};
          const disk = host.session.readActExport(returned.actId, false).toString('utf8');
          const stored = JSON.parse(disk) as JobCommentOnlyAct;
          expect(raw).toBe('{"ok":true,"value":' + disk + '}');
          expect(stored).toMatchObject({kind: 'comments', publicationId: payload.publicationId, jobId,
            authority: {actor: 'human', channel: 'review-ui', reviewer: {id: 'declared-owner', role: 'owner'}},
            source: publication.source});
          expect(stored.value).toEqual(payload.value);
          for (const id of [stored.actId, stored.jobId, stored.publicationId]) expect(id).toMatch(uuid);
          assertTime(stored.at);
          const fields = [['actId', stored.actId, uuidToken('2')], ['jobId', jobId, uuidToken('3')],
            ['publicationId', publication.publicationId, uuidToken('4')], ['at', stored.at, iso]] as const;
          row.bodySha256 = sha(stableBytes(raw, fields));
          row.storedSha256 = sha(stableBytes(disk, fields));
          row.observer = events.slice(before);
          expect(row.observer).toEqual([]);
          return {raw, row};
        }
        const ordinaryRequest = {body: pad(body, ordinaryLimit)};
        const original = await commit('ordinary-cap-exact', ordinaryRequest, ordinary);
        expect(counts()).toEqual({acts: 1, crops: 0});
        const captureRequest = {body: pad(captured, captureLimit), chunked: true};
        const inline = await commit('capture-cap-exact', captureRequest, capture);
        expect(counts()).toEqual({acts: 2, crops: 1});
        const committed = document.get(jobId)!.document;
        for (const [label, request, first] of [
          ['ordinary-replay', {...ordinaryRequest, chunked: true}, original],
          ['capture-replay', {...captureRequest, chunked: false}, inline],
        ] as const) {
          const n = events.length;
          const {row} = await send.exact(label, request, 200, first.raw);
          row.bodySha256 = first.row.bodySha256;
          row.observer = events.slice(n);
          expect(row.observer).toEqual([]);
        }
        await refuseAct('conflicting-replay', {...ordinary, value: {comments: [{text: 'changed'}]}}, 'JOB_IDEMPOTENCY_CONFLICT');
        expect(document.get(jobId)!.document).toBe(committed);
        expect(counts()).toEqual({acts: 2, crops: 1});
      } finally {db.close();}

      await ref('displayed-neighbor', {path: jobPrefix + '/ui/displayed', body: '{}'}, 400, 'JOB_REQUEST_INVALID', null);
      async function agentNeighbor(label: string, request: RequestCase, status: number, code: string, message = code) {
        const before = events.length;
        const result = await send.exact(label, request, status,
          json({schema: 'rig-review/job-api@2', verb: null, jobId, requestId: null, generation: ordinary.expectedGeneration + 2,
            ok: false, error: {code, message}}), 'agent');
        result.row.bodySha256 = sha(stableBytes(result.raw, [['jobId', jobId, uuidToken('3')]]));
        result.row.observer = events.slice(before);
        expect(result.row.observer).toEqual([]);
      }
      await agentNeighbor('agent-neighbor', {path: jobPrefix + '/api', body: '{}'}, 400, 'JOB_REQUEST_INVALID', 'JOB_API_SCHEMA_MISMATCH');
      await ref('retained-crop-preparation', {path: jobPrefix + '/publications/' + publication.publicationId +
        '/instances/' + publication.instanceKey + '/api/stage-parts/comment', origin: null, capability: null, body: '{}'},
      403, 'JOB_CAPABILITY_REQUIRED', null);
      await agentNeighbor('crop-read-neighbor', {method: 'GET', path: jobPrefix + '/comment-crops/' + staleHash + '.png'},
        409, 'JOB_ACT_UNKNOWN');
      await agentNeighbor('crop-read-without-capability', {
        method: 'GET', path: jobPrefix + '/comment-crops/' + staleHash + '.png', origin: null, capability: null,
      }, 403, 'JOB_CAPABILITY_REQUIRED');
      await f.publish();
      await refuseAct('superseded-publication', {...ordinary, submissionId: 'old-publication'}, 'JOB_ACT_SOURCE_STALE');
      const closed = await f.call({...f.base(), verb: 'close', expectedGeneration: host.session.status().generation,
        idempotencyKey: 'close-job', reason: 'parity fixture complete'});
      expect((await closed.json()).ok).toBe(true);
      await ref('closed-job', {body}, 409, 'JOB_CLOSED', 0);
    } finally {host.stop();}
  } finally {await f.close();}
}
