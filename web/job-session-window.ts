import type {ActV3, DisplayPublicationV3, EventV3, JobDisplayReceipt, JobResult, PendingAskV3, PublicationV3, SourceV3, UISubmissionV3} from '../src/job-contract.ts';
import {isPendingOwnerAsk, isRecordSource, matchesJobRecordAct, sourceSnapshot} from './job-session-source.ts';
import type {JobWindowTransport} from './job-session-transport.ts';

export interface JobPreparedCommit {
    /** Restore the previous view, including its original forms and route bindings. */
    rollback(): void | Promise<void>;
    /** Dispose the old view only after the new displayed nonce is acknowledged. */
    finalize(): void;
}
export interface JobWindowAdapter<Prepared> {
    /** Resolve assets, metadata, forms and publication-pinned routes before returning. */
    prepare(display: DisplayPublicationV3, signal: AbortSignal): Promise<Prepared>;
    /** Called immediately before commit, so edits made during preloading are retained. */
    captureDraft(): unknown | null;
    commit(prepared: Prepared, display: DisplayPublicationV3): JobPreparedCommit;
    painted(prepared: Prepared, signal: AbortSignal): Promise<void>;
    discard(prepared: Prepared): void;
    changed(state: JobWindowState): void;
}
export interface JobRetainedDraft {
    readonly publicationId: string;
    readonly sourceHash: string;
    readonly source?: SourceV3;
    readonly label: string;
    readonly value: unknown;
}
export type JobWindowAsk = PendingAskV3 & {readonly act?: ActV3};
export interface JobWindowState {
    readonly generation: number;
    readonly displayed: DisplayPublicationV3 | null;
    readonly receipt: JobDisplayReceipt | null;
    readonly preparing: boolean;
    readonly closed: boolean;
    readonly error: string | null;
    readonly errorOrigin?: string;
    readonly failure?: unknown;
    readonly previousLabel: string | null;
    readonly pending: readonly JobWindowAsk[];
    readonly recordReceiptAskId?: string;
    readonly retainedDrafts: readonly JobRetainedDraft[];
}
function unwrap<Value>(result: JobResult<Value>): Value {
    if (!result.ok)
        throw new Error(result.error.code, {cause: (result.error as {cause?: unknown}).cause});
    return result.value;
}
function isRecordAnswer(kind: string): boolean {
    return kind === 'signoff' || kind === 'checkpoint';
}

/** No network, DOM or storage is accessed until the supplied adapter does so. */
export function createJobWindow<Prepared>(options: {
    jobId: string;
    pageId: string;
    transport: JobWindowTransport;
    adapter: JobWindowAdapter<Prepared>;
    previousDisplayed?: {
        readonly publicationId: string;
        readonly label: string;
        readonly previousLabel: string | null;
    } | null;
    initialRetainedDrafts?: readonly JobRetainedDraft[];
}) {
    const { transport, adapter, pageId } = options;
    const pending = new Map<string, JobWindowAsk>();
    const recordAttempts = new Map<string, UISubmissionV3>();
    const retainedDrafts: JobRetainedDraft[] = [];
    let initialDrafts: readonly JobRetainedDraft[] | null = options.initialRetainedDrafts
        ? [...options.initialRetainedDrafts] : null;
    let generation = 0;
    let latestAskGeneration = 0;
    let recordReceiptAskId: string | undefined;
    let displayed: DisplayPublicationV3 | null = null;
    let receipt: JobDisplayReceipt | null = null;
    let preparing = false;
    let closed = false;
    let error: string | null;
    let errorOrigin: string | undefined;
    let failure: unknown;
    error = null;
    let previousLabel: string | null = null;
    let intent = 0;
    let stopped = false;
    let controller: AbortController | null = null;
    let queue = Promise.resolve();
    function state(): JobWindowState {
        return {
            generation, displayed, receipt, preparing, closed, error, previousLabel, ...(errorOrigin ? {errorOrigin} : {}), ...(failure !== undefined ? {failure} : {}),
            pending: [...pending.values()], retainedDrafts: [...retainedDrafts],
            ...(recordReceiptAskId !== undefined ? {recordReceiptAskId} : {}),
        };
    }
    function changed(): void { adapter.changed(state()); }
    function replace(publication: PublicationV3): Promise<void> {
        if (stopped)
            return Promise.resolve();
        const revision = ++intent;
        controller?.abort();
        const abort = new AbortController();
        controller = abort;
        preparing = true;
        error = null;
        errorOrigin = undefined;
        failure = undefined;
        changed();
        queue = queue.then(async () => {
            if (revision !== intent || stopped)
                return;
            let prepared: Prepared | undefined;
            let committed: JobPreparedCommit | undefined;
            try {
                if (publication.visual.status !== 'available' && !isRecordSource(publication.source) &&
                    (publication.source.model||publication.source.parts))
                    throw new Error(publication.visual.code);
                const candidate = unwrap(await transport.readPublication(publication.publicationId, abort.signal));
                if (candidate.publication.publicationId !== publication.publicationId ||
                    candidate.publication.source.sourceHash !== publication.source.sourceHash ||
                    candidate.publication.instanceKey !== publication.instanceKey ||
                    candidate.publication.generation !== publication.generation ||
                    sourceSnapshot(candidate.publication.source) !== sourceSnapshot(publication.source) ||
                    (publication.interview !== undefined &&
                        sourceSnapshot(candidate.publication.interview) !== sourceSnapshot(publication.interview))) {
                    throw new Error('JOB_DISPLAY_MISMATCH');
                }
                prepared = await adapter.prepare(candidate, abort.signal);
                if (revision !== intent || stopped)
                    return;
                const draft = adapter.captureDraft();
                committed = adapter.commit(prepared, candidate);
                await adapter.painted(prepared, abort.signal);
                if (revision !== intent || stopped)
                    return;
                const acknowledged = unwrap(await transport.acknowledge({
                    publicationId: publication.publicationId, pageId,
                    sourceHash: publication.source.sourceHash,
                }, abort.signal));
                if (revision !== intent || stopped)
                    return;
                if (acknowledged.publicationId !== publication.publicationId ||
                    acknowledged.pageId !== pageId || !acknowledged.displayedNonce) {
                    throw new Error('JOB_DISPLAY_MISMATCH');
                }
                if (initialDrafts) {
                    for (const item of initialDrafts) {
                        if (item.publicationId !== candidate.publication.publicationId &&
                            !retainedDrafts.some(existing => existing.publicationId === item.publicationId)) {
                            retainedDrafts.push(structuredClone(item));
                        }
                    }
                    initialDrafts = null;
                }
                for (let index = retainedDrafts.length - 1; index >= 0; index--) {
                    if (retainedDrafts[index]?.publicationId === candidate.publication.publicationId)
                        retainedDrafts.splice(index, 1);
                }
                if (displayed && draft !== null) {
                    const nextDraft: JobRetainedDraft = {
                        publicationId: displayed.publication.publicationId,
                        sourceHash: displayed.publication.source.sourceHash,
                        source: structuredClone(displayed.publication.source),
                        label: displayed.publication.label,
                        value: structuredClone(draft),
                    };
                    const existing = retainedDrafts.findIndex(item => item.publicationId === nextDraft.publicationId);
                    if (existing >= 0) retainedDrafts[existing] = nextDraft;
                    else retainedDrafts.push(nextDraft);
                }
                if (displayed) {
                    previousLabel = displayed.publication.label;
                }
                else if (options.previousDisplayed) {
                    previousLabel = options.previousDisplayed.publicationId === candidate.publication.publicationId
                        ? options.previousDisplayed.previousLabel
                        : options.previousDisplayed.label;
                }
                else {
                    previousLabel = null;
                }
                displayed = candidate;
                receipt = acknowledged;
                const cleanup = committed;
                committed = undefined;
                prepared = undefined;
                try {
                    cleanup.finalize();
                }
                catch {
                    error = 'JOB_WINDOW_CLEANUP_FAILED';
                }
            }
            catch (caught) {
                if (revision === intent && !stopped) {
                    error = caught instanceof Error ? caught.message : 'JOB_DISPLAY_MISMATCH';
                    failure = caught instanceof Error ? caught : undefined;
                    errorOrigin = caught instanceof Error && typeof caught.cause === 'string' ? caught.cause : undefined;
                }
            }
            finally {
                await committed?.rollback();
                if (prepared !== undefined)
                    adapter.discard(prepared);
                if (revision === intent) {
                    preparing = false;
                    changed();
                }
            }
        });
        return queue;
    }
    function settleRecordAsk(ask: JobWindowAsk, act: ActV3, observedGeneration = recordAttempts.get(ask.askId)?.expectedGeneration): void {
        pending.set(ask.askId, {...ask, status: 'answered', act});
        recordAttempts.delete(ask.askId);
        // A newer request owns the row even if an older request finalizes later.
        if (observedGeneration !== undefined && observedGeneration < latestAskGeneration) return;
        if ([...pending.values()].some(other => other.publicationId === ask.publicationId && isPendingOwnerAsk(other))) return;
        recordReceiptAskId = ask.askId;
    }
    function event(value: EventV3): void {
        if (stopped || value.jobId !== options.jobId)
            return;
        generation = Math.max(generation, value.generation);
        if (value.type === 'published') {
            for (const [id, ask] of pending) {
                if (ask.status === 'pending' && ask.publicationId !== value.publication.publicationId) {
                    pending.set(id, { ...ask, status: 'superseded' });
                }
            }
            if (value.publication.publicationId !== displayed?.publication.publicationId)
                void replace(value.publication);
        }
        else if (value.type === 'pending') {
            const previous = pending.get(value.ask.askId);
            if (!previous && isPendingOwnerAsk(value.ask)) {
                latestAskGeneration = Math.max(latestAskGeneration, value.generation);
                recordReceiptAskId = undefined;
            }
            pending.set(value.ask.askId, previous?.act ? {...value.ask, status: 'answered', act: previous.act} : value.ask);
        }
        else if (value.type === 'act') {
            const ask = value.act.askId === undefined ? undefined : pending.get(value.act.askId);
            if (ask && !isRecordAnswer(ask.subject.kind) && !isRecordAnswer(value.act.kind))
                pending.set(ask.askId, { ...ask, status: 'answered', act: value.act });
            else if (ask && !ask.act && matchesJobRecordAct(ask, value.act, options.jobId))
                settleRecordAsk(ask, value.act);
        }
        else if (value.type === 'closed') {
            closed = true;
        }
        changed();
    }
    async function submit(input: UISubmissionV3): Promise<JobResult<ActV3>> {
        if (closed || stopped)
            return { ok: false, error: { code: 'JOB_CLOSED', message: 'JOB_CLOSED' } };
        // #1226: a comment-only submission answers no ask; the page receipt is its whole binding.
        const ask = input.kind === 'comments' ? undefined : pending.get(input.askId);
        if (preparing || !displayed || !receipt ||
            input.publicationId !== displayed.publication.publicationId ||
            input.pageId !== pageId || input.displayedNonce !== receipt.displayedNonce ||
            input.expectedGeneration > generation ||
            ask && (ask.status !== 'pending' || ask.publicationId !== input.publicationId || ask.subject.kind !== input.kind)) {
            return { ok: false, error: { code: 'JOB_ACT_SOURCE_STALE', message: 'JOB_ACT_SOURCE_STALE' } };
        }
        // The backend authenticates the actual Request and validates the semantic value.
        const record = isRecordAnswer(input.kind);
        if (record && ask) recordAttempts.set(ask.askId, input);
        const result = await transport.submit(input);
        if (input.kind === 'comments') return result;
        if (!result.ok && recordAttempts.get(input.askId) === input) recordAttempts.delete(input.askId);
        const current = pending.get(input.askId);
        // Keep the transport result for existing callers. Only a matching record act settles the local ask.
        if (!stopped && result.ok && current && (!record ||
            !current.act && matchesJobRecordAct(current, result.value, options.jobId, input))) {
            if (record) settleRecordAsk(current, result.value, input.expectedGeneration);
            else pending.set(current.askId, {...current, status: 'answered', act: result.value});
            changed();
        }
        return result;
    }
    return {
        event, replace, submit, state, refresh: changed,
        settled: () => queue,
        stop() { stopped = true; ++intent; controller?.abort(); },
    };
}
