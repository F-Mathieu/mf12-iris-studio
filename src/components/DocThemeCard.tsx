import { useEffect, useState } from 'react';
import { FileDown, ImagePlus, Palette, RotateCcw } from 'lucide-react';
import { Button, Card, CardHeader, Field, Input } from './ui';
import { pickFiles, saveFile, PDF_FILTER } from '../lib/files';
import { processLogo } from '../lib/logoProcess';
import { docTheme, hexToRgb, NAVY } from '../lib/pdfTheme';
import { toast } from 'sonner';
import { DEFAULT_DOC_COLOR, refreshDocTheme, saveDocLogo } from '../services/docTheme';
import { setSetting } from '../services/base';
import { sellerInfo } from '../services/invoices';
import { invoicePdf } from '../lib/pdf';
import { act } from '../lib/act';
import { todayIso } from '../lib/ids';

/** After a preview: tells where to import the logo when none is saved. */
export const noLogoHint = () => { if (!docTheme().logoWhite) toast.info('Pas encore de logo : importez-le dans Paramètres → Documents (le nom s’affiche à sa place).', { duration: 8000 }); };

/** Loads the documents' logo / colour once the app is open. */
export function DocThemeLoader() {
  useEffect(() => { void refreshDocTheme(); }, []);
  return null;
}

/** Paramètres → Documents : logo (une image suffit : versions blanche et foncée générées), couleur, exemple PDF. */
export function DocThemeCard({ settings, reload }: { settings: Record<string, string>; reload: () => Promise<unknown> | void }) {
  const [color, setColor] = useState(settings.doc_color || DEFAULT_DOC_COLOR);
  useEffect(() => setColor(settings.doc_color || DEFAULT_DOC_COLOR), [settings.doc_color]);
  const rgb = hexToRgb(color) ?? NAVY;
  const importLogo = async () => {
    const [f] = await pickFiles([{ name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp', 'heic'] }]);
    if (!f) return;
    await act(async () => { await saveDocLogo(await processLogo(f.bytes, rgb)); await reload(); }, 'Logo enregistré');
  };
  const saveColor = () => act(async () => {
    await setSetting('doc_color', color);
    // the dark logo takes the new colour
    if (settings.doc_logo_dark) {
      const img = await fetch(settings.doc_logo_dark).then((r) => r.arrayBuffer());
      await saveDocLogo(await processLogo(new Uint8Array(img), rgb));
    }
    await refreshDocTheme(); await reload();
  }, 'Couleur enregistrée');
  const sample = () => act(async () => {
    const seller = await sellerInfo();
    const today = todayIso();
    const bytes = invoicePdf({
      kind: 'devis', number: 'D0000-EXEMPLE', date: today, saleDate: today, validUntil: today, seller,
      client: { name: 'Client Exemple', email: 'client@exemple.fr', address: '1 rue de l’Exemple\n00000 Ville' },
      order: { number: '—', session: 'Exemple de devis' }, discounts: [], subtotal: 100000, discount: 0, total: 100000, paid: 0, balance: 100000, payments: [],
      lines: [{ label: 'Prestation exemple', rich: true, detail: 'Description de la prestation.\n\n**Comprend :**\n- un premier point ;\n- un ==second point==.', qty: 1, unit: 100000, total: 100000 }],
      deliveryNote: settings.quote_delivery_note || null, paymentInfo: settings.payment_info || null, quoteTerms: settings.quote_terms || null,
    });
    return saveFile('exemple-devis.pdf', bytes, PDF_FILTER);
  }, 'Exemple enregistré');
  const has = !!settings.doc_logo_white;
  const [size, setSize] = useState(Number(settings.doc_logo_size) || 75);
  useEffect(() => setSize(Number(settings.doc_logo_size) || 75), [settings.doc_logo_size]);
  const saveSize = () => { if (size !== (Number(settings.doc_logo_size) || 75)) void act(async () => { await setSetting('doc_logo_size', String(size)); await refreshDocTheme(); await reload(); }, 'Taille du logo enregistrée'); };
  return (
    <Card className="col-span-2">
      <CardHeader title={<span className="flex items-center gap-2"><Palette className="size-4 text-gold-400" />Documents — logo et couleur</span>}
        subtitle="Design des devis, factures, avoirs, récapitulatifs, contrat et fiche mariage. Importez votre logo (foncé sur fond blanc, ou transparent) : l’app en tire une version blanche pour les blocs foncés et une version de la couleur choisie."
        actions={<Button size="sm" icon={<FileDown className="size-3.5" />} onClick={sample}>Exemple de devis (PDF)</Button>} />
      <div className="flex flex-wrap items-end gap-6 px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="grid h-20 w-36 place-items-center rounded-lg" style={{ background: color }}>
            {has ? <img src={settings.doc_logo_white} alt="Logo (blanc)" style={{ maxHeight: `${3.5 * size / 100}rem`, maxWidth: `${7 * size / 100}rem` }} /> : <span className="text-[12px] text-white/70">Pas de logo</span>}
          </div>
          <div className="grid h-20 w-36 place-items-center rounded-lg bg-[#f2f2f2]">
            {has ? <img src={settings.doc_logo_dark} alt="Logo (foncé)" className="max-h-14 max-w-28" /> : <span className="text-[12px] text-black/50">—</span>}
          </div>
        </div>
        <div className="flex gap-2">
          <Button icon={<ImagePlus className="size-4" />} onClick={importLogo}>{has ? 'Remplacer le logo' : 'Importer le logo'}</Button>
          {has && <Button variant="ghost" onClick={() => act(async () => { await saveDocLogo(null); await reload(); }, 'Logo retiré')}>Retirer</Button>}
        </div>
        {has && <Field label={`Taille du logo : ${size} %`}>
          <input type="range" min={40} max={100} step={5} value={size} onChange={(e) => setSize(Number(e.target.value))}
            onMouseUp={saveSize} onKeyUp={saveSize} onTouchEnd={saveSize} className="h-9 w-40 accent-gold-500" />
        </Field>}
        <Field label="Couleur des blocs">
          <div className="flex items-center gap-2">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-9 w-12 cursor-pointer rounded border border-ink-600 bg-transparent" />
            <Input className="w-28 font-mono" value={color} onChange={(e) => setColor(e.target.value)} />
            <Button size="sm" variant="gold" disabled={color === (settings.doc_color || DEFAULT_DOC_COLOR) || !hexToRgb(color)} onClick={saveColor}>Appliquer</Button>
            {color !== DEFAULT_DOC_COLOR && <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} onClick={() => setColor(DEFAULT_DOC_COLOR)}>Bleu nuit</Button>}
          </div>
        </Field>
      </div>
    </Card>
  );
}
