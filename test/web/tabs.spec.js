/**
 * The tab strip in the web app: closing, moving between and reordering tabs,
 * their menus, and which frames show.
 */
import path from "node:path";
import { writeLabelled } from "../e2e/pdfs.js";
import {
  TRACEMONKEY,
  commandKey,
  documentFrame,
  expect,
  homeFrame,
  openApp,
  openAppExplained,
  openFromHome,
  pickFiles,
  readSession,
  stripTabs,
  test,
} from "./pdflion.js";

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * Writes PDFs of one page each, named as given, into a folder.
 *
 * @param {string} dir
 * @param {string[]} names
 * @returns {Promise<string[]>} their paths
 */
async function writeDocuments(dir, names) {
  const files = names.map((name) => path.join(dir, name));
  for (const [index, file] of files.entries()) await writeLabelled(file, index + 1, path.parse(file).name);
  return files;
}

/** @param {import("@playwright/test").Page} page */
const tabNames = async (page) => (await stripTabs(page)).map((tab) => tab.name);

/** @param {import("@playwright/test").Page} page */
const activeName = async (page) => (await stripTabs(page)).find((tab) => tab.active)?.name;

test("a tab's close button closes it, and the tab before it shows", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf", "C.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "C.pdf");
  await page.locator("#tabs .tab").nth(2).click();
  await documentFrame(page, "B.pdf");

  await page.locator("#tabs .tab.active .close").click();
  await expect.poll(() => tabNames(page)).toEqual(["Home", "A.pdf", "C.pdf"]);
  expect(await activeName(page)).not.toBe("B.pdf");
  // Home's tab shows no close button to press.
  await expect(page.locator("#tabs .tab.home .close")).toBeHidden();
});

test("the middle button closes a document's tab, but not Home's", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "A.pdf");
  await page.locator("#tabs .tab.home").click({ button: "middle" });
  await page.locator("#tabs .tab").nth(1).click({ button: "middle" });
  await expect.poll(() => tabNames(page)).toEqual(["Home"]);
});

test("⌃Tab and ⌃⇧Tab go round the tabs, Home included", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  const viewer = await documentFrame(page, "B.pdf");
  await viewer.locator("#viewerContainer").click();

  // From the last, to Home, and on.
  await page.keyboard.press("Control+Tab");
  await expect.poll(() => activeName(page)).toBe("Home");
  await page.keyboard.press("Control+Tab");
  await expect.poll(() => activeName(page)).toBe("A.pdf");
  await page.keyboard.press("Control+Shift+Tab");
  await expect.poll(() => activeName(page)).toBe("Home");
  await page.keyboard.press("Control+Shift+Tab");
  await expect.poll(() => activeName(page)).toBe("B.pdf");
});

test("the arrow keys, Home and End move along the strip", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "B.pdf");
  await page.locator("#tabs .tab.active").focus();

  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => activeName(page)).toBe("A.pdf");
  await page.keyboard.press("Home");
  await expect.poll(() => activeName(page)).toBe("Home");
  // Round from the first to the last.
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => activeName(page)).toBe("B.pdf");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => activeName(page)).toBe("Home");
  await page.keyboard.press("End");
  await expect.poll(() => activeName(page)).toBe("B.pdf");
});

test("only the active tab's frame shows, and the others are inert", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "B.pdf");
  const frames = await page.locator("#frames > .page").evaluateAll((elements) =>
    elements.map((frame) => ({
      src: frame.getAttribute("src") ?? "",
      active: frame.classList.contains("active"),
      inert: /** @type {HTMLElement} */ (frame).inert,
      shown: frame.getBoundingClientRect().width > 0 && getComputedStyle(frame).visibility !== "hidden" && getComputedStyle(frame).display !== "none",
    })),
  );
  expect(frames).toHaveLength(3);
  for (const frame of frames) {
    const isB = decodeURIComponent(frame.src).endsWith("/B.pdf");
    expect(frame, frame.src).toMatchObject({ active: isB, inert: !isB, shown: isB });
  }
});

test("the window's title follows the active tab", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf"]);
  await openApp(page);
  await expect(page).toHaveTitle("PDFLion");
  await openFromHome(page, files);
  await documentFrame(page, "B.pdf");
  await expect(page).toHaveTitle("B.pdf – PDFLion");
  await page.locator("#tabs .tab").nth(1).click();
  await expect(page).toHaveTitle("A.pdf – PDFLion");
  await page.locator("#tabs .tab.home").click();
  await expect(page).toHaveTitle("PDFLion");
});

test("a document opened from a document goes after it, and from Home at the end", async ({
  page,
  dir,
}) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf", "C.pdf", "D.pdf"]);
  await openApp(page);
  await openFromHome(page, files.slice(0, 2));
  await documentFrame(page, "B.pdf");
  await page.locator("#tabs .tab").nth(1).click();
  const a = await documentFrame(page, "A.pdf");

  // The viewer's own Open…, in its ⋮ menu.
  await a.locator("#secondaryToolbarToggleButton").click();
  await pickFiles(page, a.locator("#pdflionSecondaryOpen"), [files[2]]);
  await documentFrame(page, "C.pdf");
  await expect.poll(() => tabNames(page)).toEqual(["Home", "A.pdf", "C.pdf", "B.pdf"]);

  await page.locator("#tabs .tab.home").click();
  await openFromHome(page, [files[3]]);
  await documentFrame(page, "D.pdf");
  await expect.poll(() => tabNames(page)).toEqual(["Home", "A.pdf", "C.pdf", "B.pdf", "D.pdf"]);
});

test("a card whose document is open shows its tab rather than opening another", async ({
  page,
  dir,
}) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "B.pdf");
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  await expect(home.locator(".card .mark", { hasText: "Open" })).toHaveCount(2);
  await home.locator(".card", { hasText: "A.pdf" }).click();
  await expect.poll(() => activeName(page)).toBe("A.pdf");
  expect(await tabNames(page)).toEqual(["Home", "A.pdf", "B.pdf"]);
});

/**
 * Opens a tab's menu as a long press does, with a contextmenu event of the
 * page's own: a right click's is dismissed in WebKit (see below).
 *
 * @param {import("@playwright/test").Page} page
 * @param {number} index the tab's
 */
async function openTabMenu(page, index) {
  await page.locator("#tabs .tab").nth(index).dispatchEvent("contextmenu", { button: 2 });
  await page.locator(".menu:popover-open").waitFor();
}

test("a right click on a tab keeps its menu open, and a press outside closes it", async ({
  page,
  dir,
}) => {
  // WebKit would dismiss an auto popover at the mouseup after the
  // contextmenu event, since the strip and the menu are in the same document.
  await openApp(page);
  await openFromHome(page, await writeDocuments(dir, ["A.pdf"]));
  await documentFrame(page, "A.pdf");
  await page.locator("#tabs .tab").nth(1).click({ button: "right" });
  await page.waitForTimeout(300);
  await expect(page.locator(".menu:popover-open")).toHaveCount(1);
  await expect(page.locator(".menu [role=menuitem]")).toHaveText(["Close Tab", "Close Other Tabs", "Share…"]);
  // Another right click opens the other tab's menu in its place.
  await page.locator("#tabs .tab.home").click({ button: "right" });
  await page.waitForTimeout(300);
  await expect(page.locator(".menu")).toHaveCount(1);
  await expect(page.locator(".menu [role=menuitem]")).toHaveText(["Close Other Tabs"]);
  // A press on the strip outside the menu, at its right end, closes it.
  const strip = /** @type {{ y: number, height: number }} */ (await page.locator("#tabs").boundingBox());
  await page.mouse.click(/** @type {{ width: number }} */ (page.viewportSize()).width - 8, strip.y + strip.height / 2);
  await expect(page.locator(".menu")).toHaveCount(0);
  // An item chosen with a right click's menu works.
  await page.locator("#tabs .tab").nth(1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Close Tab" }).click();
  await expect.poll(() => tabNames(page)).toEqual(["Home"]);
});

test("a document's tab menu closes it, the others, or shares it", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf", "C.pdf"]);
  await openAppExplained(page);
  await openFromHome(page, files);
  await documentFrame(page, "C.pdf");

  await openTabMenu(page, 2);
  await expect(page.locator(".menu [role=menuitem]")).toHaveText(["Close Tab", "Close Other Tabs", "Share…"]);
  await page.getByRole("menuitem", { name: "Close Other Tabs" }).click();
  // Home stays, as it always does.
  await expect.poll(() => tabNames(page)).toEqual(["Home", "B.pdf"]);

  await openTabMenu(page, 1);
  await page.getByRole("menuitem", { name: "Close Tab" }).click();
  await expect.poll(() => tabNames(page)).toEqual(["Home"]);
});

test("Home's tab menu only closes the documents, and is disabled without any", async ({
  page,
  dir,
}) => {
  await openApp(page);
  // The keys in the strip, as after a press on the tab, for Esc.
  await page.locator("#tabs .tab.home").focus();
  await openTabMenu(page, 0);
  await expect(page.locator(".menu [role=menuitem]")).toHaveText(["Close Other Tabs"]);
  await expect(page.getByRole("menuitem", { name: "Close Other Tabs" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu:popover-open")).toHaveCount(0);

  await openFromHome(page, await writeDocuments(dir, ["A.pdf", "B.pdf"]));
  await documentFrame(page, "B.pdf");
  await openTabMenu(page, 0);
  await page.getByRole("menuitem", { name: "Close Other Tabs" }).click();
  await expect.poll(() => tabNames(page)).toEqual(["Home"]);
  await homeFrame(page);
});

test("a menu's arrow keys move between its items, and Escape closes it", async ({ page, dir }) => {
  await openApp(page);
  await openFromHome(page, await writeDocuments(dir, ["A.pdf"]));
  await documentFrame(page, "A.pdf");
  await openTabMenu(page, 1);
  const items = page.locator(".menu [role=menuitem]");
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // Close Other Tabs is disabled, with no other document, so it's skipped.
  await expect(items.nth(2)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.nth(2)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);
  expect(await tabNames(page)).toEqual(["Home", "A.pdf"]);
});

/**
 * Drags a tab in the strip to before another, as HTML5 drag and drop does,
 * with the strip's own events.
 *
 * @param {import("@playwright/test").Page} page
 * @param {number} from the tab's index
 * @param {number} to the index of the tab it's dropped on the left half of
 */
function dragTab(page, from, to) {
  return page.evaluate(
    ({ from, to }) => {
      const tabs = [...document.querySelectorAll("#tabs .tab")];
      const dataTransfer = new DataTransfer();
      const target = tabs[to].getBoundingClientRect();
      const at = { clientX: target.left + 2, clientY: target.top + target.height / 2 };
      const fire = (/** @type {Element} */ element, /** @type {string} */ type) =>
        element.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, ...at }),
        );
      fire(tabs[from], "dragstart");
      fire(tabs[to], "dragover");
      fire(tabs[to], "drop");
      fire(tabs[from], "dragend");
    },
    { from, to },
  );
}

test("dragging a tab reorders the strip, but nothing goes before Home", async ({ page, dir }) => {
  const files = await writeDocuments(dir, ["A.pdf", "B.pdf", "C.pdf"]);
  await openApp(page);
  await openFromHome(page, files);
  await documentFrame(page, "C.pdf");

  await dragTab(page, 3, 1);
  await expect.poll(() => tabNames(page)).toEqual(["Home", "C.pdf", "A.pdf", "B.pdf"]);
  // Onto Home goes after it.
  await dragTab(page, 3, 0);
  await expect.poll(() => tabNames(page)).toEqual(["Home", "B.pdf", "C.pdf", "A.pdf"]);
  // Home itself doesn't drag.
  await dragTab(page, 0, 2);
  await expect.poll(() => tabNames(page)).toEqual(["Home", "B.pdf", "C.pdf", "A.pdf"]);

  // The session keeps the order.
  await expect
    .poll(async () => (await readSession(page))?.tabs.map((/** @type {any} */ tab) => tab.kind))
    .toEqual(["home", "document", "document", "document"]);
  await page.reload();
  await expect.poll(() => tabNames(page)).toEqual(["Home", "B.pdf", "C.pdf", "A.pdf"]);
});

test("⌘W in the strip closes the active tab, and ⇧⌘H shows Home from there", async ({
  page,
  dir,
}) => {
  await openApp(page);
  await openFromHome(page, await writeDocuments(dir, ["A.pdf", "B.pdf"]));
  await documentFrame(page, "B.pdf");
  const key = await commandKey(page);
  await page.locator("#tabs .tab.active").focus();
  await page.keyboard.press(`${key}+w`);
  await expect.poll(() => tabNames(page)).toEqual(["Home", "A.pdf"]);
  await page.locator("#tabs .tab").nth(1).focus();
  await page.keyboard.press(`${key}+Shift+h`);
  await expect.poll(() => activeName(page)).toBe("Home");
});

test("⌘O in the strip opens a file picker, whose document opens as a tab", async ({
  page,
}) => {
  await openApp(page);
  await page.locator("#tabs .tab.home").focus();
  // ⌘O in the strip opens the shell's own picker.
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press(`${await commandKey(page)}+o`);
  await (await chooser).setFiles([TRACEMONKEY]);
  await documentFrame(page, PAPER);
  expect(await tabNames(page)).toEqual(["Home", PAPER]);
});
