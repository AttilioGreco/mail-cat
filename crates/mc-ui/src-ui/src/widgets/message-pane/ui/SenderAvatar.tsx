/** Label colours, so that the same sender always looks the same. */
const HUES = ['purple', 'green', 'cyan', 'amber', 'blue', 'pink'] as const;

export function SenderAvatar({ name, size }: { name: string; size: 28 | 36 }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = words.length > 1
    ? `${words[0][0]}${words[1][0]}`
    : (words[0] ?? '').slice(0, 2);
  const hash = [...name].reduce((h, char) => Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const hue = HUES[(hash >>> 8) % HUES.length];
  const dimensions = size === 28 ? 'h-7 w-7' : 'h-9 w-9';

  return (
    <span
      aria-hidden
      className={`flex ${dimensions} shrink-0 items-center justify-center rounded-full bg-surface-active text-xs font-bold`}
      // Towards the text colour, to stay readable in both themes.
      style={{ color: `color-mix(in oklab, hsl(var(--label-${hue})) 55%, hsl(var(--foreground)))` }}
    >
      {initials.toUpperCase()}
    </span>
  );
}
