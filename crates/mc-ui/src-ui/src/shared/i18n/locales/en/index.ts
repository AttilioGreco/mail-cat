import account from './account.json';
import accountRail from './account-rail.json';
import agendaPane from './agenda-pane.json';
import appUpdate from './app-update.json';
import autoLabel from './auto-label.json';
import calendar from './calendar.json';
import common from './common.json';
import composeMessage from './compose-message.json';
import contacts from './contacts.json';
import dates from './dates.json';
import editContact from './edit-contact.json';
import editEvent from './edit-event.json';
import folderBar from './folder-bar.json';
import keyboardShortcuts from './keyboard-shortcuts.json';
import labels from './labels.json';
import manageAccounts from './manage-accounts.json';
import manageFolders from './manage-folders.json';
import manageLabels from './manage-labels.json';
import manageServer from './manage-server.json';
import message from './message.json';
import messageActions from './message-actions.json';
import messageList from './message-list.json';
import messagePane from './message-pane.json';
import openLink from './open-link.json';
import searchMessages from './search-messages.json';
import serverAutostart from './server-autostart.json';
import settings from './settings.json';
import shared from './shared.json';
import syncDav from './sync-dav.json';

/** One namespace per slice, named after it. */
export default {
  account,
  'account-rail': accountRail,
  'agenda-pane': agendaPane,
  'app-update': appUpdate,
  'auto-label': autoLabel,
  calendar,
  common,
  'compose-message': composeMessage,
  contacts,
  dates,
  'edit-contact': editContact,
  'edit-event': editEvent,
  'folder-bar': folderBar,
  'keyboard-shortcuts': keyboardShortcuts,
  labels,
  'manage-accounts': manageAccounts,
  'manage-folders': manageFolders,
  'manage-labels': manageLabels,
  'manage-server': manageServer,
  message,
  'message-actions': messageActions,
  'message-list': messageList,
  'message-pane': messagePane,
  'open-link': openLink,
  'search-messages': searchMessages,
  'server-autostart': serverAutostart,
  settings,
  shared,
  'sync-dav': syncDav,
};
