/**
 * Text recognition's text layer: what Tesseract.js recognised on a page,
 * written as a PDF content stream of invisible text (render mode 3) over the
 * words it found, so that Find, selecting and copying reach the text of a
 * scan, as in other apps' searchable PDFs.
 *
 * bridge.js loads this classic script when text recognition first runs, and
 * finds it as `window.PDFLionTextLayer`. It touches nothing in pdf.js.
 */
"use strict";

(() => {
  /**
   * Below this confidence, in percent, a word is left out: Tesseract makes
   * words up from pictures, lines and noise, with a low confidence.
   */
  const MIN_CONFIDENCE = 30;

  /** Helvetica's ascent, in ems, which the line's height above its baseline is. */
  const ASCENT = 0.718;

  /** Where the baseline is, from the bottom of a line without one, as a share of its height. */
  const DESCENT_SHARE = 0.2;

  /**
   * @typedef {{ x0: number, y0: number, x1: number, y1: number }} Box in the
   *   image's pixels, y down; a baseline from its left end to its right
   * @typedef {{ text: string, confidence: number, bbox: Box }} Word
   * @typedef {{ words: Word[], bbox: Box, baseline?: Box | null }} Line
   */

  /**
   * The lines of Tesseract.js's `blocks`, each with the words worth keeping.
   *
   * @param {any} blocks a recognize() result's `data.blocks`
   * @returns {Line[]} lines with at least one word, in reading order
   */
  function linesOf(blocks) {
    /** @type {Line[]} */
    const lines = [];
    for (const block of Array.isArray(blocks) ? blocks : []) {
      for (const paragraph of block?.paragraphs ?? []) {
        for (const line of paragraph?.lines ?? []) {
          const words = (line?.words ?? []).filter(
            (/** @type {any} */ word) =>
              typeof word?.text === "string" &&
              word.text.trim() !== "" &&
              word.confidence >= MIN_CONFIDENCE &&
              isBox(word.bbox),
          );
          if (words.length > 0 && isBox(line.bbox)) {
            lines.push({
              words: words.map((/** @type {any} */ word) => ({
                text: word.text.trim(),
                confidence: word.confidence,
                bbox: word.bbox,
              })),
              bbox: line.bbox,
              baseline: isBox(line.baseline) ? line.baseline : null,
            });
          }
        }
      }
    }
    return lines;
  }

  /**
   * @param {any} box
   * @returns {boolean} whether it's a box of finite numbers
   */
  function isBox(box) {
    return ["x0", "y0", "x1", "y1"].every((key) => Number.isFinite(box?.[key]));
  }

  /**
   * The content stream of the lines' text, invisible, each word stretched
   * over where it is in the image. A word but a line's last ends with a
   * space, which stretches to the next word, so that pdf.js finds the words
   * apart. The stream saves and restores the graphics state, and expects
   * the page's own content to have restored its own.
   *
   * @param {Line[]} lines
   * @param {object} options
   * @param {(x: number, y: number) => number[]} options.toPdf a point of the
   *   image in the page's PDF coordinates
   * @param {(text: string) => string} options.encode text in the font, as a
   *   PDF string, such as `<48656C6C6F>`
   * @param {(text: string) => number} options.measure text's width at size 1
   * @param {string} options.font the font's name in the page's resources, as
   *   a PDF name, such as `/F1`
   * @returns {string} empty for no words
   */
  function contentStream(lines, { toPdf, encode, measure, font }) {
    /** @type {string[]} */
    const shown = [];
    for (const line of lines) {
      const { bbox } = line;
      const baselineAt = baselineOf(line);
      // The line's height above its baseline is Helvetica's ascent.
      const size = Math.max(baselineAt((bbox.x0 + bbox.x1) / 2) - bbox.y0, 1) / ASCENT;
      line.words.forEach((word, i) => {
        const next = line.words[i + 1];
        const text = next ? `${word.text} ` : word.text;
        const width = measure(text);
        const left = word.bbox.x0;
        const right = next ? Math.max(next.bbox.x0, word.bbox.x1) : word.bbox.x1;
        if (word.text === "" || !(width > 0) || !(right > left)) return;
        const [x, y] = toPdf(left, baselineAt(left));
        const [xr, yr] = toPdf(right, baselineAt(right));
        const [xu, yu] = toPdf(left, baselineAt(left) - size);
        const matrix = [(xr - x) / width, (yr - y) / width, xu - x, yu - y, x, y];
        shown.push(`${matrix.map((value) => n(value)).join(" ")} Tm ${encode(text)} Tj`);
      });
    }
    if (shown.length === 0) return "";
    return ["q", "BT", "3 Tr", `${font} 1 Tf`, ...shown, "ET", "Q", ""].join("\n");
  }

  /**
   * @param {Line} line
   * @returns {(x: number) => number} the baseline's y at x: Tesseract's
   *   baseline, if it's within the line, or else near its bottom
   */
  function baselineOf({ bbox, baseline }) {
    const fallback = bbox.y1 - (bbox.y1 - bbox.y0) * DESCENT_SHARE;
    if (!baseline || baseline.x1 === baseline.x0) return () => fallback;
    const slope = (baseline.y1 - baseline.y0) / (baseline.x1 - baseline.x0);
    const at = (/** @type {number} */ x) => baseline.y0 + slope * (x - baseline.x0);
    // A baseline outside the line's box is Tesseract's guess gone wrong.
    const inside = [bbox.x0, bbox.x1].every((x) => at(x) > bbox.y0 && at(x) <= bbox.y1 + 1);
    return inside ? at : () => fallback;
  }

  /**
   * @param {number} value
   * @returns {string} `value` rounded to 4 decimals, as PDF numbers are
   *   written: no exponent, and no "-0"
   */
  function n(value) {
    const rounded = Math.round(value * 10_000) / 10_000;
    return String(rounded === 0 ? 0 : rounded);
  }

  /**
   * Whether a page has text already, from pdf.js's getTextContent(): any
   * item with more than whitespace.
   *
   * @param {{ items: any[] }} content
   * @returns {boolean}
   */
  function hasText({ items }) {
    return items.some((item) => typeof item?.str === "string" && item.str.trim() !== "");
  }

  window.PDFLionTextLayer = Object.freeze({ MIN_CONFIDENCE, linesOf, contentStream, hasText });
})();
