// The pictures of the website. Each step gets the tab: `run` evaluates in the
// page (see page.js), `type` and `press` send real keyboard input.

const openMaterials = ({ run }) =>
  run(`await shot.open('Materiali per la revisione'); await shot.body('Mancano solo due cose');`);

const reply = async (tab) => {
  await openMaterials(tab);
  await tab.run(`(await shot.button('Rispondi a Giulia')).click(); (await shot.$('[contenteditable=true]')).focus();`);
  await tab.type('Ciao Giulia, le 15:30 vanno benissimo.');
  await tab.press('Enter');
  await tab.type('Stasera ti mando le note sulla pagina dei tempi: aggiungerei solo una riga sulle consegne di febbraio.');
};

const compose = async (tab) => {
  await tab.run(`(await shot.button('Scrivi')).click(); (await shot.$('input[aria-label="A"]')).focus();`);
  await tab.type('elena.bianchi@example.com');
  await tab.press('Enter');
  await tab.run(`(await shot.$('input[aria-label="Oggetto"], input[placeholder="Oggetto"]')).focus();`);
  await tab.type('Torino, sabato mattina');
  await tab.run(`(await shot.$('[contenteditable=true]')).focus();`);
  for (const line of [
    'Ciao Elena,',
    'il treno delle 8:10 mi sembra perfetto: arriviamo presto e abbiamo tutta la mattina per girare.',
    'Prenota pure anche per me, ti giro la mia parte domani. Per la cena di sabato ci penso io.',
    'A presto!',
  ]) {
    await tab.type(line);
    await tab.press('Enter');
  }
};

const search = async (tab) => {
  await tab.run(`(await shot.$('input')).focus();`);
  await tab.type('revisione');
  await tab.press('Enter');
  await tab.run(`
    await shot.until(() => /\\d+ conversazioni in Personale/.test(document.body.innerText), 'the search results');
    await shot.open('Materiali per la revisione');
    await shot.body('Mancano solo due cose');
  `);
};

const calendar = ({ run }) =>
  run(`
    (await shot.button('Calendario')).click();
    await shot.until(() => document.body.innerText.includes('Revisione Aurora'), 'the events');
  `);

export const SHOTS = [
  { name: 'screenshot-reader-dark', theme: 'dark', steps: openMaterials },
  { name: 'screenshot-reader-light', theme: 'light', steps: openMaterials },
  { name: 'screenshot-reply-dark', theme: 'dark', steps: reply },
  { name: 'screenshot-compose-light', theme: 'light', steps: compose },
  { name: 'screenshot-search-dark', theme: 'dark', steps: search },
  { name: 'screenshot-calendar-dark', theme: 'dark', steps: calendar },
];
