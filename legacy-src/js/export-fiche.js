/**
 * Export d'UNE ligne et de ses détails (« fiche »), depuis le panneau de détail :
 * champs de la ligne + chaque sous-tableau (lignes de facture, motifs, matériel, événements…).
 *
 * La fiche est lue dans le panneau tel qu'il est affiché : ce qui est exporté est ce qui est vu.
 */

const FICHE_CLEAN = (s) => String(s ?? "").replace(/[\u202f\u00a0]/g, " ").replace(/\s+/g, " ").trim();

/** @returns {{title: string, fields: string[][], sections: {title: string, headers: string[], rows: string[][]}[]}} */
function collectFicheFromDrawer() {
  const root = document.getElementById("row-drawer");
  const title = FICHE_CLEAN(root.querySelector("#row-drawer-title").textContent) || "Fiche";
  const fields = Array.from(root.querySelectorAll(".row-drawer__list .row-drawer__item")).map((item) => [
    FICHE_CLEAN(item.querySelector("dt").textContent),
    FICHE_CLEAN(item.querySelector("dd").textContent)
  ]);

  const sections = [];
  root.querySelectorAll(".row-drawer__section").forEach((sec) => {
    const secTitle = FICHE_CLEAN(sec.querySelector(".row-drawer__section-name")?.textContent) || "Détails";
    sec.querySelectorAll("table").forEach((table) => {
      const headers = Array.from(table.tHead ? table.tHead.querySelectorAll("th") : []).map((th) => FICHE_CLEAN(th.textContent));
      const body = table.tBodies[0];
      if (!headers.length || !body) return;
      const rows = Array.from(body.querySelectorAll(":scope > tr"))
        .filter((tr) => !tr.classList.contains("row-detail"))
        .map((tr) => Array.from(tr.children).map((td) => FICHE_CLEAN(td.textContent)));
      if (!rows.length) return;
      // Sous-tableau d'un 3e niveau (ex. actions d'un événement) : rattaché à sa ligne parente.
      const nested = table.closest(".row-detail");
      const parent = nested && nested.previousElementSibling;
      const context = parent ? FICHE_CLEAN(parent.children[0] && parent.children[0].textContent) : "";
      sections.push({ title: context ? `${secTitle} › ${context}` : secTitle, headers, rows });
    });
  });
  return { title, fields, sections };
}

function ficheFileName(fiche, ext) {
  return `${csvSlug("fiche " + fiche.title)}_${new Date().toISOString().slice(0, 10)}.${ext}`;
}

function exportFicheCsv(fiche) {
  const line = (cells) => cells.map((c) => csvEscapeCell(csvRawNumber(c))).join(";");
  const lines = [line(["Fiche", fiche.title]), "", line(["Champ", "Valeur"])];
  fiche.fields.forEach((f) => lines.push(line(f)));
  fiche.sections.forEach((sec) => {
    lines.push("", csvEscapeCell(sec.title), line(sec.headers));
    sec.rows.forEach((r) => lines.push(line(r)));
  });
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = ficheFileName(fiche, "csv");
  a.click();
}

async function exportFichePdf(fiche) {
  if (!(await ensurePdfLibs())) return;
  const { jsPDF } = window.jspdf;
  // Un sous-tableau large (7 colonnes ou plus) passe la fiche en paysage.
  const orientation = fiche.sections.some((s) => s.headers.length >= 7) ? "landscape" : "portrait";
  const doc = new jsPDF({ orientation, unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const { left, right, top, bottom } = await applyPdfPageTemplate(doc, orientation);
  const margin = { left, right, top, bottom };
  const now = new Date();

  doc.setFontSize(14);
  doc.setFont(undefined, "bold");
  doc.setTextColor(30);
  doc.text(cleanPdfCellText(`JTrucks Monitor — Fiche ${fiche.title}`), left, top);
  doc.setFontSize(9);
  doc.setFont(undefined, "normal");
  doc.setTextColor(120);
  doc.text(`Généré le ${now.toLocaleDateString("fr-FR")} ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`, left, top + 16);
  doc.setTextColor(0);

  const tableStyle = { fontSize: orientation === "landscape" ? 8 : 9, cellPadding: 5, overflow: "linebreak" };
  doc.autoTable({
    head: [["Champ", "Valeur"]],
    body: fiche.fields.map((f) => f.map(cleanPdfCellText)),
    startY: top + 32,
    styles: tableStyle,
    headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: "bold" },
    alternateRowStyles: { fillColor: [245, 247, 250] },
    columnStyles: { 0: { cellWidth: 150, fontStyle: "bold" } },
    margin
  });

  let y = doc.lastAutoTable.finalY + 24;
  fiche.sections.forEach((sec) => {
    if (y > pageHeight - bottom - 80) { doc.addPage(); y = top; }
    doc.setFontSize(11);
    doc.setFont(undefined, "bold");
    doc.setTextColor(30);
    doc.text(cleanPdfCellText(sec.title), left, y);
    doc.autoTable({
      head: [sec.headers.map(cleanPdfCellText)],
      body: sec.rows.map((r) => r.map(cleanPdfCellText)),
      startY: y + 8,
      styles: { ...tableStyle, fontSize: 8 },
      headStyles: { fillColor: [71, 85, 105], textColor: 255, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [245, 247, 250] },
      margin
    });
    y = doc.lastAutoTable.finalY + 24;
  });

  const totalPages = doc.internal.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(140);
    doc.text(`Page ${i} / ${totalPages}`, pageWidth - right - 50, pageHeight - bottom + 30);
  }
  doc.save(ficheFileName(fiche, "pdf"));
}
