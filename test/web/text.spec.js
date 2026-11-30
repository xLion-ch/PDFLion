/**
 * PDFLion's text tool in the web app: text boxes that wrap, resize and move,
 * with bold, italic, underlined, coloured and sized text and lists, saved as
 * annotations that open for editing again.
 */
import { TRACEMONKEY, documentFrame, expect, openAppExplained, openFromHome, test } from "./pdflion.js";
import { FIRST_PAGE } from "./input.js";

/** @typedef {import("./pdflion.js").Frame} Frame */

const NAME = "compressed.tracemonkey-pldi-09.pdf";

/**
 * @param {Frame} frame
 * @returns {Promise<{ rect: number[], contents: string, richText: boolean, flags: number }[]>}
 *   the first page's FreeText annotations, as pdf.js reads them from the file
 */
const textAnnotations = (frame) =>
  frame.evaluate(async () => {
    // None while the document reopens.
    const page = await PDFViewerApplication.pdfDocument?.getPage(1);
    if (!page) return [];
    return (await page.getAnnotations())
      .filter((/** @type {any} */ annotation) => annotation.subtype === "FreeText")
      .map((/** @type {any} */ annotation) => ({
        rect: [...annotation.rect].map(Math.round),
        contents: annotation.contentsObj?.str ?? "",
        richText: !!annotation.richText,
        flags: annotation.annotationFlags,
      }));
  });

/**
 * @param {import("@playwright/test").Locator} content the box's contenteditable
 * @param {string} text a piece of its text, which a text node holds
 * @returns {Promise<{ fontWeight: string, fontStyle: string, underline: boolean,
 *   color: string, fontSize: string } | null>} how the browser shows it
 */
const styleOf = (content, text) =>
  content.evaluate((root, text) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.includes(text)) continue;
      const element = /** @type {Element} */ (node.parentElement);
      const style = getComputedStyle(element);
      let underline = false;
      for (let at = /** @type {Element | null} */ (element); at && at !== root.parentElement; at = at.parentElement) {
        if (getComputedStyle(at).textDecorationLine.includes("underline")) underline = true;
      }
      const { fontWeight, fontStyle, color, fontSize } = style;
      return { fontWeight, fontStyle, underline, color, fontSize };
    }
    return null;
  }, text);

test("a tap opens a text box, whose text is formatted and saved as an annotation", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await frame.locator("#pdflionEditorTextButton").click();
  await expect(frame.locator("#pdflionEditorTextButton")).toHaveAttribute("aria-pressed", "true");
  const firstPage = frame.locator(FIRST_PAGE);
  const box = /** @type {{ width: number, height: number }} */ (await firstPage.boundingBox());
  await firstPage.click({ position: { x: box.width * 0.2, y: box.height * 0.1 } });
  const content = frame.locator(".pdflionTextBox .pdflionTextContent");
  await expect(content).toBeFocused();

  await page.keyboard.type("Hello ");
  await frame.locator(".pdflionText-bold").click();
  await page.keyboard.type("bold");
  await frame.locator(".pdflionText-bold").click();
  await page.keyboard.type(" world");
  await expect(content).toHaveText("Hello bold world");
  expect(await styleOf(content, "bold")).toMatchObject({ fontWeight: "700" });
  expect(await styleOf(content, "Hello")).toMatchObject({ fontWeight: "400" });

  // A press elsewhere saves it.
  await firstPage.click({ position: { x: box.width * 0.5, y: box.height * 0.6 } });
  await expect(frame.locator(".pdflionTextBox")).toHaveCount(0);
  await expect.poll(() => textAnnotations(frame)).toHaveLength(1);
  const [annotation] = await textAnnotations(frame);
  expect(annotation.contents).toBe("Hello bold world");
  expect(annotation.richText).toBe(true);
  expect(annotation.flags & 640).toBe(640);
  // pdf.js keeps it as it's drawn, not as a text box of its own.
  await expect(frame.locator(".freeTextEditor")).toHaveCount(0);
  await expect(frame.locator("#pdflionEditorTextButton")).toHaveAttribute("aria-pressed", "true");
});

test("a box's handle resizes it, and a tap on a saved box opens it again, to change or empty it", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  await frame.locator("#pdflionEditorTextButton").click();
  const firstPage = frame.locator(FIRST_PAGE);
  const pageBox = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await firstPage.boundingBox()
  );
  const at = { x: pageBox.width * 0.1, y: pageBox.height * 0.05 };
  await firstPage.click({ position: at });
  const content = frame.locator(".pdflionTextBox .pdflionTextContent");
  await page.keyboard.type("One two three four five six seven");
  await frame.locator(".pdflionText-bulleted").click();
  const height = async () => (await content.boundingBox())?.height ?? 0;
  const oneLine = await height();

  // Its right edge, dragged left, makes it wrap.
  const handle = frame.locator('.pdflionTextHandle[data-edge="e"]');
  const from = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await handle.boundingBox()
  );
  // In the page's coordinates, which Playwright gives for a frame's elements too.
  const [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 120, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(height).toBeGreaterThan(oneLine * 1.5);
  await expect(content).toBeFocused();

  await firstPage.click({ position: { x: pageBox.width * 0.6, y: pageBox.height * 0.3 } });
  await expect.poll(() => textAnnotations(frame)).toHaveLength(1);
  const [saved] = await textAnnotations(frame);
  expect(saved.contents).toBe("• One two three four five six seven");

  // A tap on it opens it, with its list, where it was.
  await expect(frame.locator("#pdflionEditorTextButton")).toHaveAttribute("aria-pressed", "true");
  await firstPage.click({ position: { x: at.x + 10, y: at.y + 8 } });
  await expect(content).toBeFocused();
  await expect(content).toHaveText("One two three four five six seven");
  await expect(content.locator("ul > li")).toHaveCount(1);
  await page.keyboard.press("End");
  await page.keyboard.type(" eight");
  await firstPage.click({ position: { x: pageBox.width * 0.6, y: pageBox.height * 0.3 } });
  await expect
    .poll(async () => (await textAnnotations(frame)).map(({ contents }) => contents))
    .toEqual(["• One two three four five six seven eight"]);

  // Emptied, it goes.
  await firstPage.click({ position: { x: at.x + 10, y: at.y + 8 } });
  await expect(content).toBeFocused();
  await expect(content).toHaveText("One two three four five six seven eight");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect.poll(() => textAnnotations(frame)).toHaveLength(0);
});

test("a box's background is saved, its comment popup never shows, and the saved box hides while it's open and moved", async ({
  page,
}) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const frame = await documentFrame(page, NAME);
  const textButton = frame.locator("#pdflionEditorTextButton");
  await textButton.click();
  const firstPage = frame.locator(FIRST_PAGE);
  const pageBox = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await firstPage.boundingBox()
  );
  const at = { x: pageBox.width * 0.1, y: pageBox.height * 0.05 };
  await firstPage.click({ position: at });
  const content = frame.locator(".pdflionTextBox .pdflionTextContent");
  await page.keyboard.type("On yellow");
  // None at first, then a background from the bar's menu.
  expect(await content.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await frame.locator(".pdflionText-background").click();
  await frame.locator('.pdflionTextMenuItem[aria-label="#fef7cd"]').click();
  expect(await content.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(254, 247, 205)");
  await expect(content).toBeFocused();

  await firstPage.click({ position: { x: pageBox.width * 0.6, y: pageBox.height * 0.3 } });
  await expect.poll(() => textAnnotations(frame)).toHaveLength(1);
  const colour = await frame.evaluate(async () => {
    const page = await PDFViewerApplication.pdfDocument.getPage(1);
    const annotation = (await page.getAnnotations()).find((/** @type {any} */ a) => a.subtype === "FreeText");
    return annotation?.color ? [...annotation.color] : null;
  });
  expect(colour).toEqual([254, 247, 205]);
  const [{ rect: [firstX] }] = await textAnnotations(frame);

  // Without a tool, a press on it shows no popup of its text.
  await textButton.click();
  await expect(textButton).toHaveAttribute("aria-pressed", "false");
  await expect(frame.locator(".annotationLayer .freeTextAnnotation")).toHaveCount(1);
  await frame.locator(".annotationLayer .freeTextAnnotation").click({ force: true });
  await expect(frame.locator(".annotationLayer .popupAnnotation:visible")).toHaveCount(0);

  // Opened again, the page's drawing of it is covered, and the box's layer
  // is above the drawings.
  await textButton.click();
  await firstPage.click({ position: { x: at.x + 10, y: at.y + 8 } });
  await expect(content).toBeFocused();
  await expect(frame.locator(".pdflionTextCover")).toHaveCount(1);
  expect(
    await frame
      .locator(".annotationEditorLayer:has(> .pdflionTextBox)")
      .evaluate((layer) => getComputedStyle(layer).zIndex),
  ).toBe("2");
  // Moved by its frame, and taken back to none.
  const root = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await frame.locator(".pdflionTextBox").boundingBox()
  );
  const [x, y] = [root.x + root.width * 0.3, root.y + 1];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 120, { steps: 5 });
  await page.mouse.up();
  await frame.locator(".pdflionText-background").click();
  await frame.locator(".pdflionTextMenuItem.pdflionNone").click();
  await firstPage.click({ position: { x: pageBox.width * 0.6, y: pageBox.height * 0.6 } });
  await expect(frame.locator(".pdflionTextBox")).toHaveCount(0);
  const savedBox = () =>
    frame.evaluate(async () => {
      const page = await PDFViewerApplication.pdfDocument?.getPage(1);
      const annotations = page ? await page.getAnnotations() : [];
      return annotations
        .filter((/** @type {any} */ a) => a.subtype === "FreeText")
        .map((/** @type {any} */ a) => ({
          color: a.color ? [...a.color] : null,
          contents: a.contentsObj?.str,
          x: Math.round(a.rect[0]),
        }));
    });
  // Read in one go, as the document reopens after each save.
  await expect
    .poll(async () => {
      const [after] = await savedBox();
      return after && { color: after.color, contents: after.contents, moved: after.x > firstX };
    })
    .toEqual({ color: null, contents: "On yellow", moved: true });
  await expect(frame.locator(".pdflionTextCover")).toHaveCount(0);
});
