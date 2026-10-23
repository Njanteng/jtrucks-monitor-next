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
| `public/vendor` (généré) | Bootstrap, Chart.js, Leaflet, jsPDF… copiés depuis npm : plus de CDN, versions épinglées |
| `next.config.mjs` | En-têtes de sécurité (CSP, HSTS, X-Frame-Options…), cache longue durée des fichiers versionnés |

## Limites connues

- Le limiteur de débit est **en mémoire** (par instance serverless) : protection « au mieux ». Pour une limite stricte, utiliser Upstash Redis / Vercel KV (`lib/rate-limit.ts`).
- La CSP garde `'unsafe-inline'` (hydratation Next + attributs `onclick` du HTML d'origine).
- Suivi d'erreurs (Sentry) non inclus : nécessite un compte et un DSN (`npx @sentry/wizard@latest -i nextjs`).
