import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2 } from 'lucide-react';
import { useSessionStore } from '@/entities/session';
import { useComposeStore, type ComposeRequest } from '../model/compose-store';
import { usePrepareCompose } from '../model/compose-api';
import { Composer } from './Composer';
import { useTranslation } from 'react-i18next';

/**
 * Keeps the message being written alive wherever the user goes: it is rendered
 * once into an element of its own, which moves to the ComposeSlot on screen.
 * Mounted above every page.
 */
export function ComposeHost() {
  const { request, slot, takesFocus, inPane, putAside } = useComposeStore();
  const [element] = useState(() => {
    const div = document.createElement('div');
    div.className = 'flex h-full min-h-0 flex-col';
    return div;
  });

  useLayoutEffect(() => {
    slot?.append(element);
  }, [slot, element]);

  // Moving an element drops its focus.
  useEffect(() => {
    if (!slot || !takesFocus) return;
    element.querySelector<HTMLElement>('[contenteditable=true]')?.focus();
  }, [slot, takesFocus, element]);

  // Choosing a mail, also the one already open, is asking to read it. Rows
  // that go on their own leave nothing selected, and nothing is put aside.
  useEffect(() => useSessionStore.subscribe((now, before) => {
    const chosen = now.conversationMode
      ? now.selectedThreadMessageId && now.selectedThreadIds !== before.selectedThreadIds
      : now.selectedMessageId && now.selectedMessageIds !== before.selectedMessageIds;
    if (chosen) putAside();
  }), [putAside]);

  // Writing takes the place of a multi-selection. Left there, it would change
  // when its rows do, as when a draft is saved, and look like a choice.
  useEffect(() => {
    const session = useSessionStore.getState();
    if (!inPane) return;
    if (session.selectedThreadIds.length > 0) session.selectThread(null);
    else if (session.selectedMessageIds.length > 0) session.selectMessage(null);
  }, [inPane]);

  return createPortal(
    request && (
      <div className="contents" onKeyDown={keepKeys}>
        <ComposeSession key={request.id} request={request} />
      </div>
    ),
    element,
  );
}

/** The mail actions have keys that mean something else to who is writing
 *  (Backspace archives, Ctrl+R answers): none of them leaves the composer, its
 *  menus included. */
function keepKeys(e: React.KeyboardEvent) {
  if (e.key !== 'Escape' && !/^F\d/.test(e.key)) e.stopPropagation();
}

function ComposeSession({ request }: { request: ComposeRequest }) {
  const { t } = useTranslation(['compose-message', 'common']);
  const { data, error } = usePrepareCompose(request);
  const { next, closeCompose } = useComposeStore();

  // Nothing written yet: nothing to save before making room.
  useEffect(() => {
    if (next && !data) closeCompose();
  }, [next, data, closeCompose]);

  // The keys pressed meanwhile are not for the list.
  const waiting = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (useComposeStore.getState().takesFocus) waiting.current?.focus();
  }, []);

  if (data) return <Composer dto={data} request={request} />;
  return (
    <div ref={waiting} tabIndex={-1} className="outline-none flex flex-1 flex-col items-center justify-center gap-3 px-6 text-sm text-muted-foreground">
      {error ? (
        <>
          <span className="text-destructive">{t('prepareFailed', { error: String(error) })}</span>
          <button type="button" onClick={closeCompose} className="text-accent hover:underline">{t('common:close')}</button>
        </>
      ) : (
        <span className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> {t('preparing')}</span>
      )}
    </div>
  );
}
