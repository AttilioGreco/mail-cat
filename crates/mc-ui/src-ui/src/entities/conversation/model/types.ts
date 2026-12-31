import type { Attachment } from '@/shared/lib/attachments';

export interface ConversationSummary {
  threadId: string;
  accountId: string;
  subject: string;
  messageCount: number;
  unreadCount: number;
  lastMessageAt: string; // ISO 8601
  latestSender: string;
  /** Domain message UUID — pass this to get_thread, NOT threadId. */
  sampleMessageId: string;
  mailboxIds: string[];
  tags: string[];
  isFlagged: boolean;
  hasAttachment: boolean;
  preview: string;
}

export interface ThreadMessage {
  id: string;
  rfcMessageId: string | null;
  fromName: string | null;
  fromEmail: string;
  to: string[];
  cc: string[];
  subject: string;
  date: string; // ISO 8601
  isRead: boolean;
  isFlagged: boolean;
  /** Every mailbox the message is in. */
  mailboxIds: string[];
  /** Keywords the server takes as labels. */
  tags: string[];
  htmlBody: string | null;
  textBody: string | null;
  inReplyTo: string | null;
  references: string[];
  attachments: Attachment[];
}
