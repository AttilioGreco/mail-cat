import { wordPattern } from '@/shared/lib/wordPattern';

/** `html` with the words in <mark>. Only text changes; the result still has to be sanitized. */
export function markWords(html: string, words: readonly string[]): string {
  const pattern = wordPattern(words);
  if (!pattern) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const parts = text.data.split(pattern);
    if (parts.length === 1 || text.parentElement?.closest('style, script')) continue;
    text.replaceWith(
      ...parts.map((part, i) => {
        if (i % 2 === 0) return part;
        const mark = doc.createElement('mark');
        mark.textContent = part;
        return mark;
      }),
    );
  }
  return doc.body.innerHTML;
}
