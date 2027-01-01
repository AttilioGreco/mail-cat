// Run with `bun run src/features/open-link/lib/describeLink.check.ts`.
import { describeLink } from './describeLink';

const eq = (address: string, expected: unknown) => {
  const actual = describeLink(address);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${address}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
};
const DISGUISED = 'L’indirizzo può imitare quello di un altro sito: controllalo bene.';

eq('https://x.it/a?b=c', { kind: 'web', url: 'https://x.it/a?b=c', host: 'x.it', caution: null, deceptive: false });
eq('http://x.it:8080/', {
  kind: 'web', url: 'http://x.it:8080/', host: 'x.it:8080', caution: 'La connessione a questo sito non è cifrata.', deceptive: false,
});
eq('https://banca.it@evil.example/', {
  kind: 'web', url: 'https://banca.it@evil.example/', host: 'evil.example', caution: DISGUISED, deceptive: true,
});
eq('https://xn--pple-43d.com/', {
  kind: 'web', url: 'https://xn--pple-43d.com/', host: 'xn--pple-43d.com', caution: DISGUISED, deceptive: true,
});
eq('tel:+39%20021234', { kind: 'phone', url: 'tel:+39%20021234', number: '+39 021234' });
eq('mailto:a@x.it,b@x.it?subject=Ciao%20a%20te&bcc=spy@x.it', {
  kind: 'mail', to: ['a@x.it', 'b@x.it'], subject: 'Ciao a te',
});
eq('mailto:100%@x.it', { kind: 'mail', to: ['100%@x.it'], subject: null });
eq('file:///etc/passwd', null);
eq('non un indirizzo', null);

const deceptive = (text: string, address: string) => {
  const link = describeLink(address, [text]);
  return link?.kind === 'web' && link.deceptive;
};
for (const [text, address, want] of [
  ['www.banca.it', 'https://evil.example/x', true],
  [' https://banca.it/login ', 'https://banca.it.evil.example/login', true],
  ['banca.it', 'https://finta-banca.it/', true],
  ['banca.it', 'https://www.banca.it/conto', false],
  ['accedi.banca.it', 'https://banca.it/', false],
  ['Clicca qui', 'https://evil.example/', false],
  ['Ciao.Come stai', 'https://x.it/', false],
] as const) {
  if (deceptive(text, address) !== want) throw new Error(`${text} -> ${address}: want ${want}`);
}
