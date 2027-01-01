import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en';
import it from './locales/it';

const LANGUAGE_KEY = 'mc.language';
// The *.check.ts files run in Bun.
const inBrowser = typeof document !== 'undefined';

export type Language = 'it' | 'en';

/** What the user picked in the settings; 'system' stores nothing. */
export type LanguageChoice = 'system' | Language;

export function languageChoice(): LanguageChoice {
  const stored = inBrowser ? localStorage.getItem(LANGUAGE_KEY) : null;
  return stored === 'it' || stored === 'en' ? stored : 'system';
}

/** The first of the system's languages that the app speaks, else English. */
function systemLanguage(): Language {
  const found = navigator.languages.find((tag) => /^(it|en)/i.test(tag));
  return found?.toLowerCase().startsWith('it') ? 'it' : 'en';
}

const resolve = (choice: LanguageChoice): Language => (choice === 'system' ? systemLanguage() : choice);

if (inBrowser) i18n.on('languageChanged', (language) => document.documentElement.setAttribute('lang', language));

void i18n.use(initReactI18next).init({
  resources: { it, en },
  lng: inBrowser ? resolve(languageChoice()) : 'it',
  fallbackLng: 'it',
  defaultNS: false,
  // The texts are bundled: ready before the first render.
  initAsync: false,
  // React escapes what it shows.
  interpolation: { escapeValue: false },
});

export const currentLanguage = () => i18n.language as Language;

export function setLanguage(choice: LanguageChoice) {
  if (choice === 'system') localStorage.removeItem(LANGUAGE_KEY);
  else localStorage.setItem(LANGUAGE_KEY, choice);
  void i18n.changeLanguage(resolve(choice));
}

export { i18n };
