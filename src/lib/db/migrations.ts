import type { Db } from './types';

/**
 * Ordered schema migrations. Never edit a shipped migration: append a new one.
 * Version tracked with PRAGMA user_version. Money = INTEGER cents. Rates = basis points (1% = 100).
 */
export const MIGRATIONS: string[] = [
  /* 1 — initial schema */ `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE media (
  id TEXT PRIMARY KEY, mime TEXT NOT NULL DEFAULT 'image/jpeg',
  thumb TEXT NOT NULL, full TEXT NOT NULL, width INTEGER, height INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE families (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact_first_name TEXT, phone TEXT, email TEXT,
  notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_families_name ON families(name COLLATE NOCASE);
CREATE INDEX idx_families_phone ON families(phone);

CREATE TABLE participants (
  id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL, notes TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_participants_family ON participants(family_id);

CREATE TABLE price_templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, conditions TEXT,
  archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

-- A price list belongs either to a template (its master list) or to a session (an independent copy).
CREATE TABLE price_lists (
  id TEXT PRIMARY KEY, template_id TEXT REFERENCES price_templates(id) ON DELETE CASCADE,
  source_template_id TEXT, source_template_name TEXT, name TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, date TEXT, start_time TEXT, end_time TEXT,
  location TEXT, organizer TEXT, description TEXT,
  status TEXT NOT NULL DEFAULT 'preparation' CHECK (status IN ('preparation','active','terminee','archivee')),
  price_list_id TEXT REFERENCES price_lists(id) ON DELETE SET NULL,
  slot_minutes INTEGER NOT NULL DEFAULT 20, slot_capacity INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_date ON sessions(date);

-- Registration of a family to a session, including its appointment (1 RDV per registration).
CREATE TABLE session_registrations (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  external_ref TEXT, participants_count INTEGER, notes TEXT,
  appt_date TEXT, appt_time TEXT, appt_duration INTEGER,
  appt_status TEXT NOT NULL DEFAULT 'a_venir' CHECK (appt_status IN ('a_venir','present','en_cours','termine','absent','annule')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_reg_session ON session_registrations(session_id);
CREATE INDEX idx_reg_family ON session_registrations(family_id);
CREATE UNIQUE INDEX uq_reg_ref ON session_registrations(session_id, external_ref) WHERE external_ref IS NOT NULL AND external_ref <> '';

CREATE TABLE file_references (
  id TEXT PRIMARY KEY, participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  reference TEXT NOT NULL, file_path TEXT, notes TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_fileref_participant ON file_references(participant_id);
CREATE INDEX idx_fileref_ref ON file_references(reference);

CREATE TABLE composition_styles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
  min_iris INTEGER NOT NULL DEFAULT 1, max_iris INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE composition_examples (
  id TEXT PRIMARY KEY, style_id TEXT NOT NULL REFERENCES composition_styles(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  iris_count INTEGER, caption TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_examples_style ON composition_examples(style_id);

CREATE TABLE products (
  id TEXT PRIMARY KEY, category TEXT NOT NULL CHECK (category IN ('numerique','impression','option')),
  name TEXT NOT NULL, description TEXT, media_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  style_id TEXT REFERENCES composition_styles(id) ON DELETE SET NULL,
  needs_composition INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE product_variants (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL, format TEXT, finish TEXT, extra_cost_cents INTEGER NOT NULL DEFAULT 0,
  preferred_supplier_product_id TEXT,
  active INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_variants_product ON product_variants(product_id);

-- kind 'variant' -> ref_id = product_variants.id ; kind 'style' -> ref_id = composition_styles.id (creation fee).
-- iris_count 0 = any number of iris.
CREATE TABLE price_list_items (
  id TEXT PRIMARY KEY, price_list_id TEXT NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('variant','style')), ref_id TEXT NOT NULL,
  iris_count INTEGER NOT NULL DEFAULT 0, price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  pricing_mode TEXT NOT NULL DEFAULT 'manual' CHECK (pricing_mode IN ('manual','coef','margin')),
  pricing_param REAL, enabled INTEGER NOT NULL DEFAULT 1,
  UNIQUE (price_list_id, kind, ref_id, iris_count)
);
CREATE INDEX idx_pli_list ON price_list_items(price_list_id);

-- Packs & promotions (config JSON, see lib/pricing.ts).
CREATE TABLE promotions (
  id TEXT PRIMARY KEY, price_list_id TEXT NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT,
  type TEXT NOT NULL CHECK (type IN ('pack','percent','amount','quantity')),
  config TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 100, stackable INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_promos_list ON promotions(price_list_id);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, contact TEXT, email TEXT, phone TEXT, website TEXT,
  currency TEXT NOT NULL DEFAULT 'EUR', vat_bp INTEGER NOT NULL DEFAULT 2000,
  discount_bp INTEGER NOT NULL DEFAULT 0, shipping_cents INTEGER NOT NULL DEFAULT 0,
  lead_time TEXT, notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE supplier_products (
  id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
  name TEXT NOT NULL, sku TEXT, support TEXT, format TEXT, finish TEXT,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
  equivalence TEXT NOT NULL DEFAULT 'equivalent' CHECK (equivalence IN ('equivalent','proche')),
  notes TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX idx_sp_supplier ON supplier_products(supplier_id);
CREATE INDEX idx_sp_variant ON supplier_products(variant_id);
-- Price history: the most recent valid_from is the current price.
CREATE TABLE supplier_prices (
  id TEXT PRIMARY KEY, supplier_product_id TEXT NOT NULL REFERENCES supplier_products(id) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL, price_is_ttc INTEGER NOT NULL DEFAULT 1, vat_bp INTEGER,
  discount_bp INTEGER, shipping_cents INTEGER, valid_from TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_sprice_sp ON supplier_prices(supplier_product_id, valid_from);

CREATE TABLE orders (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE RESTRICT,
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE RESTRICT,
  registration_id TEXT REFERENCES session_registrations(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','validee','annulee')),
  subtotal_cents INTEGER NOT NULL DEFAULT 0, discount_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  cost_estimate_cents INTEGER NOT NULL DEFAULT 0,
  notes TEXT, desired_delivery TEXT, payment_due_date TEXT, payment_note TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, validated_at TEXT, cancelled_at TEXT
);
CREATE INDEX idx_orders_session ON orders(session_id);
CREATE INDEX idx_orders_family ON orders(family_id);
CREATE INDEX idx_orders_status ON orders(status);

CREATE TABLE order_compositions (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  style_id TEXT REFERENCES composition_styles(id) ON DELETE SET NULL, style_name TEXT NOT NULL,
  iris_count INTEGER NOT NULL, participant_ids TEXT NOT NULL DEFAULT '[]', participant_names TEXT,
  instructions TEXT, fee_cents INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_oc_order ON order_compositions(order_id);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  composition_id TEXT REFERENCES order_compositions(id) ON DELETE SET NULL,
  variant_id TEXT REFERENCES product_variants(id) ON DELETE SET NULL,
  product_id TEXT, category TEXT NOT NULL, product_name TEXT NOT NULL, variant_name TEXT,
  qty INTEGER NOT NULL CHECK (qty > 0), unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL, unit_cost_cents INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_oi_order ON order_items(order_id);

CREATE TABLE order_discounts (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  promotion_id TEXT, kind TEXT NOT NULL CHECK (kind IN ('auto','manual')),
  label TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), reason TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_od_order ON order_discounts(order_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL CHECK (method IN ('carte','especes','cheque','virement','autre')),
  paid_at TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_payments_order ON payments(order_id);

CREATE TABLE production_tasks (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  composition_id TEXT REFERENCES order_compositions(id) ON DELETE CASCADE,
  order_item_id TEXT REFERENCES order_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('composition','item')),
  status TEXT NOT NULL DEFAULT 'a_realiser' CHECK (status IN ('a_realiser','en_cours','montage_termine','fichier_pret','impression_a_commander','commande_fournisseur','recu','livre')),
  notes TEXT, updated_at TEXT NOT NULL
);
CREATE INDEX idx_pt_order ON production_tasks(order_id);
CREATE INDEX idx_pt_status ON production_tasks(status);

CREATE TABLE supplier_orders (
  id TEXT PRIMARY KEY, supplier_id TEXT NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  reference TEXT, status TEXT NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','commandee','recue','annulee')),
  estimated_cost_cents INTEGER NOT NULL DEFAULT 0, actual_cost_cents INTEGER, shipping_cents INTEGER NOT NULL DEFAULT 0,
  ordered_at TEXT, received_at TEXT, notes TEXT, created_at TEXT NOT NULL
);
CREATE TABLE supplier_order_items (
  id TEXT PRIMARY KEY, supplier_order_id TEXT NOT NULL REFERENCES supplier_orders(id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  qty INTEGER NOT NULL, est_cost_cents INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_soi_item ON supplier_order_items(order_item_id);

CREATE TABLE session_expenses (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('location','deplacement','publicite','consommables','temps','autre')),
  label TEXT, amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), date TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_exp_session ON session_expenses(session_id);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY, entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL,
  details TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_logs(entity, entity_id);
`,
  /* 2 — supports d'impression limités à Acrylique, Alu Dibond, HD Metal Print 5 mm.
        Bases déjà initialisées : anciens supports archivés (historique conservé), HD Metal Print ajouté. */ `
UPDATE products SET archived=1, active=0
 WHERE category='impression' AND name IN ('Tirage photo premium','Papier Fine Art','Caisse américaine');
UPDATE products SET name='Alu Dibond' WHERE category='impression' AND name='Dibond aluminium';
INSERT INTO products (id, category, name, needs_composition, sort, created_at)
 SELECT lower(hex(randomblob(16))), 'impression', 'HD Metal Print 5 mm', 1, 12, strftime('%Y-%m-%dT%H:%M:%fZ','now')
 WHERE EXISTS (SELECT 1 FROM settings WHERE key='seeded' AND value='1')
   AND NOT EXISTS (SELECT 1 FROM products WHERE name='HD Metal Print 5 mm');
INSERT INTO product_variants (id, product_id, name, format, sort)
 SELECT lower(hex(randomblob(16))), p.id, f.v, f.v, f.s
 FROM products p, (SELECT '20 × 20 cm' v, 0 s UNION ALL SELECT '30 × 30 cm', 1 UNION ALL SELECT '40 × 40 cm', 2 UNION ALL SELECT '40 × 60 cm', 3) f
 WHERE p.name='HD Metal Print 5 mm' AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id=p.id);
`,
  /* 3 — paiement en plusieurs fois : échéancier choisi dans le panier (JSON { count, first_date }). */ `
ALTER TABLE orders ADD COLUMN payment_plan TEXT;
`,
  /* 4 — disposition des iris dans la création : horizontal | vertical | diagonale (NULL = non précisée). */ `
ALTER TABLE order_compositions ADD COLUMN orientation TEXT;
`,
  /* 5 — factures et avoirs : numérotation continue, contenu figé (JSON). Conservés si la commande est supprimée. */ `
CREATE TABLE invoices (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, kind TEXT NOT NULL CHECK (kind IN ('facture','avoir')),
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL, invoice_id TEXT REFERENCES invoices(id),
  issued_at TEXT NOT NULL, total_cents INTEGER NOT NULL, data TEXT NOT NULL, cancelled_by TEXT
);
CREATE INDEX idx_invoices_order ON invoices(order_id);
`,
  /* 6 — option rattachée à un article (ex. cadre sous un tirage) : id de la ligne parente. */ `
ALTER TABLE order_items ADD COLUMN parent_item_id TEXT;
`,
  /* 7 — devis : numérotation continue (D2026-0001), contenu figé (JSON), suivi envoyé / signé / refusé. */ `
CREATE TABLE quotes (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  issued_at TEXT NOT NULL, valid_until TEXT NOT NULL, total_cents INTEGER NOT NULL, data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'envoye' CHECK (status IN ('envoye','signe','refuse')), signed_at TEXT
);
CREATE INDEX idx_quotes_order ON quotes(order_id);
`,
  /* 8 — suivi du devis par inscription (cases « devis envoyé » / « devis validé » de la liste des inscrits). */ `
ALTER TABLE session_registrations ADD COLUMN quote_sent_at TEXT;
ALTER TABLE session_registrations ADD COLUMN quote_signed_at TEXT;
`,
  /* 9 — case « en attente de retour » (récap envoyé, réponse attendue), cochée à la main. */ `
ALTER TABLE session_registrations ADD COLUMN awaiting_reply_at TEXT;
`,
  /* 10 — case « commande traitée » (tout est fait pour cette famille), cochée à la main. */ `
ALTER TABLE session_registrations ADD COLUMN done_at TEXT;
`,
  /* 11 — compta : déclarations URSSAF (instantané figé à la déclaration) et dépenses générales (hors séance). */ `
CREATE TABLE urssaf_declarations (
  id TEXT PRIMARY KEY, period_start TEXT NOT NULL, period_end TEXT NOT NULL,
  ca_services_cents INTEGER NOT NULL, ca_sales_cents INTEGER NOT NULL,
  social_cents INTEGER NOT NULL, tax_cents INTEGER NOT NULL, other_cents INTEGER NOT NULL,
  declared_at TEXT NOT NULL, paid_at TEXT, note TEXT, created_at TEXT NOT NULL
);
CREATE TABLE general_expenses (
  id TEXT PRIMARY KEY, date TEXT NOT NULL, category TEXT NOT NULL, label TEXT, supplier TEXT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), method TEXT, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_gexp_date ON general_expenses(date);
`,
  /* 12 — univers de séance (Iris, Noël, Halloween…) : catalogue par univers (NULL = commun), template par défaut,
        textes propres (brochure, e-mails ; vides = textes des Paramètres). */ `
CREATE TABLE universes (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
  default_template_id TEXT REFERENCES price_templates(id) ON DELETE SET NULL,
  brochure_intro TEXT, offers_mail_body TEXT, recap_mail_body TEXT,
  archived INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
ALTER TABLE sessions ADD COLUMN universe_id TEXT REFERENCES universes(id) ON DELETE SET NULL;
ALTER TABLE price_templates ADD COLUMN universe_id TEXT REFERENCES universes(id) ON DELETE SET NULL;
ALTER TABLE composition_styles ADD COLUMN universe_id TEXT REFERENCES universes(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN universe_id TEXT REFERENCES universes(id) ON DELETE SET NULL;
`,
  /* 13 — produits et variantes dans un ou plusieurs univers (aucun lien = commun ; variante sans lien = univers
        de son produit). Remplace products.universe_id (colonne conservée, plus utilisée). */ `
CREATE TABLE catalog_universes (
  kind TEXT NOT NULL CHECK (kind IN ('product','variant')), ref_id TEXT NOT NULL,
  universe_id TEXT NOT NULL REFERENCES universes(id) ON DELETE CASCADE,
  PRIMARY KEY (kind, ref_id, universe_id)
);
CREATE INDEX idx_cu_universe ON catalog_universes(universe_id);
INSERT OR IGNORE INTO catalog_universes (kind, ref_id, universe_id) SELECT 'product', id, universe_id FROM products WHERE universe_id IS NOT NULL;
UPDATE products SET universe_id=NULL;
`,
  /* 14 — pièces jointes d’une commande (devis signé, capture d’e-mail, bon de commande…) : fichier en base64
        dans la base → inclus dans les sauvegardes. Supprimées avec la commande (sauvegarde faite juste avant). */ `
CREATE TABLE order_attachments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'autre', name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
  data TEXT NOT NULL, note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_attach_order ON order_attachments(order_id);
`,
  /* 15 — encaissements d’une commande supprimée : conservés dans le livre des recettes (instantané à la suppression). */ `
CREATE TABLE archived_receipts (
  id TEXT PRIMARY KEY, paid_at TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL,
  order_number TEXT, client TEXT, session TEXT, invoice TEXT, sales_cents INTEGER NOT NULL DEFAULT 0,
  note TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_arch_receipts_date ON archived_receipts(paid_at);
`,
  /* 16 — photos de séance : aperçus (fichiers hors base, dossier « apercus ») par inscription, n° = nom du fichier,
        notes 0 à 5 étoiles (comme Lightroom) ; n° des photos sur les lignes de commande (texte, conservé si les aperçus sont supprimés) ;
        livraison (lien TransferNow, date d’envoi). */ `
CREATE TABLE session_photos (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  registration_id TEXT NOT NULL REFERENCES session_registrations(id) ON DELETE CASCADE,
  number TEXT NOT NULL, file_name TEXT, width INTEGER, height INTEGER, size INTEGER NOT NULL DEFAULT 0,
  rating INTEGER NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5), created_at TEXT NOT NULL, UNIQUE (registration_id, number)
);
CREATE INDEX idx_photos_session ON session_photos(session_id);
ALTER TABLE order_items ADD COLUMN photos TEXT;
ALTER TABLE order_items ADD COLUMN photo_session_id TEXT;
ALTER TABLE orders ADD COLUMN delivery_link TEXT;
ALTER TABLE orders ADD COLUMN delivered_at TEXT;
-- photos à choisir par unité vendue (NULL = aucune, 1 = photo à l’unité / tirage, 5 = pack 5 photos, 0 = toutes les photos)
ALTER TABLE products ADD COLUMN photos_per_unit INTEGER;
`,
  /* 17 — mariages : projet par couple (séance de l’univers Mariage + devis/commande), photo et/ou vidéo, acompte et solde,
        fiche de renseignements du jour J (JSON), livrables (teaser / premières photos, film et galerie), album. */ `
CREATE TABLE weddings (
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  partner1 TEXT NOT NULL, partner2 TEXT, date TEXT,
  services TEXT NOT NULL DEFAULT 'photo' CHECK (services IN ('photo','video','photo_video')),
  status TEXT NOT NULL DEFAULT 'devis' CHECK (status IN ('devis','signe','livre','annule')),
  deposit_bp INTEGER NOT NULL DEFAULT 3000, balance_count INTEGER NOT NULL DEFAULT 1,
  signed_at TEXT, info TEXT, info_sent_at TEXT, info_received_at TEXT,
  teaser_delivered_at TEXT, final_delivered_at TEXT, teaser_link TEXT, final_link TEXT,
  album_supplier_id TEXT REFERENCES suppliers(id) ON DELETE SET NULL, album_status TEXT NOT NULL DEFAULT 'aucun', album_dates TEXT, album_note TEXT,
  notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_weddings_date ON weddings(date);
`,
  /* 18 — agenda : événements libres (prestation, livraison, rendez-vous, perso…) avec rappel N jours avant et
        journée réservée ; orientation d’un tirage photo (vertical / horizontal) choisie sur la ligne de commande. */ `
CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY, title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'rdv' CHECK (kind IN ('prestation','livraison','rdv','perso','autre')),
  date TEXT NOT NULL, end_date TEXT, start_time TEXT, end_time TEXT, location TEXT, notes TEXT,
  remind_days INTEGER, blocks_day INTEGER NOT NULL DEFAULT 0, done_at TEXT,
  family_id TEXT REFERENCES families(id) ON DELETE SET NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_events_date ON calendar_events(date);
ALTER TABLE order_items ADD COLUMN orientation TEXT;
`,
  /* 19 — BAT (bons à tirer) d’une commande : copie basse définition filigranée (base64, dans la base → sauvegardes),
        versions, suivi envoyé / validé / corrections demandées. L’original reste dans Lightroom. */ `
CREATE TABLE proofs (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  label TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, file_name TEXT, data TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'a_envoyer' CHECK (status IN ('a_envoyer','envoye','valide','corrections','remplace')),
  sent_at TEXT, answered_at TEXT, comment TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_proofs_order ON proofs(order_id);
`,
  /* 20 — notes internes d’une commande (remarques pour soi : livrer les fichiers, pas urgent…), jamais imprimées ni envoyées. */ `
ALTER TABLE orders ADD COLUMN internal_notes TEXT;
`,
  /* 21 — style dont les iris forment un seul visuel (puzzle, fusion) : format conseillé = celui d’un iris. */ `
ALTER TABLE composition_styles ADD COLUMN single_visual INTEGER NOT NULL DEFAULT 0;
`,
  /* 22 — postproduction : urgence (0 normale, 1 prioritaire, 2 urgent) et ordre de traitement choisi (rang, NULL = non classé). */ `
ALTER TABLE production_tasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;
ALTER TABLE production_tasks ADD COLUMN rank REAL;
`,
  /* 23 — tâche de postproduction retirée du suivi (non recréée si la commande est corrigée ; restaurable). */ `
ALTER TABLE production_tasks ADD COLUMN deleted_at TEXT;
`,
  /* 24 — cadre (produit « Options ») proposé automatiquement sous les tirages de ces produits, au même format : liste JSON d’ids de produits. */ `
ALTER TABLE products ADD COLUMN frame_for TEXT;
`,
  /* 25 — photos supplémentaires d’un produit (défilé) et catalogues PDF fournisseurs (en base → sauvegardés) ; page du catalogue liée à un produit. */ `
CREATE TABLE product_media (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_pm_product ON product_media(product_id);
CREATE TABLE catalog_docs (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, file_name TEXT, size INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, created_at TEXT NOT NULL
);
ALTER TABLE products ADD COLUMN catalog_doc_id TEXT REFERENCES catalog_docs(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN catalog_page INTEGER;
`,
  /* 26 — thème visuel du mode présentation client propre à l’univers (NULL = classique, 'noel'…). */ `
ALTER TABLE universes ADD COLUMN present_theme TEXT;
`,
  /* 27 — postproduction : statut « En attente validation client » (entre Montage terminé et Fichier prêt) ; la contrainte CHECK impose de reconstruire la table. */ `
CREATE TABLE production_tasks_v27 (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  composition_id TEXT REFERENCES order_compositions(id) ON DELETE CASCADE,
  order_item_id TEXT REFERENCES order_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('composition','item')),
  status TEXT NOT NULL DEFAULT 'a_realiser' CHECK (status IN ('a_realiser','en_cours','montage_termine','attente_validation','fichier_pret','impression_a_commander','commande_fournisseur','recu','livre')),
  notes TEXT, updated_at TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, rank REAL, deleted_at TEXT
);
INSERT INTO production_tasks_v27 (id, order_id, composition_id, order_item_id, kind, status, notes, updated_at, priority, rank, deleted_at)
  SELECT id, order_id, composition_id, order_item_id, kind, status, notes, updated_at, priority, rank, deleted_at FROM production_tasks;
DROP TABLE production_tasks;
ALTER TABLE production_tasks_v27 RENAME TO production_tasks;
CREATE INDEX idx_pt_order ON production_tasks(order_id);
CREATE INDEX idx_pt_status ON production_tasks(status);
`,
  /* 28 — coût fournisseur réel d’une commande (facture fournisseur, en pièce jointe) : remplace l’estimation dans les marges et la compta. */ `
ALTER TABLE orders ADD COLUMN supplier_cost_cents INTEGER;
ALTER TABLE orders ADD COLUMN supplier_cost_date TEXT;
ALTER TABLE orders ADD COLUMN supplier_cost_note TEXT;
`,
  /* 29 — calculateur : albums (feuilles incluses, feuille supplémentaire, prix pack avec coffret) et frais de port par commande. */ `
ALTER TABLE supplier_products ADD COLUMN included_sheets INTEGER;
ALTER TABLE supplier_products ADD COLUMN extra_sku TEXT;
ALTER TABLE supplier_products ADD COLUMN pack_sku TEXT;
ALTER TABLE suppliers ADD COLUMN order_shipping_cents INTEGER;
ALTER TABLE suppliers ADD COLUMN free_shipping_cents INTEGER;
`,
  /* 30 — photo de couverture de la brochure des offres, choisie par univers (image de la table media). */ `
ALTER TABLE universes ADD COLUMN brochure_cover_media_id TEXT;
`,
  /* 31 — composition du calculateur liée à une variante du catalogue (coût recalculé avec les prix fournisseur actuels) ;
     photo de couverture de la brochure choisie par séance (prioritaire sur celle de l’univers). */ `
ALTER TABLE product_variants ADD COLUMN calc_json TEXT;
ALTER TABLE sessions ADD COLUMN brochure_cover_media_id TEXT;
`,
  /* 32 — libellés clients (créés par l’utilisateur, avec couleur) et date d’envoi de l’e-mail « absence sans prévenir ». */ `
CREATE TABLE tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE family_tags (
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE, tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (family_id, tag_id)
);
CREATE INDEX idx_family_tags_tag ON family_tags(tag_id);
ALTER TABLE session_registrations ADD COLUMN noshow_mail_at TEXT;
`,
  /* 33 — statut de rendez-vous personnalisé (réglage `flag_settings.customAppt`), en plus du statut de base qui garde les règles. */ `
ALTER TABLE session_registrations ADD COLUMN appt_custom TEXT;
`,
  /* 34 — brochure personnalisée : photo de couverture choisie pour le client (session_photos.id ; NULL = la mieux notée). */ `
ALTER TABLE session_registrations ADD COLUMN brochure_photo_id TEXT;
`,
  /* 35 — « Bon à savoir » de la brochure propre à une séance (une ligne par point ; NULL = texte par défaut). */ `
ALTER TABLE sessions ADD COLUMN brochure_notes TEXT;
`,
  /* 36 — bons cadeaux (numérotation BC2026-0001, recette à la vente ; utilisés comme règlement d’une commande, hors livre des recettes) ;
        rappel de rendez-vous la veille (date + moyen). */ `
CREATE TABLE gift_cards (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('montant','prestation')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  label TEXT, buyer_family_id TEXT REFERENCES families(id) ON DELETE SET NULL, buyer_name TEXT, buyer_email TEXT, buyer_phone TEXT,
  beneficiary TEXT, message TEXT, sold_at TEXT NOT NULL, method TEXT NOT NULL, expires_at TEXT,
  cancelled_at TEXT, refund_cents INTEGER NOT NULL DEFAULT 0, design TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
ALTER TABLE payments ADD COLUMN gift_card_id TEXT REFERENCES gift_cards(id);
CREATE INDEX idx_payments_gift ON payments(gift_card_id);
ALTER TABLE session_registrations ADD COLUMN reminder_at TEXT;
ALTER TABLE session_registrations ADD COLUMN reminder_via TEXT;
`,
  /* 37 — durée de validité du lien de livraison (jours, saisie libre ; vide = pas d’alerte d’expiration). */ `
ALTER TABLE orders ADD COLUMN delivery_link_days INTEGER;
`,
  /* 38 — codes promo et parrainage : code promo (remise % ou €, conditions), code de parrainage d’une famille (remise au filleul),
        récompense du parrain (code à usage unique créé à la validation de la commande du filleul). */ `
CREATE TABLE promo_codes (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('promo','parrainage','recompense')),
  label TEXT, pct_bp INTEGER, amount_cents INTEGER, min_cents INTEGER NOT NULL DEFAULT 0,
  starts_at TEXT, ends_at TEXT, max_uses INTEGER, once_per_family INTEGER NOT NULL DEFAULT 1,
  universe_id TEXT REFERENCES universes(id) ON DELETE SET NULL,
  family_id TEXT REFERENCES families(id) ON DELETE CASCADE,
  source_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  active INTEGER NOT NULL DEFAULT 1, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_promo_family ON promo_codes(family_id);
ALTER TABLE order_discounts ADD COLUMN promo_code_id TEXT REFERENCES promo_codes(id) ON DELETE SET NULL;
ALTER TABLE order_discounts ADD COLUMN pct_bp INTEGER;
CREATE INDEX idx_od_promo ON order_discounts(promo_code_id);
ALTER TABLE families ADD COLUMN referred_by TEXT REFERENCES families(id) ON DELETE SET NULL;
`,
  /* 39 — rendez-vous lus dans le Calendrier du Mac (synchronisé avec l’iPhone) : copie locale, liens famille / inscription. */ `
CREATE TABLE phone_events (
  id TEXT PRIMARY KEY, calendar_id TEXT, calendar TEXT, title TEXT NOT NULL,
  date TEXT NOT NULL, time TEXT, end_date TEXT, end_time TEXT, all_day INTEGER NOT NULL DEFAULT 0,
  location TEXT, notes TEXT, recurring INTEGER NOT NULL DEFAULT 0,
  family_id TEXT REFERENCES families(id) ON DELETE SET NULL,
  suggested_family_id TEXT REFERENCES families(id) ON DELETE SET NULL,
  registration_id TEXT REFERENCES session_registrations(id) ON DELETE SET NULL,
  ignored INTEGER NOT NULL DEFAULT 0, removed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_phone_events_date ON phone_events(date);
`,
  // 40 — description mise en forme d'une ligne de commande (devis mariage : titre + description)
  `ALTER TABLE order_items ADD COLUMN description TEXT;`,
  // 41 — adresse postale du client (facultative), imprimée sur les devis et factures
  `ALTER TABLE families ADD COLUMN address TEXT;`,
  // 42 — brochures mariage (PDF de l'utilisatrice) jointes au devis : une par prestation (photo, vidéo)
  `CREATE TABLE wedding_brochures (kind TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL, updated_at TEXT NOT NULL);`,
  // 43 — parties d'un pack de photos (ex. [{"label":"Boule","count":1},{"label":"Tirages","count":5}]) : photos choisies par partie
  `ALTER TABLE products ADD COLUMN photo_slots TEXT;`,
  // 44 — liste « À faire » : tâches libres (échéance, priorité 0 aucune → 3 haute, libellé de couleur, client lié facultatif)
  `CREATE TABLE todo_labels (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
INSERT INTO todo_labels (id, name, color, sort) VALUES ('tl_postprod', 'Postproduction', '#8b5cf6', 1), ('tl_admin', 'Administration', '#3b82f6', 2),
  ('tl_commandes', 'Commandes', '#d4af69', 3), ('tl_clients', 'Clients', '#22c55e', 4), ('tl_com', 'Communication', '#ec4899', 5);
CREATE TABLE todos (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT, due_date TEXT, priority INTEGER NOT NULL DEFAULT 0,
  label_id TEXT REFERENCES todo_labels(id) ON DELETE SET NULL,
  family_id TEXT REFERENCES families(id) ON DELETE SET NULL, done_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX idx_todos_open ON todos(done_at, due_date);`,
  // 45 — À faire : récurrence, sous-tâches (JSON), liens commande / mariage / séance, listes toutes prêtes (étapes datées depuis une date de référence)
  `ALTER TABLE todos ADD COLUMN repeat TEXT;
ALTER TABLE todos ADD COLUMN prev_id TEXT;
ALTER TABLE todos ADD COLUMN steps TEXT;
ALTER TABLE todos ADD COLUMN order_id TEXT REFERENCES orders(id) ON DELETE SET NULL;
ALTER TABLE todos ADD COLUMN wedding_id TEXT REFERENCES weddings(id) ON DELETE SET NULL;
ALTER TABLE todos ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
CREATE INDEX idx_todos_family ON todos(family_id);
CREATE TABLE todo_templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'libre', items TEXT NOT NULL DEFAULT '[]', sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
INSERT INTO todo_templates (id, name, kind, sort, created_at, items) VALUES
('tt_mariage', 'Préparer un mariage', 'mariage', 1, '2026-12-08T00:00:00.000Z', '[
{"title":"Rendez-vous de préparation avec les mariés","offset":-90,"label_id":"tl_clients","priority":2},
{"title":"Repérage des lieux","offset":-60,"label_id":"tl_clients","priority":1},
{"title":"Recevoir la fiche jour J","offset":-45,"label_id":"tl_clients","priority":2},
{"title":"Valider le déroulé et les photos de groupe","offset":-30,"label_id":"tl_clients","priority":2},
{"title":"Vérifier l’acompte et l’échéancier","offset":-14,"label_id":"tl_admin","priority":2},
{"title":"Préparer le matériel","offset":-2,"label_id":"tl_postprod","priority":3,"steps":["Batteries chargées","Cartes mémoire vidées et formatées","Objectifs nettoyés","Flashs et piles","Trépied, réflecteur"]},
{"title":"Confirmer horaires et adresses","offset":-1,"label_id":"tl_clients","priority":3},
{"title":"Sauvegarder les cartes (2 copies)","offset":1,"label_id":"tl_postprod","priority":3},
{"title":"Envoyer le teaser","offset":7,"label_id":"tl_com","priority":2},
{"title":"Livrer la galerie","offset":45,"label_id":"tl_postprod","priority":3},
{"title":"Demander un avis","offset":60,"label_id":"tl_com","priority":1}]'),
('tt_seance', 'Préparer une séance', 'seance', 2, '2026-12-08T00:00:00.000Z', '[
{"title":"Annoncer la séance","offset":-21,"label_id":"tl_com","priority":2},
{"title":"Vérifier les inscriptions et les créneaux","offset":-7,"label_id":"tl_clients","priority":2},
{"title":"Préparer le décor et le matériel","offset":-2,"label_id":"tl_postprod","priority":2,"steps":["Décor monté et testé","Batteries chargées","Cartes mémoire vidées","Accessoires"]},
{"title":"Envoyer les rappels de rendez-vous","offset":-1,"label_id":"tl_clients","priority":3},
{"title":"Sauvegarder et trier les photos","offset":1,"label_id":"tl_postprod","priority":3},
{"title":"Préparer les aperçus pour la vente","offset":3,"label_id":"tl_postprod","priority":2}]');`,
  // 46 — enchaînements automatiques : un événement (mariage signé, commande validée / soldée, séance terminée) crée des tâches ou applique une liste toute prête
  `CREATE TABLE automations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, trigger TEXT NOT NULL, action TEXT NOT NULL DEFAULT 'task',
  template_id TEXT REFERENCES todo_templates(id) ON DELETE SET NULL, task_title TEXT, offset_days INTEGER NOT NULL DEFAULT 0, ref TEXT NOT NULL DEFAULT 'event',
  label_id TEXT REFERENCES todo_labels(id) ON DELETE SET NULL, priority INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE automation_runs (automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE, entity_id TEXT NOT NULL, run_at TEXT NOT NULL, PRIMARY KEY (automation_id, entity_id));
INSERT INTO automations (id, name, trigger, action, template_id, task_title, offset_days, ref, label_id, priority, active, sort, created_at) VALUES
('au_mariage_liste', 'Mariage signé : préparer le mariage', 'wedding_signed', 'template', 'tt_mariage', NULL, 0, 'date', NULL, 0, 1, 1, '2026-12-09T00:00:00.000Z'),
('au_mariage_bienvenue', 'Mariage signé : mail de bienvenue', 'wedding_signed', 'task', NULL, 'Envoyer le mail de bienvenue à {client}', 0, 'event', 'tl_clients', 2, 1, 2, '2026-12-09T00:00:00.000Z'),
('au_commande_prod', 'Commande validée : lancer la production', 'order_validated', 'task', NULL, 'Lancer la production — {client} ({commande})', 1, 'event', 'tl_postprod', 2, 1, 3, '2026-12-09T00:00:00.000Z'),
('au_commande_avis', 'Commande soldée : demander un avis', 'order_paid', 'task', NULL, 'Demander un avis à {client}', 14, 'event', 'tl_com', 1, 1, 4, '2026-12-09T00:00:00.000Z'),
('au_seance_tri', 'Séance terminée : trier les photos', 'session_done', 'task', NULL, 'Trier et retoucher les photos — {seance}', 1, 'event', 'tl_postprod', 3, 0, 5, '2026-12-09T00:00:00.000Z');`,
  /* 47 — historique client : e-mails préparés dans Mail (notés automatiquement), appels, SMS, rendez-vous, notes saisis à la main. */ `
CREATE TABLE client_events (
  id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('email','appel','sms','rdv','note','autre')),
  title TEXT NOT NULL, detail TEXT, at TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL, wedding_id TEXT REFERENCES weddings(id) ON DELETE SET NULL,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL, auto INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX idx_client_events_family ON client_events(family_id, at);`,
  /* 48 — programme de fidélité : paliers atteints par client (date, cadeau à valider / à offrir / offert / ignoré / sauté)
        + libellé de tâche « Fidélité ». Réglages des paliers dans settings.loyalty (JSON). */ `
CREATE TABLE loyalty_tiers (
  family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE, tier TEXT NOT NULL CHECK (tier IN ('bronze','argent','or')),
  reached_at TEXT NOT NULL, gift_state TEXT NOT NULL CHECK (gift_state IN ('a_valider','a_offrir','offert','ignore','saute')),
  gift_at TEXT, gift_order_id TEXT REFERENCES orders(id) ON DELETE SET NULL, PRIMARY KEY (family_id, tier)
);
INSERT OR IGNORE INTO todo_labels (id, name, color, sort) VALUES ('tl_fidelite', 'Fidélité', '#e5b54a', 6);`,
  /* 49 — tutoiement du client (e-mails, SMS et devis au « tu ») */ `
ALTER TABLE families ADD COLUMN tutoie INTEGER NOT NULL DEFAULT 0;
`,
  /* 50 — chèque à encaisser plus tard : la commande est payée, le chèque attend la date prévue (cash_on) puis est marqué encaissé (cashed_at). */ `
ALTER TABLE payments ADD COLUMN cash_on TEXT;
ALTER TABLE payments ADD COLUMN cashed_at TEXT;
`,
  /* 51 — postproduction : tâche ajoutée à la main sur une commande (« Refaire le montage… ») : kind 'manuel' + titre ; la contrainte CHECK impose de reconstruire la table. */ `
CREATE TABLE production_tasks_v51 (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  composition_id TEXT REFERENCES order_compositions(id) ON DELETE CASCADE,
  order_item_id TEXT REFERENCES order_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('composition','item','manuel')),
  status TEXT NOT NULL DEFAULT 'a_realiser' CHECK (status IN ('a_realiser','en_cours','montage_termine','attente_validation','fichier_pret','impression_a_commander','commande_fournisseur','recu','livre')),
  notes TEXT, updated_at TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0, rank REAL, deleted_at TEXT, title TEXT
);
INSERT INTO production_tasks_v51 (id, order_id, composition_id, order_item_id, kind, status, notes, updated_at, priority, rank, deleted_at)
  SELECT id, order_id, composition_id, order_item_id, kind, status, notes, updated_at, priority, rank, deleted_at FROM production_tasks;
DROP TABLE production_tasks;
ALTER TABLE production_tasks_v51 RENAME TO production_tasks;
CREATE INDEX idx_pt_order ON production_tasks(order_id);
CREATE INDEX idx_pt_status ON production_tasks(status);
`,
  /* 52 — justificatifs joints à une déclaration URSSAF enregistrée (PDF de l’accusé de réception…) */ `
CREATE TABLE urssaf_declaration_files (
  id TEXT PRIMARY KEY, declaration_id TEXT NOT NULL REFERENCES urssaf_declarations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX idx_udf_decl ON urssaf_declaration_files(declaration_id);
`,
  /* 53 — devis : création / article en « variante » (prix affiché, hors total ; à trancher avant validation) ; image de référence choisie pour le montage */ `
ALTER TABLE order_compositions ADD COLUMN is_alternative INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_compositions ADD COLUMN ref_media_id TEXT;
ALTER TABLE order_items ADD COLUMN is_alternative INTEGER NOT NULL DEFAULT 0;
`,
];

export async function migrate(db: Db): Promise<number> {
  const [{ user_version }] = await db.select<{ user_version: number }>('PRAGMA user_version');
  let v = user_version;
  for (let i = v; i < MIGRATIONS.length; i++) {
    await db.batch([{ sql: MIGRATIONS[i] }, { sql: `PRAGMA user_version = ${i + 1};` }]);
    v = i + 1;
  }
  return v;
}
