/** Import d'une fiche de renseignements remplie (PDF) : lecture via pdf.js dans l'app. */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { extractPdf, readSheet } from '../lib/weddingSheetImport';

export async function readSheetPdf(bytes: Uint8Array) {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const { annotations, items } = await extractPdf(pdfjs as unknown as Parameters<typeof extractPdf>[0], bytes);
  return readSheet(annotations, items);
}
