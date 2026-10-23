/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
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
