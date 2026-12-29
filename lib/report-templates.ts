/**
 * Modèles de rapports fournis (écrits dans la table jtrucks_reports par
 * lib/reports-store.ts, is_template = vrai, lecture seule). Les jeux de données et les champs sont ceux de
 * legacy-src/js/report-builder.js.
 */
import type { ReportDefinition, ReportModule } from "./reports";

type Template = { name: string; module: ReportModule; description: string; definition: ReportDefinition };

const base = { groupBy: [], measures: [], filters: [], columns: [] };

export const REPORT_TEMPLATES: Template[] = [
  {
    name: "Consommation par véhicule",
    module: "carburation",
    description: "Litres ordonnés, servis à la pompe et en route, par véhicule (date d'exécution).",
    definition: {
      ...base,
      dataset: "carburation_ordres",
      mode: "group",
      groupBy: [{ field: "vehicule" }],
      measures: [
        { agg: "count", label: "Nb ordres" },
        { agg: "sum", field: "ordonne" },
        { agg: "sum", field: "pompe" },
        { agg: "sum", field: "route" },
        { agg: "sum", field: "servi" },
        { agg: "sum", field: "ecart" },
      ],
      sort: { field: "sum:servi", dir: "desc" },
    },
  },
  {
    name: "Ordres de carburation servis",
    module: "carburation",
    description: "Un ordre par ligne : ordonné, pompe, route, écart et rapprochement.",
    definition: {
      ...base,
      dataset: "carburation_ordres",
      mode: "detail",
      columns: ["ordre", "voyage", "date_ordre", "vehicule", "statut", "ordonne", "pompe", "route", "servi", "ecart", "rapprochement", "client"],
      sort: { field: "ordre", dir: "asc" },
    },
  },
  {
    name: "Détail des passages pompe",
    module: "carburation",
    description: "Chaque passage à la pompe du parc, avec le contrôle du compteur.",
    definition: {
      ...base,
      dataset: "carburation_pompe",
      mode: "detail",
      columns: ["id_ligne", "ordre", "date", "vehicule", "litres", "index_avant", "index_apres", "litres_compteur", "controle", "origine"],
      sort: { field: "date", dir: "asc" },
    },
  },
  {
    name: "Fiches route par partenaire",
    module: "carburation",
    description: "Litres pris en route, par station partenaire.",
    definition: {
      ...base,
      dataset: "carburation_route",
      mode: "group",
      groupBy: [{ field: "partenaire" }],
      measures: [{ agg: "count", label: "Nb fiches" }, { agg: "sum", field: "litres" }, { agg: "distinct", field: "vehicule" }],
      sort: { field: "sum:litres", dir: "desc" },
    },
  },
  {
    name: "Contrôles des passages pompe",
    module: "carburation",
    description: "Nombre de passages et litres par résultat du contrôle du compteur.",
    definition: {
      ...base,
      dataset: "carburation_pompe",
      mode: "group",
      groupBy: [{ field: "controle" }],
      measures: [{ agg: "count", label: "Nb passages" }, { agg: "sum", field: "litres" }],
      sort: { field: "count", dir: "desc" },
    },
  },
  {
    name: "Consommation par jour",
    module: "carburation",
    description: "Litres servis à la pompe, jour par jour.",
    definition: {
      ...base,
      dataset: "carburation_pompe",
      mode: "group",
      groupBy: [{ field: "date", granularity: "day" }],
      measures: [{ agg: "count", label: "Nb passages" }, { agg: "sum", field: "litres" }],
      sort: { field: "date", dir: "asc" },
    },
  },
];
