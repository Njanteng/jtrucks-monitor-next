/**
 * Chargement à la demande des librairies PDF (jsPDF + autoTable, ~400 Ko) :
 * elles ne sont téléchargées qu'au premier export PDF.
 */
const _lazyScripts = {};

function loadScriptOnce(src) {
  if (!_lazyScripts[src]) {
    _lazyScripts[src] = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => {
        delete _lazyScripts[src]; // permet de réessayer
        reject(new Error("Échec du chargement de " + src));
      };
      document.head.appendChild(s);
    });
  }
  return _lazyScripts[src];
}

/** @returns {Promise<boolean>} true si jsPDF + autoTable sont prêts */
async function ensurePdfLibs() {
  try {
    await loadScriptOnce("/vendor/jspdf/jspdf.umd.min.js");
    await loadScriptOnce("/vendor/jspdf-autotable/jspdf.plugin.autotable.min.js");
    return !!(window.jspdf && window.jspdf.jsPDF);
  } catch (e) {
    console.error(e);
    notify("Le module d'export PDF n'a pas pu être chargé. Vérifiez votre connexion et réessayez.", "error");
    return false;
  }
}
