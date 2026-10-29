/* Graphiques : toujours en français (axes et infobulles avec séparateur de milliers), quelle que soit la langue du navigateur. */
if (typeof Chart !== "undefined") Chart.defaults.locale = "fr-FR";

/**
 * JTrucks Monitor — Helpers Chart.js
 * Palette cohérente avec le design system
 */

const CHART_COLORS = {
  primary: "#155EEF",
  primarySoft: "rgba(21, 94, 239, 0.12)",
  success: "#16A34A",
  warning: "#F59E0B",
  danger: "#E11D48",
  info: "#0EA5E9",
  purple: "#8B5CF6",
  muted: "#94A3B8",
  grid: "#E2E8F0",
  text: "#64748B"
};

const CHART_PALETTE = [
  "#155EEF", "#16A34A", "#F59E0B", "#E11D48", "#0EA5E9",
  "#8B5CF6", "#64748B", "#14B8A6"
];

/** Modification 2 — Adaptation des graphiques Chart.js au mode sombre */
function isDarkMode() {
  return document.documentElement.classList.contains("dark-mode");
}

function getChartGridColor() {
  return isDarkMode() ? "#334155" : CHART_COLORS.grid;
}

function getChartTextColor() {
  return isDarkMode() ? "#94a3b8" : CHART_COLORS.text;
}

function getChartTooltipBg() {
  return isDarkMode() ? "#1e293b" : "#0F172A";
}

function getChartTooltipBorder() {
  return isDarkMode() ? "#334155" : "transparent";
}

/** Registre global des instances Chart pour destroy/recreate */
const ChartRegistry = {};

function destroyChart(id) {
  if (ChartRegistry[id]) {
    ChartRegistry[id].destroy();
    delete ChartRegistry[id];
  }
}

function baseOptions(extra = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: {
        labels: {
          font: { family: "Inter", size: 12 },
          color: getChartTextColor(),
          boxWidth: 12,
          padding: 14
        }
      },
      tooltip: {
        backgroundColor: getChartTooltipBg(),
        borderColor: getChartTooltipBorder(),
        borderWidth: isDarkMode() ? 1 : 0,
        titleFont: { family: "Inter", size: 12 },
        bodyFont: { family: "JetBrains Mono", size: 12 },
        padding: 10,
        cornerRadius: 8
      }
    },
    scales: {
      x: {
        grid: { color: getChartGridColor(), drawBorder: false },
        ticks: { font: { family: "Inter", size: 11 }, color: getChartTextColor() }
      },
      y: {
        grid: { color: getChartGridColor(), drawBorder: false },
        ticks: { font: { family: "JetBrains Mono", size: 11 }, color: getChartTextColor() }
      }
    },
    ...extra
  };
}

function createLineChart(canvasId, labels, datasets, options = {}) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;

  ChartRegistry[canvasId] = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: baseOptions({
      elements: {
        line: { tension: 0.35, borderWidth: 2.5 },
        point: { radius: 0, hitRadius: 8, hoverRadius: 4 }
      },
      ...options
    })
  });
  return ChartRegistry[canvasId];
}

function createBarChart(canvasId, labels, datasets, options = {}) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;

  ChartRegistry[canvasId] = new Chart(ctx, {
    type: "bar",
    data: { labels, datasets },
    options: baseOptions({
      datasets: { bar: { borderRadius: 6, maxBarThickness: 36 } },
      ...options
    })
  });
  return ChartRegistry[canvasId];
}

/**
 * Histogramme HORIZONTAL — même moteur que createBarChart() (options
 * Chart.js `indexAxis: "y"`), réutilisé par les nouvelles sections
 * Statistiques (Logisticiens, Chauffeurs rentables, Commerciaux,
 * Gestionnaires, Utilisation chauffeurs/véhicules) qui affichent des
 * classements avec des libellés (noms) potentiellement longs.
 * `height` (px) permet d'adapter la hauteur du canvas au nombre de
 * barres affichées (voir chart-box--auto, components.css).
 */
function createHorizontalBarChart(canvasId, labels, datasets, options = {}) {
  return createBarChart(canvasId, labels, datasets, {
    indexAxis: "y",
    scales: {
      x: {
        beginAtZero: true,
        grid: { color: getChartGridColor(), drawBorder: false },
        ticks: { font: { family: "JetBrains Mono", size: 11 }, color: getChartTextColor() }
      },
      y: {
        grid: { display: false, drawBorder: false },
        ticks: { font: { family: "Inter", size: 11 }, color: getChartTextColor() }
      }
    },
    plugins: { legend: { display: false } },
    ...options
  });
}

function createDoughnutChart(canvasId, labels, values, options = {}) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;

  ChartRegistry[canvasId] = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: CHART_PALETTE.slice(0, values.length),
        borderWidth: 0,
        hoverOffset: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "68%",
      plugins: {
        legend: {
          position: "right",
          labels: {
            font: { family: "Inter", size: 12 },
            color: getChartTextColor(),
            boxWidth: 10,
            padding: 10
          }
        },
        tooltip: {
          backgroundColor: getChartTooltipBg(),
          borderColor: getChartTooltipBorder(),
          borderWidth: isDarkMode() ? 1 : 0,
          bodyFont: { family: "JetBrains Mono", size: 12 },
          cornerRadius: 8
        }
      },
      ...options
    }
  });
  return ChartRegistry[canvasId];
}

/** Sparkline minimaliste (axes/légende masqués) */
function createSparkline(canvasId, data, color = CHART_COLORS.primary) {
  destroyChart(canvasId);
  const ctx = document.getElementById(canvasId);
  if (!ctx) return null;

  ChartRegistry[canvasId] = new Chart(ctx, {
    type: "line",
    data: {
      labels: data.map((_, i) => i),
      datasets: [{
        data,
        borderColor: color,
        backgroundColor: "rgba(21, 94, 239, 0.12)",
        fill: true,
        tension: 0.4,
        borderWidth: 2,
        pointRadius: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } }
    }
  });
  return ChartRegistry[canvasId];
}

function lineDataset(label, data, color = CHART_COLORS.primary, fill = false) {
  return {
    label,
    data,
    borderColor: color,
    backgroundColor: fill ? `${color}22` : "transparent",
    fill,
    tension: 0.35
  };
}

function barDataset(label, data, color = CHART_COLORS.primary) {
  return {
    label,
    data,
    backgroundColor: color,
    borderRadius: 6
  };
}
