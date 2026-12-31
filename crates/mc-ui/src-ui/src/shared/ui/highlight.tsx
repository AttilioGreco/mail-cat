import { wordPattern } from '@/shared/lib/wordPattern';

/** `text` with the given words marked wherever they start a word, whatever the case. */
export function Highlight({ text, words }: { text: string; words: readonly string[] }) {
  const pattern = wordPattern(words);
  if (!pattern) return text;
  // One capture group: split() puts every match at an odd index.
  return text.split(pattern).map((part, i) =>
    i % 2 ? (
      <mark key={i} className="rounded-[3px] bg-accent/25 font-bold text-foreground">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}
