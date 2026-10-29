import type { Metadata } from "next";

/**
 * Page 404 de toute l'application (adresse inconnue : /contact, /landing-page, /n-importe-quoi…).
 * Next la renvoie telle quelle avec un statut HTTP 404, sans passer par les mises en page :
 * elle contient donc son propre <html>, ses feuilles de style et le mode sombre.
 *
 * Le bouton ramène au tableau de bord si l'utilisateur est connecté, sinon à la connexion. Page
 * statique, sans accès aux cookies : l'état de connexion est lu dans le navigateur (même
 * indicateur que la garde du tableau de bord), par un petit script exécuté avant l'affichage.
 */
export const metadata: Metadata = {
  title: "Page introuvable · JTrucks Monitor",
  robots: { index: false, follow: false },
};

// Mode sombre choisi dans l'application (même clé de stockage).
const THEME = 'try{if(localStorage.getItem("jtm-dark-mode")==="1")document.documentElement.classList.add("dark-mode")}catch(e){}';

// Connecté ? -> bouton vers le tableau de bord (sinon il reste sur la connexion).
const BUTTON =
  'try{if(sessionStorage.getItem("jtm-auth")){var a=document.getElementById("nf-home");if(a){a.setAttribute("href","/");a.textContent="Retour au tableau de bord"}}}catch(e){}';

export default function GlobalNotFound() {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME }} />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="stylesheet" href="/assets/css/not-found.css" />
      </head>
      <body>
        <main className="nf-page">
          <div className="nf-card">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="nf-logo" src="/logo.svg" alt="JTrucks Monitor" width={56} height={56} />
            <p className="nf-code" aria-hidden="true">404</p>
            <h1 className="nf-title">Cette page n'existe pas</h1>
            <p className="nf-text">
              Elle a peut-être été déplacée ou supprimée, ou l'adresse contient une erreur.
            </p>
            <a id="nf-home" className="nf-btn" href="/login" suppressHydrationWarning>
              Retour à la connexion
            </a>
          </div>
        </main>
        <script dangerouslySetInnerHTML={{ __html: BUTTON }} />
      </body>
    </html>
  );
}
