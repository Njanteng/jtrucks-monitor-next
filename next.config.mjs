const isProd = process.env.NODE_ENV === "production";

// Tout est servi depuis notre domaine (libs front vendorisées dans /vendor).
// 'unsafe-inline' reste nécessaire : scripts d'hydratation Next, attributs onclick="" du HTML d'origine.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const immutable = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Serveur Node autonome (.next/standalone) pour le VPS : voir Dockerfile.
  output: "standalone",
  // Page 404 unique pour TOUTE adresse inconnue (app/global-not-found.tsx) : l'application a
  // plusieurs mises en page racine (tableau de bord, connexion), donc pas de not-found.tsx commun.
  experimental: { globalNotFound: true, agentUpgrade: "security" },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Fichiers à nom versionné/hashé -> cache longue durée.
      { source: "/assets/dist/:path*", headers: immutable },
      { source: "/vendor/:path*", headers: immutable },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
};

export default nextConfig;
