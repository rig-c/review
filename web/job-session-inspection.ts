import {checkpointEvidencePair} from '../src/checkpoint-evidence-packet.ts';
import type {DisplayPublicationV3, JobCheckpointEvidence, JobCheckpointTable, JobInterviewDiagnostics, JobPlanTextProjection, RecordSource} from '../src/job-contract.ts';
import {isRecordSource, jobPlanTextForSource, sourceSnapshot} from './job-session-source.ts';
import {jobPublicationRoutes} from './job-session-transport.ts';
import type { ModelAssets, RigPlayer } from '@rig-c/play';
import type { PartInspection } from './part-selection.ts';
import type { ReviewManifest, ReviewedSource } from '../src/manifest.ts';
import type { DirectionInspection } from '../src/direction-inspection.ts';
import type { SceneInspection } from '../src/scene-inspection.ts';
import type { FeedbackCatalog } from '../src/feedback-validation.ts';
import type { InterviewQuestion } from '../src/interview-project.ts';

type JobCheckpointEvidenceMetadata = Omit<JobCheckpointEvidence, 'tiles' | 'table'> & {
    tiles: readonly (JobCheckpointEvidence['tiles'][number] & {url: string})[];
    table: JobCheckpointEvidence['table'] & JobCheckpointTable & {url: string};
};
export interface JobInspectionMetadata {
    checkpointEvidence?: readonly JobCheckpointEvidenceMetadata[];
    planText?: JobPlanTextProjection;
    manifest: ReviewManifest;
    recordSource?: undefined;
    sourceHash: string;
    reviewedSource: ReviewedSource;
    assetsBase?: string;
    setsHash?: string;
    initialAnimation?: string | null;
    direction?: DirectionInspection;
    scene?: SceneInspection;
    referenceHashes?: Record<string, string>;
    sourcePainting?: {
        id: string;
        path: string;
        sha256: string;
        url: string;
    };
    capabilities: {
        interview?: boolean;
        preRig?: boolean;
        playback: boolean;
    };
    feedbackCatalog: Pick<FeedbackCatalog, 'slots'> & Partial<Pick<FeedbackCatalog, 'bones'>>;
}
export interface JobRecordInspectionMetadata extends Omit<JobInspectionMetadata, 'recordSource' | 'manifest' | 'reviewedSource'> {
    recordSource: RecordSource;
    manifest?: ReviewManifest;
    reviewedSource?: ReviewedSource;
}
export type JobInspectionMetadataV3 = JobInspectionMetadata | JobRecordInspectionMetadata;
type JobInterview = {
    questions: (Omit<InterviewQuestion, 'images' | 'set'> & {
        set: InterviewQuestion['set'] & {context?: {kind?: unknown; rig_version?: unknown}};
        images: {
            name: string;
            url: string;
            /** #1048: the sealed `files` entry, present on a record publication only. */
            path?: string;
            sha256?: string;
        }[];
    })[];
    interview?: JobInterviewDiagnostics | null;
};
type JobPartsInventory = import('./parts-viewport-provider.ts').PartsSubjectData;
interface JobReferenceView {
    id: string;
    label: string;
    element: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
    width: number;
    height: number;
    seek(time: number, signal: AbortSignal): Promise<void>;
}

export interface JobPreparedInspection {
    display: DisplayPublicationV3;
    metadata: JobInspectionMetadataV3;
    interview: JobInterview | null;
    parts: JobPartsInventory | null;
    partImages: Map<string, HTMLImageElement>;
    partPages?: Map<number, HTMLImageElement>;
    checkpointEvidence?: readonly {
        packet: JobCheckpointEvidence;
        table: JobCheckpointTable;
        images: readonly HTMLImageElement[];
    }[];
    references: JobReferenceView[];
    /** #983: the record plan's declared picture, hash-checked and decoded; the record screen draws it first.
     * #1048: `path` and `sha256` are the sealed `files` entry, never a browser digest; pins name the picture by them. */
    planPicture?: {name: string; src: string; path: string; sha256: string};
    assets: ModelAssets | null;
    player: RigPlayer | null;
    rigRoot: HTMLElement;
    inspection: PartInspection | null;
    setupPose(setup?: boolean): void;
    dispose(): void;
}
/** One request per resource per preparation (#1050). Every caller in one preparation passes the same signal; a
 * later preparation (a republish, a reload) brings a new signal and so a new request. The URL carries the
 * publication id and instance key, so a republished resource never shares an older promise. */
const jobBytesBySignal = new WeakMap<AbortSignal, Map<string, Promise<Uint8Array<ArrayBuffer>>>>();
async function jobBytes(url: string, signal: AbortSignal, maximum: number, refusal?: { status: number; code: string }): Promise<Uint8Array<ArrayBuffer>> {
    let shared = jobBytesBySignal.get(signal);
    if (!shared) jobBytesBySignal.set(signal, shared = new Map());
    const key = `${url}\n${maximum}\n${refusal ? `${refusal.status}:${refusal.code}` : ''}`;
    let pending = shared.get(key);
    if (!pending) shared.set(key, pending = readJobBytes(url, signal, maximum, refusal));
    return (await pending).slice();
}
async function readJobBytes(url: string, signal: AbortSignal, maximum: number, refusal?: { status: number; code: string }): Promise<Uint8Array<ArrayBuffer>> {
    const response = await fetch(url, { signal });
    if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => {});
        throw new Error(response.status === refusal?.status ? refusal.code : 'JOB_PRELOAD_FAILED');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const next = await reader.read();
            if (next.done)
                break;
            size += next.value.length;
            if (size > maximum)
                throw new Error('JOB_BODY_LIMIT', {cause: 'client: preload'});
            chunks.push(next.value);
        }
    }
    finally {
        void reader.cancel().catch(() => { });
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
    }
    return bytes;
}
async function jobDigest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map(value => value.toString(16).padStart(2, '0')).join('');
}
export async function jobJson<Value>(url: string, signal: AbortSignal, refusal?: { status: number; code: string }): Promise<Value> {
    const bytes = await jobBytes(url, signal, 2 * 1024 * 1024, refusal);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Value;
}
export function mediaReady(media: HTMLVideoElement, name: 'loadeddata' | 'seeked', signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
            clearTimeout(timer);
            media.removeEventListener(name, loaded);
            media.removeEventListener('error', failed);
            signal.removeEventListener('abort', failed);
            if (error)
                reject(error);
            else
                resolve();
        };
        const loaded = () => finish();
        const failed = () => finish(new Error('JOB_VISUAL_UNAVAILABLE'));
        const timer = setTimeout(failed, 10000);
        media.addEventListener(name, loaded, { once: true });
        media.addEventListener('error', failed, { once: true });
        signal.addEventListener('abort', failed, { once: true });
        if (signal.aborted)
            failed();
    });
}
/** Prepare off-stage; modal-only callers may skip workspace visuals, never checkpoint evidence. */
export async function prepareJobInspection(display: DisplayPublicationV3, signal: AbortSignal, formsOnly=false, preloadVisuals=true): Promise<JobPreparedInspection> {
    const routes = jobPublicationRoutes(display, location.origin);
    const metadata = await jobJson<JobInspectionMetadataV3>(routes.api('review'), signal);
    const publishedSource = display.publication.source;
    const record = isRecordSource(publishedSource);
    const recordRig = record && (metadata.manifest !== undefined || metadata.reviewedSource !== undefined);
    if (record) {
        if (!metadata.recordSource || !metadata.capabilities || (!recordRig && metadata.capabilities.playback) ||
            metadata.sourceHash !== publishedSource.sourceHash ||
            sourceSnapshot(metadata.recordSource) !== sourceSnapshot(publishedSource)) {
            throw new Error('JOB_DISPLAY_MISMATCH');
        }
    }
    else if (!metadata.manifest || !metadata.reviewedSource ||
        metadata.manifest.id !== publishedSource.package.id ||
        metadata.manifest.revision !== publishedSource.package.revision ||
        (metadata.reviewedSource.rig?.sha256 ?? null) !== (publishedSource.model?.sha256 ?? null)) {
        throw new Error('JOB_DISPLAY_MISMATCH');
    }
    const objectUrls: string[] = [];
    const media: HTMLVideoElement[] = [];
    if (metadata.planText !== undefined) metadata.planText = jobPlanTextForSource(metadata.planText, publishedSource);
    const rigRoot = document.createElement('div');
    rigRoot.id = 'rig-root';
    let assets: ModelAssets | null = null;
    let player: RigPlayer | null = null;
    let inspection: PartInspection | null = null;
    let resetToSetup: (setup?: boolean) => void = () => {};
    let disposed = false;
    const dispose = () => {
        if (disposed)
            return;
        disposed = true;
        for (const video of media) {
            video.pause();
            video.removeAttribute('src');
            video.load();
        }
        player?.dispose();
        assets?.dispose();
        for (const url of objectUrls)
            URL.revokeObjectURL(url);
    };
    async function visualBytes(url: string, hash?: string, maximum = 128 * 1024 * 1024,
        hashRefusal = 'JOB_SOURCE_MISMATCH') {
        const bytes = await jobBytes(url, signal, maximum);
        if (hash && await jobDigest(bytes) !== hash)
            throw new Error(hashRefusal);
        if (disposed || signal.aborted) throw new Error('JOB_PRELOAD_CANCELLED');
        return bytes;
    }
    async function image(url: string, hash?: string, evidence = false): Promise<HTMLImageElement> {
        const bytes = await visualBytes(url, hash, evidence ? 8 * 1024 * 1024 : undefined,
            evidence ? 'CHECKPOINT_EVIDENCE_HASH_MISMATCH' : undefined);
        if (disposed || signal.aborted) throw new Error('JOB_PRELOAD_CANCELLED');
        const blob = URL.createObjectURL(new Blob([bytes.slice().buffer]));
        objectUrls.push(blob);
        const image = new Image();
        image.src = blob;
        let cancel: () => void = () => {};
        const cancelled = new Promise<never>((_resolve, reject) => {
            cancel = () => reject(new Error('JOB_PRELOAD_CANCELLED'));
            signal.addEventListener('abort', cancel, {once: true});
            if (signal.aborted) cancel();
        });
        try {
            await Promise.race([image.decode().catch(error => {
                if (evidence) throw new Error('CHECKPOINT_EVIDENCE_PNG_INVALID');
                throw error;
            }), cancelled]);
            if (disposed || signal.aborted) throw new Error('JOB_PRELOAD_CANCELLED');
            if (!image.naturalWidth || !image.naturalHeight)
                throw new Error(evidence ? 'CHECKPOINT_EVIDENCE_PNG_INVALID' : 'JOB_VISUAL_UNAVAILABLE');
            return image;
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
    try {
        const interview = metadata.capabilities.interview ? await jobJson<JobInterview>(routes.api('interview'), signal, {status: 409, code: 'JOB_SOURCE_UNRETAINABLE'}) : null;
        if (recordRig) {
            const {manifest, reviewedSource} = metadata;
            const model = reviewedSource?.rig;
            if (publishedSource.subject !== 'option-set' || metadata.assetsBase !== display.routes.assetsBase ||
                metadata.capabilities.playback !== true || metadata.capabilities.interview !== true || metadata.capabilities.preRig ||
                !manifest || manifest.schema !== 'rig-review/1' || !reviewedSource || !model || model.path !== 'build/skeleton.model.json' ||
                manifest.model !== model.path || reviewedSource.packageRevision !== manifest.revision ||
                reviewedSource.motion !== null || reviewedSource.handoff !== undefined || metadata.initialAnimation != null ||
                metadata.direction || metadata.scene || metadata.sourcePainting || metadata.setsHash ||
                manifest.motion || manifest.sets || manifest.direction || manifest.scene || manifest.producer ||
                [manifest.references, manifest.checkpoints, manifest.authoring, manifest.axes, manifest.audio?.clips, manifest.audio?.cues]
                    .some(rows => !Array.isArray(rows) || rows.length !== 0) ||
                !Array.isArray(interview?.questions) || interview.questions.length === 0) {
                throw new Error('JOB_DISPLAY_MISMATCH');
            }
            const {selection, optionSets, optionSetFile} = publishedSource;
            const bindings = selection.sets ? optionSets
                : [{questionId: selection.questionId, setId: selection.setId, optionSetFile}];
            if (!bindings || bindings.length !== (selection.sets?.length ?? 1) || interview.questions.length !== bindings.length) {
                throw new Error('JOB_DISPLAY_MISMATCH');
            }
            // The retained viewer uses the first published set's rig. Every question must bind to that same version.
            let rigVersion: number | undefined;
            for (const binding of bindings) {
                const question = interview.questions.find(row =>
                    row?.set?.question === binding.questionId && row.set?.id === binding.setId);
                const context = question?.set?.context;
                if (!question?.set || question.set.stage !== 'post-interview' || question.editable !== true ||
                    sourceSnapshot(question.ref) !== sourceSnapshot(binding.optionSetFile) || question.missingPicture !== undefined ||
                    question.hasParts || question.scenePicture || !Array.isArray(question.images) || question.images.length ||
                    !context || context.kind !== 'rig' || typeof context.rig_version !== 'number' ||
                    !Number.isSafeInteger(context.rig_version) || context.rig_version < 1 ||
                    (rigVersion !== undefined && context.rig_version !== rigVersion) ||
                    !publishedSource.files.some(file =>
                        file.path === `derived/review/v${context.rig_version}/out/check/${model.path}` && file.sha256 === model.sha256)) {
                    throw new Error('JOB_DISPLAY_MISMATCH');
                }
                rigVersion = context.rig_version;
            }
        }
        if (interview?.interview !== undefined && display.publication.interview !== undefined &&
            sourceSnapshot(interview.interview) !== sourceSnapshot(display.publication.interview)) {
            throw new Error('JOB_DISPLAY_MISMATCH');
        }
        const parts = metadata.capabilities.preRig && 'parts' in publishedSource && publishedSource.parts ? await jobJson<JobPartsInventory>(routes.api('stage-parts'), signal) : null;
        if (metadata.sourceHash !== publishedSource.sourceHash || parts && parts.sourceHash !== publishedSource.sourceHash)
            throw new Error('JOB_SOURCE_MISMATCH');
        const references: JobReferenceView[] = [];
        const partImages = new Map<string, HTMLImageElement>();
        const partPages = new Map<number, HTMLImageElement>();
        const preload: Promise<void>[] = [];
        const source = display.publication.source;
        const checkpointEvidence: NonNullable<JobPreparedInspection['checkpointEvidence']>[number][] = [];
        if (Object.hasOwn(metadata, 'checkpointEvidence') !== Object.hasOwn(source, 'checkpointEvidence') ||
            source.checkpointEvidence !== undefined && (!Array.isArray(metadata.checkpointEvidence) ||
                metadata.checkpointEvidence.length !== source.checkpointEvidence.length)) {
            throw new Error('CHECKPOINT_EVIDENCE_INVALID');
        }
        for (const [index, packet] of (source.checkpointEvidence ?? []).entries()) {
            checkpointEvidencePair(packet);
            const projection = metadata.checkpointEvidence?.[index];
            const tableUrl = `/api/checkpoint-evidence/${packet.checkpointId}/table`;
            // #1229: the pair is an ordinary comparison; a record packet names its plan step as its checkpoint.
            if (!projection?.table || !source.plan?.steps.some(step => step.id === packet.planStepId) ||
                source.subject === 'plan' && packet.planStepId !== packet.checkpointId ||
                sourceSnapshot(projection) !== sourceSnapshot({...packet,
                    tiles: packet.tiles.map((tile, tileIndex) => ({...tile,
                        url: `/api/checkpoint-evidence/${packet.checkpointId}/tiles/${tileIndex}`})),
                    table: {...packet.table, url: tableUrl, schema: projection.table.schema,
                        columns: projection.table.columns, rows: projection.table.rows}})) {
                throw new Error('CHECKPOINT_EVIDENCE_INVALID');
            }
        }
        for (const [index, packet] of (source.checkpointEvidence ?? []).entries()) {
            preload.push((async () => {
                const bytes = await visualBytes(routes.api(`checkpoint-evidence/${packet.checkpointId}/table`),
                    packet.table.sha256, 256 * 1024, 'CHECKPOINT_EVIDENCE_HASH_MISMATCH');
                let table: JobCheckpointTable;
                try {
                    table = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
                    const projection = metadata.checkpointEvidence![index]!.table;
                    if (sourceSnapshot(table) !== sourceSnapshot({schema: projection.schema,
                        columns: projection.columns, rows: projection.rows})) throw new Error();
                } catch {
                    throw new Error('CHECKPOINT_EVIDENCE_TABLE_INVALID');
                }
                const images = await Promise.all(packet.tiles.map(async (tile, tileIndex) => {
                    const element = await image(routes.api(`checkpoint-evidence/${packet.checkpointId}/tiles/${tileIndex}`),
                        tile.sha256, true);
                    element.alt = tile.label;
                    return element;
                }));
                checkpointEvidence[index] = {packet, table, images};
            })());
        }
        for (const reference of preloadVisuals ? metadata.manifest?.references ?? [] : []) {
            if (reference.id === metadata.sourcePainting?.id) continue;
            preload.push((async () => {
                if (reference.type === 'image') {
                    const painting = !isRecordSource(source) ? source.parts?.images.find(entry =>
                        entry.role === 'painting' && reference.label === entry.role + ' ' + entry.path) : null;
                    const element = await image(routes.asset(reference.path), painting?.sha256 ?? metadata.referenceHashes?.[reference.id]);
                    element.alt = reference.label;
                    references.push({ id: reference.id, label: reference.label, element,
                        width: element.naturalWidth, height: element.naturalHeight, seek: async () => { } });
                }
                else if (reference.type === 'video') {
                    const bytes = await visualBytes(routes.asset(reference.path), metadata.referenceHashes?.[reference.id]);
                    const element = document.createElement('video');
                    media.push(element);
                    const blob = URL.createObjectURL(new Blob([bytes.slice().buffer]));
                    objectUrls.push(blob);
                    element.preload = 'auto';
                    element.muted = true;
                    element.playsInline = true;
                    const ready = mediaReady(element, 'loadeddata', signal);
                    element.src = blob;
                    await ready;
                    references.push({ id: reference.id, label: reference.label, element,
                        width: element.videoWidth, height: element.videoHeight,
                        async seek(time, abort) {
                            if (!Number.isFinite(time) || time < 0 || time > element.duration)
                                throw new Error('REFERENCE_OUT_OF_DOMAIN');
                            if (element.currentTime === time && element.readyState >= 2 && !element.seeking)
                                return;
                            const ready = mediaReady(element, 'seeked', abort);
                            element.currentTime = time;
                            await ready;
                            while (element.seeking) await mediaReady(element, 'seeked', abort);
                        } });
                }
                else {
                    // Pose references retain their own declared points. No inferred rig mapping.
                    const bytes = await visualBytes(routes.asset(reference.path), metadata.referenceHashes?.[reference.id]);
                    const pose = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
                    const element = document.createElement('canvas');
                    if (!Number.isSafeInteger(pose.width) || !Number.isSafeInteger(pose.height) || pose.width <= 0 || pose.height <= 0) {
                        throw new Error('JOB_VISUAL_UNAVAILABLE');
                    }
                    element.width = pose.width;
                    element.height = pose.height;
                    const context = element.getContext('2d');
                    if (!context)
                        throw new Error('JOB_VISUAL_UNAVAILABLE');
                    const draw = async (time: number) => {
                        context.clearRect(0, 0, element.width, element.height);
                        context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--fg-strong');
                        if (pose.spec === 'rig-pose-sequence/1') {
                            const frames = pose.frames as {
                                t: number;
                                people: {
                                    joints: Record<string, {
                                        at?: [
                                            number,
                                            number
                                        ];
                                    }>;
                                }[];
                            }[];
                            const first = frames[0]?.t;
                            const frame = frames.filter(frame => frame.t - first <= time).at(-1);
                            if (!frame || time > frames.at(-1)!.t - first)
                                throw new Error('REFERENCE_OUT_OF_DOMAIN');
                            for (const person of frame.people)
                                for (const [name, joint] of Object.entries(person.joints)) {
                                    if (!joint.at)
                                        continue;
                                    context.beginPath();
                                    context.arc(joint.at[0], joint.at[1], 3, 0, Math.PI * 2);
                                    context.fill();
                                    context.fillText(name, joint.at[0] + 4, joint.at[1]);
                                }
                        }
                        else if (pose.schema === 'rig-review-pose/1') {
                            for (const joint of pose.joints as {
                                id: string;
                                x: number;
                                y: number;
                            }[]) {
                                context.beginPath();
                                context.arc(joint.x, joint.y, 3, 0, Math.PI * 2);
                                context.fill();
                                context.fillText(joint.id, joint.x + 4, joint.y);
                            }
                        }
                        else
                            throw new Error('JOB_VISUAL_UNAVAILABLE');
                    };
                    await draw(0);
                    references.push({ id: reference.id, label: reference.label, element,
                        width: element.width, height: element.height, seek: draw });
                }
            })());
        }
        if (preloadVisuals && metadata.sourcePainting) {
            const source = metadata.sourcePainting;
            preload.push(image(routes.instance(source.url), source.sha256).then(element => {
                element.alt = source.path;
                references.push({ id: source.id, label: source.path, element,
                    width: element.naturalWidth, height: element.naturalHeight, seek: async () => { } });
            }));
        }
        for (const part of preloadVisuals ? parts?.items ?? [] : []) {
            preload.push(image(routes.api('stage-parts/image/' + part.index), part.imageHash)
                .then(element => { element.alt = part.name; partImages.set(part.name, element); }));
        }
        for (const page of preloadVisuals ? parts?.pages ?? [] : []) {
            preload.push(image(routes.api('stage-parts/page/' + page.index))
                .then(element => { partPages.set(page.index, element); }));
        }
        let planPicture: {name: string; src: string; path: string; sha256: string} | undefined;
        const declaredPlanPicture = record && publishedSource.subject === 'plan' ? publishedSource.planPicture : undefined;
        if (preloadVisuals && declaredPlanPicture) {
            preload.push(image(routes.api('plan-picture'), declaredPlanPicture.sha256).then(element => {
                planPicture = {name: declaredPlanPicture.path.split('/').at(-1)!, src: element.src,
                    path: declaredPlanPicture.path, sha256: declaredPlanPicture.sha256};
            }));
        }
        const preloaded = await Promise.allSettled(preload);
        const failed = preloaded.find(result => result.status === 'rejected');
        if (failed?.status === 'rejected')
            throw failed.reason;
        // A record's bound rig is drawn by the shared workspace. This inspection prepares its forms.
        if (!formsOnly && !recordRig && metadata.manifest?.model) {
            const runtime = await import('@rig-c/play');
            const modelUrl = routes.asset(metadata.manifest.model);
            const modelHash = metadata.reviewedSource!.rig!.sha256;
            const setsUrl = metadata.manifest.sets ? routes.asset(metadata.manifest.sets) : null;
            const checkedFetch = new Proxy(fetch, { apply: async (_target, _receiver, args: Parameters<typeof fetch>) => {
                    const url = String(args[0]);
                    const expected = url === modelUrl ? modelHash : url === setsUrl ? metadata.setsHash : null;
                    if (!expected)
                        throw new Error('JOB_SOURCE_MISMATCH');
                    const bytes = await visualBytes(url, expected);
                    return new Response(bytes);
                } });
            assets = await runtime.loadModel({ modelUrl, setsUrl, fetch: checkedFetch,
                resolvePage: (name, url) => routes.assertAsset(new URL(name, url).href) });
            const loadedAssets = assets;
            const parts = await import('./part-selection.ts');
            const catalog = await parts.loadPartModel(modelUrl, modelHash, metadata.feedbackCatalog.slots ?? [], checkedFetch);
            resetToSetup = (setup = true) => {
                player?.dispose();
                player = new runtime.RigPlayer(rigRoot, loadedAssets);
                inspection = new parts.PartInspection();
                inspection.register('single', catalog.entries, player);
                if (setup) {
                    player.clear(0, {mix: 0});
                    player.draw();
                    inspection.present('single');
                }
            };
            resetToSetup();
        }
        if (!formsOnly && !isRecordSource(source) && !player && !references.length && !partImages.size && !checkpointEvidence.length)
            throw new Error('JOB_VISUAL_UNAVAILABLE');
        if (signal.aborted)
            throw new Error('JOB_PRELOAD_CANCELLED');
        // Preloads can finish out of order. Restore the producer's declared display order.
        const order = [metadata.sourcePainting?.id, ...(metadata.manifest?.references.map(reference => reference.id) ?? [])];
        references.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        return {
            display, metadata, interview, parts, partImages, partPages, checkpointEvidence, references, assets, rigRoot,
            ...(planPicture ? {planPicture} : {}),
            get player() { return player; },
            get inspection() { return inspection; },
            setupPose: (setup = true) => resetToSetup(setup),
            dispose,
        };
    }
    catch (error) {
        dispose();
        throw error;
    }
}
