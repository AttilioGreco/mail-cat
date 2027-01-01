// Run with `bun run src/shared/i18n/locales.check.ts`. Every language must have the
// same texts as Italian, with the same parameters and the plurals it needs.
import en from './locales/en';
import it from './locales/it';

type Texts = { [key: string]: string | Texts };

const flat = (texts: Texts, path = ''): [string, string][] =>
  Object.entries(texts).flatMap(([key, value]) =>
    typeof value === 'string' ? [[path + key, value] as [string, string]] : flat(value, `${path}${key}.`),
  );
const parameters = (text: string) =>
  [...new Set([...text.matchAll(/{{\s*(\w+)|<(\w+)/g)].map((m) => m[1] ?? m[2]))].sort().join();

const problems: string[] = [];
const reference = new Map(flat(it));
for (const [language, texts] of Object.entries({ it, en })) {
  const own = new Map(flat(texts));
  for (const key of reference.keys()) if (!own.has(key)) problems.push(`${language}: ${key} is missing`);
  for (const [key, text] of own) {
    if (!text.trim()) problems.push(`${language}: ${key} is empty`);
    const original = reference.get(key);
    if (original === undefined) problems.push(`${language}: ${key} is not in Italian`);
    // "One message" may leave the number out.
    else if (!key.endsWith('_one') && parameters(original) !== parameters(text)) problems.push(`${language}: ${key} has other parameters`);
    const other = key.endsWith('_one') ? key.replace(/_one$/, '_other') : key.endsWith('_other') ? key.replace(/_other$/, '_one') : null;
    if (other && !own.has(other)) problems.push(`${language}: ${other} is missing`);
  }
}
if (problems.length) throw new Error(`\n${problems.join('\n')}`);
