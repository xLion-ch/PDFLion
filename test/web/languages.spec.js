/**
 * PDFLion's own texts in each of its languages, picked from the browser's,
 * with English for any other: in the strip, Home, the shell's menus and
 * dialogs, and the viewer's own buttons.
 */
import fs from "node:fs/promises";
import path from "node:path";
import {
  TRACEMONKEY,
  documentFrame,
  expect,
  openAppExplained,
  openFromHome,
  test,
} from "./pdflion.js";

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * @typedef {object} Expected
 * @property {string} home Home's tab's title
 * @property {string} noRecent Home's message without documents
 * @property {string} about the ⓘ menu's first item
 * @property {string} closeOthers the tab menu's item
 * @property {string} eraser the viewer's button
 * @property {string} [notAPdf] the alert's detail for a file that isn't one
 */

/** @type {Record<string, Expected>} */
const LANGUAGES = {
  "de-DE": {
    home: "Start",
    noRecent: "Keine zuletzt geöffneten Dokumente",
    about: "Über PDFLion",
    closeOthers: "Andere Tabs schließen",
    eraser: "Radierer",
  },
  // Swiss German writes "ss" for "ß".
  "de-CH": {
    home: "Start",
    noRecent: "Keine zuletzt geöffneten Dokumente",
    about: "Über PDFLion",
    closeOthers: "Andere Tabs schliessen",
    eraser: "Radierer",
  },
  "fr-CH": {
    home: "Accueil",
    noRecent: "Aucun document récent",
    about: "À propos de PDFLion",
    closeOthers: "Fermer les autres onglets",
    eraser: "Gomme",
  },
  "it-IT": {
    home: "Home",
    noRecent: "Nessun documento recente",
    about: "Informazioni su PDFLion",
    closeOthers: "Chiudi gli altri pannelli",
    eraser: "Gomma",
  },
  // A language PDFLion doesn't have.
  "es-ES": {
    home: "Home",
    noRecent: "No recent documents",
    about: "About PDFLion",
    closeOthers: "Close Other Tabs",
    eraser: "Eraser",
    notAPdf: "It isn’t a PDF document.",
  },
};

for (const [locale, expected] of Object.entries(LANGUAGES)) {
  test.describe(`in ${locale}`, () => {
    test.use({ locale });

    test("the strip, Home, its menu and the viewer speak the language", async ({ page, browserName }) => {
      test.skip(
        browserName === "webkit" && locale === "de-CH",
        "Playwright's WebKit reports de-CH as de-DE",
      );
      const home = await openAppExplained(page);
      await expect(page.locator("#tabs .tab.home")).toHaveAttribute("title", expected.home);
      await expect(home.locator("#empty .message")).toHaveText(expected.noRecent);
      await home.locator("#info").click();
      await expect(page.locator(".menu [role=menuitem]").first()).toHaveText(expected.about);
      await page.keyboard.press("Escape");

      await openFromHome(page, [TRACEMONKEY]);
      const viewer = await documentFrame(page, PAPER);
      await expect(viewer.locator("#pdflionEditorEraserButton")).toHaveAttribute("title", expected.eraser);
      await page.locator("#tabs .tab.home").focus();
      await page.locator("#tabs .tab.home").dispatchEvent("contextmenu");
      await expect(page.locator(".menu [role=menuitem]")).toHaveText([expected.closeOthers]);
      // The page's language, for VoiceOver.
      expect(await page.evaluate(() => document.documentElement.lang)).toMatch(
        new RegExp(`^${locale.split("-")[0]}`),
      );
    });

    if (expected.notAPdf) {
      test("an alert is in English too", async ({ page, dir }) => {
        const fake = path.join(dir, "Notes.pdf");
        await fs.writeFile(fake, "not a PDF");
        await openAppExplained(page);
        await openFromHome(page, [fake]);
        await expect(page.locator("dialog .detail")).toHaveText(expected.notAPdf);
      });
    }
  });
}
