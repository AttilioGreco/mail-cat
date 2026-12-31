/** Label colours, so that the same sender always looks the same. */
const HUES = ['purple', 'green', 'cyan', 'amber', 'blue', 'pink'] as const;

const SIZES = { 22: 'size-[22px] text-[10px]', 28: 'size-7 text-xs', 36: 'size-9 text-xs' };

export function SenderAvatar({ name, size }: { name: string; size: 22 | 28 | 36 }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = words.length > 1
    ? `${words[0][0]}${words[1][0]}`
    : (words[0] ?? '').slice(0, 2);
  const hash = [...name].reduce((h, char) => Math.imul(h ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const hue = HUES[(hash >>> 8) % HUES.length];

  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-surface-active font-bold ${SIZES[size]}`}
      // Towards the text colour, to stay readable in both themes.
      style={{ color: `color-mix(in oklab, hsl(var(--label-${hue})) 55%, hsl(var(--foreground)))` }}
    >
      {initials.toUpperCase()}
    </span>
  );
}
