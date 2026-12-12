/**
 * Fingers in the web app: taps on PDFLion's buttons, pinching, long presses,
 * and no zooming of the app itself.
 */
import {
  TRACEMONKEY,
  documentFrame,
  expect,
  homeFrame,
  openAppExplained,
  openFromHome,
  stripTabs,
  test,
} from "./pdflion.js";
import { dispatch, inViewer, line, longPress, pencilStroke, touchscreen } from "./input.js";

/** @typedef {import("./pdflion.js").Frame} Frame */
/** @typedef {import("./pdflion.js").Page} Page */

const NAME = "compressed.tracemonkey-pldi-09.pdf";

/**
 * Presses an element with a finger, as Pointer and Touch Events, and lifts
 * it after a while.
 *
 * @param {Frame} frame
 * @param {string} selector
 * @param {number} time in ms
 * @returns {Promise<boolean>} whether the lift's touchend was cancelled
 */
async function liftOf(frame, selector, time) {
  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 22, identifier: 22 };
  const events = await dispatch(frame, selector, [
    { ...finger, type: "pointerdown", at: [0.5, 0.5] },
    { ...finger, type: "touchstart", at: [0.5, 0.5] },
    { ...finger, type: "touchend", at: [0.5, 0.5], wait: time },
    { ...finger, type: "pointerup", at: [0.5, 0.5] },
  ]);
  return events.find(({ type }) => type === "touchend")?.cancelled ?? false;
}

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
 * @param {Page} page
 * @returns {Promise<string[]>} the items of the menu the shell shows
 */
const menuItems = (page) => page.locator(".menu:popover-open .item").allTextContents();

test("a tap on PDFLion's buttons does what a click does", async ({ page }) => {
  const frame = await openPaper(page);
  const outer = frame.locator("#outerContainer");

  await frame.locator("#pdflionPageOverview").tap();
  await expect(outer).toHaveClass(/pdflionPageOverview/);
  await frame.locator("#pdflionPageOverview").tap();
  await expect(outer).not.toHaveClass(/pdflionPageOverview/);

  const eraser = frame.locator("#pdflionEditorEraserButton");
  await eraser.tap();
  await expect(eraser).toHaveAttribute("aria-expanded", "true");
  await eraser.tap();
  await expect(eraser).toHaveAttribute("aria-expanded", "false");

  await frame.locator("#pdflionInsertPageButton").tap();
  await frame.locator("#pdflionInsertPage-lined").tap();
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.pagesCount)).toBe(15);

  // Home, and the strip's tabs and close buttons.
  await page.locator("#tabs .tab.home").tap();
  await homeFrame(page);
  // Home's frame is there from the start, so the strip says when it shows.
  await expect.poll(() => stripTabs(page)).toMatchObject([
    { home: true, active: true },
    { name: NAME, active: false },
  ]);
  await page.locator("#tabs .tab:not(.home)").tap();
  await expect.poll(() => stripTabs(page)).toMatchObject([{ active: false }, { active: true }]);
  await page.locator("#tabs .tab.home").tap();
  await expect.poll(() => stripTabs(page)).toMatchObject([{ active: true }, { active: false }]);
  await page.locator("#tabs .tab:not(.home) .close").tap();
  await expect.poll(() => stripTabs(page)).toMatchObject([{ home: true, active: true }]);
});

test("a pinch on the pages zooms the document, not the app, also with Pencil on", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "Only Chromium has trusted touches");
  const frame = await openPaper(page);
  await frame.locator("#editorInkButton").tap();
  // A pen turns pen-only drawing on, for fingers to pinch with Pencil on.
  await pencilStroke(frame, line([0.2, 0.3], [0.6, 0.3]));
  const scale = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.currentScale);
  const before = await scale();
  const toolbar = await frame.locator("#toolbarContainer").boundingBox();

  const touch = await touchscreen(page);
  await touch.pinch(await inViewer(frame, [0.5, 0.6]), 100, 300);
  await expect.poll(scale).toBeGreaterThan(before * 1.5);
  expect(await page.evaluate(() => visualViewport?.scale)).toBe(1);
  expect(await frame.evaluate(() => visualViewport?.scale)).toBe(1);
  expect(await frame.locator("#toolbarContainer").boundingBox()).toEqual(toolbar);
});

test("a long press on a favourite opens its menu without using it, and a drag after it closes it", async ({
  page,
}) => {
  const frame = await openPaper(page);
  const blue = { tool: "ink", color: "#1e66f5", thickness: 7, opacity: 1 };
  await frame.evaluate((blue) => window.pdflion.setToolSettings({ favourites: [blue] }), blue);
  const favourite = "#pdflionFavourites > .pdflionFavourite";
  await expect(frame.locator(favourite)).toHaveCount(1);
  const mode = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode);

  // A short press is a tap, which opens nothing.
  await longPress(frame, favourite, 100);
  await expect(page.locator(".menu")).toHaveCount(0);

  await longPress(frame, favourite);
  await expect.poll(() => menuItems(page)).toEqual(["Edit Favourite", "Remove Favourite"]);
  // The click that may follow the lift doesn't use the favourite.
  await frame.locator(favourite).dispatchEvent("click");
  expect(await mode()).toBe(0);
  // A tap elsewhere closes the menu.
  await frame.locator("#viewerContainer").tap({ position: { x: 20, y: 200 } });
  await expect(page.locator(".menu")).toHaveCount(0);

  // Its lift sends Safari no click, which would focus the frame and so close
  // the shell's menu.
  expect(await liftOf(frame, favourite, 700)).toBe(true);
  await expect.poll(() => menuItems(page)).toEqual(["Edit Favourite", "Remove Favourite"]);
  await frame.locator(favourite).dispatchEvent("dragstart");
  await expect(page.locator(".menu")).toHaveCount(0);

  // A press that moves is no long press.
  await dispatch(frame, favourite, [
    { type: "pointerdown", at: [0.5, 0.5], pointerType: "touch", pointerId: 30 },
    { type: "pointermove", at: [0.5, 3], pointerType: "touch", pointerId: 30, wait: 100 },
    { type: "pointerup", at: [0.5, 3], pointerType: "touch", pointerId: 30, wait: 600 },
  ]);
  await expect(page.locator(".menu")).toHaveCount(0);

  // Then a tap uses it.
  await frame.locator(favourite).tap();
  await expect.poll(mode).toBe(15);
});

test("a finger that holds a favourite drags it onto another, which closes its menu", async ({
  page,
}) => {
  const frame = await openPaper(page);
  const blue = { tool: "ink", color: "#1e66f5", thickness: 7, opacity: 1 };
  const red = { tool: "ink", color: "#d20f39", thickness: 7, opacity: 1 };
  await frame.evaluate((favourites) => window.pdflion.setToolSettings({ favourites }), [blue, red]);
  const favourite = "#pdflionFavourites > .pdflionFavourite";
  await expect(frame.locator(favourite)).toHaveCount(2);
  const colours = () =>
    frame
      .locator(favourite)
      .evaluateAll((buttons) =>
        buttons.map((button) => button.style.getPropertyValue("--pdflion-favourite-color")),
      );
  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 41 };

  // Held, it shows its menu, and isn't the browser's to drag meanwhile.
  await dispatch(frame, favourite, [{ ...finger, type: "pointerdown", at: [0.5, 0.5] }]);
  await expect(frame.locator(favourite).first()).toHaveJSProperty("draggable", false);
  await expect.poll(() => menuItems(page)).toEqual(["Edit Favourite", "Remove Favourite"]);
  // Then it moves past the other, whose right half it's dropped on.
  const moved = await dispatch(frame, favourite, [
    { ...finger, type: "pointermove", at: [0.9, 0.5] },
    { ...finger, type: "pointermove", at: [1.8, 0.5], wait: 50 },
  ]);
  expect(moved.map(({ cancelled }) => cancelled)).toEqual([false, false]);
  await expect(page.locator(".menu")).toHaveCount(0);
  await expect(frame.locator(".pdflionFavourite.pdflionDropAfter")).toHaveCount(1);
  await dispatch(frame, favourite, [{ ...finger, type: "pointerup", at: [1.8, 0.5] }]);
  await expect.poll(colours).toEqual([red.color, blue.color]);
  await expect(frame.locator(".pdflionDragged, .pdflionDropAfter")).toHaveCount(0);
  await expect(frame.locator(favourite).first()).toHaveJSProperty("draggable", true);

  // Lifted where there's no favourite, nothing moves.
  await dispatch(frame, favourite, [
    { ...finger, type: "pointerdown", at: [0.5, 0.5] },
    { ...finger, type: "pointermove", at: [0.5, 5], wait: 600 },
    { ...finger, type: "pointerup", at: [0.5, 5] },
  ]);
  await expect(page.locator(".menu")).toHaveCount(0);
  expect(await colours()).toEqual([red.color, blue.color]);
});

test("a pinch on a trackpad zooms the document, and a pinch with fingers is pdf.js's", async ({
  page,
}) => {
  const frame = await openPaper(page);
  const scale = () => frame.evaluate(() => PDFViewerApplication.pdfViewer.currentScale);
  const before = await scale();
  /** Safari's gesture events, which a pinch on a trackpad brings alone. */
  const pinch = (/** @type {number[]} */ scales) =>
    frame.evaluate((scales) => {
      const page = /** @type {Element} */ (
        document.querySelector('#viewerContainer .page[data-page-number="1"]')
      );
      const box = page.getBoundingClientRect();
      const at = { clientX: box.left + box.width / 2, clientY: box.top + 100 };
      const types = ["gesturestart", ...scales.slice(1, -1).map(() => "gesturechange"), "gestureend"];
      return types.map((type, index) => {
        const event = Object.assign(new Event(type, { bubbles: true, cancelable: true }), at, {
          scale: scales[index],
        });
        return !page.dispatchEvent(event);
      });
    }, scales);

  expect(await pinch([1, 1.5, 2, 2])).toEqual([true, true, true, true]);
  await expect.poll(scale).toBeCloseTo(before * 2, 1);
  expect(await frame.evaluate(() => visualViewport?.scale)).toBe(1);

  // With a finger on the screen, the gesture is the fingers', which
  // pdf.js's TouchManager pinches. Safari mustn't zoom the app meanwhile.
  const zoomed = await scale();
  const firstPage = '#viewerContainer .page[data-page-number="1"]';
  await dispatch(frame, firstPage, [{ type: "touchstart", at: [0.5, 0.2], identifier: 51 }]);
  expect(await pinch([1, 2, 2])).toEqual([true, true, true]);
  expect(await scale()).toBe(zoomed);

  // A finger whose end never came, long ago, is no longer on the screen.
  await page.waitForTimeout(700);
  expect(await pinch([1, 0.5, 0.5])).toEqual([true, true, true]);
  await expect.poll(scale).toBeCloseTo(zoomed / 2, 1);
  await dispatch(frame, firstPage, [{ type: "touchend", at: [0.5, 0.2], identifier: 51 }]);
});

test("a pinch keeps the paper under the fingers, also where the pages can't scroll", async ({
  page,
}) => {
  const frame = await openPaper(page);
  /**
   * @param {number} at a share of the view's width
   * @returns {Promise<{ scale: number, share: number, shifted: boolean, settling: number }>}
   *   the zoom, the share of the first page's width there, whether the
   *   pages are moved past where they scroll, and whether they're settling
   *   back
   */
  const state = (at) =>
    frame.evaluate((at) => {
      const { pdfViewer } = PDFViewerApplication;
      const { container } = pdfViewer;
      // Where the container is unmoved: a pinch may move it.
      const parent = /** @type {Element} */ (container.offsetParent).getBoundingClientRect();
      const x = parent.left + container.offsetLeft + container.offsetWidth * at;
      const page = pdfViewer.getPageView(0).div;
      const box = page.getBoundingClientRect();
      return {
        scale: pdfViewer.currentScale,
        share: (x - box.left - page.clientLeft) / page.clientWidth,
        shifted: !!container.style.translate,
        settling: container.getAnimations().length,
      };
    }, at);
  /**
   * Two fingers about a point, from one distance apart to another, in
   * shares of the view's width.
   *
   * @param {number} at
   * @param {number} from
   * @param {number} to
   * @returns {import("./input.js").Step[]}
   */
  const pinch = (at, from, to) => {
    /** @type {import("./input.js").Step[]} */
    const steps = [];
    for (let i = 0; i <= 12; i++) {
      const apart = (from + ((to - from) * i) / 12) / 2;
      const type = i === 0 ? "touchstart" : "touchmove";
      steps.push(
        {
          type,
          at: [at - apart, 0.3],
          identifier: 1,
          pointerType: "touch",
          pointerId: 1,
        },
        {
          type,
          at: [at + apart, 0.3],
          identifier: 2,
          pointerType: "touch",
          pointerId: 2,
        },
      );
    }
    return steps;
  };
  const before = await state(0.7);

  // Smaller than the view, where pdf.js keeps the page centred.
  await dispatch(frame, "#viewerContainer", pinch(0.7, 0.22, 0.1));
  const held = await state(0.7);
  expect(held.scale).toBeLessThan(before.scale * 0.7);
  expect(held.share).toBeCloseTo(before.share, 2);
  expect(held.shifted).toBe(true);
  // The pages settle back, centred, once the fingers lift.
  const lift = {
    type: "touchend",
    at: /** @type {[number, number]} */ ([0.5, 0.3]),
    identifier: 1,
  };
  // Counted as they start, since a slow runner may read them only once
  // they're over.
  await frame.evaluate(() => {
    const container = /** @type {HTMLElement & { settles?: number }} */ (document.querySelector("#viewerContainer"));
    const animate = container.animate;
    container.settles = 0;
    container.animate = (...args) => {
      container.settles = (container.settles ?? 0) + 1;
      return animate.apply(container, args);
    };
  });
  await dispatch(frame, "#viewerContainer", [lift]);
  expect((await state(0.7)).shifted).toBe(false);
  expect(
    await frame.evaluate(
      () => /** @type {HTMLElement & { settles?: number }} */ (document.querySelector("#viewerContainer")).settles,
    ),
  ).toBe(1);
  await expect.poll(async () => (await state(0.7)).settling).toBe(0);
  expect((await state(0.7)).share).not.toBeCloseTo(before.share, 1);

  // Larger than the view, where the pages scroll: about the middle of the
  // page, which is centred.
  const settled = await state(0.5);
  await dispatch(frame, "#viewerContainer", pinch(0.5, 0.1, 0.3));
  const zoomed = await state(0.5);
  expect(zoomed.scale).toBeGreaterThan(before.scale);
  expect(zoomed.share).toBeCloseTo(settled.share, 2);
  expect(zoomed.shifted).toBe(false);
  await dispatch(frame, "#viewerContainer", [lift]);
});

test("a long press on a Home card or a tab opens its menu", async ({ page }) => {
  await openPaper(page);
  const frame = await documentFrame(page, NAME);
  await page.locator("#tabs .tab.home").tap();
  const home = await homeFrame(page);

  await longPress(home, ".card");
  await expect.poll(() => menuItems(page)).toEqual(["Open", "Share…", "Rename…", "Delete…"]);
  // Its tab stays Home.
  expect((await stripTabs(page)).find(({ active }) => active)?.home).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".menu")).toHaveCount(0);

  // The lift of a long press sends Safari no click, which would focus Home's
  // frame and so close the shell's menu. A tap's lift still does.
  expect(await liftOf(home, ".card", 700)).toBe(true);
  await expect.poll(() => menuItems(page)).toEqual(["Open", "Share…", "Rename…", "Delete…"]);
  await page.keyboard.press("Escape");
  expect(await liftOf(home, ".card", 100)).toBe(false);
  await expect(page.locator(".menu")).toHaveCount(0);

  await longPress(page.mainFrame(), "#tabs .tab:not(.home)");
  await expect.poll(() => menuItems(page)).toEqual(["Close Tab", "Close Other Tabs", "Share…"]);
});

test("Select mode toggles pages with taps, and a long press opens the thumbnails' menu", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#viewsManagerToggleButton").tap();
  const thumbnail = (/** @type {number} */ number) =>
    `#thumbnailsView .thumbnail[page-number="${number}"] > .thumbnailImageContainer`;
  /** @returns {Promise<number[]>} the pages selected */
  const selected = () =>
    frame.evaluate(() =>
      [...document.querySelectorAll("#thumbnailsView > .thumbnail > input:checked")].map((input) =>
        Number(input.parentElement?.getAttribute("page-number")),
      ),
    );
  await expect(frame.locator(thumbnail(2))).toBeVisible();

  // A tap selects the page alone.
  await frame.locator(thumbnail(2)).tap();
  await expect.poll(selected).toEqual([2]);
  const select = frame.locator("#pdflionSelectPages");
  await expect(select).toHaveText("Select");
  await select.tap();
  await expect(select).toHaveText("Done");
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionSelectingPages/);
  await frame.locator(thumbnail(1)).tap();
  await expect.poll(selected).toEqual([1, 2]);
  await frame.locator(thumbnail(2)).tap();
  await expect.poll(selected).toEqual([1]);
  await select.tap();
  await expect(frame.locator("#outerContainer")).not.toHaveClass(/pdflionSelectingPages/);

  // The page's own menu, on the page pressed, selected alone.
  await frame.locator(thumbnail(2)).scrollIntoViewIfNeeded();
  await longPress(frame, thumbnail(2));
  const menu = frame.locator("#pdflionPageMenu");
  await expect(menu).toBeVisible();
  await expect.poll(selected).toEqual([2]);
  await expect(menu.locator("button:visible")).toHaveText([
    "Cut",
    "Copy",
    "Paste Before",
    "Paste After",
    "Delete",
    "Rotate Left",
    "Rotate Right",
    "Insert Page",
    "Recognise Text",
    "Export Pages…",
    "Select All",
    "Select Pages",
  ]);
  await menu.getByRole("menuitem", { name: "Insert Page" }).tap();
  await expect(menu.locator("#pdflionThumbnailMenuBackgrounds")).toBeVisible();
  await menu.getByRole("menuitem", { name: "Select Pages" }).tap();
  await expect(menu).toHaveCount(0);
  await expect(frame.locator("#outerContainer")).toHaveClass(/pdflionSelectingPages/);
});

test("a pinch or a double tap on the toolbar, the strip or Home zooms nothing", async ({
  page,
}) => {
  const frame = await openPaper(page);
  await page.locator("#tabs .tab.home").tap();
  const home = await homeFrame(page);

  /**
   * @param {Frame} where
   * @param {string} selector
   * @param {string} container where its touch-action is set, which browsers
   *   combine with its elements' own
   * @returns {Promise<{ touchAction: string, pinchStopped: boolean }>}
   *   whether a double tap would zoom there, and whether a pinch's start was
   *   stopped, which in Safari would zoom the app
   */
  const zooming = (where, selector, container) =>
    where
      .locator(selector)
      .first()
      .evaluate((element, container) => {
        const gesture = new Event("gesturestart", { bubbles: true, cancelable: true });
        element.dispatchEvent(gesture);
        const { touchAction } = getComputedStyle(
          /** @type {Element} */ (element.closest(container)),
        );
        return { touchAction, pinchStopped: gesture.defaultPrevented };
      }, container);

  const neither = { touchAction: "manipulation", pinchStopped: true };
  expect(await zooming(frame, "#pdflionPageOverview", "#toolbarContainer")).toEqual(neither);
  expect(await zooming(page.mainFrame(), "#tabs .tab", "body")).toEqual(neither);
  expect(await zooming(home, ".card", "html")).toEqual(neither);
  // On the pages, a pinch zooms the document (see the trackpad's test).
  expect((await zooming(frame, "#viewerContainer .page", "html")).pinchStopped).toBe(true);
});

test("in Page Scrolling, a swipe or a tap beside the page turns it", async ({ page }) => {
  const frame = await openPaper(page);
  await frame.locator("#secondaryToolbarToggleButton").tap();
  await frame.locator("#scrollPage").tap();
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.pdfViewer.scrollMode)).toBe(3);
  const current = () => frame.evaluate(() => PDFViewerApplication.page);
  /** @param {number} number the page's @param {[number, number][]} points */
  const swipe = (number, points) =>
    dispatch(
      frame,
      `#viewerContainer .page[data-page-number="${number}"]`,
      points.flatMap((at, i) => [
        { type: i === 0 ? "touchstart" : i === points.length - 1 ? "touchend" : "touchmove", at, identifier: 3 },
      ]),
    );

  await swipe(1, line([0.8, 0.5], [0.2, 0.52], 6));
  await expect.poll(current).toBe(2);
  await swipe(2, line([0.2, 0.5], [0.8, 0.5], 6));
  await expect.poll(current).toBe(1);
  // Mostly down, it isn't a swipe across.
  await swipe(1, line([0.5, 0.2], [0.6, 0.8], 6));
  expect(await current()).toBe(1);

  // A tap beside the page, which Page Fit leaves room for.
  await frame.evaluate(() => {
    PDFViewerApplication.pdfViewer.currentScaleValue = "page-fit";
  });
  const container = frame.locator("#viewerContainer");
  const box = /** @type {{ width: number, height: number }} */ (await container.boundingBox());
  const pageBox = /** @type {{ x: number, width: number }} */ (
    await frame.locator('#viewerContainer .page[data-page-number="1"]').boundingBox()
  );
  expect(pageBox.x + pageBox.width).toBeLessThan(box.width - 20);
  await container.click({ position: { x: box.width - 10, y: box.height / 2 } });
  await expect.poll(current).toBe(2);
  await container.click({ position: { x: 10, y: box.height / 2 } });
  await expect.poll(current).toBe(1);

  // With Pencil on, which fingers draw with, a swipe draws instead.
  await frame.locator("#editorInkButton").click();
  await expect(frame.locator("#editorInkButton")).toHaveClass(/toggled/);
  await expect
    .poll(() => frame.evaluate(() => PDFViewerApplication.pdfViewer.annotationEditorMode))
    .toBe(15);
  await swipe(1, line([0.8, 0.5], [0.2, 0.52], 6));
  expect(await current()).toBe(1);
});

test("the pages have a scrollbar of their own, whose thumb a finger drags", async ({ page }) => {
  const frame = await openPaper(page);
  const thumb = frame.locator("#pdflionScrollbar .pdflionScrollThumb");
  await expect(thumb).toBeVisible();
  const scrollTop = () =>
    frame.evaluate(() => document.getElementById("viewerContainer")?.scrollTop ?? 0);
  const top = await scrollTop();
  const before = await thumb.boundingBox();

  const finger = { pointerType: /** @type {const} */ ("touch"), pointerId: 61 };
  await dispatch(frame, "#pdflionScrollbar .pdflionScrollThumb", [
    { ...finger, type: "pointerdown", at: [0.5, 0.5] },
    { ...finger, type: "pointermove", at: [0.5, 3] },
    { ...finger, type: "pointerup", at: [0.5, 3] },
  ]);
  await expect.poll(scrollTop).toBeGreaterThan(top + 100);
  // The thumb follows the pages, at the right.
  await expect.poll(async () => (await thumb.boundingBox())?.y).toBeGreaterThan(before?.y ?? 0);
  const frameWidth = await frame.evaluate(() => innerWidth);
  expect(Math.round((before?.x ?? 0) + (before?.width ?? 0))).toBe(frameWidth);
});

test("a finger that pulls up past the end by half the view adds a page there, on the background chosen", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await frame.evaluate(() => {
    const container = /** @type {HTMLElement} */ (document.getElementById("viewerContainer"));
    container.scrollTop = container.scrollHeight;
  });
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.page)).toBe(14);
  const finger = { identifier: 31 };
  /**
   * @param {number} to the share of the view it pulls up by, from near its bottom
   * @returns {Promise<string | null>} what the hint said before the lift
   */
  const pull = async (to) => {
    const steps = Array.from({ length: 10 }, (_, step) => ({
      ...finger,
      type: /** @type {const} */ ("touchmove"),
      at: /** @type {[number, number]} */ ([0.5, 0.95 - (to * (step + 1)) / 10]),
    }));
    await dispatch(frame, "#viewerContainer", [
      { ...finger, type: "touchstart", at: [0.5, 0.95] },
      ...steps,
    ]);
    const hint = frame.locator("#pdflionPullHint");
    const said = (await hint.isVisible()) ? await hint.textContent() : null;
    await dispatch(frame, "#viewerContainer", [
      { ...finger, type: "touchend", at: [0.5, 0.95 - to] },
    ]);
    return said;
  };

  // A short pull only hints.
  expect(await pull(0.3)).toBe("Pull up to add a page");
  await expect(frame.locator("#pdflionPullHint")).toBeHidden();
  await expect(frame.locator("#pdflionEndPage")).toHaveCount(0);

  // A long one asks for the background, and Esc cancels.
  expect(await pull(0.7)).toBe("Release to add a page");
  const sheet = frame.locator("#pdflionEndPage");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await frame.evaluate(() => PDFViewerApplication.pagesCount)).toBe(14);

  await pull(0.7);
  await frame.locator("#pdflionEndPage-lined").click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.pagesCount)).toBe(15);
  await expect.poll(() => frame.evaluate(() => PDFViewerApplication.page)).toBe(15);
});
