/**
 * Straight lines and shapes: a stroke of Pencil's held still at its end
 * becomes a drawing of a straight line, whose ends and whole a drag moves,
 * or of a rectangle, a triangle or a circle.
 */
import path from "node:path";
import { clickMenu, expect, isEdited, tempDir, test } from "./pdflion.js";
import { writeLabelled } from "./pdfs.js";

/** @typedef {import("./pdflion.js").Page} Page */

/** How long a stroke is held at its end, a little over the bridge's second. */
const HOLD = 1300;

/**
 * @param {Page} page
 * @param {number} x
 * @param {number} y
 * @returns {Promise<[number, number]>} where a point of the first page, in
 *   PDF coordinates, is in the window
 */
async function toWindow(page, x, y) {
  return page.evaluate(([x, y]) => {
    const view = PDFViewerApplication.pdfViewer.getPageView(0);
    const { left, top } = view.div.getBoundingClientRect();
    const [vx, vy] = view.viewport.convertToViewportPoint(x, y);
    return /** @type {[number, number]} */ ([
      left + view.div.clientLeft + vx,
      top + view.div.clientTop + vy,
    ]);
  }, [x, y]);
}

/**
 * Draws with Pencil along points of the first page, in PDF coordinates,
 * holding still for `hold` ms at the point given by `holdAt`, then going on
 * to the rest.
 *
 * @param {Page} page
 * @param {number[][]} points
 * @param {{ hold?: number, holdAt?: number }} [options]
 */
async function draw(page, points, { hold = 0, holdAt = points.length - 1 } = {}) {
  const pencil = page.locator("#editorInkButton");
  if ((await pencil.getAttribute("aria-expanded")) !== "true") await pencil.click();
  await drag(page, points, { hold, holdAt });
}

/**
 * @param {Page} page
 * @param {number[][]} points
 * @param {{ hold?: number, holdAt?: number }} [options]
 */
async function drag(page, points, { hold = 0, holdAt = points.length - 1 } = {}) {
  await page.mouse.move(...(await toWindow(page, points[0][0], points[0][1])));
  await page.mouse.down();
  for (const [index, [x, y]] of points.entries()) {
    if (index > 0) await page.mouse.move(...(await toWindow(page, x, y)), { steps: 10 });
    if (index === holdAt && hold) await page.waitForTimeout(hold);
  }
  await page.mouse.up();
}

/**
 * @param {Page} page
 * @returns {Promise<{ type: string, points: number[][], selected: boolean }[]>}
 *   the first page's editors: their type, their strokes' points in PDF
 *   coordinates, rounded, and whether they're selected
 */
const editors = (page) =>
  page.evaluate(() =>
    [...PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0)]
      .filter((editor) => !editor.isEmpty())
      .map((editor) => ({
        type: editor.editorType,
        points: [...editor.serialize(true).paths.points].map((stroke) =>
          [...stroke].map(Math.round),
        ),
        selected: editor.isSelected,
      })),
  );

/**
 * @param {number[]} points
 * @returns {number[][]} a shape's corners: the points twice in a row
 */
const cornersOf = (points) =>
  points.flatMap((x, i) =>
    i % 2 === 0 && i >= 2 && x === points[i - 2] && points[i + 1] === points[i - 1]
      ? [[x, points[i + 1]]]
      : [],
  );

/**
 * @param {Page} page
 * @param {number[][]} places in PDF coordinates
 * @returns {Promise<number>} how far the line pdf.js draws for the page's
 *   last drawing is from the furthest of the places, in CSS pixels
 */
async function drawnAwayFrom(page, places) {
  const points = await Promise.all(places.map(([x, y]) => toWindow(page, x, y)));
  return page.evaluate((points) => {
    const path = /** @type {SVGPathElement} */ (
      [...document.querySelectorAll(".canvasWrapper svg.draw path")].at(-1)
    );
    const matrix = /** @type {DOMMatrix} */ (path.getScreenCTM());
    const length = path.getTotalLength();
    const drawn = Array.from({ length: 2001 }, (_, i) =>
      path.getPointAtLength((i / 2000) * length).matrixTransform(matrix),
    );
    return Math.max(
      ...points.map(([x, y]) => Math.min(...drawn.map((at) => Math.hypot(at.x - x, at.y - y)))),
    );
  }, points);
}

/** @param {Page} page @returns {Promise<boolean>} whether a line's ends show */
const endsShown = (page) =>
  page.evaluate(() => {
    const ends = document.getElementById("pdflionLineEnds");
    return !!ends && !ends.hidden;
  });

/**
 * @param {number[]} actual
 * @param {number[]} expected
 * @returns {boolean} whether they're the same points, give or take 2
 */
const near = (actual, expected) =>
  actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) <= 2);

test("a stroke held still at its end becomes a straight line, as one step to undo", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { app, page } = await pdflion([file]);

  // A wobbly line, held at its end.
  await draw(page, [[100, 600], [150, 606], [200, 597], [250, 603], [300, 600]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  await expect.poll(async () => near((await editors(page))[0].points[0], [100, 600, 300, 600])).toBe(true);
  expect((await editors(page))[0]).toMatchObject({ type: "ink", selected: false });
  await expect.poll(() => isEdited(app, page)).toBe(true);
  await expect.poll(() => endsShown(page)).toBe(true);
  // pdf.js's own drawing of the stroke went with it.
  expect(await page.locator(".canvasWrapper svg.draw.pdflionStraightened").count()).toBe(0);
  await expect(page.locator("#pdflionLinePreview")).toBeHidden();

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await editors(page)).length).toBe(0);
  await expect.poll(() => endsShown(page)).toBe(false);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  expect(near((await editors(page))[0].points[0], [100, 600, 300, 600])).toBe(true);
});

test("moving on after the hold moves the line's end, until the lift", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await draw(page, [[100, 600], [200, 603], [300, 600], [250, 700]], { hold: HOLD, holdAt: 2 });
  await expect.poll(async () => (await editors(page))[0]?.points[0]).toBeTruthy();
  expect(near((await editors(page))[0].points[0], [100, 600, 250, 700])).toBe(true);
});

test("a closed stroke held still becomes a rectangle, a triangle or a circle, as one step to undo", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);

  // A wobbly rectangle, from the middle of a side.
  await draw(page, [[200, 503], [302, 500], [299, 652], [101, 648], [100, 498], [190, 502]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  const [rectangle] = (await editors(page))[0].points;
  const corners = cornersOf(rectangle);
  expect(corners).toHaveLength(4);
  for (const corner of [[100, 500], [300, 500], [300, 650], [100, 650]]) {
    const found = corners.some(([x, y]) => Math.hypot(x - corner[0], y - corner[1]) <= 4);
    expect(found, `a corner near ${corner}`).toBe(true);
  }
  // pdf.js draws it into its corners and along all its sides, not rounded.
  const middles = corners.map(([x, y], i) => {
    const [nextX, nextY] = corners[(i + 1) % 4];
    return [(x + nextX) / 2, (y + nextY) / 2];
  });
  expect(await drawnAwayFrom(page, [...corners, ...middles])).toBeLessThan(2);
  // pdf.js's own drawing of the stroke went with it, and a shape has no ends.
  expect(await page.locator(".canvasWrapper svg.draw.pdflionStraightened").count()).toBe(0);
  await expect(page.locator("#pdflionLinePreview")).toBeHidden();
  expect(await endsShown(page)).toBe(false);

  await draw(page, [[350, 500], [425, 640], [500, 500], [355, 502]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(2);
  const triangle = cornersOf((await editors(page))[1].points[0]);
  expect(triangle).toHaveLength(3);
  expect(await drawnAwayFrom(page, triangle)).toBeLessThan(2);

  const circle = Array.from({ length: 25 }, (_, i) => {
    const angle = (2 * Math.PI * i) / 24;
    return [150 + 50 * Math.cos(angle), 720 + 50 * Math.sin(angle)];
  });
  await draw(page, circle, { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(3);
  const [round] = (await editors(page))[2].points;
  expect(round.length).toBeGreaterThan(100);
  for (let i = 0; i < round.length; i += 2) {
    expect(Math.abs(Math.hypot(round[i] - 150, round[i + 1] - 720) - 50)).toBeLessThan(4);
  }

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await editors(page)).length).toBe(2);
});

test("moving on after a shape's hold scales it, until the lift", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  // Held at its start, (100, 500), 100 from the middle along each axis, then
  // on to twice as far.
  await draw(page, [[100, 500], [300, 500], [300, 700], [100, 700], [100, 502], [0, 400]], {
    hold: HOLD,
    holdAt: 4,
  });
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  const [rectangle] = (await editors(page))[0].points;
  const xs = rectangle.filter((_, i) => i % 2 === 0);
  const ys = rectangle.filter((_, i) => i % 2 === 1);
  expect(Math.abs(Math.min(...xs) - 0)).toBeLessThan(6);
  expect(Math.abs(Math.max(...xs) - 400)).toBeLessThan(6);
  expect(Math.abs(Math.min(...ys) - 400)).toBeLessThan(6);
  expect(Math.abs(Math.max(...ys) - 800)).toBeLessThan(6);
});

test("a curve, a quick stroke and a short one stay as drawn", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await draw(page, [[100, 500], [150, 560], [200, 580], [250, 560], [300, 500]], { hold: HOLD });
  await draw(page, [[100, 650], [300, 650]]);
  // On the left, clear of Pencil's option box, wherever the toolbar puts it.
  await draw(page, [[120, 610], [125, 610]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(3);
  for (const { points } of await editors(page)) expect(points[0].length).toBeGreaterThan(4);
  await expect.poll(() => endsShown(page)).toBe(false);
});

test("Pencil drags a line's ends and the line, and a press elsewhere draws again", async ({
  pdflion,
}) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await draw(page, [[100, 500], [300, 500]], { hold: HOLD });
  await expect.poll(() => endsShown(page)).toBe(true);

  // Its right end, up 100 points.
  await drag(page, [[300, 500], [300, 600]]);
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [100, 500, 300, 600])).toBe(true);
  expect((await editors(page)).length).toBe(1);
  await expect.poll(() => endsShown(page)).toBe(true);

  // The whole line, from its middle, right 50 points.
  await drag(page, [[200, 550], [250, 550]]);
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [150, 500, 350, 600])).toBe(true);

  // Each drag is one step to undo.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [100, 500, 300, 600])).toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [100, 500, 300, 500])).toBe(true);

  // A press away from it draws a stroke, and its ends no longer show.
  await draw(page, [[100, 700], [200, 720], [300, 690]]);
  await expect.poll(async () => (await editors(page)).length).toBe(2);
  await expect.poll(() => endsShown(page)).toBe(false);
});

test("the select tool shows a selected line's ends, which a drag moves", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await draw(page, [[100, 500], [300, 500]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(1);

  await page.locator("#pdflionEditorSelectButton").click();
  await expect.poll(() => endsShown(page)).toBe(false);
  await page.mouse.click(...(await toWindow(page, 200, 500)));
  await expect.poll(async () => (await editors(page))[0].selected).toBe(true);
  await expect.poll(() => endsShown(page)).toBe(true);

  await drag(page, [[100, 500], [100, 600]]);
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [100, 600, 300, 500])).toBe(true);
  // Still selected, with its ends.
  await expect.poll(async () => (await editors(page))[0].selected).toBe(true);
  await expect.poll(() => endsShown(page)).toBe(true);

  // A drag of its middle moves it, as the select tool moves any drawing.
  await drag(page, [[200, 550], [200, 650]]);
  await expect.poll(async () => near((await editors(page))[0]?.points[0] ?? [], [100, 700, 300, 600])).toBe(true);

  // Not with another selected too.
  await page.mouse.click(...(await toWindow(page, 450, 650)));
  await expect.poll(() => endsShown(page)).toBe(false);
});

test("a saved line is a line again once the document opens", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  let { app, page } = await pdflion([file]);
  await draw(page, [[100, 500], [300, 500]], { hold: HOLD });
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  await clickMenu(app, page, "save");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await app.close();

  ({ page } = await pdflion([file]));
  await page.locator("#pdflionEditorSelectButton").click();
  await expect.poll(async () => (await editors(page)).length).toBe(1);
  expect(near((await editors(page))[0].points[0], [100, 500, 300, 500])).toBe(true);
  await page.mouse.click(...(await toWindow(page, 200, 500)));
  await expect.poll(() => endsShown(page)).toBe(true);
});
