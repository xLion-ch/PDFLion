/**
 * PDFLion's text tool: a text box of rich text, saved into the file as a
 * FreeText annotation.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { clickMenu, expect, isEdited, tempDir, test } from "./pdflion.js";
import { writeLabelled } from "./pdfs.js";

test("Save saves the open text box into the file, as an annotation of rich text", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { app, page } = await pdflion([file]);
  await page.locator("#pdflionEditorTextButton").click();
  await expect(page.locator("#editorFreeTextButton")).toBeHidden();
  const firstPage = page.locator('.page[data-page-number="1"]');
  await firstPage.click({ position: { x: 80, y: 80 } });
  const content = page.locator(".pdflionTextBox .pdflionTextContent");
  await expect(content).toBeFocused();
  await page.keyboard.type("Hello ");
  await page.locator(".pdflionText-italic").click();
  await page.keyboard.type("there");
  // A zero-width space holds the style chosen at the caret until it's saved.
  await expect(content).toHaveText("Hello \u200bthere");
  // Typed text that's not in the file yet counts as an unsaved change.
  await expect.poll(() => isEdited(app, page)).toBe(true);

  // Saving reopens the document, behind a copy of the pages as they were,
  // with the box as typed, which goes once the pages have rendered again.
  const frozenText = page.evaluate(
    () =>
      new Promise((resolve) => {
        new MutationObserver((_, observer) => {
          const frozen = document.getElementById("pdflionFrozenView");
          if (!frozen) return;
          observer.disconnect();
          resolve(frozen.querySelector(".pdflionTextContent")?.textContent);
        }).observe(document.getElementById("viewerContainer"), { childList: true });
      }),
  );
  await clickMenu(app, page, "save");
  expect(await frozenText).toBe("Hello ​there");
  await expect.poll(() => isEdited(app, page)).toBe(false);
  await expect(page.locator(".pdflionTextBox")).toHaveCount(0);
  await expect(page.locator("#pdflionFrozenView")).toHaveCount(0);
  await expect(page.locator('.page[data-page-number="1"]')).toHaveCount(1);
  // The file as saved, which pdf.js reads, as it shows it, not as one of
  // its own text boxes.
  const bytes = [...(await fs.readFile(file))];
  const annotations = await page.evaluate(async (bytes) => {
    const loaded = await globalThis.pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
    const pdfPage = await loaded.getPage(1);
    return (await pdfPage.getAnnotations()).map((/** @type {any} */ annotation) => [
      annotation.subtype,
      annotation.contentsObj?.str,
    ]);
  }, bytes);
  expect(annotations).toEqual([["FreeText", "Hello there"]]);
});

test("a press near a text box's frame moves it, and so does a drag of a saved box", async ({ pdflion }) => {
  const file = path.join(await tempDir(), "pages.pdf");
  await writeLabelled(file, 1);
  const { page } = await pdflion([file]);
  await page.locator("#pdflionEditorTextButton").click();
  const firstPage = page.locator('.page[data-page-number="1"]');
  await firstPage.click({ position: { x: 150, y: 150 } });
  const root = page.locator(".pdflionTextBox");
  const content = root.locator(".pdflionTextContent");
  await expect(content).toBeFocused();
  await page.keyboard.type("Move me");
  const place = async () => /** @type {{ x: number, y: number, width: number, height: number }} */ (await root.boundingBox());
  /** Drags from a place by 40 px across and 30 px down. */
  const drag = async (/** @type {number} */ x, /** @type {number} */ y) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 30, { steps: 5 });
    await page.mouse.up();
  };

  // Just outside the frame that shows, below the box.
  const first = await place();
  await drag(first.x + first.width * 0.3, first.y + first.height + 5);
  await expect(content).toBeFocused();
  const second = await place();
  expect(second.x - first.x).toBeCloseTo(40, 0);
  expect(second.y - first.y).toBeCloseTo(30, 0);

  // Saved, then dragged by its text without opening it first.
  await firstPage.click({ position: { x: 400, y: 400 } });
  await expect(root).toHaveCount(0);
  await expect(page.locator("#pdflionFrozenView")).toHaveCount(0);
  await expect(page.locator(".annotationLayer .freeTextAnnotation")).toHaveCount(1);
  await drag(second.x + 20, second.y + second.height / 2);
  await expect(content).toHaveText("Move me");
  const third = await place();
  expect(third.x - second.x).toBeCloseTo(40, 0);
  expect(third.y - second.y).toBeCloseTo(30, 0);

  // A press elsewhere saves it there, once.
  await firstPage.click({ position: { x: 400, y: 450 } });
  await expect(root).toHaveCount(0);
  const annotation = page.locator(".annotationLayer .freeTextAnnotation");
  await expect.poll(async () => Math.round((await annotation.boundingBox())?.x ?? 0)).toBeGreaterThan(second.x + 30);
  await expect(annotation).toHaveCount(1);
});
