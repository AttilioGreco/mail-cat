# Google OAuth verification

What Google checks before it removes the "unverified app" warning and the limit of 100 new users, and the texts to paste. Requirements read on 1 January 2027; check the pages linked at the end before submitting.

## Scopes

| Scope | Kind |
| --- | --- |
| `https://mail.google.com/` | restricted |
| `https://www.googleapis.com/auth/calendar` | sensitive |
| `https://www.googleapis.com/auth/carddav` | see the console, which marks it when you add it |

They must be the same in `crates/mc-infrastructure/src/oauth/presets.rs`, in the Google Cloud console, in the privacy policy and in the video.

## Already in place

- Home page on our domain, public, describing the app and its use of Google data: <https://mail-cat.crazylinux.it/>.
- Privacy policy on the same domain, linked from the home page, with access, use, storage, sharing, deletion and Limited Use: <https://mail-cat.crazylinux.it/privacy/#google>.
- Notice in the app right before the consent page (`AddAccountDialog.tsx`).
- Tokens in the system keychain; removing an account deletes its data.

## Project and clients

The Cloud project belongs to an account used only for Mail Cat, never a personal one: a suspension must not take someone's mailbox with it. In a new project:

1. Enable the Google Calendar, CalDAV and CardDAV APIs (the app calls all three; IMAP and SMTP need none).
2. Create an OAuth client of type **Desktop app**.
3. Put its ID and secret in `.envrc` and in the GitHub secrets (`docs/release.md`), then release.

A refresh token works only with the client that obtained it, so every Google account must sign in again after the change. Delete the old client once everyone has.

## To do by hand

1. Verify `crazylinux.it` in [Search Console](https://search.google.com/search-console) (DNS record) with a Google account that is Owner or Editor of the Cloud project.
2. In the Cloud console, Google Auth Platform, Branding: name `Mail Cat` (the same as on the site), a support email, the logo (`crates/mc-ui/icons/128x128.png`), home page, privacy policy `https://mail-cat.crazylinux.it/privacy/`, terms, authorized domain `crazylinux.it`, developer contact.
3. Data Access: add exactly the three scopes above and paste the justifications.
4. Audience: External, In production.
5. Record the video, upload it to YouTube as Unlisted, paste the link, submit. Answer Google's emails: the review stops until you do.

## Justifications

`https://mail.google.com/`

> Mail Cat is an open source desktop email client for Linux, Windows and macOS. Users read, search, compose, send, label, move and permanently delete their email in its interface. It connects to Gmail over IMAP (imap.gmail.com) and SMTP (smtp.gmail.com) with SASL XOAUTH2, like other desktop clients. According to the Gmail documentation, https://mail.google.com/ is the scope for IMAP and SMTP access; narrower scopes such as gmail.modify work only with the Gmail API. Messages are stored only on the user's computer. The app connects directly to Google: the developer runs no server and never receives user data.

`https://www.googleapis.com/auth/calendar`

> Mail Cat shows the user's calendars next to their email, sends event reminders, and lets the user create, edit and delete events. It syncs in both directions over CalDAV, so read-only access is not sufficient. Calendar data is stored only on the user's computer.

`https://www.googleapis.com/auth/carddav`

> Mail Cat shows the user's contacts, completes recipients while writing an email, and lets the user edit contacts. It syncs in both directions over CardDAV, and this is the scope for that protocol. Contact data is stored only on the user's computer.

## Video

Use a test account with invented mail, and an English interface for both the app and Google's page (language menu, bottom left).

1. The home page, then the app, with the name Mail Cat visible.
2. Settings, Accounts, Add account, Google: show the notice and click the sign-in button.
3. In the browser, show the **whole address bar with `client_id`**, then the consent page with the app name and every permission. Accept.
4. Gmail: open a message, search, reply and send, change a label, move to Trash, delete for good.
5. Calendar: show the events, create one, change it, and show it in Google Calendar.
6. Contacts: show the list, complete a recipient, edit a contact.
7. Remove the account from the app.

Screenshots are not among the requirements.

## Security assessment

Restricted scopes can also require a yearly assessment by an external lab (CASA), at the developer's expense. Google's text asks for it when restricted data is stored on, or sent through, servers. Mail Cat has none, so state it clearly in the justification, but Google's pages do not say that local-only apps are exempt: the review team decides, and contacts you if it is needed.

## Times

Google says a few days for the brand, up to 10 days for sensitive scopes and several weeks for restricted ones.

## Sources

- [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Verification requirements](https://support.google.com/cloud/answer/13464321)
- [Security assessment](https://support.google.com/cloud/answer/13465431)
- [Google Workspace user data and developer policy](https://developers.google.com/gmail/api/policy)
- [Scope for IMAP and SMTP](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol)
