import { Mail } from 'lucide-react';
import { useSessionStore } from '@/entities/session';
import { ComposeSlot, useComposeStore } from '@/features/compose-message';
import { useSearchStore } from '@/features/search-messages';
import { Reader } from './Reader';

export function MessagePane() {
  const { conversationMode, ...session } = useSessionStore();
  const searchQuery = useSearchStore((s) => s.searchQuery);
  const openId = conversationMode ? session.selectedThreadMessageId : session.selectedMessageId;
  const selected = (conversationMode ? session.selectedThreadIds : session.selectedMessageIds).length;

  const composing = useComposeStore((s) => s.request !== null && s.inPane);

  if (composing) return <ComposeSlot className="h-full bg-background" />;
  // With several rows selected the list owns every action: a toolbar for the
  // open one only would do something else than the same key.
  if (selected > 1) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <p className="text-2xl leading-9 font-semibold text-foreground">
          {selected} {conversationMode ? 'conversazioni' : 'messaggi'}
        </p>
        <p className="text-sm text-muted-foreground">
          Ogni azione vale per {conversationMode ? 'tutte' : 'tutti'} e {selected}, da menu o tastiera.
        </p>
      </div>
    );
  }
  if (!openId) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
        <Mail size={40} strokeWidth={1.2} />
        <span className="text-sm">{conversationMode ? 'Scegli una conversazione' : 'Scegli un messaggio'}</span>
      </div>
    );
  }
  // What is expanded and shown starts over with each mail opened.
  return <Reader key={JSON.stringify([conversationMode, searchQuery, openId])} openId={openId} />;
}
