import { PNG } from 'pngjs';
import { checkpointEvidencePair } from './checkpoint-evidence-packet.ts';
import { checkpointEvidenceMetadata, readCheckpointEvidenceBytes } from './job-checkpoint-evidence.ts';
import type { JobErrorCode } from './job-contract.ts';
import { jobBody } from './job-api.ts';
import type { JobSession } from './job-session.ts';
import {
  assertRetainedSnapshotIntact, planTextMetadata, isRetainedRecordSource, loadRetainedJobReview,
  loadRetainedRecordRig, retainedRecordPainting, readPreviousDraftBytes, retainedRigDraftVerdict,
} from './job-source.ts';
import { checkedPath, interviewSetWithoutContext } from './interview-project.ts';
import { JobError } from './job-store.ts';
import { safeFile, packagePath, previousBuildFiles, type ReviewPackage } from './manifest.ts';
import { servePreviousBuildAsset, serveReference, assertReviewUnchanged } from './reference.ts';
import { preparePartsComment } from './parts-comment-crops.ts';
import { differencePixels, nativeDifferenceAlignment, type DifferenceRaster } from './parts-comparison.ts';
import {
  loadPartsView, partsReadRequest, partsViewJson, partsDifference, previousDraftDifference,
  decodeDifferencePng, servedImage, type PartsViewPackage,
} from './parts-view.ts';
import { dirname, extname, join, relative } from 'node:path';
import { headers, sealedHeaders, failure, cropFailureDiagnostic, errorStatus } from './job-front-responses.ts';

interface RetainedView {
    review: ReviewPackage | null;
    parts: PartsViewPackage | null;
}

/** The host reads only the committed retained snapshot and its sealed file inventory. */
export function retainedPublicationRoutes(session: JobSession) {
    const views = new Map<string, Promise<RetainedView>>();
    return async (jobId: string, publicationId: string, key: string, path: string, request: Request): Promise<Response> => {
        if (jobId !== session.jobId) return failure('JOB_UNKNOWN', 404);
        try {
            const crop = path === 'api/stage-parts/comment' && request.method === 'POST';
            if (crop) session.authorize('ui', request.headers.get('X-Review-Capability'));
            return await session.readPublicationResponse(publicationId, async retained => {
                const display = session.displayPublication(publicationId);
                // Retain history, but expose images only for this publication's questions: its declared picks subjects
                // or, with no subject (#1230), the option sets the record publication names.
                const selection = isRetainedRecordSource(retained) && retained.source.subject === 'option-set'
                    ? retained.source.selection : undefined;
                const sets = selection ? selection.sets ?? [selection] : [];
                const questions = retained.questions.map(question => ({...question,
                    images: [...retained.subjects.flatMap(subject => subject.kind === 'interview-picks' ? [subject] : []), ...sets]
                        .some(subject => subject.setId === question.set.id && subject.questionId === question.set.question)
                        ? question.images : [],
                }));
                if (key !== display.publication.instanceKey) return failure('JOB_DISPLAY_MISMATCH', 409);
                if (crop && session.status().publication?.publicationId !== publicationId)
                    return failure('JOB_ACT_SOURCE_STALE', 409);
                const json = (value: Record<string, unknown>) => {
                    const payload = path === 'api/review' ? planTextMetadata(retained, value) : value;
                    const body = JSON.stringify(payload);
                    return new Response(request.method === 'HEAD' ? null : body, {
                        headers: {...headers, 'Content-Type': 'application/json'},
                    });
                };
                const sealedFile = async (relativePath: string) => {
                    const seal = retained.seals.find(file => file.path === relativePath);
                    if (!seal) return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    let literal: string | undefined;
                    if (isRetainedRecordSource(retained)) {
                        try {literal = checkedPath(retained.snapshotRoot, relativePath);}
                        catch {return failure('JOB_SOURCE_UNRETAINABLE', 404);}
                    }
                    const file = await safeFile(retained.snapshotRoot, relativePath);
                    if (literal !== undefined && literal !== file)
                        return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    const cached = sealedHeaders(seal.sha256);
                    if (request.headers.get('if-none-match') === cached.ETag) return new Response(null, {status: 304, headers: cached});
                    return serveReference(request, file, seal.sha256, cached);
                };
                const previousBuild = isRetainedRecordSource(retained) ? undefined : retained.previousBuild;
                const reviewMetadata = (review: ReviewPackage | null) => json({
                    ...checkpointEvidenceMetadata(retained.snapshotRoot, retained.source.checkpointEvidence),
                    ...(isRetainedRecordSource(retained) ? {recordSource: retained.source} : {}),
                    sourceHash: retained.source.sourceHash,
                    assetsBase: display.routes.assetsBase,
                    ...(review ? {
                        manifest: previousBuild ? {...review.manifest, previousBuild} : review.manifest,
                        reviewedSource: review.reviewedSource,
                        initialAnimation: null,
                        setsHash: review.setsHash,
                        direction: review.direction && {...review.direction, ...(retained.source.selector?.kind==='post'?{postVersion:retained.source.selector.version}:{})},
                        scene: review.scene,
                        referenceHashes: review.referenceHashes,
                        sourcePainting: review.sourcePainting && {...review.sourcePainting, url: '/review-painting'},
                    } : {}),
                    feedbackCatalog: review?.feedbackCatalog ?? {slots: null},
                    capabilities: {playback: !!review?.manifest.model,
                        interview: questions.length > 0 || (retained.interview?.records.length ?? 0) > 0 ||
                            (retained.interview?.diagnostics.length ?? 0) > 0,
                        preRig: (retained.source.selector?.kind === 'draft' && !retainedRigDraftVerdict(retained)) ||
                            (retained.source.selector?.kind === 'current' && retained.source.selector.output === 'parts'), modeling: false, motion: false, feedback: true, audio: false},
                });
                const interviewMetadata = (rigPicture = false, painting?: NonNullable<ReturnType<typeof retainedRecordPainting>>) => {
                    const interview = isRetainedRecordSource(retained) ? undefined :
                        retained.interview !== undefined ? retained.interview : display.publication.interview;
                    // #1048: a record question image names its sealed `files` entry, so a pin binds to those bytes.
                    const sealed = isRetainedRecordSource(retained) ? retained.source.files : [];
                    return json({
                        questions: questions.map(question => ({...question,
                            ...(isRetainedRecordSource(retained) ? {} : {set: interviewSetWithoutContext(question.set)}),
                            ...(rigPicture && question.missingPicture === 'rig' ? {missingPicture: undefined} : {}),
                            images: (painting && question.missingPicture ? [painting] : question.images).map((image, index) => ({name: image.name,
                                url: `/api/interview/image/${question.ref.sha256}/${index}`,
                                ...(sealed.some(file => file.path === image.ref.path && file.sha256 === image.ref.sha256)
                                    ? {path: image.ref.path, sha256: image.ref.sha256} : {})})),
                        })),
                        ...(interview === undefined ? {} : {interview}),
                    });
                };
                const interview = /^api\/interview\/image\/([a-f0-9]{64})\/(0|[1-9]\d*)$/.exec(path);
                const interviewImage = (match: RegExpExecArray) => {
                    const image = retained.questions.find(question => question.ref.sha256 === match[1])?.images[Number(match[2])];
                    return image ? sealedFile(image.ref.path) : failure('JOB_SOURCE_UNRETAINABLE', 404);
                };
                const reviewAsset = (review: ReviewPackage | null) => {
                    if (!review) return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    const asset = packagePath(decodeURIComponent(path.slice('assets/'.length)));
                    const previous = previousBuild && previousBuildFiles(previousBuild).find(file => file.path === asset);
                    if (previous) return servePreviousBuildAsset(request, review.root, previous, sealedHeaders(previous.sha256));
                    if (!review.files.has(asset)) return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    return sealedFile(relative(retained.snapshotRoot, join(review.root, asset)).split('\\').join('/'));
                };
                const evidenceRoute = /^api\/checkpoint-evidence\/([A-Za-z0-9][A-Za-z0-9._-]*)\/(table|difference|tiles\/(0|[1-9]\d*))$/.exec(path);
                if (evidenceRoute) {
                    const packet = retained.source.checkpointEvidence?.find(item => item.checkpointId === evidenceRoute[1]);
                    if (evidenceRoute[2] === 'difference') {
                        const pair = packet && checkpointEvidencePair(packet);
                        if (!pair) return failure('CHECKPOINT_EVIDENCE_PAIR_INVALID', 404);
                        const decode = (tile: typeof pair.before) =>
                            decodeDifferencePng(readCheckpointEvidenceBytes(retained.snapshotRoot, tile, 8 * 1024 * 1024));
                        const before = decode(pair.before), after = decode(pair.after);
                        if (before.width !== after.width || before.height !== after.height)
                            return failure('PARTS_DIFFERENCE_ALIGNMENT', 409, undefined, nativeDifferenceAlignment);
                        const result = differencePixels(after, {x:0,y:0,w:after.width,h:after.height}, before, [], 0, false, 'previous-draft');
                        const png = new PNG({width: result.width, height: result.height});
                        png.data = Buffer.from(result.data);
                        return new Response(request.method === 'HEAD' ? null : new Uint8Array(PNG.sync.write(png)),
                            {headers: {...headers, 'Content-Type': 'image/png'}});
                    }
                    const isTable = evidenceRoute[2] === 'table';
                    const member = isTable ? packet?.table : packet?.tiles[Number(evidenceRoute[3])];
                    if (!member) return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    readCheckpointEvidenceBytes(retained.snapshotRoot, member, isTable ? 256 * 1024 : 8 * 1024 * 1024);
                    return await sealedFile(member.path);
                }
                const partsRead = partsReadRequest(path, 'api/stage-parts', 'canonical');
                const readParts = (read: NonNullable<ReturnType<typeof partsReadRequest>>, parts: PartsViewPackage,
                    previousDraft?: Parameters<typeof partsViewJson>[2]) => {
                    if (read.kind === 'metadata') return json({
                        ...partsViewJson(parts, {verdict: null, stale: null}, previousDraft),
                        sourceHash: retained.source.sourceHash, inspectionSourceHash: retained.source.sourceHash, readOnly: true,
                    });
                    const file = servedImage(parts, read.kind, read.index);
                    if (!file) return failure('JOB_SOURCE_UNRETAINABLE', 404);
                    return sealedFile(relative(retained.snapshotRoot, file).split('\\').join('/'));
                };
                if (isRetainedRecordSource(retained)) {
                    // #983: the declared plan picture is an exact sealed member; no other file is reachable here.
                    if (path === 'api/plan-picture') {
                        const picture = retained.source.subject === 'plan' ? retained.source.planPicture : undefined;
                        return picture ? await sealedFile(picture.path) : failure('JOB_SOURCE_UNRETAINABLE', 404);
                    }
                    // hasParts is projected only after validating the option's sealed draft closure.
                    const question = retained.questions.find(question => question.hasParts);
                    if (question && partsRead) {
                        let pending = views.get(publicationId);
                        if (!pending) {
                            pending = (async () => {
                                const context = (question.set as unknown as {context:{parts:{path:string;files:{path:string;sha256:string}[]}}}).context;
                                const root = join(retained.snapshotRoot, context.parts.path);
                                const parts = await loadPartsView(root);
                                for (const file of [...parts.files, ...parts.flagFiles]) {
                                    const path = relative(retained.snapshotRoot, file.abs).split('\\').join('/');
                                    if (!context.parts.files.some(bound => bound.path === path && bound.sha256 === file.sha256)) throw new JobError('JOB_SOURCE_UNRETAINABLE');
                                }
                                return {review:null, parts};
                            })();
                            views.set(publicationId, pending);
                        }
                        const {parts} = await pending;
                        if (!parts) throw new JobError('JOB_SOURCE_UNRETAINABLE');
                        return await readParts(partsRead, parts);
                    }
                    if (path === 'api/review' || path === 'api/interview' || path.startsWith('assets/') || interview) {
                        let review: ReviewPackage | null = null;
                        if (!question) {
                            let pending = views.get(publicationId);
                            if (!pending) {
                                pending = loadRetainedRecordRig(retained).then(review => ({review, parts: null}));
                                views.set(publicationId, pending);
                            }
                            ({review} = await pending);
                        }
                        if (path === 'api/review') return reviewMetadata(review);
                        if (path === 'api/interview' || interview) {
                            const fallback = !review && questions.find(item => item.missingPicture);
                            const painting = fallback ? retainedRecordPainting(retained) : null;
                            if (fallback && !painting && !interview)
                                return failure('JOB_SOURCE_UNRETAINABLE', 409);
                            if (interview) {
                                if (painting && fallback && interview[1] === fallback.ref.sha256 && interview[2] === '0')
                                    return await sealedFile(painting.ref.path);
                                return await interviewImage(interview);
                            }
                            return interviewMetadata(!!review, painting ?? undefined);
                        }
                        try {return await reviewAsset(review);}
                        catch {return failure('JOB_SOURCE_UNRETAINABLE', 404);}
                    }
                    return failure('JOB_REQUEST_INVALID', 404);
                }
                let pending = views.get(publicationId);
                if (!pending) {
                    pending = (async () => {
                        const review = await loadRetainedJobReview(retained, session.attestation().fingerprint);
                        const partsRoot = retained.source.parts
                            ? dirname(join(retained.snapshotRoot, retained.source.parts.manifest.path)) : null;
                        // Forward only retained producer files. Discovery never reads the live draft.
                        const retainedFile = (path: string) => retained.seals.some(file =>
                            file.path === relative(retained.snapshotRoot, path).split('\\').join('/')) ? path : undefined;
                        const rigRoot = review.handoff?.rig ?? partsRoot;
                        const parts = partsRoot ? await loadPartsView(partsRoot, {
                            rig: rigRoot ? retainedFile(join(rigRoot, 'rig.json')) : undefined,
                            meshReport: rigRoot ? retainedFile(join(rigRoot, 'mesh_report.json')) : undefined,
                            // The original SVG stays a sealed Review reference; Parts' optional
                            // native-pixel comparison accepts PNG bytes, not vector artwork.
                            painting: review.handoff?.source && extname(review.handoff.source).toLowerCase() !== '.svg'
                                ? retainedFile(review.handoff.source) : undefined,
                            paintingRoot: retained.snapshotRoot,
                        }) : null;
                        if (parts) {
                            if (parts.items.length !== retained.partIds.length || parts.items.some(item => !retained.partIds.includes(item.name))) {
                                throw new JobError('JOB_SOURCE_MISMATCH');
                            }
                            for (const file of [...parts.files, ...parts.flagFiles]) {
                                const path = relative(retained.snapshotRoot, file.abs).split('\\').join('/');
                                if (!retained.seals.some(seal => seal.path === path && seal.sha256 === file.sha256)) {
                                    throw new JobError('JOB_SOURCE_UNRETAINABLE');
                                }
                            }
                        }
                        return {review, parts};
                    })();
                    views.set(publicationId, pending);
                }
                const {review, parts} = await pending;
                if (!review) throw new JobError('JOB_SOURCE_MISMATCH');
                await assertReviewUnchanged(review);
                if (retained.checkpointEvidencePackageHash !== undefined && retained.checkpointEvidencePackageHash !== review.sourceHash) {
                    throw new JobError('JOB_SOURCE_MISMATCH');
                }
                if (path === 'api/review') return reviewMetadata(review);
                if (path === 'api/interview') return interviewMetadata();
                if (interview) return await interviewImage(interview);
                if (crop) {
                    if (!parts) return failure('JOB_SOURCE_UNRETAINABLE', 409);
                    const raw = await jobBody(request);
                    if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
                        (raw as {sourceHash?: unknown}).sourceHash !== retained.source.sourceHash)
                        return failure('JOB_ACT_SOURCE_STALE', 409);
                    // Preserve the exact displayed job identity through native evidence validation.
                    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals);
                    let comment;
                    try {
                        comment = await preparePartsComment(parts, raw, false, {
                            sourceHash: retained.source.sourceHash, previousDraft: retained.source.previousDraft,
                        });
                    } catch (error) {
                        if (error instanceof JobError ||
                            error instanceof Error && error.message.startsWith('PARTS_COMMENT_STALE_SOURCE:')) throw error;
                        return failure('JOB_SOURCE_MISMATCH', 409, cropFailureDiagnostic(error, raw));
                    }
                    assertRetainedSnapshotIntact(retained.snapshotRoot, retained.seals);
                    if (session.status().publication?.publicationId !== publicationId)
                        return failure('JOB_ACT_SOURCE_STALE', 409);
                    return json({comment});
                }
                if (partsRead) {
                    if (parts) return await readParts(partsRead, parts, retained.source.previousDraft?.draft);
                    if (partsRead.kind === 'metadata') return failure('JOB_SOURCE_UNRETAINABLE', 409);
                }
                const difference=/^api\/stage-parts\/difference\/(0|[1-9]\d*)$/.exec(path);
                if(difference&&parts){
                    const query=new URL(request.url).searchParams,threshold=query.get('threshold'),footprints=query.get('footprints');
                    const operand=query.get('operand');
                    if(!threshold||!/^\d{1,3}$/.test(threshold)||!['true','false'].includes(footprints??''))return failure('JOB_REQUEST_INVALID',400);
                    // The existing route's 0 address plus this operand names the whole canvas.
                    if(operand!==null&&(operand!=='previous-draft'||difference[1]!=='0'||footprints!=='false'||query.size!==3))
                        return failure('JOB_REQUEST_INVALID',400);
                    try {
                        const previous=operand==='previous-draft'?retained.source.previousDraft:undefined;
                        if(operand!==null&&!previous)return failure('PARTS_DIFFERENCE_UNAVAILABLE',400);
                        const responseHeaders:Record<string,string>={...headers,'Content-Type':'image/png'};
                        let raster:DifferenceRaster;
                        if(previous){
                            raster=previousDraftDifference(parts,readPreviousDraftBytes(retained.snapshotRoot,previous.composites.current,'current'),
                                readPreviousDraftBytes(retained.snapshotRoot,previous.composites.previous,'previous'),Number(threshold));
                        }else{
                            const painting=await partsDifference(parts,Number(difference[1]),Number(threshold),footprints==='true');
                            raster=painting;
                            responseHeaders['X-Difference-Count']=String(painting.count);
                            responseHeaders['X-Difference-Covered']=String(painting.covered);
                            responseHeaders['X-Difference-Compared']=String(painting.compared);
                        }
                        const png=new PNG({width:raster.width,height:raster.height});png.data=Buffer.from(raster.data);
                        return new Response(request.method==='HEAD'?null:new Uint8Array(PNG.sync.write(png)),{headers:responseHeaders});
                    } catch (error) {
                        const code = error instanceof Error ? /^(PARTS_DIFFERENCE_UNAVAILABLE|PARTS_DIFFERENCE_PNG):/.exec(error.message)?.[1] : undefined;
                        if (code) return failure(code, 400);
                        throw error;
                    }
                }
                if (path === 'review-painting' && review.sourcePainting && review.handoff?.source) {
                    return await sealedFile(relative(retained.snapshotRoot, review.handoff.source).split('\\').join('/'));
                }
                if (path.startsWith('assets/')) return await reviewAsset(review);
                return failure('JOB_REQUEST_INVALID', 404);
            });
        } catch (error) {
            const code = error instanceof JobError ? error.code :
                error instanceof Error && error.message.startsWith('PARTS_COMMENT_STALE_SOURCE:')
                    ? 'PARTS_COMMENT_STALE_SOURCE' : 'JOB_SOURCE_MISMATCH';
            const message = error instanceof JobError && (error.code === 'JOB_PREVIOUS_BUILD_INVALID' || /^(CHECKPOINT_EVIDENCE|PLAN_TEXT)_[A-Z_]+$/.test(error.message) ||
                /^PREVIOUS_DRAFT_[A-Z_]+(?: |$)/.test(error.message) ||
                error.code === 'JOB_SOURCE_UNRETAINABLE' && error.message.startsWith('snapshot reload '))
                ? error.message : undefined;
            return failure(code, errorStatus[code as JobErrorCode] ?? 409, undefined, message);
        }
    };
}
