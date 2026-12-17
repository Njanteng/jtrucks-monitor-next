Filtre de période côté serveur, stock carburant, générateur de rapports (SQLite) et déploiement VPS

## Résumé

### Filtre de période côté serveur
- Les vues FormSolution sont filtrées par `lastUpdate=d-a,d-b`, avec un tri `order=lastUpdate&reverse=true`.
- « 7 / 30 derniers jours » envoient `d-6,*` / `d-29,*`.

### Stock carburant
- Lu par la requête `liste_des_cuves`, champ `quantite`.
- La pagination du stock est supprimée.

### Colonnes
- Les métadonnées des dossiers sont masquées.
- Le n° de dossier s'affiche partout sous la forme « N° <module> » (N° Opération pour la caisse, N° Mouvement pour la guérite).
- Les copies de `fileName` sont supprimées.

### Carburation
- Les KPI sont calculés sur les **litres servis** (pompe + route, par date d'exécution) et non plus sur l'ordonné.

### Générateur de rapports (onglet Rapports)
- Jeux de données par module, plus trois jeux carburation : ordres servis, passages pompe, fiches route.
- Mode regroupé (jour / semaine / mois / année, mesures somme, moyenne, min, max, nombre, nombre distinct) ou mode détail, avec filtres, tri et export.
- Rapports partagés en **SQLite** (`node:sqlite`, `lib/db.ts`) via l'API `/api/reports`.
- Édition réservée à `REPORT_EDITORS`. La session est vérifiée auprès de FormSolution via `/rest/auth/me`.
- 6 modèles carburation en lecture seule.
- Un bouton « Rapports » dans chaque onglet de module.

### Hébergement
Le projet quitte Vercel pour un **VPS**, car le disque Vercel est éphémère :
- `output: "standalone"` ;
- `Dockerfile` ;
- `docker-compose.yml` avec Caddy (HTTPS automatique) ;
- `deploy/backup-db.sh` pour la sauvegarde de la base ;
- Vercel Analytics et Speed Insights retirés.

## Vérifications (API réelle, novembre 2026)
- Route 66 389 L, soit le chiffre de l'analyste.
- Pompe 63 409 L, servi 129 798 L.
- Création, modification et suppression de rapports.
- Refus de modifier un modèle et refus d'une définition invalide.
- `next build` passe.

## À faire avant la fusion
- [ ] `npm test` (e2e non lancés). La sortie standalone affiche un avertissement avec `next start`.
- [ ] Renseigner `REPORT_EDITORS` et `MONITOR_DOMAIN` sur le VPS.
- [ ] `.env` est suivi par git et contient `RESEND_API_KEY` : le retirer du dépôt et renouveler la clé si elle est réelle.

## Limites connues
- Le jeu Facturation est vide tant que la vue factures répond 400.
- Les groupes FormSolution (SRV_…) ne sont pas exposés par `/rest/auth/me`. `REPORT_EDITORS` utilise donc des identifiants de connexion ou des autorisations.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
