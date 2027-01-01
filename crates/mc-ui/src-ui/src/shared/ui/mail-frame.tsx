import type { CSSProperties, Ref } from 'react';
import { emit } from '@tauri-apps/api/event';

interface MailFrameProps {
  /** Already sanitized: the frame isolates a mail, it does not clean it. */
  html: string;
  css: string;
  title: string;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<HTMLIFrameElement>;
  onLoad?: (doc: Document) => void;
}

/**
 * Someone else's HTML, which runs no script and leads nowhere by itself: a
 * clicked link becomes an "open-link" event, whatever the system.
 *
 * The event has two sources because no engine offers both. WebKit (Linux, macOS)
 * keeps the clicks of a frame without scripts to itself, but lets `links.rs`
 * stop the navigation. WebView2 (Windows) reports only the main frame's
 * navigations there, but delivers the clicks here; those it does not are
 * stopped by the CSP, which on Windows lets no frame leave the app.
 */
export function MailFrame({ html, css, title, className, style, ref, onLoad }: MailFrameProps) {
  // Without a base of its own the frame takes the app's, and a link such as
  // "#top" or "page.html" would load Mail Cat inside the mail.
  const page = `<!doctype html><html><head><meta charset="utf-8"><base href="about:srcdoc"><style>${css}</style></head><body>${html}</body></html>`;
  return (
    <iframe
      ref={ref}
      title={title}
      srcDoc={page}
      // Never `allow-scripts`: together with this it would lift the sandbox.
      sandbox="allow-same-origin"
      className={className}
      style={style}
      onLoad={(e) => {
        const doc = e.currentTarget.contentDocument;
        if (!doc) return;
        doc.addEventListener('click', reportLink);
        doc.addEventListener('auxclick', reportLink);
        onLoad?.(doc);
      }}
    />
  );
}

function reportLink(e: MouseEvent) {
  const link = (e.target as Element | null)?.closest?.('a, area');
  if (!link) return;
  e.preventDefault();
  // The right button opens a menu, not the link.
  const address = (link as HTMLAnchorElement).href;
  if (e.button !== 2 && /^(https?|mailto|tel):/i.test(address)) void emit('open-link', address);
}
