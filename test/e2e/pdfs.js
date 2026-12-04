/**
 * Small test PDFs, written when a test needs them, so no binary fixtures are
 * committed.
 */
import fs from "node:fs/promises";
import { PDFDocument } from "@cantoo/pdf-lib";

/**
 * @param {string[]} objects the body of each object, numbered from 1, with the
 *   catalog first
 * @returns {Buffer} a PDF with a classic cross-reference table
 */
function pdf(objects) {
  let body = "%PDF-1.7\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** @param {string} text */
function stream(text) {
  return `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
}

const HELVETICA =
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

/**
 * @param {string[]} labels the text of each page
 * @param {number} first the number the first page's object gets
 * @param {number} font the number of the font's object
 * @returns {string[]} each page's object, followed by its content stream's
 */
function labelledPages(labels, first, font) {
  return labels.flatMap((label, index) => [
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F ${font} 0 R >> >> /Contents ${first + 2 * index + 1} 0 R >>`,
    stream(`BT /F 36 Tf 72 700 Td (${label}) Tj ET`),
  ]);
}

/**
 * @param {number} count
 * @param {number} first the number the first page's object gets
 * @returns {string[]} references to `count` pages from labelledPages()
 */
function kids(count, first) {
  return Array.from({ length: count }, (_, index) => `${first + 2 * index} 0 R`);
}

/** XMP metadata that names its creator, and no title, which pdf.js would show. */
const XMP = [
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
  '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">',
  "<dc:creator><rdf:Seq><rdf:li>PDFLion</rdf:li></rdf:Seq></dc:creator>",
  "</rdf:Description></rdf:RDF></x:xmpmeta>",
  '<?xpacket end="r"?>',
].join("\n");

/**
 * Writes a document whose pages show "Page 1", "Page 2" and so on, or another
 * label, so that tests can tell them apart by their text.
 *
 * @param {string} file
 * @param {number} pages
 * @param {string} [label]
 * @param {{ xmp?: boolean }} [options] xmp: whether it has XMP metadata
 */
export async function writeLabelled(file, pages, label = "Page", { xmp = false } = {}) {
  const labels = Array.from({ length: pages }, (_, index) => `${label} ${index + 1}`);
  const metadata = 4 + 2 * pages;
  await fs.writeFile(
    file,
    pdf([
      `<< /Type /Catalog /Pages 2 0 R${xmp ? ` /Metadata ${metadata} 0 R` : ""} >>`,
      `<< /Type /Pages /Count ${pages} /Kids [${kids(pages, 4).join(" ")}] >>`,
      HELVETICA,
      ...labelledPages(labels, 4, 3),
      ...(xmp ? [stream(XMP).replace("<<", "<< /Type /Metadata /Subtype /XML")] : []),
    ]),
  );
}

/**
 * Writes writeLabelled()'s document encrypted with an owner password only,
 * so that it opens without asking.
 *
 * @param {string} file
 * @param {number} pages
 */
export async function writeProtected(file, pages) {
  await writeLabelled(file, pages);
  const document = await PDFDocument.load(await fs.readFile(file));
  document.encrypt({ ownerPassword: "owner" });
  await fs.writeFile(file, await document.save());
}

/**
 * Writes a form with a single empty text field named "name", which pdf.js
 * shows as an `<input>`, on its first page. Further pages show "Page 2",
 * "Page 3" and so on.
 *
 * @param {string} file
 * @param {{ pages?: number }} [options]
 */
export async function writeForm(file, { pages = 1 } = {}) {
  const more = Array.from({ length: pages - 1 }, (_, index) => `Page ${index + 2}`);
  await fs.writeFile(
    file,
    pdf([
      "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /DA (/Helv 12 Tf 0 g) /DR << /Font << /Helv 5 0 R >> >> >> >>",
      `<< /Type /Pages /Count ${pages} /Kids [${["3 0 R", ...kids(pages - 1, 7)].join(" ")}] >>`,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 5 0 R >> >> /Contents 6 0 R /Annots [4 0 R] >>",
      "<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [72 670 360 700] /F 4 /P 3 0 R /DA (/Helv 14 Tf 0 g) /MK << /BC [0 0 0] >> >>",
      HELVETICA,
      stream("BT /F 14 Tf 72 710 Td (Name:) Tj ET"),
      ...labelledPages(more, 7, 5),
    ]),
  );
}

/** The links writeLinks() puts on its page, top to bottom. */
export const LINKS = ["https://example.com/", "file:///etc/passwd", "javascript:alert(1)"];

/**
 * Writes a page with one link annotation for each of LINKS.
 *
 * @param {string} file
 */
export async function writeLinks(file) {
  const y = (/** @type {number} */ index) => 700 - index * 60;
  const escape = (/** @type {string} */ text) => text.replace(/[\\()]/g, "\\$&");
  const labels = LINKS.map((url, index) => `1 0 0 1 72 ${y(index)} Tm (${escape(url)}) Tj`);
  await fs.writeFile(
    file,
    pdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R /Annots [${LINKS.map((_, i) => `${6 + i} 0 R`).join(" ")}] >>`,
      HELVETICA,
      stream(`BT /F 14 Tf\n${labels.join("\n")}\nET`),
      ...LINKS.map(
        (url, index) =>
          `<< /Type /Annot /Subtype /Link /Rect [70 ${y(index) - 6} 360 ${y(index) + 18}] /Border [0 0 0] /A << /S /URI /URI (${escape(url)}) >> >>`,
      ),
    ]),
  );
}

/**
 * Writes a document that says it's signed: its form's `SigFlags` has
 * SignaturesExist set, for a signature field that's still empty, on its first
 * page. Further pages show "Page 2", "Page 3" and so on.
 *
 * @param {string} file
 * @param {{ pages?: number }} [options]
 */
export async function writeSigned(file, { pages = 1 } = {}) {
  const more = Array.from({ length: pages - 1 }, (_, index) => `Page ${index + 2}`);
  await fs.writeFile(
    file,
    pdf([
      "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /SigFlags 3 >> >>",
      `<< /Type /Pages /Count ${pages} /Kids [${["3 0 R", ...kids(pages - 1, 6)].join(" ")}] >>`,
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>",
      "<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature) /Rect [0 0 0 0] /F 132 /P 3 0 R >>",
      ...(pages > 1 ? [HELVETICA, ...labelledPages(more, 6, 5)] : []),
    ]),
  );
}

/** The strokes writeInk() draws, as x, y pairs: one across, one down to the right. */
export const INK_STROKES = [
  Array.from({ length: 21 }, (_, i) => [100 + 10 * i, 600]).flat(),
  Array.from({ length: 21 }, (_, i) => [100 + 10 * i, 500 - 5 * i]).flat(),
];

/**
 * Writes a page with an ink annotation, as another app's pen would leave it:
 * INK_STROKES in red, 4 points wide, with its appearance stream.
 *
 * @param {string} file
 */
export async function writeInk(file) {
  const path = (/** @type {number[]} */ points) =>
    `${points[0]} ${points[1]} m ${points
      .slice(2)
      .map((value, i) => (i % 2 ? `${value} l` : value))
      .join(" ")} S`;
  const appearance = `1 0 0 RG 4 w 1 J 1 j ${INK_STROKES.map(path).join(" ")}`;
  await fs.writeFile(
    file,
    pdf([
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R] >>",
      `<< /Type /Annot /Subtype /Ink /Rect [96 396 304 604] /C [1 0 0] /BS << /W 4 >> /F 4 /P 3 0 R /InkList [${INK_STROKES.map((points) => `[${points.join(" ")}]`).join(" ")}] /AP << /N 5 0 R >> >>`,
      `<< /Type /XObject /Subtype /Form /BBox [96 396 304 604] /Length ${appearance.length} >>\nstream\n${appearance}\nendstream`,
    ]),
  );
}

/**
 * Writes writeForm()'s document with every cross-reference offset wrong, which
 * pdf.js repairs on load and @cantoo/pdf-lib can't.
 *
 * @param {string} file
 */
export async function writeBrokenForm(file) {
  await writeForm(file);
  const text = (await fs.readFile(file)).toString("latin1");
  const broken = text
    .replace(/(\d{10}) 00000 n/g, (_, offset) => `${String(Number(offset) + 7).padStart(10, "0")} 00000 n`)
    .replace(/startxref\n\d+/, "startxref\n12");
  await fs.writeFile(file, Buffer.from(broken, "latin1"));
}

/**
 * Writes a scan: a US Letter page that is a picture of text, with no text of
 * its own, as a scanner without text recognition makes it.
 *
 * @param {string} file
 * @param {Uint8Array} png the picture, which fills the page's width at the top
 */
export async function writeScanned(file, png) {
  const document = await PDFDocument.create();
  const page = document.addPage([612, 792]);
  const image = await document.embedPng(png);
  const height = (image.height / image.width) * 612;
  page.drawImage(image, { x: 0, y: 792 - height, width: 612, height });
  await fs.writeFile(file, await document.save());
}
