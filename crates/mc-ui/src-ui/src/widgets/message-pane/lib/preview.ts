import type { ThreadMessage } from '@/entities/conversation';

const LENGTH = 200;

/** The beginning of a message on one line, for its collapsed row. */
export function previewOf({ textBody, htmlBody }: ThreadMessage): string {
  return (textBody || textOf(htmlBody ?? '')).trim().slice(0, LENGTH * 4).replace(/\s+/g, ' ').slice(0, LENGTH);
}

/** An inert document: nothing in it runs or is downloaded. */
function textOf(html: string): string {
  const { body } = new DOMParser().parseFromString(html.replace(/<(br|\/p|\/div|\/td|\/li)\b/gi, ' $&'), 'text/html');
  body.querySelectorAll('style, script').forEach((el) => el.remove());
  return body.textContent ?? '';
}
