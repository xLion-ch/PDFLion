/**
 * Home in the web app: its cards, their keys and menu, Rename, Delete with
 * what each document stands to lose, and Share.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { writeLabelled } from "../e2e/pdfs.js";
import {
  TRACEMONKEY,
  commandKey,
  documentFrame,
  drawStroke,
  expect,
  homeFrame,
  openApp,
  openAppExplained,
  openFromHome,
  readLibrary,
  stripTabs,
  stubShare,
  test,
} from "./pdflion.js";

/** @typedef {import("@playwright/test").Page} Page */
/** @typedef {import("@playwright/test").Frame} Frame */

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * Opens PDFs of one page each from Home, then shows Home again.
 *
 * @param {Page} page
 * @param {string} dir
 * @param {string[]} names
 * @returns {Promise<Frame>} Home's frame
 */
async function withDocuments(page, dir, names) {
  await openAppExplained(page);
  const files = names.map((name) => path.join(dir, name));
  for (const file of files) await writeLabelled(file, 1, path.parse(file).name);
  await openFromHome(page, files);
  await documentFrame(page, names.at(-1) ?? "");
  await page.locator("#tabs .tab.home").click();
  return homeFrame(page);
}

/**
 * Opens a card's menu as a long press does.
 *
 * @param {Frame} home
 * @param {string} name the card's document's
 */
async function cardMenu(home, name) {
  await home.locator(".card", { hasText: name }).dispatchEvent("contextmenu");
}

test("cards show the newest first, and opening one again makes it the newest", async ({
  page,
  dir,
}) => {
  const home = await withDocuments(page, dir, ["A.pdf", "B.pdf"]);
  await expect(home.locator(".card .name")).toHaveText(["B.pdf", "A.pdf"]);
  await page.locator("#tabs .tab").nth(1).click();
  await documentFrame(page, "A.pdf");
  // Shown again from its tab, it isn't opened again: it's opened from Home.
  await page.keyboard.press(`${await commandKey(page)}+w`);
  await page.keyboard.press(`${await commandKey(page)}+w`);
  await homeFrame(page);
  await home.locator(".card", { hasText: "A.pdf" }).click();
  await documentFrame(page, "A.pdf");
  await page.locator("#tabs .tab.home").click();
  await expect(home.locator(".card .name")).toHaveText(["A.pdf", "B.pdf"]);
});

test("a card shows its size, and the mark of a document that's open", async ({ page }) => {
  const home = await openApp(page);
  await openFromHome(page, [TRACEMONKEY]);
  await documentFrame(page, PAPER);
  await page.locator("#tabs .tab.home").click();
  const size = (await fs.stat(TRACEMONKEY)).size;
  // In decimal units, as Files gives them: the paper is just over 1 MB.
  expect(size).toBeGreaterThan(1e6);
  expect(size).toBeLessThan(1.05e6);
  await expect(home.locator(".card .folder")).toHaveText("1 MB");
  await expect(home.locator(".card .mark")).toHaveText(["Open"]);
  await page.locator("#tabs .tab").nth(1).click();
  await page.keyboard.press(`${await commandKey(page)}+w`);
  await homeFrame(page);
  await expect(home.locator(".card .mark")).toHaveCount(0);
});

test("the arrow keys move along the cards, and Return opens one", async ({ page, dir }) => {
  const home = await withDocuments(page, dir, ["A.pdf", "B.pdf", "C.pdf"]);
  const cards = home.locator(".card");
  await cards.first().focus();
  await home.locator("body").press("ArrowRight");
  await expect(cards.nth(1)).toBeFocused();
  await home.locator("body").press("End");
  await expect(cards.nth(2)).toBeFocused();
  await home.locator("body").press("Home");
  await expect(cards.nth(0)).toBeFocused();
  // Only the focused card is in the tab order.
  expect(await cards.evaluateAll((all) => all.map((card) => /** @type {HTMLElement} */ (card).tabIndex))).toEqual([
    0, -1, -1,
  ]);
  await home.locator("body").press("ArrowRight");
  await home.locator("body").press("Enter");
  await expect.poll(async () => (await stripTabs(page)).find((tab) => tab.active)?.name).toBe("B.pdf");
});

test("Delete on a card asks first, and Cancel keeps the document", async ({ page, dir }) => {
  const home = await withDocuments(page, dir, ["A.pdf", "B.pdf"]);
  await home.locator(".card", { hasText: "B.pdf" }).focus();
  await home.locator("body").press("Delete");
  await expect(page.locator("dialog .message")).toHaveText("Delete “B.pdf” from PDFLion?");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(home.locator(".card")).toHaveCount(2);

  // Backspace does the same, and the keys go on to the next card.
  await home.locator(".card", { hasText: "B.pdf" }).focus();
  await home.locator("body").press("Backspace");
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(home.locator(".card .name")).toHaveText(["A.pdf"]);
  expect((await readLibrary(page)).map((record) => record.name)).toEqual(["A.pdf"]);
  // B.pdf's tab closed with it.
  expect((await stripTabs(page)).map((tab) => tab.name)).toEqual(["Home", "A.pdf"]);
});

test("Delete's prompt says what's lost: nothing, the changes, or the document", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  const detail = page.locator("dialog .detail");
  const cancel = () => page.getByRole("button", { name: "Cancel" }).click();

  // As it came from Files.
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(detail).toHaveText("The file in Files stays as it is.");
  await cancel();

  // Changed in PDFLion since.
  await page.locator("#tabs .tab").nth(1).click();
  await drawStroke(page, viewer);
  await page.keyboard.press(`${await commandKey(page)}+s`);
  await expect.poll(async () => (await readLibrary(page))[0].revision).toBe(1);
  await page.locator("#tabs .tab.home").click();
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(detail).toHaveText(
    "The changes you made in PDFLion are lost. The file in Files stays as it was.",
  );
  await cancel();

  // Made in PDFLion, and never in Files.
  await home.locator(".new:visible").first().click();
  await documentFrame(page, "Untitled.pdf");
  await page.locator("#tabs .tab.home").click();
  await cardMenu(home, "Untitled.pdf");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(detail).toHaveText("It isn’t in Files, so it’s gone for good.");
  await cancel();
  expect(await readLibrary(page)).toHaveLength(2);
});

test("Rename keeps .pdf, and an unchanged or empty name or Cancel changes nothing", async ({
  page,
  dir,
}) => {
  const home = await withDocuments(page, dir, ["Report.pdf"]);
  const field = page.locator("dialog .field");
  const rename = async (/** @type {string} */ value, /** @type {string} */ button = "Rename") => {
    await cardMenu(home, ".pdf");
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    await field.fill(value);
    await page.getByRole("button", { name: button }).click();
    await expect(page.locator("dialog")).toHaveCount(0);
  };

  // The name is selected without its extension, as Files does.
  await cardMenu(home, "Report.pdf");
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  expect(await field.evaluate((input) => [input.selectionStart, input.selectionEnd])).toEqual([0, 6]);
  await page.getByRole("button", { name: "Cancel" }).click();

  await rename("Annual Report");
  await expect(home.locator(".card .name")).toHaveText("Annual Report.pdf");
  await rename("   ");
  await expect(home.locator(".card .name")).toHaveText("Annual Report.pdf");
  await rename("Ignored", "Cancel");
  await expect(home.locator(".card .name")).toHaveText("Annual Report.pdf");
  // Upper-case .PDF counts as the extension.
  await rename("SHOUT.PDF");
  await expect(home.locator(".card .name")).toHaveText("SHOUT.PDF");
  expect((await readLibrary(page))[0].name).toBe("SHOUT.PDF");
});

test("Return in Rename's field renames, as its default button does", async ({ page, dir }) => {
  const home = await withDocuments(page, dir, ["Report.pdf"]);
  await cardMenu(home, "Report.pdf");
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.locator("dialog .field").fill("Typed");
  await page.locator("dialog .field").press("Enter");
  await expect(home.locator(".card .name")).toHaveText("Typed.pdf");
  // The tab, and the window's title while it shows.
  await page.locator("#tabs .tab").nth(1).click();
  await expect(page).toHaveTitle("Typed.pdf – PDFLion");
});

test("a completed Share from Home puts the document back in Files", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  await drawStroke(page, viewer);
  await page.keyboard.press(`${await commandKey(page)}+s`);
  await expect(viewer.locator("#pdflionSaveStatus")).toHaveText("Not in Files");
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  await expect(home.locator(".card .mark.status")).toHaveText("Not in Files");

  // A cancelled share changes nothing.
  await stubShare(page, "cancel");
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Share…" }).click();
  await expect.poll(() => page.evaluate(() => window.shareCalls)).toBe(1);
  await expect(home.locator(".card .mark.status")).toHaveText("Not in Files");
  expect((await readLibrary(page))[0].exportedRevision).toBe(0);

  await stubShare(page, "share");
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Share…" }).click();
  await expect.poll(() => page.evaluate(() => window.shared)).toEqual([
    { name: PAPER, size: (await readLibrary(page))[0].size, type: "application/pdf" },
  ]);
  await expect(home.locator(".card .mark.status")).toHaveCount(0);
  expect((await readLibrary(page))[0]).toMatchObject({ revision: 1, exportedRevision: 1 });
  await page.locator("#tabs .tab").nth(1).click();
  await expect(viewer.locator("#pdflionSaveStatus")).toBeHidden();
});

test("where files can't be shared, Share downloads the document", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  await documentFrame(page, PAPER);
  await page.evaluate(() => {
    navigator.canShare = () => false;
  });
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  const download = page.waitForEvent("download");
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Share…" }).click();
  expect((await download).suggestedFilename()).toBe(PAPER);
});

test("a share the browser refuses for want of a tap asks for another", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  await documentFrame(page, PAPER);
  await page.evaluate(() => {
    window.shareCalls = 0;
    navigator.canShare = () => true;
    navigator.share = async () => {
      window.shareCalls++;
      if (window.shareCalls === 1) throw new DOMException("No activation", "NotAllowedError");
    };
  });
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Share…" }).click();
  await expect(page.locator("dialog .message")).toHaveText(`“${PAPER}” is ready to share.`);
  await page.locator("dialog").getByRole("button", { name: "Share…" }).click();
  await expect.poll(() => page.evaluate(() => window.shareCalls)).toBe(2);
});

test("a share that fails otherwise says so", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  await documentFrame(page, PAPER);
  await page.evaluate(() => {
    navigator.canShare = () => true;
    navigator.share = async () => {
      throw new TypeError("The share sheet broke");
    };
  });
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  await cardMenu(home, PAPER);
  await page.getByRole("menuitem", { name: "Share…" }).click();
  await expect(page.locator("dialog .message")).toHaveText(`“${PAPER}” couldn’t be shared.`);
  await expect(page.locator("dialog .detail")).toHaveText("The share sheet broke");
});

test("Home's card menu has Open, Share…, Rename… and Delete…, and Open opens it", async ({
  page,
  dir,
}) => {
  const home = await withDocuments(page, dir, ["A.pdf"]);
  await page.locator("#tabs .tab").nth(1).click();
  await page.keyboard.press(`${await commandKey(page)}+w`);
  await homeFrame(page);
  await cardMenu(home, "A.pdf");
  await expect(page.locator(".menu [role=menuitem]")).toHaveText(["Open", "Share…", "Rename…", "Delete…"]);
  await page.getByRole("menuitem", { name: "Open" }).click();
  await documentFrame(page, "A.pdf");
});
