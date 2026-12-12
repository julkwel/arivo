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

const InvoiceOcr = requireOptionalNativeModule<{ recognize(uri: string): Promise<NativeLine[]> }>('InvoiceOcr');

export const ocrAvailable = InvoiceOcr != null;

/** Nothing to download beforehand on Android. */
export function prepareOcr(): void {}

export async function recognizeInvoice(uri: string, _onProgress?: (progress: number) => void): Promise<OcrText[]> {
  if (!InvoiceOcr) throw new Error('text recognition unavailable');
  const lines = await InvoiceOcr.recognize(uri);
  return lines.map((l) => ({ text: l.text, box: { x: l.x, y: l.y, width: l.width, height: l.height }, angle: l.angle }));
}
