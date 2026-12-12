/**
 * The pages' own menu in the web app, which a long press opens, as iPadOS
 * sends no contextmenu event, and whose Paste reads the clipboard.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  TRACEMONKEY,
  documentFrame,
  drawStroke,
  expect,
  openAppExplained,
  openFromHome,
  test,
} from "./pdflion.js";
import { FIRST_PAGE, dispatch, fingerDrag } from "./input.js";

/** @typedef {import("./pdflion.js").Frame} Frame */

const NAME = "compressed.tracemonkey-pldi-09.pdf";

/** A 1 × 1 red PNG. */
const RED_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * @param {Frame} frame
 * @returns {Promise<{ type: string, selected: boolean, middle: number[] }[]>}
 *   the first page's editors, with their middles in the window
 */
const editors = (frame) =>
  frame.evaluate(() => {
    const ui = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager;
    return [...ui.getEditors(0)].map((/** @type {any} */ editor) => {
      const { left, top, width, height } = editor.div.getBoundingClientRect();
      return {
        type: editor.editorType,
        selected: editor.isSelected,
        middle: [left + width / 2, top + height / 2],
      };
    });
  });

/**
 * Has the viewer's clipboard hold a 40 × 20 pixel red PNG, as the system's
 * would. Its read() is stubbed on the prototype, since the test's browsers
 * don't let a page read the system's.
 *
 * @param {Frame} frame
 */
const clipboardWithImage = (frame) =>
  frame.evaluate(async () => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [40, 20];
    const context = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
    context.fillStyle = "red";
    context.fillRect(0, 0, 40, 20);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    Clipboard.prototype.read = async () => [new ClipboardItem({ "image/png": png })];
  });

test("a long press on a page opens its menu, whose Paste puts an image there", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  // Where the select tool presses anything, text too.
  await frame.locator("#pdflionEditorSelectButton").click();
  await clipboardWithImage(frame);

  // Where the long press is, as the menu's event says.
  await frame.evaluate(() => {
    document.addEventListener("contextmenu", ({ clientX, clientY }) => {
      /** @type {any} */ (window).pressedAt = [clientX, clientY];
    });
  });
  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 21 };
  await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.6, 0.6] },
    { ...finger, type: "pointerup", at: [0.6, 0.6], wait: 700 },
  ]);
  const menu = frame.locator("#pdflionPageMenu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Cut",
    "Copy",
    "Paste",
    "Delete",
    "Colour",
    "Line Width",
    "Pen Type",
    "Send to Back",
    "Add Image from File…",
  ]);
  await expect(menu.getByRole("menuitem", { name: "Cut" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Send to Back" })).toBeDisabled();
  const at = await frame.evaluate(() => /** @type {any} */ (window).pressedAt);

  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect(menu).toBeHidden();
  await expect.poll(async () => (await editors(frame)).map(({ type }) => type)).toEqual(["stamp"]);
  // Centred where the menu opened, once loaded, selected in the select tool,
  // where it can be resized.
  await expect
    .poll(async () => {
      const [{ middle }] = await editors(frame);
      return Math.max(Math.abs(middle[0] - at[0]), Math.abs(middle[1] - at[1]));
    })
    .toBeLessThan(3);
  await expect.poll(async () => (await editors(frame))[0].selected).toBe(true);
  await expect(frame.locator("#pdflionEditorSelectButton")).toHaveAttribute("aria-pressed", "true");
});

test("Send to Back in the page's own menu puts the image selected first on its page", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  const [stroke] = await editors(frame);
  await clipboardWithImage(frame);
  const menu = frame.locator("#pdflionPageMenu");
  const below = [stroke.middle[0], stroke.middle[1] + 100];
  await page.mouse.click(...(await inPage(frame, below)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect.poll(async () => (await editors(frame)).find(({ type }) => type === "stamp")?.selected).toBe(true);

  // Not for the drawing.
  await page.mouse.click(...(await inPage(frame, stroke.middle)), { button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Send to Back" })).toBeDisabled();
  await page.keyboard.press("Escape");

  const image = /** @type {any} */ ((await editors(frame)).find(({ type }) => type === "stamp"));
  await page.mouse.click(...(await inPage(frame, image.middle)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Send to Back" }).click();
  // The document reopens, with the image in it, first on the page.
  await expect
    .poll(() =>
      frame.evaluate(async () => {
        const pdfPage = await PDFViewerApplication.pdfDocument?.getPage(1).catch(() => null);
        return pdfPage && (await pdfPage.getAnnotations()).map((/** @type {any} */ { subtype }) => subtype);
      }),
    )
    .toEqual(["Stamp", "Ink"]);
});

test("Add Image from File… in the page's menu opens a file picker in the tap, and adds the image", async ({
  page,
  dir,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await expect(frame.locator("#editorStamp")).toBeHidden();
  await frame.locator("#pdflionEditorSelectButton").click();
  const image = path.join(dir, "red.png");
  await fs.writeFile(image, RED_PNG);

  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 21 };
  await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.4, 0.5] },
    { ...finger, type: "pointerup", at: [0.4, 0.5], wait: 700 },
  ]);
  const choosing = page.waitForEvent("filechooser");
  await frame.locator("#pdflionPageMenu").getByRole("menuitem", { name: "Add Image from File…" }).click();
  await (await choosing).setFiles(image);
  await expect.poll(async () => (await editors(frame)).map(({ type }) => type)).toEqual(["stamp"]);
  await expect.poll(async () => (await editors(frame))[0].selected).toBe(true);
});

test("the page's own menu deletes what the select tool has selected, and Esc closes it", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  const [{ middle }] = await editors(frame);

  // A right click on the drawing selects it.
  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  const menu = frame.locator("#pdflionPageMenu");
  await expect(menu).toBeVisible();
  expect((await editors(frame))[0].selected).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Delete" }).click();
  await expect.poll(async () => (await editors(frame)).length).toBe(0);
});

test("the page's own menu gives a drawing a colour, and makes it a highlight", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  const [{ middle }] = await editors(frame);
  const colour = () =>
    frame.evaluate(() => {
      const ui = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager;
      return [...ui.getEditors(0)].map((/** @type {any} */ editor) => [editor.editorType, String(editor.color).toLowerCase()]);
    });
  const menu = frame.locator("#pdflionPageMenu");

  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  // Its choices open below it, with the drawing's own checked.
  await expect(menu.getByRole("menuitemradio", { name: "Red" })).toBeHidden();
  const colourItem = menu.getByRole("menuitem", { name: "Colour", exact: true });
  await colourItem.click();
  await expect(colourItem).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitemradio", { name: "Black" })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "Red" }).click();
  await expect(menu).toBeHidden();
  await expect.poll(colour).toEqual([["ink", "#d93025"]]);

  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Pen Type" }).click();
  await expect(menu.getByRole("menuitemradio", { name: "Pencil" })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: "Highlighter" }).click();
  await expect.poll(colour).toEqual([["highlight", "#ff4f5f"]]);
  // Still selected, to change again.
  expect((await editors(frame))[0].selected).toBe(true);

  // Other Colour… opens a colour picker in the tap, whose colour it takes.
  await frame.evaluate(() => {
    HTMLInputElement.prototype.showPicker = function () {
      if (navigator.userActivation && !navigator.userActivation.isActive) {
        throw new DOMException("No activation", "NotAllowedError");
      }
      setTimeout(() => {
        this.value = "#123456";
        this.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
  });
  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  await colourItem.click();
  // Highlight's own colours, for a highlight.
  await expect(menu.getByRole("menuitemradio", { name: "Red" })).toHaveAttribute("aria-checked", "true");
  await expect(menu.getByRole("menuitemradio", { name: "Yellow" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Other Colour…" }).click();
  await expect.poll(colour).toEqual([["highlight", "#123456"]]);
});

test("the page's own menu copies a drawing, and its Paste puts it there, though the clipboard shows none of it", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  const [{ middle }] = await editors(frame);
  await page.mouse.click(...(await inPage(frame, middle)), { button: "right" });
  const menu = frame.locator("#pdflionPageMenu");
  await menu.getByRole("menuitem", { name: "Copy" }).click();
  await expect(menu).toBeHidden();

  // The web's clipboard shows pages nothing of pdf.js's own type.
  /** @param {Record<string, string>} contents */
  const clipboardWith = (contents) =>
    frame.evaluate((contents) => {
      const entries = Object.entries(contents).map(([type, text]) => [
        type,
        new Blob([text], { type }),
      ]);
      const items = entries.length ? [new ClipboardItem(Object.fromEntries(entries))] : [];
      Clipboard.prototype.read = async () => items;
    }, contents);
  await clipboardWith({});
  const at = [middle[0], middle[1] + 150];
  await page.mouse.click(...(await inPage(frame, at)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect.poll(async () => (await editors(frame)).length).toBe(2);
  const pasted = (await editors(frame))[1];
  expect(pasted.type).toBe("ink");
  expect(pasted.selected).toBe(true);
  expect(Math.abs(pasted.middle[1] - at[1])).toBeLessThan(3);

  // Text copied since pastes nothing, nor the drawing from before.
  await clipboardWith({ "text/plain": "Copied elsewhere" });
  await page.mouse.click(...(await inPage(frame, [middle[0], middle[1] + 250])), {
    button: "right",
  });
  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect(menu).toBeHidden();
  await frame.waitForTimeout(500);
  expect(await editors(frame)).toHaveLength(2);
});

test("the page's own menu copies drawings and a highlight together, and pastes them as they were to each other", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame, 0.3);
  // Apart in time, or pdf.js takes the second press for a double one.
  await frame.waitForTimeout(600);
  await drawStroke(page, frame, 0.4);
  await frame.locator("#editorHighlightButton").click();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await frame.locator(FIRST_PAGE).boundingBox()
  );
  await page.mouse.move(...(await inPage(frame, [box.x + box.width * 0.2, box.y + 120])));
  await page.mouse.down();
  await page.mouse.move(...(await inPage(frame, [box.x + box.width * 0.7, box.y + 125])), { steps: 10 });
  await page.mouse.up();
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).map(({ type }) => type).sort()).toEqual([
    "highlight",
    "ink",
    "ink",
  ]);
  // The select tool's rectangle around them all.
  await page.mouse.move(...(await inPage(frame, [box.x + 2, box.y + 60])));
  await page.mouse.down();
  await page.mouse.move(...(await inPage(frame, [box.x + box.width * 0.9, box.y + 340])), { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await editors(frame)).every(({ selected }) => selected)).toBe(true);
  const originals = await editors(frame);
  await page.mouse.click(...(await inPage(frame, originals[0].middle)), { button: "right" });
  const menu = frame.locator("#pdflionPageMenu");
  await menu.getByRole("menuitem", { name: "Copy" }).click();

  await frame.evaluate(() => {
    Clipboard.prototype.read = async () => [];
  });
  const at = [box.x + box.width * 0.5, box.y + 450];
  await page.mouse.click(...(await inPage(frame, at)), { button: "right" });
  await menu.getByRole("menuitem", { name: "Paste" }).click();
  await expect.poll(async () => (await editors(frame)).length).toBe(6);
  const pasted = (await editors(frame)).slice(3);
  expect(pasted.map(({ type }) => type)).toEqual(originals.map(({ type }) => type));
  expect(pasted.every(({ selected }) => selected)).toBe(true);
  // Each moved as far as the others.
  const shift = [0, 1].map((axis) => pasted[0].middle[axis] - originals[0].middle[axis]);
  for (const [index, { middle }] of pasted.entries()) {
    for (const axis of [0, 1]) {
      expect(Math.abs(middle[axis] - originals[index].middle[axis] - shift[axis])).toBeLessThan(3);
    }
  }
});

test("the select tool's freeform shape, drawn with a pen, selects what it goes round", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame, 0.3);
  await frame.waitForTimeout(600);
  await drawStroke(page, frame, 0.6);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(2);
  await frame.locator("#pdflionEditorSelectParamsToolbar").getByText("Freeform").click();

  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 31 };
  const loop = [[0.05, 0.22], [0.3, 0.2], [0.48, 0.24], [0.5, 0.4], [0.25, 0.42], [0.04, 0.38]];
  await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at: loop[0] },
    ...loop.slice(1).map((at) => ({ ...pen, type: /** @type {const} */ ("pointermove"), at })),
    { ...pen, type: "pointerup", at: loop.at(-1) },
  ]);
  await expect.poll(async () => (await editors(frame)).map(({ selected }) => selected)).toEqual([true, false]);

  // The shell keeps it, for the other tabs and the next launch.
  await expect
    .poll(() => frame.evaluate(() => window.pdflion.getToolSettings().then((settings) => settings?.select)))
    .toEqual({ mode: "freeform" });
});

test("Insert Page and a paste keep the tool that's on, and a screenshot copies after them", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await frame.evaluate(() => {
    /** @type {any} */ (window).copies = 0;
    Clipboard.prototype.write = async function (/** @type {ClipboardItem[]} */ items) {
      /** @type {any} */ (window).copied = await items[0].getType("image/png");
      /** @type {any} */ (window).copies++;
    };
    Clipboard.prototype.read = async () => [
      new ClipboardItem({ "image/png": /** @type {any} */ (window).copied }),
    ];
  });
  const mode = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode);
  let pages = 14;
  const insertPage = async () => {
    await frame.locator("#pdflionInsertPageButton").click();
    await frame.locator("#pdflionInsertPage-blank").click();
    pages++;
    await expect.poll(() => frame.evaluate(() => PDFViewerApplication.pagesCount)).toBe(pages);
    // Once the reopened document has its tools.
    await expect(frame.locator("#editorInkButton")).toBeEnabled();
    await frame.waitForTimeout(300);
  };
  for (const [button, expected] of /** @type {const} */ ([
    ["#editorInkButton", 15],
    ["#pdflionEditorEraserButton", 15],
    ["#pdflionEditorScreenshotButton", 15],
  ])) {
    await frame.locator(button).click();
    await insertPage();
    expect(await mode(), button).toBe(expected);
    await expect(frame.locator(button), button).toHaveClass(/toggled/);
  }
  await frame.evaluate(() => {
    PDFViewerApplication.page = 1;
  });
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 26 };
  await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at: [0.2, 0.2] },
    { ...pen, type: "pointermove", at: [0.3, 0.25] },
    { ...pen, type: "pointermove", at: [0.4, 0.3] },
    { ...pen, type: "pointerup", at: [0.4, 0.3] },
  ]);
  await expect.poll(() => frame.evaluate(() => /** @type {any} */ (window).copies)).toBe(1);

  // Pasted, the screenshot shows selected in the select tool, which a press
  // on it moves. A drag beside it lets it go, and takes a screenshot again.
  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 27 };
  await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.5, 0.03] },
    { ...finger, type: "pointerup", at: [0.5, 0.03], wait: 700 },
  ]);
  await frame.locator("#pdflionPageMenu").getByRole("menuitem", { name: "Paste" }).click();
  await expect(frame.locator("#pdflionEditorSelectButton")).toHaveClass(/toggled/);
  await expect.poll(async () => (await editors(frame)).map(({ type }) => type)).toEqual(["stamp"]);
  await expect.poll(async () => (await editors(frame))[0].selected).toBe(true);
  await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at: [0.2, 0.5] },
    { ...pen, type: "pointermove", at: [0.3, 0.55] },
    { ...pen, type: "pointermove", at: [0.4, 0.6] },
    { ...pen, type: "pointerup", at: [0.4, 0.6] },
  ]);
  await expect(frame.locator("#pdflionEditorScreenshotButton")).toHaveClass(/toggled/);
  await expect.poll(() => frame.evaluate(() => /** @type {any} */ (window).copies)).toBe(2);
  expect((await editors(frame))[0].selected).toBe(false);
});

/**
 * @param {Frame} frame
 * @param {number[]} point in the frame
 * @returns {Promise<[number, number]>} that point in the page, which
 *   Playwright's mouse takes
 */
async function inPage(frame, [x, y]) {
  const box = await frame.frameElement().then((element) => element.boundingBox());
  if (!box) throw new Error("No frame");
  return [box.x + x, box.y + y];
}

test("the page menu's Paste waits for pdf.js's Stamp mode, not for its next switch of tools", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await clipboardWithImage(frame);
  // A switch of tools that ends meanwhile, and Stamp mode later, as a switch
  // from none comes once the pages in view have rendered again.
  await frame.evaluate(() => {
    // On its prototype, since pdf.js seals the event bus.
    const { eventBus } = PDFViewerApplication;
    const prototype = Object.getPrototypeOf(eventBus);
    const original = prototype.dispatch;
    const dispatch = (/** @type {string} */ name, /** @type {any} */ data) =>
      original.call(eventBus, name, data);
    prototype.dispatch = function (/** @type {string} */ name, /** @type {any} */ data) {
      if (this !== eventBus) return original.call(this, name, data);
      if (name === "switchannotationeditormode" && data.mode === 13) {
        /** @type {any} */ (window).delayed = true;
        dispatch("annotationeditormodechanged", { source: null, mode: 0 });
        setTimeout(() => dispatch(name, data), 300);
      } else {
        dispatch(name, data);
      }
    };
  });
  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 25 };
  await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.5, 0.03] },
    { ...finger, type: "pointerup", at: [0.5, 0.03], wait: 700 },
  ]);
  await frame.locator("#pdflionPageMenu").getByRole("menuitem", { name: "Paste" }).click();
  await expect.poll(async () => (await editors(frame)).map(({ type }) => type)).toEqual(["stamp"]);
  expect(await frame.evaluate(() => /** @type {any} */ (window).delayed)).toBe(true);
  await expect(frame.locator("#pdflionEditorSelectButton")).toHaveAttribute("aria-pressed", "true");
});

test("with no tool on, a long press beside the text opens the page's menu, selecting nothing", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  // Only the text selects, not the page around it, which Safari would select whole.
  const selects = (/** @type {string} */ selector) =>
    frame
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).webkitUserSelect);
  expect(await selects(`${FIRST_PAGE} .textLayer`)).toBe("none");
  expect(await selects(`${FIRST_PAGE} .textLayer span:not(.markedContent)`)).toBe("text");

  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 22 };
  // In the left margin, on the text layer, which covers the page.
  const [{ target }] = await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.02, 0.5] },
    { ...finger, type: "pointerup", at: [0.02, 0.5], wait: 700 },
  ]);
  expect(target).toContain("textLayer");
  const menu = frame.locator("#pdflionPageMenu");
  await expect(menu).toBeVisible();
  expect(await frame.evaluate(() => document.getSelection()?.toString())).toBe("");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("with pen-only drawing on, fingers select, copy and type nothing, as with no tool on", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#secondaryToolbarToggleButton").click();
  await frame.locator("#pdflionSecondaryPenOnly").click();
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionPenOnly/);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  // The pages scroll under a finger.
  const touchAction = () =>
    frame.locator(FIRST_PAGE).evaluate((element) => getComputedStyle(element).touchAction);
  expect(await touchAction()).not.toBe("none");

  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 23 };
  const drag = [
    { ...finger, type: "pointerdown", at: [0.05, 0.15] },
    { ...finger, type: "pointermove", at: [0.3, 0.3] },
    { ...finger, type: "pointermove", at: [0.6, 0.5] },
    { ...finger, type: "pointerup", at: [0.6, 0.5] },
  ];
  await dispatch(frame, FIRST_PAGE, drag);
  await frame.waitForTimeout(300);
  expect((await editors(frame))[0].selected).toBe(false);
  const marquee = frame.locator("#pdflionMarquee");
  await expect(marquee).toBeHidden();

  // Nor does the screenshot tool take it.
  await frame.locator("#pdflionEditorScreenshotButton").click();
  expect(await touchAction()).not.toBe("none");
  await dispatch(frame, FIRST_PAGE, drag.slice(0, 3));
  await expect(marquee).toBeHidden();
  await dispatch(frame, FIRST_PAGE, drag.slice(3));

  // Nor Text, where a tap would open a text box, in the click after it.
  await frame.locator("#pdflionEditorTextButton").click();
  await dispatch(frame, FIRST_PAGE, [
    { ...finger, type: "pointerdown", at: [0.5, 0.6] },
    { ...finger, type: "pointerup", at: [0.5, 0.6] },
  ]);
  await frame.locator(FIRST_PAGE).evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const [clientX, clientY] = [left + width * 0.5, top + height * 0.6];
    document.elementFromPoint(clientX, clientY)?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX, clientY }),
    );
  });
  await frame.waitForTimeout(300);
  await expect(frame.locator(".pdflionTextBox")).toHaveCount(0);
  expect((await editors(frame)).map(({ type }) => type)).toEqual(["ink"]);

  // A pen still selects.
  await frame.locator("#pdflionEditorSelectButton").click();
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 24 };
  await dispatch(
    frame,
    FIRST_PAGE,
    drag.map((event) => ({ ...event, ...pen })),
  );
  await expect.poll(async () => (await editors(frame))[0].selected).toBe(true);
});

/**
 * @param {Frame} frame
 * @param {number[]} point a place in the window
 * @returns {Promise<[number, number]>} it as shares of the first page's part
 *   in view, as dispatch() takes them
 */
const shareOf = (frame, [x, y]) =>
  frame.locator(FIRST_PAGE).evaluate((element, [x, y]) => {
    const view = /** @type {Element} */ (element.closest("#viewerContainer")).getBoundingClientRect();
    const all = element.getBoundingClientRect();
    const left = Math.max(all.left, view.left, 0);
    const top = Math.max(all.top, view.top, 0);
    const width = Math.min(all.right, view.right, innerWidth) - left;
    const height = Math.min(all.bottom, view.bottom, innerHeight) - top;
    return /** @type {[number, number]} */ ([(x - left) / width, (y - top) / height]);
  }, [x, y]);

test("with pen-only drawing on, a finger drags what's selected, and a pen selects without moving it", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await drawStroke(page, frame);
  await frame.locator("#secondaryToolbarToggleButton").click();
  await frame.locator("#pdflionSecondaryPenOnly").click();
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionPenOnly/);
  await frame.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(frame)).length).toBe(1);
  const [{ middle }] = await editors(frame);
  const at = await shareOf(frame, middle);

  // A pen's tap picks the drawing.
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 41 };
  await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at },
    { ...pen, type: "pointerup", at },
  ]);
  await expect.poll(async () => (await editors(frame))[0].selected).toBe(true);

  // A pen's drag from it selects, and moves nothing.
  const below = await shareOf(frame, [middle[0] + 60, middle[1] + 80]);
  await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at },
    { ...pen, type: "pointermove", at: [(at[0] + below[0]) / 2, (at[1] + below[1]) / 2] },
    { ...pen, type: "pointermove", at: below },
    { ...pen, type: "pointerup", at: below },
  ]);
  await frame.waitForTimeout(300);
  let [editor] = await editors(frame);
  expect(editor.selected).toBe(true);
  expect(editor.middle[0]).toBeCloseTo(middle[0], 0);
  expect(editor.middle[1]).toBeCloseTo(middle[1], 0);

  // A finger beside it drags it, and doesn't scroll.
  const beside = await shareOf(frame, [middle[0], middle[1] + 10]);
  const to = await shareOf(frame, [middle[0] + 40, middle[1] + 70]);
  const dispatched = await fingerDrag(frame, [
    beside,
    [(beside[0] + to[0]) / 2, (beside[1] + to[1]) / 2],
    to,
  ]);
  expect(dispatched.find(({ type }) => type === "touchstart")?.cancelled).toBe(true);
  await expect.poll(async () => (await editors(frame))[0].middle[1]).toBeGreaterThan(middle[1] + 50);
  [editor] = await editors(frame);
  expect(editor.middle[0]).toBeGreaterThan(middle[0] + 30);
  expect(editor.selected).toBe(true);

  // Far from it, a finger scrolls and moves nothing.
  const moved = editor.middle;
  const far = await fingerDrag(frame, [
    [0.8, 0.9],
    [0.7, 0.7],
    [0.6, 0.5],
  ]);
  expect(far.find(({ type }) => type === "touchstart")?.cancelled).toBe(false);
  [editor] = await editors(frame);
  expect(editor.middle).toEqual(moved);
});

test("a screenshot the clipboard didn't take copies again with Try Again", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  // The viewer's write fails, as Safari's may, and the shell's, during the
  // tap on Try Again, takes it.
  await frame.evaluate(() => {
    Clipboard.prototype.write = async () => {
      throw new DOMException("Not allowed", "NotAllowedError");
    };
  });
  await page.evaluate(() => {
    /** @type {any} */ (window).copied = [];
    Clipboard.prototype.write = async function (/** @type {ClipboardItem[]} */ items) {
      const png = await items[0].getType("image/png");
      /** @type {any} */ (window).copied.push(png.size);
    };
  });
  const copies = () => page.evaluate(() => /** @type {any} */ (window).copied.length);
  await frame.locator("#pdflionEditorScreenshotButton").click();
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 28 };
  const drag = () =>
    dispatch(frame, FIRST_PAGE, [
      { ...pen, type: "pointerdown", at: [0.2, 0.2] },
      { ...pen, type: "pointermove", at: [0.3, 0.25] },
      { ...pen, type: "pointermove", at: [0.4, 0.3] },
      { ...pen, type: "pointerup", at: [0.4, 0.3] },
    ]);
  const dialog = page.locator("dialog.dialog");

  await drag();
  await expect(dialog).toContainText("The screenshot couldn’t be copied.");
  await dialog.getByRole("button", { name: "Try Again" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(copies).toBe(1);
  expect(await page.evaluate(() => /** @type {any} */ (window).copied[0])).toBeGreaterThan(0);
  await expect(frame.locator("#viewer-alert")).toHaveText("Screenshot copied to the clipboard");

  // Cancel copies nothing.
  await frame.evaluate(() => {
    const alert = /** @type {HTMLElement} */ (document.getElementById("viewer-alert"));
    alert.textContent = "";
  });
  await drag();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await copies()).toBe(1);
  await expect(frame.locator("#viewer-alert")).toHaveText("");
});
