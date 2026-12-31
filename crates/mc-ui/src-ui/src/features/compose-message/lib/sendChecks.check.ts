// Run with `bun src/features/compose-message/lib/sendChecks.check.ts`.
import { mentionsAttachment } from './sendChecks';

const assert = (actual: boolean, expected: boolean, label: string) => {
  if (actual !== expected) throw new Error(`${label}: got ${actual}, want ${expected}`);
};

assert(mentionsAttachment('Ti mando l’allegato.'), true, 'Italian singular');
assert(mentionsAttachment('Ho allegati i documenti.'), true, 'Italian plural');
assert(mentionsAttachment('Allego il file.'), true, 'allego');
assert(mentionsAttachment('Alleghiamo il modulo.'), true, 'alleghiamo');
assert(mentionsAttachment('The file is attached.'), true, 'attached');
assert(mentionsAttachment('See the attachments.'), true, 'attachments');
assert(mentionsAttachment('<p>Trovi l&#160;allegato qui.</p>'), true, 'HTML and nbsp');
assert(mentionsAttachment('Visita https://example.test/allegato per dettagli.'), false, 'URL ignored');
assert(mentionsAttachment('Allegria e allegro sono parole diverse.'), false, 'unrelated words');
assert(mentionsAttachment('Nessun file in questo messaggio.'), false, 'no attachment');
