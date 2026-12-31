export function mentionsAttachment(body: string): boolean {
  const text = body
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;|&#xA0;/gi, ' ')
    .replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, ' ')
    .replace(/\bhttps?:\/\/[^\s<]+/gi, ' ')
    .replace(/\bwww\.[^\s<]+/gi, ' ');

  return /\b(?:allegat\w*|allego|alleghiamo|attached|attachments?)\b/i.test(text);
}
