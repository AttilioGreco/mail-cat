/** Matches any of the words where it starts a word, in one capture group; null without words. */
export function wordPattern(words: readonly string[]): RegExp | null {
  const terms = words
    .filter((word) => word.trim())
    .map((word) => word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    // Longer first: "materiali" must win over "mat".
    .sort((a, b) => b.length - a.length);
  return terms.length ? new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join('|')})`, 'giu') : null;
}
