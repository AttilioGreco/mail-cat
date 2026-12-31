/** `text` with the given words marked wherever they start a word, whatever the case. */
export function Highlight({ text, words }: { text: string; words: readonly string[] }) {
  const terms = words
    .filter((word) => word.trim())
    .map((word) => word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    // Longer first: "materiali" must win over "mat".
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  // One capture group: split() puts every match at an odd index.
  return text.split(new RegExp(`(?<![\\p{L}\\p{N}])(${terms.join('|')})`, 'giu')).map((part, i) =>
    i % 2 ? (
      <mark key={i} className="rounded-[3px] bg-accent/25 font-bold text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
