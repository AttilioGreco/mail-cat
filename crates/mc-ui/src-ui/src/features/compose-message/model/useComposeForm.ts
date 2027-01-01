import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatSize } from '@/shared/lib/attachments';
import { isValidAddress, mergeAddresses, parseAddress, splitAddresses } from '../lib/addresses';
import { restoreInlineImages, takeInlineImages, toBase64 } from '../lib/inlineImages';
import { mentionsAttachment } from '../lib/sendChecks';
import { useDiscardDraft, useSaveDraft, useSendCompose } from './compose-api';
import { useComposeStore } from './compose-store';
import type { ComposeDto, ComposeInput, InlineImage } from './composeTypes';
import { useTranslation } from 'react-i18next';

export interface Recipients {
  to: string[];
  cc: string[];
  bcc: string[];
}

/** Text typed in each recipient field but not yet a chip. */
export type PendingRecipients = Record<keyof Recipients, string>;

/** What is asked before going on. */
export type Confirm = 'delete' | 'subject' | 'attachment';

const AUTOSAVE_MS = 3000;
const NO_PENDING: PendingRecipients = { to: '', cc: '', bcc: '' };
const SIZE_WARNING_BYTES = 25 * 1024 * 1024;

/** The message being written: its fields, its draft, and how it ends. */
export function useComposeForm(dto: ComposeDto) {
  const { t } = useTranslation('compose-message');
  const { closeCompose, dropNext, resume, report } = useComposeStore();
  const sendCompose = useSendCompose();
  const saveDraft = useSaveDraft();
  const discardDraft = useDiscardDraft();

  const [accountId, setAccountId] = useState(dto.accountId);
  const [recipients, setRecipients] = useState<Recipients>({ to: dto.to, cc: dto.cc, bcc: dto.bcc });
  const [pending, setPending] = useState(NO_PENDING);
  const [subject, setSubject] = useState(dto.subject);
  const [initial] = useState(() => restoreInlineImages(dto));
  const [body, setBody] = useState(initial.body);
  const [bodyKind, setBodyKind] = useState(dto.bodyKind);
  const [images, setImages] = useState(initial.images);
  const [files, setFiles] = useState<File[]>([]);
  const [forwarded, setForwarded] = useState(dto.forwardedAttachments);
  const [quoteDropped, setQuoteDropped] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [saved, setSaved] = useState(false);
  // Nothing can be typed while it is being sent or saved for good: it would be lost.
  const [isLeaving, setIsLeaving] = useState(false);

  // Read when a queued job runs, not when it was queued: a save that started
  // before the previous one returned must still reuse its draft id.
  const draftId = useRef(dto.draftId);
  const reopened = dto.draftId !== null;
  // Set once the message is sent or thrown away, so an autosave timer that
  // fires meanwhile can't resurrect it as a draft.
  const finished = useRef(false);
  // Saves, sends and discards run one at a time, so two autosaves never race
  // into two drafts and a send always carries the latest draft id.
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const queue = <T,>(job: () => Promise<T>): Promise<T> => {
    const run = chain.current.then(job);
    chain.current = run.catch(() => {});
    return run;
  };

  const { to, cc, bcc } = recipients;
  const addresses = [...to, ...cc, ...bcc];
  const hasInvalid = addresses.some((a) => !isValidAddress(a));
  const hasPending = Object.values(pending).some((text) => text.trim() !== '');
  const changed =
    accountId !== dto.accountId ||
    !sameList(to, dto.to) || !sameList(cc, dto.cc) || !sameList(bcc, dto.bcc) ||
    subject !== dto.subject || body !== initial.body || quoteDropped ||
    files.length > 0 || forwarded.length !== dto.forwardedAttachments.length;
  const dirty = changed || hasPending;
  const missingAttachment = files.length + forwarded.length === 0 && mentionsAttachment(body);

  // Shortcuts fire before a recipient field sees the key, so text still being
  // typed there is turned into chips here, exactly as Enter would.
  const commitPending = (): Recipients => {
    if (!hasPending) return recipients;
    const committed = {
      to: mergeAddresses(to, splitAddresses(pending.to)),
      cc: mergeAddresses(cc, splitAddresses(pending.cc)),
      bcc: mergeAddresses(bcc, splitAddresses(pending.bcc)),
    };
    setRecipients(committed);
    setPending(NO_PENDING);
    return committed;
  };

  const buildInput = async (r: Recipients): Promise<ComposeInput> => {
    const { body: withCids, used } = takeInlineImages(body, images);
    const attachments = await Promise.all([
      ...files.map((f) => toAttachment(f, f.name, f.type || 'application/octet-stream', null)),
      ...used.map((i) => toAttachment(i.blob, i.blob instanceof File ? i.blob.name : i.cid, i.mimeType, i.cid)),
    ]);
    return {
      draftId: draftId.current,
      accountId, ...r, subject,
      body: withCids,
      bodyKind,
      // A forward without the original's text is a new message that carries its files.
      mode: quoteDropped ? 'new' : dto.mode,
      sourceMessageId: quoteDropped ? null : dto.sourceMessageId,
      attachments,
      forwardedAttachmentIds: forwarded.map((a) => a.id),
    };
  };

  // What the draft holds. Saving the same again would give it a new id for
  // nothing, or bring it back when the user has since deleted it.
  const savedContent = useRef<unknown[]>([]);
  const contentWith = (r: Recipients) => [accountId, r, subject, body, files, forwarded, quoteDropped];
  const isSaved = () => {
    const content = contentWith(recipients);
    return !hasPending && savedContent.current.length > 0 && content.every((v, i) => v === savedContent.current[i]);
  };

  // Autosave leaves text still being typed in a recipient field alone: it is
  // usually half an address, and committing it would turn it into a chip
  // under the user's fingers.
  const save = (r = recipients) => queue(async () => {
    if (finished.current) return;
    draftId.current = await saveDraft.mutateAsync(await buildInput(r));
    savedContent.current = contentWith(r);
    setSaved(true);
  });

  // The reopened draft exactly as it was stored when this session began.
  const originalInput = (): ComposeInput => ({
    draftId: draftId.current,
    accountId: dto.accountId,
    to: dto.to, cc: dto.cc, bcc: dto.bcc,
    subject: dto.subject,
    body: dto.body,
    bodyKind: dto.bodyKind,
    mode: dto.mode,
    sourceMessageId: dto.sourceMessageId,
    attachments: dto.inlineImages
      .filter((i) => dto.body.includes(`cid:${i.contentId}`))
      .map((i) => ({ filename: i.contentId, mimeType: i.mimeType, contentId: i.contentId, dataBase64: i.dataBase64 })),
    forwardedAttachmentIds: dto.forwardedAttachments.map((a) => a.id),
  });

  // Everything undone: a draft this session created goes; a reopened one that
  // an autosave already replaced is saved back as it was opened.
  const undoDraft = () => queue(async () => {
    if (!draftId.current || draftId.current === dto.draftId) return;
    if (reopened) draftId.current = await saveDraft.mutateAsync(originalInput());
    else await discardDraft.mutateAsync(draftId.current);
  });

  /** Ends the session keeping what was written; false when it could not be saved. */
  const close = async (): Promise<boolean> => {
    if (finished.current) return true; // being sent: that ends the session
    if (!dirty) {
      finished.current = true;
      void undoDraft().catch((err) => toast.error(t('toast.restoreFailed', { error: String(err) })));
      closeCompose();
      return true;
    }
    setIsLeaving(true);
    try {
      if (!isSaved()) await save(commitPending());
    } catch (err) {
      setIsLeaving(false);
      toast.error(t('toast.saveFailed', { error: String(err) }));
      return false;
    }
    if (finished.current) return true; // asked twice: the first one ended it
    finished.current = true;
    toast.success(t('toast.saved'));
    closeCompose();
    return true;
  };

  const remove = () => {
    if (finished.current) return;
    setConfirm(null);
    finished.current = true;
    void queue(async () => {
      if (draftId.current) await discardDraft.mutateAsync(draftId.current);
    }).catch((err) => toast.error(t('toast.deleteFailed', { error: String(err) })));
    closeCompose();
  };
  const askToRemove = () => (dirty || draftId.current ? setConfirm('delete') : remove());

  /** `asked`: what the user has already been asked about. */
  const send = async (asked: Confirm[] = []) => {
    if (finished.current) return;
    setConfirm(null);
    const r = commitPending();
    const all = [...r.to, ...r.cc, ...r.bcc];
    if (all.some((a) => !isValidAddress(a))) return void toast.error(t('toast.invalidAddresses'));
    if (all.length === 0) return void toast.error(t('toast.noRecipient'));
    if (!subject.trim() && !asked.includes('subject')) return setConfirm('subject');
    if (missingAttachment && !asked.includes('attachment')) return setConfirm('attachment');
    // Saves still queued are skipped, which is fine: the send carries the
    // latest content and the id of the last draft that did get saved.
    finished.current = true;
    setIsLeaving(true);
    try {
      await queue(async () => sendCompose.mutateAsync(await buildInput(r)));
      toast.success(t('toast.sent'));
      closeCompose();
    } catch (err) {
      finished.current = false;
      setIsLeaving(false);
      dropNext();
      toast.error(t('toast.sendFailed', { error: String(err) }));
    }
  };

  const saveNow = async () => {
    try {
      await save(commitPending());
      toast.success(t('toast.saved'));
    } catch (err) {
      toast.error(t('toast.saveFailed', { error: String(err) }));
    }
  };

  const autosave = useEffectEvent(() => {
    save().catch((err) => toast.error(t('toast.autosaveFailed', { error: String(err) })));
  });
  useEffect(() => {
    if (!changed) return;
    const timer = setTimeout(autosave, AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [changed, accountId, recipients, subject, body, bodyKind, images, files, forwarded, quoteDropped]);

  // Another message was asked for: this one is kept as a draft first, and
  // stays in view when that fails.
  const makeRoom = useEffectEvent(async () => {
    if (await close()) return;
    dropNext();
    resume();
  });
  useEffect(() => useComposeStore.subscribe((now, before) => {
    if (now.next && now.next !== before.next) void makeRoom();
  }), []);

  // What the list and the folder bar need to know of it.
  const firstRecipient = addresses.length > 0 ? parseAddress(addresses[0]) : null;
  const title = subject.trim()
    || (firstRecipient && t('toRecipient', { name: firstRecipient.name ?? firstRecipient.email }))
    || t('newMail');
  useEffect(() => {
    report({ draftId: draftId.current, title });
  }, [report, title, saveDraft.data]);

  const addFiles = (added: File[]) => {
    if (added.length === 0) return;
    const total = [...files, ...added, ...images.map((i) => i.blob)].reduce((n, f) => n + f.size, 0)
      + forwarded.reduce((n, a) => n + a.size, 0);
    if (total > SIZE_WARNING_BYTES) {
      toast.warning(t('toast.tooLarge', { size: formatSize(total) }));
    }
    setFiles((prev) => [...prev, ...added]);
  };

  const identity = dto.identities.find((i) => i.accountId === accountId);

  return {
    accountId, setAccountId,
    recipients, setRecipients,
    pending, setPending,
    subject, setSubject,
    initialBody: initial.body, setBody,
    bodyKind,
    // Chosen before writing: once there is content, or the message is a draft,
    // switching would mean converting it, which we don't do.
    chooseKind: dto.mode === 'new' && !reopened && body.trim() === '' ? setBodyKind : undefined,
    addImage: (image: InlineImage) => setImages((prev) => [...prev, image]),
    files, addFiles,
    removeFile: (index: number) => setFiles((prev) => prev.filter((_, i) => i !== index)),
    forwarded,
    removeForwarded: (id: string) => setForwarded((prev) => prev.filter((a) => a.id !== id)),
    signatureHtml: accountId === dto.accountId ? dto.signatureHtml : (identity?.signatureHtml ?? null),
    quotedHtml: quoteDropped ? null : dto.quotedHtml,
    dropQuote: () => setQuoteDropped(true),
    addresses, hasInvalid, missingAttachment,
    // Pending text counts as a recipient here; it is validated on send.
    canSend: (addresses.length > 0 || hasPending) && !hasInvalid && !sendCompose.isPending,
    isSending: sendCompose.isPending,
    status: saveDraft.isPending ? t('status.saving') : saved ? t('status.saved') : '',
    isLeaving,
    confirm, setConfirm,
    send, saveNow, close, remove, askToRemove,
  };
}

export type ComposeForm = ReturnType<typeof useComposeForm>;

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

const toAttachment = async (blob: Blob, filename: string, mimeType: string, contentId: string | null) =>
  ({ filename, mimeType, contentId, dataBase64: await toBase64(blob) });
