import {JOB_PLAN_TEXT_FIELDS, type ActV3, type DisplayPublicationV3, type JobPlanTextProjection, type JobResult, type PendingAskV3, type SourceV3, type UISubmissionV3} from '../src/job-contract.ts';
import type {JobPreparedInspection} from './job-session-inspection.ts';
import {assertJobAskSource} from './job-session-source.ts';
import type {JobWindowAccess} from './job-session-transport.ts';
import type {JobWindowAsk, JobWindowState} from './job-session-window.ts';
import {labelledControl} from './view-controls.ts';

/** Build pending form dependencies off-stage. A failure rejects the candidate before it is displayed. */
export function prepareJobForms<Form>(
    display: DisplayPublicationV3,
    asks: readonly PendingAskV3[],
    prepare: (ask: PendingAskV3) => Form,
): Map<string, Form> {
    const prepared = new Map<string, Form>();
    for (const ask of asks) {
        if (ask.publicationId !== display.publication.publicationId || ask.status !== 'pending') continue;
        assertJobAskSource(ask, display);
        prepared.set(ask.askId, prepare(ask));
    }
    return prepared;
}

export type JobForm = {
    form: HTMLFormElement & {commentWords?:()=>string};
    fieldset: HTMLFieldSetElement;
    read: () => UISubmissionV3['value'];
    submissionId: string;
    dirty: boolean;
    submitting: boolean;
    dispose?():void;
};

type JobFormNode = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, key?: string) => HTMLElementTagNameMap[Tag];

/** Existing form and inspection helpers, without a workspace mount. */
export function createJobFormHelpers(node: JobFormNode, t: typeof import('./i18n.ts').t) {
    function inputLabel(key: string, input: HTMLElement): HTMLElement {
        return labelledControl(node('span', key), input);
    }
    function selectValues(values: readonly string[], labels: readonly string[]): HTMLSelectElement {
        const select = node('select');
        values.forEach((value, index) => {
            const option = node('option', labels[index]);
            option.value = value;
            select.append(option);
        });
        return select;
    }
    function imageGallery(images: readonly {name: string; sha256: string; element?: HTMLImageElement;
        role?: string; duplicate?: boolean}[], titleOnly = false, native = false): HTMLElement {
        const gallery = node('section');
        gallery.style.display = 'grid';
        gallery.style.gridAutoFlow = 'column';
        gallery.style.gridAutoColumns = 'minmax(180px, 1fr)';
        gallery.style.gap = '16px';
        gallery.style.overflow = 'auto';
        gallery.style.minHeight = '0';
        gallery.style.flex = '1';
        if(native){gallery.style.gridAutoColumns='max-content';gallery.style.overflow='visible';gallery.style.width='max-content';gallery.style.color='var(--rv-stage-fg)';}
        for (const image of images) {
            const element = image.element;
            if (!element) throw new Error('JOB_VISUAL_UNAVAILABLE');
            const figure = node('figure');
            figure.style.margin = '0';
            figure.style.minWidth = '0';
            figure.dataset.imageName = image.name;
            const name = node('h3');
            name.textContent = image.name;
            name.setAttribute('translate', 'no');
            name.style.overflowWrap = 'anywhere';
            const role = image.role ? node('p', 'job.imageRole.' + image.role) : node('p');
            const hash = node('code');
            hash.className = 'job-source';
            hash.style.display = 'block';
            hash.style.overflowWrap = 'anywhere';
            if (titleOnly || native) hash.title = image.sha256;
            else hash.textContent = image.sha256;
            element.style.width = '100%';
            element.style.height = 'auto';
            element.style.maxHeight = '70vh';
            element.style.objectFit = 'contain';
            if(native){element.style.width=element.naturalWidth+'px';element.style.maxHeight='none';figure.style.width=element.naturalWidth+'px';}
            if(native){figure.title=image.sha256;figure.append(name,element);}else figure.append(name, role, element, hash);
            if (image.duplicate)
                figure.append(node('p', 'job.identicalImages'));
            gallery.append(figure);
        }
        return gallery;
    }
    function planStepText(element: HTMLElement, step: NonNullable<SourceV3['plan']>['steps'][number],
        projection: JobPlanTextProjection | undefined): void {
        const row = projection?.status === 'projected' ? projection.steps.find(row => row.id === step.id && row.hash === step.hash) : undefined;
        const key = row?.does === undefined ? 'job.plan.field.' + (row?.issues.find(issue => issue.field === 'does')?.reason ?? 'absent') : undefined;
        // Producer identities stay raw; absence keys still follow the job form's own language binding.
        element.setAttribute('translate', 'no');
        if (key) element.dataset.jobText = key;
        else delete element.dataset.jobText;
        element.textContent = key ? t(key) : row!.does!;
    }
    function planTextList(plan: NonNullable<SourceV3['plan']>, projection: JobPlanTextProjection | undefined,
        selectedId?: string): HTMLElement {
        const section = node('section');
        section.className = 'job-plan-text';
        if (!projection || projection.status === 'unavailable') {
            section.append(node('p', 'job.plan.noText'));
            if (projection) section.append(node('p', projection.reason));
        }
        const list = node('ol');
        list.className = 'job-plan-steps';
        for (const step of plan.steps) {
            if (selectedId !== undefined && step.id !== selectedId) continue;
            const item = node('li');
            item.dataset.jobPlanStep = step.id;
            const details = node('details');
            details.open = true;
            const title = node('summary');
            planStepText(title, step, projection);
            title.title = step.id + ' · ' + step.hash;
            details.append(title);
            const row = projection?.status === 'projected' ? projection.steps.find(row => row.id === step.id && row.hash === step.hash) : undefined;
            if (row) {
                const fields = node('dl');
                for (const field of JOB_PLAN_TEXT_FIELDS) {
                    if (field === 'does') continue;
                    const term = node('dt', 'job.plan.' + field);
                    const value = node('dd');
                    value.dataset.jobPlanField = field;
                    const issue = row.issues.find(issue => issue.field === field);
                    if (issue) value.append(node('span', 'job.plan.field.' + issue.reason));
                    else if (field === 'rests_on') {
                        const rests = node('ul'), questions = projection?.status === 'projected' ? projection.questions : undefined;
                        for (const text of row.rests_on!) {
                            const question = questions && Object.hasOwn(questions, text) ? questions[text] : undefined;
                            const dependency = question === undefined ? plan.steps.find(step => step.id === text) : undefined;
                            const labels = typeof question === 'string' || question === undefined ? [question] : question;
                            for (const label of labels) {
                                const rest = node('li', label === '' ? 'job.plan.field.absent' : undefined);
                                if (dependency) planStepText(rest, dependency, projection);
                                else {
                                    if (label !== '') rest.textContent = label ?? text;
                                    rest.setAttribute('translate', 'no');
                                }
                                if (label !== undefined || dependency) rest.title = text;
                                rests.append(rest);
                            }
                        }
                        value.append(rests);
                    } else {value.textContent = row[field]!; value.setAttribute('translate', 'no');}
                    fields.append(term, value);
                }
                details.append(fields);
            }
            item.append(details); list.append(item);
        }
        list.addEventListener('keydown', event => {
            const key = event as KeyboardEvent;
            if (!['ArrowUp', 'ArrowDown'].includes(key.key) || !(key.target instanceof HTMLElement) || key.target.tagName !== 'SUMMARY') return;
            const summaries = [...list.querySelectorAll<HTMLElement>('summary')];
            const index = summaries.indexOf(key.target);
            const next = summaries[index + (key.key === 'ArrowDown' ? 1 : -1)];
            if (next) {key.preventDefault(); next.focus();}
        });
        section.append(list);
        return section;
    }
    return {inputLabel, selectValues, imageGallery, planTextList, planStepText};
}

/** The answer builder owns no page shell, transport or draft collection. */
export interface JobFormDependencies {
    node: JobFormNode;
    translate: typeof import('./i18n.ts').t;
    helpers: ReturnType<typeof createJobFormHelpers> & {
        assertJobAskSource: typeof assertJobAskSource;
    };
    draftStorage(): Pick<Storage, 'getItem'>;
    localDraftKey(display: DisplayPublicationV3): string;
    saveDraft(): void;
    window: {
        state(): Pick<JobWindowState, 'receipt' | 'preparing' | 'closed' | 'generation' | 'pending'>;
        submit(input: UISubmissionV3): Promise<JobResult<ActV3>>;
    };
    access: Pick<JobWindowAccess, 'capability'>;
    pageId: string;
}

/** Build the existing answer form with explicit host dependencies. */
    function formFor(ask: JobWindowAsk, prepared: JobPreparedInspection, deps: JobFormDependencies): JobForm {
        const {helpers: {assertJobAskSource}} = deps;
        if (ask.publicationId !== prepared.display.publication.publicationId)
            throw new Error('JOB_DISPLAY_MISMATCH');
        assertJobAskSource(ask, prepared.display);
        throw new Error('JOB_ACT_KIND_DISABLED');
    }
export {formFor};

// Keep the form dependencies available through the existing preparation seam as well as named exports.
prepareJobForms.formFor = formFor;
prepareJobForms.helpers = createJobFormHelpers;

/** The original source-bound draft storage, shared by the legacy and single-screen hosts. */
export function jobSourceDraftId(source: SourceV3): string {
    if ('record' in source)
        return source.subject === 'option-set' ? source.selection.questionId + ':' + source.selection.setId : 'plan';
    if (source.selector?.kind === 'draft')
        return source.selector.id;
    if (source.selector?.kind === 'rig')
        return source.package.id + ':rig:' + source.selector.version;
    if (source.selector?.kind === 'post')
        return source.package.id + ':post:' + source.selector.version + ':' + source.selector.rigVersion;
    if (source.selector?.kind === 'current')
        return source.package.id + ':current:' + source.selector.output + ':' + source.selector.record;
    return source.package.id;
}

export function createJobFormDrafts(options:{jobId:string;current():JobPreparedInspection|null;forms():ReadonlyMap<string,JobForm>;storage():Pick<Storage,'setItem'>}) {
    function localDraftKey(display: DisplayPublicationV3): string {
        return 'rig-review-job-draft/1:' + options.jobId + ':' + jobSourceDraftId(display.publication.source) + ':' + display.publication.source.sourceHash;
    }
    function saveDraft(): void {
        const current=options.current(),forms=options.forms();
        if (!current)
            return;
        try {
            options.storage().setItem(localDraftKey(current.display), JSON.stringify({
                publicationId: current.display.publication.publicationId,
                sourceHash: current.display.publication.source.sourceHash,
                source: current.display.publication.source,
                label: current.display.publication.label,
                forms: [...forms].filter(([, item]) => item.dirty).map(([askId, item]) => ({
                    askId, value: item.read(),
                    controls: [...item.form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input[name],textarea[name],select[name]')]
                        .filter(input=>!(input instanceof HTMLInputElement&&input.type==='radio')||input.checked)
                        .map(input => ({ name: input.name, value: input.value })),
                })),
            }));
        }
        catch { /* The in-memory retained draft remains source-bound. */ }
    }
    return {localDraftKey,saveDraft};
}
prepareJobForms.drafts=createJobFormDrafts;
