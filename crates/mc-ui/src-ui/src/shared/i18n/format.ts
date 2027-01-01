import { enGB, it } from 'date-fns/locale';
import { currentLanguage } from './i18n';

// ponytail: English follows British habits (24 hours, day before month, weeks from
// Monday), as the rest of the app does; add regions when someone asks for them.
const LOCALES = {
  it: { intl: 'it-IT', dateFns: it },
  en: { intl: 'en-GB', dateFns: enGB },
};

/** For `Intl` and the `toLocale…` methods. */
export const intlLocale = () => LOCALES[currentLanguage()].intl;

/** For `date-fns` and the day picker. */
export const dateFnsLocale = () => LOCALES[currentLanguage()].dateFns;

export const formatNumber = (value: number, options?: Intl.NumberFormatOptions) =>
  value.toLocaleString(intlLocale(), options);
