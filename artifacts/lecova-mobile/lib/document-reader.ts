/**
 * On-device document reader for the mobile app (Expo Go compatible).
 *
 * Receipts and statements are read by the LECOVA reader page
 * (<web app>/ocr/engine.html) running inside a hidden WebView, so no custom
 * development build is needed and no document leaves the phone for reading.
 * Mount <DocumentReaderHost /> once near the root, then call readReceipt /
 * readStatement from any screen.
 *
 * Not yet wired into the scan or import screens (that is stage 8).
 */
import { createReaderClient, ReaderError, type StatementReading } from '@workspace/ocr-engine/client';
import type { DocumentExtraction } from '@workspace/contracts';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { bytesToBase64 } from '@/lib/base64';

export { ReaderError };
export type { StatementReading };

const rawUrl = (process.env.EXPO_PUBLIC_DOCUMENT_READER_URL ?? '').trim();

/** Address of the reader page, e.g. http://192.168.1.20:5173/ocr/engine.html */
export const readerUrl = /^https?:\/\/[^/]+\/.+\.html$/i.test(rawUrl) ? rawUrl : '';
export const readerOrigin = readerUrl ? new URL(readerUrl).origin : '';
export const readerAvailable = readerUrl.length > 0;

let sender: ((message: string) => void) | null = null;

/** Shared client: the host component connects the WebView to it. */
export const readerClient = createReaderClient((message) => {
  if (!sender) throw new ReaderError('unavailable', 'The document reader is not ready yet.');
  sender(message);
});

export function connectReader(send: ((message: string) => void) | null) {
  sender = send;
}

const MAX_IMAGE_WIDTH = 2200;
const MAX_FILE_BYTES = 15 * 1024 * 1024;

/**
 * Photos are scaled down to at most 2,200 px wide and saved as JPEG, which
 * also converts iPhone HEIC photos into something the reader can open.
 */
export async function imageToBase64(uri: string, width?: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  if (!width || width > MAX_IMAGE_WIDTH) context.resize({ width: MAX_IMAGE_WIDTH });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.9, base64: true });
  if (!saved.base64) throw new ReaderError('unreadable', 'The photo could not be prepared for reading.');
  return saved.base64;
}

/** PDFs, CSV and Excel files are passed through unchanged. */
export async function fileToBase64(uri: string): Promise<string> {
  const file = new File(uri);
  if (file.size > MAX_FILE_BYTES) {
    throw new ReaderError('too_large', 'This file is larger than 15 MB. Try a smaller copy.');
  }
  return file.base64();
}

function isImage(mimeType: string | undefined, filename: string) {
  return (mimeType ?? '').startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|tiff?)$/i.test(filename);
}

export interface PickedFile {
  uri: string;
  filename: string;
  mimeType?: string;
  /** Width in pixels, when the picker reports it (photos only). */
  width?: number;
}

export async function readReceiptFile(file: PickedFile, kind = 'receipt'): Promise<DocumentExtraction> {
  const image = isImage(file.mimeType, file.filename);
  const base64 = image ? await imageToBase64(file.uri, file.width) : await fileToBase64(file.uri);
  const name = image ? file.filename.replace(/\.[^.]+$/, '') + '.jpg' : file.filename;
  return readerClient.readReceipt(base64, name, kind);
}

export async function readStatementFile(file: PickedFile): Promise<StatementReading> {
  return readerClient.readStatement(await fileToBase64(file.uri), file.filename);
}

/** The on-device reader in the shape the Supabase data layer expects (it passes the uploaded file's bytes). */
export const deviceReader = {
  readReceipt: (bytes: Uint8Array, filename: string, kind: string) => readerClient.readReceipt(bytesToBase64(bytes), filename, kind),
  readStatement: (bytes: Uint8Array, filename: string) => readerClient.readStatement(bytesToBase64(bytes), filename),
};
