// A fake Tauri backend, injected in the page before the app starts: it answers
// `invoke` from the invented data, so the real UI runs with no server.
// The page URL picks the theme: ?theme=dark or ?theme=light.
import { ACCOUNTS, FOLDERS, LABEL_COLORS, MAIL, OWNER, signatureHtml } from './mail.js';
import { CALENDARS, EVENTS } from './calendar.js';

// A frozen clock, so that two runs give the same pictures.
const RealDate = Date;
const NOW = new RealDate(2026, 0, 14, 14, 50).getTime();
window.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length ? args : [NOW]));
  }
  static now() {
    return NOW;
  }
};

const theme = new URLSearchParams(location.search).get('theme') ?? 'light';
localStorage.clear();
localStorage.setItem('mc.appTheme', theme);
// The app follows the system's languages, and Chrome takes those from the machine: the shots are Italian everywhere.
localStorage.setItem('mc.language', 'it');
localStorage.setItem('mc.sidebarWidth', '200');
localStorage.setItem('mc.messageListWidth', '380');
localStorage.setItem(
  'mail-cat.session',
  JSON.stringify({ state: { selectedAccountId: 'personal', selectedMailboxId: 'inbox', conversationMode: true }, version: 0 }),
);

// Nothing moves or blinks while a picture is taken, and the font is the same
// here and on the CI runner.
const style = document.createElement('style');
style.textContent = `
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  body { font-family: 'Noto Sans', system-ui, sans-serif !important; }
`;
document.head.append(style);

const byId = (id) => MAIL.find((m) => m.id === id);
const inMailbox = (accountId, mailboxId) =>
  MAIL.filter((m) => m.account_id === accountId && m.mailbox_ids.includes(mailboxId)).sort(newestFirst);
const newestFirst = (a, b) => (a.date < b.date ? 1 : -1);
const threadOf = (id) => MAIL.filter((m) => m.thread === byId(id).thread).sort((a, b) => -newestFirst(a, b));
const union = (items) => [...new Set(items.flat())];

const summary = ({ body: _body, files: _files, thread: _thread, cc: _cc, ...m }) => m;
const attachments = (m) =>
  m.files.map((f, i) => ({ id: `${m.id}-${i}`, is_inline: false, content_id: null, ...f }));
const full = (m) => ({
  ...summary(m),
  cc: m.cc,
  html_body: m.body,
  text_body: m.preview,
  rfc_message_id: null,
  in_reply_to: null,
  references: [],
  attachments: attachments(m),
});

const mailboxes = (accountId) =>
  FOLDERS.map(([id, name, type]) => {
    const messages = inMailbox(accountId, id);
    return {
      id,
      account_id: accountId,
      path: name,
      display_path: name,
      display_name: name,
      mailbox_type: type,
      total_messages: messages.length,
      unread_messages: messages.filter((m) => !m.is_read).length,
      subscribed: true,
    };
  });

// A conversation covers all its messages, wherever they are filed.
const conversation = (newest) => {
  const all = threadOf(newest.id);
  return {
    thread_id: newest.thread,
    account_id: newest.account_id,
    subject: newest.subject,
    message_count: all.length,
    unread_count: all.filter((m) => !m.is_read).length,
    last_message_at: newest.date,
    latest_sender: newest.from_name,
    sample_message_id: newest.id,
    mailbox_ids: union(all.map((m) => m.mailbox_ids)),
    tags: [],
    is_flagged: all.some((m) => m.is_flagged),
    has_attachments: all.some((m) => m.has_attachments),
    preview: newest.preview,
  };
};
const conversations = (messages) =>
  messages.filter((m, i) => messages.findIndex((x) => x.thread === m.thread) === i).map(conversation);

function search({ query }) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const marked = new RegExp(words.join('|'), 'gi');
  return MAIL.filter((m) => m.account_id === 'personal')
    .filter((m) => words.every((w) => `${m.from_name} ${m.subject} ${m.preview}`.toLowerCase().includes(w)))
    .sort(newestFirst)
    .map((m) => ({
      message_id: m.id,
      mailbox_ids: m.mailbox_ids,
      score: 1,
      snippet: m.preview.replace(marked, '<b>$&</b>'),
      subject: m.subject,
      from_name: m.from_name,
      from_email: m.from_email,
      date: new RealDate(m.date).getTime() / 1000,
      message: summary(m),
      conversation: conversation(m),
    }));
}

function prepareCompose({ mode, messageId }) {
  const source = messageId ? byId(messageId) : null;
  const reply = mode === 'reply' || mode === 'replyAll';
  const accountId = source?.account_id ?? 'personal';
  return {
    draftId: null,
    accountId,
    identities: ACCOUNTS.map((a) => ({
      accountId: a.id,
      displayName: OWNER,
      email: a.email,
      signatureHtml: signatureHtml(a.id),
    })),
    to: reply ? [`${source.from_name} <${source.from_email}>`] : [],
    cc: [],
    bcc: [],
    subject: source ? `Re: ${source.subject}` : '',
    body: '',
    bodyKind: 'html',
    quotedHtml: source ? `<blockquote>${source.body}</blockquote>` : null,
    signatureHtml: signatureHtml(accountId),
    forwardedAttachments: [],
    inlineImages: [],
    mode,
    sourceMessageId: messageId ?? null,
  };
}

const COMMANDS = {
  list_accounts: () =>
    ACCOUNTS.map((a) => ({ ...a, status: 'active', mailbox_model: 'labels', supports_tags: true, auth: null })),
  list_mailboxes: ({ accountId }) => mailboxes(accountId),
  list_label_colors: () => LABEL_COLORS,
  list_messages: ({ accountId, mailboxId }) => inMailbox(accountId, mailboxId).map(summary),
  list_conversations: ({ accountId, mailboxId }) => conversations(inMailbox(accountId, mailboxId)),
  get_thread: ({ messageId }) => threadOf(messageId).map(full),
  get_message: ({ messageId }) => full(byId(messageId)),
  search_messages: search,
  list_calendars: ({ accountId }) => CALENDARS[accountId],
  list_events: ({ accountId, from, to }) => EVENTS[accountId].filter((e) => e.end > from && e.start < to),
  prepare_compose: prepareCompose,
  save_draft: () => 'draft-1',
  search_contacts: () => [],
  lookup_contact: () => null,
  desktop_theme: () => null,
};

// The only commands allowed to answer nothing. Any other unknown one fails the
// run: add it above with invented data, or here if the UI can do without.
const EMPTY = {
  set_language: null,
  get_message_tags: { suggestions: [], auto: [] },
  list_label_proposals: [],
  suggest_messages: [],
  start_watching: null,
  stop_watching: null,
  start_auth_watch: null,
  stop_auth_watch: null,
  start_sync_watch: null,
  stop_sync_watch: null,
  start_dav_watch: null,
  stop_dav_watch: null,
  take_pending_deep_link: null,
  take_server_service_error: null,
  take_server_version_mismatch: null,
  'plugin:event|listen': 0,
  'plugin:event|unlisten': null,
  'plugin:updater|check': null,
};

window.__unknownCommands = [];
let callbacks = 0;
window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
window.__TAURI_INTERNALS__ = {
  metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
  transformCallback: () => ++callbacks,
  unregisterCallback() {},
  convertFileSrc: (path) => path,
  invoke: async (command, args = {}) => {
    if (Object.hasOwn(COMMANDS, command)) return structuredClone(COMMANDS[command](args));
    if (Object.hasOwn(EMPTY, command)) return structuredClone(EMPTY[command]);
    window.__unknownCommands.push(command);
    throw new Error(`the fake backend does not know "${command}"`);
  },
};
