const isProd = process.env.NODE_ENV === "production";

// Tout est servi depuis notre domaine (libs front vendorisées dans /vendor).
// 'unsafe-inline' reste nécessaire : scripts d'hydratation Next, attributs onclick="" du HTML d'origine.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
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
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Fichiers à nom versionné/hashé -> cache longue durée.
      { source: "/assets/dist/:path*", headers: immutable },
      { source: "/vendor/:path*", headers: immutable },
      { source: "/api/:path*", headers: [{ key: "Cache-Control", value: "no-store" }] },
    ];
  },
  // Anciennes URLs du site statique (favoris, liens externes) -> nouvelles routes.
  async rewrites() {
    return [
      { source: "/index.html", destination: "/" },
      { source: "/login.html", destination: "/login" },
      { source: "/landing-page.html", destination: "/landing-page" },
      { source: "/contact.html", destination: "/contact" },
    ];
  },
};

export default nextConfig;
