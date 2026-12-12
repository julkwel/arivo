import { createWorker, OEM, PSM } from 'tesseract.js';
import type { OcrText } from '../domain/invoice';

// Web app (iPhone): Tesseract compiled to WebAssembly, running in a worker of the page.
// Its files (engine and French model, copied to /app/ocr by scripts/build-web.sh) come
// from the app's own site and are kept by the service worker; the photo is read in the
// browser and never sent anywhere.

// Named after the tesseract.js and pdf.js major versions, like the folders made by scripts/build-web.sh.
const BASE = `${process.env.EXPO_BASE_URL ?? ''}/ocr/v7`;
const PDF_BASE = `${process.env.EXPO_BASE_URL ?? ''}/ocr/pdf6`;

/** An image to read: a photo, or a page of a PDF drawn as an image. */
export interface ScanPage {
  uri: string;
  width: number;
  height: number;
}

/** Pages of a PDF read at most: an invoice rarely has more. */
export const MAX_PDF_PAGES = 5;

export const ocrAvailable = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined';

const startWorker = (onProgress?: (progress: number) => void) =>
  createWorker('fra', OEM.LSTM_ONLY, {
    workerPath: `${BASE}/worker.min.js`,
    corePath: BASE,
    langPath: BASE,
    gzip: true,
    workerBlobURL: false,
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress?.(m.progress);
    },
  });

let prepared: Promise<void> | null = null;

/**
 * Loads the engine once in the background when the scan screen opens: its files (the
 * variant this browser needs) are then in the cache, and scanning works offline.
 */
export function prepareOcr(): void {
  if (prepared || !ocrAvailable) return;
  prepared = startWorker()
    .then(async (w) => void (await w.terminate()))
    .catch(() => {
      prepared = null;
    });
  // The PDF reader too (kept by the service worker), for a PDF opened offline later.
  for (const file of ['pdf.min.js', 'pdf.worker.min.js']) void fetch(`${PDF_BASE}/${file}`).catch(() => undefined);
}

/** Grayscale copy of the photo, between 1600 and 2400 px on its long side: what Tesseract reads best. */
async function prepareImage(uri: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = uri;
  await img.decode();
  const long = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = long > 2400 ? 2400 / long : long < 1600 ? 1600 / long : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    px[i] = px[i + 1] = px[i + 2] = y;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

export async function recognizeInvoice(uri: string, onProgress?: (progress: number) => void): Promise<OcrText[]> {
  const canvas = await prepareImage(uri);
  await prepared;
  const worker = await startWorker(onProgress);
  try {
    // One column of rows of varying sizes: keeps the cells of a row together.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    return (data.blocks ?? [])
      .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
      .map((l) => ({
        text: l.text.trim(),
        box: { x: l.bbox.x0, y: l.bbox.y0, width: l.bbox.x1 - l.bbox.x0, height: l.bbox.y1 - l.bbox.y0 },
        angle: (Math.atan2(l.baseline.y1 - l.baseline.y0, l.baseline.x1 - l.baseline.x0 || 1) * 180) / Math.PI,
      }));
  } finally {
    await worker.terminate();
  }
}

// pdf.js is served by the app (not bundled): loaded as a module from its own folder, only
// when a PDF is opened. Through Function so the bundler leaves this import to the browser.
const importModule = new Function('url', 'return import(url)') as (url: string) => Promise<typeof import('pdfjs-dist')>;

/** The first pages of a PDF drawn as images, at about 2000 px on their long side. */
export async function pdfPages(uri: string): Promise<ScanPage[]> {
  const pdfjs = await importModule(`${PDF_BASE}/pdf.min.js`);
  pdfjs.GlobalWorkerOptions.workerSrc = `${PDF_BASE}/pdf.worker.min.js`;
  const data = new Uint8Array(await (await fetch(uri)).arrayBuffer());
  const task = pdfjs.getDocument({ data, standardFontDataUrl: `${PDF_BASE}/standard_fonts/`, wasmUrl: `${PDF_BASE}/wasm/` });
  try {
    const doc = await task.promise;
    const pages: ScanPage[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PDF_PAGES); i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 2000 / Math.max(base.width, base.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      pages.push({ uri: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
