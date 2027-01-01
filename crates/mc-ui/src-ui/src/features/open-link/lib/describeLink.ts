export type Link =
  | { kind: 'web'; url: string; host: string; caution: string | null }
  | { kind: 'phone'; url: string; number: string }
  | { kind: 'mail'; to: string[]; subject: string | null };

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** What the address leads to, as the user has to judge it; null when it is not one to open. */
export function describeLink(address: string): Link | null {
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
      const caution = disguised
        ? 'L’indirizzo può imitare quello di un altro sito: controllalo bene.'
        : url.protocol === 'http:' ? 'La connessione a questo sito non è cifrata.' : null;
      return { kind: 'web', url: url.href, host: url.host, caution };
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
