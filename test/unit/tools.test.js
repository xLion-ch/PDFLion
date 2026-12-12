import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addFavourites,
  changeToolSettings,
  colourName,
  DEFAULT_COLOURS,
  DEFAULT_ERASER,
  DEFAULT_SELECT,
  MAX_FAVOURITES,
  parseEraser,
  parseFavourite,
  parseFavourites,
  parseSelect,
  parseToolSettings,
  readToolSettings,
  removeFavourite,
} from "../../src/shared/tools.js";

const pencil = { tool: "ink", color: "#1e66f5", thickness: 1, opacity: 1 };
const text = { tool: "freetext", color: "#000000", size: 10 };
const highlight = { tool: "highlight", color: "#ffff98", thickness: 12 };

/**
 * @param {number} count
 * @returns {object[]} that many different Pencil favourites
 */
function pencils(count) {
  return Array.from({ length: count }, (_, i) => ({
    ...pencil,
    color: `#${i.toString(16).padStart(6, "0")}`,
  }));
}

describe("tools parseEraser", () => {
  it("takes both modes, and sizes from 2 to 50 points", () => {
    for (const eraser of [
      { mode: "line", size: 2 },
      { mode: "object", size: 50 },
      { mode: "line", size: 12.5 },
    ]) {
      assert.deepEqual(parseEraser(eraser), eraser);
    }
  });

  it("keeps only the mode and the size", () => {
    assert.deepEqual(parseEraser({ mode: "line", size: 10, colour: "red" }), {
      mode: "line",
      size: 10,
    });
  });

  for (const eraser of [
    { mode: "pixel", size: 10 },
    { mode: "Line", size: 10 },
    { mode: "line", size: 1.9 },
    { mode: "line", size: 50.1 },
    { mode: "line", size: "10" },
    { mode: "line", size: Number.NaN },
    { mode: "line", size: Infinity },
    { mode: "line" },
    { size: 10 },
    null,
    "line",
    [],
  ]) {
    it(`refuses ${JSON.stringify(eraser)}`, () => {
      assert.equal(parseEraser(eraser), null);
    });
  }
});

describe("tools parseFavourite", () => {
  it("takes a favourite of each tool", () => {
    for (const favourite of [pencil, text, highlight]) {
      assert.deepEqual(parseFavourite(favourite), favourite);
    }
  });

  it("takes the ends of pdf.js's ranges", () => {
    for (const favourite of [
      { ...pencil, thickness: 20, opacity: 0.05 },
      { ...text, size: 5 },
      { ...text, size: 100 },
      { ...highlight, thickness: 8 },
      { ...highlight, thickness: 24 },
    ]) {
      assert.deepEqual(parseFavourite(favourite), favourite);
    }
  });

  it("takes the eraser's favourite, with its mode and size and nothing else", () => {
    const eraser = { tool: "eraser", mode: "line", size: 20 };
    assert.deepEqual(parseFavourite(eraser), eraser);
    assert.deepEqual(parseFavourite({ ...eraser, color: "#000000", onclick: "x" }), eraser);
    assert.equal(parseFavourite({ ...eraser, mode: "stroke" }), null);
    assert.equal(parseFavourite({ ...eraser, size: 51 }), null);
    assert.equal(parseFavourite({ tool: "eraser", mode: "line" }), null);
  });

  it("writes colours in lower case", () => {
    assert.equal(parseFavourite({ ...pencil, color: "#1E66F5" })?.color, "#1e66f5");
  });

  it("keeps only the settings of its tool", () => {
    assert.deepEqual(parseFavourite({ ...text, thickness: 3, opacity: 0.5, onclick: "x" }), text);
  });

  for (const [description, favourite] of [
    ["a thickness beyond Pencil's", { ...pencil, thickness: 21 }],
    ["an opacity below Pencil's", { ...pencil, opacity: 0 }],
    ["an opacity above Pencil's", { ...pencil, opacity: 1.5 }],
    ["a size below Text's", { ...text, size: 4 }],
    ["a size beyond Text's", { ...text, size: 101 }],
    ["a thickness below Highlight's", { ...highlight, thickness: 7 }],
    ["a thickness beyond Highlight's", { ...highlight, thickness: 25 }],
    ["a missing setting", { tool: "ink", color: "#1e66f5", thickness: 1 }],
    ["a setting as text", { ...text, size: "10" }],
    ["a setting that isn't a number", { ...pencil, opacity: Number.NaN }],
    ["no colour", { tool: "freetext", size: 10 }],
    ["a colour name", { ...text, color: "red" }],
    ["a short colour", { ...text, color: "#fff" }],
    ["a colour with alpha", { ...text, color: "#1e66f5ff" }],
    ["a colour that isn't hexadecimal", { ...text, color: "#1e66fg" }],
    ["a colour with space around it", { ...text, color: " #1e66f5" }],
    ["another tool", { ...highlight, tool: "stamp" }],
    ["an inherited property as the tool", { ...text, tool: "toString" }],
    ["no tool", { color: "#1e66f5", size: 10 }],
    ["something else than an object", "ink"],
    ["a list", [pencil]],
    ["null", null],
  ]) {
    it(`refuses ${description}`, () => {
      assert.equal(parseFavourite(favourite), null);
    });
  }
});

describe("tools parseFavourites", () => {
  it("takes a list of favourites", () => {
    assert.deepEqual(parseFavourites([pencil, text, highlight]), [pencil, text, highlight]);
    assert.deepEqual(parseFavourites([]), []);
  });

  it("drops repeats, keeping the first", () => {
    const thicker = { ...pencil, thickness: 2 };
    assert.deepEqual(
      parseFavourites([pencil, thicker, { ...pencil, color: "#1E66F5" }, text, { ...pencil }]),
      [pencil, thicker, text],
    );
  });

  it(`takes ${MAX_FAVOURITES} favourites and no more`, () => {
    assert.equal(parseFavourites(pencils(MAX_FAVOURITES))?.length, MAX_FAVOURITES);
    assert.equal(parseFavourites(pencils(MAX_FAVOURITES + 1)), null);
  });

  it("refuses a list with anything else in it", () => {
    assert.equal(parseFavourites([pencil, { ...text, size: 200 }]), null);
    assert.equal(parseFavourites([pencil, null]), null);
  });

  it("refuses what isn't a list", () => {
    assert.equal(parseFavourites(pencil), null);
    assert.equal(parseFavourites("[]"), null);
  });
});

describe("tools parseToolSettings", () => {
  it("takes the eraser's settings, pen-only drawing, the favourites, or several", () => {
    const eraser = { mode: "line", size: 20 };
    assert.deepEqual(parseToolSettings({ eraser }), { eraser });
    assert.deepEqual(parseToolSettings({ penOnly: true }), { penOnly: true });
    assert.deepEqual(parseToolSettings({ penOnly: false }), { penOnly: false });
    assert.deepEqual(parseToolSettings({ favourites: [text] }), { favourites: [text] });
    assert.deepEqual(parseToolSettings({ eraser, favourites: [] }), { eraser, favourites: [] });
    assert.deepEqual(parseToolSettings({ eraser, penOnly: true, favourites: [] }), {
      eraser,
      penOnly: true,
      favourites: [],
    });
  });

  it("takes the select tool's mode", () => {
    assert.deepEqual(parseToolSettings({ select: { mode: "freeform" } }), { select: { mode: "freeform" } });
    assert.equal(parseToolSettings({ select: { mode: "lasso" } }), null);
    assert.equal(parseToolSettings({ select: undefined }), null);
  });

  it("takes the pages' colours", () => {
    for (const pageColors of ["original", "sepia", "dark"]) {
      assert.deepEqual(parseToolSettings({ pageColors }), { pageColors });
    }
    for (const pageColors of ["night", "", null, true]) {
      assert.equal(parseToolSettings({ pageColors }), null, String(pageColors));
    }
  });

  it("takes five colours each for Pencil and Highlight, in lower case", () => {
    const ink = ["#000000", "#ABCDEF", "#111111", "#222222", "#333333"];
    const highlight = ["#ffff98", "#53ffbc", "#80ebff", "#ffcbe6", "#ff4f5f"];
    assert.deepEqual(parseToolSettings({ colours: { ink, highlight, more: [] } }), {
      colours: { ink: ink.map((colour) => colour.toLowerCase()), highlight },
    });
    for (const colours of [
      { ink: ink.slice(1), highlight },
      { ink: [...ink, "#444444"], highlight },
      { ink: ["red", ...ink.slice(1)], highlight },
      { ink: ["#12345", ...ink.slice(1)], highlight },
      { ink },
      ink,
      null,
    ]) {
      assert.equal(parseToolSettings({ colours }), null, JSON.stringify(colours));
    }
  });

  it("names a colour by the nearest of the menus' names", () => {
    assert.deepEqual(
      [...DEFAULT_COLOURS.ink, ...DEFAULT_COLOURS.highlight].map(colourName),
      ["Black", "Green", "Blue", "Purple", "Red", "Yellow", "Green", "Blue", "Pink", "Red"],
    );
    assert.equal(colourName("#ff8800"), "Orange");
    assert.equal(colourName("#777777"), "Grey");
  });

  it("drops repeated favourites", () => {
    assert.deepEqual(parseToolSettings({ favourites: [text, text] }), { favourites: [text] });
  });

  for (const [description, settings] of [
    ["nothing to change", {}],
    ["anything else", { eraser: DEFAULT_ERASER, theme: "dark" }],
    ["a wrong eraser", { eraser: { mode: "line", size: 100 } }],
    ["pen-only drawing that isn't true or false", { penOnly: "yes" }],
    ["a missing pen-only setting", { penOnly: undefined }],
    ["a wrong favourite", { eraser: DEFAULT_ERASER, favourites: [{ ...pencil, opacity: 2 }] }],
    ["too many favourites", { favourites: pencils(MAX_FAVOURITES + 1) }],
    ["a missing eraser", { eraser: undefined }],
    ["a list", [{ eraser: DEFAULT_ERASER }]],
    ["null", null],
  ]) {
    it(`refuses ${description}`, () => {
      assert.equal(parseToolSettings(settings), null);
    });
  }
});

describe("tools parseSelect", () => {
  it("takes a rectangle or a freeform shape, and nothing else", () => {
    assert.deepEqual(parseSelect({ mode: "rectangle" }), { mode: "rectangle" });
    assert.deepEqual(parseSelect({ mode: "freeform", size: 3 }), { mode: "freeform" });
    for (const value of [{ mode: "circle" }, {}, null, "freeform", []]) {
      assert.equal(parseSelect(value), null, JSON.stringify(value));
    }
  });
});

describe("tools readToolSettings", () => {
  it("reads what state.json holds", () => {
    const eraser = { mode: "line", size: 30 };
    assert.deepEqual(
      readToolSettings({ eraser, penOnly: true, penOnlyChosen: true }, [pencil, highlight]),
      {
        eraser,
        select: DEFAULT_SELECT,
        pageColors: "original",
        colours: DEFAULT_COLOURS,
        penOnly: true,
        penOnlyChosen: true,
        favourites: [pencil, highlight],
      },
    );
  });

  it("starts with the default eraser, pen-only drawing off, and no favourites", () => {
    const settings = readToolSettings(undefined, undefined);
    assert.deepEqual(settings, {
      eraser: { mode: "object", size: 10 },
      select: { mode: "rectangle" },
      pageColors: "original",
      colours: DEFAULT_COLOURS,
      penOnly: false,
      penOnlyChosen: false,
      favourites: [],
    });
    // A copy, which the caller may change.
    assert.notEqual(settings.eraser, DEFAULT_ERASER);
  });

  it("reads earlier versions' settings, which had no pen-only drawing", () => {
    assert.equal(readToolSettings({ eraser: DEFAULT_ERASER }, []).penOnly, false);
  });

  it("turns pen-only drawing on only for true", () => {
    for (const penOnly of [1, "true", null, {}]) {
      assert.equal(readToolSettings({ penOnly }, []).penOnly, false, String(penOnly));
    }
  });

  it("has pen-only drawing chosen only for true, as earlier versions never chose it", () => {
    assert.equal(readToolSettings({ penOnly: false }, []).penOnlyChosen, false);
    assert.equal(readToolSettings({ penOnly: false, penOnlyChosen: true }, []).penOnlyChosen, true);
    for (const penOnlyChosen of [1, "true", null, {}]) {
      const { penOnlyChosen: chosen } = readToolSettings({ penOnlyChosen }, []);
      assert.equal(chosen, false, String(penOnlyChosen));
    }
  });

  it("reads the select tool's mode, and falls back to the rectangle", () => {
    assert.deepEqual(readToolSettings({ select: { mode: "freeform" } }, []).select, { mode: "freeform" });
    for (const toolSettings of [{ select: { mode: "lasso" } }, {}, undefined]) {
      assert.deepEqual(readToolSettings(toolSettings, []).select, DEFAULT_SELECT);
    }
  });

  it("reads Pencil's and Highlight's colours, and falls back to the default ones", () => {
    const colours = { ink: [...DEFAULT_COLOURS.highlight], highlight: [...DEFAULT_COLOURS.ink] };
    assert.deepEqual(readToolSettings({ colours }, []).colours, colours);
    for (const wrong of [{ ink: [] }, "#000000", undefined]) {
      assert.deepEqual(readToolSettings({ colours: wrong }, []).colours, DEFAULT_COLOURS);
    }
  });

  it("reads the pages' colours, and falls back to the original ones", () => {
    assert.equal(readToolSettings({ pageColors: "dark" }, []).pageColors, "dark");
    for (const pageColors of ["night", 1, undefined]) {
      assert.equal(readToolSettings({ pageColors }, []).pageColors, "original");
    }
  });

  it("falls back to the default eraser for a wrong one", () => {
    for (const toolSettings of [{ eraser: { mode: "pixel", size: 10 } }, { eraser: null }, "line", []]) {
      assert.deepEqual(readToolSettings(toolSettings, []).eraser, DEFAULT_ERASER);
    }
  });

  it("drops wrong and repeated favourites, and keeps the rest", () => {
    assert.deepEqual(
      readToolSettings(undefined, [pencil, { ...text, size: 1 }, "ink", pencil, highlight]).favourites,
      [pencil, highlight],
    );
    assert.deepEqual(readToolSettings(undefined, { 0: pencil }).favourites, []);
  });

  it(`keeps the first ${MAX_FAVOURITES} favourites`, () => {
    const favourites = pencils(MAX_FAVOURITES + 10);
    assert.deepEqual(
      readToolSettings(undefined, favourites).favourites,
      favourites.slice(0, MAX_FAVOURITES),
    );
  });
});

describe("tools changeToolSettings", () => {
  const current = readToolSettings({ eraser: DEFAULT_ERASER }, [pencil]);

  it("changes what the changes have, and leaves the rest", () => {
    const eraser = { mode: "line", size: 20 };
    assert.deepEqual(changeToolSettings(current, { eraser }), { ...current, eraser });
    assert.deepEqual(changeToolSettings(current, { favourites: [text] }), {
      ...current,
      favourites: [text],
    });
  });

  it("has pen-only drawing chosen once a change sets it, on or off", () => {
    for (const penOnly of [true, false]) {
      const changed = changeToolSettings(current, { penOnly });
      assert.deepEqual(changed, { ...current, penOnly, penOnlyChosen: true });
      assert.equal(changeToolSettings(changed, { favourites: [] }).penOnlyChosen, true, "for good");
    }
  });

  it("takes nothing else, such as a change that says it's chosen", () => {
    const changes = /** @type {any} */ ({ penOnlyChosen: true });
    assert.deepEqual(changeToolSettings(current, changes), current);
  });
});

describe("tools removeFavourite", () => {
  it("removes the favourite with the same settings", () => {
    const favourites = [pencil, text, highlight];
    assert.deepEqual(removeFavourite(favourites, { ...text }), [pencil, highlight]);
    assert.deepEqual(favourites, [pencil, text, highlight], "leaves the list as it was");
  });

  it("leaves the favourites when it isn't one of them", () => {
    assert.deepEqual(removeFavourite([pencil, text], { ...text, size: 11 }), [pencil, text]);
  });
});

describe("tools addFavourites", () => {
  it("adds the new favourites after the others, and says how many", () => {
    assert.deepEqual(addFavourites([pencil], [text, pencil, highlight]), {
      favourites: [pencil, text, highlight],
      added: 2,
    });
  });

  it("adds nothing that's there", () => {
    assert.deepEqual(addFavourites([pencil, text], [text, text]), {
      favourites: [pencil, text],
      added: 0,
    });
  });

  it(`keeps ${MAX_FAVOURITES} at most`, () => {
    const full = pencils(MAX_FAVOURITES - 1);
    assert.deepEqual(addFavourites(full, [text, highlight]), {
      favourites: [...full, text],
      added: 1,
    });
  });
});
