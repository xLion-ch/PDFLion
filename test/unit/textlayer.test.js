import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src");
const SCRIPT = fs.readFileSync(path.join(SRC, "viewer", "textlayer.js"), "utf8");

/** Runs textlayer.js the way bridge.js loads it, as a classic script in a page. */
function loadTextLayer() {
  /** @type {any} */
  const page = {};
  page.window = page;
  vm.runInNewContext(SCRIPT, page, { filename: "textlayer.js" });
  return page.PDFLionTextLayer;
}

/**
 * @param {unknown} value from textlayer.js's realm
 * @returns {any} the same in this one, to compare
 */
const here = (value) => JSON.parse(JSON.stringify(value));

const { MIN_CONFIDENCE, linesOf, contentStream, hasText } = loadTextLayer();

/**
 * @param {string} text
 * @param {number[]} box
 * @param {number} [confidence]
 */
const word = (text, [x0, y0, x1, y1], confidence = 90) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });

/** Helvetica as the stand-in measures it: half an em a character. */
const options = {
  toPdf: (/** @type {number} */ x, /** @type {number} */ y) => [x / 2, 1000 - y / 2],
  encode: (/** @type {string} */ text) => `(${text})`,
  measure: (/** @type {string} */ text) => text.length / 2,
  font: "/F1",
};

/**
 * @param {string} stream
 * @returns {{ matrix: number[], text: string }[]} each word's Tm and string
 */
function shown(stream) {
  return [...stream.matchAll(/^(\S+) (\S+) (\S+) (\S+) (\S+) (\S+) Tm \((.*)\) Tj$/gm)].map(([, ...rest]) => ({
    matrix: rest.slice(0, 6).map(Number),
    text: rest[6],
  }));
}

describe("linesOf", () => {
  it("keeps the lines of Tesseract's blocks, with the words it's sure enough of", () => {
    const blocks = [
      {
        paragraphs: [
          {
            lines: [
              {
                bbox: { x0: 0, y0: 0, x1: 100, y1: 20 },
                baseline: { x0: 0, y0: 16, x1: 100, y1: 16 },
                words: [
                  word(" Hello ", [0, 0, 40, 20]),
                  word("~", [50, 0, 60, 20], MIN_CONFIDENCE - 1),
                  word("Welt", [70, 0, 100, 20], MIN_CONFIDENCE),
                ],
              },
              // Nothing it's sure of, so no line.
              { bbox: { x0: 0, y0: 30, x1: 10, y1: 40 }, words: [word("|", [0, 30, 10, 40], 5)] },
              { bbox: { x0: 0, y0: 50, x1: 10, y1: 60 }, words: [word("  ", [0, 50, 10, 60])] },
            ],
          },
        ],
      },
      { paragraphs: [{ lines: [{ bbox: { x0: 0, y0: 70, x1: 50, y1: 90 }, words: [word("Zwei", [0, 70, 50, 90])] }] }] },
    ];
    const lines = here(linesOf(blocks));
    assert.deepEqual(
      lines.map((line) => line.words.map((w) => w.text)),
      [["Hello", "Welt"], ["Zwei"]],
    );
    assert.deepEqual(lines[0].baseline, { x0: 0, y0: 16, x1: 100, y1: 16 });
    assert.equal(lines[1].baseline, null);
  });

  it("takes nothing from what isn't blocks", () => {
    for (const blocks of [null, undefined, {}, [null], [{ paragraphs: [{ lines: [{ words: [word("x", [0, 0, 1, 1])] }] }] }]]) {
      assert.deepEqual(here(linesOf(blocks)), [], JSON.stringify(blocks));
    }
    // A word without a box of numbers.
    const bad = { text: "x", confidence: 90, bbox: { x0: 0, y0: 0, x1: "1", y1: 1 } };
    assert.deepEqual(here(linesOf([{ paragraphs: [{ lines: [{ bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, words: [bad] }] }] }])), []);
  });
});

describe("contentStream", () => {
  it("writes the words as invisible text, each stretched to where the next starts", () => {
    const line = {
      bbox: { x0: 100, y0: 100, x1: 500, y1: 150 },
      baseline: { x0: 100, y0: 140, x1: 500, y1: 140 },
      words: [word("Hello", [100, 100, 300, 150]), word("Welt", [340, 100, 500, 150])],
    };
    const stream = contentStream([line], options);
    assert.match(stream, /^q\nBT\n3 Tr\n\/F1 1 Tf\n/);
    assert.match(stream, /\nET\nQ\n$/);
    const [hello, welt] = shown(stream);
    // From x 100 to 340 in the image is 120 points, over "Hello " of 3 ems.
    assert.equal(hello.text, "Hello ");
    assert.deepEqual(hello.matrix.slice(0, 2), [40, 0]);
    // 40 pixels above the baseline are Helvetica's ascent: 20 points.
    assert.equal(hello.matrix[2], 0);
    assert.ok(Math.abs(hello.matrix[3] - 20 / 0.718) < 1e-3);
    assert.deepEqual(hello.matrix.slice(4), [50, 930]);
    // The last word ends where it does: 80 points over 2 ems.
    assert.equal(welt.text, "Welt");
    assert.deepEqual(welt.matrix.slice(0, 2), [40, 0]);
    assert.deepEqual(welt.matrix.slice(4), [170, 930]);
  });

  it("follows a sloping baseline, and puts it near the bottom of a line without", () => {
    const sloping = {
      bbox: { x0: 0, y0: 0, x1: 200, y1: 60 },
      baseline: { x0: 0, y0: 40, x1: 200, y1: 50 },
      words: [word("ab", [0, 0, 200, 60])],
    };
    const [{ matrix }] = shown(contentStream([sloping], options));
    // From (0, 40) to (200, 50) in the image, over 1 em.
    assert.deepEqual([matrix[0], matrix[1], matrix[4], matrix[5]], [100, -5, 0, 980]);

    for (const baseline of [null, { x0: 0, y0: 90, x1: 200, y1: 90 }, { x0: 5, y0: 40, x1: 5, y1: 50 }]) {
      const [shownWord] = shown(contentStream([{ ...sloping, baseline }], options));
      // 20% of 60 pixels above the bottom.
      assert.equal(shownWord.matrix[5], 1000 - 48 / 2, JSON.stringify(baseline));
    }
  });

  it("writes nothing for no words, and leaves out words it can't place", () => {
    assert.equal(contentStream([], options), "");
    const line = {
      bbox: { x0: 0, y0: 0, x1: 100, y1: 20 },
      words: [word("", [0, 0, 10, 20]), word("x", [50, 0, 50, 20])],
    };
    assert.equal(contentStream([line], options), "");
  });

  it("writes numbers as PDF does: no exponents, no -0", () => {
    const line = {
      bbox: { x0: 0, y0: 0, x1: 1e-6, y1: 20 },
      words: [word("x", [0, 0, 1e-6, 20])],
    };
    const stream = contentStream([line], { ...options, toPdf: (x, y) => [-x, -y / 1e7] });
    assert.doesNotMatch(stream, /e-|-0\b/);
  });
});

describe("hasText", () => {
  it("tells a page with text from one with none or only spaces", () => {
    assert.equal(hasText({ items: [] }), false);
    assert.equal(hasText({ items: [{ str: " " }, { str: "\n" }, { type: "beginMarkedContent" }] }), false);
    assert.equal(hasText({ items: [{ str: "" }, { str: "a" }] }), true);
  });
});
