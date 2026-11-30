/**
 * PDFLion's text boxes: rich text, laid out in lines, and drawn in PDF.
 * bridge.js reads a box's text from its contenteditable as a model, and
 * saves it as a FreeText annotation with this script's appearance stream,
 * its rich text (RC) for other apps, and the model, to edit it again.
 *
 * bridge.js builds the box's elements from a model itself, setting their
 * styles through the DOM, since the viewer's CSP refuses style attributes.
 *
 * A model is a list of blocks, each a paragraph or a list item, of runs of
 * text in one style. Sizes are in PDF points, and so is the layout, which
 * measures text through a function the caller gives, as @cantoo/pdf-lib's
 * standard fonts measure it, so that this script needs neither.
 *
 * protocol.js injects this classic script into viewer.html before bridge.js,
 * which finds it as `window.PDFLionRichText`. It touches nothing in pdf.js.
 */
"use strict";

(() => {
  /** The line height, as a share of the largest size on the line, as overrides.css sets it. */
  const LINE_HEIGHT = 1.2;

  /** Where the baseline is below a line's top, as a share of its size: Helvetica's ascent, and half the leading. */
  const BASELINE = 0.905 + (LINE_HEIGHT - 1.117) / 2;

  /** How far list items are indented, as a share of their size, as overrides.css indents them. */
  const LIST_INDENT = 1.6;

  /** How far a list's marker ends before the item's text, as a share of its size. */
  const MARKER_GAP = 0.4;

  /** An underline's place below the baseline, and its thickness, as shares of the size: Helvetica's. */
  const UNDERLINE_OFFSET = 0.1;
  const UNDERLINE_THICKNESS = 0.06;

  /** The size a box's text starts in, in points. */
  const DEFAULT_SIZE = 12;

  /** The sizes the box offers, in points. */
  const SIZES = [8, 10, 12, 14, 18, 24, 32, 48];

  /** The colours the box offers, as #rrggbb. */
  const COLOURS = ["#000000", "#5f6368", "#d93025", "#e37400", "#188038", "#1a73e8", "#9334e6", "#ffffff"];

  /** The backgrounds the box offers besides none, as #rrggbb: white and light tints. */
  const BACKGROUNDS = ["#ffffff", "#f1f3f4", "#fef7cd", "#fce8e6", "#e6f4ea", "#e8f0fe", "#f3e8fd"];

  /** The standard PDF fonts a style draws in, by bold and italic. */
  const FONTS = Object.freeze({
    regular: "Helvetica",
    bold: "Helvetica-Bold",
    italic: "Helvetica-Oblique",
    boldItalic: "Helvetica-BoldOblique",
  });

  /**
   * @typedef {object} Run text in one style
   * @property {string} text
   * @property {boolean} bold
   * @property {boolean} italic
   * @property {boolean} underline
   * @property {string} color #rrggbb
   * @property {number} size in points
   *
   * @typedef {object} Block a paragraph, or an item of a list
   * @property {"bullet" | "number" | null} list
   * @property {Run[]} runs at least one, empty for an empty line
   *
   * @typedef {{ blocks: Block[] }} Model
   *
   * @typedef {(text: string, font: string, size: number) => number} Measure
   *   a text's width, in points, in one of FONTS at a size
   *
   * @typedef {object} Item a piece of a line, in one style
   * @property {number} x from the box's left, in points
   * @property {string} text
   * @property {string} font one of FONTS
   * @property {number} size
   * @property {string} color
   * @property {boolean} underline
   * @property {number} width
   *
   * @typedef {object} Line
   * @property {number} baseline below the box's top, in points
   * @property {Item[]} items
   *
   * @typedef {{ lines: Line[], height: number }} Layout
   */

  /**
   * @param {Partial<Run>} [run]
   * @returns {Run} a run with every style set, plain black text by default
   */
  function makeRun(run = {}) {
    return {
      text: String(run.text ?? ""),
      bold: run.bold === true,
      italic: run.italic === true,
      underline: run.underline === true,
      color: isColour(run.color) ? /** @type {string} */ (run.color).toLowerCase() : "#000000",
      size: Number.isFinite(run.size) && /** @type {number} */ (run.size) > 0 ? Number(run.size) : DEFAULT_SIZE,
    };
  }

  /** @param {unknown} value @returns {boolean} whether it's #rrggbb */
  function isColour(value) {
    return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
  }

  /**
   * A model's blocks with their runs merged where they share a style, and
   * empty runs dropped but for one in an empty block, which keeps its size.
   * Anything else in the model, as from a file, is dropped or set right.
   *
   * @param {unknown} model
   * @returns {Model}
   */
  function normalize(model) {
    const blocks = Array.isArray(/** @type {any} */ (model)?.blocks) ? /** @type {any} */ (model).blocks : [];
    return {
      blocks: blocks.map((/** @type {any} */ block) => {
        const list = block?.list === "bullet" || block?.list === "number" ? block.list : null;
        const all = (Array.isArray(block?.runs) ? block.runs : []).map(makeRun);
        /** @type {Run[]} */
        const runs = [];
        for (const run of all) {
          if (!run.text) continue;
          const last = runs.at(-1);
          if (last && sameStyle(last, run)) last.text += run.text;
          else runs.push(run);
        }
        if (runs.length === 0) runs.push({ ...(all[0] ?? makeRun()), text: "" });
        return { list, runs };
      }),
    };
  }

  /** @param {Run} a @param {Run} b */
  function sameStyle(a, b) {
    return (
      a.bold === b.bold &&
      a.italic === b.italic &&
      a.underline === b.underline &&
      a.color === b.color &&
      a.size === b.size
    );
  }

  /**
   * @param {Model} model
   * @returns {boolean} whether it has no text but spaces
   */
  function isEmpty(model) {
    return model.blocks.every((block) => block.runs.every((run) => !run.text.trim()));
  }

  /**
   * @param {Run} run
   * @returns {string} the font it draws in, one of FONTS
   */
  function fontOf({ bold, italic }) {
    if (bold && italic) return FONTS.boldItalic;
    if (bold) return FONTS.bold;
    return italic ? FONTS.italic : FONTS.regular;
  }

  /**
   * @param {Model} model
   * @returns {string[]} each block's list marker, or "" for a paragraph:
   *   a bullet, or the item's number, counting the numbered items in a row
   */
  function markersOf(model) {
    let number = 0;
    return model.blocks.map((block) => {
      number = block.list === "number" ? number + 1 : 0;
      if (block.list === "bullet") return "•";
      return block.list === "number" ? `${number}.` : "";
    });
  }

  /**
   * Lays the text out in lines as wide as the box at most, breaking between
   * words, or within a word that's wider than a line, as the box's
   * contenteditable wraps it (`overflow-wrap: break-word`).
   *
   * @param {Model} model
   * @param {number} width in points
   * @param {Measure} measure
   * @returns {Layout}
   */
  function layout(model, width, measure) {
    /** @type {Line[]} */
    const lines = [];
    let top = 0;
    const markers = markersOf(model);
    model.blocks.forEach((block, index) => {
      const first = block.runs[0];
      const indent = block.list ? LIST_INDENT * first.size : 0;
      const room = Math.max(width - indent, 1);
      /** @type {Item[][]} */
      const rows = [[]];
      let x = 0;
      for (const run of block.runs) {
        const font = fontOf(run);
        for (const word of run.text.split(/(\s+)/).filter(Boolean)) {
          const space = /^\s+$/.test(word);
          const text = space ? word.replace(/\s/g, " ") : word;
          let wide = measure(text, font, run.size);
          if (!space && x > 0 && x + wide > room) {
            rows.push([]);
            x = 0;
          }
          // Spaces at a line's start after a break are dropped, as browsers do.
          if (space && x === 0 && rows.length > 1) continue;
          let rest = text;
          // A word wider than a line breaks within it.
          while (!space && wide > room && rest.length > 1) {
            let fits = 1;
            while (fits < rest.length && measure(rest.slice(0, fits + 1), font, run.size) <= room - x) fits++;
            const piece = rest.slice(0, fits);
            addItem(rows.at(-1), x, piece, run, font, measure(piece, font, run.size));
            rows.push([]);
            x = 0;
            rest = rest.slice(fits);
            wide = measure(rest, font, run.size);
          }
          addItem(rows.at(-1), x, rest, run, font, wide);
          x += wide;
        }
      }
      rows.forEach((row, rowIndex) => {
        // Spaces at a line's end take no room.
        while (row.length && !row.at(-1)?.text.trim()) row.pop();
        const last = row.at(-1);
        if (last && /\s$/.test(last.text)) {
          last.text = last.text.trimEnd();
          last.width = measure(last.text, last.font, last.size);
        }
        const size = Math.max(first.size, ...row.map((item) => item.size));
        const items = row.map((item) => ({ ...item, x: item.x + indent }));
        if (rowIndex === 0 && markers[index]) {
          const markerWidth = measure(markers[index], FONTS.regular, first.size);
          items.unshift({
            x: Math.max(indent - MARKER_GAP * first.size - markerWidth, 0),
            text: markers[index],
            font: FONTS.regular,
            size: first.size,
            color: first.color,
            underline: false,
            width: markerWidth,
          });
        }
        lines.push({ baseline: top + BASELINE * size, items });
        top += LINE_HEIGHT * size;
      });
    });
    return { lines, height: top };
  }

  /**
   * @param {Item[]} row
   * @param {number} x
   * @param {string} text
   * @param {Run} run
   * @param {string} font
   * @param {number} width
   */
  function addItem(row, x, text, run, font, width) {
    if (!text) return;
    const last = row.at(-1);
    // A word and the space after it, in one style, draw as one.
    if (last && last.font === font && last.size === run.size && last.color === run.color && last.underline === run.underline) {
      last.text += text;
      last.width = x + width - last.x;
      return;
    }
    row.push({ x, text, font, size: run.size, color: run.color, underline: run.underline, width });
  }

  /**
   * The appearance stream's operators: the lines drawn from the top of a box
   * `height` points high, whose bottom left is the origin.
   *
   * @param {Layout} laid
   * @param {number} height
   * @param {(text: string, font: string) => string} encode the text as a PDF
   *   string in the font, such as `<0041>`
   * @param {Record<string, string>} names each font's resource name
   * @returns {string}
   */
  function contentStream({ lines }, height, encode, names) {
    const operators = [];
    for (const { baseline, items } of lines) {
      const y = height - baseline;
      for (const item of items) {
        const colour = rgb(item.color).map(number).join(" ");
        operators.push(
          `BT /${names[item.font]} ${number(item.size)} Tf ${colour} rg ${number(item.x)} ${number(y)} Td ${encode(item.text, item.font)} Tj ET`,
        );
        if (item.underline) {
          const under = y - UNDERLINE_OFFSET * item.size;
          operators.push(
            `${colour} RG ${number(UNDERLINE_THICKNESS * item.size)} w ${number(item.x)} ${number(under)} m ${number(item.x + item.width)} ${number(under)} l S`,
          );
        }
      }
    }
    return operators.join("\n");
  }

  /**
   * @param {string} colour #rrggbb
   * @param {number} width
   * @param {number} height
   * @returns {string} the operators that fill a box's background, from the
   *   origin, before its text
   */
  function backgroundStream(colour, width, height) {
    return `${rgb(colour).map(number).join(" ")} rg 0 0 ${number(width)} ${number(height)} re f`;
  }

  /** @param {number} value @returns {string} as PDF writes numbers, without needless digits */
  function number(value) {
    return String(Math.round(value * 1000) / 1000);
  }

  /** @param {string} colour #rrggbb @returns {number[]} its red, green and blue, from 0 to 1 */
  function rgb(colour) {
    return [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  }

  /**
   * @param {Model} model
   * @returns {string} its text alone, a line a block, with list markers, for
   *   the annotation's Contents
   */
  function plainText(model) {
    const markers = markersOf(model);
    return model.blocks
      .map((block, i) => (markers[i] ? `${markers[i]} ` : "") + block.runs.map((run) => run.text).join(""))
      .join("\n");
  }

  /**
   * @param {Model} model
   * @returns {string} its rich text as XHTML, as Acrobat reads a FreeText
   *   annotation's RC, a paragraph a block, with list markers as text
   */
  function richTextXhtml(model) {
    const markers = markersOf(model);
    const paragraphs = model.blocks.map((block, i) => {
      const marker = markers[i] ? `<span style="${spanStyle(block.runs[0])}">${escape(markers[i])} </span>` : "";
      const spans = block.runs
        .filter((run) => run.text)
        .map((run) => `<span style="${spanStyle(run)}">${escape(run.text)}</span>`)
        .join("");
      return `<p dir="ltr">${marker}${spans}</p>`;
    });
    return (
      '<?xml version="1.0"?><body xmlns="http://www.w3.org/1999/xhtml" ' +
      'xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:11.0.0" xfa:spec="2.0.2" ' +
      `style="font-size:${DEFAULT_SIZE}pt;text-align:left;font-family:Helvetica,sans-serif">${paragraphs.join("")}</body>`
    );
  }

  /** @param {Run} run @returns {string} its style, in CSS */
  function spanStyle(run) {
    return [
      `font-size:${number(run.size)}pt`,
      `color:${run.color}`,
      `font-weight:${run.bold ? "bold" : "normal"}`,
      `font-style:${run.italic ? "italic" : "normal"}`,
      `text-decoration:${run.underline ? "underline" : "none"}`,
    ].join(";");
  }

  /**
   * @param {Run} run
   * @returns {Record<string, string>} its style in the box's contenteditable,
   *   as CSS properties, in pixels that stand for points
   */
  function boxStyle(run) {
    return {
      fontSize: `${number(run.size)}px`,
      color: run.color,
      fontWeight: run.bold ? "bold" : "normal",
      fontStyle: run.italic ? "italic" : "normal",
      textDecoration: run.underline ? "underline" : "none",
    };
  }

  /**
   * @param {string} text
   * @returns {string} for XML, in ASCII alone, with every other character as
   *   a reference, so that the annotation's RC is a byte string, which pdf.js
   *   reads, as other apps do
   */
  function escape(text) {
    return [...text]
      .map((c) => {
        const code = /** @type {number} */ (c.codePointAt(0));
        return /[&<>"']/.test(c) || code > 126 || (code < 32 && c !== "\n") ? `&#${code};` : c;
      })
      .join("");
  }

  /**
   * A place in a model's text: a block, and a place in its runs' text, in
   * UTF-16 units, as the DOM counts them.
   * @typedef {{ block: number, offset: number }} Position
   */

  /** Where a style change at a bare caret puts what's typed next, until the box is saved. */
  const CARET = "​";

  /**
   * @param {Model} model
   * @returns {Model} a copy, which the operations below change
   */
  function copyModel(model) {
    return { blocks: model.blocks.map((block) => ({ list: block.list, runs: block.runs.map((run) => ({ ...run })) })) };
  }

  /**
   * Splits a block's runs at an offset, so that a run starts there.
   *
   * @param {Block} block
   * @param {number} offset
   * @returns {number} the index of the run that starts there, or the runs' count
   */
  function splitAt(block, offset) {
    let at = 0;
    for (let i = 0; i < block.runs.length; i++) {
      const run = block.runs[i];
      if (offset <= at) return i;
      if (offset < at + run.text.length) {
        const cut = offset - at;
        block.runs.splice(i, 1, { ...run, text: run.text.slice(0, cut) }, { ...run, text: run.text.slice(cut) });
        return i + 1;
      }
      at += run.text.length;
    }
    return block.runs.length;
  }

  /**
   * @param {Model} model
   * @param {Position} start
   * @param {Position} end
   * @returns {Run[]} the runs between, once they're split there
   */
  function runsBetween(model, start, end) {
    /** @type {Run[]} */
    const runs = [];
    for (let b = start.block; b <= end.block; b++) {
      const block = model.blocks[b];
      if (!block) continue;
      if (b === start.block) splitAt(block, start.offset);
      if (b === end.block) splitAt(block, end.offset);
      // Once both splits are made, which move the runs after them.
      const from = b === start.block ? splitAt(block, start.offset) : 0;
      const to = b === end.block ? splitAt(block, end.offset) : block.runs.length;
      runs.push(...block.runs.slice(from, to).filter((run) => run.text));
    }
    return runs;
  }

  /**
   * Changes the style of the text between two places.
   *
   * @param {Model} model
   * @param {Position} start
   * @param {Position} end
   * @param {Partial<Run>} style
   * @returns {Model}
   */
  function formatRange(model, start, end, style) {
    const changed = copyModel(model);
    for (const run of runsBetween(changed, start, end)) Object.assign(run, styleOnly(style));
    return changed;
  }

  /**
   * @param {Model} model
   * @param {Position} start
   * @param {Position} end
   * @param {"bold" | "italic" | "underline"} key
   * @returns {boolean} whether all the text between has the style, so that
   *   toggling it takes it away
   */
  function rangeHas(model, start, end, key) {
    const runs = runsBetween(copyModel(model), start, end).filter((run) => run.text.replaceAll(CARET, ""));
    return runs.length > 0 && runs.every((run) => run[key]);
  }

  /**
   * @param {Model} model
   * @param {Position} at
   * @returns {Run} the style of the text before a place, as typing there
   *   takes it, or after it at a block's start
   */
  function styleAt(model, { block, offset }) {
    const runs = model.blocks[block]?.runs ?? [makeRun()];
    let start = 0;
    for (const run of runs) {
      const end = start + run.text.length;
      if (offset <= end && (offset > start || start === 0)) return { ...run, text: "" };
      start = end;
    }
    return { ...(runs.at(-1) ?? makeRun()), text: "" };
  }

  /**
   * Puts a run of CARET in a style at a place, after which the browser types
   * in that style.
   *
   * @param {Model} model
   * @param {Position} at
   * @param {Partial<Run>} style
   * @returns {Model}
   */
  function insertCaret(model, at, style) {
    const changed = copyModel(model);
    const block = changed.blocks[at.block];
    if (!block) return changed;
    const index = splitAt(block, at.offset);
    // A caret run already there takes the style instead.
    const before = block.runs[index - 1];
    if (before?.text === CARET) {
      Object.assign(before, styleOnly(style));
      return changed;
    }
    block.runs.splice(index, 0, { ...styleAt(model, at), ...styleOnly(style), text: CARET });
    return changed;
  }

  /**
   * Makes the blocks between two places items of a list, or paragraphs if
   * they all are of that list already.
   *
   * @param {Model} model
   * @param {number} from the first block
   * @param {number} to the last block
   * @param {"bullet" | "number"} list
   * @returns {Model}
   */
  function toggleList(model, from, to, list) {
    const changed = copyModel(model);
    const blocks = changed.blocks.slice(from, to + 1);
    const off = blocks.every((block) => block.list === list);
    for (const block of blocks) block.list = off ? null : list;
    return changed;
  }

  /**
   * @param {Partial<Run>} style
   * @returns {Partial<Run>} its known styles alone, never its text
   */
  function styleOnly(style) {
    /** @type {Partial<Run>} */
    const only = {};
    if (typeof style.bold === "boolean") only.bold = style.bold;
    if (typeof style.italic === "boolean") only.italic = style.italic;
    if (typeof style.underline === "boolean") only.underline = style.underline;
    if (isColour(style.color)) only.color = /** @type {string} */ (style.color).toLowerCase();
    if (Number.isFinite(style.size) && /** @type {number} */ (style.size) > 0) only.size = style.size;
    return only;
  }

  /**
   * @param {Model} model
   * @returns {Model} without the CARET runs, as it's saved
   */
  function withoutCarets(model) {
    return normalize({
      blocks: model.blocks.map((block) => ({
        ...block,
        runs: block.runs.map((run) => ({ ...run, text: run.text.replaceAll(CARET, "") })),
      })),
    });
  }

  window.PDFLionRichText = Object.freeze({
    CARET,
    formatRange,
    insertCaret,
    rangeHas,
    styleAt,
    toggleList,
    withoutCarets,
    BACKGROUNDS,
    COLOURS,
    DEFAULT_SIZE,
    FONTS,
    LINE_HEIGHT,
    LIST_INDENT,
    SIZES,
    backgroundStream,
    contentStream,
    fontOf,
    isColour,
    isEmpty,
    layout,
    makeRun,
    normalize,
    plainText,
    rgb,
    richTextXhtml,
    boxStyle,
  });
})();
