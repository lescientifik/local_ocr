import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { Word } from './types.ts';

export interface PageImage { rgba: Uint8ClampedArray; w: number; h: number; name: string; words?: Word[] }

/** Longest side given to the OCR: A4 at about 200 dpi. */
const TARGET = 2340;

export function setupPdf(workerUrl: string, binaries: Record<string, Uint8Array>): void {
  pdfWorkerUrl = workerUrl;
  factory = class { async fetch({ filename }: { filename: string }) {
    const b = binaries[filename];
    if (!b) throw new Error(`Ressource PDF absente : ${filename}`);
    return b.slice();
  } };
}
let factory: object | undefined, pdfWorkerUrl = '';

export async function* readFile(file: File): AsyncGenerator<PageImage & { count: number }> {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    // pdf.js refuses to start its own worker from a page opened from disk, so it is given one.
    const port = new Worker(pdfWorkerUrl), worker = new pdfjs.PDFWorker({ port } as never);
    const task = pdfjs.getDocument({ worker, data: new Uint8Array(await file.arrayBuffer()), BinaryDataFactory: factory, wasmUrl: 'inline/', useWorkerFetch: false, isEvalSupported: false } as never);
    try {
      const doc = await task.promise;
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: TARGET / Math.max(v1.width, v1.height) });
        const canvas = new OffscreenCanvas(Math.round(viewport.width), Math.round(viewport.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas: null, canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport, intent: 'print' } as never).promise;
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        page.cleanup();
        yield { rgba: img.data, w: img.width, h: img.height, name: file.name, count: doc.numPages };
      }
    } finally { await task.destroy(); worker.destroy(); port.terminate(); }
    return;
  }
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, TARGET / Math.max(bmp.width, bmp.height));
  const canvas = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  yield { rgba: img.data, w: img.width, h: img.height, name: file.name, count: 1 };
}
