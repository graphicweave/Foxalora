import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';

// Every locale file is bundled statically: six small languages, no loading state,
// no flash of untranslated text. Path shape: ./locales/<language>/<namespace>.json
const files = import.meta.glob('./locales/*/*.json', { eager: true }) as Record<string, { default: Record<string, unknown> }>;

const resources: Record<string, Record<string, Record<string, unknown>>> = {};
for (const [path, mod] of Object.entries(files)) {
  const m = /\.\/locales\/([^/]+)\/([^/]+)\.json$/.exec(path);
  if (!m) continue;
  (resources[m[1]] ??= {})[m[2]] = mod.default;
}

void i18next.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  interpolation: { escapeValue: false }, // React already escapes rendered text
  returnEmptyString: false,
});

export default i18next;
