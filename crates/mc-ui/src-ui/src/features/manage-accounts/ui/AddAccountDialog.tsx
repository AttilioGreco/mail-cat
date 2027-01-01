import { useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import { X, ExternalLink, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { SimpleSelect } from '@/shared/ui/select';
import {
  useAddImapAccount,
  useOAuthLogin,
  type OAuthProviderId,
} from '../model/useAccountMutations';
import { useTranslation } from 'react-i18next';

interface AddAccountDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once an account was added and is already running. */
  onAdded: () => void;
}

type Mode = 'oauth' | 'imap';

export function AddAccountDialog({ open, onClose, onAdded }: AddAccountDialogProps) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const [mode, setMode] = useState<Mode>('oauth');

  if (!open) return null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/35" onClick={onClose} aria-hidden />

      <section
        role="dialog"
        aria-modal
        aria-label={t('add')}
        className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[560px] max-w-[95vw] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-background shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold text-foreground">{t('add')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-muted hover:bg-surface-hover hover:text-foreground"
            title={t('common:close')}
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex gap-2 border-b border-border px-4 py-3">
          <ModeButton active={mode === 'oauth'} onClick={() => setMode('oauth')}>
            {t('dialog.gmailOutlook')}
          </ModeButton>
          <ModeButton active={mode === 'imap'} onClick={() => setMode('imap')}>
            {t('dialog.manualImap')}
          </ModeButton>
        </div>

        <div className="p-4">
          {mode === 'oauth' ? (
            <OAuthForm onAdded={onAdded} />
          ) : (
            <ImapForm onAdded={onAdded} onClose={onClose} />
          )}
        </div>
      </section>
    </>
  );
}

function ModeButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'rounded border px-3 py-1.5 text-xs transition-colors',
        active
          ? 'border-accent bg-accent/10 text-foreground'
          : 'border-border bg-background text-muted hover:bg-surface-hover hover:text-foreground',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

function OAuthForm({ onAdded }: { onAdded: () => void }) {
  const { t } = useTranslation(['manage-accounts', 'common']);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<OAuthProviderId>('google');
  const { start, event, pending } = useOAuthLogin();

  const succeeded = event?.kind === 'succeeded';
  const failed = event?.kind === 'failed';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(name.trim() || email.trim(), email.trim(), provider);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-xs text-muted">{t('oauth.intro')}</p>

      <Field label={t('oauth.provider')}>
        <SimpleSelect<OAuthProviderId>
          value={provider}
          onChange={setProvider}
          items={[
            { value: 'google', label: t('oauth.google') },
            { value: 'microsoft', label: t('oauth.microsoft') },
          ]}
        />
      </Field>

      <Field label={t('field.email')}>
        <Input type="email" required value={email} onChange={setEmail} placeholder={t('oauth.emailPlaceholder')} />
      </Field>

      <Field label={t('field.displayName')} hint={t('field.optionalEmail')}>
        <Input value={name} onChange={setName} placeholder={t('field.work')} />
      </Field>

      {/* Google wants this in the app, right before its consent page (docs/google-verification.md). */}
      {provider === 'google' && !succeeded && (
        <p className="text-xs text-muted">
          {t('oauth.googleAccess')}{' '}
          <a
            href="https://mail-cat.crazylinux.it/privacy/#google"
            onClick={(e) => {
              e.preventDefault();
              void openUrl(e.currentTarget.href);
            }}
            className="text-accent underline"
          >
            {t('oauth.privacy')}
          </a>
        </p>
      )}

      {event?.kind === 'awaiting_browser' && (
        <Notice icon={<Loader2 size={14} className="animate-spin" />}>
          {t('oauth.waiting')}
          {event.authorize_url && (
            <a
              href={event.authorize_url}
              onClick={(e) => {
                e.preventDefault();
                void openUrl(e.currentTarget.href);
              }}
              className="ml-1 inline-flex items-center gap-1 text-accent underline"
            >
              {t('oauth.openLink')} <ExternalLink size={11} />
            </a>
          )}
        </Notice>
      )}

      {succeeded && (
        <Notice icon={<CheckCircle2 size={14} className="text-accent" />}>
          {t('oauth.added', { email: event?.email ?? '' })}
        </Notice>
      )}

      {failed && (
        <Notice icon={<AlertCircle size={14} className="text-destructive" />}>
          {event?.message ?? t('oauth.failed')}
        </Notice>
      )}

      {succeeded ? (
        <SubmitButton type="button" onClick={onAdded}>
          {t('common:continue')}
        </SubmitButton>
      ) : (
        <SubmitButton type="submit" disabled={pending || !email.trim()}>
          {pending ? t('oauth.inProgress') : t('oauth.signIn')}
        </SubmitButton>
      )}
    </form>
  );
}

function ImapForm({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState('993');
  const [useTls, setUseTls] = useState(true);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');

  const { t } = useTranslation(['manage-accounts', 'common']);
  const addAccount = useAddImapAccount();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    addAccount.mutate(
      {
        name: name.trim() || email.trim(),
        email: email.trim(),
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort),
        useTls,
        // The username is usually the address itself.
        username: username.trim() || email.trim(),
        password,
        smtpHost: smtpHost.trim() || null,
        smtpPort: smtpHost.trim() ? Number(smtpPort) : null,
      },
      {
        onSuccess: () => {
          onClose();
          onAdded();
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-xs text-muted">{t('imap.intro')}</p>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('field.email')}>
          <Input type="email" required value={email} onChange={setEmail} placeholder={t('field.emailPlaceholder')} />
        </Field>
        <Field label={t('field.displayName')} hint={t('field.optional')}>
          <Input value={name} onChange={setName} placeholder={t('field.work')} />
        </Field>
      </div>

      <div className="grid grid-cols-[1fr_100px] gap-3">
        <Field label={t('field.imapServer')}>
          <Input required value={imapHost} onChange={setImapHost} placeholder={t('field.hostPlaceholder')} />
        </Field>
        <Field label={t('field.port')}>
          <Input type="number" required min={1} max={65535} value={imapPort} onChange={setImapPort} />
        </Field>
      </div>

      <label className="flex items-center gap-2 text-xs text-foreground">
        <input type="checkbox" checked={useTls} onChange={(e) => setUseTls(e.target.checked)} />
        {t('field.tls')}
      </label>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t('field.username')} hint={t('field.optionalEmail')}>
          <Input value={username} onChange={setUsername} />
        </Field>
        <Field label={t('field.password')}>
          <Input type="password" required value={password} onChange={setPassword} />
        </Field>
      </div>

      <div className="grid grid-cols-[1fr_100px] gap-3">
        <Field label={t('field.smtpServer')} hint={t('field.smtpOptional')}>
          <Input value={smtpHost} onChange={setSmtpHost} placeholder={t('field.hostPlaceholder')} />
        </Field>
        <Field label={t('field.port')}>
          <Input type="number" min={1} max={65535} value={smtpPort} onChange={setSmtpPort} />
        </Field>
      </div>

      {addAccount.isError && (
        <Notice icon={<AlertCircle size={14} className="text-destructive" />}>
          {String(addAccount.error)}
        </Notice>
      )}

      <SubmitButton type="submit" disabled={addAccount.isPending}>
        {addAccount.isPending ? t('saving') : t('add')}
      </SubmitButton>
    </form>
  );
}

// ── Small form primitives (local: only this dialog needs them) ───────────────

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-foreground">
        {label}
        {hint && <span className="ml-1 font-normal text-muted">({hint})</span>}
      </span>
      {children}
    </label>
  );
}

function Input({
  value,
  onChange,
  ...rest
}: {
  value: string;
  onChange: (v: string) => void;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded border border-border bg-background px-2.5 py-2 text-sm text-foreground"
    />
  );
}

function Notice({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-surface p-3 text-xs text-foreground">
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span>{children}</span>
    </div>
  );
}

function SubmitButton({
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-accent-foreground transition-colors hover:bg-accent/90 disabled:opacity-50"
    >
      {children}
    </button>
  );
}
