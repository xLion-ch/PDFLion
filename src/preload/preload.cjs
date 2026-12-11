/**
 * Preload for the viewer in each tab. It runs sandboxed in an isolated world,
 * exposes the small `window.pdflion` API that bridge.js uses, and sends
 * dropped PDFs and tabs to main.
 *
 * The channel names match src/main/ipc.js and strip.js. A sandboxed preload
 * can only require a few built-in modules, so it can't import them from there.
 */
const { contextBridge, ipcRenderer, webUtils } = require("electron");

// The preload runs in every page a tab shows, not only in the viewer. The
// page can navigate to about:blank or about:srcdoc without will-navigate, and
// those must not get window.pdflion. Main ignores their messages as well.
// Electron runs a sandboxed preload as a function, so it can return early.
if (
  location.protocol !== "pdflion:" ||
  location.host !== "app" ||
  location.pathname !== "/viewer/web/viewer.html"
) {
  return;
}

contextBridge.exposeInMainWorld("pdflion", {
  /**
   * The modifier of the menu's shortcuts: `meta`, ⌘, on macOS, and `ctrl` on
   * Windows and Linux.
   */
  commandKey: process.platform === "darwin" ? "meta" : "ctrl",
  /**
   * @param {(command: string) => unknown} callback called for each command
   *   from main. What it returns or resolves to goes back to main.
   */
  onCommand(callback) {
    ipcRenderer.on("pdflion:command", async (_event, id, command) => {
      let result = null;
      try {
        result = (await callback(command)) ?? null;
      } catch (error) {
        console.error(`Command ${command} failed:`, error);
      }
      ipcRenderer.send("pdflion:command-done", id, result);
    });
  },
  /**
   * @param {Uint8Array} bytes the whole document, to write over its file
   * @returns {Promise<string | null>} the document's `/doc/` path, or null if
   *   it wasn't saved
   */
  save: (bytes) => ipcRenderer.invoke("pdflion:save", bytes),
  /**
   * @param {Uint8Array} bytes the whole document, to write where the user picks
   * @returns {Promise<string | null>} the document's new `/doc/` path, or null
   *   if it wasn't saved
   */
  saveAs: (bytes) => ipcRenderer.invoke("pdflion:save-as", bytes),
  /** @param {boolean} edited whether the document has unsaved changes */
  setEdited: (edited) => ipcRenderer.send("pdflion:set-edited", edited),
  /**
   * Shows an alert or a prompt about changing the document's pages.
   *
   * @param {string} reason `locked-encrypted`, `locked-xfa`, `failed`,
   *   `signed`, `rewrite`, or `screenshot-failed`
   * @param {string[]} [items] for `rewrite`, what saving would drop
   * @returns {Promise<boolean>} whether the user went ahead, for a prompt
   */
  pageDialog: (reason, items) => ipcRenderer.invoke("pdflion:page-dialog", reason, items),
  /**
   * @returns {Promise<object | null>} the tool settings every tab shares:
   *   `{ eraser: { mode, size }, penOnly, favourites: [{ tool, color, … }] }`
   */
  getToolSettings: () => ipcRenderer.invoke("pdflion:get-tool-settings"),
  /**
   * @param {object} changes `{ eraser }`, `{ penOnly }`, `{ favourites }`, or
   *   several of them, which main checks, stores and sends to every tab, this
   *   one too
   */
  setToolSettings: (changes) => ipcRenderer.send("pdflion:set-tool-settings", changes),
  /** @param {(settings: object) => void} callback called with all of them, whenever they change */
  onToolSettingsChange(callback) {
    ipcRenderer.on("pdflion:tool-settings-changed", (_event, settings) => callback(settings));
  },
  /** @param {object} favourite shows its context menu, with Edit and Remove Favourite */
  showFavouriteMenu: (favourite) => ipcRenderer.send("pdflion:favourite-menu", favourite),
  /** @param {(favourite: object) => void} callback called with the favourite that menu's Edit chose */
  onEditFavourite(callback) {
    ipcRenderer.on("pdflion:edit-favourite", (_event, favourite) => callback(favourite));
  },
  /**
   * Shows the pages' context menu, whose Cut, Copy and Paste main runs.
   *
   * @param {{ editors: boolean, text: boolean, editable: boolean }} options
   *   whether drawings, text boxes or images are selected, whether text is,
   *   and whether pdf.js lets the document have new annotations
   * @returns {Promise<"paste" | "delete" | "add-image" | null>} Paste, after
   *   which a paste event comes, Delete, for the page to carry out, Add Image
   *   from File…, for the page to open a file picker, with the activation it
   *   needs, or null
   */
  showPageMenu: (options) => ipcRenderer.invoke("pdflion:page-menu", options),
  /**
   * Shows the thumbnails' context menu, in the sidebar or the page overview.
   *
   * @param {{ selected: boolean, deletable: boolean, pasting: boolean, changeable: boolean, selectMode: boolean }} options
   *   whether pages are selected, whether some but not all are, whether
   *   pdf.js waits to paste pages, whether the pages can change now, and
   *   whether to offer Select Pages
   * @returns {Promise<string | null>} what was chosen, for the page to
   *   carry out, or null
   */
  showThumbnailMenu: (options) => ipcRenderer.invoke("pdflion:thumbnail-menu", options),
  /**
   * @param {Uint8Array} png the document's first page, for Home, which main
   *   keeps if the document has a file
   */
  setThumbnail: (png) => ipcRenderer.send("pdflion:thumbnail", png),
});

/** The drag data type of a tab dragged from a strip, as src/tabs/tabs.js sets it. */
const TAB_TYPE = "application/x-pdflion-tab";

/**
 * The test pdf.js itself uses for a PDF drag (web/app.js). Other drags, such as
 * images for a stamp annotation, are left to pdf.js.
 *
 * @param {DragEvent} event
 */
function isPdfDrag(event) {
  return [...(event.dataTransfer?.items ?? [])].some(
    (item) => item.kind === "file" && item.type === "application/pdf",
  );
}

/** @param {DragEvent} event */
function isTabDrag(event) {
  return event.dataTransfer?.types.includes(TAB_TYPE) ?? false;
}

/**
 * Whether pdf.js's thumbnails take the drag, to add the dropped files' pages
 * to the document. They mark themselves while they do (#thumbnailsView's
 * `isDraggingFile`, in web/pdf_thumbnail_viewer.js).
 *
 * @param {DragEvent} event
 */
function isThumbnailsDrag(event) {
  const { target } = event;
  return target instanceof Element && target.closest("#thumbnailsView.isDraggingFile") !== null;
}

// Dropped PDFs open as tabs through main, which needs their paths for Save.
// Left alone, pdf.js would open them in this tab as pathless blobs. A tab
// dragged from another window's strip joins this window, which shows no strip
// to drop it on while it has one tab. Capturing on window runs before pdf.js's
// own listeners, so pdf.js never sees either drag, except PDFs dropped on the
// thumbnails, whose pages pdf.js adds to the document.
window.addEventListener(
  "dragover",
  (event) => {
    const pdf = isPdfDrag(event);
    if (!pdf && !isTabDrag(event)) return;
    if (pdf && isThumbnailsDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    /** @type {DataTransfer} */ (event.dataTransfer).dropEffect = pdf ? "copy" : "move";
  },
  true,
);

window.addEventListener(
  "drop",
  (event) => {
    const dataTransfer = /** @type {DataTransfer} */ (event.dataTransfer);
    if (isTabDrag(event)) {
      event.preventDefault();
      event.stopPropagation();
      ipcRenderer.send("pdflion:drop-tab", dataTransfer.getData(TAB_TYPE));
      return;
    }
    if (!isPdfDrag(event) || isThumbnailsDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const paths = [...dataTransfer.files]
      .filter((file) => file.type === "application/pdf")
      .map((file) => webUtils.getPathForFile(file))
      .filter(Boolean);
    if (paths.length > 0) ipcRenderer.send("pdflion:open-files", paths);
  },
  true,
);
