const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseAddress(value: string): { name: string | null; email: string } {
  const match = value.match(/^(.*?)\s*<([^>]+)>\s*$/);
  if (!match) return { name: null, email: value.trim() };
  const raw = match[1].trim();
  const name = /^".*"$/.test(raw) ? raw.slice(1, -1).replace(/\\(.)/g, '$1') : raw;
  return { name: name || null, email: match[2].trim() };
}

export const isValidAddress = (value: string) => EMAIL_RE.test(parseAddress(value).email);

export const addressKey = (value: string) => parseAddress(value).email.toLowerCase();

/** Cuts "a@x.it, B <b@y.it>; c@z" at , ; and newlines, but not inside quotes
 *  or angle brackets ("Rossi, Mario" <m@x.it> stays one address). `open` is
 *  whether the text ends inside one, so a separator typed next belongs to it. */
export function scanAddresses(text: string): { parts: string[]; open: boolean } {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  let escaped = false;
  let angled = false;
  for (const ch of text) {
    if (escaped) escaped = false;
    else if (ch === '\\' && quoted) escaped = true;
    else if (ch === '"') quoted = !quoted;
    else if (ch === '<' && !quoted) angled = true;
    else if (ch === '>' && !quoted) angled = false;
    else if (!quoted && !angled && (ch === ',' || ch === ';' || ch === '\n')) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return { parts, open: quoted || angled };
}

export const splitAddresses = (text: string): string[] => scanAddresses(text).parts.filter(Boolean);

/** Appends `added`, skipping addresses (case-insensitive) already present. */
export function mergeAddresses(values: string[], added: string[]): string[] {
  const seen = new Set(values.map(addressKey));
  const next = [...values];
  for (const value of added) {
    const key = addressKey(value);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(value);
  }
  return next;
}
