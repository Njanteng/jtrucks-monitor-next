import LegacyPage from "@/components/LegacyPage";
import { readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "JTrucks Monitor — Supervision transport" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("dashboard")}
      auth="required"
      scripts={[
  "https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js",
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js",
  "https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js",
  "/assets/js/api/session.js",
  "/assets/js/auth.js",
  "/assets/js/period.js",
  "/assets/js/formatters.js",
  "/assets/js/api/formsolution.js",
  "/assets/js/metrics.js",
  "/assets/js/charts.js",
  "/assets/js/map.js",
  "/assets/js/tables.js",
  "/assets/js/export-pdf.js",
  "/assets/js/export-csv.js",
  "/assets/js/statistiques.js",
  "/assets/js/navigation.js",
  "/assets/js/dashboard.js",
  "/assets/js/apps.js",
  "/assets/js/export-pdf-facturation.js",
  "/assets/js/exploitation.js",
  "/assets/js/about.js",
  "/assets/js/modals.js",
  "/assets/js/app.js"
]}
    />
  );
}
