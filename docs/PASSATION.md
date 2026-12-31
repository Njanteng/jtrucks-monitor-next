# Passation — JTrucks Monitor (17/12/2026)

Note destinée à la personne qui reprend le projet sur un autre poste. Le
détail technique complet se trouve dans
[reprise-filtre-periode-serveur.md](reprise-filtre-periode-serveur.md).

## 1. Où en est le code

- Branche de travail : **`filtre-periode-serveur`**. Tout est commité ; le
  dernier commit est `418c8f6`.
- **La branche n'est pas encore poussée sur GitHub** : les commits
  `f05505b` et `418c8f6` n'existent que dans ce dossier.
- **Aucune PR n'est ouverte.** Le texte de la PR est prêt dans
  `.claude/pr-description.md` : la 1re ligne sert de titre, le reste de
  corps.
- Rien n'est fusionné dans `main`.

Pour pousser la branche puis ouvrir la PR (cible `main`) :

```powershell
git push -u origin filtre-periode-serveur
```

Adresse pour ouvrir la PR :
https://github.com/Njanteng/jtrucks-monitor-next/compare/main...filtre-periode-serveur?expand=1

## 2. Mise en route sur le nouveau poste

1. Installer **Node.js 24** et Git.
2. Copier le dossier. Mieux vaut **ne pas copier `node_modules`**
   (plusieurs centaines de Mo, binaires propres au poste) : le supprimer de
   la copie et le réinstaller.
3. Dans le dossier :
   ```powershell
   npm ci
   ```
   ```powershell
   npm run dev
   ```
   Puis ouvrir http://localhost:3000. On se connecte avec son propre compte
   FormSolution.
4. Après une modification dans `legacy-src/js/`, relancer
   `npm run build:legacy`. C'est automatique avec `npm run dev` et
   `npm run build`.
5. Le build de production se lance **sans variable `NODE_ENV`** : Next 16.5
   refuse une valeur non standard.

### Fichiers sensibles ou locaux dans la copie
- `.env` **est suivi par git** et contient `RESEND_API_KEY`. Si c'est une
  vraie clé, elle est exposée : la retirer du dépôt
  (`git rm --cached .env`), l'ajouter au `.gitignore` et **renouveler la
  clé** chez Resend. La clé USB doit donc rester confidentielle.
- `data/` : sauvegardes locales des tables FormSolution réécrites
  (`data/sauvegardes`). Un ancien `data/monitor.db` (SQLite, abandonné le
  29/12/2026) peut être supprimé.
- `.claude/` : configuration locale de l'assistant (aperçu, texte de la
  PR). Ce dossier n'est pas dans git.

## 3. Ce qui a été fait

### a. Filtre de période côté serveur (commits 3aabfb8, f05505b)
- Les vues FormSolution ne renvoient plus tout l'historique : filtre
  `lastUpdate=d-a,d-b` borné par la période choisie, tri
  `order=lastUpdate&reverse=true`.
  - « 7 derniers jours » = `d-6,*` ; « 30 derniers jours » = `d-29,*`.
  - « Ce mois » démarre le 1er du mois.
  - `submitDate=` ne filtre pas (FormSolution l'ignore) : seul `lastUpdate`
    fonctionne.
- **Stock carburant** : requête nommée `liste_des_cuves` (champ `quantite`
  = vrai stock) ; route ajoutée à la liste blanche du proxy.
- **Véhicules et personnel** (29/12/2026) : lus dans les tables
  `jtrucks_vehicules` et `jtrucks_employes` (plus dans la vue
  administration, qui ne sert plus qu'au générateur de rapports).
  Disponibilité = colonne `statut` (« EN MISSION » = en mission, le reste
  = disponible), voyage = colonne `derniere_mission`. Les deux colonnes
  étaient vides à cette date : tout apparaît disponible tant que
  FormSolution ne les remplit pas. Valeur à ajuster dans
  `STATUT_RESSOURCE_EN_MISSION` (`legacy-src/js/metrics.js`).
- **Colonnes des tableaux** :
  - les métadonnées FormSolution (uuid, step, owner…) sont masquées ; le
    n° de dossier et « Dernière mise à jour » restent visibles ;
  - le n° de dossier s'appelle partout « N° <module> » (N° Opération pour la
    caisse, N° Mouvement pour la guérite) ; les colonnes qui recopiaient le
    n° sont supprimées.

### b. Carburation : litres servis (commit 418c8f6)
- Les KPI « Volume Consommé » et « Coût estimé » reposent maintenant sur
  les **litres réellement servis** (pompe du parc + fiches route), comptés à
  la **date d'exécution**. Avant, c'était la quantité ordonnée.
- Calcul dans `legacy-src/js/carburation-rapport.js`.
- Contrôlé sur novembre 2026 contre le classeur de l'analyste du client :
  - route : 66 389 L, identique à l'analyste ;
  - pompe : 63 409 L. L'analyste trouve 64 286 L car il compte aussi des
    ordres d'octobre.

### c. Générateur de rapports dynamique (commit 418c8f6)
Le client veut des rapports **dynamiques**, pas un tableau figé : le
classeur de l'analyste n'était qu'un exemple.
- **Onglet Rapports → « Générateur de rapports »**
  (`legacy-src/js/report-builder.js`) :
  - données : un jeu par module (Commande, Voyage, Caisse, Carburation,
    Guérite, Facturation, Administration), plus 3 jeux carburation (ordres
    servis, passages pompe, fiches route) ;
  - mode **Regroupé** : jusqu'à 3 regroupements, dates par jour, semaine,
    mois ou année, mesures (nombre, somme, moyenne, min, max, nombre
    distinct) et totaux ;
  - mode **Détail** : colonnes au choix ;
  - filtres, tri et export CSV, Excel, PDF ou Word ;
  - les champs proposés sont lus dans les données : un champ ajouté dans
    FormSolution apparaît tout seul.
- Un bouton **« Rapports »** dans chaque onglet de module ouvre le
  générateur sur ce module.
- **Rapports partagés** dans une base **SQLite** du Monitor (remplacée le
  29/12/2026 par la table FormSolution `jtrucks_reports`, droits
  FormSolution `STUDIO_DATASOURCE_EDIT` ; voir le README) :
  - `lib/db.ts`, avec des migrations automatiques ;
  - API `app/api/reports` ;
  - 6 modèles carburation fournis, en lecture seule (« Enregistrer sous »
    en fait une copie modifiable).
- **Droits** : seuls les comptes listés dans `REPORT_EDITORS` peuvent
  créer, modifier ou supprimer un rapport (`lib/auth.ts`).
  - La liste accepte des identifiants de connexion ou des autorisations
    FormSolution.
  - Les **groupes** FormSolution (SRV_…) ne sont pas renvoyés par
    `/rest/auth/me` et ne peuvent donc pas servir.
  - En local (localhost), tout le monde peut éditer tant que la liste est
    vide.
- **Facturation dans le Monitor** (29/12/2026) : reprise du module
  FormPublisher « JTrucks_facturation » (projet 18399), panneau « Établir une
  facture » de l'onglet Facturation.
  - Types Globale (-G), Avance (-A), Solde (-S, reprend le numéro de
    l'avance), Avoir (-AV), Pro-forma (-P, prospect numéroté sur « Clients
    Divers ») ; brouillon puis émission par son auteur, sans validation.
  - Tables : `jtrucks_factures_emises` (en-tête + contenu JSON, 20 000
    caractères), `jtrucks_facture` (lignes réservées `BROUILLON-<id>` puis
    marquées de la référence), `jtrucks_clients` (ou `clients` / `liste_clients_gm`) (compteurs),
    `jtrucks_banques` (ou `banques` / `gm_db_coordonnes_bancaires`), `jtrucks_unites`,
    `jtrucks_caisse` (requête `jtrucks_verification_piece`).
  - FormSolution supprime une partie d'une table avec
    `DELETE /rest/execute/_/data/public/<t>` et un corps `{colonne: valeur}`
    (non documenté ; sans corps la table est vidée). Les modifications de
    lignes passent par `updateRows` : suppression ciblée puis insertion,
    ancienne version remise en cas d'échec.
  - Pas de QR code sur le PDF (le module en avait un).
  - **Notes de tests du 31/12/2026** (branche `notes-de-tests`) :
    - Charges = lignes dont l'identifiant finit par `-DECARG<n>` ; le reste
      est du transport. Filtre Tout / Transport / Charges au-dessus des lignes.
    - Commande ⇄ voyages : le transport d'une commande et celui de ses
      voyages (même `numero_commande`, `source` Commande / Voyage) s'excluent
      dans les deux sens ; les lignes bloquées sont grisées avec la facture
      qui les bloque (`lignesBloquees`, contrôlé aussi à l'enregistrement).
    - Lignes ajoutées à la main dans une Globale ou une Avance, poids
      modifiable, nom du client affiché (`nom_affiche`) : dans la facture
      seulement, jamais dans `jtrucks_facture`.
    - Client absent de la liste des clients : client divers (tous les types),
      numéroté sur la ligne « Clients Divers » (code `DIV`) de
      `jtrucks_clients`, qui doit exister.
    - Suivi des factures émises (Globale, Avance, Solde) dans
      `jtrucks_factures_suivi` (id INTEGER PK, facture_id INTEGER, reference
      STRING(30), type STRING(20), date_evenement DATE, montant DOUBLE,
      mode_paiement STRING(30), reference_paiement STRING(100), commentaire
      STRING(1000), created_by STRING(100), created_at DATETIME) : paiements,
      relances, litige / fin de litige, rejet. Le rejet passe la facture au
      statut `REJETEE` et libère ses lignes ; il est refusé s'il y a des
      paiements. Table absente : le suivi est indiqué « pas encore activé ».
      Créée sur gm et citizen le 31/12/2026.
    - PDF toujours en portrait, « APERÇU FACTURE » / « FACTURE », colonnes
      dans l'ordre choisi (glisser-déposer), intitulé sur deux lignes, délai
      de paiement sous Règlement, « Page n / N ».
    - Ajustements du 31/12/2026 (branche `ajustements-facturation`) :
      - Facture rejetée : bouton « Reprendre » (Globale, Avance, Solde). Il
        ouvre un brouillon prérempli lié à la facture rejetée
        (`contenu.reprise`, même type, même client, une seule reprise en
        cours). À l'émission : même numéro avec un marquage obligatoire et
        différent (004 → 004A/26/GUI/-G), même année et même code, compteur
        du client inchangé. La rejetée reste dans la liste avec
        « Ajustée : <réf.> » ; la nouvelle porte « Ajustée de <réf.> »
        (colonne `facture_liee` aussi) et la mention sur le PDF. Un solde
        rejeté ne bloque plus l'avance côté serveur, mais un nouveau solde
        sous le même numéro est refusé : il faut le reprendre.
      - Lignes ajoutées : toutes les informations sont saisissables (réf.
        source, n° commande, BC, dates et lieux, marchandise, conteneur,
        immatriculation, bordereau, logisticien, commercial, client final ;
        `INFOS_SAISIES`) dans les colonnes affichées du tableau. Elles sont
        enregistrées dans la facture et imprimées si la colonne est cochée.
        Les lignes de `jtrucks_facture` restent en lecture seule.
      - « Nom du client sur la facture » déplacé dans les coordonnées du
        client. Option « Pied de page → Numéro de page » (`perso.pied`). Les
        anciennes factures gardent le numéro.
      - Redessin : les blocs dépliés (personnalisation, coordonnées) et le
        focus sont gardés (glisser-déposer, flèches, cases des colonnes).
      - Session expirée : la facture non enregistrée, le champ actif et
        l'onglet sont mis de côté (`sessionStorage`) et rétablis après la
        reconnexion du même utilisateur (`jtrucks:auth-expired`,
        `urlApresConnexion`).
    - Messages d'erreur génériques ; le texte technique est replié sous
      « Détails » (`errorJson` de `lib/http.ts`).
    - Voyages : client lu aussi dans « Client : NOM » sans code et dans la
      valeur indexée 76 ; statut ANNULE compté comme ANNULEE ; KPI carburant
      = litres réellement servis (ordres de carburation liés au voyage).
- **Modifier un dossier depuis le Monitor** (29/12/2026, branche
  `modification-dossiers`) : bouton « Modifier le dossier » du panneau de
  détail d'une ligne (toute vue dont les lignes ont un `uuid`).
  - Tâche planifiée FormSolution `set_value_parametrable` (action SetValue,
    créée par l'utilisateur), un appel par champ :
    `POST /portal/rest/task/set_value_parametrable/execute?file_name=<n°>&path=A|B|c&value=..&type=..`
    avec le jeton CSRF. `type` devient l'attribut `class` du champ : le
    Monitor renvoie la classe lue dans le datastore (sinon `class="integer"`).
  - La tâche ne change ni l'étape ni `lastUpdate` : après une modification le
    Monitor vide ses caches de vues (`invalidateViewCaches`) et recharge tout.
  - Copie `FS|JTrucks…` (lue par les vues) modifiée avec le champ ; contrôle
    de l'ancienne valeur (conflit si le dossier a changé), relecture, remise
    des anciennes valeurs en cas d'échec ; journal
    `jtrucks_modifications_dossiers` (créée sur gm et citizen).
  - Dossiers terminés et non archivés ; droit `MANAGE_TASK_EDIT` ; aucun
    recalcul (les champs numériques voisins sont signalés).
- Le panneau figé « Rapport de consommation » de l'onglet Carburation a été
  retiré.

### d. Hébergement : départ de Vercel vers un VPS (commit 418c8f6)
SQLite a besoin d'un disque permanent, ce que Vercel n'offre pas.
- `next.config.mjs` : `output: "standalone"`.
- `Dockerfile` (Node 24, base dans le volume `/data`).
- `docker-compose.yml` avec Caddy (`deploy/Caddyfile`, HTTPS automatique).
- `deploy/backup-db.sh` : sauvegarde quotidienne de la base, gardée 30 jours.
- Mode d'emploi dans le README, section « Déployer sur un VPS ».
- Vercel Analytics et Speed Insights ont été retirés.

## 4. Reste à faire

1. **Pousser la branche et ouvrir la PR** (section 1).
2. **Lancer `npm test`** : build + tests e2e Playwright, **jamais lancés
   depuis ces changements**. À surveiller :
   - `next start` avec la sortie standalone (avertissement attendu) ;
   - l'onglet Rapports, qui appelle désormais `/api/reports` ;
   - le test de période `du=2026-10-01&au=2026-10-20`.
3. **Corriger le problème `.env` / `RESEND_API_KEY`** (section 2).
4. **Préparer le VPS** :
   - Docker installé, le domaine pointé vers le serveur ;
   - un fichier `.env` avec `MONITOR_DOMAIN` ;
   - puis `docker compose up -d --build`.
5. **Fusionner dans `main`** une fois validé.
6. **Suites prévues** (non commencées) :
   - registre des anomalies carburation (codes A03…A21 du classeur de
     l'analyste) ;
   - règle d'imputation des écarts ;
   - valorisation en FCFA avec des prix différents pompe / route ;
   - **facturation directement dans le Monitor**, dans des tables
     FormSolution comme les rapports.

## 5. À savoir

- La facturation se fait dans le Monitor : plus aucun bloc ne lit de vue
  FormSolution de factures (`jtrucks_factures_periode` supprimée). Les
  chiffres (onglet Facturation, tableau de bord, alertes) viennent de
  `/api/factures` (`legacy-src/js/factures-metrics.js`) ; le générateur de
  rapports n'a plus de jeu Facturation (un rapport enregistré sur ce jeu
  s'ouvre sur un autre jeu).
- Le jeu **Administration** ne propose qu'un champ : ses données sont des
  listes imbriquées.
- Une vue FormSolution peut échouer ponctuellement sur une longue période :
  réessayer avant de conclure à une régression.
- Les données sont réelles et évoluent. Le 10/12, novembre comptait 448
  ordres servis ; le 17/12, il en compte 447 (un dossier a été modifié).
