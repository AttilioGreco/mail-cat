// Invented calendars and one week of events, shaped like the DTOs of
// crates/mc-ui/src/commands/dav.rs (camelCase, RFC 3339 times).

const calendar = (collection, name, color) => ({
  collection,
  name,
  color,
  timezone: 'Europe/Rome',
  readOnly: false,
  ownership: 'own',
  holdsEvents: true,
});

export const CALENDARS = {
  personal: [calendar('/personale/', 'Personale', '#7c8cf8'), calendar('/famiglia/', 'Famiglia', '#e5739d')],
  studio: [calendar('/lavoro/', 'Lavoro', '#3faf7c'), calendar('/aurora/', 'Progetto Aurora', '#b07be8')],
};

const occurrence = (calendarId, summary, start, end, extra = {}) => ({
  calendar: calendarId,
  href: `${calendarId}${summary.replaceAll(' ', '-')}.ics`,
  summary,
  start: start.toISOString(),
  end: end.toISOString(),
  allDay: false,
  recurring: false,
  location: null,
  status: 'CONFIRMED',
  description: null,
  conferenceUrl: null,
  dirty: false,
  pushFailed: null,
  ...extra,
});

/** `[from, to]` as hours of January 2026, e.g. 9.5 is half past nine. */
const at = (calendarId, day, from, to, summary, location = null) => {
  const time = (h) => new Date(2026, 0, day, Math.floor(h), (h % 1) * 60);
  return occurrence(calendarId, summary, time(from), time(to), { location });
};

export const EVENTS = {
  personal: [
    at('/personale/', 12, 8, 9, 'Nuoto', 'Piscina comunale'),
    at('/personale/', 13, 18.5, 20, 'Corso di ceramica', 'Laboratorio in via Roma'),
    at('/famiglia/', 16, 17, 18, 'Veterinario con Briciola'),
    at('/famiglia/', 18, 12.5, 15, 'Pranzo dalla nonna'),
    occurrence('/famiglia/', 'Gita a Torino', new Date(Date.UTC(2026, 0, 17)), new Date(Date.UTC(2026, 0, 19)), { allDay: true }),
  ],
  studio: [
    at('/lavoro/', 12, 10, 11, 'Riunione di redazione', 'Sala grande'),
    at('/aurora/', 13, 11, 13, 'Bozze di Aurora'),
    at('/lavoro/', 14, 9.5, 10.5, 'Chiamata con Davide'),
    at('/aurora/', 14, 15.5, 17, 'Punto con Giulia e Luca', 'Studio'),
    at('/lavoro/', 15, 14, 15.5, 'Firma dei documenti', 'Da Paolo Serra'),
    at('/aurora/', 16, 10, 12, 'Revisione Aurora', 'Sala grande'),
  ],
};
