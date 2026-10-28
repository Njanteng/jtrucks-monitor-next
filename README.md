# JTrucks Monitor (Next.js)

Dashboard de supervision transport connecté à l'API FormSolution (`gm.guichet.africa`), prêt pour Vercel.

## Démarrer

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # build + tests E2E (Playwright, faux FormSolution inclus)
```

> Après avoir modifié un fichier de `legacy-src/js/`, relancez `npm run build:legacy` (automatique avec `dev` et `build`).

## Déployer sur Vercel

1. Poussez le dossier sur GitHub/GitLab, importez-le dans Vercel (preset **Next.js**, racine = ce dossier).
2. Variables d'environnement (voir `.env.example`) :
   - `FORMSOLUTION_HOST` — optionnel (défaut `gm.guichet.africa`)
   - `RESEND_API_KEY`, `CONTACT_TO_EMAIL` — **requis pour que le formulaire de contact envoie des e-mails** (compte gratuit sur resend.com ; `CONTACT_FROM_EMAIL` pour un expéditeur vérifié)
3. Onglet *Analytics* / *Speed Insights* du projet : cliquez sur **Enable** (les composants sont déjà intégrés).

## Architecture

| Élément | Rôle |
|---|---|
| `proxy.ts` | Garde d'accès serveur : `/` redirige vers `/login` sans cookie de session |
| `app/api/login` | Login : construit le Basic Auth **côté serveur**, pose les cookies (HttpOnly, SameSite=Lax, Secure), limite à 8 échecs / 10 min / IP |
| `app/api/logout` | Efface les cookies de session |
| `app/api/[...path]` | Proxy FormSolution **GET en liste blanche** (`rest/view/*/query`, `rest/auth/me`) |
| `app/api/contact` | Formulaire de contact → e-mail (Resend), champ piège anti-robots, limite 5/h/IP |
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
| `columns.js` | **Tableaux** : colonnes prioritaires par tableau (8 sur grand écran, 7 sur ordinateur, 6 sur tablette, 4 sur mobile), bouton « Colonnes » (choix mémorisé par tableau), densité confortable/compact, 1re colonne figée, cartes sous 768 px, clic sur une ligne = panneau avec tous les champs, taille de page 25/50/100 |
| `ux.js` | Délai de frappe (200 ms) sur les recherches/filtres, bouton occupé pendant la génération d'un PDF, lien d'évitement, touche Échap |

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

Les seuils se règlent dans `ALERT_THRESHOLDS` (haut de `alerts.js`). Chaque règle est isolée : une donnée inattendue n'empêche pas les autres. Les alertes « vues » sont mémorisées sur l'appareil pendant 30 jours.

## Tableaux : colonnes prioritaires et exports

- Les colonnes par défaut de chaque tableau sont définies dans `PRIORITIES` (`legacy-src/js/columns.js`) : liste **ordonnée** de motifs (par libellé ou nom de champ) ; l'ordre = priorité, les 4 premiers restent affichés sur mobile. Un motif sans correspondance est ignoré ; moins de 4 correspondances → on complète avec les premières colonnes. Pour changer les colonnes d'un tableau, modifier sa ligne dans `PRIORITIES` (clé = id du `<tbody>` sans `tbody-`).
- `ColumnManager.describe()` (console du navigateur) liste, pour chaque tableau, ses colonnes et celles affichées.
- Les colonnes masquées restent dans le DOM : recherche, tri et exports les voient.
- **Exports CSV et PDF** : une même fenêtre à cases à cocher (présélection = colonnes affichées ; « Tout cocher » / « Colonnes affichées » / « Aucune » ; CSV sans limite, PDF de 3 à 8 champs ; l'ordre de sélection = ordre des colonnes du fichier).

## Limites connues

- Le limiteur de débit est **en mémoire** (par instance serverless) : protection « au mieux ». Pour une limite stricte, utiliser Upstash Redis / Vercel KV (`lib/rate-limit.ts`).
- La CSP garde `'unsafe-inline'` (hydratation Next + attributs `onclick` du HTML d'origine).
- Suivi d'erreurs (Sentry) non inclus : nécessite un compte et un DSN (`npx @sentry/wizard@latest -i nextjs`).
