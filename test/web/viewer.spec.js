/**
 * The viewer in the web app: the zoom button, page changes and what they
 * save, Undo and Redo, documents locked against page changes, and the tool
 * settings that every tab shares.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { writeLabelled, writeProtected } from "../e2e/pdfs.js";
import {
  TRACEMONKEY,
  commandKey,
  documentFrame,
  drawStroke,
  expect,
  homeFrame,
  openAppExplained,
  openFromHome,
  readLibrary,
  storedBytes,
  test,
} from "./pdflion.js";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Frame} Frame */

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * @param {Page} page
 * @param {string} [file]
 * @returns {Promise<Frame>} the document's viewer
 */
async function openDocument(page, file = TRACEMONKEY) {
  await openAppExplained(page);
  await openFromHome(page, [file]);
  return documentFrame(page, path.basename(file));
}

/**
 * @param {Page} page
 * @returns {Promise<PDFDocument>} the newest document as the library stored it
 */
async function storedDocument(page) {
  const [record] = await readLibrary(page);
  return PDFDocument.load(await storedBytes(page, record.id), { ignoreEncryption: true });
}

/** @param {Frame} viewer */
const pdfDrawings = (viewer) =>
  viewer.evaluate(
    () =>
      [...window.PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0)].filter(
        (editor) => editor.editorType === "ink",
      ).length,
  );

test("the zoom button's menu picks a named zoom, and shows its percentage otherwise", async ({
  page,
}) => {
  const viewer = await openDocument(page);
  const button = viewer.locator("#pdflionZoomButton");
  await expect(viewer.locator("#scaleSelectContainer")).toBeHidden();
  await button.click();
  const menu = viewer.locator("#pdflionZoomMenu");
  await expect(menu).toBeVisible();
  // Its choices are pdf.js's own, the one chosen checked.
  const values = await menu.locator("[role=menuitemradio]").evaluateAll((items) =>
    items.map((item) => item.getAttribute("data-zoom")),
  );
  expect(values).toEqual(expect.arrayContaining(["auto", "page-actual", "page-fit", "page-width", "1", "2"]));
  await expect(menu.locator("[aria-checked=true]")).toHaveCount(1);

  await menu.locator('[data-zoom="page-width"]').click();
  await expect(menu).toBeHidden();
  await expect(button).toHaveAttribute("data-zoom", "page-width");
  expect(await viewer.evaluate(() => window.PDFViewerApplication.pdfViewer.currentScaleValue)).toBe("page-width");

  await button.click();
  await menu.locator('[data-zoom="2"]').click();
  await expect(button).not.toHaveAttribute("data-zoom");
  await expect(button).toHaveText("200%");
  await expect(button).toHaveClass(/pdflionZoomPercent/);

  // A zoom by key shows too.
  await viewer.locator("#viewerContainer").click();
  await page.keyboard.press(`${await commandKey(page)}+Minus`);
  await expect(button).not.toHaveText("200%");
  await expect(button).toHaveText(/^\d+%$/);
});

test("Escape closes the zoom menu without changing the zoom", async ({ page }) => {
  const viewer = await openDocument(page);
  const scale = await viewer.evaluate(() => window.PDFViewerApplication.pdfViewer.currentScale);
  await viewer.locator("#pdflionZoomButton").click();
  await expect(viewer.locator("#pdflionZoomMenu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer.locator("#pdflionZoomMenu")).toBeHidden();
  expect(await viewer.evaluate(() => window.PDFViewerApplication.pdfViewer.currentScale)).toBe(scale);
});

test("an inserted page saves by itself, as an update appended to the file", async ({ page }) => {
  const viewer = await openDocument(page);
  await viewer.locator("#viewerContainer").click();
  await page.keyboard.press(`${await commandKey(page)}+Shift+n`);
  await expect.poll(() => viewer.evaluate(() => window.PDFViewerApplication.pagesCount)).toBe(15);
  await expect.poll(async () => (await readLibrary(page))[0].revision, { timeout: 15_000 }).toBe(1);
  const original = await fs.readFile(TRACEMONKEY);
  const [record] = await readLibrary(page);
  const stored = await storedBytes(page, record.id);
  // The original bytes stay as they were, before the update.
  expect(stored.subarray(0, original.length).equals(original)).toBe(true);
  expect((await PDFDocument.load(stored)).getPageCount()).toBe(15);
});

test("Rotate Pages in the overview turns the current page, and saves it", async ({ page }) => {
  const viewer = await openDocument(page);
  await viewer.locator("#pdflionPageOverview").click();
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionPageOverview/);
  const right = viewer.locator("#pdflionRotatePagesRight");
  await expect(right).toBeVisible();
  await right.click();
  await expect.poll(async () => (await readLibrary(page))[0].revision, { timeout: 15_000 }).toBe(1);
  let stored = await storedDocument(page);
  expect(stored.getPage(0).getRotation().angle).toBe(90);
  expect(stored.getPage(1).getRotation().angle).toBe(0);

  // Left twice is 270, not -90.
  await viewer.locator("#pdflionRotatePagesLeft").click();
  await expect.poll(async () => (await readLibrary(page))[0].revision, { timeout: 15_000 }).toBe(2);
  await viewer.locator("#pdflionRotatePagesLeft").click();
  await expect.poll(async () => (await readLibrary(page))[0].revision, { timeout: 15_000 }).toBe(3);
  stored = await storedDocument(page);
  expect(stored.getPage(0).getRotation().angle).toBe(270);
});

test("a click on a page in the overview selects it, and a double click opens it", async ({ page }) => {
  const viewer = await openDocument(page);
  await viewer.locator("#pdflionPageOverview").click();
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionPageOverview/);
  const thumbnail = viewer.locator('#thumbnailsView .thumbnail[page-number="3"] > .thumbnailImageContainer');
  await thumbnail.scrollIntoViewIfNeeded();
  await thumbnail.click();
  await expect(viewer.locator('#thumbnailsView .thumbnail[page-number="3"] > input')).toBeChecked();
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionPageOverview/);
  await thumbnail.dblclick();
  await expect(viewer.locator("#outerContainer")).not.toHaveClass(/pdflionPageOverview/);
  await expect.poll(() => viewer.evaluate(() => window.PDFViewerApplication.page)).toBe(3);
});

test("the toolbar's Undo and Redo take back a stroke and bring it back", async ({ page }) => {
  const viewer = await openDocument(page);
  await drawStroke(page, viewer);
  // Pencil's drawing ends a task after the stroke.
  await expect.poll(() => pdfDrawings(viewer)).toBe(1);
  await viewer.locator("#pdflionUndo").click();
  await expect.poll(() => pdfDrawings(viewer)).toBe(0);
  await viewer.locator("#pdflionRedo").click();
  await expect.poll(() => pdfDrawings(viewer)).toBe(1);
});

test("a stroke undone before the save isn't stored", async ({ page }) => {
  const viewer = await openDocument(page);
  await drawStroke(page, viewer);
  await expect.poll(() => pdfDrawings(viewer)).toBe(1);
  await viewer.locator("#pdflionUndo").click();
  await expect.poll(() => pdfDrawings(viewer)).toBe(0);
  await page.keyboard.press(`${await commandKey(page)}+s`);
  // Whether it stored a revision or not, no ink is in it.
  await page.waitForTimeout(500);
  const [record] = await readLibrary(page);
  const stored = await storedBytes(page, record.id);
  expect(stored.subarray(-4096).toString("latin1")).not.toMatch(/\/Subtype \/Ink/);
});

test("a document with a password is locked against page changes", async ({ page, dir }) => {
  const file = path.join(dir, "Locked.pdf");
  await writeProtected(file, 3);
  const viewer = await openDocument(page, file);
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionPagesLocked/);
  await viewer.locator("#pdflionPageOverview").click();
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionPageOverview/);
  // The overview's Rotate and Insert Page, and pdf.js's Add file.
  await expect(viewer.locator("#pdflionRotatePagesRight")).toBeHidden();
  await expect(viewer.locator("#pdflionPageTools")).toBeHidden();
  await expect(viewer.locator("#viewsManagerAddFileButton")).toBeHidden();
  // ⇧⌘N inserts nothing, and saves nothing.
  await viewer.locator("#pdflionPageOverview").click();
  await expect(viewer.locator("#outerContainer")).not.toHaveClass(/pdflionPageOverview/);
  await viewer.locator("#viewerContainer").click();
  await page.keyboard.press(`${await commandKey(page)}+Shift+n`);
  await page.waitForTimeout(1000);
  expect(await viewer.evaluate(() => window.PDFViewerApplication.pagesCount)).toBe(3);
  expect((await readLibrary(page))[0].revision).toBe(0);
});

test("the eraser's ⇧⌘E turns it on, and again turns it off", async ({ page }) => {
  const viewer = await openDocument(page);
  const eraser = viewer.locator("#pdflionEditorEraserButton");
  await viewer.locator("#viewerContainer").click();
  const key = await commandKey(page);
  await page.keyboard.press(`${key}+Shift+e`);
  await expect(eraser).toHaveClass(/toggled/);
  await expect(viewer.locator("#outerContainer")).toHaveClass(/pdflionErasing/);
  await page.keyboard.press(`${key}+Shift+e`);
  await expect(eraser).not.toHaveClass(/toggled/);
});

test("pen-only drawing in the ⋮ menu is the same in every tab and in Home's menu", async ({
  page,
  dir,
}) => {
  const other = path.join(dir, "Other.pdf");
  await writeLabelled(other, 1);
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY, other]);
  const second = await documentFrame(page, "Other.pdf");
  await page.locator("#tabs .tab").nth(1).click();
  const first = await documentFrame(page, PAPER);

  await first.locator("#secondaryToolbarToggleButton").click();
  const item = first.locator("#pdflionSecondaryPenOnly");
  await expect(item).toHaveAttribute("aria-checked", "false");
  await item.click();
  await expect(first.locator("#outerContainer")).toHaveClass(/pdflionPenOnly/);
  await expect(second.locator("#outerContainer")).toHaveClass(/pdflionPenOnly/);
  await expect(second.locator("#pdflionSecondaryPenOnly")).toHaveAttribute("aria-checked", "true");

  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  await home.locator("#info").click();
  const homeItem = page.getByRole("menuitemcheckbox", { name: "Draw Only with a Pen" });
  await expect(homeItem).toHaveAttribute("aria-checked", "true");
  await homeItem.click();
  await expect(first.locator("#outerContainer")).not.toHaveClass(/pdflionPenOnly/);
  await expect(second.locator("#outerContainer")).not.toHaveClass(/pdflionPenOnly/);
});

test("a favourite saved in one tab shows in the others, and after a reload", async ({ page, dir }) => {
  const other = path.join(dir, "Other.pdf");
  await writeLabelled(other, 1);
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY, other]);
  const second = await documentFrame(page, "Other.pdf");
  await page.locator("#tabs .tab").nth(1).click();
  const first = await documentFrame(page, PAPER);

  await first.locator("#editorInkButton").click();
  await first.locator("#pdflionSaveInkFavourite").click();
  await expect(first.locator("#pdflionFavourites > .pdflionFavourite")).toHaveCount(1);
  await expect(second.locator("#pdflionFavourites > .pdflionFavourite")).toHaveCount(1);

  await page.reload();
  const restored = await documentFrame(page, PAPER);
  await expect(restored.locator("#pdflionFavourites > .pdflionFavourite")).toHaveCount(1);

  // Remove Favourite, in its menu, removes it from every tab.
  await restored.locator("#pdflionFavourites > .pdflionFavourite").dispatchEvent("contextmenu");
  await page.getByRole("menuitem", { name: "Remove Favourite" }).click();
  await expect(restored.locator("#pdflionFavourites > .pdflionFavourite")).toHaveCount(0);
});

test("the eraser's size is the same in every tab", async ({ page, dir }) => {
  const other = path.join(dir, "Other.pdf");
  await writeLabelled(other, 1);
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY, other]);
  const second = await documentFrame(page, "Other.pdf");
  await page.locator("#tabs .tab").nth(1).click();
  const first = await documentFrame(page, PAPER);

  await first.locator("#pdflionEditorEraserButton").click();
  const size = first.locator("#pdflionEraserSize");
  await expect(size).toBeVisible();
  const max = Number(await size.getAttribute("max"));
  await size.fill(String(max));
  await size.dispatchEvent("change");
  await expect(second.locator("#pdflionEraserSize")).toHaveValue(String(max));
});

test("Share in the ⋮ menu shares the document as the tab has it", async ({ page }) => {
  const viewer = await openDocument(page);
  await page.evaluate(() => {
    window.shared = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => {
      for (const file of files) window.shared.push({ name: file.name, type: file.type });
    };
  });
  await viewer.locator("#secondaryToolbarToggleButton").click();
  await viewer.locator("#pdflionSecondaryShare").click();
  await expect.poll(() => page.evaluate(() => window.shared)).toEqual([
    { name: PAPER, type: "application/pdf" },
  ]);
});

test("Action Log… in the ⋮ menu shows the document's last actions, and copies them", async ({ page }) => {
  const viewer = await openDocument(page);
  await page.evaluate(() => {
    window.copied = [];
    Clipboard.prototype.writeText = async (text) => {
      window.copied.push(text);
    };
  });
  await viewer.locator("#secondaryToolbarToggleButton").click();
  await viewer.locator("#pdflionSecondaryActionLog").click();
  const dialog = page.locator("dialog.dialog");
  await expect(dialog.locator(".message")).toHaveText(`The last actions in the document “${PAPER}”`);
  const log = dialog.locator("pre.detail.log");
  await expect(log).toContainText(/^PDFLion \S+ \(web app\), pdf\.js \S+\nBrowser: /);
  await expect(log).toContainText("Opened: 14 pages");
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(dialog).toBeHidden();
  const copied = await page.evaluate(() => window.copied);
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain("Last ");
  expect(copied[0]).not.toContain(PAPER);
});

test("the ⋮ menu's page colours show the pages sepia or dark, and stay after a relaunch", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, "compressed.tracemonkey-pldi-09.pdf");
  await frame.locator("#secondaryToolbarToggleButton").click();
  await frame.locator("#pdflionSecondaryPageColorsSepia").click();
  await expect(frame.locator("#outerContainer")).toHaveClass(/\bpdflionSepia\b/);
  await expect
    .poll(() =>
      frame.evaluate(() => {
        const canvas = document.querySelector('.page[data-page-number="1"] .canvasWrapper > canvas');
        return canvas ? getComputedStyle(canvas).filter : null;
      }),
    )
    .toContain("sepia");

  // Once the shell has stored it.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const opening = indexedDB.open("pdflion");
            opening.onsuccess = () => {
              const reading = opening.result.transaction("settings").objectStore("settings").get("toolSettings");
              reading.onsuccess = () => {
                resolve(reading.result?.pageColors ?? null);
                opening.result.close();
              };
            };
          }),
      ),
    )
    .toBe("sepia");
  await page.reload();
  const restored = await documentFrame(page, "compressed.tracemonkey-pldi-09.pdf");
  await expect(restored.locator("#outerContainer")).toHaveClass(/\bpdflionSepia\b/);
  await expect(restored.locator("#pdflionSecondaryPageColorsSepia")).toHaveAttribute("aria-checked", "true");
});
