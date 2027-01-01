import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/shared/ui/alert-dialog';
import { Button } from '@/shared/ui/button';
import { describeLink, type Link } from '../lib/describeLink';
import { linkTexts } from '../lib/linkTexts';

type MailLink = Extract<Link, { kind: 'mail' }>;

/**
 * Asks before a link leaves the app, and says so when it is not what the mail
 * makes it look like. The clicks come from `MailFrame` or from `links.rs`.
 */
export function OpenLink({ onMail }: { onMail: (link: MailLink) => void }) {
  const [link, setLink] = useState<Exclude<Link, MailLink> | null>(null);
  const write = useRef(onMail);
  useEffect(() => {
    write.current = onMail;
  });

  useEffect(() => {
    let last = { address: '', at: 0 };
    const unlisten = listen<string>('open-link', ({ payload }) => {
      // WebKit can report one click twice, and a mail address would open two messages.
      const isRepeat = payload === last.address && Date.now() - last.at < 500;
      last = { address: payload, at: Date.now() };
      if (isRepeat) return;
      const clicked = describeLink(payload, linkTexts(payload));
      // Nothing leaves the app: a mail address opens the composer.
      if (clicked?.kind === 'mail') write.current(clicked);
      else if (clicked) setLink(clicked);
    });
    return () => {
      unlisten.then((off) => off()).catch(() => {});
    };
  }, []);

  if (!link) return null;
  const deceptive = link.kind === 'web' && link.deceptive;
  const close = () => setLink(null);
  const open = () => {
    close();
    openUrl(link.url).catch((e) => toast.error('Il link non si è aperto', { description: String(e) }));
  };
  const copy = () => {
    close();
    navigator.clipboard.writeText(link.url).then(
      () => toast.success('Link copiato'),
      () => toast.error('Il link non è stato copiato'),
    );
  };
  return (
    <AlertDialog open onOpenChange={(isOpen) => !isOpen && close()}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{deceptive ? 'Attenzione: questo link può ingannare' : link.kind === 'web' ? 'Stai per aprire un sito' : 'Stai per aprire un altro programma'}</AlertDialogTitle>
          <AlertDialogDescription>
            {link.kind === 'web'
              ? 'Il link si apre nel browser, fuori da Mail Cat.'
              : 'Il numero si apre nel programma per le telefonate.'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="min-w-0 rounded-lg border border-border bg-surface p-3">
          <p className="text-[15px] font-semibold break-all text-foreground">{link.kind === 'web' ? link.host : link.number}</p>
          {link.kind === 'web' && (
            <p className="mt-1 max-h-24 overflow-y-auto font-mono text-xs break-all text-muted-foreground">{link.url}</p>
          )}
        </div>
        {link.kind === 'web' && link.caution && <p className={deceptive ? 'text-sm font-medium text-destructive' : 'text-sm text-muted-foreground'}>{link.caution}</p>}
        <AlertDialogFooter>
          <Button variant="ghost" className="sm:mr-auto" onClick={copy}><Copy />Copia link</Button>
          <AlertDialogCancel variant={deceptive ? 'default' : 'outline'}>Annulla</AlertDialogCancel>
          <AlertDialogAction variant={deceptive ? 'destructive' : 'default'} onClick={open}>
            <ExternalLink />{deceptive ? 'Apri comunque' : 'Apri'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
