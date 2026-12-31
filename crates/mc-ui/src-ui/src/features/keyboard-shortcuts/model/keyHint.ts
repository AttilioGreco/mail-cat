import { formatForDisplay } from '@tanstack/react-hotkeys';
import type { ShortcutBinding } from './presets';

/** First chord of a binding, for the key hint next to a command. */
export function keyHint(binding: ShortcutBinding | undefined): string | null {
  if (!binding) return null;
  if (typeof binding === 'string') return formatForDisplay(binding);
  if (Array.isArray(binding)) return formatForDisplay(binding[0]);
  return binding.sequence.map((step) => formatForDisplay(step)).join(' ');
}
