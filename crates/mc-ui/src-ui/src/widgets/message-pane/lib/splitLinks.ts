// A parenthesis belongs to the address only when it is closed there, and the
// punctuation of the sentence around it never does.
const LINK = /(\bhttps?:\/\/(?:\([^\s()<>"]*\)|[^\s()<>"])*(?:\([^\s()<>"]*\)|[^\s()<>".,;:!?'’»\]}*]))/gi;

/** Cuts a plain text at its web addresses: they are the parts at odd indexes. */
export const splitLinks = (text: string): string[] => text.split(LINK);
