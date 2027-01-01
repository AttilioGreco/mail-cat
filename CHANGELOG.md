# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.4.0-rc.3] - 2027-01-01

### Fixed

- On Windows, notifications come from Mail Cat instead of PowerShell.
- The Windows installer has the icon of the app, and asks Windows to refresh the icon of an updated one.

## [0.4.0-rc.2] - 2027-01-01

### Added

- Before the Google sign-in, the app says what it will access and why, with a link to the privacy policy.

### Changed

- The app has a new icon: the cat of the other Cat apps, peeking out of an envelope.

### Fixed

- An account whose sign-in belongs to an older version of the app's Google or Microsoft registration offers to sign in again, instead of a server restart that did not help.
- Adding the first account on a new installation no longer fails because the configuration folder does not exist.

## [0.4.0-rc.1] - 2027-01-01

### Added

- The app is available in English and Italian, follows the system's language, and can be changed in Settings, Appearance.
- Notifications, errors and the "On … wrote:" line of replies follow the language of the app. The Windows installer speaks English and Italian.
- Errors show only the sentence written for the user, without the technical wrapping around it.
- `mc watch-unread --json` streams Inbox unread counts across accounts.
- Hovering or clicking a suggested label shows why it is suggested: sender, mailing list, words, similar mail or a label it often goes with.
- From those reasons you can stop a label being suggested or applied for a sender, a mailing list or together with another label. The label settings list the switched-off rules and turn them back on, as does `mc labels rules`.
- A label you take off two of the last five messages it was applied to automatically is paused: it is only suggested until you resume it in the label settings.
- The message list shows the first words of each message; conversations also show their labels, star and attachments.
- Open messages and conversations list their attachments. Clicking one downloads it from the mail server and saves it to the downloads folder.
- While you write, Mail Cat points out an attachment you mention but did not add, and recipients outside your contacts when there are several.
- Clicking a link in a mail says which site it goes to, and asks, before opening it in the system's browser. It warns when the mail shows one address and the link leads to another, or when the address may imitate another one. An email address opens the composer. Web addresses in plain-text mail are links too.
- A forward can leave out the original's text and keep its files. A reply can add the other recipients of the original with one click.

### Changed

- Writing no longer covers the mail. A reply opens under the message it answers, a new mail and a forward take the reading column, and "Espandi" gives them more room.
- Opening another mail puts the one being written aside, under "Scrivi", ready to be resumed. Starting a second one saves the first to Drafts.
- Closing the composer keeps the draft without asking; "Elimina" deletes it, after a confirmation.
- Formatting appears on the selected text, or in a bar opened with "Formato".
- A message and a conversation open in the same reader. A message that is part of a conversation says so and can show the rest; a search steps through the messages it found in a conversation.
- Deleting for good asks first, from Trash too.
- The words of a search are marked in the open mail too.
- Search follows the selected message or conversation view and restores the open mail when closed.
- The mail list is grouped by day and can be filtered by unread status or star.
- Messages, conversations and search results now share the same row height, labels, attachment, star, preview and context menu.
- Adding an account no longer applies labels to or archives the mail it already had: that mail gets suggestions only. Automatic labels start with mail received after the account was added.
- Label suggestions can use consistent sender and List-ID histories within each training group. Word scoring discounts quoted replies and signatures and limits predictions based only on label prevalence or broad headers.

### Fixed

- Windows: the server starts on a computer without the Visual C++ runtime ("MSVCP140_1.dll was not found"); the installer now includes it.
- A link in a mail no longer opens the site inside the mail itself.
- Backspace in an empty recipient field selects the last recipient, and a second one removes it.
- With several messages or conversations selected, archive, spam, read, star and label act on all of them, not on the open one only.
- Archiving a conversation leaves its sent and already archived messages where they are.
- Acting on a conversation opened or found in Trash or Spam no longer reaches its messages that are still in other folders.
- Under the unread filter, the open message stays in the list until another one is opened.
- Opening a conversation downloads the message bodies that are still missing, and messages expanded in it stay expanded when it refreshes.
- Lists in HTML messages are indented, so numbers and bullets no longer touch or overrun the edge of the message, and the body has slightly wider margins.
- Rebuilding the message index, as after a change of model, no longer applies labels to or archives recent mail that was already there. Neither does fetching the body of such mail, by opening it or in the background. Only newly arrived mail waits for its body or vector, for up to 24 hours. Restarting, changing the model or turning embeddings on or off ends the wait and leaves the message where it is.

## [0.3.0] - 2026-12-27

### Added
- `mc calendars watch` prints a line whenever calendars change (`--json`: one object per line).
- `mc events list` without an account lists the events of every account; each event names its account.
- The window takes its colours from `~/.config/mail-cat/theme.json`, or from `~/.config/desktop-theme.json`, shared with other apps (`~/.config` is the Linux path; macOS and Windows use the user's configuration directory). Colours picked in the settings still win.
- `mc events add` and `update` take `--reminder MINUTES`, and `update` takes `--no-reminders`.

## [0.2.1] - 2026-12-23

### Fixed
- Release builds: `@tauri-apps/api` and `@tauri-apps/cli` follow the `tauri` crate to 2.13, since `tauri build` refuses mismatched minor versions. v0.2.0 was tagged but never published for this reason.

## [0.2.0] - 2026-12-22

### Added
- A Nix package, with modules for NixOS (`programs.mail-cat`) and home-manager (`services.mail-cat`), and a `nix develop` shell. The deb, rpm and AppImage do not start on NixOS.

### Changed
- `MAILCAT_MANAGE_SERVICE=0` stops the window from installing or starting the server's user service, for packages whose service is set up by someone else.
- `mail-cat-server --version` and `mc --version` take the commit from `MAILCAT_COMMIT` and `MAILCAT_COMMIT_DATE` when built outside a git checkout.

### Fixed
- The build again: fastembed 7.8 needs its `onig` feature, or tokenizers does not compile.

## [0.2.0-rc.2] - 2026-11-08

### Added
- Contacts and calendars: two-way CardDAV/CalDAV sync (Google included), with a calendar section, agenda pane, contact card and contacts section.
- Subscribe to colleagues' calendars.
- Calendar reminders as desktop notifications.
- Sync contacts and calendars on demand (button, F9), with the last sync time.
- Per-feature contacts/calendar permissions, with re-authorization from settings.
- `mc` CLI: contacts and calendars commands.

### Changed
- The server no longer listens on a network port: the app, the CLI and the server talk over a local socket (Unix socket, named pipe on Windows), usable only by the user who runs the server.
- Config key `grpc_addr` replaced by the optional `socket_path`; `MAILCAT_SERVER_URL` replaced by `MAILCAT_SOCKET`, and `mc --server` by `mc --socket`.

### Fixed
- Calendar events no longer shift by an hour on DST days.
- Recurring series split by the server are read correctly, and unreadable events are kept.
- A local contact/event edit is never overwritten while a sync conflict is being resolved.

## [0.1.3-rc.3] - 2026-11-07

## [0.1.3-rc.2] - 2026-11-07

## [0.1.3-rc.1] - 2026-11-07

## [0.1.2] - 2026-11-06

## [0.1.1] - 2026-11-06

## [0.1.0] - 2026-11-06

First public release.

### Added
- IMAP and JMAP accounts, Gmail and Microsoft through OAuth, with background sync that keeps running when the window is closed.
- Desktop app for Linux (AppImage, deb, rpm), macOS (Apple Silicon) and Windows, with the server and the `mc` CLI bundled.
- In-app updates: the app shows when a new version is available and installs it on confirmation.
- The server starts automatically at login (systemd user unit, LaunchAgent, Scheduled Task).
- Visual HTML compose editor, markdown as an advanced mode.
- Labels: suggestions and auto-labelling (naive Bayes plus local embeddings), discovery of new labels, rename/move/merge/delete across accounts, label by sender, labels page with colors.
- Search with Gmail-style operators (`from:`, `is:unread`, `filename:`, labels).
- `mc` CLI: accounts, mailboxes, label curation plans with undo.
