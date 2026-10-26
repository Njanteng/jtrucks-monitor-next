import { NextResponse, type NextRequest } from "next/server";

/**
 * Garde d'accès côté serveur : sans cookie de session (posé par /api/login),
 * le dashboard n'est pas servi et on redirige vers /login. Les données
 * restent de toute façon protégées par la session FormSolution.
 */
export function proxy(req: NextRequest) {
  if (!req.cookies.has("jtm_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "?auth=required"; // la page de login efface alors un éventuel drapeau local périmé
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

// "/index.html" est une ancienne URL réécrite vers "/" : elle doit être gardée aussi.
export const config = { matcher: ["/", "/index.html"] };
