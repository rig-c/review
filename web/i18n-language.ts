import type { WorkspaceLanguage } from './workspace-preferences.ts';

export type ResolvedLanguage = 'en' | 'ko';

export interface NavigatorLanguageLike {
  readonly languages?: readonly string[];
  readonly language?: string;
}

export function resolveLanguage(
  preference: WorkspaceLanguage = 'system',
  nav?: NavigatorLanguageLike | null
): ResolvedLanguage {
  if (preference === 'en' || preference === 'ko') return preference;
  const source = nav === undefined ? (typeof navigator !== 'undefined' ? navigator : null) : nav;
  if (!source) return 'en';
  let tag = '';
  if (Array.isArray(source.languages)) {
    for (const entry of source.languages) {
      if (typeof entry === 'string' && entry.trim()) {
        tag = entry.trim().toLowerCase();
        break;
      }
    }
  }
  if (!tag && typeof source.language === 'string') {
    tag = source.language.trim().toLowerCase();
  }
  return tag === 'ko' || tag.startsWith('ko-') || tag.startsWith('ko_') ? 'ko' : 'en';
}

/** A link's `?lang=`: en and ko force the page, anything else is no opinion. */
export function languageFromSearch(search: string): ResolvedLanguage | null {
  const value = new URLSearchParams(search).get('lang');
  return value === 'en' || value === 'ko' ? value : null;
}

let linkLanguage: ResolvedLanguage | null = typeof location !== 'undefined' ? languageFromSearch(location.search) : null;
let currentPreference: WorkspaceLanguage = 'system';
export let currentLanguage: ResolvedLanguage = resolveLanguage(linkLanguage ?? 'system');

export function getLanguage(): ResolvedLanguage {
  return currentLanguage;
}

export function getLanguagePreference(): WorkspaceLanguage {
  return currentPreference;
}

/** The language a link forces, never stored, so a shared link cannot change a reader's saved choice. */
export function getLinkLanguage(): ResolvedLanguage | null {
  return linkLanguage;
}

/** A pick in the settings menu outranks the link for the rest of the page. */
export function setLinkLanguage(language: ResolvedLanguage | null): void {
  linkLanguage = language;
}

export function syncDocumentLanguage(doc?: Document | null): void {
  const target = doc === undefined ? (typeof document !== 'undefined' ? document : null) : doc;
  if (target?.documentElement) {
    target.documentElement.lang = currentLanguage;
  }
}

export function updateLanguage(
  preference: WorkspaceLanguage,
  nav?: NavigatorLanguageLike | null
): ResolvedLanguage {
  currentPreference = preference;
  const resolved = resolveLanguage(linkLanguage ?? preference, nav);
  currentLanguage = resolved;
  syncDocumentLanguage();
  return resolved;
}
