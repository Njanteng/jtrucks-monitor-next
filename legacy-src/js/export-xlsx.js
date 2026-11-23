/**
 * JTrucks Monitor — Export Excel (.xlsx)
 *
 * Vrai classeur Excel, généré dans le navigateur sans librairie (fichiers XML
 * Office + ZipWriter, zip.js) :
 *  - nombres et dates RECONNUS par Excel (sommes, tris, filtres) : les valeurs
 *    arrivent formatées comme à l'écran (« 1 250 000 FCFA », « 27/10/2026 »)
 *    et sont reconverties (xlsxCellOf) ; l'unité est gardée dans le format
 *    de la cellule (1 250 000 FCFA affiché, 1250000 calculé) ;
 *  - références, téléphones et identifiants restent du texte (zéros en tête,
 *    longs numéros jamais arrondis ni affichés avec des espaces) ;
 *  - en-tête en gras sur fond bleu, filtre automatique, 1re ligne figée,
 *    largeur des colonnes ajustée au contenu.
 * Mêmes champs, mêmes lignes et même nom de fichier que l'export CSV.
 */
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const XLSX_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const XLSX_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XLSX_EPOCH = Date.UTC(1899, 11, 30);

/** Lettres de colonne Excel : 0 → A, 26 → AA. */
function xlsxColName(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Valeur affichée → cellule Excel typée.
 * @returns {{type: "empty"}|{type: "text", value: string}|{type: "number", value: number, format: string}}
 */
function xlsxCellOf(value) {
  if (value === null || value === undefined) return { type: "empty" };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { type: "empty" };
    return { type: "number", value, format: Number.isInteger(value) ? "#,##0" : "#,##0.00" };
  }
  const text = String(value).replace(/[  ]/g, " ").trim();
  if (!text || text === "—") return { type: "empty" };

  // Dates JJ/MM/AAAA (± heure) et AAAA-MM-JJ (± heure) → numéro de série Excel.
  const fr = text.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  const iso = !fr && text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (fr || iso) {
    const [y, mo, d, h, mi, s] = fr
      ? [fr[3], fr[2], fr[1], fr[4], fr[5], fr[6]]
      : [iso[1], iso[2], iso[3], iso[4], iso[5], iso[6]];
    const ms = Date.UTC(+y, +mo - 1, +d, +(h || 0), +(mi || 0), +(s || 0));
    const check = new Date(ms);
    if (check.getUTCDate() === +d && check.getUTCMonth() === +mo - 1) {
      return { type: "number", value: (ms - XLSX_EPOCH) / 86400000, format: h ? "dd/mm/yyyy hh:mm" : "dd/mm/yyyy" };
    }
  }

  // Nombres au format français, unité éventuelle.
  if (typeof isNumericData === "function" && isNumericData(text)) {
    const m = text.match(/^([+-]?)([\d ]+?)(?:[.,](\d+))?\s*(FCFA|L|kg|km|m³|%)?$/i);
    if (m) {
      const digits = m[2].replace(/ /g, "");
      const plain = !/ /.test(m[2]) && !m[3] && !m[4];
      // Identifiants, téléphones, codes : zéro en tête ou long numéro sans séparateur → texte.
      if (plain && ((digits.length > 1 && digits.startsWith("0")) || digits.length >= 8)) return { type: "text", value: text };
      if (digits.length > 15) return { type: "text", value: text };
      const decimals = m[3] ? m[3].length : 0;
      let n = Number(`${m[1]}${digits}${m[3] ? "." + m[3] : ""}`);
      if (!Number.isFinite(n)) return { type: "text", value: text };
      const unit = m[4] || "";
      const zeros = decimals ? "." + "0".repeat(Math.min(decimals, 6)) : "";
      if (unit === "%") {
        n /= 100;
        return { type: "number", value: n, format: `0${zeros}%` };
      }
      return { type: "number", value: n, format: `#,##0${zeros}${unit ? ` "${unit}"` : ""}` };
    }
  }
  return { type: "text", value: text };
}

/** Styles du classeur : formats numériques créés à la demande (un style par format). */
function createXlsxStyles() {
  // 0 normal, 1 en-tête (gras blanc sur bleu), 2 gras, 3 titre ; formats numériques ensuite.
  const xfs = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>',
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  ];
  const fmts = [];
  const byFormat = new Map();
  return {
    HEADER: 1,
    BOLD: 2,
    TITLE: 3,
    forFormat(code) {
      if (!byFormat.has(code)) {
        const id = 164 + fmts.length;
        fmts.push(`<numFmt numFmtId="${id}" formatCode="${xmlEscape(code)}"/>`);
        byFormat.set(code, xfs.length);
        xfs.push(`<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`);
      }
      return byFormat.get(code);
    },
    xml() {
      return (
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="${XLSX_NS}">` +
        (fmts.length ? `<numFmts count="${fmts.length}">${fmts.join("")}</numFmts>` : "") +
        '<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
        '<font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>' +
        '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF2563EB"/><bgColor indexed="64"/></patternFill></fill></fills>' +
        '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border><left/><right/><top/><bottom style="thin"><color rgb="FF1D4ED8"/></bottom><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>` +
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
      );
    }
  };
}

/**
 * Feuille de calcul.
 * @param {{rows: any[][], headerRow?: number, boldFirstColumn?: boolean, titleRow?: number}} sheet
 *   headerRow : index (0) de la ligne d'en-tête (style, filtre automatique, volet figé) ;
 *   les lignes avant l'en-tête et la 1re colonne (fiche) peuvent être en gras.
 */
function buildXlsxSheetXml(sheet, styles) {
  const { rows, headerRow = 0, boldFirstColumn = false, titleRow = -1 } = sheet;
  const nCols = rows.reduce((n, r) => Math.max(n, r.length), 0) || 1;
  const widths = new Array(nCols).fill(8);
  const body = rows
    .map((cells, r) => {
      const xml = cells
        .map((value, c) => {
          const ref = `${xlsxColName(c)}${r + 1}`;
          const isHeader = r === headerRow;
          const cell = isHeader || r === titleRow ? { type: value ? "text" : "empty", value: String(value ?? "") } : xlsxCellOf(value);
          const shown = String(value ?? "").length;
          if (r !== titleRow && r < 2000) widths[c] = Math.max(widths[c], Math.min(60, shown + 2));
          const style = isHeader
            ? styles.HEADER
            : r === titleRow
            ? styles.TITLE
            : boldFirstColumn && c === 0 && r > headerRow
            ? styles.BOLD
            : cell.type === "number"
            ? styles.forFormat(cell.format)
            : 0;
          if (cell.type === "empty") return style ? `<c r="${ref}" s="${style}"/>` : "";
          if (cell.type === "number") return `<c r="${ref}" s="${style}"><v>${cell.value}</v></c>`;
          return `<c r="${ref}"${style ? ` s="${style}"` : ""} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(cell.value)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${xml}</row>`;
    })
    .join("");

  const lastRow = Math.max(rows.length, headerRow + 1);
  const filterRef = `A${headerRow + 1}:${xlsxColName(nCols - 1)}${lastRow}`;
  const pane =
    `<pane ySplit="${headerRow + 1}" topLeftCell="A${headerRow + 2}" activePane="bottomLeft" state="frozen"/>` +
    `<selection pane="bottomLeft" activeCell="A${headerRow + 2}" sqref="A${headerRow + 2}"/>`;
  return {
    filterRef,
    xml:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="${XLSX_NS}" xmlns:r="${XLSX_REL_NS}">` +
      `<sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>` +
      '<sheetFormatPr defaultRowHeight="15"/>' +
      `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
      `<sheetData>${body}</sheetData>` +
      `<autoFilter ref="${filterRef}"/>` +
      '<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' +
      `<pageSetup paperSize="9" orientation="${nCols > 6 ? "landscape" : "portrait"}"/>` +
      "</worksheet>"
  };
}

/** Nom de feuille valide et unique (31 caractères max, sans []:*?/\). */
function xlsxSheetName(name, used) {
  const base = String(name || "Feuille").replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Feuille";
  let out = base;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
  used.add(out.toLowerCase());
  return out;
}

function xlsxCoreXml(title) {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
    '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ' +
    'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${xmlEscape(title)}</dc:title><dc:creator>JTrucks Monitor</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`
  );
}

/**
 * Classeur complet.
 * @param {{name: string, rows: any[][], headerRow?: number, boldFirstColumn?: boolean, titleRow?: number}[]} sheets
 * @returns {Promise<Blob>}
 */
async function buildXlsxBlob(sheets, title) {
  const styles = createXlsxStyles();
  const used = new Set();
  const built = sheets.map((s) => ({ name: xlsxSheetName(s.name, used), ...buildXlsxSheetXml(s, styles) }));
  const sheetEntries = built.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("");
  const filters = built
    .map((s, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlEscape(s.name.replace(/'/g, "''"))}'!${s.filterRef.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}</definedName>`)
    .join("");

  const files = [
    {
      name: "[Content_Types].xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        built.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("") +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        "</Types>"
    },
    {
      name: "_rels/.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        "</Relationships>"
    },
    { name: "docProps/core.xml", data: xlsxCoreXml(title) },
    {
      name: "xl/workbook.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="${XLSX_NS}" xmlns:r="${XLSX_REL_NS}">` +
        `<bookViews><workbookView/></bookViews><sheets>${sheetEntries}</sheets><definedNames>${filters}</definedNames></workbook>`
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        built.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${XLSX_REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${built.length + 1}" Type="${XLSX_REL_NS}/styles" Target="styles.xml"/>` +
        "</Relationships>"
    },
    ...built.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: s.xml })),
    { name: "xl/styles.xml", data: styles.xml() }
  ];
  return ZipWriter.build(files, XLSX_MIME);
}

/**
 * Export Excel d'un tableau : mêmes en-têtes/lignes que le CSV (champs choisis
 * dans la fenêtre d'export), une feuille, filtre automatique.
 * @param {{noPeriod?: boolean}} [options]
 */
async function downloadXlsxRows(headers, rows, title, options = {}) {
  if (!rows || !rows.length) {
    notify("Aucune donnée à exporter pour le filtre / la recherche en cours.", "warning");
    return;
  }
  const blob = await buildXlsxBlob([{ name: title, rows: [headers, ...rows], headerRow: 0 }], `JTrucks Monitor — ${title}`);
  saveBlobAs(blob, exportFileName(title, "xlsx", options));
}

/** Fiche (panneau de détail) : feuille « Fiche » (champ / valeur) + une feuille par sous-tableau. */
async function exportFicheXlsx(fiche) {
  const now = new Date();
  const generated = `${now.toLocaleDateString("fr-FR")} ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  const sheets = [
    {
      name: "Fiche",
      rows: [[`Fiche ${fiche.title}`], [`Généré le ${generated}`], [], ["Champ", "Valeur"], ...fiche.fields],
      titleRow: 0,
      headerRow: 3,
      boldFirstColumn: true
    },
    ...fiche.sections.map((sec) => ({ name: sec.title, rows: [sec.headers, ...sec.rows], headerRow: 0 }))
  ];
  const blob = await buildXlsxBlob(sheets, `Fiche ${fiche.title}`);
  saveBlobAs(blob, ficheFileName(fiche, "xlsx"));
}
