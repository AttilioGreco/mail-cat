export type ResolvedTheme = 'light' | 'dark';

export interface ThemeColors {
  accent: string | null;
  surface: string | null;
}

export const DEFAULT_THEME_COLORS: ThemeColors = { accent: null, surface: null };

export function isThemeColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

/** Colours of the theme file shared by the desktop apps, for one mode. */
export interface DesktopTheme {
  mode: ResolvedTheme;
  colors: Record<string, string>;
}

/** Keeps the valid colours; a wrong value only loses its own colour. */
export function parseDesktopTheme(value: unknown): DesktopTheme | null {
  const file = value as { mode?: unknown; colors?: unknown } | null;
  if (typeof file?.colors !== 'object' || file.colors === null) return null;
  return {
    mode: file.mode === 'light' ? 'light' : 'dark',
    colors: Object.fromEntries(Object.entries(file.colors).filter(([, color]) => isThemeColor(color))),
  };
}

// The first key the file has gives the token its colour.
const DESKTOP_TOKENS = {
  '--background': ['background'],
  '--foreground': ['text'],
  '--surface': ['surface'],
  '--surface-active': ['elevated'],
  '--border': ['border', 'elevated'],
  '--muted-foreground': ['muted'],
  '--destructive': ['error'],
} as const;

const COLOR_TOKENS = [
  '--accent', '--accent-foreground', '--background', '--surface',
  '--surface-hover', '--surface-active', '--border', '--border-subtle',
] as const;

function hueAndSaturation(color: string) {
  const [r, g, b] = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const range = max - min;
  if (range === 0) return { hue: 0, saturation: 0, lightness: max * 100 };

  const sector = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
  const lightness = (max + min) / 2;
  return {
    hue: Math.round((sector * 60 + 360) % 360),
    saturation: Math.round(100 * range / (1 - Math.abs(2 * lightness - 1))),
    lightness: Math.round(lightness * 100),
  };
}

function rgb(hue: number, saturation: number, lightness: number) {
  const l = lightness / 100;
  const chroma = saturation / 100 * Math.min(l, 1 - l);
  return [0, 8, 4].map((channel) => {
    const k = (channel + hue / 30) % 12;
    return l - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  });
}

function mix(color: number[], background: number[], opacity: number) {
  return color.map((channel, i) => channel * opacity + background[i] * (1 - opacity));
}

function luminance(color: number[]) {
  return color.reduce((sum, channel, i) => {
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}

function contrast(a: number[], b: number[]) {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function readableAccent(color: string, dark: boolean, surface: ReturnType<typeof hueAndSaturation> | null) {
  const { hue, saturation, lightness } = hueAndSaturation(color);
  const sat = Math.min(saturation, 85);
  const surfaceHue = surface?.hue ?? 240;
  const surfaceSat = Math.min(surface?.saturation ?? 6, 12);
  const surfaceColor = rgb(surfaceHue, surfaceSat, dark ? 16 : 91);
  const background = rgb(surfaceHue, surfaceSat, dark ? 7 : 100);
  const foreground = dark ? rgb(240, 12, 7) : [1, 1, 1];
  let light = Math.max(dark ? 55 : 12, Math.min(dark ? 90 : 60, lightness));
  while (true) {
    const accent = rgb(hue, sat, light);
    // The accent is used as text over tinted selections and as a button fill,
    // including hover styles that blend the fill with the surrounding surface.
    if (contrast(accent, mix(accent, surfaceColor, 0.15)) >= 4.5
      && contrast(foreground, mix(accent, background, 0.8)) >= 4.5) {
      return `${hue} ${sat}% ${light}%`;
    }
    light += dark ? 1 : -1;
  }
}

function hsl(color: string) {
  const { hue, saturation, lightness } = hueAndSaturation(color);
  return `${hue} ${saturation}% ${Math.round(lightness)}%`;
}

/** Midpoint of two colours, for the steps the shared file does not name. */
function between(a: string, b: string) {
  const channel = (color: string, start: number) => parseInt(color.slice(start, start + 2), 16);
  return '#' + [1, 3, 5].map((start) =>
    Math.round((channel(a, start) + channel(b, start)) / 2).toString(16).padStart(2, '0')).join('');
}

function applyDesktopColors(style: CSSStyleDeclaration, dark: boolean, colors: DesktopTheme['colors']) {
  for (const [token, keys] of Object.entries(DESKTOP_TOKENS)) {
    const key = keys.find((k) => colors[k]);
    if (key) style.setProperty(token, hsl(colors[key]));
  }
  const { surface, elevated, border } = colors;
  if (surface && elevated) style.setProperty('--surface-hover', hsl(between(surface, elevated)));
  if (surface && (border ?? elevated)) {
    style.setProperty('--border-subtle', hsl(between(surface, border ?? elevated)));
  }
  if (colors.error) {
    // Whichever of the two reads better over a fill of this colour.
    const { hue, saturation, lightness } = hueAndSaturation(colors.error);
    const fill = rgb(hue, saturation, lightness);
    const black = contrast(fill, rgb(240, 12, 7)) > contrast(fill, [1, 1, 1]);
    style.setProperty('--destructive-foreground', black ? '240 12% 7%' : '0 0% 100%');
  }
  if (colors.accent) {
    style.setProperty('--accent', readableAccent(colors.accent, dark, surface ? hueAndSaturation(surface) : null));
    style.setProperty('--accent-foreground', dark ? '240 12% 7%' : '0 0% 100%');
  }
}

/** Colours picked in the settings win over the desktop's, which win over the built-in ones. */
export function applyThemeColors(
  style: CSSStyleDeclaration, mode: ResolvedTheme, colors: ThemeColors, desktop: DesktopTheme | null,
) {
  const tokens = [...COLOR_TOKENS, ...Object.keys(DESKTOP_TOKENS), '--destructive-foreground'];
  for (const token of tokens) style.removeProperty(token);
  const dark = mode === 'dark';
  if (desktop?.mode === mode) applyDesktopColors(style, dark, desktop.colors);
  const surface = colors.surface ? hueAndSaturation(colors.surface) : null;
  if (colors.accent) {
    style.setProperty('--accent', readableAccent(colors.accent, dark, surface));
    style.setProperty('--accent-foreground', dark ? '240 12% 7%' : '0 0% 100%');
  }

  if (surface) {
    const { hue, saturation } = surface;
    const tint = Math.min(saturation, 12);
    const levels = dark ? [7, 10, 13, 16, 21, 15] : [99, 97, 94, 91, 83, 89];
    COLOR_TOKENS.slice(2).forEach((token, i) => {
      style.setProperty(token, `${hue} ${tint}% ${levels[i]}%`);
    });
  }
}
