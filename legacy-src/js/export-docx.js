/**
 * JTrucks Monitor — Export Word (.docx)
 *
 * Même mise en page que le PDF, dans un document modifiable : papier à en-tête
 * Groupe Magnong (image de fond de chaque page, mêmes fichiers et mêmes marges
 * que PDF_PAGE_TEMPLATES, export-pdf.js), titre « JTrucks Monitor — … », date
 * de génération, ligne des filtres, tableau (en-tête bleu répété sur chaque
 * page, lignes alternées), « Page X / Y » en pied de page. Paysage dès 6
 * colonnes, comme le PDF.
 *
 * Généré dans le navigateur sans librairie : fichiers XML Office + ZipWriter.
 * Trois documents : liste (champs choisis, police réduite au-delà de 8 colonnes), fiche (panneau de détail) et
 * Facturation (facture → lignes de facture, comme le PDF Facturation).
 */
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DOCX_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const DOCX_R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A4 en twips (1/20 pt) et en EMU (image de fond). */
const DOCX_PAGE = {
  portrait: { w: 11906, h: 16838, cx: 7560000, cy: 10692000 },
  landscape: { w: 16838, h: 11906, cx: 10692000, cy: 7560000 }
};

const docxBackgroundCache = {};
/** Fond de page (lettre à en-tête) de l'orientation ; null s'il est indisponible (le document est quand même généré). */
async function getDocxBackground(orientation) {
  const tpl = PDF_PAGE_TEMPLATES[orientation];
  if (!(tpl.file in docxBackgroundCache)) {
    docxBackgroundCache[tpl.file] = fetch(tpl.file)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf ? new Uint8Array(buf) : null))
      .catch(() => null);
  }
  const bytes = await docxBackgroundCache[tpl.file];
  if (!bytes) delete docxBackgroundCache[tpl.file]; // nouvel essai au prochain export
  return bytes ? { bytes, ext: tpl.format === "PNG" ? "png" : "jpeg" } : null;
}

/* ───────────── Blocs du document ───────────── */

/** Texte d'une cellule ou d'un paragraphe : espaces insécables → espaces normales (comme le PDF). */
const docxText = (s) => xmlEscape(cleanPdfCellText(s));

/**
 * Suite de morceaux de texte ({text, bold, italic, color, size}) → <w:r>.
 * size en points (demi-points dans le XML).
 */
function docxRuns(parts) {
  return parts
    .map((p) => {
      const props =
        (p.bold ? "<w:b/>" : "") +
        (p.italic ? "<w:i/>" : "") +
        (p.color ? `<w:color w:val="${p.color}"/>` : "") +
        (p.size ? `<w:sz w:val="${Math.round(p.size * 2)}"/><w:szCs w:val="${Math.round(p.size * 2)}"/>` : "");
      return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${docxText(p.text)}</w:t></w:r>`;
    })
    .join("");
}

/**
 * Paragraphe. opts : after (espace après, pt), keepNext (reste avec la suite),
 * border (trait sous le paragraphe, séparateur entre deux factures).
 */
function docxParagraph(parts, opts = {}) {
  const list = (Array.isArray(parts) ? parts : [parts])
    .map((p) => (typeof p === "string" ? { text: p } : p))
    .filter((p) => p && p.text !== "");
  const pPr =
    (opts.keepNext ? "<w:keepNext/>" : "") +
    (opts.border ? '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="DCDCDC"/></w:pBdr>' : "") +
    `<w:spacing w:before="0" w:after="${Math.round((opts.after || 0) * 20)}"/>` +
    (opts.align ? `<w:jc w:val="${opts.align}"/>` : "");
  return `<w:p><w:pPr>${pPr}</w:pPr>${docxRuns(list)}</w:p>`;
}

/**
 * Tableau. opts : fill (couleur de l'en-tête), fontSize (pt), firstColumnWidth
 * (twips, 1re colonne en gras : fiche « Champ / Valeur »), width (largeur utile, twips).
 */
function docxTable(headers, rows, opts = {}) {
  const fill = opts.fill || "2563EB";
  const size = Math.round((opts.fontSize || 8) * 2);
  const n = Math.max(1, headers.length);
  const width = opts.width || 9666;
  const grid = opts.firstColumnWidth
    ? [opts.firstColumnWidth, ...new Array(n - 1).fill(Math.floor((width - opts.firstColumnWidth) / Math.max(1, n - 1)))]
    : new Array(n).fill(Math.floor(width / n));
  const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="D9DEE5"/>`;
  const cell = (text, { header, shade, bold, right, w }) =>
    `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${shade}"/>` : ""}</w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/>${right ? '<w:jc w:val="right"/>' : ""}</w:pPr>` +
    `<w:r><w:rPr>${header || bold ? "<w:b/>" : ""}${header ? '<w:color w:val="FFFFFF"/>' : ""}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>` +
    `<w:t xml:space="preserve">${docxText(text)}</w:t></w:r></w:p></w:tc>`;

  const head =
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
    headers.map((h, i) => cell(h, { header: true, shade: fill, w: grid[i] })).join("") +
    "</w:tr>";
  const body = rows
    .map(
      (r, ri) =>
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
        headers
          .map((_, i) => {
            const v = r[i] ?? "";
            return cell(v, {
              shade: ri % 2 === 1 ? "F5F7FA" : "",
              bold: !!opts.firstColumnWidth && i === 0,
              right: typeof isNumericData === "function" && isNumericData(String(v).trim()),
              w: grid[i]
            });
          })
          .join("") +
        "</w:tr>"
    )
    .join("");
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/>` +
    `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders>` +
    '<w:tblLayout w:type="autofit"/>' +
    '<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar>' +
    `</w:tblPr><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${head}${body}</w:tbl>`
  );
}

/* ───────────── Document complet ───────────── */

function docxHeaderXml(page, hasBackground) {
  const ns =
    `xmlns:w="${DOCX_W}" xmlns:r="${DOCX_R}" ` +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const drawing = !hasBackground
    ? ""
    : "<w:r><w:drawing>" +
      '<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" behindDoc="1" locked="1" layoutInCell="1" allowOverlap="1">' +
      '<wp:simplePos x="0" y="0"/>' +
      '<wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>' +
      '<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>' +
      `<wp:extent cx="${page.cx}" cy="${page.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>` +
      '<wp:docPr id="1" name="Papier à en-tête"/><wp:cNvGraphicFramePr/>' +
      '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>' +
      '<pic:nvPicPr><pic:cNvPr id="1" name="Papier à en-tête"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="rIdBg"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${page.cx}" cy="${page.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      "</pic:pic></a:graphicData></a:graphic></wp:anchor></w:drawing></w:r>";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr ${ns}><w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr>${drawing}</w:p></w:hdr>`;
}

function docxFooterXml() {
  const run = (t) => `<w:r><w:rPr><w:color w:val="8C8C8C"/><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const field = (instr) => `<w:fldSimple w:instr=" ${instr} ">${run("1")}</w:fldSimple>`;
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:ftr xmlns:w="${DOCX_W}" xmlns:r="${DOCX_R}">` +
    `<w:p><w:pPr><w:jc w:val="right"/><w:spacing w:before="0" w:after="0"/></w:pPr>${run("Page ")}${field("PAGE")}${run(" / ")}${field("NUMPAGES")}</w:p></w:ftr>`
  );
}

/**
 * @param {string[]} blocks paragraphes / tableaux (docxParagraph, docxTable)
 * @returns {Promise<Blob>}
 */
async function buildDocxBlob(blocks, { orientation, title }) {
  const page = DOCX_PAGE[orientation];
  const m = PDF_PAGE_TEMPLATES[orientation].margins; // en points
  const bg = await getDocxBackground(orientation);
  const tw = (pt) => Math.round(pt * 20);
  const footerDistance = Math.max(200, tw(m.bottom - 30 - 10)); // « Page X / Y » 30 pt sous le contenu, comme le PDF

  const sectPr =
    '<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader"/><w:footerReference w:type="default" r:id="rIdFooter"/>' +
    `<w:pgSz w:w="${page.w}" w:h="${page.h}"${orientation === "landscape" ? ' w:orient="landscape"' : ""}/>` +
    `<w:pgMar w:top="${tw(m.top)}" w:right="${tw(m.right)}" w:bottom="${tw(m.bottom)}" w:left="${tw(m.left)}" w:header="0" w:footer="${footerDistance}" w:gutter="0"/>` +
    "</w:sectPr>";
  // Un document Word se termine par un paragraphe : jamais directement par un tableau.
  const document =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="${DOCX_W}" xmlns:r="${DOCX_R}">` +
    `<w:body>${blocks.join("")}<w:p/>${sectPr}</w:body></w:document>`;

  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const files = [
    {
      name: "[Content_Types].xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
        "</Types>"
    },
    {
      name: "_rels/.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rId1" Type="${DOCX_R}/officeDocument" Target="word/document.xml"/>` +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        "</Relationships>"
    },
    {
      name: "docProps/core.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${xmlEscape(title)}</dc:title><dc:creator>JTrucks Monitor</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
        "</cp:coreProperties>"
    },
    { name: "word/document.xml", data: document },
    {
      name: "word/styles.xml",
      data:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="${DOCX_W}">` +
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/>' +
        '<w:sz w:val="18"/><w:szCs w:val="18"/><w:lang w:val="fr-FR"/></w:rPr></w:rPrDefault>' +
        '<w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
        '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/>' +
        '<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
        "</w:styles>"
    },
    {
      name: "word/_rels/document.xml.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        `<Relationship Id="rIdStyles" Type="${DOCX_R}/styles" Target="styles.xml"/>` +
        `<Relationship Id="rIdHeader" Type="${DOCX_R}/header" Target="header1.xml"/>` +
        `<Relationship Id="rIdFooter" Type="${DOCX_R}/footer" Target="footer1.xml"/>` +
        "</Relationships>"
    },
    { name: "word/header1.xml", data: docxHeaderXml(page, !!bg) },
    { name: "word/footer1.xml", data: docxFooterXml() }
  ];
  if (bg) {
    files.push(
      {
        name: "word/_rels/header1.xml.rels",
        data:
          '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          `<Relationship Id="rIdBg" Type="${DOCX_R}/image" Target="media/fond.${bg.ext}"/></Relationships>`
      },
      { name: `word/media/fond.${bg.ext}`, data: bg.bytes }
    );
  }
  return ZipWriter.build(files, DOCX_MIME);
}

/** Largeur utile (twips) entre les marges du papier à en-tête. */
function docxContentWidth(orientation) {
  const m = PDF_PAGE_TEMPLATES[orientation].margins;
  return DOCX_PAGE[orientation].w - Math.round((m.left + m.right) * 20);
}

/** En-tête du document : titre, date de génération et (option) ligne des filtres — comme le PDF. */
function docxTitleBlocks(title, filtersLine) {
  const now = new Date();
  const dateStr = `${now.toLocaleDateString("fr-FR")} ${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`;
  return [
    docxParagraph({ text: `JTrucks Monitor — ${title}`, bold: true, size: 14, color: "1E1E1E" }, { after: 4 }),
    docxParagraph({ text: `Généré le ${dateStr}`, size: 9, color: "787878" }, { after: filtersLine ? 2 : 12 }),
    ...(filtersLine ? [docxParagraph({ text: filtersLine, size: 9, color: "787878" }, { after: 12 })] : [])
  ];
}

/* ───────────── Exports ───────────── */

/**
 * Liste : champs choisis dans la fenêtre d'export (sans limite), dans l'ordre choisi.
 * @param {{noPeriod?: boolean}} [options]
 */
async function generateAndDownloadDocx(headers, rows, title, filtersLine, options = {}) {
  const orientation = headers.length >= 6 ? "landscape" : "portrait";
  const blocks = [
    ...docxTitleBlocks(title, filtersLine),
    docxTable(headers, rows, {
      fontSize: exportTableStyle(headers.length, orientation).fontSize,
      width: docxContentWidth(orientation)
    })
  ];
  const blob = await buildDocxBlob(blocks, { orientation, title: `JTrucks Monitor — ${title}` });
  saveBlobAs(blob, exportFileName(title, "docx", options));
}

/** Fiche (panneau de détail) : champs puis chaque sous-tableau, comme la fiche PDF. */
async function exportFicheDocx(fiche) {
  const orientation = fiche.sections.some((s) => s.headers.length >= 7) ? "landscape" : "portrait";
  const width = docxContentWidth(orientation);
  const blocks = [
    ...docxTitleBlocks(`Fiche ${fiche.title}`, ""),
    docxTable(["Champ", "Valeur"], fiche.fields, { fontSize: orientation === "landscape" ? 8 : 9, firstColumnWidth: 3000, width })
  ];
  fiche.sections.forEach((sec) => {
    blocks.push(docxParagraph("", { after: 12 }));
    blocks.push(docxParagraph({ text: sec.title, bold: true, size: 11, color: "1E1E1E" }, { after: 4, keepNext: true }));
    blocks.push(docxTable(sec.headers, sec.rows, { fill: "475569", fontSize: 8, width }));
  });
  const blob = await buildDocxBlob(blocks, { orientation, title: `Fiche ${fiche.title}` });
  saveBlobAs(blob, ficheFileName(fiche, "docx"));
}

/** Facturation : chaque facture (champs choisis) suivie de ses lignes de facture, comme le PDF Facturation. */
async function generateFacturationDocx(rows, factureFieldKeys, ligneFieldKeys, filtersLine) {
  const orientation = ligneFieldKeys.length >= 6 ? "landscape" : "portrait";
  const width = docxContentWidth(orientation);
  const blocks = [...docxTitleBlocks("Facturation", filtersLine)];
  rows.forEach((row, rowIndex) => {
    factureFieldKeys.forEach((key) => {
      blocks.push(
        docxParagraph(
          [
            { text: `${getColumnHeaderLabel("facturation_principale", key)} : `, bold: true, size: 10, color: "1E1E1E" },
            { text: formatFacturationPdfValue(row[key], key, row), size: 10, color: "141414" }
          ],
          { after: 2, keepNext: true }
        )
      );
    });
    blocks.push(docxParagraph({ text: "Lignes de facture", bold: true, size: 10.5, color: "2563EB" }, { after: 4, keepNext: true }));
    const lignes = Array.isArray(row.facturelignes) ? row.facturelignes : [];
    if (!lignes.length || !ligneFieldKeys.length) {
      blocks.push(docxParagraph({ text: "Aucune ligne de facture", italic: true, size: 9, color: "8C8C8C" }, { after: 10 }));
    } else {
      blocks.push(
        docxTable(
          ligneFieldKeys.map((k) => humanizeFieldKey(k)),
          lignes.map((l) => ligneFieldKeys.map((k) => formatFacturationPdfValue(l[k], k))),
          { fontSize: exportTableStyle(ligneFieldKeys.length, orientation).fontSize, width }
        )
      );
    }
    blocks.push(docxParagraph("", { after: 10, border: rowIndex < rows.length - 1 }));
    if (rowIndex < rows.length - 1) blocks.push(docxParagraph("", { after: 10 }));
  });
  const blob = await buildDocxBlob(blocks, { orientation, title: "JTrucks Monitor — Facturation" });
  saveBlobAs(blob, exportFileName("Facturation", "docx"));
}
