/**
 * Text recognition in the web app: Tesseract.js and its models from the app's
 * own files, in a worker of the viewer's frame, and the text it adds saved
 * into the library.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { writeScanned } from "../e2e/pdfs.js";
import { documentFrame, expect, openAppExplained, openFromHome, readLibrary, storedBytes, test } from "./pdflion.js";

/** @typedef {import("@playwright/test").Frame} Frame */

/** What the scan says. */
const SCANNED = ["Hello PDFLion", "Grüße aus Zürich"];

/**
 * @param {Frame} frame any of the app's, whose canvas draws the picture
 * @returns {Promise<Buffer>} a PNG of SCANNED's lines in black on white, at
 *   300 dpi across a US Letter page
 */
async function scanOf(frame) {
  const url = await frame.evaluate((lines) => {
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

/**
 * @param {Frame} viewer
 * @returns {Promise<string>} the text pdf.js finds on the first page, none
 *   while there's no document
 */
const pageText = (viewer) =>
  viewer.evaluate(async () => {
    const { pdfDocument } = PDFViewerApplication;
    if (!pdfDocument) return "";
    const { items } = await (await pdfDocument.getPage(1)).getTextContent();
    return items.map((item) => /** @type {any} */ (item).str ?? "").join(" ");
  });

test("Recognise Text in the ⋮ menu adds a scan's text, which the library keeps", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const home = await openAppExplained(page);
  await fs.mkdir(testInfo.outputDir, { recursive: true });
  const file = path.join(testInfo.outputDir, "scan.pdf");
  await writeScanned(file, await scanOf(home));
  await openFromHome(page, [file]);
  const viewer = await documentFrame(page, "scan.pdf");
  expect((await pageText(viewer)).trim()).toBe("");

  await viewer.locator("#secondaryToolbarToggleButton").click();
  await viewer.locator("#pdflionSecondaryRecognizeText").click();
  await expect(viewer.locator("#pdflionSecondaryOcrLanguages")).toBeVisible();
  await viewer.locator("#pdflionSecondaryOcr-deu").click();
  await expect(viewer.locator("#pdflionRecognition")).toBeVisible();
  await expect.poll(() => pageText(viewer), { timeout: 150_000 }).toContain("Zürich");
  expect(await pageText(viewer)).toMatch(/Hello\s+PDFLion/);
  expect(await pageText(viewer)).toContain("Grüße");
  await expect(viewer.locator("#pdflionRecognition")).toHaveCount(0);

  // Autosave keeps it, as the scan with its text after it.
  await expect
    .poll(
      async () => {
        const [record] = await readLibrary(page);
        const document = await PDFDocument.load(await storedBytes(page, record.id));
        return document.getPage(0).node.Contents()?.toString() ?? "";
      },
      { timeout: 30_000 },
    )
    .toMatch(/\d+ 0 R.*\d+ 0 R/);

  // The menu marks the language chosen last.
  await viewer.locator("#secondaryToolbarToggleButton").click();
  await viewer.locator("#pdflionSecondaryRecognizeText").click();
  await expect(viewer.locator("#pdflionSecondaryOcr-deu")).toHaveClass(/\btoggled\b/);
  await expect(viewer.locator("#pdflionSecondaryOcr-auto")).not.toHaveClass(/\btoggled\b/);
});
