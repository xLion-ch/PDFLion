/**
 * How documents come into the web app: the file picker, drops on the strip,
 * Home and the viewer, New, and files that aren't PDFs.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { writeLabelled } from "../e2e/pdfs.js";
import {
  TRACEMONKEY,
  commandKey,
  documentFrame,
  dropFiles,
  expect,
  homeFrame,
  openApp,
  openAppExplained,
  openFromHome,
  readLibrary,
  storedBytes,
  stripTabs,
  test,
} from "./pdflion.js";

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/** @param {import("@playwright/test").Page} page */
const tabNames = async (page) => (await stripTabs(page)).map((tab) => tab.name);

test("a file that isn't a PDF, though named one, says so and isn't kept", async ({ page, dir }) => {
  const fake = path.join(dir, "Notes.pdf");
  await fs.writeFile(fake, "These are notes, not a PDF.\n");
  await openApp(page);
  await openFromHome(page, [fake]);
  await expect(page.locator("dialog .message")).toHaveText("The file “Notes.pdf” couldn’t be opened.");
  await expect(page.locator("dialog .detail")).toHaveText("It isn’t a PDF document.");
  await page.getByRole("button", { name: "OK" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(await readLibrary(page)).toEqual([]);
  expect(await tabNames(page)).toEqual(["Home"]);
});

test("an empty file says so, and the PDFs picked with it still open", async ({ page, dir }) => {
  const empty = path.join(dir, "Empty.pdf");
  await fs.writeFile(empty, "");
  const good = path.join(dir, "Good.pdf");
  await writeLabelled(good, 1);
  await openApp(page);
  await openFromHome(page, [empty, good]);
  await expect(page.locator("dialog .message")).toHaveText("The file “Empty.pdf” couldn’t be opened.");
  await page.getByRole("button", { name: "OK" }).click();
  await documentFrame(page, "Good.pdf");
  expect((await readLibrary(page)).map((record) => record.name)).toEqual(["Good.pdf"]);
});

test("the same file picked twice at once is kept once", async ({ page, dir }) => {
  const copy = path.join(dir, "Copy.pdf");
  await fs.copyFile(TRACEMONKEY, copy);
  await openApp(page);
  await openFromHome(page, [TRACEMONKEY, copy]);
  await documentFrame(page, PAPER);
  // The library knows it by its SHA-256, whatever its name.
  const library = await readLibrary(page);
  expect(library).toHaveLength(1);
  expect(library[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(await tabNames(page)).toEqual(["Home", PAPER]);
});

test("a PDF's stored bytes are the file's, byte for byte", async ({ page }) => {
  await openApp(page);
  await openFromHome(page, [TRACEMONKEY]);
  await documentFrame(page, PAPER);
  const [record] = await readLibrary(page);
  expect((await storedBytes(page, record.id)).equals(await fs.readFile(TRACEMONKEY))).toBe(true);
});

test("PDFs dropped on the strip open as tabs, and are kept as dropped", async ({ page, dir }) => {
  const files = [path.join(dir, "One.pdf"), path.join(dir, "Two.pdf")];
  for (const file of files) await writeLabelled(file, 1, path.parse(file).name);
  await openApp(page);
  expect(await dropFiles(page, "#tabs", files.map((file) => ({ path: file })))).toBe(true);
  await documentFrame(page, "Two.pdf");
  expect(await tabNames(page)).toEqual(["Home", "One.pdf", "Two.pdf"]);
  expect((await readLibrary(page)).map((record) => record.source)).toEqual(["drop", "drop"]);
});

test("a drop of anything but PDFs on the strip is left alone", async ({ page }) => {
  await openApp(page);
  expect(await dropFiles(page, "#tabs", [{ name: "Notes.txt", type: "text/plain", text: "Notes" }])).toBe(false);
  await page.waitForTimeout(300);
  expect(await readLibrary(page)).toEqual([]);
});

test("PDFs dropped on Home open as tabs, and only the PDFs of the drop", async ({ page, dir }) => {
  const file = path.join(dir, "Dropped.pdf");
  await writeLabelled(file, 1);
  const home = await openApp(page);
  await dropFiles(home, "body", [{ path: file }, { name: "Notes.txt", type: "text/plain", text: "Notes" }]);
  await documentFrame(page, "Dropped.pdf");
  expect((await readLibrary(page)).map((record) => record.name)).toEqual(["Dropped.pdf"]);
});

test("a PDF dropped on a document's pages opens as a tab after it", async ({ page, dir }) => {
  const file = path.join(dir, "Dropped.pdf");
  await writeLabelled(file, 1);
  await openApp(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  await dropFiles(viewer, "#viewerContainer", [{ path: file }]);
  await documentFrame(page, "Dropped.pdf");
  expect(await tabNames(page)).toEqual(["Home", PAPER, "Dropped.pdf"]);
  // The paper itself is unchanged: the drop added no pages to it.
  expect(await viewer.evaluate(() => window.PDFViewerApplication.pagesCount)).toBe(14);
});

test("New twice makes Untitled.pdf and Untitled 2.pdf", async ({ page }) => {
  const home = await openApp(page);
  await home.locator("#empty .new").click();
  await documentFrame(page, "Untitled.pdf");
  await page.locator("#tabs .tab.home").click();
  await (await homeFrame(page)).locator(".new:visible").first().click();
  await documentFrame(page, "Untitled 2.pdf");
  expect(await tabNames(page)).toEqual(["Home", "Untitled.pdf", "Untitled 2.pdf"]);
});

test("New in the viewer's ⋮ menu makes a document after the active one", async ({ page }) => {
  await openApp(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  await viewer.locator("#secondaryToolbarToggleButton").click();
  await viewer.locator("#pdflionSecondaryNew").click();
  await documentFrame(page, "Untitled.pdf");
  expect(await tabNames(page)).toEqual(["Home", PAPER, "Untitled.pdf"]);
});

/**
 * @param {import("@playwright/test").Page} page
 * @returns {Promise<number[]>} the size in points of the first page of the
 *   newest document in the library
 */
async function newPageSize(page) {
  const [record] = await readLibrary(page);
  const pdf = await PDFDocument.load(await storedBytes(page, record.id));
  const { width, height } = pdf.getPage(0).getSize();
  return [Math.round(width), Math.round(height)];
}

test.describe("in the United States", () => {
  test.use({ locale: "en-US" });

  test("New's page is US Letter", async ({ page }) => {
    await openApp(page);
    await page.keyboard.press(`${await commandKey(page)}+n`);
    await documentFrame(page, "Untitled.pdf");
    expect(await newPageSize(page)).toEqual([612, 792]);
  });
});

test.describe("in Switzerland", () => {
  test.use({ locale: "de-CH" });

  test("New's page is A4, and its name is German", async ({ page }) => {
    const home = await openAppExplained(page);
    await home.locator("#empty .new").click();
    await documentFrame(page, "Unbenannt.pdf");
    expect(await newPageSize(page)).toEqual([595, 842]);
  });
});

test("a changed New document stays when its tab closes, and says it's only in PDFLion", async ({
  page,
}) => {
  await openAppExplained(page);
  const key = await commandKey(page);
  await page.keyboard.press(`${key}+n`);
  const viewer = await documentFrame(page, "Untitled.pdf");
  await viewer.locator("#viewerContainer").click();
  await page.keyboard.press(`${key}+Shift+n`);
  await expect.poll(() => viewer.evaluate(() => window.PDFViewerApplication.pagesCount)).toBe(2);
  await page.keyboard.press(`${key}+w`);
  await expect(page.locator(".snackbar .text")).toHaveText("“Untitled.pdf” is saved only in PDFLion.");
  const [record] = await readLibrary(page);
  expect(record).toMatchObject({ name: "Untitled.pdf", source: "new", exportedRevision: -1 });
  expect(record.revision).toBeGreaterThan(0);
  const home = await homeFrame(page);
  await expect(home.locator(".card .mark.status")).toHaveText("Only in PDFLion");
});
