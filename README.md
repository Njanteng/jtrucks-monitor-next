# JTrucks Monitor (Next.js)

Dashboard de supervision transport connecté à l'API FormSolution (`gm.guichet.africa`), déployé sur un VPS (Docker).

## Démarrer

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # build + tests E2E (Playwright, faux FormSolution inclus)
```

> Après avoir modifié un fichier de `legacy-src/js/`, relancez `npm run build:legacy` (automatique avec `dev` et `build`).

## Déployer sur un VPS

Le Monitor n'a plus de base à lui : les rapports enregistrés et le rapport
journalier carburant sont dans des tables **FormSolution**
(`jtrucks_reports`, `jtrucks_reservoirs_carburant`, `jtrucks_voies_consommation_carburant`,
`jtrucks_factures_emises`, `jtrucks_factures_suivi`, `jtrucks_facture`, `jtrucks_clients` ; gm a ajouté le préfixe
`jtrucks_` le 30/12/2026, les anciens noms restent acceptés : `resolveTable`),
lues et écrites avec la session de l'utilisateur. Il garde seulement, sur
disque, une sauvegarde JSON de chaque table avant de la réécrire
(`${DATA_DIR}/sauvegardes`) : le dossier `/data` doit donc rester un volume
persistant.

1. Sur le VPS : Docker + Docker Compose, le domaine pointé vers le serveur.
2. Copier le projet, puis créer `.env` à côté de `docker-compose.yml` :
   - `MONITOR_DOMAIN` — domaine public (certificat HTTPS automatique, Caddy)
   - `FORMSOLUTION_HOST` — optionnel (défaut `gm.guichet.africa`)
3. `docker compose up -d --build`
4. Écrire dans les tables demande le droit FormSolution
   `STUDIO_DATASOURCE_EDIT` : c'est lui qui décide qui peut enregistrer un
   rapport ou clôturer une journée (aucun réglage côté Monitor).

Mise à jour : `git pull && docker compose up -d --build` (les sauvegardes,
dans le volume `monitor-data`, sont conservées).

## Architecture

| Élément | Rôle |
|---|---|
| `proxy.ts` | Garde d'accès serveur : `/` redirige vers `/login` sans cookie de session |
| `app/api/login` | Login : construit le Basic Auth **côté serveur**, pose les cookies (HttpOnly, SameSite=Lax, Secure), limite à 8 échecs / 10 min / IP |
| `app/api/logout` | Efface les cookies de session |
| `app/global-not-found.tsx` | **Page 404** de toute adresse inconnue (statut HTTP 404, mode sombre, bouton « Retour au tableau de bord » si connecté, sinon « Retour à la connexion ») |
| `app/api/reports` | Rapports enregistrés, dans la table FormSolution `jtrucks_reports` (`lib/reports-store.ts`) : lecture pour tout compte connecté, écriture avec le droit `STUDIO_DATASOURCE_EDIT` ; les 6 modèles fournis (`lib/report-templates.ts`) y sont écrits la première fois qu'un compte autorisé ouvre la liste |
| `app/api/factures` | Factures établies dans le Monitor (`lib/factures.ts`, écran `legacy-src/js/factures.js`, onglet Facturation) : Globale, Avance, Solde, Avoir, Pro-forma. Brouillon (en-tête + contenu JSON dans `jtrucks_factures_emises`, lignes de `jtrucks_facture` réservées `BROUILLON-<id>`) puis émission par son auteur : numéro du module (compteur du client dans `jtrucks_clients`, sinon `clients` ou `liste_clients_gm`, ex. `004/26/GUI/-G`), lignes marquées de la référence, PDF personnalisable sur le papier à en-tête. Avance versée en caisse : pièce contrôlée dans `jtrucks_caisse`. Lignes ajoutées à la main (toutes les informations saisissables), facture rejetée reprise pour ajustement (même numéro + marquage, ex. `004A/26/GUI/-G`, sans compteur), client divers (code `DIV`), commande et voyages exclusifs, suivi des factures émises (paiements, relances, litiges, rejet) dans `jtrucks_factures_suivi` (`lib/factures-suivi.ts`, `app/api/factures/[id]/suivi`). Écriture ligne à ligne (suppression ciblée + insertion, `updateRows` de `lib/formsolution-data.ts`), droit `STUDIO_DATASOURCE_EDIT`. **Seule source des chiffres de facturation** (`legacy-src/js/factures-metrics.js`) : KPI et graphique de l'onglet, carte Facturation et Finance du tableau de bord, dossiers récents, explorateur, alertes (facture rejetée, échue non payée, lignes à facturer anciennes) ; factures globales, d'avance et de solde émises, montant = net à payer, payé / reste d'après le suivi ; plus aucune vue FormSolution de factures |
| `app/api/dossiers` | **Modifier un dossier** FormSolution depuis le panneau de détail d'une ligne (bouton « Modifier le dossier », `legacy-src/js/dossier-edit.js`, `lib/dossiers.ts`). Lecture : `rest/file/{uuid}` et son datastore XML (`rest/file/{uuid}/data`). Écriture champ par champ par la tâche planifiée `set_value_parametrable` (`POST rest/task/set_value_parametrable/execute?file_name&path&value&type`, `type` = classe d'origine du champ : `String`, `Integer`, `Date`, `Boolean`…), copie `FS|…` modifiée en même temps, relecture, remise des anciennes valeurs en cas d'échec, journal `jtrucks_modifications_dossiers`. Dossiers terminés (`DONE`) non archivés seulement ; champs protégés : `jsys…`, numéro, statuts et décisions, identifiants (`…_id`, login), compteurs, éléments de liste. Droit `MANAGE_TASK_EDIT`. Aucun recalcul |
| `app/api/carburation/rapport-journalier` | Rapport journalier carburant : GET lit `jtrucks_reservoirs_carburant` et `jtrucks_voies_consommation_carburant`, POST clôture la journée, avec la session FormSolution de l'utilisateur (droit `STUDIO_DATASOURCE_EDIT` requis pour écrire, aucun identifiant côté serveur) — `lib/rapport-journalier.ts`, réécriture sûre des tables par `lib/formsolution-data.ts`, sauvegardes dans `${DATA_DIR}/sauvegardes` |
| `app/api/[...path]` | Proxy FormSolution **GET en liste blanche** (`rest/view/*/query`, `rest/auth/me`) |
| `legacy/*.html` | Markup d'origine des pages |
| `legacy-src/js/*` | Scripts d'origine du dashboard ; `scripts/build-legacy.mjs` les concatène et les minifie (hash) dans `public/assets/dist` |
| `public/vendor` (généré) | Bootstrap, Chart.js, jsPDF… copiés depuis npm : plus de CDN, versions épinglées |
| `next.config.mjs` | En-têtes de sécurité (CSP, HSTS, X-Frame-Options…), cache longue durée des fichiers versionnés |

## Expérience utilisateur (`legacy-src/js/`)

| Fichier | Rôle |
|---|---|
| `loading.js` | Skeleton (1er chargement), données grisées (rechargements), barre de progression, **statut de la barre latérale** (Chargement… / Actualisation… / Mis à jour à HH:MM / Données partielles / Échec), bandeau « données partielles » avec Réessayer, **pas de rafraîchissement automatique** (rechargement au changement de période et via « Actualiser ») |
| `api/formsolution.js` | Chargement des vues : échecs partiels signalés (sections concernées), échec total = vraie erreur ; **cache par période** (5 min) : revenir sur une période déjà chargée est instantané ; « Actualiser » force le rechargement |
| `state.js` | Onglet et période dans l'URL (`#tab=statistiques&p=Hier`), bouton précédent/suivant, période et menu replié mémorisés (localStorage) |
| `toast.js` | Notifications (remplacent les `alert()`), classes `app-toast*` (Bootstrap a déjà une `.toast` masquée) |
| `columns.js` | **Tableaux** : colonnes prioritaires par tableau (8 sur grand écran, 7 sur ordinateur, 6 sur tablette, 4 sur mobile), bouton « Colonnes » (choix mémorisé par tableau), densité confortable/compact, 1re colonne figée, cartes sous 768 px, clic sur une ligne = panneau avec tous les champs et toutes les listes de la ligne, taille de page 25/50/100 |
| `export-menu.js`, `export-xlsx.js`, `export-docx.js`, `zip.js` | Menu « Exporter ▾ » (CSV, Excel, PDF, Word), génération Excel et Word |
| `ux.js` | Délai de frappe (200 ms) sur les recherches/filtres, bouton occupé pendant la génération d'un PDF, d'un document Word ou d'un fichier Excel, lien d'évitement, touche Échap |

Le CSS correspondant est à la fin de `public/assets/css/components.css`. Tout respecte le mode sombre et « réduire les animations ».

## Disposition

- **Date de la période** : un seul bloc dans la barre supérieure, à gauche du sélecteur de période (masqué sur mobile).
- **Actualiser** : icône ⟳ dans la pastille de statut en bas de la barre latérale (elle tourne pendant tout chargement). Reste visible quand le menu est replié.
- **Garde d'accès** : un petit script dans le `<head>` (`app/(dashboard)/layout.tsx`, `app/(auth)/layout.tsx`) masque la page et redirige *avant* le premier rendu, sans attendre les scripts de l'application.

## Alertes et Incidents (`legacy-src/js/alerts.js`)

Onglet du menu Supervision (après Exploitation), avec pastille du nombre d'alertes à traiter. Les alertes sont **calculées** à partir des données FormSolution déjà chargées (aucune source d'incidents n'existe côté FormSolution) et recalculées à chaque chargement.

| Règle | Source | Avertissement | Critique |
|---|---|---|---|
| Voyage sans retour | voyages en cours (temps réel) | ≥ 48 h | ≥ 96 h |
| Voyage terminé non facturé | voyages + factures | ≥ 7 j | ≥ 30 j |
| Facture non payée | toutes les factures | ≥ 30 j | ≥ 60 j |
| Facture refusée | toutes les factures | — | toujours |
| Opération de caisse validée non exécutée | période | ≥ 2 j | ≥ 5 j |
| Opération de caisse rejetée | période | toujours | — |
| Commande rejetée / à corriger | période | toujours | — |
| Sortie refusée à la guérite | période | toujours | — |
| Disponibilité des véhicules / chauffeurs (parc ≥ 5) | exploitation | ≤ 30 % | ≤ 15 % |

Les seuils se règlent dans `ALERT_THRESHOLDS` (haut de `alerts.js`). Chaque règle est isolée : une donnée inattendue n'empêche pas les autres. Le tableau est paginé comme les autres (25 / 50 / 100 lignes) et ses exports reprennent toutes les alertes du filtre affiché. Il n'y a pas de marquage « vue / non vue ».

## Tableaux : tous les champs des vues

- **Chaque champ renvoyé par une vue FormSolution devient une colonne** du tableau du module (tableau principal, fenêtres KPI, Explorateur filtré) : `addRemainingViewFields()` (`api/formsolution.js`) garde, en plus des champs historiques de `VIEW_FIELD_MAPS`, tous les autres champs de la vue :
  - sous-objet mis à plat : `commande.Client.adresse` → colonne « Client › Adresse » (libellés dans `VIEW_EXTRA_LABELS`) ;
  - liste de valeurs simples → texte « a, b, c » ;
  - **liste d'objets** (événements, matériel, motifs, briefings…) → jamais en colonne : sous-tableau dans le **panneau de détail** de la ligne (les listes sans détail dédié, ex. briefings, y sont ajoutées automatiquement).
- Les nouveaux champs sont **proposés dans « Colonnes »** et dans le choix des champs à exporter ; les colonnes affichées par défaut restent les prioritaires.
- Colonnes fusionnées conservées (CLIENT = code + nom, Émetteur/Bénéficiaire en Caisse) **et** champs séparés disponibles (« Code client », « Nom client », « Débiteur Nom », « Bénéficiaire Nom »).
- Restent cachés : champs techniques (`uuid`, `application`, `workflowStatus`, `step`, `status` — `DYNAMIC_COLUMNS_EXCLUDED`, `tables.js`) et « Référence » quand elle répète le N° (voyage, commande, facture) sur toutes les lignes.
- Employés et Parc de véhicules : colonnes prioritaires puis tous les autres champs des tables `jtrucks_employes` et `jtrucks_vehicules` (`withAllSourceFields`, `apps.js`).
- Véhicules et personnel (tout le Monitor : Exploitation, Tableau de bord, alertes, classements) : tables `jtrucks_vehicules` et `jtrucks_employes`, lues par pages de 1000 lignes (`fetchTableRows`, `api/formsolution.js`). Une ressource est en mission quand la colonne `statut` vaut « EN MISSION » (`STATUT_RESSOURCE_EN_MISSION`, `metrics.js`) ; vide ou autre valeur = disponible. Son voyage est celui de `derniere_mission`, cherché dans la vue voyage.

## Tableaux : colonnes prioritaires et exports

- Les colonnes par défaut de chaque tableau sont définies dans `PRIORITIES` (`legacy-src/js/columns.js`) : liste **ordonnée** de motifs (par libellé ou nom de champ) ; l'ordre = priorité, les 4 premiers restent affichés sur mobile. Un motif sans correspondance est ignoré ; moins de 4 correspondances → on complète avec les premières colonnes. Pour changer les colonnes d'un tableau, modifier sa ligne dans `PRIORITIES` (clé = id du `<tbody>` sans `tbody-`).
- `ColumnManager.describe()` (console du navigateur) liste, pour chaque tableau, ses colonnes et celles affichées.
- Les colonnes masquées restent dans le DOM : recherche, tri et exports les voient.
- **Panneau de détail commun** (`columns.js`) : un clic sur une ligne ouvre ses champs ; pour les tableaux à sous-tableaux (Guérite → matériel, Caisse → motifs, Voyage → événements puis actions), le sous-tableau s'affiche dans le même panneau, construit à l'ouverture. `DETAIL_IN_DRAWER` (`tables.js`) permet de revenir à l'ancien dépliement sous la ligne. Le menu « Exporter » du panneau exporte **la ligne et ses détails** en CSV, Excel, PDF ou Word (`export-fiche.js`, `export-xlsx.js`, `export-docx.js`).
- **Un seul bouton « Exporter ▾ » par tableau** (et dans le panneau de détail) avec quatre formats : **CSV**, **Excel**, **PDF**, **Word** (`export-menu.js`). Les anciens boutons CSV/PDF restent dans la page, masqués : le menu les déclenche (Excel passe par le bouton CSV, Word par le bouton PDF, via `ExportFormat`), si bien que chaque tableau garde sa logique d'export.
- **Une même fenêtre à cases à cocher** pour les quatre formats (présélection = colonnes affichées ; « Tout cocher » / « Colonnes affichées » / « Aucune » ; au moins 1 champ et aucun maximum pour les quatre formats — en PDF / Word, la police du tableau se réduit au-delà de 8 colonnes, jusqu'à 6 pt (`exportTableStyle`) ; l'ordre de sélection = ordre des colonnes du fichier). L'export reprend la vue affichée (recherche, filtres, tri, **toutes les pages**) ; « Page affichée » permet de n'exporter que la page courante. Nom du fichier avec la période : `commandes_hier_2026-10-27.xlsx`.
- **CSV** : nombres bruts (sans séparateur de milliers ni unité).
- **Excel** (`export-xlsx.js`) : vrai `.xlsx`, nombres et dates **reconnus par Excel** (l'unité reste dans le format : 1 250 000 FCFA affiché, 1250000 calculé), téléphones/références/identifiants en texte, en-tête bleu, filtre automatique, 1re ligne figée. La fiche donne une feuille « Fiche » + une feuille par sous-tableau.
- **Word** (`export-docx.js`) : même mise en page que le PDF (papier à en-tête Groupe Magnong en fond de chaque page, mêmes marges, titre, date, filtres, en-tête de tableau répété, « Page X / Y », paysage dès 6 colonnes, police réduite au-delà de 8), document modifiable.
- Excel et Word sont générés dans le navigateur **sans librairie** (XML Office + `zip.js`, compression native `CompressionStream`).

## Limites connues

- Le limiteur de débit est **en mémoire** (une seule instance sur le VPS) : il est remis à zéro à chaque redémarrage (`lib/rate-limit.ts`).
- La CSP garde `'unsafe-inline'` (hydratation Next + attributs `onclick` du HTML d'origine).
- Suivi d'erreurs (Sentry) non inclus : nécessite un compte et un DSN (`npx @sentry/wizard@latest -i nextjs`).
