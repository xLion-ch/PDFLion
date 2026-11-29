import path from "node:path";
import { clickMenu, expect, isEdited, tempDir, test } from "./pdflion.js";
import { INK_STROKES, writeForm, writeInk, writeLabelled } from "./pdfs.js";

/** @typedef {import("./pdflion.js").Page} Page */

/**
 * @param {Page} page
 * @param {number} x
 * @param {number} y
 * @returns {Promise<[number, number]>} where a point of the first page, in
 *   PDF coordinates, is in the window. It must be in view, since the mouse
 *   can't reach it otherwise.
 */
async function toWindow(page, x, y) {
  const [left, top, visible] = await page.evaluate(([x, y]) => {
    const view = PDFViewerApplication.pdfViewer.getPageView(0);
    const { left, top } = view.div.getBoundingClientRect();
    const [vx, vy] = view.viewport.convertToViewportPoint(x, y);
    const [px, py] = [left + view.div.clientLeft + vx, top + view.div.clientTop + vy];
    const container = /** @type {HTMLElement} */ (document.getElementById("viewerContainer"));
    const shown = container.getBoundingClientRect();
    const visible =
      px >= shown.left &&
      px < shown.left + container.clientWidth &&
      py >= shown.top &&
      py < shown.top + container.clientHeight;
    return [px, py, visible];
  }, [x, y]);
  if (!visible) throw new Error(`The point ${x}, ${y} of the first page is out of view`);
  return [left, top];
}

/**
 * Scrolls the document so that a height of the first page, in PDF
 * coordinates, is in the middle of the view, for points the window's height
 * doesn't show at first.
 *
 * @param {Page} page
 * @param {number} y
 */
async function scrollToHeight(page, y) {
  await page.evaluate(async (y) => {
    const view = PDFViewerApplication.pdfViewer.getPageView(0);
    const [, vy] = view.viewport.convertToViewportPoint(0, y);
    const container = /** @type {HTMLElement} */ (document.getElementById("viewerContainer"));
    const shown = container.getBoundingClientRect();
    const top = view.div.getBoundingClientRect().top + view.div.clientTop + vy;
    container.scrollTop += top - (shown.top + container.clientHeight / 2);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, y);
}

/**
 * Drags the mouse along points of the first page, in PDF coordinates.
 *
 * @param {Page} page
 * @param {number[][]} points
 */
async function drag(page, points) {
  await page.mouse.move(...(await toWindow(page, points[0][0], points[0][1])));
  await page.mouse.down();
  for (const [x, y] of points.slice(1)) {
    await page.mouse.move(...(await toWindow(page, x, y)), { steps: 10 });
  }
  await page.mouse.up();
}

/**
 * Drags a pen's eraser end along points of the first page, in PDF
 * coordinates. Playwright's mouse has no such button, so these are the page's
 * own pointer events, as Chromium sends them for a pen: button 5 for the
 * eraser end's press and lift, and buttons 32 while it's down.
 *
 * @param {Page} page
 * @param {number[][]} points
 */
async function eraseWithPen(page, points) {
  const inWindow = [];
  for (const [x, y] of points) inWindow.push(await toWindow(page, x, y));
  await page.evaluate((points) => {
    /**
     * @param {string} type
     * @param {number[]} point
     * @param {number} button
     * @param {number} buttons
     */
    const send = (type, [clientX, clientY], button, buttons) => {
      const target = document.elementFromPoint(clientX, clientY) ?? document.body;
      const init = { bubbles: true, cancelable: true, composed: true, clientX, clientY };
      const pen = { pointerId: 2, pointerType: "pen", isPrimary: true, button, buttons };
      target.dispatchEvent(new PointerEvent(type, { ...init, ...pen }));
    };
    send("pointerdown", points[0], 5, 32);
    for (const point of points.slice(1)) send("pointermove", point, -1, 32);
    send("pointerup", points.at(-1) ?? points[0], 5, 0);
  }, inWindow);
}

/**
 * @param {Page} page
 * @returns {Promise<string[]>} the first page's drawings and highlights, as
 *   pdf.js's editors, with the number of strokes of each drawing
 */
const drawings = (page) =>
  page.evaluate(() =>
    [...PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0)].map(
      (editor) =>
        editor.editorType === "ink"
          ? `ink of ${editor.serialize(true)?.paths.points.length}`
          : editor.editorType,
    ),
  );

/**
 * @param {Page} page
 * @returns {Promise<{ subtype: string, strokes?: number }[]>} the first page's
 *   annotations, as the file has them
 */
const annotations = (page) =>
  page.evaluate(async () =>
    (await (await PDFViewerApplication.pdfDocument.getPage(1)).getAnnotations()).map(
      (/** @type {any} */ annotation) => ({
        subtype: annotation.subtype,
        strokes: annotation.inkLists?.length,
      }),
    ),
  );

/** @param {Page} page @returns {Promise<boolean>} */
const isErasing = (page) =>
  page.evaluate(() =>
    /** @type {HTMLElement} */ (document.getElementById("outerContainer")).classList.contains(
      "pdflionErasing",
    ),
  );

test("Object erasing removes a drawing, which comes back with Undo, from the keys and the menu", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  let { app, page } = await pdflion([file]);

  // Two drawings: Esc ends Pencil's first, whose strokes would be one drawing.
  await page.locator("#editorInkButton").click();
  await drag(page, [[100, 650], [300, 660]]);
  await page.keyboard.press("Escape");
  await drag(page, [[100, 550], [300, 560]]);
  await page.keyboard.press("Escape");
  expect(await drawings(page)).toEqual(["ink of 1", "ink of 1"]);

  const eraser = page.locator("#pdflionEditorEraserButton");
  await eraser.click();
  await expect(eraser).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#pdflionEditorEraserParamsToolbar")).toBeVisible();
  await expect(page.locator("#editorInkParamsToolbar")).toBeHidden();
  // Across the first drawing only.
  await drag(page, [[200, 700], [200, 600]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
  await expect.poll(() => isEdited(app, page)).toBe(true);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => drawings(page)).toHaveLength(2);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => drawings(page)).toHaveLength(1);
  await clickMenu(app, page, "undo");
  await expect.poll(() => drawings(page)).toHaveLength(2);
  await clickMenu(app, page, "redo");
  await expect.poll(() => drawings(page)).toHaveLength(1);
  expect(await isErasing(page)).toBe(true);

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([{ subtype: "Ink", strokes: 1 }]);
});

test("Pencil's open drawing counts as a change, and Save keeps it, also after a save", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  let { app, page } = await pdflion([file]);

  // Strokes of a drawing that's still open, which pdf.js doesn't store yet.
  await page.locator("#editorInkButton").click();
  await drag(page, [[100, 650], [300, 660]]);
  await expect.poll(() => isEdited(app, page)).toBe(true);
  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);

  // Pencil stays on, and its next stroke is a change too.
  await drag(page, [[100, 550], [300, 560]]);
  await expect.poll(() => isEdited(app, page)).toBe(true);
  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([
    { subtype: "Ink", strokes: 1 },
    { subtype: "Ink", strokes: 1 },
  ]);
});

test("erases an ink annotation from the file, which Save deletes", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "ink.pdf");
  await writeInk(file);
  let { app, page } = await pdflion([file]);
  expect(await annotations(page)).toEqual([{ subtype: "Ink", strokes: 2 }]);

  await page.locator("#pdflionEditorEraserButton").click();
  await expect.poll(() => drawings(page)).toEqual(["ink of 2"]);
  // Across the second stroke, away from the first.
  const [x, y] = INK_STROKES[1].slice(20, 22);
  await scrollToHeight(page, y);
  await drag(page, [[x, y - 30], [x, y + 30]]);
  await expect.poll(() => drawings(page)).toEqual([]);

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([]);
});

test("a pen's eraser end erases with Pencil on, which stays on", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  const pencil = page.locator("#editorInkButton");
  await pencil.click();
  await drag(page, [[100, 650], [300, 660]]);
  await page.keyboard.press("Escape");
  await drag(page, [[100, 550], [300, 560]]);
  // Pencil ends each stroke's drawing a task after it.
  await expect.poll(() => drawings(page)).toHaveLength(2);

  // Across both.
  await eraseWithPen(page, [[200, 700], [200, 500]]);
  await expect.poll(() => drawings(page)).toEqual([]);
  expect(await isErasing(page)).toBe(false);
  await expect(pencil).toHaveClass(/toggled/);
  await expect(page.locator("#pdflionEraserCursor")).toBeHidden();

  // One step to undo, and Pencil draws on.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => drawings(page)).toEqual(["ink of 1", "ink of 1"]);
  await drag(page, [[100, 450], [300, 460]]);
  await page.keyboard.press("Escape");
  await expect.poll(() => drawings(page)).toHaveLength(3);
});

test("a pen's eraser end with no tool on turns the eraser on, and erases the file's drawings", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "ink.pdf");
  await writeInk(file);
  let { app, page } = await pdflion([file]);
  expect(await drawings(page)).toEqual([]);

  // Across the second stroke, which pdf.js has as a drawing only in a tool.
  const [x, y] = INK_STROKES[1].slice(20, 22);
  await scrollToHeight(page, y);
  await eraseWithPen(page, [[x, y - 30], [x, y + 30]]);
  await expect.poll(() => isErasing(page)).toBe(true);
  await expect(page.locator("#pdflionEditorEraserButton")).toHaveClass(/toggled/);
  // No drawings shows nothing yet: pdf.js had none before ink mode either.
  // The erase is done once the document is edited, or Save would write nothing.
  await expect.poll(() => isEdited(app, page)).toBe(true);
  await expect.poll(() => drawings(page)).toEqual([]);

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();
  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([]);
});

test("erases highlights whole, in either mode, which Undo brings back", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await page.locator("#editorHighlightButton").click();
  await drag(page, [[100, 500], [400, 500]]);
  await drag(page, [[100, 600], [400, 600]]);
  await page.locator("#editorInkButton").click();
  await drag(page, [[250, 450], [250, 550]]);
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await drawings(page)).sort())
    .toEqual(["highlight", "highlight", "ink of 1"]);

  await page.locator("#pdflionEditorEraserButton").click();
  // Across the first highlight and the drawing.
  await drag(page, [[150, 520], [350, 480]]);
  await expect.poll(() => drawings(page)).toEqual(["highlight"]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(async () => (await drawings(page)).sort())
    .toEqual(["highlight", "highlight", "ink of 1"]);

  // Line mode takes a highlight whole too, rather than cutting it.
  await page.keyboard.press("Escape");
  await expect.poll(() => isErasing(page)).toBe(false);
  await eraseLines(page);
  await drag(page, [[300, 580], [300, 620]]);
  await expect
    .poll(async () => (await drawings(page)).sort())
    .toEqual(["highlight", "ink of 1"]);
});

test("Pencil, another tool or Esc turns the eraser off, and its circle follows the pointer", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  const eraser = page.locator("#pdflionEditorEraserButton");
  const circle = page.locator("#pdflionEraserCursor");
  const mode = () => page.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode);

  await eraser.click();
  await expect.poll(mode).toBe(15);
  await page.mouse.move(...(await toWindow(page, 300, 600)));
  await expect(circle).toBeVisible();
  // 10 points wide by default, at the page's zoom.
  const scale = await page.evaluate(() => PDFViewerApplication.pdfViewer.getPageView(0).viewport.scale);
  const box = await circle.boundingBox();
  expect(box?.width).toBeCloseTo(10 * scale, 0);
  await page.mouse.move(5, 5);
  await expect(circle).toBeHidden();

  // Pencil stays on, and draws.
  await page.locator("#editorInkButton").click();
  expect(await isErasing(page)).toBe(false);
  expect(await mode()).toBe(15);
  await expect(page.locator("#editorInkParamsToolbar")).toBeVisible();
  await expect(page.locator("#pdflionEditorEraserParamsToolbar")).toBeHidden();
  await drag(page, [[100, 650], [300, 650]]);
  await page.keyboard.press("Escape");
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);

  await eraser.click();
  await page.locator("#editorHighlightButton").click();
  await expect.poll(mode).toBe(9);
  expect(await isErasing(page)).toBe(false);

  await eraser.click();
  await expect.poll(() => isErasing(page)).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(mode).toBe(0);
  expect(await isErasing(page)).toBe(false);
  await expect(eraser).toHaveAttribute("aria-expanded", "false");
});

test("Edit > Undo still undoes typing in a form", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "form.pdf");
  await writeForm(file);
  const { app, page } = await pdflion([file]);
  const field = page.locator(".annotationLayer input");
  await field.fill("Ada");
  await field.pressSequentially(" Lovelace");
  await clickMenu(app, page, "undo");
  await expect(field).not.toHaveValue("Ada Lovelace");
  await clickMenu(app, page, "redo");
  await expect(field).toHaveValue("Ada Lovelace");
});

/**
 * @param {Page} page
 * @returns {Promise<{ strokes: number[][], color: number[], thickness: number, opacity: number }[]>}
 *   the first page's Pencil drawings, with their strokes in PDF coordinates
 */
const inkDrawings = (page) =>
  page.evaluate(() =>
    [...PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0)]
      .filter((editor) => editor.editorType === "ink")
      .map((editor) => {
        const { paths, color, thickness, opacity } = editor.serialize(true);
        return { strokes: paths.points.map((points) => [...points]), color: [...color], thickness, opacity };
      }),
  );

/**
 * Turns the eraser on and chooses Line.
 * @param {Page} page
 */
async function eraseLines(page) {
  await page.locator("#pdflionEditorEraserButton").click();
  await page.locator(".pdflionEraserMode", { hasText: "Line" }).click();
  await expect(page.locator('input[name="pdflionEraserMode"][value="line"]')).toBeChecked();
}

test("Line erasing cuts a stroke into two drawings, which keep its look, as one step to undo", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  let { app, page } = await pdflion([file]);
  await page.locator("#editorInkButton").click();
  await page.locator("#editorInkColor").fill("#1e66f5");
  await page.locator("#editorInkThickness").fill("5");
  await page.locator("#editorInkOpacity").fill("0.5");
  await drag(page, [[100, 650], [300, 650]]);
  await page.keyboard.press("Escape");
  const [drawn] = await inkDrawings(page);
  expect(drawn).toMatchObject({ color: [30, 102, 245], thickness: 5, opacity: 0.5 });

  await eraseLines(page);
  await drag(page, [[200, 700], [200, 600]]);
  await expect.poll(async () => (await inkDrawings(page)).map((drawing) => drawing.strokes.length)).toEqual([1, 1]);
  const pieces = (await inkDrawings(page)).sort((a, b) => a.strokes[0][0] - b.strokes[0][0]);
  for (const piece of pieces) {
    expect(piece).toMatchObject({ color: [30, 102, 245], thickness: 5, opacity: 0.5 });
  }
  // The eraser, 10 points wide, and the stroke's round ends, 2.5 points, either side of x 200.
  const [[left], [right]] = pieces.map((piece) => piece.strokes);
  expect(left[0]).toBeCloseTo(drawn.strokes[0][0], 0);
  expect(left.at(-2)).toBeLessThan(193);
  expect(right[0]).toBeGreaterThan(207);
  expect(right.at(-2)).toBeCloseTo(drawn.strokes[0].at(-2) ?? 0, 0);
  await expect.poll(() => isEdited(app, page)).toBe(true);

  const strokeCounts = async () => (await inkDrawings(page)).map((drawing) => drawing.strokes.length);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(strokeCounts).toEqual([1]);
  // The step before is the stroke drawn: erasing added only its own.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(strokeCounts).toEqual([]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(strokeCounts).toEqual([1]);
  await clickMenu(app, page, "redo");
  await expect.poll(strokeCounts).toEqual([1, 1]);

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([
    { subtype: "Ink", strokes: 1 },
    { subtype: "Ink", strokes: 1 },
  ]);
});

test("each of Pencil's strokes is a drawing of its own, unselected, which Undo takes back alone", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await page.locator("#editorInkButton").click();
  await drag(page, [[100, 650], [300, 650]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
  // Across the first, starting over it.
  await drag(page, [[200, 650], [250, 600]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1", "ink of 1"]);
  await expect(page.locator(".inkEditor.selectedEditor")).toHaveCount(0);
  for (const toolbar of await page.locator(".inkEditor .editToolbar").all()) await expect(toolbar).toBeHidden();

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => drawings(page)).toEqual(["ink of 1", "ink of 1"]);

  // Object erasing takes one.
  await page.locator("#pdflionEditorEraserButton").click();
  await drag(page, [[120, 700], [120, 600]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
});

test("Object erasing removes one piece of a line that Line erasing cut", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await page.locator("#editorInkButton").click();
  await drag(page, [[100, 650], [300, 650]]);
  await page.keyboard.press("Escape");
  await eraseLines(page);
  await drag(page, [[200, 700], [200, 600]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1", "ink of 1"]);

  await page.locator(".pdflionEraserMode", { hasText: "Object" }).click();
  await drag(page, [[120, 700], [120, 600]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
  const [[right]] = (await inkDrawings(page)).map((drawing) => drawing.strokes);
  expect(right[0]).toBeGreaterThan(200);
});

test("Line erasing removes a drawing it leaves nothing of, which Undo brings back", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await page.locator("#editorInkButton").click();
  await drag(page, [[190, 650], [210, 650]]);
  await page.keyboard.press("Escape");
  await eraseLines(page);
  await page.locator("#pdflionEraserSize").fill("50");

  await drag(page, [[200, 700], [200, 600]]);
  await expect.poll(() => drawings(page)).toEqual([]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => drawings(page)).toEqual(["ink of 1"]);
});

test("Line erasing cuts an ink annotation from the file, which Save replaces", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "ink.pdf");
  await writeInk(file);
  let { app, page } = await pdflion([file]);
  await eraseLines(page);
  await expect.poll(() => drawings(page)).toEqual(["ink of 2"]);
  // Across the first stroke, away from the second.
  await drag(page, [[200, 630], [200, 570]]);
  await expect.poll(() => drawings(page)).toEqual(["ink of 1", "ink of 1", "ink of 1"]);
  for (const cut of await inkDrawings(page)) {
    expect(cut).toMatchObject({ color: [255, 0, 0], thickness: 4 });
  }

  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  expect(await annotations(page)).toEqual([
    { subtype: "Ink", strokes: 1 },
    { subtype: "Ink", strokes: 1 },
    { subtype: "Ink", strokes: 1 },
  ]);
});
