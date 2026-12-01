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
