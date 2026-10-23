import LegacyPage from "@/components/LegacyPage";
import { readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "JTrucks - Gestion de flotte" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("landing")}
      auth="none"
      scripts={[]}
    />
  );
}
