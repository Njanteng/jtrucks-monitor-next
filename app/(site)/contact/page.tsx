import LegacyPage from "@/components/LegacyPage";
import { getBundle, readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "Contact - JTrucks" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("contact")}
      auth="none"
      scripts={[getBundle("contact")]}
    />
  );
}
