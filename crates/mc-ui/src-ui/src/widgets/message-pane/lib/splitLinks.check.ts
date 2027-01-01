// Run with `bun run src/widgets/message-pane/lib/splitLinks.check.ts`.
import { splitLinks } from './splitLinks';

const eq = (text: string, expected: string[]) => {
  const actual = splitLinks(text);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${text}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
};

eq('niente link', ['niente link']);
eq('vai su https://x.it/a?b=c&d=1.', ['vai su ', 'https://x.it/a?b=c&d=1', '.']);
eq('(https://x.it/a), poi', ['(', 'https://x.it/a', '), poi']);
eq('https://x.it/Gatto_(animale)!', ['', 'https://x.it/Gatto_(animale)', '!']);
eq('<https://x.it/>\nhttp://y.it', ['<', 'https://x.it/', '>\n', 'http://y.it', '']);
eq('ahttps://x.it javascript:alert(1)', ['ahttps://x.it javascript:alert(1)']);
const start = performance.now();
splitLinks(`https://x.it/${'('.repeat(20000)}`);
splitLinks(`https://x.it/${'.'.repeat(20000)}`);
if (performance.now() - start > 1000) throw new Error('too slow on a hostile text');
