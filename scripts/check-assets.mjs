// After `vite build`: the app (Tauri) guesses each file's type from its first bytes. A code file whose first
// kilobyte contains a file signature (e.g. the PDF one) is served with the wrong type and its page stays black.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = 'dist/assets';
const SIGS = ['%PDF', '\x89PNG', 'GIF87a', 'GIF89a', 'PK\x03\x04', '%!PS', '{\\rtf'];
const bad = [];
for (const f of readdirSync(dir).filter((x) => /\.(m?js|css)$/.test(x))) {
  const head = readFileSync(join(dir, f)).subarray(0, 2048).toString('latin1');
  for (const s of SIGS) if (head.includes(s)) bad.push(`${f} contient « ${JSON.stringify(s)} » dans ses premiers octets`);
}
if (bad.length) { console.error('Fichiers compilés mal reconnus par l’app :\n' + bad.join('\n')); process.exit(1); }
console.log(`check-assets : ${readdirSync(dir).length} fichiers OK`);
