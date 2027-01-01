/** Why a site deserves a second look; the words are in the dialog. */
export type Caution = { kind: 'otherSite'; named: string; host: string } | { kind: 'disguised' } | { kind: 'notEncrypted' };

export type Link =
  | { kind: 'web'; url: string; host: string; caution: Caution | null; deceptive: boolean }
  | { kind: 'phone'; url: string; number: string }
  | { kind: 'mail'; to: string[]; subject: string | null };

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

// A text that is itself an address, such as "www.bank.it" or "https://bank.it/login".
const ADDRESS_TEXT = /^(?:https?:\/\/)?((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(?:[:/?#]\S*)?$/iu;

/** The site a link's text names, when it is not the one it leads to. */
function otherSite(text: string, host: string): string | null {
  const named = text.trim().match(ADDRESS_TEXT)?.[1].toLowerCase().replace(/^www\./, '');
  if (!named) return null;
  const real = host.replace(/^www\./, '');
  return real === named || real.endsWith(`.${named}`) || named.endsWith(`.${real}`) ? null : named;
}

/** What the address leads to, as the user has to judge it; null when it is not
 *  one to open. `texts` is what the mail shows for it. */
export function describeLink(address: string, texts: readonly string[] = []): Link | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  switch (url.protocol) {
    case 'http:':
    case 'https:': {
      // The host alone: "https://bank.it@evil.example" goes to evil.example.
      const disguised = url.username !== '' || url.hostname.split('.').some((part) => part.startsWith('xn--'));
      const named = texts.map((text) => otherSite(text, url.hostname)).find(Boolean);
      const caution: Caution | null = named ? { kind: 'otherSite', named, host: url.hostname }
        : disguised ? { kind: 'disguised' }
        : url.protocol === 'http:' ? { kind: 'notEncrypted' } : null;
      return { kind: 'web', url: url.href, host: url.host, caution, deceptive: disguised || named !== undefined };
    }
    case 'tel:':
      return { kind: 'phone', url: url.href, number: decode(url.pathname) };
    case 'mailto:': {
      // Copies and text are left out: a mail must not choose them for the user.
      const to = url.pathname.split(',').map((part) => decode(part).trim()).filter(Boolean);
      return { kind: 'mail', to, subject: url.searchParams.get('subject') };
    }
    default:
      return null;
  }
}
