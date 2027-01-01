import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useTranslation } from 'react-i18next';

const RETRY_MS = 5_000;
/** Enough for a server that is still starting; one too old to know the command is left alone. */
const ATTEMPTS = 12;

/** The server writes notifications and errors: it follows the language of the window. */
export function useServerLanguage() {
  const { i18n } = useTranslation();
  const language = i18n.language;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const send = (attempt: number) => {
      invoke('set_language', { language }).catch((error: unknown) => {
        if (stopped) return;
        if (attempt < ATTEMPTS) timer = setTimeout(() => send(attempt + 1), RETRY_MS);
        else console.warn('the server did not take the language', error);
      });
    };
    send(1);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [language]);
}
