/**
 * The tool settings PDFLion remembers, which every tab shares: the eraser's
 * mode and size, how the select tool selects, the pages' colours, the
 * colours Pencil and Highlight offer, whether only a pen draws, and whether
 * that was ever chosen, and the favourites, each a drawing tool with its
 * settings.
 * They come from the viewer, whose messages main checks, and from
 * state.json, which an earlier version or a hand edit may have left, so this
 * module checks them, and rebuilds each from its known fields.
 * Free of Electron and Node, in src/shared/, so that the web app can use it
 * too, and unit tests under plain Node.
 */

/** The eraser's modes: erasing the parts of strokes under it, or whole drawings. */
const ERASER_MODES = ["line", "object"];

/** The eraser's size, in points, as its slider allows. */
const ERASER_SIZE = { min: 2, max: 50 };

/**
 * @typedef {object} EraserSettings
 * @property {"line" | "object"} mode
 * @property {number} size in points
 */

/** @type {Readonly<EraserSettings>} */
export const DEFAULT_ERASER = Object.freeze({ mode: "object", size: 10 });

/** How the select tool selects: what a rectangle reaches, or a shape drawn by hand. */
const SELECT_MODES = ["rectangle", "freeform"];

/**
 * @typedef {object} SelectSettings
 * @property {"rectangle" | "freeform"} mode
 */

/** @type {Readonly<SelectSettings>} */
export const DEFAULT_SELECT = Object.freeze({ mode: "rectangle" });

/**
 * How the pages show: as the document has them, on sepia paper, or dark,
 * with their annotations. Only the view changes, never the document.
 */
export const PAGE_COLORS = ["original", "sepia", "dark"];

/**
 * The settings a favourite has besides its colour, for each drawing tool,
 * with the ranges of pdf.js's inputs for them in web/viewer.html:
 * #editorInkThickness and #editorInkOpacity for Pencil, #editorFreeTextFontSize
 * for Text, and #editorFreeHighlightThickness for Highlight.
 * @type {Record<string, Record<string, [number, number]>>}
 */
const TOOLS = {
  ink: { thickness: [1, 20], opacity: [0.05, 1] },
  freetext: { size: [5, 100] },
  highlight: { thickness: [8, 24] },
};

/**
 * The names the menus give colours (colourName()), each with a shade for
 * Pencil, and a lighter one for Highlight, pdf.js's own where it has the
 * colour (`highlightEditorColors` in web/app_options.js). bridge.js repeats
 * them, and the texts name them as `menuStrokeColour` and the name.
 * @type {ReadonlyArray<readonly [string, string, string]>}
 */
export const STROKE_COLOURS = Object.freeze([
  ["Black", "#000000", "#bdc1c6"],
  ["Grey", "#5f6368", "#dadce0"],
  ["Red", "#d93025", "#ff4f5f"],
  ["Orange", "#e37400", "#ffcc80"],
  ["Yellow", "#f9ab00", "#ffff98"],
  ["Green", "#188038", "#53ffbc"],
  ["Blue", "#1a73e8", "#80ebff"],
  ["Purple", "#9334e6", "#e1c4ff"],
  ["Pink", "#e52592", "#ffcbe6"],
]);

/** How many colours Pencil and Highlight each offer, which the user can change. */
export const PRESET_COUNT = 5;

/**
 * @typedef {object} ColourPresets
 * @property {string[]} ink Pencil's, each `#rrggbb` in lower case
 * @property {string[]} highlight Highlight's
 */

/**
 * The colours Pencil and Highlight offer until the user changes them:
 * Highlight's are pdf.js's own (`highlightEditorColors` in
 * web/app_options.js), and Pencil's go with them, one for one, which Pen
 * Type follows. bridge.js repeats them.
 * @type {Readonly<ColourPresets>}
 */
export const DEFAULT_COLOURS = Object.freeze({
  ink: Object.freeze(["#000000", "#188038", "#1a73e8", "#9334e6", "#d93025"]),
  highlight: Object.freeze(["#ffff98", "#53ffbc", "#80ebff", "#ffcbe6", "#ff4f5f"]),
});

/**
 * @param {unknown} value
 * @returns {value is string} whether it's a colour as `#rrggbb`
 */
export function isHexColour(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * @param {unknown} value
 * @returns {ColourPresets | null} Pencil's and Highlight's colours, in lower
 *   case, or null unless each has PRESET_COUNT colours
 */
export function parseColours(value) {
  if (!isRecord(value)) return null;
  /** @param {unknown} list */
  const colours = (list) =>
    Array.isArray(list) && list.length === PRESET_COUNT && list.every(isHexColour)
      ? list.map((colour) => colour.toLowerCase())
      : null;
  const ink = colours(value.ink);
  const highlight = colours(value.highlight);
  return ink && highlight ? { ink, highlight } : null;
}

/**
 * @param {string} hex `#rrggbb`
 * @returns {string} the name in STROKE_COLOURS of the colour nearest it, in
 *   either shade, which the menus label it with. bridge.js repeats it.
 */
export function colourName(hex) {
  const parts = (/** @type {string} */ colour) =>
    [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  const [r, g, b] = parts(hex);
  let nearest = STROKE_COLOURS[0][0];
  let least = Infinity;
  for (const [name, ...shades] of STROKE_COLOURS) {
    for (const shade of shades) {
      const [r2, g2, b2] = parts(shade);
      // Weighted as the eye sees differences, roughly.
      const distance = 2 * (r - r2) ** 2 + 4 * (g - g2) ** 2 + 3 * (b - b2) ** 2;
      if (distance < least) [nearest, least] = [name, distance];
    }
  }
  return nearest;
}

/**
 * The line widths the page menu gives selected strokes, by name, in points:
 * Pencil's, and Highlight's, within the ranges of TOOLS. bridge.js repeats
 * them, and the texts name them as `menuStrokeWidth` and the name.
 * @type {ReadonlyArray<readonly [string, number, number]>}
 */
export const STROKE_WIDTHS = Object.freeze([
  ["ExtraFine", 1, 8],
  ["Fine", 2, 12],
  ["Medium", 4, 16],
  ["Thick", 8, 20],
  ["ExtraThick", 14, 24],
]);

/** What the viewer may change, any of them at once. */
const SETTINGS = ["eraser", "select", "pageColors", "colours", "penOnly", "favourites"];

/**
 * Far more than anyone saves. It only keeps the messages and state.json
 * small.
 */
export const MAX_FAVOURITES = 500;

/**
 * @typedef {object} Favourite
 * @property {"ink" | "freetext" | "highlight" | "eraser"} tool pdf.js's name
 *   for it, or "eraser" for PDFLion's own, which has only its own settings
 * @property {string} [color] `#rrggbb`, in lower case, for all but the eraser
 * @property {number} [thickness] for ink and highlight
 * @property {number} [opacity] for ink
 * @property {number} [size] for freetext and the eraser
 * @property {"line" | "object"} [mode] for the eraser
 */

/**
 * @typedef {object} ToolSettings
 * @property {EraserSettings} eraser
 * @property {SelectSettings} select
 * @property {"original" | "sepia" | "dark"} pageColors
 * @property {ColourPresets} colours the colours Pencil and Highlight offer
 * @property {boolean} penOnly whether only a pen draws in the drawing tools,
 *   while fingers scroll and zoom, as iPadOS's "Only Draw with Apple Pencil"
 * @property {boolean} penOnlyChosen whether pen-only drawing was ever turned
 *   on or off: by hand, by an import, or by the first pen to press on a
 *   page, which turns it on only until then. Main and the web app's shell
 *   set it with any change to `penOnly`, and the viewer can't.
 * @property {Favourite[]} favourites
 */

/**
 * @param {unknown} value
 * @returns {EraserSettings | null}
 */
export function parseEraser(value) {
  if (!isRecord(value)) return null;
  const { mode, size } = value;
  if (typeof mode !== "string" || !ERASER_MODES.includes(mode)) return null;
  if (!isInRange(size, ERASER_SIZE.min, ERASER_SIZE.max)) return null;
  return { mode: /** @type {EraserSettings["mode"]} */ (mode), size };
}

/**
 * @param {unknown} value
 * @returns {SelectSettings | null}
 */
export function parseSelect(value) {
  if (!isRecord(value)) return null;
  const { mode } = value;
  if (typeof mode !== "string" || !SELECT_MODES.includes(mode)) return null;
  return { mode: /** @type {SelectSettings["mode"]} */ (mode) };
}

/**
 * @param {unknown} value
 * @returns {Favourite | null} the favourite, with only the settings its tool
 *   has, or null if it's no favourite
 */
export function parseFavourite(value) {
  if (!isRecord(value)) return null;
  const { tool, color } = value;
  if (tool === "eraser") {
    const eraser = parseEraser(value);
    return eraser && { tool, ...eraser };
  }
  if (typeof tool !== "string" || !Object.hasOwn(TOOLS, tool)) return null;
  if (!isHexColour(color)) return null;
  /** @type {Record<string, unknown>} */
  const favourite = { tool, color: color.toLowerCase() };
  for (const [name, [min, max]] of Object.entries(TOOLS[tool])) {
    if (!isInRange(value[name], min, max)) return null;
    favourite[name] = value[name];
  }
  return /** @type {Favourite} */ (favourite);
}

/**
 * @param {unknown} value
 * @returns {Favourite[] | null} the favourites, without repeats, or null
 *   unless every one is a favourite and there are at most MAX_FAVOURITES
 */
export function parseFavourites(value) {
  if (!Array.isArray(value) || value.length > MAX_FAVOURITES) return null;
  const favourites = value.map(parseFavourite);
  if (favourites.includes(null)) return null;
  return withoutRepeats(/** @type {Favourite[]} */ (favourites));
}

/**
 * Checks what the viewer sends to change: the eraser's settings, the select
 * tool's, the pages' colours, Pencil's and Highlight's colours, whether
 * only a pen draws, the favourites, or several of them.
 *
 * @param {unknown} value
 * @returns {Partial<ToolSettings> | null} the changes, or null if anything in
 *   them is wrong
 */
export function parseToolSettings(value) {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.some((key) => !SETTINGS.includes(key))) return null;
  /** @type {Partial<ToolSettings>} */
  const settings = {};
  if (Object.hasOwn(value, "eraser")) {
    const eraser = parseEraser(value.eraser);
    if (!eraser) return null;
    settings.eraser = eraser;
  }
  if (Object.hasOwn(value, "select")) {
    const select = parseSelect(value.select);
    if (!select) return null;
    settings.select = select;
  }
  if (Object.hasOwn(value, "pageColors")) {
    const { pageColors } = value;
    if (typeof pageColors !== "string" || !PAGE_COLORS.includes(pageColors)) return null;
    settings.pageColors = /** @type {ToolSettings["pageColors"]} */ (pageColors);
  }
  if (Object.hasOwn(value, "colours")) {
    const colours = parseColours(value.colours);
    if (!colours) return null;
    settings.colours = colours;
  }
  if (Object.hasOwn(value, "penOnly")) {
    if (typeof value.penOnly !== "boolean") return null;
    settings.penOnly = value.penOnly;
  }
  if (Object.hasOwn(value, "favourites")) {
    const favourites = parseFavourites(value.favourites);
    if (!favourites) return null;
    settings.favourites = favourites;
  }
  return settings;
}

/**
 * Reads the tool settings as state.json stores them. Whatever's wrong is
 * left out: the eraser's and the select tool's settings fall back to the
 * defaults, the pages show their original colours, Pencil and Highlight
 * offer their default colours, pen-only drawing
 * is off and unchosen unless it's on or chosen, and favourites that aren't
 * are dropped.
 *
 * @param {unknown} toolSettings the `toolSettings` key: `{ eraser, select,
 *   pageColors, colours, penOnly, penOnlyChosen }`
 * @param {unknown} favourites the `favourites` key
 * @returns {ToolSettings}
 */
export function readToolSettings(toolSettings, favourites) {
  const settings = isRecord(toolSettings) ? toolSettings : {};
  const eraser = parseEraser(settings.eraser);
  const select = parseSelect(settings.select);
  const list = Array.isArray(favourites) ? favourites.map(parseFavourite) : [];
  return {
    eraser: eraser ?? { ...DEFAULT_ERASER },
    select: select ?? { ...DEFAULT_SELECT },
    pageColors:
      typeof settings.pageColors === "string" && PAGE_COLORS.includes(settings.pageColors)
        ? /** @type {ToolSettings["pageColors"]} */ (settings.pageColors)
        : "original",
    colours: parseColours(settings.colours) ?? {
      ink: [...DEFAULT_COLOURS.ink],
      highlight: [...DEFAULT_COLOURS.highlight],
    },
    penOnly: settings.penOnly === true,
    penOnlyChosen: settings.penOnlyChosen === true,
    favourites: withoutRepeats(list.filter((favourite) => favourite !== null)).slice(
      0,
      MAX_FAVOURITES,
    ),
  };
}

/**
 * @param {ToolSettings} current
 * @param {Partial<ToolSettings>} changes checked with parseToolSettings(),
 *   or read from a settings file
 * @returns {ToolSettings} the settings with the changes, with pen-only
 *   drawing chosen once a change sets it
 */
export function changeToolSettings(current, { eraser, select, pageColors, colours, penOnly, favourites }) {
  return {
    eraser: eraser ?? current.eraser,
    select: select ?? current.select,
    pageColors: pageColors ?? current.pageColors,
    colours: colours ?? current.colours,
    penOnly: penOnly ?? current.penOnly,
    penOnlyChosen: current.penOnlyChosen || penOnly !== undefined,
    favourites: favourites ?? current.favourites,
  };
}

/**
 * Adds favourites after those there are, leaving out the ones that are there
 * already, and keeping MAX_FAVOURITES at most.
 *
 * @param {Favourite[]} favourites as readToolSettings() gives them
 * @param {Favourite[]} more as parseFavourite() makes them
 * @returns {{ favourites: Favourite[], added: number }} all of them, and how
 *   many of `more` are new
 */
export function addFavourites(favourites, more) {
  const all = withoutRepeats([...favourites, ...more]).slice(0, MAX_FAVOURITES);
  return { favourites: all, added: Math.max(0, all.length - favourites.length) };
}

/**
 * @param {Favourite[]} favourites
 * @param {Favourite} favourite
 * @returns {Favourite[]} the favourites without `favourite`
 */
export function removeFavourite(favourites, favourite) {
  const key = favouriteKey(favourite);
  return favourites.filter((other) => favouriteKey(other) !== key);
}

/**
 * @param {Favourite[]} favourites
 * @returns {Favourite[]} the first of each set of equal favourites
 */
function withoutRepeats(favourites) {
  const seen = new Set();
  return favourites.filter((favourite) => {
    const key = favouriteKey(favourite);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * @param {Favourite} favourite as parseFavourite() makes it, with its fields
 *   in a fixed order
 * @returns {string} the same for equal favourites only
 */
function favouriteKey(favourite) {
  return JSON.stringify(favourite);
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>} whether it's a plain object
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @param {number} min
 * @param {number} max
 * @returns {value is number}
 */
function isInRange(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}
