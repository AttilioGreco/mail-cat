import type { ThreadMessage } from '@/entities/conversation';
import { parseAddress, type Address } from './address';

const sameAddress = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase();

export function senderName(message: ThreadMessage, ownEmail: string | undefined): string {
  return sameAddress(message.fromEmail, ownEmail) ? 'Tu' : message.fromName || message.fromEmail;
}

/** Who a message was sent to: the account's owner apart, everyone else once. */
export function recipients(message: ThreadMessage, ownEmail: string | undefined): { toMe: boolean; others: Address[] } {
  const all = [...message.to, ...message.cc].map(parseAddress);
  const others = new Map(all.filter((a) => !sameAddress(a.email, ownEmail)).map((a) => [a.email.toLowerCase(), a]));
  return { toMe: all.some((a) => sameAddress(a.email, ownEmail)), others: [...others.values()] };
}

/** How many people a reply to all reaches, besides the account's owner. */
export function replyAllCount(message: ThreadMessage, ownEmail: string | undefined): number {
  const others = new Set(recipients(message, ownEmail).others.map((a) => a.email.toLowerCase()));
  if (!sameAddress(message.fromEmail, ownEmail)) others.add(message.fromEmail.toLowerCase());
  return others.size;
}
