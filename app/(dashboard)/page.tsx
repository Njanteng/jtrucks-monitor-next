import LegacyPage from "@/components/LegacyPage";
import { getBundle, readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "JTrucks Monitor — Supervision transport" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("dashboard")}
      auth="required"
      scripts={[
        "/vendor/bootstrap/bootstrap.bundle.min.js",
        "/vendor/chart.js/chart.umd.js",
        "/vendor/leaflet/leaflet.js",
        getBundle("dashboard"),
      ]}
    />
  );
}
