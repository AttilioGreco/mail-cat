import type { BlockedRule, SuggestionReason } from './types';

/** The rule behind a reason and the words to switch it off; null when the reason is not a rule. */
export function ruleToBlock(name: string, { kind, values }: SuggestionReason) {
  const ask = `Non suggerire «${name}»`;
  switch (kind) {
    case 'sender':
      return { kind, value: values[0], text: `${ask} per questo mittente` };
    case 'list':
      return { kind, value: values[0], text: `${ask} per questa lista` };
    case 'goes_with':
      return { kind, value: values[1], text: `${ask} insieme a «${values[0]}»` };
    default:
      return null;
  }
}

export function ruleText({ kind, value }: BlockedRule): string {
  switch (kind) {
    case 'sender':
      return `Mittente: ${value}`;
    case 'list':
      return `Lista: ${value}`;
    case 'goes_with':
      return `Insieme a: «${value}»`;
  }
}

/** One line telling the user why a label is suggested; null for a kind this build does not know. */
export function reasonText({ kind, values, matching, of }: SuggestionReason): string | null {
  switch (kind) {
    case 'sender':
      return `Dallo stesso mittente: ${values[0]}`;
    case 'list':
      return `Dalla stessa lista: ${values[0]}`;
    case 'words':
      return `Parole: ${values.join(', ')}`;
    case 'similar':
      return `Mail simili con questa etichetta: ${matching} su ${of}`;
    case 'goes_with':
      return `Spesso insieme a: ${values[0]}`;
    default:
      return null;
  }
}
