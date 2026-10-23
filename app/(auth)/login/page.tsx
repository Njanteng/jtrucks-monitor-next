import LegacyPage from "@/components/LegacyPage";
import { readLegacyHtml } from "@/lib/legacy";

export const metadata = { title: "Connexion — JTrucks Monitor" };

export default function Page() {
  return (
    <LegacyPage
      html={readLegacyHtml("login")}
      auth="guest"
      scripts={[
  "/assets/js/api/session.js",
  "/assets/js/auth.js",
  "/assets/js/login-page.js"
]}
    />
  );
}
