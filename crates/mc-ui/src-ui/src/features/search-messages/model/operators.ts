import { i18n } from '@/shared/i18n';

/** The search language the server understands (see docs/search.md), for the box's hints. */
export interface OperatorDoc {
  name: string;
  hint: string;
  example: string;
}

const NAMES = [
  'from', 'to', 'cc', 'subject', 'label', 'in', 'account', 'is', 'has', 'filename',
  'after', 'before', 'newer_than', 'older_than', 'list',
] as const;

const EXAMPLES: Partial<Record<(typeof NAMES)[number], string>> = {
  from: 'from:facile.it',
  to: 'to:anna@example.com',
  cc: 'cc:anna@example.com',
  label: 'label:"Newsletter/The Space Cinema"',
  in: 'in:inbox',
  is: 'is:unread',
  has: 'has:attachment',
  after: 'after:2026-01-31',
  before: 'before:2026-02-01',
  newer_than: 'newer_than:7d',
  older_than: 'older_than:1y',
  list: 'list:github',
};

// Getters: the words are those of the language at the moment they are read.
export const OPERATORS: OperatorDoc[] = NAMES.map((name) => ({
  name,
  get hint() {
    return i18n.t(`search-messages:operator.${name}`);
  },
  get example() {
    // The rest have a word in their example.
    return EXAMPLES[name] ?? i18n.t(`search-messages:example.${name as 'subject' | 'account' | 'filename'}`);
  },
}));

const VALUES: Record<string, string[]> = {
  in: ['inbox', 'sent', 'trash', 'spam', 'drafts', 'archive'],
  is: ['unread', 'read', 'starred', 'answered'],
  has: ['attachment'],
};

export interface Completion {
  /** What the list shows. */
  label: string;
  hint?: string;
  /** Replaces the token being typed. */
  insert: string;
}

const quoted = (value: string) => (/\s/.test(value) ? `"${value}"` : value);

/** The token at the end of `input`: `-label:"New` keeps its open quote. */
const LAST_TOKEN = /(?:^|\s)(-?)(\w*)(?::("[^"]*|[^\s"]*))?$/;

/**
 * Operator names for a partly typed word, or the values of the operator
 * before the colon. `start` is where the replaced token begins.
 */
export function completionsFor(input: string, labels: string[]): { start: number; items: Completion[] } {
  const m = LAST_TOKEN.exec(input);
  if (!m) return { start: input.length, items: [] };
  const [token, minus, name, value] = m;
  const start = input.length - token.trimStart().length;

  if (value === undefined) {
    if (name.length === 0) return { start, items: [] };
    const items = OPERATORS.filter((o) => o.name.startsWith(name.toLowerCase())).map((o) => ({
      label: `${o.name}:`,
      hint: o.hint,
      insert: `${minus}${o.name}:`,
    }));
    return { start, items };
  }

  const op = name.toLowerCase();
  const typed = value.replace(/^"/, '').toLowerCase();
  const candidates = op === 'label' ? labels : (VALUES[op] ?? []);
  const items = candidates
    .filter((v) => v.toLowerCase() !== typed && (op === 'label' ? v.toLowerCase().includes(typed) : v.startsWith(typed)))
    .slice(0, 8)
    .map((v) => ({ label: v, insert: `${minus}${op}:${quoted(v)} ` }));
  return { start, items };
}
