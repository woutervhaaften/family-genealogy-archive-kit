import { resolveTreeScope, type ArchiveBranchConfig } from '../../utils/archiveConfig';
import { LineageBranch } from '../../types/genealogy';
import { ArchivistAttachment } from './types';

export const MAX_IMAGE_BYTES = 1_200_000; // 1.2 MB after client JPEG compression
export const MAX_DOC_BYTES = 1_800_000; // 1.8 MB max for PDFs / text docs
const MAX_IMAGE_DIM = 1600;

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_DOC_MIMES = new Set(['application/pdf', 'text/plain', 'text/markdown']);

export function branchToTreeScope(
  branch: LineageBranch | undefined,
  allowedTrees: string[],
  branches: readonly ArchiveBranchConfig[] = [],
): string {
  return resolveTreeScope(branch, allowedTrees, branches);
}

function inferMimeType(file: File): string {
  const raw = (file.type || '').toLowerCase().trim();
  if (ALLOWED_IMAGE_MIMES.has(raw) || ALLOWED_DOC_MIMES.has(raw)) return raw;
  const name = file.name.toLowerCase();
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.pdf')) return 'application/pdf';
  if (name.endsWith('.md') || name.endsWith('.markdown')) return 'text/markdown';
  if (name.endsWith('.txt')) return 'text/plain';
  return raw;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

async function compressImageToJpeg(
  file: File,
): Promise<{ blob: Blob; previewUrl: string; filename: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let quality = 0.84;
    let blob: Blob | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_IMAGE_BYTES) break;
      quality -= 0.14;
    }
    if (!blob) throw new Error('Image compression failed');

    // Create tiny thumbnail for chip preview
    const thumbScale = Math.min(1, 96 / Math.max(width, height));
    const tCanvas = document.createElement('canvas');
    tCanvas.width = Math.max(1, Math.round(width * thumbScale));
    tCanvas.height = Math.max(1, Math.round(height * thumbScale));
    const tCtx = tCanvas.getContext('2d');
    let previewUrl = '';
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, tCanvas.width, tCanvas.height);
      previewUrl = tCanvas.toDataURL('image/jpeg', 0.72);
    }

    const baseName = file.name.replace(/\.(?:png|webp|jpeg|jpg)$/i, '');
    return {
      blob,
      previewUrl,
      filename: `${baseName || 'foto'}.jpg`,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareAndUploadAttachment(
  file: File,
  treeScope: string,
  lang: 'nl' | 'en',
): Promise<ArchivistAttachment> {
  const mime = inferMimeType(file);
  const isImage = ALLOWED_IMAGE_MIMES.has(mime);
  const isDoc = ALLOWED_DOC_MIMES.has(mime);

  if (!isImage && !isDoc) {
    throw new Error(
      lang === 'nl'
        ? 'Alleen afbeeldingen (JPG, PNG, WebP), PDF, TXT of Markdown zijn toegestaan.'
        : 'Only images (JPG, PNG, WebP), PDF, TXT, or Markdown files are supported.',
    );
  }

  let uploadBlob: Blob = file;
  let uploadFilename = file.name || 'bijlage';
  let uploadMime = mime;
  let previewUrl: string | undefined;

  if (isImage) {
    const compressed = await compressImageToJpeg(file);
    uploadBlob = compressed.blob;
    uploadFilename = compressed.filename;
    uploadMime = 'image/jpeg';
    previewUrl = compressed.previewUrl;
    if (uploadBlob.size > MAX_IMAGE_BYTES) {
      throw new Error(
        lang === 'nl'
          ? 'Afbeelding is zelfs na verkleinen groter dan 1,2 MB. Kies een kleinere foto.'
          : 'Image exceeds 1.2 MB even after compression. Please choose a smaller photo.',
      );
    }
  } else if (file.size > MAX_DOC_BYTES) {
    throw new Error(
      lang === 'nl'
        ? 'Bestand is groter dan 1,8 MB. Kies een kleiner PDF- of tekstbestand.'
        : 'File exceeds 1.8 MB. Please choose a smaller PDF or text file.',
    );
  }

  const dataBase64 = arrayBufferToBase64(await uploadBlob.arrayBuffer());
  const res = await fetch('/api/contributions/upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: uploadFilename,
      mimeType: uploadMime,
      dataBase64,
      treeScope,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    attachmentId?: string;
    filename?: string;
    mimeType?: string;
    byteSize?: number;
    error?: string;
  };

  if (!res.ok || !data.attachmentId) {
    throw new Error(
      data.error ||
        (lang === 'nl'
          ? 'Bijlage uploaden mislukt. Probeer het opnieuw.'
          : 'Failed to upload attachment. Please try again.'),
    );
  }

  return {
    attachmentId: data.attachmentId,
    filename: data.filename || uploadFilename,
    mimeType: data.mimeType || uploadMime,
    byteSize: data.byteSize ?? uploadBlob.size,
    previewUrl,
  };
}
