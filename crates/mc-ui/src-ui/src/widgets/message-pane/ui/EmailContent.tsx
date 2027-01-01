import { useCallback, useEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { useThemeStore } from '@/entities/theme';
import { Highlight } from '@/shared/ui/highlight';
import { MailFrame } from '@/shared/ui/mail-frame';
import { splitLinks } from '../lib/splitLinks';
import { markWords } from '../lib/markWords';
import { useTranslation } from 'react-i18next';

interface EmailContentProps {
  htmlBody?: string | null;
  textBody?: string | null;
  /** Words to mark: those of the search that found the message. */
  words?: readonly string[];
  className?: string;
}

const BASE_CSS = `
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{overflow:hidden}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;
       font-size:14px;line-height:1.6;word-break:break-word;padding:16px 24px}
  ul,ol{padding-left:2em}
  img,video{max-width:100%;height:auto}
  img{display:block}
  a{color:#1a73e8}
  mark{background:#c9defc;color:inherit;border-radius:3px}
  blockquote{border-left:3px solid #dadce0;margin:8px 0;padding-left:12px;color:#555}
  pre,code{font-family:monospace;font-size:13px;background:#f5f5f5;border-radius:3px;padding:2px 4px}
  pre{padding:10px;overflow-x:auto;white-space:pre-wrap}
  table{border-collapse:collapse;max-width:100%}
  td,th{padding:4px 8px}
`;

function modeCss(mode: 'auto' | 'light' | 'invert'): string {
  const page = 'body { background: #ffffff; color: #111827; }';
  return mode === 'invert' ? `${page} html, img, video { filter: invert(1) hue-rotate(180deg); }` : page;
}

export function EmailContent({ htmlBody, textBody, words = [], className }: EmailContentProps) {
  const { t } = useTranslation('message-pane');
  const mailContentMode = useThemeStore((s) => s.mailContentMode);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(120);

  // The iframe has no intrinsic height, so it must be measured from the inside
  // and grown to fit — otherwise the body is clipped at whatever the CSS says.
  const measure = useCallback(() => {
    const h = iframeRef.current?.contentDocument?.documentElement.scrollHeight;
    if (h && h > 0) setHeight(h);
  }, []);

  const onLoad = useCallback((doc: Document) => {
    measure();
    // Re-measure as images and late layout land.
    observerRef.current?.disconnect();
    const ro = new ResizeObserver(measure);
    ro.observe(doc.documentElement);
    observerRef.current = ro;
    doc.querySelectorAll('img').forEach((img) => img.addEventListener('load', measure));
  }, [measure]);

  useEffect(() => () => observerRef.current?.disconnect(), []);

  if (htmlBody) {
    const clean = DOMPurify.sanitize(markWords(htmlBody, words), {
      ALLOWED_TAGS: [
        'p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4',
        'blockquote', 'pre', 'code', 'div', 'span', 'table', 'tr', 'td', 'th', 'thead', 'tbody',
        'img', 'hr', 'mark'
      ],
      // No `target`: the sandbox drops a link that wants a new window.
      ALLOWED_ATTR: ['href', 'rel', 'style', 'class', 'src', 'alt', 'width', 'height'],
      FORCE_BODY: true,
    });

    return (
      <MailFrame
        ref={iframeRef}
        html={clean}
        css={BASE_CSS + modeCss(mailContentMode)}
        onLoad={onLoad}
        style={{ height: `${height}px` }}
        className={className ?? 'w-full border-0 bg-white'}
        title={t('emailContent')}
      />
    );
  }

  return (
    <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-foreground">
      {splitLinks(textBody ?? '').map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} className="break-all text-accent underline">
            <Highlight text={part} words={words} />
          </a>
        ) : (
          <Highlight key={i} text={part} words={words} />
        ),
      )}
    </pre>
  );
}
