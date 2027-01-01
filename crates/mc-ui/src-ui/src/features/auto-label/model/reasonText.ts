import type { BlockedRule, SuggestionReason } from './types';
import { i18n } from '@/shared/i18n';

/** The rule behind a reason and the words to switch it off; null when the reason is not a rule. */
export function ruleToBlock(name: string, { kind, values }: SuggestionReason) {
  switch (kind) {
    case 'sender':
      return { kind, value: values[0], text: i18n.t('auto-label:block.sender', { name }) };
    case 'list':
      return { kind, value: values[0], text: i18n.t('auto-label:block.list', { name }) };
    case 'goes_with':
      return { kind, value: values[1], text: i18n.t('auto-label:block.goesWith', { name, other: values[0] }) };
    default:
      return null;
  }
}

export function ruleText({ kind, value }: BlockedRule): string {
  switch (kind) {
    case 'sender':
      return i18n.t('auto-label:rule.sender', { value });
    case 'list':
      return i18n.t('auto-label:rule.list', { value });
    case 'goes_with':
      return i18n.t('auto-label:rule.goesWith', { value });
  }
}

/** One line telling the user why a label is suggested; null for a kind this build does not know. */
export function reasonText({ kind, values, matching, of }: SuggestionReason): string | null {
  switch (kind) {
    case 'sender':
      return i18n.t('auto-label:reason.sender', { value: values[0] });
    case 'list':
      return i18n.t('auto-label:reason.list', { value: values[0] });
    case 'words':
      return i18n.t('auto-label:reason.words', { words: values.join(', ') });
    case 'similar':
      return i18n.t('auto-label:reason.similar', { matching, of });
    case 'goes_with':
      return i18n.t('auto-label:reason.goesWith', { label: values[0] });
    default:
      return null;
  }
}
