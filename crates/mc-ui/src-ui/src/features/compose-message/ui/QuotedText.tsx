import { useState } from 'react';
import { X } from 'lucide-react';
import { MailFrame } from '@/shared/ui/mail-frame';
import { sanitize } from '../lib/sanitize';
import { ComposeButton } from './ComposeButton';
import { useTranslation } from 'react-i18next';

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
  const { t } = useTranslation('compose-message');
  const [shown, setShown] = useState(false);
  const folded = onDrop ? null : quotedHtml;
  // What the one button unfolds.
  const parts = signatureHtml && folded ? 'Both' : signatureHtml ? 'Signature' : folded ? 'Quote' : null;
  return (
    <div className="shrink-0">
      {(parts || status) && (
        <div className="flex min-h-5 items-center justify-between gap-3 text-xs">
          {parts && (
            <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)} className="font-medium text-accent hover:underline">
              {t(`quoted.${shown ? 'hide' : 'show'}${parts}`)}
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
            <h3 className="text-[13px] font-semibold text-foreground">{t('quoted.forwarded')}</h3>
            <ComposeButton icon={X} label={t('quoted.drop')} className="-mr-2.5" onClick={onDrop} />
          </div>
          <Original html={quotedHtml} />
        </section>
      )}
    </div>
  );
}

const ORIGINAL_CSS =
  'body{margin:16px;font:14px/1.6 sans-serif;color:#111827;background:#fff;overflow-wrap:anywhere}blockquote{margin:0}img{max-width:100%;height:auto}';

/** On the white it was written for. */
function Original({ html }: { html: string }) {
  const { t } = useTranslation('compose-message');
  return <MailFrame title={t('quoted.originalFrame')} html={sanitize(html)} css={ORIGINAL_CSS} className="mt-3 h-52 w-full rounded-lg border-0 bg-white" />;
}
