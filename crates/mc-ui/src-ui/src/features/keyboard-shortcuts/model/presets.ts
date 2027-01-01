/**
 * Shortcut presets.
 *
 * A binding is one chord (`'Mod+N'`), a list of interchangeable chords
 * (`['Delete', 'Shift+3']`), or a Vim-style sequence (`seq('G', 'I')`).
 * Anything omitted from a preset simply has no key.
 *
 * Alternatives exist because the idiomatic key is often unreachable on
 * non-US layouts: Gmail's `#` is Shift+3 only on US and `/` is Shift+7 on an
 * Italian keyboard. Each action gets the idiomatic key *and* a
 * layout-independent one rather than a compromise between them.
 *
 * `ignoreInputs` is left to TanStack's default, which already does the right
 * thing: single keys and Shift/Alt combos are suppressed inside text inputs and
 * contenteditable (so typing "c" in the composer does not open a new message),
 * while Ctrl/Meta chords and Escape still fire.
 */

import type { HotkeyChord, HotkeySequence } from '@tanstack/react-hotkeys';
import { i18n } from '@/shared/i18n';

/** Marks a binding as "press these in order" rather than "any one of these". */
export interface SequenceBinding {
  sequence: HotkeySequence;
}

/** Typed by the library, so a misspelled key is a compile error rather than a
 *  shortcut that silently never fires. */
export type ShortcutBinding = HotkeyChord | HotkeyChord[] | SequenceBinding;

/** `seq('G', 'I')` — reads better than `{ sequence: [...] }` in the tables below. */
function seq(...keys: HotkeySequence): SequenceBinding {
  return { sequence: keys };
}

/** Every action a preset can bind. Add here, then handle it where the data lives. */
export type ShortcutAction =
  // navigation
  | 'nextMessage'
  | 'prevMessage'
  | 'nextUnread'
  | 'prevUnread'
  | 'focusSearch'
  | 'goInbox'
  | 'goSent'
  | 'goDrafts'
  | 'goArchive'
  | 'goSpam'
  | 'goTrash'
  | 'goMail'
  | 'goCalendar'
  | 'goContacts'
  // writing
  | 'compose'
  | 'reply'
  | 'replyAll'
  | 'forward'
  // acting on the current message (or the open conversation)
  | 'toggleRead'
  | 'toggleFlag'
  | 'archiveMessage'
  | 'labelMessage'
  | 'markSpam'
  | 'deleteMessage'
  | 'deletePermanently'
  // view & app
  | 'toggleUnreadFilter'
  | 'toggleConversations'
  | 'toggleAgenda'
  | 'markFolderRead'
  | 'syncNow'
  | 'openSettings'
  | 'showShortcuts';

export type PresetId = 'vim' | 'outlook' | 'none';

export type Keymap = Partial<Record<ShortcutAction, ShortcutBinding>>;

/** Category shown in the help overlay, carried through as hotkey metadata. */
export type ShortcutCategory = 'navigation' | 'writing' | 'message' | 'view';

/** Names are texts, `keyboard-shortcuts:action.<action>`. */
export const ACTION_META: Record<ShortcutAction, { category: ShortcutCategory }> = {
  nextMessage: { category: 'navigation' },
  prevMessage: { category: 'navigation' },
  nextUnread: { category: 'navigation' },
  prevUnread: { category: 'navigation' },
  focusSearch: { category: 'navigation' },
  goInbox: { category: 'navigation' },
  goSent: { category: 'navigation' },
  goDrafts: { category: 'navigation' },
  goArchive: { category: 'navigation' },
  goSpam: { category: 'navigation' },
  goTrash: { category: 'navigation' },
  goMail: { category: 'navigation' },
  goCalendar: { category: 'navigation' },
  goContacts: { category: 'navigation' },

  compose: { category: 'writing' },
  reply: { category: 'writing' },
  replyAll: { category: 'writing' },
  forward: { category: 'writing' },

  toggleRead: { category: 'message' },
  toggleFlag: { category: 'message' },
  archiveMessage: { category: 'message' },
  labelMessage: { category: 'message' },
  markSpam: { category: 'message' },
  deleteMessage: { category: 'message' },
  deletePermanently: { category: 'message' },

  toggleUnreadFilter: { category: 'view' },
  toggleConversations: { category: 'view' },
  toggleAgenda: { category: 'view' },
  markFolderRead: { category: 'view' },
  syncNow: { category: 'view' },
  openSettings: { category: 'view' },
  showShortcuts: { category: 'view' },
};

/**
 * Vim / Gmail. One preset for both cultures on purpose: Gmail's keymap is
 * vim-derived, so a separate "Gmail" set would be the same keys twice.
 */
const VIM: Keymap = {
  nextMessage: 'J',
  prevMessage: 'K',
  nextUnread: 'N',
  prevUnread: 'P',
  focusSearch: ['/', 'Mod+F'],
  goInbox: seq('G', 'I'),
  goSent: seq('G', 'T'),
  goDrafts: seq('G', 'B'),
  goArchive: seq('G', 'A'),
  goSpam: seq('G', 'S'),
  goTrash: seq('G', 'D'),
  goMail: 'Mod+1',
  goCalendar: 'Mod+2',
  goContacts: 'Mod+3',

  compose: 'C',
  reply: 'R',
  replyAll: 'A',
  forward: 'F',

  toggleRead: 'U',
  toggleFlag: 'S',
  archiveMessage: 'E',
  labelMessage: 'L',
  markSpam: 'Shift+1', // '!' on both US and IT layouts
  deleteMessage: ['Delete', 'Shift+3'], // Gmail's '#' is US-only; Delete always works
  deletePermanently: 'Shift+Delete',

  toggleUnreadFilter: 'Shift+U',
  toggleConversations: 'Shift+C',
  toggleAgenda: 'V',
  markFolderRead: 'Shift+A',
  syncNow: 'Shift+R',
  openSettings: seq('G', 'P'),
  showShortcuts: 'F1', // '?' is not a registerable key, and it needs Shift+' on IT anyway
};

const OUTLOOK: Keymap = {
  nextMessage: 'ArrowDown',
  prevMessage: 'ArrowUp',
  nextUnread: 'Mod+.',
  prevUnread: 'Mod+,',
  focusSearch: ['Mod+E', 'F3'],
  goInbox: 'Mod+Shift+I',
  goSent: 'Mod+Shift+S',
  goDrafts: 'Mod+Shift+B',
  goArchive: 'Mod+Shift+A',
  goSpam: 'Mod+Shift+J',
  goTrash: 'Mod+Shift+D',
  goMail: 'Mod+1',
  goCalendar: 'Mod+2',
  goContacts: 'Mod+3',

  compose: 'Mod+N',
  reply: 'Mod+R',
  replyAll: 'Mod+Shift+R',
  forward: 'Mod+F', // Outlook really does forward with Ctrl+F
  toggleRead: 'Mod+Q',
  toggleFlag: 'Mod+Shift+G',
  archiveMessage: 'Backspace',
  labelMessage: 'Mod+Shift+L',
  markSpam: 'Mod+Alt+J',
  deleteMessage: 'Delete',
  deletePermanently: 'Shift+Delete',

  toggleUnreadFilter: 'Mod+Shift+U',
  toggleConversations: 'Mod+Shift+C',
  toggleAgenda: 'Mod+Alt+A',
  markFolderRead: 'Mod+Shift+M',
  syncNow: 'F9',
  openSettings: 'Mod+,',
  showShortcuts: 'F1',
};

export const PRESETS: Record<PresetId, Keymap> = {
  vim: VIM,
  outlook: OUTLOOK,
  none: {},
};

/** Names of other programs, the same in every language. */
const PRESET_NAMES = { vim: 'Vim / Gmail', outlook: 'Outlook' } as const;

export const presetLabel = (id: PresetId) =>
  id === 'none' ? i18n.t('keyboard-shortcuts:presetOff') : PRESET_NAMES[id];

export const CATEGORY_ORDER: ShortcutCategory[] = ['navigation', 'writing', 'message', 'view'];
