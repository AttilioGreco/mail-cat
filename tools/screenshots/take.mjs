// Takes the screenshots of the website: node tools/screenshots/take.mjs
// It never talks to a mail-cat server nor reads its files: the UI runs in Chrome
// on the invented data of this folder, and the guards below fail the run if
// anything else shows up.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openTab, startChrome } from './cdp.mjs';
import { SHOTS } from './shots.mjs';
import { config, ui, vite } from './vite.config.mjs';

const out = path.resolve(import.meta.dirname, '../../target/screenshots');
const ALLOWED_DOMAINS = ['example.com', 'example.org'];
const WIDTH = 1440;
const HEIGHT = 900;

const helpers = await readFile(`${import.meta.dirname}/page.js`, 'utf8');

// Everything a reader could see: text and field values, frames included.
const VISIBLE_TEXT = `(() => {
  const read = (doc) => [
    doc.body.innerText,
    ...[...doc.querySelectorAll('input, textarea')].map((field) => field.value),
    ...[...doc.querySelectorAll('iframe')].map((frame) => {
      if (!frame.contentDocument) throw new Error('a frame cannot be inspected');
      return read(frame.contentDocument);
    }),
  ].join('\\n');
  return read(document);
})()`;

// Resolves once fonts are in and the page has stopped changing.
const SETTLED = `(async () => {
  await document.fonts.ready;
  const state = () => document.body.innerHTML + [...document.querySelectorAll('iframe')]
    .map((f) => f.style.height + f.contentDocument?.body?.innerHTML).join();
  let last = state();
  for (let quiet = 0, tries = 0; quiet < 6; tries++) {
    if (tries > 200) throw new Error('the page never settled');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const now = state();
    quiet = now === last ? quiet + 1 : 0;
    last = now;
  }
})()`;

const KEYS = { Enter: { windowsVirtualKeyCode: 13, code: 'Enter', key: 'Enter', text: '\r' } };

async function take(chrome, origin, shot) {
  const tab = await openTab(chrome.host);
  const problems = [];

  // Guard 1: nothing but the local build is fetched.
  const local = (url) => url.startsWith(`${origin}/`) || /^(data|blob|about):/.test(url);
  tab.on('Fetch.requestPaused', ({ requestId, request }) => {
    const allowed = local(request.url);
    if (!allowed) problems.push(`request to ${request.url}`);
    tab
      .send(allowed ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
        requestId,
        ...(!allowed && { errorReason: 'BlockedByClient' }),
      })
      .catch((error) => problems.push(error.message));
  });
  tab.on('Network.webSocketCreated', ({ url }) => problems.push(`WebSocket to ${url}`));
  // Guard 3, first half: uncaught errors and rejections.
  tab.on('Runtime.exceptionThrown', ({ exceptionDetails: e }) => {
    problems.push(`page error: ${e.exception?.description ?? e.text}`);
  });

  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await tab.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const actions = {
    run: (code) => evaluate(`(async () => { ${code} })()`),
    type: (text) => tab.send('Input.insertText', { text }),
    press: async (name) => {
      await tab.send('Input.dispatchKeyEvent', { type: 'keyDown', ...KEYS[name] });
      await tab.send('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[name] });
    },
  };

  try {
    await tab.send('Runtime.enable');
    await tab.send('Page.enable');
    await tab.send('Network.enable');
    await tab.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await tab.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 2,
      mobile: false,
    });
    await tab.send('Emulation.setLocaleOverride', { locale: 'it-IT' });
    await tab.send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Rome' });
    await tab.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: helpers });
    await tab.send('Page.navigate', { url: `${origin}/?theme=${shot.theme}` });

    try {
      // The navigation may still be replacing the blank page.
      for (let i = 0; !(await evaluate(`location.origin === '${origin}' && !!window.shot`)); i++) {
        if (i > 200) throw new Error('the page did not load');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      await actions.run(`await shot.$('[data-row]');`);
      await shot.steps(actions);
      await evaluate(SETTLED);
    } catch (error) {
      problems.push(error.message);
    }

    // Guard 2: only invented addresses are on screen.
    const text = await evaluate(VISIBLE_TEXT);
    for (const [address, domain] of text.matchAll(/[\w.%+-]+@([\w-]+(?:\.[\w-]+)+)/g)) {
      if (!ALLOWED_DOMAINS.includes(domain.toLowerCase())) problems.push(`address on screen: ${address}`);
    }
    // Guard 3, second half: commands the fake backend did not know.
    for (const command of await evaluate('window.__unknownCommands ?? []')) {
      problems.push(`unknown command: ${command}`);
    }

    const picture = problems.length ? null : await tab.send('Page.captureScreenshot', { format: 'png' });
    if (problems.length) throw new Error(`${shot.name}:\n  ${[...new Set(problems)].join('\n  ')}`);
    await writeFile(`${out}/${shot.name}.png`, Buffer.from(picture.data, 'base64'));
    console.log(`${out}/${shot.name}.png`);
  } finally {
    await tab.close();
  }
}

async function main() {
  const dist = await mkdtemp(`${tmpdir()}/mail-cat-shots-ui-`);
  let server;
  let chrome;
  try {
    await mkdir(out, { recursive: true });
    // A failed run must not leave the pictures of an earlier one behind.
    await Promise.all(SHOTS.map((s) => rm(`${out}/${s.name}.png`, { force: true })));
    // Tailwind looks for the classes to generate from the working directory.
    process.chdir(ui);
    await vite.build(config(dist));
    server = await vite.preview(config(dist));
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
    chrome = await startChrome();
    for (const shot of SHOTS) await take(chrome, origin, shot);
  } finally {
    await chrome?.stop();
    await server?.close();
    await rm(dist, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
