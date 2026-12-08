import i18next from 'i18next';

/** Languages offered in Settings. `native` is the name shown in the picker. */
export const LANGUAGES = [
  { code: 'en', native: 'English', dir: 'ltr' },
  { code: 'ar', native: 'العربية', dir: 'rtl' },
  { code: 'ur', native: 'اردو', dir: 'rtl' },
  { code: 'hi', native: 'हिन्दी', dir: 'ltr' },
  { code: 'fr', native: 'Français', dir: 'ltr' },
  { code: 'es', native: 'Español', dir: 'ltr' },
] as const;

export type Language = (typeof LANGUAGES)[number]['code'];

export const isLanguage = (v: unknown): v is Language => LANGUAGES.some((l) => l.code === v);
export const dirOf = (lang: Language): 'ltr' | 'rtl' => LANGUAGES.find((l) => l.code === lang)?.dir ?? 'ltr';

const KEY = 'fx-lang';

// The account preference (server) is the source of truth. A copy is kept in this browser
// only so the first paint after a reload is already in that language and direction.
// Storage can be blocked (private windows), so every access is guarded.
function stored(): Language | null {
  try {
    // eslint-disable-next-line no-restricted-globals -- only the language choice, never mailbox data
    const v = localStorage.getItem(KEY);
    return isLanguage(v) ? v : null;
  } catch {
    return null;
  }
}

function applyToDocument(lang: Language) {
  const root = document.documentElement;
  root.lang = lang;
  root.dir = dirOf(lang);
}

/** Call once before the first render so the page does not flash left-to-right English. */
export function applyInitialLanguage() {
  const lang = stored();
  if (lang) {
    applyToDocument(lang);
    void i18next.changeLanguage(lang);
  }
}

/** Switches the interface language and text direction in place; no reload needed. */
export function applyLanguage(lang: Language) {
  applyToDocument(lang);
  void i18next.changeLanguage(lang);
  try {
    // eslint-disable-next-line no-restricted-globals -- only the language choice, never mailbox data
    localStorage.setItem(KEY, lang);
  } catch {
    /* storage blocked: the account preference still applies after sign-in */
  }
}

/** BCP 47 locale for date and number formatting in the current language. */
export const currentLocale = (): string => i18next.language || 'en';
