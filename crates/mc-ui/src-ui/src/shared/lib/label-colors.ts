const HUES = ['red', 'orange', 'amber', 'yellow', 'lime', 'green', 'teal', 'cyan', 'blue', 'indigo', 'purple', 'pink'] as const;

export interface LabelColor {
  /** What the server stores; the CSS variable `--label-<key>` holds the shade per theme. */
  key: string;
  /** Named `shared:color.<hue>`, through `shared:color.soft` for the soft shade. */
  hue: (typeof HUES)[number];
  soft: boolean;
}

/** The 24 palette keys: each hue vivid, then soft. Must match `LabelSettings::is_color` in mc-domain. */
export const LABEL_COLORS: LabelColor[] = HUES.flatMap((hue) => [
  { key: hue, hue, soft: false },
  { key: `${hue}-soft`, hue, soft: true },
]);

/** Inline style for a palette key, or none when the key is absent or unknown to this build. */
export function labelColorStyle(key: string | null | undefined): { backgroundColor: string } | undefined {
  return key && LABEL_COLORS.some((c) => c.key === key) ? { backgroundColor: `hsl(var(--label-${key}))` } : undefined;
}

/** How the server keys a label's settings. */
export const labelKey = (displayPath: string) => displayPath.trim().toLowerCase();
