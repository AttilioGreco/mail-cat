// Builds the real UI with the fake backend in front of it. Used by take.mjs.
import { createRequire } from 'node:module';
import path from 'node:path';

export const ui = path.resolve(import.meta.dirname, '../../crates/mc-ui/src-ui');
const load = (name) => import(createRequire(`${ui}/package.json`).resolve(name));
export const vite = await load('vite');
const { default: react } = await load('@vitejs/plugin-react');

const fakeBackend = {
  name: 'fake-tauri-backend',
  transformIndexHtml: {
    order: 'pre',
    // A module ahead of the app's own: modules run in document order.
    handler: () => [
      {
        tag: 'script',
        attrs: { type: 'module', src: path.relative(ui, `${import.meta.dirname}/backend.js`) },
        injectTo: 'head-prepend',
      },
    ],
  },
};

export const config = (outDir) => ({
  configFile: false,
  envDir: false,
  root: ui,
  logLevel: 'warn',
  plugins: [react(), fakeBackend],
  resolve: { alias: { '@': `${ui}/src` }, dedupe: ['@codemirror/state', '@codemirror/view'] },
  build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 5000 },
  preview: { host: '127.0.0.1', port: 5199, strictPort: false },
});
