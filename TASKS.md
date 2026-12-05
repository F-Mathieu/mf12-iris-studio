# Tâches — MF12 Studio (branche main)

## État actuel (01/12/2026)
- **Dernière version publiée : v2.20.0**. 125 tests vitest OK.
- **Non publié** : rien. **À confirmer par l’utilisatrice sur le Mac** : autorisation Calendrier et rendez-vous iPhone (v2.18.0) ; éditeur du devis mariage et import d’une fiche remplie dans Aperçu (v2.20.0). Proposé : lecture des fiches papier/scan (reconnaissance de texte macOS).
- **Tableau de bord — suite prévue** (liste validée 26/11) : 2) « Aujourd’hui / cette semaine » (fait) ; 3) seuils micro-entreprise + trésorerie 30/60/90 j (fait) ; 4) périodes rapides + clic sur les chiffres (fait) ; puis objectifs CA, transformation, délais de production, mariages par saison, sources clients, widgets personnalisables, recherche ⌘K, masquer les montants, raccourcis.
- Toutes les étapes de la feuille de route sont faites. On travaille maintenant au fil des retours de l’utilisateur (il teste sur Mac et demande des améliorations).
- Dernières versions : v2.20.0 devis mariage : titre + description mise en forme (gras, italique, surligné, puces) jusque dans le PDF (migration 40), devis d’avant l’app en pièce jointe, fiche de renseignements remplissable + import automatique · v2.19.0 devis mariage : désignations et remarques multi-lignes, remarques imprimées sur le PDF du devis · v2.18.0 rendez-vous de l’iPhone (Calendrier macOS, synchro auto, liens clients ; migration 39) · v2.17.0 codes promo et parrainage (récompense du parrain, migration 38) · v2.16.0 suivi des livraisons (liens qui expirent selon la durée saisie, e-mail du lien, migration 37) + bilan de séance PDF interne · v2.15.0 bons cadeaux (visuel PDF, règlement, compta), rappels de RDV la veille, inviter d’anciens clients (migration 36) · v2.14.2 brochure personnalisée : choix des produits illustrés (par défaut numériques + tirages papier) · v2.14.1 « Bon à savoir » de la brochure modifiable par séance (migration 35) · v2.14.0 brochure personnalisée avec les photos du client (couverture, « Vos photos », produits illustrés ; migration 34) · v2.13.0 postproduction : liste « À relancer » dans l’app (relance e-mail, appel/SMS notés) · v2.12.1 postproduction : export CSV « À relancer » (attente validation + coordonnées) · v2.12.0 statuts renommables / recolorables + statuts de RDV personnalisés (migration 33) · v2.11.0 libellés clients, drapeau « absent sans prévenir » réglable, e-mail d’absence, couleurs des statuts (migration 32) · v2.10.0 calculateur → catalogue (composition liée), bilan des hausses à l’import fournisseur, couverture de brochure par séance (migration 31) · v2.9.2 photo de couverture de la brochure par univers (migration 30) · v2.9.1 brochure des offres selon la séance (brochure photo sans iris, couleur du thème) · v2.9.0 calculateur (grille DreambooksPro importée en local, −50 % 2e personnalisation, après URSSAF, Mes prix) + coût fournisseur réel des commandes (migrations 28-29) · v2.8.3 postproduction suit le BAT · v2.8.2 colonne « En attente validation client » (migration 27) · v2.8.1 bouton « Devis + BAT + RIB » · v2.8.0 tableau de bord (cette semaine, seuils + projection, trésorerie 30/60/90 j, périodes, chiffres cliquables), mariages hors page Séances · v2.7.5 thèmes Fête des mères, Iris, Halloween, Back to school · v2.7.4 commande → fiche client · v2.7.3 présentation : liste des clients de la séance · v2.7.2 thème Noël du mode présentation (par univers) · v2.7.1 page Catalogue par univers, cadre filtré par univers · v2.7.0 photos multiples des produits, catalogues PDF fournisseurs (page liée), cadres proposés sous les tirages, grille sans « Créations » si aucun style · v2.6.3 menu Commerce / Administration repliable · v2.6.2 supprimer un produit du catalogue · v2.6.1 dupliquer un produit, tarif fournisseur partagé · v2.6.0 tableau de bord « Actions requises » · v2.5.5 double-clic tâche → commande · v2.5.4 postproduction : supprimer / restaurer des tâches (migration 23) · v2.5.3 ligne « Fichiers numériques » à prix libre (sans montage) · v2.5.2 BAT : choix du filigrane à l’ajout · v2.5.1 changer le montage d’une création (prénoms, disposition, souhaits gardés) + correctif libellés de lignes · v2.5.0 postproduction : urgence, ordre de traitement (glisser-déposer), tri (migration 22) · v2.4.9 disposition « En un seul iris (puzzle) » · v2.4.8 style « un seul visuel » (puzzle → format d’1 iris, migration 21) · v2.4.7 seuils de promo après remise commerciale · v2.4.6 statuts modifiables en un clic · v2.4.5 notes internes de commande · v2.4.4 BAT (joindre le RIB, suppression après envoi) · v2.4.3 agenda (RDV affichés, suppression) · v2.4.2 glisser-déposer Mac (✓ vérifié) · v2.4.1 BAT bande centrale · v2.4.0 stats par univers, relances & avis, BAT, filtre note exacte · v2.3.0 agenda, rappels « À faire », orientation tirages, copie Lightroom · v2.2.0 photos de séance, mariages · v2.1.x univers, compta, pièces jointes, registre des devis. Détail : PROJECT_STATUS.md.

## Règles de travail
- Réponses courtes en français. Développer sur `claude/gracious-gates-xu2t2t`, avancer `main` en fast-forward seulement à la publication.
- **Publier uniquement quand l’utilisateur dit « publie »** : bump version (package.json, src-tauri/tauri.conf.json, src-tauri/Cargo.toml, src-tauri/Cargo.lock ligne `iris-studio`, package-lock.json ×2) → commit → push branche + `main` → workflow_dispatch `build-macos.yml` sur `main` avec `release_tag=vX.Y.Z` (`gh api` REST : POST actions/workflows/build-macos.yml/dispatches — le MCP GitHub est retiré) → **annuler le run « push » en doublon** → vérifier ~8 min plus tard (send_later) puis donner le lien .dmg. Si le run reste « queued » > 15 min : relancer avec `runner=macos-15-intel`.
- La release contient aussi `MF12-Studio-macOS.zip` (nom fixe) ; installation Terminal (dernière version) :
  `curl -fL -o /tmp/mf12.zip https://github.com/F-Mathieu/mf12-iris-studio/releases/latest/download/MF12-Studio-macOS.zip && rm -rf "/Applications/MF12 Studio.app" && ditto -x -k /tmp/mf12.zip /Applications && rm /tmp/mf12.zip && xattr -dr com.apple.quarantine "/Applications/MF12 Studio.app" && open "/Applications/MF12 Studio.app"`
- Données de l’app sur le Mac : `~/Library/Application Support/fr.mf12.studio/` (studio.db, apercus/, backups/, envois/).
- Dépôt public : jamais de prix d’achat, données clients ni documents commerciaux. Changements d’interface : vérification Playwright sur `npm run dev` (vite port 5199) ; vitest + tsc systématiques.
- Prochaine migration : **40** (dernière : 39 `phone_events` ; 38 `promo_codes`, `order_discounts.promo_code_id/pct_bp`, `families.referred_by` ; 37 `orders.delivery_link_days` ; 36 `gift_cards`, `payments.gift_card_id`, `session_registrations.reminder_at/reminder_via` ; 35 `sessions.brochure_notes` ; 34 `session_registrations.brochure_photo_id` ; 33 `session_registrations.appt_custom` ; 32 `tags`, `family_tags`, `session_registrations.noshow_mail_at` ; 31 `product_variants.calc_json`, `sessions.brochure_cover_media_id` ; 30 `universes.brochure_cover_media_id` ; 29 calculateur `supplier_products.included_sheets/extra_sku/pack_sku`, `suppliers.order_shipping_cents/free_shipping_cents`).

## Feuille de route (validée avec l’utilisateur)
| Étape | Contenu | État |
|---|---|---|
| 0 | MF12 Studio séparée d’Iris Studio (branche `iris` figée 1.1.13) + import des données | Fait, publié v2.0.0 |
| 1 | Compta micro-entreprise ; déclaration mensuelle (1re en décembre 2026, depuis le début d’activité), versement libératoire, prestations de services BIC | Fait, publié v2.1.0 |
| 2 | **Univers de séance** (Iris, Back to school, Noël, Halloween, Fête des mères…) : catalogue par univers (+ « commun »), template par défaut, textes brochure / e-mails ; données actuelles = univers Iris | Fait, publié v2.1.0 — à tester sur Mac |
| 3 | Photos de séance : aperçus Lightroom dans un dossier (nom de fichier = n°), présentation + favoris, panier par photo, packs numériques / numériques + tirages / unité | Fait, publié v2.2.0 |
| 4 | Montages photo → **pas de montage hors iris** (réponse 18/11) : photo à l’unité (taille, 3:2 vertical / horizontal), packs, numérique et/ou impression ; goodies, petits livres… par univers ; fournisseurs et templates par univers | Couvert par l’étape 3 + univers ; reste : produits / fournisseurs à saisir par l’utilisateur |
| 5 | Mariages : projet par couple, forfaits + options, contrat + devis, acompte / solde, échéancier, fiche jour J, livrables (galerie, album) | Fait, publié v2.2.0 — pas de facture d’acompte séparée (acompte = règlement, facture finale avec règlements) |

## Étape 3 — réponses de l’utilisateur (18/11/2026)
- Vente : sur certaines séances (ex. Back to school en magasin) vente **avant** les photos, sur photos d’illustration ; sinon rendez-vous après la séance pour montrer les photos.
- Volume : 1 à 30 photos par famille ; aperçus dans l’app, qui doit rester fluide.
- Lightroom Cloud et Classic (au choix de l’app : elle lit un dossier de JPEG exportés, quel que soit le logiciel).
- Pic-Time (abonnement, portfolio) ; garder le mode présentation hors ligne. Pic-Time : pas d’API publique documentée ; export CSV des favoris (formules Advanced / Professional) → import des favoris dans l’app.
- Packs et offres libres, propres à chaque séance.
- Livraison : toujours TransferNow, option galerie privée Pic-Time.
- Une commande peut mêler deux séances (ex. iris + photos de Noël dernier).

## Questions ouvertes à l’utilisateur
- Aucune. Idées non retenues pour l’instant : factures d’acompte numérotées, import depuis un outil de réservation (Calendly / Cal.com…), accès iPhone (agenda vers Calendrier iCloud).

## Divers
| P | Tâche | État |
|---|---|---|
| P1 | Vérifier sur Mac : Mail (pièces jointes multiples), import Iris (fait ✓ par l’utilisateur) | Mail à confirmer |
| P2 | Suppression d’une commande avec règlements : conserver les recettes dans le livre | Fait, publié v2.1.2 |
| P2 | Envoi groupé des offres à toutes les familles d’une séance | Fait, publié v2.1.2 |
| P2 | Devis dans le registre Documents PDF | Fait, publié v2.1.2 |


## Idées en attente
- (fait) thèmes Halloween, Fête des mères, Iris, Back to school.
