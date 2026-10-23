/**
 * JTrucks Monitor — Modale Exploitation (données réelles)
 */

function initModals() {
  // Modification KPI : les cartes Finance / Exploitation sont désormais des
  // cartes de synthèse non cliquables (voir spécification refonte KPI) —
  // elles ne déclenchent plus modal-exploit.

  document.getElementById("modal-exploit")?.addEventListener("shown.bs.modal", () => {
    const resources = buildExploitationAvailability();
    const flotte = { dispo: resources.vehiculesDispo.length, enMission: resources.vehicules.length - resources.vehiculesDispo.length, total: resources.vehicules.length, pct: resources.vehicules.length ? resources.vehiculesDispo.length / resources.vehicules.length * 100 : 0 };
    createDoughnutChart("chart-modal-exploit", ["Disponibles", "En mission"], [
      flotte.dispo,
      flotte.enMission
    ]);

    const chauff = { dispo: resources.chauffeursDispo.length, enMission: resources.chauffeurs.length - resources.chauffeursDispo.length, total: resources.chauffeurs.length, pct: resources.chauffeurs.length ? resources.chauffeursDispo.length / resources.chauffeurs.length * 100 : 0 };
    const assist = { dispo: resources.assistantsDispo.length, enMission: resources.assistants.length - resources.assistantsDispo.length, total: resources.assistants.length, pct: resources.assistants.length ? resources.assistantsDispo.length / resources.assistants.length * 100 : 0 };
    renderTable(
      "tbody-modal-exploit",
      [
        {
          ressource: "Véhicules",
          dispo: String(flotte.dispo),
          total: String(flotte.total),
          taux: `${flotte.pct.toFixed(0)} %`
        },
        {
          ressource: "Chauffeurs",
          dispo: String(chauff.dispo),
          total: String(chauff.total),
          taux: `${chauff.pct.toFixed(0)} %`
        },
        {
          ressource: "Assistants",
          dispo: String(assist.dispo),
          total: String(assist.total),
          taux: `${assist.pct.toFixed(0)} %`
        }
      ],
      [
        { key: "ressource" },
        { key: "dispo", type: "mono" },
        { key: "total", type: "mono" },
        { key: "taux", type: "mono" }
      ]
    );
  });
}
