import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en';
import it from './locales/it';

const LANGUAGE_KEY = 'mc.language';
// The *.check.ts files run in Bun.
const inBrowser = typeof document !== 'undefined';

export type Language = 'it' | 'en';

// ponytail: Italian unless chosen otherwise, and no choice in the settings, until
// every slice is translated (docs/i18n.md); then the system's language decides.
const storedLanguage = (): Language => (inBrowser && localStorage.getItem(LANGUAGE_KEY) === 'en' ? 'en' : 'it');

if (inBrowser) i18n.on('languageChanged', (language) => document.documentElement.setAttribute('lang', language));

void i18n.use(initReactI18next).init({
  resources: { it, en },
  lng: storedLanguage(),
  fallbackLng: 'it',
  defaultNS: false,
  // The texts are bundled: ready before the first render.
  initAsync: false,
  // React escapes what it shows.
  interpolation: { escapeValue: false },
});

export const currentLanguage = () => i18n.language as Language;

export function setLanguage(language: Language) {
  localStorage.setItem(LANGUAGE_KEY, language);
  void i18n.changeLanguage(language);
}

export { i18n };
