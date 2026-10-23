/**
 * JTrucks Monitor — Carte Leaflet
 * Aucune coordonnée GPS dans les vues FormSolution → carte toujours visible
 * avec message "Positions GPS non disponibles".
 */

let fleetMap = null;
let fleetMarkersLayer = null;

function initFleetMap() {
  const el = document.getElementById("fleet-map");
  if (!el || fleetMap) return;

  // Centré Douala (région opérationnelle typique)
  fleetMap = L.map("fleet-map", {
    zoomControl: true,
    attributionControl: true
  }).setView([4.0511, 9.7679], 11);

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(fleetMap);

  fleetMarkersLayer = L.layerGroup().addTo(fleetMap);
  renderFleetMarkers();
  setTimeout(() => fleetMap.invalidateSize(), 200);
}

function truckIcon(status) {
  return L.divIcon({
    className: "",
    html: `<div class="truck-marker ${status}"><i class="bi bi-truck"></i></div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18]
  });
}

function renderFleetMarkers() {
  if (!fleetMap || !fleetMarkersLayer) return;
  fleetMarkersLayer.clearLayers();

  const overlay = document.getElementById("map-empty-overlay");
  // TODO : champs lat/lng absents des vues FormSolution actuelles
  if (overlay) overlay.classList.remove("hidden");
}

function refreshFleetMap() {
  if (fleetMap) {
    setTimeout(() => fleetMap.invalidateSize(), 100);
  } else {
    initFleetMap();
  }
}
