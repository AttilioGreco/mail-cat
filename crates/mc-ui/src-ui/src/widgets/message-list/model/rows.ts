import type { ConversationSummary } from '@/entities/conversation';
import type { LabelChipData } from '@/entities/mailbox';
import type { MailRowData, MessageEnvelope } from '@/entities/message';

const withTags = (labels: LabelChipData[], tags: string[]) => [
  ...labels,
  ...tags.map((name) => ({ name, tag: true })),
];

export function messageRow(m: MessageEnvelope, labels: LabelChipData[]): MailRowData {
  return {
    id: m.uid,
    sender: m.fromName || m.fromEmail,
    subject: m.subject,
    preview: m.preview,
    date: m.date,
    isUnread: !m.isRead,
    isFlagged: m.isFlagged,
    hasAttachment: m.hasAttachment,
    labels: withTags(labels, m.tags),
  };
}

export function conversationRow(c: ConversationSummary, labels: LabelChipData[]): MailRowData {
  return {
    id: c.sampleMessageId,
    sender: c.latestSender,
    count: c.messageCount,
    subject: c.subject,
    preview: c.preview,
    date: c.lastMessageAt,
    isUnread: c.unreadCount > 0,
    isFlagged: c.isFlagged,
    hasAttachment: c.hasAttachment,
    labels: withTags(labels, c.tags),
  };
}

/** The found passage and the words to mark. `snippet` is HTML with the matches
 *  in <b>: they include the stemmed forms the typed words alone would miss. */
export function searchMatch(snippet: string | null, query: string): { preview?: string; matches: string[] } {
  const body = snippet ? new DOMParser().parseFromString(snippet, 'text/html').body : null;
  const found = [...(body?.querySelectorAll('b') ?? [])].map((b) => b.textContent ?? '');
  const typed = query
    .split(/\s+/)
    .filter((word) => !word.includes(':') && !word.startsWith('-'))
    .map((word) => word.replace(/["()]/g, ''));
  return { preview: body?.textContent ?? undefined, matches: [...new Set([...found, ...typed])] };
}
