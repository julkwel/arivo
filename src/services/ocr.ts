import { requireOptionalNativeModule } from 'expo';
import type { OcrText } from '../domain/invoice';

// Android: ML Kit text recognition with its Latin model bundled in the APK
// (modules/invoice-ocr). Nothing is downloaded and the photo never leaves the phone.

interface NativeLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

/** An image to read: a photo, or a page of a PDF drawn as an image. */
export interface ScanPage {
  uri: string;
  width: number;
  height: number;
}

/** Pages of a PDF read at most: an invoice rarely has more. */
export const MAX_PDF_PAGES = 5;

const InvoiceOcr = requireOptionalNativeModule<{
  recognize(uri: string): Promise<NativeLine[]>;
  pdfPages(uri: string, maxPages: number): Promise<ScanPage[]>;
}>('InvoiceOcr');

export const ocrAvailable = InvoiceOcr != null;

/** Nothing to download beforehand on Android. */
export function prepareOcr(): void {}

export async function recognizeInvoice(uri: string, _onProgress?: (progress: number) => void): Promise<OcrText[]> {
  if (!InvoiceOcr) throw new Error('text recognition unavailable');
  const lines = await InvoiceOcr.recognize(uri);
  return lines.map((l) => ({ text: l.text, box: { x: l.x, y: l.y, width: l.width, height: l.height }, angle: l.angle }));
}

/** The first pages of a PDF as images, drawn by Android's own PDF renderer. */
export async function pdfPages(uri: string): Promise<ScanPage[]> {
  if (!InvoiceOcr) throw new Error('text recognition unavailable');
  return InvoiceOcr.pdfPages(uri, MAX_PDF_PAGES);
}
