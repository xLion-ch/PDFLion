/**
 * The context menu of a document's pages: Cut, Copy, Paste and Delete, for
 * the drawings, text boxes and images pdf.js has selected, the text selected,
 * and what the clipboard holds, Colour, Line Width and Pen Type, for the
 * strokes selected, Send to Back, for the images selected, and Add Image
 * from File…. bridge.js asks for it on a right click or a long press on a
 * page, and pastes or adds an image at that place.
 *
 * Cut, Copy and Paste run here, as the Edit menu's roles do: the page gets
 * the clipboard events with the clipboard's data, without the permission to
 * read the clipboard, which permissions.js denies. Main reads only which
 * types of data the clipboard holds, to enable Paste, never the data.
 *
 * The thumbnails' context menu, in the sidebar and the page overview, is
 * here too: it only answers the page what was chosen, which bridge.js
 * carries out with pdf.js's page tools and PDFLion's.
 *
 * The channel names are repeated in src/preload/preload.cjs, which can't
 * import this module.
 */
import { clipboard, ipcMain, Menu, nativeImage } from "electron";
import { fromViewer } from "./ipc.js";
import * as tabs from "./tabs.js";
import { t } from "../shared/i18n.js";
import { colourName, isHexColour, PRESET_COUNT, STROKE_WIDTHS } from "../shared/tools.js";

/**
 * @typedef {object} PageMenuOptions what the page has to offer
 * @property {boolean} editors whether pdf.js has drawings, text boxes or
 *   images selected, which Cut, Copy and Delete take
 * @property {boolean} text whether text is selected, which Copy takes
 * @property {boolean} editable whether pdf.js lets the document have new
 *   annotations, which Paste and Add Image from File… add
 * @property {boolean} images whether pdf.js has images selected, which Send
 *   to Back sends under the page's other annotations
 * @property {boolean} strokes whether Pencil's drawings or highlights are
 *   selected, whose colour Colour changes
 * @property {boolean} shaped whether Pencil's drawings or free highlights
 *   are selected, whose width Line Width changes, and Pen Type their kind
 * @property {string[]} colours the colours Colour offers, as `#rrggbb`:
 *   Highlight's if only highlights are selected, else Pencil's, each of
 *   which gives a highlight Highlight's colour in its place
 * @property {string} colour the index in `colours` of the colour every
 *   stroke selected has, or "" for none or several
 * @property {string} width the name in STROKE_WIDTHS of the width every
 *   drawing and free highlight selected has, or ""
 * @property {"ink" | "highlight" | ""} type what every drawing and free
 *   highlight selected is, Pencil's or a highlight, or "" for both
 */

/**
 * @typedef {object} ThumbnailMenuOptions what the thumbnails' menu offers
 * @property {boolean} selected whether pages are selected, for Copy and
 *   Export Pages…
 * @property {boolean} deletable whether some pages are selected, but not
 *   all, for Cut and Delete
 * @property {boolean} pasting whether pdf.js waits to paste pages copied or
 *   cut, for Paste Before and After, and not the rest
 * @property {boolean} changeable whether the pages can change now
 * @property {boolean} selectMode whether to offer Select Pages, for touch
 */

/**
 * Insert Page's backgrounds, by bridge.js's names (PAGE_BACKGROUNDS) and
 * the Edit menu's texts.
 */
const BACKGROUNDS = [
  ["blank", "menuBackgroundBlank"],
  ["lined", "menuBackgroundLined"],
  ["grid", "menuBackgroundGrid"],
  ["dotted", "menuBackgroundDotted"],
  ["fine-dotted", "menuBackgroundFineDotted"],
  ["isometric", "menuBackgroundIsometric"],
];

/** Must run once the app is ready, before any window loads. */
export function handlePageMenu() {
  ipcMain.handle("pdflion:page-menu", (event, value) => {
    const tab = tabs.fromWebContents(event.sender);
    const options = parsePageMenuOptions(value);
    const win = tab && tabs.windowOf(tab);
    if (!tab || !win || !fromViewer(event) || !options) return null;
    return showPageMenu(tab.webContents, win, options);
  });
  ipcMain.handle("pdflion:thumbnail-menu", (event, value) => {
    const tab = tabs.fromWebContents(event.sender);
    const options = parseThumbnailMenuOptions(value);
    const win = tab && tabs.windowOf(tab);
    if (!tab || !win || !fromViewer(event) || !options) return null;
    return showThumbnailMenu(win, options);
  });
}

/**
 * @param {unknown} value
 * @returns {ThumbnailMenuOptions | null} the options, rebuilt from known
 *   fields, or null if they aren't the thumbnails' menu's
 */
export function parseThumbnailMenuOptions(value) {
  if (typeof value !== "object" || value === null) return null;
  const fields = /** @type {Record<string, unknown>} */ (value);
  const names = /** @type {const} */ (["selected", "deletable", "pasting", "changeable", "selectMode"]);
  if (names.some((name) => typeof fields[name] !== "boolean")) return null;
  const [selected, deletable, pasting, changeable, selectMode] = names.map((name) => fields[name] === true);
  return { selected, deletable, pasting, changeable, selectMode };
}

/**
 * @param {unknown} value
 * @returns {PageMenuOptions | null} the options, rebuilt from known fields,
 *   or null if they aren't the page menu's
 */
export function parsePageMenuOptions(value) {
  if (typeof value !== "object" || value === null) return null;
  const fields = /** @type {Record<string, unknown>} */ (value);
  const names = /** @type {const} */ (["editors", "text", "editable", "images", "strokes", "shaped"]);
  if (names.some((name) => typeof fields[name] !== "boolean")) return null;
  const [editors, text, editable, images, strokes, shaped] = names.map((name) => fields[name] === true);
  const { colours } = fields;
  if (!Array.isArray(colours) || colours.length !== PRESET_COUNT || !colours.every(isHexColour)) return null;
  const colour = colours.some((_, index) => fields.colour === String(index)) ? String(fields.colour) : "";
  const width = STROKE_WIDTHS.find(([name]) => name === fields.width)?.[0] ?? "";
  const type = fields.type === "ink" || fields.type === "highlight" ? fields.type : "";
  if (fields.colour !== colour || fields.width !== width || fields.type !== type) return null;
  return {
    editors,
    text,
    editable,
    images,
    strokes,
    shaped,
    colours: colours.map((hex) => hex.toLowerCase()),
    colour,
    width,
    type,
  };
}

/**
 * @param {string} hex `#rrggbb`
 * @returns {Electron.NativeImage} a round swatch of the colour, for a menu
 *   item, at twice the pixels for Retina screens, with a grey ring
 */
function swatch(hex) {
  const size = 32;
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  // BGRA, as toBitmap() gives it on every platform PDFLion runs on.
  const pixels = Buffer.alloc(size * size * 4);
  const middle = (size - 1) / 2;
  const radius = size / 2 - 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x - middle, y - middle);
      // Smooth edges, a pixel wide.
      const inside = Math.min(1, Math.max(0, radius + 0.5 - distance));
      const ring = inside - Math.min(1, Math.max(0, radius - 1.5 - distance));
      const at = (y * size + x) * 4;
      const fill = 1 - ring * 0.6;
      pixels[at] = Math.round(blue * fill + 128 * (1 - fill));
      pixels[at + 1] = Math.round(green * fill + 128 * (1 - fill));
      pixels[at + 2] = Math.round(red * fill + 128 * (1 - fill));
      pixels[at + 3] = Math.round(inside * 255);
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
}

/**
 * @param {PageMenuOptions} options
 * @param {(choice: string) => void} resolve
 * @param {(choice: string) => () => void} withActivation answers the choice
 *   once the page may open a colour picker
 * @returns {Electron.MenuItemConstructorOptions[]} Colour, Line Width and
 *   Pen Type, whose choices answer `colour-` and an index of the colours or
 *   `other`, `width-` and a name, or `type-` and a kind, with a check by
 *   what the strokes selected have
 */
function strokeItems({ strokes, shaped, colours, colour, width, type }, resolve, withActivation) {
  /**
   * @param {string} prefix
   * @param {string} name
   * @param {string} text
   * @param {boolean} checked
   * @returns {Electron.MenuItemConstructorOptions}
   */
  const choice = (prefix, name, text, checked) => ({
    label: t(text),
    type: "checkbox",
    checked,
    click: () => resolve(`${prefix}-${name}`),
  });
  return [
    {
      label: t("menuStrokeColour"),
      enabled: strokes,
      submenu: [
        ...colours.map((hex, index) => ({
          ...choice("colour", String(index), `menuStrokeColour${colourName(hex)}`, String(index) === colour),
          icon: swatch(hex),
        })),
        { type: "separator" },
        { label: t("menuStrokeColourOther"), click: withActivation("colour-other") },
      ],
    },
    {
      label: t("menuStrokeWidth"),
      enabled: shaped,
      submenu: STROKE_WIDTHS.map(([name]) => choice("width", name, `menuStrokeWidth${name}`, name === width)),
    },
    {
      label: t("menuStrokeType"),
      enabled: shaped,
      submenu: [
        choice("type", "ink", "menuStrokeTypeInk", type === "ink"),
        choice("type", "highlight", "menuStrokeTypeHighlight", type === "highlight"),
      ],
    },
  ];
}

/**
 * @param {string[]} types the clipboard items' types, as `clipboard.read()`
 *   lists them: MIME types, and each platform's own formats, such as
 *   `electron application/osclipboard;format="org.chromium.web-custom-data"`
 * @returns {boolean} whether there's something to paste on a page: an image,
 *   or what pdf.js copied, which Chromium keeps as its web custom data, by a
 *   name of each platform's ("Chromium Web Custom MIME Data Format" on
 *   Windows, `chromium/x-web-custom-data` on Linux)
 */
export function canPaste(types) {
  return types.some((type) => type.startsWith("image/") || /web[-_ ]custom/i.test(type));
}

/** @returns {Promise<string[]>} the types of what the clipboard holds */
async function clipboardTypes() {
  try {
    return (await clipboard.read()).flatMap((item) => item.types);
  } catch (error) {
    console.warn("Couldn't read the clipboard's types:", error);
    return [];
  }
}

/**
 * @param {Electron.WebContents} webContents the tab's
 * @param {Electron.BrowserWindow} win
 * @param {PageMenuOptions} options
 * @returns {Promise<string | null>} `paste`, which the page then expects a
 *   paste event for, `delete`, `send-to-back`, and `colour-`, `width-` or
 *   `type-` and a choice of strokeItems(), which the page carries out,
 *   `add-image` and `colour-other`, for which the page opens a picker, with
 *   the activation that needs, or null for
 *   anything else, or nothing chosen
 */
async function showPageMenu(webContents, win, options) {
  const { editors, text, editable, images } = options;
  const pasteable = editable && canPaste(await clipboardTypes());
  return new Promise((resolve) => {
    /** @param {(contents: Electron.WebContents) => void} run */
    const onTab = (run) => () => {
      if (!webContents.isDestroyed()) run(webContents);
    };
    // A click on a native menu gives the page no activation, without which
    // it can't open a picker. Running nothing as a user gesture gives it
    // some, as runCommand() does.
    /** @param {string} choice */
    const withActivation = (choice) =>
      onTab(async (contents) => {
        await contents.executeJavaScript("void 0", true).catch(() => {});
        resolve(choice);
      });
    Menu.buildFromTemplate([
      { label: t("menuCut"), enabled: editors, click: onTab((contents) => contents.cut()) },
      {
        label: t("menuCopy"),
        enabled: editors || text,
        click: onTab((contents) => contents.copy()),
      },
      {
        label: t("menuPaste"),
        enabled: pasteable,
        click: onTab((contents) => {
          // Before the paste event, so that the page has the place for it.
          resolve("paste");
          contents.paste();
        }),
      },
      { type: "separator" },
      {
        label: t("menuDelete"),
        enabled: editors,
        click: () => resolve("delete"),
      },
      { type: "separator" },
      ...strokeItems(options, resolve, withActivation),
      { type: "separator" },
      {
        label: t("menuSendToBack"),
        enabled: images,
        click: () => resolve("send-to-back"),
      },
      { type: "separator" },
      {
        label: t("menuAddImage"),
        enabled: editable,
        click: withActivation("add-image"),
      },
    ]).popup({
      window: win,
      // Called as the menu closes, which on macOS comes before the click.
      callback: () => setTimeout(() => resolve(null), 200),
    });
  });
}

/**
 * @param {Electron.BrowserWindow} win
 * @param {ThumbnailMenuOptions} options
 * @returns {Promise<string | null>} what was chosen, for bridge.js to carry
 *   out: `cut`, `copy`, `paste-before`, `paste-after`, `delete`,
 *   `rotate-left`, `rotate-right`, `insert-` and a background, `recognize`,
 *   `export`, `select-all` or `select-pages`, or null for nothing chosen
 */
function showThumbnailMenu(win, { selected, deletable, pasting, changeable, selectMode }) {
  const changes = changeable && !pasting;
  return new Promise((resolve) => {
    /**
     * @param {string} text
     * @param {string} choice
     * @param {boolean} enabled
     * @returns {Electron.MenuItemConstructorOptions}
     */
    const item = (text, choice, enabled) => ({ label: t(text), enabled, click: () => resolve(choice) });
    /** @type {Electron.MenuItemConstructorOptions[]} */
    const template = [
      item("menuCut", "cut", changes && deletable),
      item("menuCopy", "copy", changes && selected),
      item("menuPasteBefore", "paste-before", changeable && pasting),
      item("menuPasteAfter", "paste-after", changeable && pasting),
      { type: "separator" },
      item("menuDelete", "delete", changes && deletable),
      { type: "separator" },
      item("menuRotateLeft", "rotate-left", changes),
      item("menuRotateRight", "rotate-right", changes),
      {
        label: t("menuInsertPage"),
        enabled: changes,
        submenu: BACKGROUNDS.map(([background, text]) => item(text, `insert-${background}`, changes)),
      },
      { type: "separator" },
      item("menuRecognizeText", "recognize", changes),
      item("menuExportPages", "export", selected && !pasting),
      { type: "separator" },
      item("menuSelectAll", "select-all", !pasting),
    ];
    if (selectMode) template.push(item("menuSelectPages", "select-pages", !pasting));
    Menu.buildFromTemplate(template).popup({
      window: win,
      // Called as the menu closes, which on macOS comes before the click.
      callback: () => setTimeout(() => resolve(null), 200),
    });
  });
}
