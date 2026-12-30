import {enCatalog} from './catalog-en.ts';
import {koCatalog} from './catalog-ko.ts';
import {t} from './i18n.ts';

/** Imported runtimes may throw arbitrary prose. Only registered refusal copy reaches the window. */
export function jobWindowRefusal(error: unknown, fallback = 'JOB_WINDOW_FAILED'): string {
    const message = error instanceof Error ? error.message : error;
    if (typeof message === 'string' &&
        Object.hasOwn(enCatalog, message) && Object.hasOwn(koCatalog, message)) {
        return t(message);
    }
    console.error('[job-window]', fallback, error);
    return t(fallback);
}
/** Submission copy and its diagnostic title share the existing catalog refusal registry. */
export function jobSubmissionRefusal(error: unknown): {code: string; text: string; title: string} {
    const message = error instanceof Error ? error.message : error;
    const code = typeof message === 'string' && /^JOB_[A-Z_]+$/.test(message) ? message : 'JOB_ACT_INVALID';
    const key = code === 'JOB_ACT_NOTHING_TO_SUBMIT' ? 'No comments yet.' : 'job.submit.' + code;
    const reason = Object.hasOwn(enCatalog, key) && Object.hasOwn(koCatalog, key) ? key : 'job.submit.refused';
    const origin = error instanceof Error && typeof error.cause === 'string' ? error.cause : 'client: submission';
    const title = code + ' · ' + origin;
    if (code === 'JOB_BODY_LIMIT' || reason === 'job.submit.refused') console.warn(title);
    return {code, title, text: t('Review was not submitted: {0}', [t(reason)])};
}
