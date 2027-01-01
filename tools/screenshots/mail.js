// The invented world of the screenshots. Every person, company and address here
// is made up; addresses stay on example.com / example.org (take.mjs checks it).
// Dates are around the frozen clock: Wednesday 14 January 2026, 14:50.

const jan = (day, hour, minute) => new Date(2026, 0, day, hour, minute).toISOString();
const dec = (day, hour, minute) => new Date(2025, 11, day, hour, minute).toISOString();

export const OWNER = 'Marta Ferri';

export const ACCOUNTS = [
  { id: 'personal', name: 'Personale', email: 'marta.ferri@example.com' },
  { id: 'studio', name: 'Studio', email: 'm.ferri@example.org' },
];

export const signatureHtml = (account) =>
  account === 'studio' ? '<p>Marta Ferri<br>Studio Ferri</p>' : '<p>Marta</p>';

/** [id, display name, type]; custom mailboxes are the labels. */
export const FOLDERS = [
  ['inbox', 'Posta in arrivo', 'inbox'],
  ['sent', 'Inviata', 'sent'],
  ['drafts', 'Bozze', 'drafts'],
  ['archive', 'Archivio', 'archive'],
  ['spam', 'Spam', 'spam'],
  ['trash', 'Cestino', 'trash'],
  ['aurora', 'Aurora', 'custom'],
  ['famiglia', 'Famiglia', 'custom'],
  ['fatture', 'Fatture', 'custom'],
  ['notifiche', 'Notifiche', 'custom'],
  ['viaggi', 'Viaggi', 'custom'],
];

export const LABEL_COLORS = {
  aurora: 'purple',
  famiglia: 'pink',
  fatture: 'green',
  notifiche: 'cyan',
  viaggi: 'orange',
};

const SENDERS = {
  giulia: ['Giulia Rossi', 'giulia.rossi@example.com'],
  luca: ['Luca Moretti', 'luca.moretti@example.org'],
  sara: ['Sara Conti', 'sara.conti@example.com'],
  elena: ['Elena Bianchi', 'elena.bianchi@example.com'],
  davide: ['Davide Romano', 'davide.romano@example.org'],
  chiara: ['Chiara Galli', 'chiara.galli@example.com'],
  paolo: ['Paolo Serra', 'paolo.serra@example.org'],
  nonna: ['Anna Ferri', 'anna.ferri@example.com'],
  condominio: ['Condominio Via dei Tigli', 'amministrazione@example.org'],
  libreria: ['Libreria del Portico', 'ordini@example.com'],
  energia: ['Luce di Casa', 'bollette@example.org'],
  ceramica: ['Corso di ceramica', 'corsi@example.com'],
  biblioteca: ['Biblioteca civica', 'avvisi@example.org'],
  marta: [OWNER, 'marta.ferri@example.com'],
};

/**
 * `in` lists the folders and labels (default: the inbox), `thread` groups a
 * conversation, `to` adds recipients beside the owner, `body` is HTML.
 */
function mail(id, sender, date, subject, preview, o = {}) {
  const [from_name, from_email] = SENDERS[sender];
  const account = o.account ?? 'personal';
  const own = ACCOUNTS.find((a) => a.id === account);
  return {
    id,
    account_id: account,
    mailbox_ids: o.in ?? ['inbox'],
    subject,
    from_name,
    from_email,
    to: sender === 'marta' ? o.to : [`${OWNER} <${own.email}>`, ...(o.to ?? [])],
    cc: [],
    date,
    is_read: !o.unread,
    is_flagged: !!o.star,
    has_attachments: !!o.files,
    tags: [],
    preview,
    thread: o.thread ?? id,
    body: o.body ?? `<p>Ciao Marta,<br>${preview}</p><p>${from_name.split(' ')[0]}</p>`,
    files: o.files ?? [],
  };
}

const pdf = (filename, size_bytes) => ({ filename, mime_type: 'application/pdf', size_bytes });

export const MAIL = [
  mail('m1', 'giulia', jan(14, 14, 42), 'Materiali per la revisione di Aurora', 'Ho aggiornato i materiali: mancano solo le tue note.', {
    in: ['inbox', 'aurora'],
    thread: 't1',
    to: ['Luca Moretti <luca.moretti@example.org>'],
    files: [pdf('Aurora-revisione.pdf', 1887436), pdf('Aurora-calendario.pdf', 214016)],
    body:
      '<p>Ciao Marta,</p>' +
      '<p>ho aggiornato i materiali per la revisione di Aurora. La struttura è quella che avevamo deciso insieme, con la parte sui tempi spostata in fondo.</p>' +
      '<p>Mancano solo due cose:</p>' +
      '<ul><li>le tue note sulla pagina dei tempi;</li><li>la conferma dell’orario di domani: le 15:30 vanno bene a tutti?</li></ul>' +
      '<p>Se me le mandi entro le 17 le includo nella versione finale, così venerdì la presentiamo senza corse.</p>' +
      '<p>Grazie mille e a presto,<br>Giulia</p>',
  }),
  mail('m2', 'luca', jan(14, 13, 18), 'Riepilogo della riunione', 'Qui trovi le decisioni prese e i prossimi passi.', {
    in: ['inbox', 'aurora'],
    thread: 't2',
    unread: true,
  }),
  mail('m3', 'elena', jan(14, 11, 47), 'Biglietti per Torino', 'Ho trovato un treno alle 8:10, che ne dici?', {
    in: ['inbox', 'viaggi'],
    unread: true,
    star: true,
    body:
      '<p>Ciao Marta,</p><p>ho trovato un treno alle 8:10 di sabato, arriva a Torino alle 10:05. Al ritorno ce n’è uno comodo domenica alle 18:30.</p>' +
      '<p>Se ti va prenoto io stasera e poi ci dividiamo la spesa.</p><p>Un abbraccio,<br>Elena</p>',
  }),
  mail('m4', 'sara', jan(14, 10, 31), 'Spostiamo l’incontro di domani?', 'Per me andrebbe meglio alle 15:30, fammi sapere.', {
    unread: true,
    star: true,
  }),
  mail('m5', 'biblioteca', jan(14, 9, 5), 'Il libro prenotato è disponibile', 'Puoi ritirarlo al banco entro sabato.', {
    in: ['inbox', 'notifiche'],
    unread: true,
  }),
  mail('m6', 'nonna', jan(13, 19, 22), 'Pranzo di domenica', 'Faccio le lasagne, portate voi il dolce?', {
    in: ['inbox', 'famiglia'],
  }),
  mail('m7', 'davide', jan(13, 16, 4), 'Bozza del preventivo', 'Ho rivisto le voci, dimmi se ti tornano i totali.', {
    files: [pdf('Preventivo-bozza.pdf', 96256)],
  }),
  mail('m8', 'energia', jan(13, 11, 0), 'La tua bolletta di gennaio', 'La bolletta n. 1042 è disponibile in allegato.', {
    in: ['inbox', 'fatture'],
    files: [pdf('Bolletta-1042.pdf', 132096)],
  }),
  mail('m9', 'chiara', jan(12, 17, 35), 'Foto della gita al lago', 'Ne sono venute di bellissime, te le ho messe tutte insieme.', {
    star: true,
    files: [{ filename: 'foto-lago.zip', mime_type: 'application/zip', size_bytes: 8912896 }],
  }),
  mail('m10', 'ceramica', jan(12, 12, 10), 'Nuove date del corso', 'Le lezioni del giovedì riprendono la prossima settimana.', {
    in: ['inbox', 'notifiche'],
    unread: true,
  }),
  mail('m11', 'paolo', jan(12, 9, 2), 'Revisione del contratto', 'Due clausole da guardare insieme.', {
    files: [pdf('Contratto-note.pdf', 301056)],
  }),
  mail('m12', 'condominio', jan(9, 15, 30), 'Verbale dell’assemblea', 'In allegato il verbale, con le spese approvate.', {
    files: [pdf('Verbale-assemblea.pdf', 184320)],
  }),
  mail('m13', 'libreria', jan(8, 10, 12), 'Il tuo ordine è partito', 'Dovrebbe arrivare tra due o tre giorni.', {
    in: ['inbox', 'notifiche'],
  }),
  mail('m14', 'elena', jan(7, 21, 3), 'Idee per l’estate', 'Sardegna o Dolomiti? Io ho già una preferenza.', {
    in: ['inbox', 'viaggi'],
  }),
  mail('m15', 'luca', jan(6, 8, 45), 'Calendario delle consegne', 'La revisione cade a metà mese, ecco le date.', {
    in: ['inbox', 'aurora'],
  }),
  mail('m16', 'sara', dec(22, 18, 0), 'Auguri e buone feste', 'Ci risentiamo a gennaio, riposati!', {}),

  // Earlier parts of the conversations, and what is not in the inbox.
  mail('o1', 'giulia', jan(12, 9, 12), 'Materiali per la revisione di Aurora', 'Ti mando la prima versione dei materiali.', {
    thread: 't1',
    in: ['archive', 'aurora'],
  }),
  mail('o2', 'marta', jan(13, 17, 40), 'Re: Materiali per la revisione di Aurora', 'Grazie! Aggiungerei una pagina sui tempi.', {
    thread: 't1',
    in: ['sent'],
    to: ['Giulia Rossi <giulia.rossi@example.com>'],
  }),
  mail('o3', 'marta', jan(13, 18, 5), 'Riepilogo della riunione', 'Mi mandi i nomi per il verbale?', {
    thread: 't2',
    in: ['sent'],
    to: ['Luca Moretti <luca.moretti@example.org>'],
  }),
  mail('o4', 'davide', dec(18, 10, 0), 'Aurora: prima revisione', 'Appunti per quando ripartiamo a gennaio.', {
    in: ['archive', 'aurora'],
  }),
  mail('d1', 'marta', jan(13, 22, 10), 'Regalo per Chiara', 'Pensavo a un corso insieme, che ne dite', {
    in: ['drafts'],
    to: ['Elena Bianchi <elena.bianchi@example.com>'],
  }),

  // The second account, so its badge in the rail means something.
  mail('s1', 'paolo', jan(14, 12, 20), 'Firma dei documenti', 'Quando passi in studio?', { account: 'studio', unread: true }),
  mail('s2', 'davide', jan(14, 8, 55), 'Fattura di dicembre', 'Confermo il pagamento.', { account: 'studio', unread: true, in: ['inbox', 'fatture'] }),
  mail('s3', 'chiara', jan(13, 14, 30), 'Riunione di redazione', 'Ti giro l’ordine del giorno.', { account: 'studio' }),
];
