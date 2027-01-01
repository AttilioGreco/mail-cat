// A headless Chrome with a throwaway profile, driven over the DevTools protocol.
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const CANDIDATES = process.env.CHROME ? [process.env.CHROME] : ['google-chrome-stable', 'google-chrome'];

/** Starts one candidate; resolves to the process and its DevTools host, or null if not installed. */
function launch(binary, profile) {
  const child = spawn(
    binary,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--hide-scrollbars',
      '--no-first-run',
      '--lang=it-IT',
      // Second fence beside the interception in take.mjs: no name resolves.
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${binary} did not start:\n${output}`));
    }, 20_000);
    const done = (settle, value) => {
      clearTimeout(timer);
      settle(value);
    };
    child.on('error', (error) => done(error.code === 'ENOENT' ? resolve : reject, error.code === 'ENOENT' ? null : error));
    child.on('exit', (code) => done(reject, new Error(`${binary} exited with ${code}:\n${output}`)));
    child.stderr.on('data', (data) => {
      output += data;
      const match = output.match(/ws:\/\/([^/]+)\//);
      if (match) done(resolve, { child, host: match[1] });
    });
  });
}

export async function startChrome() {
  const profile = await mkdtemp(`${tmpdir()}/mail-cat-shots-chrome-`);
  const remove = () => rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  let browser = null;
  try {
    for (const binary of CANDIDATES) if ((browser = await launch(binary, profile))) break;
    if (!browser) throw new Error(`no Chrome found (tried ${CANDIDATES.join(', ')}); set CHROME`);
  } catch (error) {
    await remove();
    throw error;
  }
  const { child, host } = browser;
  return {
    host,
    async stop() {
      const exited = new Promise((resolve) => (child.exitCode === null ? child.once('exit', resolve) : resolve()));
      child.kill();
      await exited;
      await remove();
    },
  };
}

/** A new tab, as `send(method, params)` plus `on(event, handler)`. */
export async function openTab(host) {
  const target = await (await fetch(`http://${host}/json/new?about:blank`, { method: 'PUT' })).json();
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('cannot reach the Chrome tab'));
  });
  let last = 0;
  const pending = new Map();
  const handlers = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return handlers.get(message.method)?.(message.params);
    const { resolve, reject, method } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(`${method}: ${message.error.message}`));
    else resolve(message.result);
  };
  return {
    on: (event, handler) => handlers.set(event, handler),
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++last;
        const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 30_000);
        pending.set(id, {
          method,
          resolve: (v) => (clearTimeout(timer), resolve(v)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        });
        socket.send(JSON.stringify({ id, method, params }));
      }),
    async close() {
      socket.close();
      await fetch(`http://${host}/json/close/${target.id}`);
    },
  };
}
