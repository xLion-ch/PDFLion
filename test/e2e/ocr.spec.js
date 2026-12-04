import fs from "node:fs/promises";
import path from "node:path";
import {
  answerMessages,
  clickMenu,
  documentPage,
  expect,
  isEdited,
  openFile,
  rendered,
  tempDir,
  test,
} from "./pdflion.js";
import { writeScanned } from "./pdfs.js";

/** @typedef {import("./pdflion.js").Page} Page */

/** What the scan says. */
const SCANNED = ["Hello PDFLion", "Grüße aus Zürich"];

/**
 * @param {Page} page
 * @returns {Promise<string>} the text pdf.js finds on the first page, none
 *   while there's no document
 */
const pageText = (page) =>
  page.evaluate(async () => {
    // None while the document reopens.
    const { pdfDocument } = PDFViewerApplication;
    if (!pdfDocument) return "";
    const { items } = await (await pdfDocument.getPage(1)).getTextContent();
    return items.map((item) => /** @type {any} */ (item).str ?? "").join(" ");
  });

/**
 * @param {Page} page any of PDFLion's, whose canvas draws the picture
 * @returns {Promise<Buffer>} a PNG of SCANNED's lines in black on white, at
 *   300 dpi across a US Letter page
 */
async function scanOf(page) {
  const url = await page.evaluate((lines) => {
    const canvas = document.createElement("canvas");
    canvas.width = 2550;
    canvas.height = 700;
    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "100px Helvetica, Arial, sans-serif";
    lines.forEach((line, i) => context.fillText(line, 200, 250 + i * 200));
    return canvas.toDataURL("image/png");
  }, SCANNED);
  return Buffer.from(url.split(",")[1], "base64");
}

test("Recognise Text adds a scan's text, which Save appends", async ({ pdflion }) => {
  // Loading Tesseract and its models, and reading the page, takes a while.
  test.setTimeout(180_000);
  const { app, page: home } = await pdflion([]);
  const file = path.join(await tempDir(), "scan.pdf");
  await writeScanned(file, await scanOf(home));
  const original = await fs.readFile(file);
  await openFile(app, file);
  const page = await documentPage(app, "scan.pdf");
  await rendered(page);
  expect((await pageText(page)).trim()).toBe("");

  // In German, for its umlauts and ß, which reads the English line too.
  await clickMenu(app, page, "recognizeText_deu");
  await expect(page.locator("#pdflionRecognition")).toBeVisible();
  await expect.poll(() => pageText(page), { timeout: 150_000 }).toContain("PDFLion");
  const text = await pageText(page);
  expect(text).toContain("Hello");
  expect(text).toMatch(/Grüße/);
  expect(text).toMatch(/Zürich/);
  await expect(page.locator("#pdflionRecognition")).toHaveCount(0);
  await expect.poll(() => isEdited(app, page)).toBe(true);

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  const saved = await fs.readFile(file);
  // An incremental update: the file as it was, then the text.
  expect(saved.subarray(0, original.length).equals(original)).toBe(true);
  expect(saved.length).toBeGreaterThan(original.length);

  // Pages that have text already are left as they are.
  await answerMessages(app, "OK");
  await clickMenu(app, page, "recognizeText");
  await expect
    .poll(() => app.evaluate(() => /** @type {any} */ (globalThis).messages ?? []))
    .toEqual(["Every page chosen in “scan.pdf” already has text."]);
  expect(await isEdited(app, page)).toBe(false);
});
