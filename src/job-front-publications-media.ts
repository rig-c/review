import { interviewSetWithoutContext } from './interview-project.ts';
import { optionSetRefs } from './job-api.ts';
import type { JobInterviewDiagnostics } from './job-contract.ts';
import { failure } from './job-front-responses.ts';
import { isRetainedRecordSource, retainedRecordPainting, type JobRetainedSourceV3 } from './job-source.ts';

export function publicationMember<T>(items: readonly T[] | undefined, index: number): T | undefined {
    return items && Number.isSafeInteger(index) && index >= 0 && index < items.length && Object.hasOwn(items, index)
        ? items[index] : undefined;
}

/** Metadata and direct reads must address the same images, including each question's fallback painting. */
export function interviewResponse(
    retained: JobRetainedSourceV3, publishedInterview: JobInterviewDiagnostics | null | undefined,
    rigPicture: boolean, match: RegExpExecArray | null,
    json: (value: Record<string, unknown>) => Response, sealedFile: (path: string) => Promise<Response>,
) {
    // Retain history, but expose images only for declared picks or named option sets (#1230).
    const selection = isRetainedRecordSource(retained) && retained.source.subject === 'option-set'
        ? retained.source.selection : undefined;
    const subjects = [
        ...retained.subjects.flatMap(subject => subject.kind === 'interview-picks' ? [subject] : []),
        ...selection ? optionSetRefs(selection) : [],
    ];
    const questions = retained.questions.map(question => {
        const published = subjects.some(subject => subject.setId === question.set.id && subject.questionId === question.set.question);
        return published ? question : {...question, images: [], missingPicture: undefined};
    });
    const fallback = isRetainedRecordSource(retained) && !rigPicture && questions.some(item => item.missingPicture);
    const painting = fallback ? retainedRecordPainting(retained) : null;
    const images = (question: typeof questions[number]) =>
        painting && question.missingPicture ? [painting] : question.images;
    if (match) {
        const question = questions.find(item => item.ref.sha256 === match[1]);
        const image = question && publicationMember(images(question), Number(match[2]));
        return image ? sealedFile(image.ref.path) : failure('JOB_SOURCE_UNRETAINABLE', 404);
    }
    if (fallback && !painting) return failure('JOB_SOURCE_UNRETAINABLE', 409);
    const interview = isRetainedRecordSource(retained) ? undefined :
        retained.interview !== undefined ? retained.interview : publishedInterview;
    // #1048: a record question image names its sealed files entry so a pin binds to those bytes.
    const sealed = isRetainedRecordSource(retained) ? retained.source.files : [];
    return json({
        questions: questions.map(question => ({...question,
            ...(isRetainedRecordSource(retained) ? {} : {set: interviewSetWithoutContext(question.set)}),
            ...(rigPicture && question.missingPicture === 'rig' ? {missingPicture: undefined} : {}),
            images: images(question).map((image, index) => ({name: image.name,
                url: `/api/interview/image/${question.ref.sha256}/${index}`,
                ...(sealed.some(file => file.path === image.ref.path && file.sha256 === image.ref.sha256)
                    ? {path: image.ref.path, sha256: image.ref.sha256} : {})})),
        })),
        ...(interview === undefined ? {} : {interview}),
    });
}
