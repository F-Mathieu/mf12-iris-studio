import { describe, expect, it } from 'vitest';
import { receptionGroups, type Task } from '../services/production';
import { receptionPdf } from '../lib/pdf';

const base = { notes: null, item_photos: null, item_ppu: null, item_slots: null, item_orientation: null, items: [], refs: [], session_name: 'Noël' } as unknown as Task;
const t = (o: Partial<Task>): Task => ({ ...base, ...o } as Task);

describe('liste de réception', () => {
  it('classe les articles physiques par client, sans le numérique', () => {
    const g = receptionGroups([
      t({ kind: 'composition', status: 'recu', family_id: 'b', family_name: 'Martin', order_number: 'C12', style_name: 'Galaxie', iris_count: 3, participant_names: 'Léa, Tom',
        items: [{ id: '1', product_name: 'Tirage', variant_name: '30x40', category: 'impression', qty: 2, variant_id: null }, { id: '2', product_name: 'Fichier', variant_name: 'HD', category: 'numerique', qty: 1, variant_id: null }] }),
      t({ kind: 'item', family_id: 'a', family_name: 'Durand', order_number: 'C10', item_product: 'Cadre', item_variant: 'Noir', item_category: 'option', item_qty: 1 }),
      t({ kind: 'item', family_id: 'a', family_name: 'Durand', order_number: 'C11', item_product: 'Fichiers', item_variant: null, item_category: 'numerique', item_qty: 1 }),
      t({ kind: 'item', family_id: 'b', family_name: 'Martin', order_number: 'C12', item_product: 'Tirage', item_variant: '13x18', item_category: 'impression', item_qty: 4 }),
    ], new Map([['a', { first: 'Julie', phone: '+33626033611', email: 'julie@example.com' }]]));
    expect(g[0].contact).toBe('Julie   ·   06 26 03 36 11   ·   julie@example.com');
    expect(g[1].contact).toBe('');
    expect(g.map((x) => x.family)).toEqual(['Durand', 'Martin']);
    expect(g[0]).toMatchObject({ orders: 'C10', lines: [{ article: 'Cadre Noir', qty: 1 }] });
    expect(g[1].orders).toBe('C12');
    expect(g[1].lines).toEqual([{ article: 'Tirage 30x40', qty: 2, detail: 'Reçu — Galaxie · 3 iris · Léa, Tom' }, expect.objectContaining({ article: 'Tirage 13x18', qty: 4 })]);
    expect(receptionPdf({ name: 'MF/1.2' }, 'Commandé fournisseur', g).length).toBeGreaterThan(1000);
  });
});
