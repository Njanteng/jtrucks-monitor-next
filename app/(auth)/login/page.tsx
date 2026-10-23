import LegacyPage from "@/components/LegacyPage";
import { getBundle, readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "Connexion — JTrucks Monitor" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("login")}
      auth="guest"
      scripts={[getBundle("login")]}
    />
  );
}
