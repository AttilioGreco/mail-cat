import 'i18next';
import type it from './locales/it';

// Italian is the reference: a key that is not in its files does not compile.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: false;
    resources: typeof it;
  }
}
