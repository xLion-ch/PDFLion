/**
 * The Apple Pencil in the web app: drawing, the eraser, hovering, pen-only
 * drawing and resting palms. The pen's and fingers' events are the page's
 * own (input.js), which Chromium's trusted touches add to where scrolling
 * matters.
 */
import {
  TRACEMONKEY,
  documentFrame,
  expect,
  openAppExplained,
  openFromHome,
  readLibrary,
  storedBytes,
  test,
} from "./pdflion.js";
import {
  FIRST_PAGE,
  dispatch,
  fingerDrag,
  inViewer,
  line,
  pencilHover,
  pencilStroke,
  strokeSteps,
  touchscreen,
} from "./input.js";

/** @typedef {import("./pdflion.js").Frame} Frame */
/** @typedef {import("./pdflion.js").Page} Page */

const NAME = "compressed.tracemonkey-pldi-09.pdf";

/**
 * @param {Page} page
 * @returns {Promise<Frame>} the paper's viewer, opened from Home
 */
async function openPaper(page) {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  return documentFrame(page, NAME);
}

/**
 * Turns pdf.js's own Text tool on, whose button PDFLion's text tool hides:
 * its text boxes, which a file can have, still take part in what the other
 * tools do.
 *
 * @param {Frame} frame
 */
async function pdfjsTextMode(frame) {
  await frame.evaluate(() =>
    PDFViewerApplication.eventBus.dispatch("switchannotationeditormode", { source: null, mode: 3 }),
  );
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode)).toBe(3);
}

/**
 * @param {Frame} frame
 * @returns {Promise<{ type: string, strokes: number, color?: number[], thickness?: number }[]>}
 *   the first page's drawings and highlights, as pdf.js's editors
 */
const drawings = (frame) =>
  frame.evaluate(() =>
    [
      ...PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0),
    ].map((/** @type {any} */ editor) => {
      const data = editor.editorType === "ink" ? editor.serialize(true) : null;
      return data
        ? {
            type: "ink",
            strokes: data.paths.points.length,
            color: data.color,
            thickness: data.thickness,
          }
        : { type: editor.editorType, strokes: 0 };
    }),
  );

/** @param {Frame} frame */
const types = async (frame) => (await drawings(frame)).map(({ type }) => type);

/**
 * Ends Pencil's open drawing, as Esc does. Its strokes become one drawing
 * only then, and pdf.js has no editor for it before.
 *
 * @param {Frame} frame
 */
const endDrawing = (frame) =>
  frame.evaluate(() => {
    const ui = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager;
    ui.unselectAll();
    ui.unselectAll();
  });

/**
 * @param {Frame} frame
 * @returns {Promise<string | null>} whether pen-only drawing's ⋮ menu item shows it on
 */
const penOnlyShown = (frame) =>
  frame.locator("#pdflionSecondaryPenOnly").getAttribute("aria-checked");

/**
 * @param {Page} page
 * @returns {Promise<any>} the tool settings the library keeps
 */
const storedToolSettings = (page) =>
  page.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const open = indexedDB.open("pdflion");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const settings = await new Promise((resolve) => {
      const get = database.transaction("settings").objectStore("settings").get("toolSettings");
      get.onsuccess = () => resolve(get.result);
    });
    database.close();
    return settings;
  });

/**
 * Counts the presses that reach pdf.js's editing layer of the first page.
 *
 * @param {Frame} frame
 */
const countLayerPresses = (frame) =>
  frame.evaluate(() => {
    /** @type {any} */ (window).layerPresses = 0;
    document
      .querySelector(`.page[data-page-number="1"] .annotationEditorLayer`)
      ?.addEventListener("pointerdown", () => /** @type {any} */ ((window).layerPresses += 1));
  });

/** @param {Frame} frame @returns {Promise<number>} */
const layerPresses = (frame) => frame.evaluate(() => /** @type {any} */ (window).layerPresses);

test("a pen draws with Pencil, turns pen-only drawing on the first time, and the drawing is stored", async ({
  page,
}) => {
  const frame = await openPaper(page);
  expect(await penOnlyShown(frame)).toBe("false");
  await frame.locator("#editorInkButton").tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.4]), { pressure: 0.8, tiltX: 30, tiltY: -10 });
  expect(await penOnlyShown(frame)).toBe("true");
  // Each stroke is a drawing of its own, which ends a task after its lift,
  // so the next stroke waits for it, as a person's would.
  await expect.poll(() => drawings(frame)).toMatchObject([{ type: "ink", strokes: 1 }]);
  await pencilStroke(frame, line([0.2, 0.5], [0.6, 0.6]));
  await expect
    .poll(() => drawings(frame))
    .toMatchObject([
      { type: "ink", strokes: 1 },
      { type: "ink", strokes: 1 },
    ]);
  await expect
    .poll(() => storedToolSettings(page))
    .toMatchObject({ penOnly: true, penOnlyChosen: true });

  // Autosave ends the drawing, and keeps it in the library.
  await expect
    .poll(async () => (await readLibrary(page))[0]?.revision, { timeout: 15_000 })
    .toBeGreaterThan(0);
  const [{ id }] = await readLibrary(page);
  expect((await storedBytes(page, id)).toString("latin1")).toMatch(/\/Subtype\s*\/Ink/);
});

test("the pages stay where they are as each stroke ends, on a page taller than the view", async ({
  page,
}) => {
  const frame = await openPaper(page);
  // After pdf.js's own view, which would zoom it again.
  await frame.waitForFunction(() => PDFViewerApplication.isInitialViewSet);
  await frame.evaluate(() => {
    PDFViewerApplication.pdfViewer.currentScaleValue = "1.5";
  });
  await frame.locator("#editorInkButton").tap();
  // The page's bottom just out of view, which WebKit scrolled into view once
  // pdf.js had focused the new drawing and its layer then took the focus.
  const scrollTop = await frame.evaluate(() => {
    const container = /** @type {HTMLElement} */ (document.getElementById("viewerContainer"));
    const page = /** @type {HTMLElement} */ (document.querySelector('.page[data-page-number="1"]'));
    if (page.offsetHeight < container.clientHeight * 1.2) throw new Error("The page fits the view.");
    container.scrollTop = page.offsetTop + page.offsetHeight - container.clientHeight * 0.75;
    return container.scrollTop;
  });
  // Once pdf.js has drawn the page for the part now in view, during which
  // its loading icon would take the pen's press.
  await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await frame.waitForFunction(() => {
    const { div } = PDFViewerApplication.pdfViewer.getPageView(0);
    return !div.classList.contains("loading") && div.querySelector(".annotationEditorLayer.inkEditing");
  });
  const scrolled = () => frame.evaluate(() => document.getElementById("viewerContainer")?.scrollTop);
  // On the left, clear of Pencil's option box.
  for (const [index, y] of [0.4, 0.55, 0.7].entries()) {
    await pencilStroke(frame, line([0.05, y], [0.3, y + 0.02]));
    await expect.poll(async () => (await drawings(frame)).length).toBe(index + 1);
    // WebKit's scroll comes at its next layout.
    await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))));
    expect(await scrolled()).toBe(scrollTop);
  }
});

test("a stroke takes each coalesced sample once, when a move repeats those of the move before", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await frame.waitForFunction(() =>
    document.querySelector('.page[data-page-number="1"] .annotationEditorLayer.inkEditing'),
  );
  // A pen moving right, in moves of three samples each, which also repeat the
  // move before's, as Safari's did on an iPad with a busy page.
  await frame.evaluate(() => {
    const layer = /** @type {HTMLElement} */ (
      document.querySelector('.page[data-page-number="1"] .annotationEditorLayer')
    );
    const box = layer.getBoundingClientRect();
    const y = box.top + box.height * 0.4;
    /** @param {string} type @param {number} x @param {PointerEvent[]} [coalescedEvents] */
    const pen = (type, x, coalescedEvents) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: box.left + box.width * x,
        clientY: y,
        pointerId: 2,
        pointerType: "pen",
        isPrimary: true,
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        pressure: type === "pointerup" ? 0 : 0.5,
        coalescedEvents,
      });
    layer.dispatchEvent(pen("pointerdown", 0.05));
    /** @type {PointerEvent[]} */
    let before = [];
    for (let move = 0; move < 5; move++) {
      const samples = [1, 2, 3].map((i) => pen("pointermove", 0.05 + 0.02 * (3 * move + i)));
      layer.dispatchEvent(pen("pointermove", 0.05 + 0.02 * (3 * move + 3), [...before, ...samples]));
      before = samples;
    }
    layer.dispatchEvent(pen("pointerup", 0.35));
  });
  await expect.poll(async () => (await drawings(frame)).length).toBe(1);
  const xs = await frame.evaluate(() => {
    const [editor] = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0);
    const [points] = editor.serialize(true).paths.points;
    return Array.from(points).filter((_, i) => i % 2 === 0);
  });
  // Rightwards all the way, never back to a sample it had.
  expect(xs.length).toBeGreaterThan(10);
  for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
});

test("a pen stroke held still at its end becomes a straight line, whose end the pen drags", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  /**
   * @returns {Promise<number[][]>} the first page's drawings: a line's ends,
   *   in percent of the page's width and height, and nothing for any other
   */
  const lines = () =>
    frame.evaluate(() => {
      const { viewport } = PDFViewerApplication.pdfViewer.getPageView(0);
      const ui = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager;
      return [...ui.getEditors(0)].map((/** @type {any} */ editor) => {
        const [stroke] = editor.serialize(true).paths.points;
        if (stroke.length !== 4) return [];
        return [0, 2].flatMap((i) => {
          const [x, y] = viewport.convertToViewportPoint(stroke[i], stroke[i + 1]);
          return [Math.round((100 * x) / viewport.width), Math.round((100 * y) / viewport.height)];
        });
      });
    });
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 2 };
  // A wobbly line, left of Pencil's option box, then the pen held still for
  // over a second before the lift.
  const wobbly = line([0.1, 0.3], [0.35, 0.3]).map(
    ([x, y], i) => /** @type {[number, number]} */ ([x, y + (i % 2) * 0.004]),
  );
  const steps = strokeSteps(wobbly, pen);
  steps.splice(-1, 0, { ...pen, type: "pointermove", at: [0.35, 0.3], wait: 1300 });
  await dispatch(frame, FIRST_PAGE, steps);
  await expect.poll(async () => (await lines()).length).toBe(1);
  const [ends] = await lines();
  expect(ends).toHaveLength(4);
  // Level, from where the stroke started to where it was held.
  expect(ends[1]).toBe(ends[3]);
  await expect(frame.locator("#pdflionLineEnds")).toBeVisible();

  // The pen drags its right end down.
  await pencilStroke(frame, line([0.35, 0.3], [0.35, 0.5]));
  await expect.poll(async () => (await lines())[0]?.[3]).toBeGreaterThan(ends[3]);
  expect((await lines())[0][1]).toBe(ends[1]);
  expect(await lines()).toHaveLength(1);
});

test("a closed pen stroke held still, jittering, becomes a rectangle", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 2 };
  /** @type {[number, number][]} */
  const corners = [[0.2, 0.2], [0.35, 0.205], [0.35, 0.3], [0.2, 0.295], [0.2, 0.203]];
  const outline = corners.slice(1).flatMap((to, i) => line(corners[i], to).slice(i ? 1 : 0));
  const steps = strokeSteps(outline, pen);
  // A pen held still isn't: it jitters by a pixel or two, 240 times a second.
  const jitter = Array.from({ length: 240 }, (_, i) => ({
    ...pen,
    type: /** @type {const} */ ("pointermove"),
    at: /** @type {[number, number]} */ ([0.2 + (i % 3) * 0.002, 0.203 + (i % 2) * 0.002]),
    wait: 5,
  }));
  steps.splice(-1, 0, ...jitter);
  await dispatch(frame, FIRST_PAGE, steps);
  await expect.poll(() => types(frame)).toEqual(["ink"]);
  const stroke = await frame.evaluate(() => {
    const ui = PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager;
    return [...[...ui.getEditors(0)][0].serialize(true).paths.points[0]];
  });
  // Four corners, each twice in a row, which pdf.js draws sharp.
  const corner = (/** @type {number} */ i) =>
    i % 2 === 0 && i >= 2 && stroke[i] === stroke[i - 2] && stroke[i + 1] === stroke[i - 1];
  expect(stroke.filter((_, i) => corner(i))).toHaveLength(4);
  expect(stroke.slice(0, 2)).toEqual(stroke.slice(-2));
});

test("a favourite picked with a tap draws in its colour and thickness with the pen", async ({
  page,
}) => {
  const frame = await openPaper(page);
  const blue = { tool: "ink", color: "#1e66f5", thickness: 7, opacity: 1 };
  await frame.evaluate((blue) => window.pdflion.setToolSettings({ favourites: [blue] }), blue);
  const favourite = frame.locator("#pdflionFavourites > .pdflionFavourite");
  await expect(favourite).toHaveCount(1);

  await favourite.tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.4]));
  await endDrawing(frame);
  expect(await drawings(frame)).toEqual([
    { type: "ink", strokes: 1, color: [0x1e, 0x66, 0xf5], thickness: 7 },
  ]);
});

test("Highlight draws free highlights with the pen", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorHighlightButton").tap();
  // Across the margin, where there's no text to highlight.
  await pencilStroke(frame, line([0.03, 0.3], [0.03, 0.6]));
  await expect.poll(() => types(frame)).toEqual(["highlight"]);
});

test("the eraser erases with the pen, whole drawings or parts of them, and Undo and Redo take it back", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  await endDrawing(frame);
  await pencilStroke(frame, line([0.2, 0.6], [0.6, 0.6]));
  await endDrawing(frame);
  expect(await types(frame)).toEqual(["ink", "ink"]);

  await frame.locator("#pdflionEditorEraserButton").tap();
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionErasing/);
  // Object mode: across the first drawing.
  await pencilStroke(frame, line([0.4, 0.2], [0.4, 0.4]));
  await expect.poll(() => drawings(frame)).toMatchObject([{ type: "ink", strokes: 1 }]);
  const undo = frame.locator("#pdflionUndo");
  await undo.tap();
  await expect.poll(() => types(frame)).toEqual(["ink", "ink"]);
  await frame.locator("#pdflionRedo").tap();
  await expect.poll(() => types(frame)).toEqual(["ink"]);

  // Line mode cuts the second drawing into two.
  await frame.locator('input[name="pdflionEraserMode"][value="line"]').tap();
  await pencilStroke(frame, line([0.4, 0.5], [0.4, 0.7]));
  await expect
    .poll(() => drawings(frame))
    .toMatchObject([
      { type: "ink", strokes: 1 },
      { type: "ink", strokes: 1 },
    ]);
  await undo.tap();
  await expect.poll(() => drawings(frame)).toMatchObject([{ type: "ink", strokes: 1 }]);
});

test("a hovering pen moves the eraser's circle, and erases nothing", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  await endDrawing(frame);
  await frame.locator("#pdflionEditorEraserButton").tap();

  const cursor = frame.locator("#pdflionEraserCursor");
  await expect(cursor).toBeHidden();
  await pencilHover(frame, line([0.4, 0.2], [0.4, 0.4]));
  await expect(cursor).toBeVisible();
  const where = await cursor.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  });
  const expected = await frame.evaluate((selector) => {
    // The hover's last place: 0.4 across and 0.4 down the page's part in view.
    const page = /** @type {Element} */ (document.querySelector(selector)).getBoundingClientRect();
    const view = /** @type {Element} */ (
      document.getElementById("viewerContainer")
    ).getBoundingClientRect();
    const top = Math.max(page.top, view.top, 0);
    const bottom = Math.min(page.bottom, view.bottom, innerHeight);
    return { x: page.left + page.width * 0.4, y: top + (bottom - top) * 0.4 };
  }, FIRST_PAGE);
  expect(where.x).toBeCloseTo(expected.x, 0);
  expect(where.y).toBeCloseTo(expected.y, 0);
  expect(await types(frame)).toEqual(["ink"]);
});

test("with pen-only drawing, fingers draw and erase nothing and reach none of pdf.js's layers, until it's off", async ({
  page,
  browserName,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  await endDrawing(frame);
  expect(await penOnlyShown(frame)).toBe("true");

  await countLayerPresses(frame);
  const moves = (await fingerDrag(frame, line([0.2, 0.5], [0.6, 0.55]))).filter(
    ({ type }) => type === "touchmove",
  );
  expect(
    moves.some(({ cancelled }) => cancelled),
    "the browser would scroll",
  ).toBe(false);
  expect(await layerPresses(frame)).toBe(0);
  expect(await types(frame)).toEqual(["ink"]);

  if (browserName === "chromium") {
    // Trusted touches really scroll, and still draw nothing.
    const scrolled = () =>
      frame.evaluate(() => document.getElementById("viewerContainer")?.scrollTop ?? 0);
    const before = await scrolled();
    const from = await inViewer(frame, [0.5, 0.7]);
    const touch = await touchscreen(page);
    await touch.swipe(Array.from({ length: 10 }, (_, i) => ({ x: from.x, y: from.y - i * 20 })));
    await expect.poll(scrolled).toBeGreaterThan(before + 50);
    expect(await types(frame)).toEqual(["ink"]);
  }

  // The eraser leaves fingers alone too.
  await frame.locator("#pdflionEditorEraserButton").tap();
  await frame.evaluate(() => document.getElementById("viewerContainer")?.scrollTo(0, 0));
  await fingerDrag(frame, line([0.4, 0.2], [0.4, 0.4]));
  expect(await types(frame)).toEqual(["ink"]);

  // Turned off in the ⋮ menu, fingers erase, and draw with Pencil.
  await frame.locator("#secondaryToolbarToggleButton").tap();
  await frame.locator("#pdflionSecondaryPenOnly").tap();
  expect(await penOnlyShown(frame)).toBe("false");
  await expect
    .poll(() => storedToolSettings(page))
    .toMatchObject({ penOnly: false, penOnlyChosen: true });
  await fingerDrag(frame, line([0.4, 0.2], [0.4, 0.4]));
  await expect.poll(() => types(frame)).toEqual([]);
  // pdf.js takes the pointer that drew first in a tool, until the user
  // chooses a tool again (CurrentPointers in src/display/editor/tools.js).
  await frame.locator("#pdflionEditorEraserButton").tap();
  await frame.locator("#editorInkButton").tap();
  await fingerDrag(frame, line([0.2, 0.5], [0.6, 0.55]));
  await endDrawing(frame);
  expect(await types(frame)).toEqual(["ink"]);

  // Chosen, it stays off for the next pen.
  await endDrawing(frame);
  await pencilStroke(frame, line([0.2, 0.7], [0.6, 0.7]));
  expect(await penOnlyShown(frame)).toBe("false");
});

test("a palm resting on the page while the pen draws scrolls nothing, nor does it end the stroke", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  // pdf.js's pinching listens on window, after everything else.
  await frame.evaluate(() => {
    /** @type {any} */ (window).touchStarts = 0;
    window.addEventListener("touchstart", () => /** @type {any} */ ((window).touchStarts += 1));
  });

  const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: 2 };
  const palm = { pointerType: /** @type {const} */ ("touch"), pointerId: 12, identifier: 12 };
  const events = await dispatch(frame, FIRST_PAGE, [
    { ...pen, type: "pointerdown", at: [0.2, 0.3] },
    { ...pen, type: "pointermove", at: [0.3, 0.32] },
    { ...palm, type: "pointerdown", at: [0.8, 0.8] },
    { ...palm, type: "touchstart", at: [0.8, 0.8] },
    { ...pen, type: "pointermove", at: [0.4, 0.34] },
    { ...palm, type: "pointermove", at: [0.8, 0.75] },
    { ...palm, type: "touchmove", at: [0.8, 0.75] },
    { ...pen, type: "pointermove", at: [0.5, 0.36] },
    { ...palm, type: "touchmove", at: [0.8, 0.7] },
    { ...pen, type: "pointermove", at: [0.6, 0.38] },
    { ...pen, type: "pointerup", at: [0.6, 0.38] },
    { ...palm, type: "pointerup", at: [0.8, 0.7] },
    { ...palm, type: "touchend", at: [0.8, 0.7] },
  ]);

  expect(
    events.filter(({ type }) => type === "touchmove").map(({ cancelled }) => cancelled),
  ).toEqual([true, true]);
  expect(await frame.evaluate(() => /** @type {any} */ (window).touchStarts)).toBe(0);
  await endDrawing(frame);
  const [drawing, ...more] = await frame.evaluate(() =>
    [
      ...PDFViewerApplication.pdfViewer._layerProperties.annotationEditorUIManager.getEditors(0),
    ].map((/** @type {any} */ editor) =>
      editor.serialize(true).paths.points.map((/** @type {any} */ points) => points.length),
    ),
  );
  expect(more).toEqual([]);
  // One stroke, along the pen's five places, as x and y pairs at least.
  expect(drawing).toHaveLength(1);
  expect(drawing[0]).toBeGreaterThanOrEqual(10);

  // Once the pen is up, a finger's touchmoves are left alone again.
  const after = await fingerDrag(frame, line([0.2, 0.5], [0.3, 0.5], 2));
  expect(after.some(({ type, cancelled }) => type === "touchmove" && cancelled)).toBe(false);
});

test("the pen's own touches on a page start no pan in Pencil and Highlight, but fingers' do", async ({
  page,
}) => {
  const frame = await openPaper(page);
  /** @param {"stylus" | "direct"} touchType */
  const startCancelled = async (touchType) => {
    const [start] = await dispatch(frame, FIRST_PAGE, [
      { type: "touchstart", at: [0.3, 0.3], identifier: 31, touchType },
      { type: "touchend", at: [0.3, 0.3], identifier: 31, touchType },
    ]);
    return start.cancelled;
  };
  await frame.locator("#editorInkButton").tap();
  // Its first stroke turns pen-only drawing on, after which fingers scroll.
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  expect(await penOnlyShown(frame)).toBe("true");
  expect(await startCancelled("stylus")).toBe(true);
  expect(await startCancelled("direct")).toBe(false);

  await frame.locator("#editorHighlightButton").tap();
  expect(await startCancelled("stylus")).toBe(true);
  expect(await startCancelled("direct")).toBe(false);

  // With no tool on, the pen scrolls as a finger does.
  await frame.evaluate(() =>
    PDFViewerApplication.eventBus.dispatch("switchannotationeditormode", { source: null, mode: 0 }),
  );
  await expect
    .poll(() => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode))
    .toBe(0);
  expect(await startCancelled("stylus")).toBe(false);
});

test("a pen draws nothing with no tool on", async ({ page }) => {
  const frame = await openPaper(page);
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.4]));
  expect(await types(frame)).toEqual([]);
  // A pen on a page turns pen-only drawing on all the same.
  expect(await penOnlyShown(frame)).toBe("true");
});

test("Pencil saves as a favourite, also where its colour takes an alpha channel", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await frame.locator("#pdflionSaveInkFavourite").tap();
  await expect(frame.locator("#pdflionSaveInkFavourite")).toHaveText("Saved");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const database = await new Promise((resolve, reject) => {
          const open = indexedDB.open("pdflion");
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        const favourites = await new Promise((resolve) => {
          const get = database.transaction("settings").objectStore("settings").get("favourites");
          get.onsuccess = () => resolve(get.result);
        });
        database.close();
        return favourites;
      }),
    )
    .toEqual([{ tool: "ink", color: "#000000", thickness: 1, opacity: 1 }]);
  // Picked with a tap, it draws in its colour.
  await frame.locator("#editorInkButton").tap();
  const favourite = frame.locator("#pdflionFavourites > .pdflionFavourite");
  await favourite.tap();
  await expect(favourite).toHaveAttribute("aria-pressed", "true");
});

test("the eraser erases a free highlight with the pen, in either mode", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorHighlightButton").tap();
  // Across the margin, where there's no text to highlight.
  await pencilStroke(frame, line([0.03, 0.3], [0.03, 0.6]));
  await expect.poll(() => types(frame)).toEqual(["highlight"]);

  await frame.locator("#pdflionEditorEraserButton").tap();
  await frame.locator('input[name="pdflionEraserMode"][value="line"]').tap();
  await pencilStroke(frame, line([0.01, 0.45], [0.06, 0.45]));
  await expect.poll(() => types(frame)).toEqual([]);
  await frame.locator("#pdflionUndo").tap();
  await expect.poll(() => types(frame)).toEqual(["highlight"]);
});

/**
 * A pen's press that the browser takes over, as Safari does when it starts to
 * pan: a press and moves, and pointercancel rather than a lift.
 *
 * @param {Frame} frame
 * @param {[number, number][]} points on the first page
 */
const cancelledStroke = (frame, points) =>
  dispatch(frame, FIRST_PAGE, [
    ...strokeSteps(points, { pointerType: "pen", pointerId: 2 }).slice(0, -1),
    { type: "pointercancel", at: /** @type {[number, number]} */ (points.at(-1)), pointerType: "pen", pointerId: 2, button: -1 },
  ]);

test("after a cancelled Highlight stroke the pen still draws, in that tool and the next", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await frame.locator("#editorHighlightButton").tap();
  await cancelledStroke(frame, line([0.03, 0.2], [0.03, 0.4]));
  await expect.poll(() => types(frame)).toEqual(["highlight"]);
  await expect(frame.locator(".annotationEditorLayer.drawing")).toHaveCount(0);

  await pencilStroke(frame, line([0.03, 0.5], [0.03, 0.7]), { pointerId: 3 });
  await expect.poll(() => types(frame)).toEqual(["highlight", "highlight"]);

  await cancelledStroke(frame, line([0.97, 0.2], [0.97, 0.4]));
  await frame.locator("#editorInkButton").tap();
  await expect(frame.locator("#editorInkButton")).toHaveClass(/toggled/);
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.4]), { pointerId: 4 });
  await expect.poll(() => types(frame)).toEqual(["highlight", "highlight", "highlight", "ink"]);
});

test("after a cancelled press the pen's next one counts, with Pencil and pdf.js's Text", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await cancelledStroke(frame, line([0.2, 0.2], [0.6, 0.2]));
  await expect.poll(() => types(frame)).toEqual(["ink"]);
  await pencilStroke(frame, line([0.2, 0.4], [0.6, 0.4]), { pointerId: 3 });
  await expect.poll(() => types(frame)).toEqual(["ink", "ink"]);

  await pdfjsTextMode(frame);
  await cancelledStroke(frame, [[0.2, 0.6]]);
  await pencilStroke(frame, [[0.2, 0.7]], { pointerId: 4 });
  await expect.poll(() => types(frame)).toEqual(["ink", "ink", "freetext"]);
});

test("a pen's press ends a stroke whose lift never came", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorHighlightButton").tap();
  await dispatch(
    frame,
    FIRST_PAGE,
    strokeSteps(line([0.03, 0.2], [0.03, 0.4]), { pointerType: "pen", pointerId: 2 }).slice(0, -1),
  );
  await frame.locator("#editorInkButton").tap();
  await expect(frame.locator("#editorInkButton")).toHaveClass(/toggled/);
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.4]), { pointerId: 3 });
  await expect.poll(() => types(frame)).toEqual(["highlight", "ink"]);

  await dispatch(
    frame,
    FIRST_PAGE,
    strokeSteps(line([0.2, 0.5], [0.6, 0.5]), { pointerType: "pen", pointerId: 5 }).slice(0, -1),
  );
  await pencilStroke(frame, line([0.2, 0.7], [0.6, 0.7]), { pointerId: 6 });
  // Both strokes are there, in one drawing, since the second came at once.
  await expect
    .poll(async () => (await drawings(frame)).reduce((sum, { strokes }) => sum + strokes, 0))
    .toBe(3);
});

test("the pen draws after fingers pinched, whose pointers Safari may cancel", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  /**
   * A stroke as Safari sends a Pencil's: Pointer Events, and Touch Events
   * marked `stylus`.
   * @param {number} y
   * @param {number} id
   */
  const penStroke = (y, id) => {
    const pen = { pointerType: /** @type {const} */ ("pen"), pointerId: id, identifier: id };
    const stylus = { ...pen, touchType: /** @type {const} */ ("stylus") };
    const points = line([0.2, y], [0.6, y]);
    const last = /** @type {[number, number]} */ (points.at(-1));
    return dispatch(frame, FIRST_PAGE, [
      { ...pen, type: "pointerdown", at: points[0] },
      { ...stylus, type: "touchstart", at: points[0] },
      ...points.slice(1).flatMap((at) => [
        { ...pen, type: "pointermove", at },
        { ...stylus, type: "touchmove", at },
      ]),
      { ...pen, type: "pointerup", at: last },
      { ...stylus, type: "touchend", at: last },
    ]);
  };
  /**
   * Two fingers moving apart or together, which pdf.js's TouchManager zooms
   * by, then lifting, or cancelled.
   * @param {boolean} apart
   * @param {"pointerup" | "pointercancel"} lift
   */
  const pinch = (apart, lift) => {
    const fingers = [11, 12].map((id) => ({
      pointerType: /** @type {const} */ ("touch"),
      pointerId: id,
      identifier: id,
    }));
    /**
     * @param {number} step 0 to 4
     * @returns {[number, number][]} where each finger is
     */
    const places = (step) => {
      const half = apart ? 0.1 + step * 0.03 : 0.22 - step * 0.03;
      return [
        [0.5 - half, 0.5],
        [0.5 + half, 0.5],
      ];
    };
    /** @type {import("./input.js").Step[]} */
    const steps = fingers.flatMap((finger, i) => [
      { ...finger, type: "pointerdown", at: places(0)[i] },
      { ...finger, type: "touchstart", at: places(0)[i] },
    ]);
    for (let step = 1; step <= 4; step++) {
      for (const [i, finger] of fingers.entries()) {
        const at = places(step)[i];
        steps.push({ ...finger, type: "pointermove", at }, { ...finger, type: "touchmove", at });
      }
    }
    for (const [i, finger] of fingers.entries()) {
      const at = places(4)[i];
      steps.push({ ...finger, type: lift, at }, { ...finger, type: "touchend", at });
    }
    return dispatch(frame, FIRST_PAGE, steps);
  };
  const scale = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.currentScale);

  // A pen turns pen-only drawing on, so that fingers pinch with Pencil on.
  await penStroke(0.2, 2);
  await expect.poll(() => types(frame)).toEqual(["ink"]);
  // WebKit kept the listeners pdf.js stops presses with during a pinch, when
  // it had collected their AbortSignal.any() signal, so it took a few pinches.
  for (let round = 0; round < 4; round++) {
    const before = await scale();
    await pinch(round % 2 === 0, round < 2 ? "pointerup" : "pointercancel");
    await expect.poll(scale).not.toBe(before);
    // Once pdf.js has drawn the page at the new zoom, during which its
    // loading icon would take the pen's press, and the pages have settled
    // back from where the pinch held them.
    await frame.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await frame.waitForFunction(() => {
      const { container } = PDFViewerApplication.pdfViewer;
      const { div } = PDFViewerApplication.pdfViewer.getPageView(0);
      return (
        !div.classList.contains("loading") &&
        div.querySelector(".annotationEditorLayer.inkEditing") &&
        container.getAnimations().length === 0
      );
    });
    // A drawing each, of one stroke, so that a failure tells a stroke that
    // joined the last drawing from one that drew nothing. On CI's WebKit the
    // first stroke after a pinch now and then drew nothing, so it draws once
    // more, a little lower: what WebKit did kept every later stroke from
    // drawing too.
    let attempt = 0;
    await expect(async () => {
      await penStroke(0.3 + round * 0.1 + attempt * 0.03, 20 + round * 10 + attempt++);
      await expect
        .poll(async () => (await drawings(frame)).map(({ strokes }) => strokes), { timeout: 4000 })
        .toEqual(Array(round + 2).fill(1));
    }).toPass({ timeout: 10_000 });
  }

  // What WebKit did: a listener added with such a signal outlived its abort.
  const heard = await frame.evaluate(async () => {
    let calls = 0;
    for (let round = 0; round < 40; round++) {
      const source = new AbortController();
      (() => {
        const signal = AbortSignal.any([new AbortController().signal, source.signal]);
        window.addEventListener("pdflion-test", () => calls++, { signal });
      })();
      for (let i = 0; i < 200; i++) new Array(100_000).fill(i);
      await new Promise((resolve) => setTimeout(resolve, 50));
      source.abort();
      window.dispatchEvent(new Event("pdflion-test"));
    }
    return calls;
  });
  expect(heard).toBe(0);
});

test("the eraser saves as a favourite, which erases with its mode and size", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  await expect.poll(() => types(frame)).toEqual(["ink"]);

  await frame.locator("#pdflionEditorEraserButton").tap();
  await frame.locator('input[name="pdflionEraserMode"][value="line"]').tap();
  await frame.locator("#pdflionSaveEraserFavourite").tap();
  const favourite = frame.locator('#pdflionFavourites > .pdflionFavourite[data-tool="eraser"]');
  await expect(favourite).toHaveAttribute("aria-pressed", "true");
  await expect(favourite).toHaveAttribute("title", "Eraser, Line, 10 pt");
  // The option box closes with the eraser, and stays closed for the favourite.
  await frame.locator("#pdflionEditorEraserButton").tap();
  await expect(favourite).toHaveAttribute("aria-pressed", "false");

  await favourite.tap();
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionErasing/);
  await expect(frame.locator("#pdflionEditorEraserParamsToolbar")).toBeHidden();
  // Line mode cuts the drawing in two.
  await pencilStroke(frame, line([0.4, 0.2], [0.4, 0.4]));
  await expect.poll(() => types(frame)).toEqual(["ink", "ink"]);
});

test("no drawing or highlight shows a box, or takes a press, with any tool on", async ({ page }) => {
  const frame = await openPaper(page);
  const margin = line([0.03, 0.3], [0.03, 0.6]);
  await frame.locator("#editorHighlightButton").tap();
  await pencilStroke(frame, margin);
  await expect.poll(() => types(frame)).toEqual(["highlight"]);
  await expect(frame.locator(".selectedEditor")).toHaveCount(0);
  await expect(frame.locator(".highlightEditor .editToolbar")).toBeHidden();
  await expect(frame.locator("svg.highlightOutline").first()).toBeHidden();

  // A press on the highlight draws another, rather than selecting it, also
  // within pdf.js's time for a double press.
  await pencilStroke(frame, margin);
  await expect.poll(() => types(frame)).toEqual(["highlight", "highlight"]);
  await expect(frame.locator(".selectedEditor")).toHaveCount(0);

  await frame.locator("#editorInkButton").tap();
  await expect(frame.locator("#editorInkButton")).toHaveClass(/toggled/);
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  await expect.poll(() => types(frame)).toEqual(["highlight", "highlight", "ink"]);

  // pdf.js's Text: a press on the drawing opens a text box, rather than selecting it.
  await pdfjsTextMode(frame);
  await pencilStroke(frame, [[0.4, 0.3]]);
  await expect.poll(() => types(frame)).toEqual(["highlight", "highlight", "ink", "freetext"]);
  await expect(frame.locator(".inkEditor.selectedEditor, .highlightEditor.selectedEditor")).toHaveCount(0);
});

test("Highlight and Pencil mark over a text box, which stays unselected", async ({ page }) => {
  const frame = await openPaper(page);
  await pdfjsTextMode(frame);
  await pencilStroke(frame, [[0.01, 0.3]]);
  await expect.poll(() => types(frame)).toEqual(["freetext"]);
  await page.keyboard.type("A comment");

  // Starting over the text box, whose text pdf.js keeps above the highlight.
  await frame.locator("#editorHighlightButton").tap();
  await expect(frame.locator("#editorHighlightButton")).toHaveClass(/toggled/);
  const across = line([0.03, 0.29], [0.07, 0.31]);
  const box = await frame.locator(".freeTextEditor").boundingBox();
  const start = await frame.evaluate(
    ([x, y]) => document.elementFromPoint(x, y)?.className,
    [/** @type {any} */ (box).x + 10, /** @type {any} */ (box).y + 5],
  );
  expect(start).toContain("textLayer");
  await pencilStroke(frame, across);
  await expect.poll(() => types(frame)).toEqual(["freetext", "highlight"]);
  await expect(frame.locator(".selectedEditor")).toHaveCount(0);

  await frame.locator("#editorInkButton").tap();
  await expect(frame.locator("#editorInkButton")).toHaveClass(/toggled/);
  await pencilStroke(frame, across);
  await expect.poll(() => types(frame)).toEqual(["freetext", "highlight", "ink"]);
  await expect(frame.locator(".selectedEditor")).toHaveCount(0);
});

test("Undo and Redo always show, so that choosing a tool doesn't shift the toolbar", async ({ page }) => {
  const frame = await openPaper(page);
  const undo = frame.locator("#pdflionUndo");
  const tool = frame.locator("#editorHighlightButton");
  await expect(undo).toBeVisible();
  await expect(undo).toBeDisabled();
  const before = await tool.boundingBox();

  await tool.tap();
  await expect(undo).toBeEnabled();
  expect(await tool.boundingBox()).toEqual(before);

  await tool.tap();
  await expect(undo).toBeDisabled();
  expect(await tool.boundingBox()).toEqual(before);
});

test("a favourite's menu edits it, and Update Favourite keeps its place", async ({ page }) => {
  const frame = await openPaper(page);
  const blue = { tool: "ink", color: "#1e66f5", thickness: 7, opacity: 1 };
  const eraser = { tool: "eraser", mode: "object", size: 10 };
  await frame.evaluate(
    (favourites) => window.pdflion.setToolSettings({ favourites }),
    [blue, eraser],
  );
  const button = frame.locator('#pdflionFavourites > .pdflionFavourite[data-tool="eraser"]');
  await expect(button).toHaveCount(1);
  await button.dispatchEvent("contextmenu");
  await page.getByRole("menuitem", { name: "Edit Favourite" }).click();

  await expect(frame.locator("#pdflionEditorEraserParamsToolbar")).toBeVisible();
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionErasing/);
  const update = frame.locator("#pdflionSaveEraserFavourite");
  await expect(update).toHaveText("Update Favourite");
  await frame.locator('input[name="pdflionEraserMode"][value="line"]').tap();
  await update.tap();
  await expect(frame.locator("#pdflionEditorEraserParamsToolbar")).toBeHidden();
  await expect(button).toHaveAttribute("title", "Eraser, Line, 10 pt");
  await expect(frame.locator("#pdflionFavourites > .pdflionFavourite").first()).toHaveAttribute("data-tool", "ink");
});
