import DOMPurify from 'dompurify';

// Pasted pages, quotes and signatures come from other people: never trusted.
// blob: is allowed so inline images still show before they become cid:.
export const sanitize = (html: string) =>
  DOMPurify.sanitize(html, {
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|cid:|blob:|data:image\/|#)/i,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form'],
  });
