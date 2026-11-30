import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src");
const SCRIPT = fs.readFileSync(path.join(SRC, "viewer", "richtext.js"), "utf8");

/** Runs richtext.js the way viewer.html does, as a classic script in a page. */
function loadRichText() {
  /** @type {any} */
  const page = {};
  page.window = page;
  vm.runInNewContext(SCRIPT, page, { filename: "richtext.js" });
  return page.PDFLionRichText;
}

const RichText = loadRichText();

/**
 * Compares what richtext.js answers, from its own realm, as values of this one.
 *
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} [message]
 */
const deepEqual = (actual, expected, message) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, message);

/** Every character half its size wide, and bold ones a little wider. */
const measure = (/** @type {string} */ text, /** @type {string} */ font, /** @type {number} */ size) =>
  text.length * size * (font.includes("Bold") ? 0.6 : 0.5);

/**
 * @param {...any} blocks
 * @returns {any} a model of the blocks, each a list or null and its runs
 */
const model = (...blocks) => RichText.normalize({ blocks });

/** @param {any} laid @returns {string[]} each line's text */
const lineTexts = (laid) => laid.lines.map((/** @type {any} */ line) => line.items.map((/** @type {any} */ item) => item.text).join("|"));

describe("richtext.js models", () => {
  it("merge runs of one style, keep an empty line's size, and set right what a file holds", () => {
    const normal = model(
      { list: "bullet", runs: [{ text: "a" }, { text: "b" }, { text: "c", bold: true }] },
      { list: "weird", runs: [{ text: "", size: 20 }] },
      { runs: [{ text: "x", color: "red", size: -1, bold: "yes" }] },
    );
    deepEqual(
      normal.blocks.map((/** @type {any} */ block) => [block.list, block.runs.map((/** @type {any} */ run) => [run.text, run.bold, run.size, run.color])]),
      [
        ["bullet", [["ab", false, 12, "#000000"], ["c", true, 12, "#000000"]]],
        [null, [["", false, 20, "#000000"]]],
        [null, [["x", false, 12, "#000000"]]],
      ],
    );
    assert.equal(RichText.isEmpty(model({ runs: [{ text: "  " }] })), true);
    assert.equal(RichText.isEmpty(normal), false);
  });

  it("format a range, and tell whether all of it has a style", () => {
    const text = model({ runs: [{ text: "Hello world" }] }, { runs: [{ text: "Bye" }] });
    const bold = RichText.formatRange(text, { block: 0, offset: 6 }, { block: 1, offset: 2 }, { bold: true, text: "no" });
    deepEqual(
      RichText.normalize(bold).blocks.map((/** @type {any} */ block) => block.runs.map((/** @type {any} */ run) => [run.text, run.bold])),
      [[["Hello ", false], ["world", true]], [["By", true], ["e", false]]],
    );
    assert.equal(RichText.rangeHas(bold, { block: 0, offset: 6 }, { block: 1, offset: 2 }, "bold"), true);
    assert.equal(RichText.rangeHas(bold, { block: 0, offset: 0 }, { block: 1, offset: 2 }, "bold"), false);
    // The model it was given stays as it was.
    assert.equal(text.blocks[0].runs.length, 1);
  });

  it("put a caret run in a new style where typing goes on, and restyle it rather than add another", () => {
    const text = model({ runs: [{ text: "Hello", italic: true }] });
    assert.equal(RichText.styleAt(text, { block: 0, offset: 5 }).italic, true);
    let caret = RichText.insertCaret(text, { block: 0, offset: 5 }, { bold: true });
    deepEqual(
      caret.blocks[0].runs.map((/** @type {any} */ run) => [run.text, run.bold, run.italic]),
      [["Hello", false, true], [RichText.CARET, true, true]],
    );
    caret = RichText.insertCaret(caret, { block: 0, offset: 6 }, { color: "#ff0000" });
    deepEqual(
      caret.blocks[0].runs.map((/** @type {any} */ run) => [run.text, run.color]),
      [["Hello", "#000000"], [RichText.CARET, "#ff0000"]],
    );
    deepEqual(
      RichText.withoutCarets(caret).blocks[0].runs.map((/** @type {any} */ run) => run.text),
      ["Hello"],
    );
  });

  it("make blocks a list's items, or paragraphs again if they all are", () => {
    const text = model({ runs: [{ text: "a" }] }, { list: "bullet", runs: [{ text: "b" }] });
    const numbered = RichText.toggleList(text, 0, 1, "number");
    deepEqual(numbered.blocks.map((/** @type {any} */ block) => block.list), ["number", "number"]);
    const off = RichText.toggleList(numbered, 0, 1, "number");
    deepEqual(off.blocks.map((/** @type {any} */ block) => block.list), [null, null]);
  });
});

describe("richtext.js layout", () => {
  it("wraps between words, at the box's width, and drops spaces at a line's ends", () => {
    // 6 points a character at 12.
    const laid = RichText.layout(model({ runs: [{ text: "aaa bbb ccc ddd" }] }), 50, measure);
    deepEqual(lineTexts(laid), ["aaa bbb", "ccc ddd"]);
    deepEqual(laid.lines.map((/** @type {any} */ line) => Math.round(line.baseline * 100) / 100), [11.36, 25.76]);
    assert.equal(Math.round(laid.height * 100) / 100, 28.8);
  });

  it("breaks a word wider than a line, and lays styles out side by side", () => {
    deepEqual(lineTexts(RichText.layout(model({ runs: [{ text: "abcdefghij" }] }), 30, measure)), ["abcde", "fghij"]);
    const laid = RichText.layout(model({ runs: [{ text: "ab " }, { text: "cd", bold: true }] }), 100, measure);
    deepEqual(
      laid.lines[0].items.map((/** @type {any} */ item) => [item.text, item.font, item.x]),
      [["ab ", "Helvetica", 0], ["cd", "Helvetica-Bold", 18]],
    );
  });

  it("indents lists, with bullets, and numbers that count each list from one", () => {
    const laid = RichText.layout(
      model(
        { list: "number", runs: [{ text: "one" }] },
        { list: "number", runs: [{ text: "two" }] },
        { list: "bullet", runs: [{ text: "dot" }] },
        { list: "number", runs: [{ text: "again" }] },
      ),
      200,
      measure,
    );
    deepEqual(lineTexts(laid), ["1.|one", "2.|two", "•|dot", "1.|again"]);
    const [marker, text] = laid.lines[0].items;
    assert.equal(text.x, RichText.LIST_INDENT * 12);
    assert.ok(marker.x + marker.width < text.x);
  });

  it("keeps an empty line's height", () => {
    const laid = RichText.layout(model({ runs: [{ text: "a" }] }, { runs: [{ text: "", size: 24 }] }), 100, measure);
    assert.equal(laid.lines.length, 2);
    assert.equal(Math.round(laid.height * 100) / 100, Math.round((12 + 24) * RichText.LINE_HEIGHT * 100) / 100);
  });
});

describe("richtext.js in PDF", () => {
  it("draws each piece from the box's top, in its font, colour and size, with underlines", () => {
    const laid = RichText.layout(model({ runs: [{ text: "Hi", underline: true, color: "#ff0000", size: 10 }] }), 100, measure);
    const stream = RichText.contentStream(laid, 20, (/** @type {string} */ text) => `(${text})`, {
      Helvetica: "F0",
    });
    deepEqual(stream.split("\n"), [
      "BT /F0 10 Tf 1 0 0 rg 0 10.535 Td (Hi) Tj ET",
      "1 0 0 RG 0.6 w 0 9.535 m 10 9.535 l S",
    ]);
  });

  it("gives plain text with list markers, and rich text in ASCII alone", () => {
    const text = model({ list: "bullet", runs: [{ text: "Grüße <b>", bold: true }] }, { runs: [{ text: "x" }] });
    assert.equal(RichText.plainText(text), "• Grüße <b>\nx");
    const xhtml = RichText.richTextXhtml(text);
    assert.match(xhtml, /^<\?xml version="1.0"\?><body xmlns="http:\/\/www.w3.org\/1999\/xhtml"/);
    assert.ok(xhtml.includes("Gr&#252;&#223;e &#60;b&#62;"));
    assert.ok(xhtml.includes("font-weight:bold"));
    assert.ok(xhtml.includes("&#8226; </span>"));
    assert.ok([...xhtml].every((c) => c.charCodeAt(0) < 127));
  });

  it("fills a background over the whole box, in a colour the box offers", () => {
    assert.equal(RichText.backgroundStream("#fef7cd", 200, 14.4), "0.996 0.969 0.804 rg 0 0 200 14.4 re f");
    deepEqual(RichText.rgb("#ffffff"), [1, 1, 1]);
    assert.ok(RichText.BACKGROUNDS.every(RichText.isColour));
  });
});
