"use client";

import { useEffect } from "react";

/**
 * required : redirige vers /login si aucune session (ancienne garde d'index.html)
 * guest    : redirige vers /      si déjà connecté  (ancienne garde de login.html)
 * none     : aucune garde
 */
export type AuthMode = "required" | "guest" | "none";

const AUTH_SESSION_KEY = "jtm-auth"; // même clé que public/assets/js/api/session.js

let started = false; // évite un double chargement (React StrictMode en dev)

function loadInOrder(srcs: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    if (srcs.length === 0) return resolve();
    srcs.forEach((src, i) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = false; // téléchargement parallèle, exécution dans l'ordre
      el.onerror = () => reject(new Error(`Échec du chargement de ${src}`));
      if (i === srcs.length - 1) el.onload = () => resolve();
      document.body.appendChild(el);
    });
  });
}

export default function LegacyScripts({ scripts, auth }: { scripts: string[]; auth: AuthMode }) {
  useEffect(() => {
    const logged = !!sessionStorage.getItem(AUTH_SESSION_KEY);
    if (auth === "required" && !logged) return void window.location.replace("/login");
    if (auth === "guest" && logged) return void window.location.replace("/");

    if (started) return;
    started = true;

    loadInOrder(scripts)
      .then(() => {
        // Les scripts d'origine initialisent l'UI sur DOMContentLoaded, déjà
        // passé quand Next a hydraté la page : on le redéclenche une fois.
        document.dispatchEvent(new Event("DOMContentLoaded"));
      })
      .catch((err) => {
        console.error(err);
        // Scripts non chargés : ne pas laisser le skeleton tourner indéfiniment.
        document.body.classList.remove("is-loading", "is-loading--initial");
      });
  }, [auth, scripts]);

  return null;
}
