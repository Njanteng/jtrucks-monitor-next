# JTrucks Monitor (Next.js)

Dashboard de supervision transport connecté à l'API FormSolution (`gm.guichet.africa`).
Version Next.js (App Router) prête pour Vercel.

## Démarrer en local

```bash
npm install
npm run dev        # http://localhost:3000
```

## Déployer sur Vercel

1. Poussez ce dossier sur GitHub/GitLab (ou `npx vercel` depuis le dossier).
2. Importez le dépôt dans Vercel — Framework détecté automatiquement : **Next.js**.
3. (Optionnel) Variable d'environnement `FORMSOLUTION_HOST` (défaut : `gm.guichet.africa`).

## Structure

| Élément | Rôle |
|---|---|
| `app/(dashboard)/page.tsx` | Dashboard (`/`), ex-`index.html` |
| `app/(auth)/login/page.tsx` | Connexion (`/login`), ex-`login.html` |
| `app/(site)/landing-page`, `contact` | Pages vitrine |
| `app/api/[...path]/route.ts` | **Remplace `server/proxy.js`** : `/api/*` → `https://<FORMSOLUTION_HOST>/portal/*`, avec réécriture des cookies de session |
| `legacy/*.html` | Markup d'origine des pages (inchangé) |
| `public/assets/js/*` | Scripts d'origine du dashboard (logique métier inchangée) |
| `components/LegacyScripts.tsx` | Charge les scripts dans l'ordre d'origine, gère les gardes d'accès |

Le login unique (`session.js`) fonctionne comme avant : un seul Basic Auth, puis cookie de session.
Les anciennes URLs (`/index.html`, `/login.html`…) sont redirigées en interne (voir `next.config.mjs`).
