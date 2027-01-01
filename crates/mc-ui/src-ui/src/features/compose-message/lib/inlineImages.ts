import { v4 as uuidv4 } from 'uuid';
import type { ComposeDto, InlineImage } from '../model/composeTypes';
import { formatNumber, i18n } from '@/shared/i18n';

const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml']);
const MAX_SIZE_BYTES = 10 * 1024 * 1024;

/** Image files in a drop or paste. */
export function extractImageFiles(dataTransfer: DataTransfer): File[] {
  const files = Array.from(dataTransfer.files).filter((f) => ACCEPTED_TYPES.has(f.type));
  if (files.length > 0) return files;
  // A pasted screenshot arrives as an item, not in `files`.
  return Array.from(dataTransfer.items)
    .filter((i) => i.kind === 'file' && ACCEPTED_TYPES.has(i.type))
    .flatMap((i) => i.getAsFile() ?? []);
}

/**
 * Turns image files into inline images, each pointing at an object URL until
 * `takeInlineImages` swaps it for its cid: on save/send. Rejected files are reported.
 */
export function toInlineImages(files: File[], onError?: (msg: string) => void): InlineImage[] {
  const images: InlineImage[] = [];
  for (const file of files) {
    if (!ACCEPTED_TYPES.has(file.type)) {
      onError?.(i18n.t('compose-message:image.unsupported', { type: file.type }));
    } else if (file.size > MAX_SIZE_BYTES) {
      const size = formatNumber(file.size / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      onError?.(i18n.t('compose-message:image.tooLarge', { size }));
    } else {
      images.push({ cid: `${uuidv4()}@compose`, blob: file, mimeType: file.type, url: URL.createObjectURL(file) });
    }
  }
  return images;
}

/** A reopened draft's images: the editor shows them through object URLs, which
 *  `takeInlineImages` turns back into the same cid:. */
export function restoreInlineImages(dto: ComposeDto): { body: string; images: InlineImage[] } {
  const images = dto.inlineImages.map(({ contentId, mimeType, dataBase64 }) => {
    const bytes = Uint8Array.from(atob(dataBase64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type: mimeType });
    return { cid: contentId, blob, mimeType, url: URL.createObjectURL(blob) };
  });
  const body = images.reduce((acc, i) => acc.split(`cid:${i.cid}`).join(i.url), dto.body);
  return { body, images };
}

/** The body with cid: references, and the images it still shows. */
export function takeInlineImages(body: string, images: InlineImage[]): { body: string; used: InlineImage[] } {
  const used = images.filter((i) => body.includes(i.url));
  return { body: used.reduce((acc, i) => acc.split(i.url).join(`cid:${i.cid}`), body), used };
}

export async function toBase64(blob: Blob): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}
