/**
 * Text recognition's languages and files: Tesseract.js, its WebAssembly core,
 * and a model for each language, which the viewer loads from `/ocr/<name>`.
 * The desktop's src/main/protocol.js serves them from node_modules,
 * scripts/build-web.js copies them into the web app, and src/main/menu.js
 * lists the languages in Edit > Recognise Text. bridge.js repeats
 * OCR_LANGUAGES, as a classic script can't import it.
 * Free of Electron and Node, in src/shared/, so that all of them can use it.
 */

/**
 * @typedef {object} OcrLanguage
 * @property {string} code Tesseract's, which its model is named by
 * @property {string[]} tags the language tags it reads, the first naming it
 *   in menus, through Intl.DisplayNames
 */

/**
 * The languages text recognition reads. All are written in Latin letters,
 * which the text layer's standard font has, but for some of Polish's and
 * Czech's, which it saves as "?".
 * @type {readonly OcrLanguage[]}
 */
export const OCR_LANGUAGES = [
  { code: "eng", tags: ["en"] },
  { code: "deu", tags: ["de"] },
  { code: "fra", tags: ["fr"] },
  { code: "ita", tags: ["it"] },
  { code: "spa", tags: ["es"] },
  { code: "por", tags: ["pt"] },
  { code: "nld", tags: ["nl"] },
  { code: "swe", tags: ["sv"] },
  { code: "dan", tags: ["da"] },
  { code: "nor", tags: ["no", "nb", "nn"] },
  { code: "isl", tags: ["is"] },
  { code: "cat", tags: ["ca"] },
  { code: "pol", tags: ["pl"] },
  { code: "ces", tags: ["cs"] },
];

/**
 * Each file the viewer loads from `/ocr/`, by its name there, with its path in
 * node_modules.
 *
 * - Only the core built for SIMD and LSTM recognition, with its WebAssembly
 *   inside it: every browser PDFLion runs in has SIMD (Safari since 16.4), and
 *   the viewer asks for LSTM alone (`OEM.LSTM_ONLY`), which needs no legacy
 *   models.
 * - The models are tessdata_best's, as integers (`4.0.0_best_int`), gzipped,
 *   which Tesseract.js unzips.
 * @type {Readonly<Record<string, string>>}
 */
export const OCR_FILES = {
  "tesseract.min.js": "tesseract.js/dist/tesseract.min.js",
  "worker.min.js": "tesseract.js/dist/worker.min.js",
  "tesseract-core-simd-lstm.wasm.js": "tesseract.js-core/tesseract-core-simd-lstm.wasm.js",
  ...Object.fromEntries(
    OCR_LANGUAGES.map(({ code }) => [
      `${code}.traineddata.gz`,
      `@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`,
    ]),
  ),
};

/**
 * The languages for menus, after Automatic: each one's command, and its name
 * in the language PDFLion's texts are in.
 *
 * @param {string} locale the texts' BCP 47 tag, such as "de-CH"
 * @returns {{ code: string, command: string, name: string }[]} sorted by name
 */
export function ocrLanguageNames(locale) {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  return OCR_LANGUAGES.map(({ code, tags }) => {
    const name = names.of(tags[0]) ?? code;
    // French and Italian name languages in lower case, as words in a sentence.
    return { code, command: `recognizeText_${code}`, name: name[0].toLocaleUpperCase(locale) + name.slice(1) };
  }).sort((a, b) => a.name.localeCompare(b.name, locale));
}
