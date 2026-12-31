import type { ThreadMessage } from '@/entities/conversation';
import type { ComposeMode } from '@/features/compose-message';
import { keyHint, useKeymap } from '@/features/keyboard-shortcuts';
import { Kbd } from '@/shared/ui/kbd';
import { replyAllCount, senderName } from '../lib/people';

interface QuickReplyProps {
  message: ThreadMessage;
  ownEmail: string | undefined;
  onCompose: (mode: ComposeMode) => void;
}

/** The way into a reply, always in view under the mail. */
export function QuickReply({ message, ownEmail, onCompose }: QuickReplyProps) {
  const keymap = useKeymap();
  const people = replyAllCount(message, ownEmail);
  const name = senderName(message, ownEmail);
  return (
    <div className="mx-5 mb-5 flex h-[52px] shrink-0 items-stretch overflow-hidden rounded-xl border border-muted-foreground/60 bg-surface-hover text-[13px] text-muted-foreground @[640px]:mx-10 @[640px]:mb-7">
      <button
        type="button"
        onClick={() => onCompose('reply')}
        className="flex min-w-0 flex-1 items-center gap-3 px-4 text-left hover:text-foreground @[460px]:gap-6"
      >
        <span className="truncate">{name === 'Tu' ? 'Rispondi' : `Rispondi a ${name.split(' ')[0]}`}</span>
        <Kbd hint={keyHint(keymap.reply)} />
      </button>
      {people > 1 && (
        <button
          type="button"
          onClick={() => onCompose('replyAll')}
          className="flex shrink-0 items-center gap-2 px-3 hover:text-foreground"
        >
          <span className="hidden @[460px]:inline">Rispondi a tutti, {people} persone</span>
          <span className="@[460px]:hidden">A tutti, {people}</span>
          <Kbd hint={keyHint(keymap.replyAll)} />
        </button>
      )}
    </div>
  );
}
