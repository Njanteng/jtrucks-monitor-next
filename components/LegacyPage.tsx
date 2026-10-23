import LegacyScripts, { type AuthMode } from "./LegacyScripts";

/**
 * Affiche le HTML d'origine tel quel puis charge les scripts historiques
 * du dashboard (voir LegacyScripts). `display: contents` évite qu'un
 * conteneur supplémentaire ne modifie la mise en page (flex/grid).
 */
export default function LegacyPage({
  html,
  scripts,
  auth,
}: {
  html: string;
  scripts: string[];
  auth: AuthMode;
}) {
  return (
    <>
      <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: html }} />
      <LegacyScripts scripts={scripts} auth={auth} />
    </>
  );
}
