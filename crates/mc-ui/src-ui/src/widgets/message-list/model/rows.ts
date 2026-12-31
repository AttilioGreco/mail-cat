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
