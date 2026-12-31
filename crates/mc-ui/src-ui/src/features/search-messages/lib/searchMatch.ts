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
