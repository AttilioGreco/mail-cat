# Website screenshots

Pictures of the real UI on invented mail: no Tauri, no server, no real data.
The frontend is built with a fake backend injected in the page and driven in a
headless Chrome over the DevTools protocol.

```
just screenshots   # or: node tools/screenshots/take.mjs
```

Needs Node 22+, the frontend dependencies (`bun install` in `crates/mc-ui/src-ui`),
Google Chrome (`CHROME=/path/to/chrome` to pick another) and the Noto Sans font.
The PNGs (1440x900 at 2x) go to `target/screenshots/`. Each release attaches them
to the GitHub release (`.github/workflows/release.yml`).

| File | Content |
| --- | --- |
| `mail.js`, `calendar.js` | the invented data |
| `backend.js` | the fake `invoke`, the frozen clock |
| `shots.mjs` | what each picture shows |
| `take.mjs` | builds, serves, takes the pictures, checks them |
| `page.js`, `cdp.mjs`, `vite.config.mjs` | helpers |

## Adding a shot

Add an entry to `SHOTS` in `shots.mjs`: a file name, a theme and the steps that
bring the app to the wanted state. Steps wait for what they need (`shot.until`,
`shot.$`, `shot.button` from `page.js`), never for a fixed time.

A run fails if the page requests anything outside the local build, shows an
address that is not on example.com or example.org, throws, or calls a command
`backend.js` does not know. Answer a new command with invented data, or list it
in `EMPTY` if the UI can do without.
