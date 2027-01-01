import { create } from 'zustand';
import type { ComposeMode } from './composeTypes';

export interface OpenComposeRequest {
  mode: ComposeMode;
  messageId?: string | null;
  accountId?: string | null;
  /** Pre-filled in a new message. */
  to?: string[];
  subject?: string | null;
  /** Who else the answered message went to, offered as one-click additions. */
  people?: { to: string[]; cc: string[] };
}

export type ComposeRequest = Required<OpenComposeRequest> & {
  /** Tells one writing session from the next. */
  id: number;
};

interface ComposeState {
  /** The message being written. It outlives its place on screen: opening
   *  another mail puts it aside, it does not close it. */
  request: ComposeRequest | null;
  /** Asked for while another message was being written; opens once that one is saved. */
  next: ComposeRequest | null;
  /** Takes the whole reading column, instead of sitting under the answered mail. */
  inPane: boolean;
  expanded: boolean;
  /** `inPane` to go back to when it is no longer expanded. */
  reducesToPane: boolean;
  /** Where it is drawn now; null while it is put aside. */
  slot: HTMLElement | null;
  /** Whether it takes the keyboard when it gets a slot. Coming back to the
   *  answered mail with the arrows must not. */
  takesFocus: boolean;
  /** Reported by the form: the draft's current id and how to call it. */
  draftId: string | null;
  title: string;

  openCompose: (request: OpenComposeRequest) => void;
  /** Ends the session; whatever was asked for meanwhile opens. */
  closeCompose: () => void;
  dropNext: () => void;
  /** Out of the way of the mail just opened. */
  putAside: () => void;
  resume: () => void;
  setExpanded: (expanded: boolean) => void;
  setSlot: (slot: HTMLElement | null) => void;
  report: (draft: { draftId: string | null; title: string }) => void;
}

export const isReply = (mode: ComposeMode) => mode === 'reply' || mode === 'replyAll';

/** A new session, in the place its kind of message starts from. */
const start = (request: ComposeRequest | null) => ({
  request,
  next: null,
  inPane: request !== null && !isReply(request.mode),
  expanded: false,
  reducesToPane: false,
  takesFocus: true,
  draftId: request?.mode === 'draft' ? request.messageId : null,
  title: '',
});

let lastId = 0;

export const useComposeStore = create<ComposeState>((set) => ({
  ...start(null),
  slot: null,

  openCompose: ({ mode, messageId = null, accountId = null, to = [], subject = null, people = { to: [], cc: [] } }) =>
    set((s) => {
      const request = { id: ++lastId, mode, messageId, accountId, to, subject, people };
      if (!s.request) return start(request);
      const same = mode === 'draft'
        ? messageId === s.draftId
        : mode !== 'new' && mode === s.request.mode && messageId === s.request.messageId;
      if (!same) return { next: request };
      return { inPane: s.inPane || !isReply(mode), takesFocus: true };
    }),
  closeCompose: () => set((s) => start(s.next)),
  dropNext: () => set({ next: null }),
  putAside: () => set({ inPane: false, expanded: false, takesFocus: false }),
  resume: () => set({ inPane: true, takesFocus: true }),
  setExpanded: (expanded) =>
    set((s) => ({
      expanded,
      reducesToPane: s.inPane,
      inPane: expanded || s.reducesToPane,
      takesFocus: true,
    })),
  setSlot: (slot) => set({ slot }),
  report: (draft) => set(draft),
}));
