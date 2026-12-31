import { useState } from 'react';
import { X } from 'lucide-react';
import { sanitize } from '../lib/sanitize';
import { ComposeButton } from './ComposeButton';

interface QuotedTextProps {
  signatureHtml: string | null;
  quotedHtml: string | null;
  /** Set on a forward, where the original is the point: it is shown, and can be left out. */
  onDrop?: () => void;
  /** Shown at the end of the row. */
  status?: string;
}

/** What goes out under the text written here: signature, then the original; both read-only. */
export function QuotedText({ signatureHtml, quotedHtml, onDrop, status }: QuotedTextProps) {
  const [shown, setShown] = useState(false);
  const folded = onDrop ? null : quotedHtml;
  const parts = [signatureHtml && 'firma', folded && 'testo citato'].filter(Boolean).join(' e ');
  return (
    <div className="shrink-0">
      {(parts || status) && (
        <div className="flex min-h-5 items-center justify-between gap-3 text-xs">
          {parts && (
            <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className="font-medium text-accent hover:underline">
              {shown ? 'Nascondi' : 'Mostra'} {parts}
            </button>
          )}
          <span className="ml-auto text-muted-foreground">{status}</span>
        </div>
      )}
      {shown && signatureHtml && (
        <div
          className="mt-3 overflow-hidden text-sm text-muted-foreground [&_*]:pointer-events-none"
          dangerouslySetInnerHTML={{ __html: sanitize(signatureHtml) }}
        />
      )}
      {shown && folded && <Original html={folded} />}
      {onDrop && quotedHtml && (
        <section className="mt-6 rounded-xl border border-border bg-surface px-[18px] pb-[18px]">
          <div className="flex h-[52px] items-center justify-between border-b border-border">
            <h3 className="text-[13px] font-semibold text-foreground">Messaggio inoltrato</h3>
            <ComposeButton icon={X} label="Togli il testo" className="-mr-2.5" onClick={onDrop} />
          </div>
          <Original html={quotedHtml} />
        </section>
      )}
    </div>
  );
}

/** Someone else's HTML, on the white it was written for and with no way to act on the app. */
function Original({ html }: { html: string }) {
  const page = `<style>body{margin:16px;font:14px/1.6 sans-serif;color:#111827;background:#fff;overflow-wrap:anywhere}blockquote{margin:0}img{max-width:100%;height:auto}</style>${sanitize(html)}`;
  return <iframe title="Testo del messaggio originale" sandbox="" srcDoc={page} className="mt-3 h-52 w-full rounded-lg border-0 bg-white" />;
}
