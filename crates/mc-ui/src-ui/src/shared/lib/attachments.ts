/** An attachment as listed on a message; its content is downloaded on demand. */
export interface Attachment {
  id: string;
  filename: string;
  size: number;
}

export interface AttachmentDto {
  id: string;
  filename: string;
  size_bytes: number;
}

export function toAttachment(d: AttachmentDto): Attachment {
  return {
    id: d.id,
    filename: d.filename || 'allegato',
    size: d.size_bytes,
  };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
