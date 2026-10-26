import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" suppressHydrationWarning>
      <head>
        {/* Garde d'accès AVANT le premier rendu : pas d'affichage furtif de la mauvaise page. */}
        <style dangerouslySetInnerHTML={{ __html: "html:not(.auth-ok) body{visibility:hidden}" }} />
        <script dangerouslySetInnerHTML={{ __html: "(function(){try{if(sessionStorage.getItem(\"jtm-auth\")){document.documentElement.classList.add(\"auth-ok\");return}}catch(e){}location.replace(\"/login\")})()" }} />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
        <link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap" rel="stylesheet" />
        <link href="/vendor/bootstrap/bootstrap.min.css" rel="stylesheet" />
        <link href="/vendor/bootstrap-icons/bootstrap-icons.min.css" rel="stylesheet" />
        <link rel="stylesheet" href="/vendor/leaflet/leaflet.css" />
        <link rel="stylesheet" href="/assets/css/variables.css" />
        <link rel="stylesheet" href="/assets/css/base.css" />
        <link rel="stylesheet" href="/assets/css/layout.css" />
        <link rel="stylesheet" href="/assets/css/components.css" />
      </head>
      <body className="is-loading is-loading--initial">
        {children}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
