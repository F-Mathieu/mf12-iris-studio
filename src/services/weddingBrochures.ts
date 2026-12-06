/**
 * Brochures mariage (PDF faits par l'utilisatrice, stockés dans la base → inclus dans les sauvegardes),
 * jointes à l'e-mail « devis + contrat + CGV » selon la prestation : photo, vidéo, ou les deux.
 */
import { batch, one, sel } from './base';
import { fromBase64, toBase64 } from './attachments';
import { nowIso } from '../lib/ids';

/**
 * PDF signature checked as numbers: the text of the signature must NOT appear in the code, because the app (Tauri)
 * guesses a file's type from its first bytes and would then serve this small code file as a PDF (black pages).
 */
const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;

export type BrochureKind = 'photo' | 'video';
export const BROCHURE_LABEL: Record<BrochureKind, string> = { photo: 'Brochure photo', video: 'Brochure vidéo' };
export const BROCHURE_MAX_BYTES = 25 * 1024 * 1024;
export interface BrochureRow { kind: BrochureKind; name: string; size: number; updated_at: string }

export const listBrochures = () => sel<BrochureRow>('SELECT kind, name, size, updated_at FROM wedding_brochures ORDER BY kind');

export async function setBrochure(kind: BrochureKind, name: string, bytes: Uint8Array) {
  if (!/\.pdf$/i.test(name) && !isPdf(bytes)) throw new Error('La brochure doit être un PDF.');
  if (bytes.length > BROCHURE_MAX_BYTES) throw new Error('Brochure trop lourde (25 Mo maximum) : exportez-la en PDF compressé.');
  await batch([
    { sql: 'DELETE FROM wedding_brochures WHERE kind=?', params: [kind] },
    { sql: 'INSERT INTO wedding_brochures (kind, name, size, data, updated_at) VALUES (?, ?, ?, ?, ?)', params: [kind, name, bytes.length, toBase64(bytes), nowIso()] },
  ]);
}
export const removeBrochure = (kind: BrochureKind) => batch([{ sql: 'DELETE FROM wedding_brochures WHERE kind=?', params: [kind] }]);
export async function brochureBytes(kind: BrochureKind): Promise<Uint8Array | null> {
  const r = await one<{ data: string }>('SELECT data FROM wedding_brochures WHERE kind=?', [kind]);
  return r ? fromBase64(r.data) : null;
}

/** Brochures for a wedding's services: photo → photo, video → vidéo, photo_video → both. */
export const brochureKinds = (services: string): BrochureKind[] => (services === 'photo' ? ['photo'] : services === 'video' ? ['video'] : ['photo', 'video']);

/** Files to attach (only the brochures that were imported). */
export async function brochureFiles(services: string): Promise<{ kind: BrochureKind; name: string; bytes: Uint8Array }[]> {
  const out: { kind: BrochureKind; name: string; bytes: Uint8Array }[] = [];
  for (const k of brochureKinds(services)) {
    const r = await one<{ name: string; data: string }>('SELECT name, data FROM wedding_brochures WHERE kind=?', [k]);
    if (r) out.push({ kind: k, name: /\.pdf$/i.test(r.name) ? r.name : `${r.name}.pdf`, bytes: fromBase64(r.data) });
  }
  return out;
}
