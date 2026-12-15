/**
 * PDFLion's side of the viewer. protocol.js injects this classic script into
 * pdf.js's viewer.html, where it runs in the page's main world before the
 * viewer's module scripts.
 *
 * It is the only code that touches pdf.js internals (PDFViewerApplication, its
 * eventBus, AppOptions). They aren't a stable API, so every name here was
 * checked against pdf.js v6.4.299: web/app.js and web/app_options.js; for the
 * range transport src/display/api.js and src/display/transport_stream.js; for
 * page changes src/display/api.js (getMetadata, isPureXfa, extractPages,
 * pagesMapper, and what findDroppable() reads), src/core/catalog.js (what
 * those answer without an entry), src/core/editor/pdf_editor.js (what
 * extractPages() keeps), src/display/annotation_storage.js,
 * src/core/document.js (the metadata flags, and how it reads /Rotate),
 * web/pdf_thumbnail_viewer.js (getStructuralChanges, #mergeFiles, the
 * listeners guardPageTools() goes before, and the checkboxes' click),
 * src/display/pages_mapper.js, web/pdf_viewer.js (pagesCount,
 * onPagesEdited), web/pdf_page_view.js (updatePageNumber), web/menu.js,
 * web/views_manager.js, web/sidebar.js (onResizing) and web/viewer.html (the
 * toolbar, the drawing tools' option boxes, and the views manager's header,
 * Manage menu, Add file and waiting bar); for favourites
 * web/annotation_editor_params.js and src/display/editor/color_picker.js
 * (what the option boxes show), src/display/editor/tools.js (updateMode,
 * updateParams), src/display/editor/draw.js (updateDefaultParams),
 * src/shared/util.js (the editor and parameter types) and web/viewer.css (the
 * toolbar's groups, and the steps it takes as a window narrows); for a pen's
 * eraser end src/display/editor/tools.js (updateMode enables the layers
 * before web/pdf_viewer.js dispatches annotationeditormodechanged) and
 * src/display/editor/annotation_editor_layer.js (presses other than button 0
 * draw nothing); for Home's thumbnails src/display/api.js (getPage,
 * getViewport, and render's annotationMode and background) and
 * web/base_pdf_page_view.js (pagerendered); for pen-only drawing
 * src/display/editor/annotation_editor_layer.js (where presses reach the
 * layers), src/display/editor/draw.js (startDrawing, which cancels a pen's
 * touchmoves and ignores a pointer of another type),
 * src/display/touch_manager.js (pinching follows touch events on window) and
 * web/text_layer_builder.css (Highlight's touch-action).
 *
 * pdf.js's page tools move, copy and delete pages in the thumbnails, and add
 * pages from other files. The page overview shows those thumbnails across the
 * viewer area. Page changes that pdf.js can't make go through
 * @cantoo/pdf-lib, which protocol.js serves at /lib/ and this script loads the
 * first time it's needed. It changes a document as an incremental update,
 * after its bytes.
 *
 * It works out /lib/ and /doc/ from where the viewer is, at /viewer/web/, so
 * that it works below another path than the origin's root too.
 *
 * The host, which gives it `window.pdflion`, is the desktop's preload, or the
 * web app's src/web/viewer-host.js, in a frame of the web app's shell. What
 * the host offers decides what it adds: Share and the "not in Files" status
 * for `share` and `onSaveStatus`, Open…, New and About in the ⋮ menu for
 * `showOpenPanel`, `newDocument` and `showAbout`, and Undo and Redo buttons
 * without `nativeMenu`. With
 * `autosave`, it saves by itself, after changes and when the page is hidden.
 * A host's `closeMenu` closes the menu a long press opened, once its
 * favourite is dragged. A host's `setView` hears where the document is
 * shown, so that it can show it there again, as the web app does after a
 * tab slept or the app was ended.
 */
"use strict";

(() => {
  /**
   * PDFLion's texts (src/shared/texts.js, which the host page loads first),
   * in the language pdf.js picks for the viewer too.
   */
  const t = /** @type {any} */ (globalThis).PDFLionTexts.translator(navigator.languages);

  /** `LinkTarget.BLANK` in web/pdf_link_service.js. */
  const LINK_TARGET_BLANK = 2;

  /** `ViewOnLoad.INITIAL` in web/app.js. */
  const VIEW_ON_LOAD_INITIAL = 1;

  /** `SidebarView.NONE` and `THUMBS` in web/ui_utils.js: no view, the thumbnails. */
  const SIDEBAR_NONE = 0;
  const SIDEBAR_THUMBS = 1;

  /** `AnnotationEditorPrefix` in src/shared/util.js: annotations made in the viewer. */
  const EDITOR_PREFIX = "pdfjs_internal_editor_";

  /**
   * `AnnotationEditorType` in src/shared/util.js: editing turned off, no tool,
   * and Pencil, whose ink mode the eraser works in.
   */
  const EDITOR_DISABLE = -1;
  const EDITOR_NONE = 0;
  const EDITOR_INK = 15;

  /** `ScrollMode.PAGE` in web/ui_utils.js: one page at a time. */
  const SCROLL_MODE_PAGE = 3;

  /**
   * A finger's swipe that turns a page in Page Scrolling: at least this far
   * across, in CSS pixels, and at most this long, in ms.
   */
  const SWIPE_DISTANCE = 50;
  const SWIPE_TIME = 800;

  /**
   * How far a finger pulls up past the end of the document before a page is
   * added there, as a share of the view's height, and how far before the
   * hint shows, in CSS pixels.
   */
  const PULL_FOR_PAGE = 0.5;
  const PULL_HINT = 24;

  /**
   * A mouse wheel's or trackpad's scroll that turns a page in Page Scrolling:
   * wheel events at most this far apart, in ms, are one gesture, momentum
   * included, which turns at most one page, and only once it has pushed at
   * least this far past the page's edge, in CSS pixels.
   */
  const WHEEL_GESTURE_GAP = 200;
  const WHEEL_TURN_PUSH = 30;

  /**
   * How recent a touch event must be, in ms, for a pinch's gesture events to
   * count as fingers', which pdf.js zooms by, rather than a trackpad's.
   */
  const FINGERS_TIME = 500;

  /**
   * How long, in ms, pages a pinch held past where they can scroll take to
   * settle back once the fingers lift.
   */
  const PINCH_SETTLE_TIME = 250;

  /** The pages' own scrollbar's thumb is at least this tall, in CSS pixels. */
  const SCROLL_THUMB_MIN = 48;

  /** The pages' own scrollbar shows once they scroll this share of the view. */
  const SCROLL_LEAST = 0.1;

  /** `AnnotationEditorType.HIGHLIGHT` in src/shared/util.js. */
  const EDITOR_HIGHLIGHT = 9;

  /**
   * The tools a pen draws with, in which its own touches pan nothing and
   * resting palms are kept off while it's down: Pencil, whose ink mode the
   * eraser and the select and screenshot tools are in too, and Highlight.
   */
  const PEN_TOOLS = new Set([EDITOR_INK, EDITOR_HIGHLIGHT]);

  /**
   * `AnnotationEditorParamsType.DRAW_STEP` in src/shared/util.js: a stroke
   * added to Pencil's open drawing, which becomes an annotation only once the
   * drawing ends (endDrawing() in src/display/editor/draw.js).
   */
  const DRAW_STEP = 41;

  /**
   * A page's editing layer while a stroke is being drawn on it
   * (toggleDrawing() in src/display/editor/annotation_editor_layer.js).
   */
  const DRAWING_LAYER = ".annotationEditorLayer.drawing";

  /**
   * A pen's eraser end, as Pointer Events number its button: a press with it
   * is a `pen` pointer's, with `button` 5.
   */
  const PEN_ERASER_BUTTON = 5;

  /**
   * A long press with a finger or a pen, which opens a favourite's menu, as
   * iPadOS sends no contextmenu for one: this long, in ms, moving at most
   * this far, in CSS pixels.
   */
  const LONG_PRESS_TIME = 500;
  const LONG_PRESS_SLOP = 10;

  /** A page of the document, as pdf.js shows it. */
  const PAGE = "#viewerContainer .page[data-page-number]";

  /**
   * A page's text in pdf.js's text layer, which itself covers the whole page:
   * its spans, but not its `.markedContent` groups or `.endOfContent`.
   */
  const TEXT = ".textLayer :is(span:not(.markedContent), br)";

  /**
   * `AnnotationEditorType.STAMP` in src/shared/util.js: images, which pasting
   * an image makes.
   */
  const EDITOR_STAMP = 13;

  /** `Node.ELEMENT_NODE` and `Node.TEXT_NODE`. */
  const ELEMENT_NODE = 1;
  const TEXT_NODE = 3;

  /** PDFLion's text box, open on a page. */
  const TEXT_BOX = ".pdflionTextBox";

  /** A new text box's width, its least, and its least room from the page's right edge, in points. */
  const TEXT_WIDTH = 200;
  const TEXT_MIN_WIDTH = 24;
  const TEXT_MARGIN = 8;

  /**
   * A text box's annotation flags: Print, Locked and LockedContents, which
   * keep pdf.js from making it one of its own text boxes (`noHTML` in
   * src/core/annotation.js).
   */
  const TEXT_FLAGS = 4 | 128 | 512;

  /** The key of a text box's annotation that holds its model, to edit it again. */
  const TEXT_KEY = "PDFLionText";

  /**
   * How long, in ms, a paste waits for pdf.js to switch tools, which waits
   * for the pages in view to render again when it starts from none.
   */
  const MODE_WAIT = 5000;

  /**
   * How long, in ms, a copy of the pages in view stays at most, while the
   * document reopens behind it (freezeView()).
   */
  const FROZEN_VIEW_WAIT = 3000;

  /** pdf.js's `RenderingStates.FINISHED` (web/renderable_view.js). */
  const RENDERING_FINISHED = 3;

  /** Where the origin's storage keeps what pdf.js last copied of the editors. */
  const COPIED_EDITORS_KEY = "pdflion.copiedEditors";

  /**
   * The editors the select tool takes, by their `editorType`: Pencil's
   * drawings, highlights, text boxes and images. Not signatures, which are
   * drawings too.
   */
  const SELECTABLE = new Set(["ink", "highlight", "freetext", "stamp"]);

  /**
   * The names the menus give colours (colourName()): a name, Pencil's shade
   * and Highlight's, as `STROKE_COLOURS` in src/shared/tools.js has them.
   * @type {ReadonlyArray<readonly [string, string, string]>}
   */
  const STROKE_COLOURS = [
    ["Black", "#000000", "#bdc1c6"],
    ["Grey", "#5f6368", "#dadce0"],
    ["Red", "#d93025", "#ff4f5f"],
    ["Orange", "#e37400", "#ffcc80"],
    ["Yellow", "#f9ab00", "#ffff98"],
    ["Green", "#188038", "#53ffbc"],
    ["Blue", "#1a73e8", "#80ebff"],
    ["Purple", "#9334e6", "#e1c4ff"],
    ["Pink", "#e52592", "#ffcbe6"],
  ];

  /**
   * The line widths the page menu gives selected strokes: a name, Pencil's
   * width and Highlight's, in points, as `STROKE_WIDTHS` in
   * src/shared/tools.js has them.
   * @type {ReadonlyArray<readonly [string, number, number]>}
   */
  const STROKE_WIDTHS = [
    ["ExtraFine", 1, 8],
    ["Fine", 2, 12],
    ["Medium", 4, 16],
    ["Thick", 8, 20],
    ["ExtraThick", 14, 24],
  ];

  /**
   * The colours Pencil and Highlight offer until the user changes them, as
   * `DEFAULT_COLOURS` in src/shared/tools.js has them: Highlight's are
   * pdf.js's own, and Pencil's go with them, one for one, which Pen Type
   * follows.
   * @type {ColourPresets}
   */
  const DEFAULT_COLOURS = {
    ink: ["#000000", "#188038", "#1a73e8", "#9334e6", "#d93025"],
    highlight: ["#ffff98", "#53ffbc", "#80ebff", "#ffcbe6", "#ff4f5f"],
  };

  /** pdf.js's own colours for new drawings and highlights, before any is chosen. */
  const PDFJS_COLOURS = { ink: "#000000", highlight: "#ffff98" };

  /**
   * `AnnotationEditorParamsType`'s INK_COLOR, INK_THICKNESS,
   * HIGHLIGHT_COLOR and HIGHLIGHT_THICKNESS in src/shared/util.js.
   */
  const INK_COLOR = 21;
  const INK_THICKNESS = 22;
  const HIGHLIGHT_COLOR = 31;
  const HIGHLIGHT_THICKNESS = 32;

  /**
   * A press of the select or screenshot tool that moves less than this, in
   * CSS pixels, is a click.
   */
  const CLICK_SLOP = 4;

  /** The namespace of the SVG elements the bridge makes. */
  const SVG_NS = "http://www.w3.org/2000/svg";

  /** How near a press must come to a drawing's ink to take it, in CSS pixels. */
  const PICK_RADIUS = 6;

  /**
   * How near a finger must come to a selected editor's box to drag the
   * selection, in CSS pixels: a fingertip covers more than a pen's.
   */
  const GRAB_RADIUS = 16;

  /**
   * A stroke of Pencil's becomes a straight line once the pointer is held
   * this long, in ms, moving at most LINE_HOLD_SLOP CSS pixels, if it's
   * straight enough (isStraight() in geometry.js, with LINE_LIMITS).
   */
  const LINE_HOLD_TIME = 1000;
  const LINE_HOLD_SLOP = 6;
  const LINE_LIMITS = { shortest: 24, slop: 8, share: 0.1, step: 3 };

  /** How near a press must come to a line's end to move it, in CSS pixels. */
  const LINE_END_RADIUS = 16;

  /**
   * A stroke held still that isn't straight becomes a triangle, a rectangle,
   * a circle or an ellipse, if it's drawn as one (recognizeShape() in
   * geometry.js), at least `shortest` CSS pixels across. Points closer than
   * `step` count as one, against a pen's jitter.
   */
  const SHAPE_LIMITS = { shortest: 24, step: 3 };

  /** How far apart the points along a polygon's sides are, in CSS pixels. */
  const SHAPE_POINTS_STEP = 6;

  /**
   * A screenshot's pixels for each CSS pixel, at least, as on a Retina
   * screen, and its longest side, at most.
   */
  const SCREENSHOT_RATIO = 2;
  const SCREENSHOT_MAX_SIDE = 4096;

  /**
   * How long the page menu's Paste waits for the paste event main sends
   * after it, in ms.
   */
  const PASTE_WAIT = 1000;

  /** What pdf.js puts on the clipboard for the editors it copies. */
  const EDITORS_TYPE = "application/pdfjs";

  /**
   * The images pdf.js takes for an image annotation
   * (`SupportedImageMimeTypes` in src/display/display_utils.js).
   */
  const IMAGE_TYPES = [
    "image/apng",
    "image/avif",
    "image/bmp",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/svg+xml",
    "image/webp",
    "image/x-icon",
  ];

  /** @cantoo/pdf-lib's browser build, which defines `window.PDFLib`. */
  const PDF_LIB_URL = new URL("../../lib/pdf-lib.min.js", location.href).href;

  /** Text recognition's files: Tesseract.js, its core and its models (src/shared/ocr.js). */
  const OCR_URL = new URL("../../ocr/", location.href).href;

  /** textlayer.js, which defines `window.PDFLionTextLayer`, loaded when text recognition first runs. */
  const TEXT_LAYER_URL = new URL("../../pdflion/textlayer.js", location.href).href;

  /**
   * The languages text recognition reads, as Tesseract names them, with the
   * language tags they're for: OCR_LANGUAGES in src/shared/ocr.js.
   * @type {[string, string[]][]}
   */
  const OCR_LANGUAGES = [
    ["eng", ["en"]],
    ["deu", ["de"]],
    ["fra", ["fr"]],
    ["ita", ["it"]],
    ["spa", ["es"]],
    ["por", ["pt"]],
    ["nld", ["nl"]],
    ["swe", ["sv"]],
    ["dan", ["da"]],
    ["nor", ["no", "nb", "nn"]],
    ["isl", ["is"]],
    ["cat", ["ca"]],
    ["pol", ["pl"]],
    ["ces", ["cs"]],
  ];

  /** Text recognition's choice that reads the user's languages and English. */
  const OCR_AUTOMATIC = "auto";

  /** How many of the user's languages Automatic reads, besides English. */
  const OCR_AUTOMATIC_MOST = 2;

  /** Where the last language text recognition read in is kept, for every tab. */
  const OCR_LANGUAGE_KEY = "pdflion.ocrLanguage";

  /** The resolution text recognition renders pages at, in dots per inch, as scanners scan text. */
  const OCR_DPI = 300;

  /** The longest side of a page's image for text recognition, in pixels, which keeps big pages within canvas limits. */
  const OCR_MAX_SIDE = 4200;

  /** Where main serves opened documents: `/doc/<token>/<name>`. */
  const DOCUMENTS_PATH = new URL("../../doc/", location.href).pathname;

  /**
   * How far a press on a thumbnail moves before pdf.js drags the page:
   * `DRAG_THRESHOLD_IN_PIXELS` in web/pdf_thumbnail_viewer.js.
   */
  const DRAG_THRESHOLD = 5;

  // Where pdf.js's page tools are, in web/viewer.html and as
  // web/pdf_thumbnail_viewer.js builds the thumbnails.
  const THUMBNAILS = "#thumbnailsView";
  const THUMBNAIL_IMAGE = `${THUMBNAILS} > .thumbnail > .thumbnailImageContainer`;
  const CURRENT_THUMBNAIL = `${THUMBNAIL_IMAGE}[aria-current="page"]`;
  const THUMBNAIL_CHECKBOX = `${THUMBNAILS} > .thumbnail > input`;
  const CHECKED_THUMBNAIL = `${THUMBNAIL_CHECKBOX}:checked`;
  /** While pdf.js waits for the pages copied or cut to be pasted. */
  const PASTING_PAGES = `${THUMBNAILS}.pasteMode`;
  /** How soon a second click or tap on a thumbnail opens it from the overview, in ms. */
  const DOUBLE_TAP_TIME = 500;
  /** While pdf.js drags pages, which Esc cancels. */
  const DRAGGING_PAGES = `${THUMBNAILS}.isDragging`;
  /** The Manage menu's items that change pages. Export selected doesn't. */
  const PAGE_CHANGE_ITEMS = [
    "#viewsManagerStatusActionCopy",
    "#viewsManagerStatusActionCut",
    "#viewsManagerStatusActionDelete",
  ].join(", ");
  const ADD_FILE_PICKER = "#viewsManagerAddFilePicker";

  /**
   * What the file can hold that saving through extractPages() drops, in the
   * order the save prompt lists it: the items of DROPPED_ITEMS in
   * src/main/pages.js.
   */
  const DROPPABLE = [
    "xmp",
    "layers",
    "scripts",
    "viewer-settings",
    "tagging",
    "language",
    "info",
    "page-labels",
  ];

  /**
   * What extractPages() drops only when it makes the new file of several:
   * it keeps a single file's Info dictionary and page labels (`isSingleFile`
   * in src/core/editor/pdf_editor.js).
   */
  const DROPPED_FROM_SEVERAL = new Set(["info", "page-labels"]);

  /**
   * @typedef {object} FavouriteTool a drawing tool that has favourites
   * @property {string} name in the ids of its button and option box in
   *   web/viewer.html, such as `#editor<name>ParamsToolbar`
   * @property {string} label in PDFLion's language
   * @property {number} mode its `AnnotationEditorType` in src/shared/util.js
   * @property {Record<string, number>} params the `AnnotationEditorParamsType`
   *   there of each of its settings
   */

  /** @type {Record<string, FavouriteTool>} by pdf.js's name for each */
  const FAVOURITE_TOOLS = {
    highlight: {
      name: "Highlight",
      label: t("highlight"),
      mode: EDITOR_HIGHLIGHT,
      params: { color: 31, thickness: 32 },
    },
    freetext: { name: "FreeText", label: t("text"), mode: 3, params: { color: 12, size: 11 } },
    ink: {
      name: "Ink",
      label: t("pencil"),
      mode: EDITOR_INK,
      params: { color: 21, thickness: 22, opacity: 23 },
    },
  };

  /** The drag data type of a favourite dragged to another place among them. */
  const FAVOURITE_DRAG_TYPE = "application/x-pdflion-favourite";

  /**
   * The toolbar's steps for narrower windows, as classes of #toolbarContainer
   * that overrides.css styles: 32 px buttons, then pdf.js's medium view,
   * which hides Print, its small view, which hides the previous and next page
   * buttons, its hidden zoom menu, and the drawing tools in one button with
   * a menu.
   * Then, narrower than a desktop window gets, Find, Page Overview and Insert
   * Page go into the ⋮ menu, the zoom buttons and the status go, and
   * last Undo and Redo go into the tools' menu. Each step keeps those before
   * it. layoutToolbar() takes the first at which the toolbar fits.
   */
  const TOOLBAR_STEPS = [
    "pdflionToolbarCompact",
    "pdflionToolbarMedium",
    "pdflionToolbarSmall",
    "pdflionToolbarNarrow",
    "pdflionToolbarTools",
    "pdflionToolbarTiny",
    "pdflionToolbarWithoutZoom",
    "pdflionToolbarMinimal",
  ];

  /**
   * pdf.js's own steps, by the widths at which web/viewer.css takes them, as
   * how many of TOOLBAR_STEPS they amount to, the narrowest first.
   * @type {[string, number][]}
   */
  const PDFJS_STEPS = [
    ["(max-width: 560px)", 4],
    ["(max-width: 690px)", 3],
    ["(max-width: 750px)", 2],
  ];

  /**
   * Home's thumbnail of a document: its first page, fitting this many CSS
   * pixels at the screen's pixel ratio, and at most THUMBNAIL_MAX_PIXELS each
   * way and THUMBNAIL_MAX_BYTES, as src/shared/thumbnail.js checks it.
   */
  const THUMBNAIL_BOX = { width: 180, height: 240 };
  const THUMBNAIL_MAX_PIXELS = 512;
  const THUMBNAIL_MAX_BYTES = 256 * 1024;

  /**
   * `AnnotationMode.ENABLE_STORAGE` in src/shared/util.js: form values and
   * annotations as they are.
   */
  const ANNOTATIONS_AS_THEY_ARE = 3;

  /** `AnnotationMode.DISABLE` in src/shared/util.js: the page without annotations. */
  const ANNOTATIONS_DISABLED = 0;

  /** The step of pdf.js's medium view, from which all favourites are in the ★ menu. */
  const MEDIUM_STEP = 2;

  /** Save as Favourite's label, and for how long it says what a click did instead, in ms. */
  const SAVE_FAVOURITE = t("saveAsFavourite");
  const FAVOURITE_NOTE_TIME = 2000;

  /**
   * How long autosave waits after the last change to form values or
   * annotations, in ms: longer for larger documents, since each save writes
   * the whole file, by AUTOSAVE_DELAY_PER_10_MB for every 10 MB, up to
   * AUTOSAVE_MAX_DELAY.
   */
  const AUTOSAVE_DELAY = 2000;
  const AUTOSAVE_DELAY_PER_10_MB = 1000;
  const AUTOSAVE_MAX_DELAY = 30_000;

  /**
   * How long autosave waits after the last change with pdf.js's page tools,
   * in ms. Saving them reopens the document, which ends their undo.
   */
  const PAGE_CHANGES_DELAY = 30_000;

  /** pdf.js's bar that offers to undo a page change (web/viewer.html). */
  const UNDO_BAR = "viewsManagerStatusUndo";

  /** How often the host hears where the document is shown, at most, in ms. */
  const VIEW_INTERVAL = 500;

  /**
   * Whether shortcuts use ⌘, as on macOS and iPad keyboards, rather than
   * Ctrl, as on Windows and Linux, whose menus also have F4.
   */
  const usesCommandKey = window.pdflion.commandKey === "meta";

  /**
   * Whether a native menu has the shortcuts that pdf.js also binds, as on
   * the desktop. The web app has none, so pdf.js keeps them there, and the
   * toolbar gets Undo and Redo.
   */
  const hasNativeMenu = window.pdflion.nativeMenu !== false;

  /** Whether the document saves by itself, as in the web app, rather than with Save. */
  const autosaves = window.pdflion.autosave === true;

  /**
   * Whether the document has changes since it was opened or last saved, as
   * main last heard it. updateEdited() works it out.
   */
  let edited = false;

  /** Whether pdf.js's annotation storage has changes: form values, annotations. */
  let storageEdited = false;

  /** Whether a page change reopened the document from bytes that aren't saved yet. */
  let reopenedEdited = false;

  /** Whether the document was saved since it was opened, with its annotations. */
  let savedSinceOpened = false;

  /** Whether a save or a page change is under way. Only one runs at a time. */
  let busy = false;

  /** Whether the document changed after a save under way took its bytes. */
  let editedWhileSaving = false;

  /** Whether reopen() is replacing the document with a changed version of itself. */
  let reopening = false;

  /**
   * Whether the user agreed to change the pages of this signed document. It
   * belongs to the tab, which only ever shows one document, so it outlives
   * reopen().
   */
  let signedChangesAllowed = false;

  /**
   * Whether the document's pages can't change: see lockReason(). Until the
   * document has loaded, they can't.
   */
  let locked = true;

  /** Whether the document says it's signed, once checkLocked() has read it. */
  let signed = false;

  /** @type {Promise<boolean> | null} confirmPageChange(), while it asks */
  let asking = null;

  /**
   * @type {Promise<Set<string>>} which of DROPPABLE the file holds, as it was
   * opened or last saved
   */
  let droppable = Promise.resolve(new Set());

  /**
   * Which of DROPPABLE the user agreed to lose. Like signedChangesAllowed, it
   * belongs to the tab.
   */
  const dropAgreed = new Set();

  /**
   * Whether a page change made the document anew with extractPages() since it
   * was opened or saved, and of how many files: Add file makes it of several,
   * and so do pages copied with typed form values. Pages moved, copied or
   * deleted come along with any page change, as a new file of one.
   * @type {"one" | "several" | null}
   */
  let newFile = null;

  /** @type {Map<string, Promise<any>>} the scripts loadScript() loaded, by their URLs */
  const scripts = new Map();

  /**
   * @type {HTMLButtonElement[]} the buttons that change pages: Insert Page in
   *   the toolbar, the overview and the ⋮ menu, and the overview's Rotate
   *   Pages Left and Right
   */
  let pageButtons = [];

  /** Whether the page overview is open: see openOverview(). */
  let overview = false;

  /** @type {HTMLElement | null} the sheet chooseEndPage() shows, while it does */
  let endPageSheet = null;

  /** The views manager's view before the overview opened, as a `SidebarView`. */
  let viewBeforeOverview = SIDEBAR_NONE;

  /** @type {HTMLButtonElement | null} the toolbar's Page Overview button */
  let overviewButton = null;

  /** Whether taps on the thumbnails add pages to the selection: see showSelectingPages(). */
  let selectingPages = false;

  /** Whether selectPages() is clicking pdf.js's checkboxes. */
  let checkingPages = false;

  /** The page a ⇧-click in the thumbnails selects from, or 0. */
  let selectionAnchor = 0;

  /** The last click on a thumbnail, by its page and time, for a double click or tap. */
  let lastThumbnailTap = { number: 0, time: 0 };

  /** @type {HTMLButtonElement | null} the thumbnails' Select button, for touch */
  let selectPagesButton = null;

  /**
   * @typedef {object} ThumbnailMenuOptions what the thumbnails' menu offers
   * @property {boolean} selected whether pages are selected, for Copy and
   *   Export Pages…
   * @property {boolean} deletable whether some pages are, but not all, for
   *   Cut and Delete
   * @property {boolean} pasting whether pdf.js waits to paste pages, for
   *   Paste Before and After, and not the rest
   * @property {boolean} changeable whether the pages can change now
   * @property {boolean} selectMode whether to offer Select Pages, for touch
   */

  /**
   * @typedef {object} EraserSettings as main keeps them for every tab
   * @property {"line" | "object"} mode
   * @property {number} size the eraser's width, in points
   */

  /** @type {EraserSettings} */
  let eraser = { mode: "object", size: 10 };

  /** Whether the eraser is on: see startErasing(). */
  let erasing = false;

  /**
   * @typedef {object} EraserTool what addEraserTool() adds
   * @property {HTMLButtonElement} button
   * @property {HTMLElement} box its option box
   * @property {Record<"line" | "object", HTMLInputElement>} modes
   * @property {HTMLInputElement} size
   * @property {HTMLElement} cursor the circle that follows the pointer over pages
   */

  /** @type {EraserTool | null} */
  let eraserTool = null;

  /**
   * @typedef {object} Drawing a Pencil drawing or a highlight a drag of the
   *   eraser came to, read once
   * @property {any} editor the editor it was
   * @property {boolean} highlight whether it's a highlight, which the eraser
   *   erases whole, also in Line mode
   * @property {ArrayLike<number>[]} quads a text highlight's boxes, as x1, y1,
   *   x2, y2 in PDF coordinates, and none for a drawing
   * @property {any} data what `editor.serialize(true)` gave: its colour,
   *   opacity, rotation and place, for what replaces it
   * @property {ArrayLike<number>[]} strokes as the eraser has left them, x, y
   *   pairs in PDF coordinates
   * @property {number} thickness
   * @property {[number, number, number, number]} box around the strokes'
   *   points as they were
   * @property {any[]} shown the editors on the page for it: the drawing's
   *   own, or one for each stroke left of it, which is a drawing of its own
   *   from then on, or none once it's erased
   * @property {boolean} cut whether its strokes changed since `shown` was built
   */

  /**
   * @typedef {object} Gesture a drag of the eraser
   * @property {number} pointerId
   * @property {"line" | "object"} mode
   * @property {{ pageIndex: number, point: number[] } | null} last where the
   *   eraser last was on a page
   * @property {Map<any, Drawing | null>} drawings each editor the drag found,
   *   and its drawing if it's Pencil's
   * @property {Map<any, Drawing>} replacements each editor built for a drawing,
   *   and that drawing
   * @property {boolean} redrawing whether a redraw waits for the next frame
   * @property {AbortController} listening for the drag's pointer events
   * @property {boolean} inPlace whether it's a pen's eraser end, erasing while
   *   another tool is on, which stays on
   */

  /** @type {Gesture | null} */
  let gesture = null;

  /**
   * The eraser's work, one step after the other: pdf.js builds editors
   * asynchronously, and a drag mustn't see a drawing while its replacement
   * is being built.
   */
  let erasingDone = Promise.resolve();

  /**
   * PDFLion's tools for an area of a page: the select tool, which selects
   * drawings, highlights, text boxes and images within a rectangle, and the
   * screenshot tool, which copies a rectangle of a page as an image. Like
   * the eraser, they work in pdf.js's ink mode: see startAreaTool().
   * @typedef {"select" | "screenshot" | "text"} AreaToolName
   */

  /** @type {AreaToolName | null} the one that's on */
  let areaTool = null;

  /**
   * @typedef {object} Tool a tool that was on, to turn on again
   * @property {number} mode pdf.js's `AnnotationEditorType`
   * @property {AreaToolName | null} area the select or screenshot tool
   * @property {boolean} erasing whether the eraser was
   */

  /**
   * @type {Tool | null} the tool that was on before a paste turned the select
   *   tool on to move what it pasted, which a press that lets go of it turns
   *   on again: see startAreaPress()
   */
  let returnTool = null;

  /** @type {Record<AreaToolName, HTMLButtonElement> | null} their buttons */
  let areaButtons = null;

  /** @type {HTMLElement | null} the rectangle a drag of them shows */
  let marquee = null;

  /** @type {SVGSVGElement | null} the shape a freeform selection draws */
  let lasso = null;

  /**
   * @typedef {object} SelectSettings as main keeps them for every tab
   * @property {"rectangle" | "freeform"} mode what the select tool's drag
   *   selects by: a rectangle, or a shape drawn by hand
   */

  /** @type {SelectSettings} */
  let selectSettings = { mode: "rectangle" };

  /**
   * @typedef {object} ColourPresets the colours Pencil and Highlight offer,
   *   as main keeps them for every tab, each `#rrggbb` in lower case
   * @property {string[]} ink
   * @property {string[]} highlight
   */

  /** @type {ColourPresets} */
  let colourPresets = { ink: [...DEFAULT_COLOURS.ink], highlight: [...DEFAULT_COLOURS.highlight] };

  /**
   * Highlight's colour now: for new highlights, or the selected one's, as
   * pdf.js last said (`annotationeditorparamschanged`). Pencil's is in
   * pdf.js's own colour input.
   */
  let highlightColour = PDFJS_COLOURS.highlight;

  /**
   * @typedef {object} ColourRow the colours in Pencil's or Highlight's
   *   option box (addColourRows())
   * @property {HTMLElement} row
   * @property {HTMLButtonElement[]} swatches the presets
   * @property {HTMLInputElement} free the free colour's input
   * @property {HTMLButtonElement} edit Change Colours
   * @property {HTMLInputElement} picker what changes a preset
   */

  /** @type {{ ink: ColourRow, highlight: ColourRow } | null} */
  let colourRows = null;

  /** Whether main has sent the colours yet. */
  let coloursShown = false;

  /** Whether new drawings and highlights have taken the first presets yet. */
  let presetsApplied = false;

  /**
   * @type {{ box: HTMLElement, modes: Record<SelectSettings["mode"], HTMLInputElement> } | null}
   *   the select tool's option box, and its modes
   */
  let selectOptions = null;

  /**
   * @typedef {object} AreaDrag a drag of the select or screenshot tool
   * @property {AbortController} listening for its pointer events
   * @property {(cancelled: boolean) => void} end
   */

  /** @type {AreaDrag | null} */
  let areaDrag = null;

  /**
   * @typedef {object} HeldStroke a stroke of Pencil's being drawn, followed
   *   to tell whether it's held still at its end, and straight or a shape
   * @property {number} pointerId
   * @property {HTMLElement} page
   * @property {number[]} points where the pointer went, in the window
   * @property {number[]} anchor where it's held, in the window
   * @property {number} anchorAt how many of `points` came before it was held
   *   there, after which a pen jitters
   * @property {ReturnType<typeof setTimeout> | null} timer
   * @property {boolean} straight whether it has become a line or a shape
   * @property {{ kind: string, points: Float32Array, scaled: number[] } | null} shape
   *   the shape it has become, as recognizeShape() in geometry.js found it,
   *   in the window, and as moving on since scales it
   * @property {boolean} lifted whether its pointer has lifted, after which
   *   Pencil's drawing of it ends a task later
   * @property {Set<Element>} drawn the page's drawings before it started
   */

  /** @type {HeldStroke | null} */
  let heldStroke = null;

  /**
   * @type {any} the line Pencil made last, whose ends show while Pencil
   *   stays on, until a press elsewhere
   */
  let pencilLine = null;

  /**
   * @typedef {object} LineDrag a drag of a line's end, or of the line
   * @property {any} original the line's editor as it was
   * @property {any} shown the editor that shows it now
   * @property {number[]} points its ends at the start, in PDF coordinates
   * @property {number[]} next its ends now
   * @property {0 | 1 | null} end the end being dragged, or null for both
   * @property {any} view the page's view
   * @property {number[]} from where the drag started, in PDF coordinates
   * @property {boolean} redrawing
   * @property {AbortController} listening
   */

  /** @type {LineDrag | null} */
  let lineDrag = null;

  /** Runs the lines' changes one after another, since pdf.js builds editors asynchronously. */
  let linesDone = Promise.resolve();

  /**
   * @type {{ root: HTMLElement, preview: HTMLElement, ends: HTMLElement[] } | null}
   *   what shows a line's ends, and the line a held stroke becomes
   */
  let lineOverlay = null;

  /**
   * @typedef {object} Place a place on a page, as placeOf() reads it, and
   *   where it is in the window
   * @property {number} pageIndex
   * @property {number[]} point in PDF coordinates
   * @property {number} scale how many CSS pixels a point is there
   * @property {number} clientX
   * @property {number} clientY
   */

  /**
   * @typedef {object} PageMenuOptions what the page menu offers
   * @property {boolean} editors whether drawings, text boxes or images are
   *   selected, for Cut, Copy and Delete
   * @property {boolean} text whether text is selected, for Copy
   * @property {boolean} editable whether pdf.js lets the document have new
   *   annotations, for Paste and Add Image from File…
   * @property {boolean} images whether images are selected, for Send to Back
   * @property {boolean} strokes whether Pencil's drawings or highlights are
   *   selected, for Colour
   * @property {boolean} shaped whether Pencil's drawings or free highlights
   *   are selected, for Line Width and Pen Type
   * @property {string[]} colours the colours Colour offers: Highlight's if
   *   only highlights are selected, else Pencil's, each of which gives a
   *   highlight Highlight's colour in its place
   * @property {string} colour the index in `colours` of the colour all those
   *   have, each in its kind's, or ""
   * @property {string} width the name in STROKE_WIDTHS of the width all
   *   drawings and free highlights selected have, or ""
   * @property {"ink" | "highlight" | ""} type what they all are, or ""
   */

  /** @type {Place | null} where the page menu's Paste goes, until its paste event comes */
  let pastePlace = null;

  /** @type {AbortController | null} what closes the page's own menu, while it's open */
  let menuClosing = null;

  /**
   * @typedef {object} Favourite a drawing tool with its settings, as main
   *   keeps them for every tab (src/shared/tools.js)
   * @property {"highlight" | "freetext" | "ink"} tool pdf.js's name for it
   * @property {string} color `#rrggbb`, in lower case
   * @property {number} [thickness] for highlight and ink
   * @property {number} [opacity] for ink
   * @property {number} [size] for freetext
   */

  /** @type {Favourite[] | null} as main last sent them, or null until it has */
  let favourites = null;

  /** Settles once main has first sent the tool settings: see followToolSettings(). */
  let toolSettingsLoaded = Promise.resolve();

  /**
   * @typedef {object} FavouritesBar what addFavouritesBar() adds to the toolbar
   * @property {HTMLElement} group the favourites' buttons, then the ★ menu's
   * @property {HTMLElement} separator after the group
   * @property {HTMLElement} more the ★ menu's button and the menu
   * @property {HTMLButtonElement} moreButton
   * @property {HTMLElement} items the menu's items' container
   * @property {() => void} closeMenu
   */

  /** @type {FavouritesBar | null} */
  let favouritesBar = null;

  /**
   * @type {{ favourite: Favourite, button: HTMLButtonElement, item: HTMLButtonElement }[]}
   *   each favourite, with its button in the toolbar and its item in the ★
   *   menu, of which layoutToolbar() shows one
   */
  let favouriteButtons = [];

  /** Whether pdf.js's drawing tools work, and the favourites with them. */
  let toolsEnabled = false;

  /**
   * The tool a favourite turned on, as an `AnnotationEditorType`, until
   * pdf.js has switched to it: its option box stays closed (useFavourite()).
   * @type {number | null}
   */
  let favouriteMode = null;

  /**
   * The favourite being edited, whose tool's option box is open with its
   * settings, and whose Save as Favourite now updates it (editFavourite()).
   * @type {Favourite | null}
   */
  let editedFavourite = null;

  /**
   * Each tool's label on Save as Favourite, by its name in a favourite.
   * @type {Map<string, HTMLElement>}
   */
  const saveLabels = new Map();

  /**
   * The favourite being dragged to another place among them, and where it
   * would go: before or after the favourite it's over.
   * @type {{ favourite: Favourite, over: HTMLElement | null, after: boolean } | null}
   */
  let favouriteDrag = null;

  /**
   * The favourite each of the favourites' buttons and ★ menu items stands
   * for, and whether it's an item of the ★ menu.
   * @type {WeakMap<Element, { favourite: Favourite, inMenu: boolean }>}
   */
  const favouriteOf = new WeakMap();

  /**
   * Which of DROPPABLE the file holds, once `droppable` has found out, for
   * deciding at once whether a page change must ask first.
   * @type {Set<string>}
   */
  let droppableHeld = new Set();

  /** The document's size in bytes, as loaded or last saved, for autosave's delay. */
  let documentSize = 0;

  /** @type {ReturnType<typeof setTimeout> | null} the next autosave */
  let autosaveTimer = null;

  /** @type {HTMLButtonElement[]} Undo and Redo, which work while a drawing tool is on */
  let undoButtons = [];

  /**
   * Whether only a pen uses the tools, while fingers scroll and zoom, and
   * whether that was ever chosen, as main keeps them: see followPen().
   */
  let penOnly = false;
  let penOnlyChosen = false;

  /** @type {string | null} what pdf.js last copied of the editors: see followEditorCopies() */
  let copiedEditors = null;

  /** @type {HTMLButtonElement | null} pen-only drawing's item in the ⋮ menu */
  let penOnlyItem = null;

  /** @typedef {"original" | "sepia" | "dark"} PageColors how the pages show */

  /** @type {PageColors} as main keeps it for every tab: see showPageColors() */
  let pageColors = "original";

  /** @type {Partial<Record<PageColors, HTMLButtonElement>>} the page colours' items in the ⋮ menu */
  let pageColorItems = {};

  /**
   * The pointer of the pen that's down on a page with one of PEN_TOOLS on,
   * or its eraser end with any tool, while it is.
   * @type {number | null}
   */
  let penDown = null;

  /**
   * @typedef {object} ToolsMenu what addToolsMenu() adds: one button for the
   *   drawing tools, which shows the one that's on, with a menu of them
   * @property {HTMLButtonElement} button
   * @property {HTMLElement} items the menu's items' container
   * @property {() => void} closeMenu
   */

  /** @type {ToolsMenu | null} */
  let toolsMenu = null;

  /**
   * @typedef {object} ZoomMenu what addZoomMenu() adds in place of pdf.js's
   *   zoom select: a narrow button, which shows the zoom's icon or its
   *   percentage, with a menu of the select's choices
   * @property {HTMLButtonElement} button
   * @property {HTMLElement} items the menu's items' container
   */

  /** @type {ZoomMenu | null} */
  let zoomMenu = null;

  /** The zoom select's named choices, which the zoom button shows as icons. */
  const ZOOM_NAMES = ["auto", "page-actual", "page-fit", "page-width"];

  /**
   * Insert Page's backgrounds, as backgrounds.js names them, in the order its
   * menus list them: each with its label's text, and the command that inserts
   * a page on it.
   */
  const PAGE_BACKGROUNDS = [
    ["blank", "backgroundBlank", "insertBlankPage"],
    ["lined", "backgroundLined", "insertLinedPage"],
    ["grid", "backgroundGrid", "insertGridPage"],
    ["dotted", "backgroundDotted", "insertDottedPage"],
    ["fine-dotted", "backgroundFineDotted", "insertFineDottedPage"],
    ["isometric", "backgroundIsometric", "insertIsometricPage"],
  ];

  /** How many entries the action log keeps: see logAction(). */
  const ACTION_LOG_SIZE = 50;

  /**
   * What happens to the document, for Help > Action Log (desktop) or the ⋮
   * menu's Action Log… (web app), to tell what led to a problem. Entries are
   * in English, for whoever debugs, and name no file, no text of the
   * document and nothing typed, so that a log can be shared as it is.
   * @typedef {object} LoggedAction
   * @property {number} time when it last happened, as Date.now() has it
   * @property {string} kind such as "Command" or "Zoom"
   * @property {string} detail
   * @property {string | null} from for a kind that merges, its first detail
   *   in a row of them, such as the zoom before a run of zooming
   * @property {number} count how many times in a row it happened
   */

  /** @type {LoggedAction[]} the last ACTION_LOG_SIZE, oldest first */
  const actionLog = [];

  /**
   * Kinds that happen in runs, as while scrolling or zooming, which merge
   * into one entry, from the first detail to the last.
   */
  const MERGED_ACTIONS = new Set(["Page", "Zoom", "Tool setting"]);

  /** pdf.js's tools by their `AnnotationEditorType`, for the log. */
  const TOOL_NAMES = {
    [EDITOR_DISABLE]: "disabled",
    [EDITOR_NONE]: "none",
    3: "Text",
    [EDITOR_HIGHLIGHT]: "Highlight",
    [EDITOR_STAMP]: "Image",
    [EDITOR_INK]: "Pencil",
    101: "Signature",
    102: "Comment",
  };

  /** The tool the log last named, so that it names each change once. */
  let loggedTool = "";

  /**
   * Adds an action to the log. The same action again counts it, and a kind
   * of MERGED_ACTIONS merges with the entry before it, if that's of its kind.
   *
   * @param {string} kind
   * @param {unknown} [detail]
   */
  function logAction(kind, detail = "") {
    const text = String(detail).slice(0, 200);
    const last = actionLog.at(-1);
    const time = Date.now();
    if (last?.kind === kind && last.detail === text) {
      last.count++;
      last.time = time;
      return;
    }
    if (last?.kind === kind && MERGED_ACTIONS.has(kind)) {
      last.from ??= last.detail;
      last.detail = text;
      last.count = 1;
      last.time = time;
      return;
    }
    actionLog.push({ time, kind, detail: text, from: null, count: 1 });
    if (actionLog.length > ACTION_LOG_SIZE) actionLog.shift();
  }

  /**
   * @param {unknown} error
   * @returns {string} its first line, as an action's detail
   */
  function describeError(error) {
    const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return text.split("\n", 1)[0];
  }

  /**
   * @param {any} app
   * @returns {string} the tool that's on, PDFLion's own too
   */
  function toolName(app) {
    if (erasing) return `Eraser (${eraser.mode}, ${eraser.size} pt)`;
    if (areaTool === "select") return "Select";
    if (areaTool === "screenshot") return "Screenshot";
    if (areaTool === "text") return "Text";
    const mode = app.pdfViewer?.annotationEditorMode;
    return TOOL_NAMES[mode] ?? `mode ${mode}`;
  }

  /**
   * Logs the tool, once each time it changes.
   *
   * @param {any} app
   */
  function logTool(app) {
    const name = toolName(app);
    if (name === loggedTool) return;
    loggedTool = name;
    logAction("Tool", name);
  }

  /**
   * Logs what pdf.js and the page tell of the document and of what's done
   * with it, besides what the bridge logs as it acts: commands, saves, page
   * changes and dialogs.
   *
   * @param {any} app
   */
  function followActions(app) {
    const { eventBus } = app;
    eventBus.on("documentloaded", () =>
      logAction(reopening ? "Reopened" : "Opened", `${app.pdfDocument?.numPages} pages`),
    );
    eventBus.on("documenterror", (/** @type {any} */ { reason }) =>
      logAction("Open failed", reason ?? "unknown"),
    );
    eventBus.on("pagesedited", (/** @type {any} */ { type }) => logAction("Pages edited", type));
    eventBus.on("annotationeditormodechanged", () => logTool(app));
    eventBus.on("editingaction", (/** @type {any} */ { name }) => logAction("Editing action", name));
    eventBus.on("switchannotationeditorparams", (/** @type {any} */ { type, value }) =>
      logAction("Tool setting", `${type} = ${typeof value === "object" ? JSON.stringify(value) : value}`),
    );
    eventBus.on("scalechanging", (/** @type {any} */ { scale, presetValue }) =>
      logAction("Zoom", presetValue && Number.isNaN(Number(presetValue)) ? presetValue : `${Math.round(scale * 100)}%`),
    );
    eventBus.on("pagechanging", (/** @type {any} */ { pageNumber }) => logAction("Page", pageNumber));
    eventBus.on("rotationchanging", (/** @type {any} */ { pagesRotation }) =>
      logAction("View rotation", `${pagesRotation}°`),
    );
    eventBus.on("scrollmodechanged", (/** @type {any} */ { mode }) => logAction("Scroll mode", mode));
    eventBus.on("spreadmodechanged", (/** @type {any} */ { mode }) => logAction("Spread mode", mode));
    eventBus.on("presentationmodechanged", (/** @type {any} */ { state }) =>
      logAction("Presentation mode", state),
    );
    eventBus.on("sidebarviewchanged", (/** @type {any} */ { view }) => logAction("Sidebar view", view));
    // Not the query, which is the user's.
    eventBus.on("find", (/** @type {any} */ { type }) => logAction("Find", type || "find"));
    eventBus.on("beforeprint", () => logAction("Print", "started"));
    eventBus.on("afterprint", () => logAction("Print", "ended"));

    // Presses on pages, by pointer, which tells pens, fingers and mice
    // apart, and the presses the browser cancelled, as Safari does when it
    // pans or begins a long press of its own.
    for (const type of ["pointerdown", "pointercancel"]) {
      window.addEventListener(
        type,
        (/** @type {PointerEvent} */ event) => {
          const page = /** @type {Element | null} */ (event.target)?.closest?.(PAGE);
          if (!page) return;
          const button = event.button > 0 ? ` button ${event.button}` : "";
          const where = `page ${page.getAttribute("data-page-number")}`;
          logAction(type === "pointerdown" ? "Press" : "Press cancelled", `${event.pointerType}${button}, ${where}`);
        },
        { capture: true, passive: true },
      );
    }
    document.addEventListener("visibilitychange", () => logAction("Visibility", document.visibilityState));
  }

  /**
   * Logs uncaught errors, and what pdf.js and the bridge report with
   * console.error() and console.warn(), such as pdf.js's warnings about a
   * damaged file, still sending them on to the console.
   */
  function followErrors() {
    window.addEventListener("error", (/** @type {ErrorEvent} */ event) =>
      logAction("Error", describeError(event.error ?? event.message)),
    );
    window.addEventListener("unhandledrejection", (/** @type {PromiseRejectionEvent} */ event) =>
      logAction("Error", describeError(event.reason)),
    );
    for (const [level, kind] of /** @type {const} */ ([["error", "Error"], ["warn", "Warning"]])) {
      const original = console[level];
      if (typeof original !== "function") continue;
      console[level] = function (/** @type {unknown[]} */ ...args) {
        try {
          logAction(kind, args.map((arg) => (arg instanceof Error ? describeError(arg) : String(arg))).join(" "));
        } catch {
          // An argument that can't be a string is the console's to show.
        }
        return original.apply(this, args);
      };
    }
  }

  /**
   * Asks the host for a page dialog, and logs what it asked and the answer.
   *
   * @param {string} reason
   * @param {string[]} [items]
   * @returns {Promise<boolean>}
   */
  async function pageDialog(reason, items) {
    const answer = await window.pdflion.pageDialog(reason, items);
    logAction("Dialog", `${reason}${items?.length ? ` (${items.join(", ")})` : ""}: ${answer ? "went ahead" : "no"}`);
    return answer;
  }

  /**
   * The action log, with what the document is like now, as Action Log shows
   * it. The host adds its own and the system's versions.
   *
   * @param {any} app
   * @returns {Promise<string>}
   */
  async function actionReport(app) {
    const { pdfDocument, pdfViewer } = app;
    const lines = [];
    if (pdfDocument) {
      const info = (await pdfDocument.getMetadata().catch(() => null))?.info ?? {};
      const document = [
        `${pdfDocument.numPages} pages`,
        pdfViewer.pagesCount !== pdfDocument.numPages && `${pdfViewer.pagesCount} shown`,
        documentSize > 0 && `${documentSize} bytes`,
        info.PDFFormatVersion && `PDF ${info.PDFFormatVersion}`,
        info.IsSignaturesPresent && "signed",
        lockReason(pdfDocument, info),
        info.IsXFAPresent && "XFA",
        info.IsAcroFormPresent && "form",
      ];
      lines.push(`Document: ${document.filter(Boolean).join(", ")}`);
    } else {
      lines.push("Document: none loaded");
    }
    const state = [
      `page ${app.page}`,
      `zoom ${Math.round((pdfViewer.currentScale ?? 0) * 100)}% (${pdfViewer.currentScaleValue})`,
      `rotation ${pdfViewer.pagesRotation}°`,
      `scroll mode ${pdfViewer.scrollMode}`,
      `spread mode ${pdfViewer.spreadMode}`,
      `tool ${toolName(app)}`,
      edited ? "edited" : "unedited",
      hasPageChanges(app) && "page changes",
      newFile && `new file of ${newFile}`,
      busy && "busy",
      overview && "page overview",
    ];
    lines.push(`State: ${state.filter(Boolean).join(", ")}`);
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    const viewer = [
      `${window.innerWidth} × ${window.innerHeight} px at ${window.devicePixelRatio}×`,
      `pointer ${coarse ? "coarse" : "fine"}`,
      `pen-only drawing ${penOnly ? "on" : "off"}${penOnlyChosen ? " (chosen)" : ""}`,
      `page colours ${pageColors}`,
      `toolbar step ${toolbarStepShown()}`,
      navigator.language,
      window.pdfjsLib?.version && `pdf.js ${window.pdfjsLib.version}`,
    ];
    lines.push(`Viewer: ${viewer.filter(Boolean).join(", ")}`);
    lines.push("", `Last ${actionLog.length} actions, oldest first:`);
    for (const { time, kind, detail, from, count } of actionLog) {
      const at = new Date(time);
      const clock = `${at.toTimeString().slice(0, 8)}.${String(at.getMilliseconds()).padStart(3, "0")}`;
      const text = `${from === null ? "" : `${from} → `}${detail}`;
      lines.push(`${clock}  ${kind}${text ? `: ${text}` : ""}${count > 1 ? ` ×${count}` : ""}`);
    }
    return lines.join("\n");
  }

  /** @returns {number} how many of TOOLBAR_STEPS the toolbar takes now */
  function toolbarStepShown() {
    const container = document.getElementById("toolbarContainer");
    return container ? TOOLBAR_STEPS.filter((name) => container.classList.contains(name)).length : 0;
  }

  /**
   * Commands main sends, mostly from the menu, mapped to pdf.js calls. What a
   * command returns goes back to main.
   * @type {Record<string, (app: any) => unknown>}
   */
  const COMMANDS = {
    print: (app) => app.triggerPrinting(),
    zoomIn: (app) => app.zoomIn(),
    zoomOut: (app) => app.zoomOut(),
    // pdf.js's own "Actual Size" zoom. Its zoomReset() goes to Automatic Zoom.
    actualSize: (app) => {
      app.pdfViewer.currentScaleValue = "page-actual";
    },
    find: (app) => app.findBar?.open(),
    toggleSidebar: (app) => app.viewsManager?.toggle(),
    pageOverview: (app) => toggleOverview(app),
    rotateLeft: (app) => app.rotatePages(-90),
    rotateRight: (app) => app.rotatePages(90),
    presentation: (app) => app.requestPresentationMode(),
    // An unchanged document is already saved.
    save: (app) => !edited || save(app, window.pdflion.save),
    saveAs: (app) => save(app, window.pdflion.saveAs),
    // Edit > Insert Page's, one for each background.
    ...Object.fromEntries(
      PAGE_BACKGROUNDS.map(([background, , command]) => [
        command,
        (/** @type {any} */ app) => insertPage(app, background),
      ]),
    ),
    // As its button, which works only while pdf.js's tools do.
    eraser: (app) => (eraserTool && !eraserTool.button.disabled ? toggleEraser(app) : false),
    // Edit > Undo and Redo. False leaves them to Chromium, which main asks next.
    undo: (app) => editingAction(app, "undo"),
    redo: (app) => editingAction(app, "redo"),
    // The web app's: Share, and saving at once, as before a tab closes.
    share: (app) => share(app),
    saveNow: (app) => saveNow(app),
    // Edit > Recognise Text > Automatic, and each language, as the ⋮ menu's.
    recognizeText: (app) => recognizeText(app, OCR_AUTOMATIC),
    ...Object.fromEntries(
      OCR_LANGUAGES.map(([code]) => [
        `recognizeText_${code}`,
        (/** @type {any} */ app) => recognizeText(app, code),
      ]),
    ),
    // Help > Action Log: the log, with what the document is like now.
    actionLog: (app) => actionReport(app),
  };

  keepCombinedSignals();
  focusEditorsInPlace();
  coalesceOnlyNewSamples();

  // The page gets key events before the native menu, on macOS and Windows
  // alike, and the menu only gets the ones the page leaves unhandled.
  // Capturing on window runs before pdf.js's listeners, so these keys skip
  // pdf.js and reach the menu.
  window.addEventListener(
    "keydown",
    (event) => {
      if (hasNativeMenu && isMenuShortcut(event)) event.stopImmediatePropagation();
    },
    true,
  );

  // Dispatched once the viewer's scripts have loaded, before it initialises,
  // at the document of the page that embeds the viewer, if pdf.js can reach
  // it, as it can from the web app's frames, and else at the viewer's own
  // (web/viewer.js).
  document.addEventListener("webviewerloaded", onViewerLoaded, { once: true });
  const embedder = embeddingDocument();
  embedder?.addEventListener("webviewerloaded", onViewerLoaded);

  /**
   * Keeps every signal AbortSignal.any() makes until it aborts. WebKit
   * collects such a signal while listeners added with it still listen, after
   * which aborting its sources no longer removes them. pdf.js adds many
   * listeners that way, such as TouchManager's, which stop every press on
   * the pages during a pinch (src/display/touch_manager.js): left after
   * one, they kept the Apple Pencil from drawing until the viewer reloaded.
   * The spec keeps such a signal while it can still abort and has listeners,
   * so this only keeps it as browsers should.
   */
  function keepCombinedSignals() {
    const any = globalThis.AbortSignal?.any;
    if (typeof any !== "function") return;
    /** @type {Set<AbortSignal>} */
    const kept = new Set();
    AbortSignal.any = function (/** @type {Iterable<AbortSignal>} */ signals) {
      const signal = any.call(this, signals);
      if (!signal.aborted) {
        kept.add(signal);
        signal.addEventListener("abort", () => kept.delete(signal), { once: true });
      }
      return signal;
    };
  }

  /**
   * Keeps focusing an editor of the pages, or its layer, from scrolling the
   * pages. pdf.js focuses each new drawing, highlight and image without
   * preventScroll (onceAdded() in src/display/editor/draw.js, highlight.js
   * and stamp.js). WebKit scrolls for it only at its next layout, to
   * whatever has the focus then: after followPencilStrokes() unselects the
   * new stroke, that's the page's whole editing layer, which pdf.js focuses
   * with preventScroll, and the pages jumped to show as much of it as fits
   * after each stroke that ended with the page's top or bottom out of view.
   * pdf.js brings an editor into view with scrollIntoView() where it means
   * to. A text box, which is typed in, still scrolls into view.
   */
  function focusEditorsInPlace() {
    const prototype = globalThis.HTMLElement?.prototype;
    const { focus } = prototype ?? {};
    if (typeof focus !== "function") return;
    prototype.focus = function (/** @type {FocusOptions | undefined} */ options) {
      const inPlace =
        !options?.preventScroll &&
        this.closest?.(".annotationEditorLayer") &&
        !this.closest(".freeTextEditor");
      return focus.call(this, inPlace ? { ...options, preventScroll: true } : options);
    };
  }

  /**
   * Gives each pointermove's coalesced samples only once. pdf.js draws a
   * stroke from every sample of getCoalescedEvents() (_drawMove() in
   * src/display/editor/draw.js), but Safari on an iPad gives a pointermove
   * samples an earlier one already gave, in batches the larger the busier
   * the page: a stroke went back to where it was a moment before and along
   * the same way again, which showed as a second line beside the first once
   * pdf.js smoothed it. So a pointer's samples go to pdf.js only if they're
   * newer than the last one given, or as new but elsewhere, since samples
   * may share a millisecond. With none left, pdf.js takes the event's own
   * point, which is the last sample's, and too close to add.
   */
  function coalesceOnlyNewSamples() {
    const prototype = globalThis.PointerEvent?.prototype;
    const { getCoalescedEvents } = prototype ?? {};
    if (typeof getCoalescedEvents !== "function") return;
    /**
     * Each pointer's newest samples given: their timeStamp, and where each
     * of that time was.
     * @type {Map<number, { time: number, places: Set<string> }>}
     */
    const newest = new Map();
    /** @type {WeakMap<PointerEvent, PointerEvent[]>} */
    const given = new WeakMap();
    /** Samples left out since the stroke started, for the action log. */
    let repeated = 0;
    window.addEventListener(
      "pointerdown",
      ({ pointerId, timeStamp, clientX, clientY }) => {
        newest.set(pointerId, { time: timeStamp, places: new Set([`${clientX},${clientY}`]) });
        repeated = 0;
      },
      true,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(type, (event) => {
        newest.delete(/** @type {PointerEvent} */ (event).pointerId);
        if (repeated) logAction("Pencil", `${repeated} repeated samples left out`);
        repeated = 0;
      });
    }
    prototype.getCoalescedEvents = function () {
      const known = given.get(this);
      if (known) return known;
      const samples = getCoalescedEvents.call(this);
      const last = newest.get(this.pointerId);
      if (!last) return samples;
      const fresh = samples.filter(({ timeStamp, clientX, clientY }) => {
        const place = `${clientX},${clientY}`;
        if (timeStamp < last.time || (timeStamp === last.time && last.places.has(place))) return false;
        if (timeStamp > last.time) {
          last.time = timeStamp;
          last.places.clear();
        }
        last.places.add(place);
        return true;
      });
      repeated += samples.length - fresh.length;
      given.set(this, fresh);
      return fresh;
    };
  }

  /**
   * @returns {Document | null} the document of the page the viewer is in,
   *   if it's in a frame of one it can reach
   */
  function embeddingDocument() {
    try {
      return window.parent && window.parent !== window ? window.parent.document : null;
    } catch {
      return null; // another origin's
    }
  }

  /** Whether the viewer has initialised. */
  let initialised = false;

  /**
   * @param {Event} [event] at the embedding page, from any of its frames'
   *   viewers, each of which names its window as the event's source
   */
  function onViewerLoaded(event) {
    const source = /** @type {CustomEvent | undefined} */ (event)?.detail?.source;
    if ((source && source !== window) || initialised) return;
    initialised = true;
    embedder?.removeEventListener("webviewerloaded", onViewerLoaded);
    initialise();
  }

  /** Sets pdf.js's options, and adds PDFLion's parts to the viewer. */
  function initialise() {
    window.PDFViewerApplicationOptions.setAll({
      // Otherwise preferences stored by pdf.js override the options below.
      disablePreferences: true,
      // Never open pdf.js's demo PDF.
      defaultUrl: "",
      // Links open in a new window, which main's setWindowOpenHandler vets,
      // or in the web app viewer-host.js.
      externalLinkTarget: LINK_TARGET_BLANK,
      // pdf.js's page tools, which its generic build leaves off: selecting,
      // moving, copying and deleting pages in the thumbnails, and adding the
      // pages of other files.
      enableSplitMerge: true,
      enableMerge: true,
      // A document opens without the sidebar, whatever pdf.js's view history
      // or the document's page mode says. reopen() keeps it as it was.
      sidebarViewOnLoad: SIDEBAR_NONE,
    });

    const app = window.PDFViewerApplication;
    followErrors();
    loadDocumentsInParts(app);
    // pdf.js hasn't bound its events yet.
    addFilesAsPageChanges(app);
    // Nor its TouchManager, which binds the pinch's callbacks.
    holdPaperWhilePinching(app);
    // The DOM is parsed, and pdf.js hasn't bound its toolbar yet.
    overviewButton = addOverviewButton(app);
    pageButtons = [addInsertButton(app), ...addOverviewTools(app)].filter((button) => !!button);
    eraserTool = addEraserTool(app);
    colourRows = addColourRows(app);
    areaButtons = addAreaTools(app);
    const textButton = addTextTool(app);
    if (areaButtons && textButton) areaButtons.text = textButton;
    hideStampTool();
    addSaveFavouriteButtons();
    favouritesBar = addFavouritesBar();
    undoButtons = addUndoButtons(app);
    toolsMenu = addToolsMenu(app);
    zoomMenu = addZoomMenu(app);
    addShareButtons(app);
    addSaveStatus(app);
    addAppMenuItems(app);
    pageButtons.push(...addRecognizeItem(app));
    // At the top, before Open… and New, below what the narrowest steps add.
    // Prepended, after pen-only drawing's item.
    pageColorItems = addPageColorItems(app);
    penOnlyItem = addPenOnlyItem(app);
    pageButtons.push(...addNarrowMenuItems(app));
    toolSettingsLoaded = followToolSettings(app);
    followToolbarWidth();
    addScrollbar();
    guardPageTools(app);
    app.initializedPromise.then(() => {
      // Before the bridge's other listeners, so that what they do comes after.
      followActions(app);
      window.pdflion.onCommand((command) => {
        if (!Object.hasOwn(COMMANDS, command)) return null;
        if (command !== "actionLog") logAction("Command", command);
        return COMMANDS[command](app);
      });
      // After pdf.js's own listeners, which come with the views manager, and
      // before the overview's, whose Esc comes after the selection's.
      followThumbnails(app);
      followOverview(app);
      // After the overview's, whose Esc comes first.
      followEraser(app);
      followAreaTools(app);
      followTextBoxes(app);
      followPageMenu(app);
      followImageDrops(app);
      followPen(app);
      followPageTurns(app);
      followPullForPage(app);
      followTrackpadPinch(app);
      followFavourites(app);
      followToolsMenu(app);
      followZoomMenu(app);
      followEditorChanges(app);
      followColours(app);
      followFileImages(app);
      followPencilStrokes(app);
      followLines(app);
      app.eventBus.on("documentloaded", () => {
        trackEdits(app);
        putImagesUnderMarks(app);
        checkLocked(app);
        // A reopened document shows changes to the file, not the file.
        if (!reopening) {
          noteDroppable(app);
          thumbnailOnceShown(app);
        }
      });
      // Pages moved, copied or deleted in the thumbnails, or that change undone.
      app.eventBus.on("pagesedited", () => {
        if (busy) editedWhileSaving = true;
        updateEdited(app);
        recachePages(app);
      });
      hideChangesIndicator(app);
      if (!hasNativeMenu) followUndoButtons(app);
      if (autosaves) followAutosave(app);
      if (typeof window.pdflion.setView === "function") followView(app);
    });
  }

  /**
   * pdf.js loads a document in parts only from http(s) URLs: it streams the
   * file and fetches the parts it needs sooner as byte ranges, such as the
   * cross-reference table at the end. Any other URL it reads whole before
   * showing anything (getNetworkStream in src/display/network_stream.js). So
   * for /doc/ URLs, open() gets a range transport that does what pdf.js does
   * for http(s), and the first page of a big file shows before the rest has
   * loaded. The viewer's run() calls open() for the `file` parameter.
   *
   * @param {any} app
   */
  function loadDocumentsInParts(app) {
    const { open } = app;
    /** @param {any} args */
    app.open = async function (args) {
      const range = isDocumentUrl(args?.url) ? await rangeTransport(args.url) : null;
      return open.call(this, range ? { ...args, range } : args);
    };
  }

  /**
   * @param {unknown} url
   * @returns {boolean} whether `url` is a document main serves at /doc/
   */
  function isDocumentUrl(url) {
    if (typeof url !== "string") return false;
    const parsed = URL.parse(url, location.href);
    return parsed?.origin === location.origin && parsed.pathname.startsWith(DOCUMENTS_PATH);
  }

  /**
   * Starts reading a document and makes a PDFDataRangeTransport for it, which
   * hands pdf.js the file from start to end, plus the byte ranges it asks for.
   * pdf.js stops asking for a range once the stream has brought it, so a
   * range that fails only matters if the stream fails too. Range requests
   * name the ETag of the stream, and main refuses them once the file has
   * changed, so the parts never come from different versions.
   *
   * @param {string} url a /doc/ URL
   * @returns {Promise<any>} the transport, or null to leave the document to
   *   pdf.js, which then reports what's wrong with it
   */
  async function rangeTransport(url) {
    const controller = new AbortController();
    const { signal } = controller;
    let response;
    try {
      response = await fetch(url, { signal });
    } catch {
      return null;
    }
    const length = Number(response.headers.get("Content-Length"));
    const etag = response.headers.get("ETag");
    if (!response.ok || !response.body || !etag || !Number.isSafeInteger(length)) {
      controller.abort();
      return null;
    }

    documentSize = length;
    const transport = new window.pdfjsLib.PDFDataRangeTransport(length, null);
    /**
     * @param {number} begin
     * @param {number} end exclusive
     */
    transport.requestDataRange = async (begin, end) => {
      try {
        const part = await fetch(url, {
          signal,
          headers: { Range: `bytes=${begin}-${end - 1}`, "If-Match": etag },
        });
        if (part.status !== 206) throw new Error(`Unexpected response ${part.status}`);
        const chunk = new Uint8Array(await part.arrayBuffer());
        if (!signal.aborted) transport.onDataRange(begin, chunk);
      } catch (error) {
        // Not fatal while the stream is still bringing the file.
        if (!signal.aborted) console.warn(`Couldn't load bytes ${begin}–${end} of ${url}:`, error);
      }
    };
    // pdf.js aborts when the document closes.
    transport.abort = () => controller.abort();
    streamDocument(response.body.getReader(), transport, signal);
    return transport;
  }

  /**
   * Hands pdf.js a document from start to end. If reading fails, pdf.js
   * fetches the rest as ranges, once it needs them.
   *
   * @param {ReadableStreamDefaultReader<Uint8Array>} reader
   * @param {any} transport
   * @param {AbortSignal} signal
   */
  async function streamDocument(reader, transport, signal) {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        transport.onDataProgressiveRead(value);
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error("Couldn't read the document to its end:", error);
    }
    transport.onDataProgressiveDone();
  }

  /**
   * Whether a key is a shortcut of the native menu (src/main/menu.js) that
   * pdf.js also acts on: ⌘O, ⌘S, ⌘P, ⌘F, ⇧⌘F, ⌘+, ⌘=, ⌘− and ⌘0, in
   * web/app.js onKeyDown and web/pdf_print_service.js, with Ctrl for ⌘ on
   * Windows. pdf.js would open its own file picker, download instead of
   * saving, open Find on ⇧⌘F, and reset the zoom after ⌘0.
   *
   * On Windows also F4, Toggle Sidebar there. pdf.js toggles the sidebar on F4
   * too, without preventDefault(), so the sidebar would toggle twice.
   *
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  function isMenuShortcut({ key, metaKey, ctrlKey, altKey, shiftKey }) {
    if (key === "F4") return !usesCommandKey && !metaKey && !ctrlKey && !altKey && !shiftKey;
    const [commandKey, otherKey] = usesCommandKey ? [metaKey, ctrlKey] : [ctrlKey, metaKey];
    if (!commandKey || otherKey || altKey) return false;
    switch (key.toLowerCase()) {
      case "o":
      case "s":
      case "p":
        return !shiftKey;
      case "f": // Find, or Presentation Mode with Shift
      case "+":
      case "=":
      case "-":
      case "0":
        return true;
      default:
        return false;
    }
  }

  /**
   * Follows pdf.js's modified flag, which is set by the first change and
   * cleared when the changes are undone. pdf.js installs its own callbacks
   * before `documentloaded`, so wrap them rather than replace them.
   *
   * saveDocument() and extractPages() also clear the flag, as soon as they
   * have the bytes and before main has written them, so during a save save()
   * decides instead.
   *
   * @param {any} app
   */
  function trackEdits(app) {
    const storage = app.pdfDocument.annotationStorage;
    const { onSetModified, onResetModified } = storage;
    storageEdited = false;
    // A reopened document keeps the changes it was reopened with.
    if (!reopening) reopenedEdited = edited = savedSinceOpened = false;
    storage.onSetModified = () => {
      onSetModified?.();
      if (busy) editedWhileSaving = true;
      storageEdited = true;
      updateEdited(app);
    };
    storage.onResetModified = () => {
      onResetModified?.();
      if (busy) return;
      storageEdited = false;
      updateEdited(app);
    };
  }

  /**
   * Reports unsaved changes to main, which shows them in the title or on the
   * tab, and asks about them before the tab closes: form values and
   * annotations, pages changed with pdf.js's page tools, and page changes that
   * reopened the document.
   *
   * @param {any} app
   */
  function updateEdited(app) {
    const wasEdited = edited;
    edited = storageEdited || reopenedEdited || hasPageChanges(app) || textBoxEdited;
    if (edited !== wasEdited) logAction("Edited", edited ? "yes" : "no");
    window.pdflion.setEdited(edited);
    if (autosaves) scheduleAutosave(app);
  }

  /**
   * pdf.js caches the document's pages by their place, and getPage() answers
   * from that cache, for printing and Find among others. When a deletion is
   * undone, the pages that return to the place they had before aren't cached
   * there again, so getPage() answers with the page that took their place
   * meanwhile. Setting the number of each page shown caches it at its place.
   *
   * @param {any} app
   */
  function recachePages({ pdfViewer }) {
    for (let index = 0; index < pdfViewer.pagesCount; index++) {
      const { pdfPage } = pdfViewer.getPageView(index);
      if (pdfPage) pdfPage.pageNumber = index + 1;
    }
  }

  /**
   * Whether pages were moved, copied or deleted with pdf.js's page tools and
   * not saved yet. pdf.js's hasStructuralChanges() stays true after the first
   * change, even once it's undone, and after a Copy that was never pasted. So
   * this compares the order of the pages with the document's own.
   *
   * @param {any} app
   * @returns {boolean}
   */
  function hasPageChanges({ pdfDocument, pdfThumbnailViewer }) {
    if (!pdfDocument || !pdfThumbnailViewer?.hasStructuralChanges()) return false;
    /** @type {Uint32Array} each page's number in the document, in the order shown */
    const order = pdfDocument.pagesMapper.getMapping();
    return order.length !== pdfDocument.numPages || order.some((id, index) => id !== index + 1);
  }

  /**
   * pdf.js prefixes the title with "* " while the document has any form data
   * or annotations, and keeps it after they're saved. The window's edited dot
   * shows unsaved changes instead.
   *
   * @param {any} app
   */
  function hideChangesIndicator(app) {
    const { setTitle } = app;
    /** @param {string} [title] */
    app.setTitle = function (title) {
      setTitle.call(this, title);
      document.title = document.title.replace(/^\* /, "");
    };
  }

  /**
   * Saves the document with its form data, annotations and page changes. Like
   * pdf.js's own save, which downloads instead, it runs the PDF's WillSave and
   * DidSave scripts around it.
   *
   * Page changes made with pdf.js's page tools are written as a new file. The
   * tab then shows that file, as it's now saved, so that the document matches
   * the file and the page tools start afresh. Changes made while the file was
   * being written would be lost that way, so after those the tab keeps the
   * document as it is, edited. A new file drops some of what the old one held,
   * so the save asks first: see confirmRewrite().
   *
   * @param {any} app
   * @param {(bytes: Uint8Array) => Promise<string | null>} write
   *   window.pdflion.save or saveAs
   * @returns {Promise<boolean>} whether the document was saved
   */
  async function save(app, write) {
    const as = write === window.pdflion.saveAs && !autosaves ? "Save As" : "Save";
    // An open text box goes into the document first.
    if (textBox) await closeTextBox(app);
    else await textSaved;
    if (busy) {
      logAction(as, "not now, busy");
      return false;
    }
    endPencilDrawing(app);
    logAction(as, "started");
    busy = true;
    editedWhileSaving = false;
    updatePageButtons(app);
    try {
      if (!(await confirmRewrite(app))) {
        logAction(as, "not rewritten");
        return false;
      }
      const pageChanges = hasPageChanges(app);
      let bytes, url;
      await app.pdfScriptingManager.dispatchWillSave();
      try {
        bytes = await currentBytes(app);
        url = await write(bytes);
      } finally {
        await app.pdfScriptingManager.dispatchDidSave();
      }
      if (!url) {
        logAction(as, `not saved by the host, ${bytes.length} bytes`);
        return false; // Still edited, whatever saveDocument() reported.
      }
      logAction(as, `saved, ${bytes.length} bytes${pageChanges ? ", as a new file" : ""}`);
      documentSize = bytes.length;
      savedSinceOpened = true;
      storageEdited = editedWhileSaving;
      reopenedEdited = false;
      if (pageChanges && !editedWhileSaving) {
        try {
          const filename = documentName(url);
          await reopen(app, bytes, { page: app.page, url, filename, edited: false });
        } catch (error) {
          // The file is saved all the same.
          console.error("Couldn't show the saved document:", error);
          updateEdited(app);
        }
      } else {
        if (url !== app.url) showDocumentUrl(app, url);
        updateEdited(app);
      }
      noteDroppable(app);
      sendThumbnail(app);
      return true;
    } catch (error) {
      logAction(as, `failed: ${describeError(error)}`);
      throw error;
    } finally {
      busy = false;
      updatePageButtons(app);
    }
  }

  /**
   * pdf.js's annotation storage counts as changed when an annotation joins
   * it, but not when one in it changes: a drawing moved or recoloured, or a
   * change undone or redone. Pencil's strokes join it only once its drawing
   * ends, when the user leaves it. Once the document is saved, all those
   * would go unsaved. Every such change goes through the editors' UI
   * manager, whose addCommands(), undo() and redo() this follows, for each
   * document's UI manager.
   *
   * @param {any} app
   */
  function followEditorChanges(app) {
    app.eventBus.on("annotationeditoruimanager", (/** @type {{ uiManager: any }} */ { uiManager: ui }) => {
      for (const name of ["addCommands", "undo", "redo"]) {
        const original = ui[name];
        if (typeof original !== "function") continue;
        ui[name] = function (/** @type {any[]} */ ...args) {
          const result = original.apply(this, args);
          const stroke = name === "addCommands" && args[0]?.type === DRAW_STEP;
          logAction("Annotations", stroke ? "stroke" : name === "addCommands" ? "change" : name);
          editorChanged(app, stroke);
          scheduleLineEnds();
          return result;
        };
      }
    });
  }

  /**
   * Images and signatures made in the viewer go under its drawings and
   * highlights, in the file as on the screen (overrides.css). pdf.js writes,
   * prints and renders new annotations in the order they joined its storage,
   * so an image added after a stroke would cover it. So the storage's
   * `serializable`, which saveDocument(), printing and render() read, puts
   * the new images first among the new annotations, each kind in its order.
   *
   * @param {any} app
   */
  function putImagesUnderMarks(app) {
    const storage = app.pdfDocument?.annotationStorage;
    let proto = storage && Object.getPrototypeOf(storage);
    let descriptor;
    while (proto && !(descriptor = Object.getOwnPropertyDescriptor(proto, "serializable"))) {
      proto = Object.getPrototypeOf(proto);
    }
    const get = descriptor?.get;
    if (!get || Object.hasOwn(storage, "serializable")) return;
    Object.defineProperty(storage, "serializable", {
      configurable: true,
      get() {
        const serializable = get.call(this);
        if (!(serializable?.map instanceof Map)) return serializable;
        return { ...serializable, map: imagesFirst(serializable.map) };
      },
    });
  }

  /**
   * The new images first among the new annotations of `map`, `serializable`'s
   * map, which pdf.js renders and writes in its order, page by page.
   *
   * @param {Map<string, any>} map
   * @returns {Map<string, any>}
   */
  function imagesFirst(map) {
    const entries = [...map];
    const isNew = (/** @type {string} */ key) => key.startsWith(EDITOR_PREFIX);
    const isImage = (/** @type {[string, any]} */ [key, value]) =>
      isNew(key) && value?.annotationType === EDITOR_STAMP;
    if (!entries.some(isImage)) return map;
    return new Map([
      ...entries.filter(([key]) => !isNew(key)),
      ...entries.filter(isImage),
      ...entries.filter((entry) => isNew(entry[0]) && !isImage(entry)),
    ]);
  }

  /**
   * Keeps the file's images sharp while a tool is on. pdf.js then makes each
   * one an image editor, whose picture is a copy of the image as the page
   * was rendered then (`getFromCanvas()` in src/display/editor/tools.js),
   * which it keeps, so that zooming in afterwards showed it blurred. pdf.js
   * renders each again with the page, as its annotation layer's `canvas`,
   * at every zoom and in the detail view, so the editor takes each of a
   * new size through `setCanvas()`, as pdf.js does for a canvas it missed,
   * which adds a canvas to the editor in place of its own. The copy it
   * took before is closed, so that only the zoom shown is kept. The file
   * is untouched: pdf.js saves a moved image without its picture.
   *
   * @param {any} app
   */
  function followFileImages(app) {
    /** @type {WeakMap<object, { width: number, height: number, data: any }>} the picture each editor now has from here */
    const pictures = new WeakMap();
    let count = 0;
    /** @param {number} pageNumber */
    const sharpen = (pageNumber) => {
      const ui = uiManager(app);
      const layer = app.pdfViewer?.getPageView(pageNumber - 1)?.annotationLayer?.annotationLayer;
      if (!ui || typeof layer?.getEditableAnnotation !== "function") return;
      for (const editor of ui.getEditors(pageNumber - 1)) {
        if (editor.editorType !== "stamp" || !editor.annotationElementId || !editor.div) continue;
        const element = layer.getEditableAnnotation(editor.annotationElementId);
        const canvas = element?.canvas;
        if (!(canvas instanceof HTMLCanvasElement) || typeof editor.setCanvas !== "function") continue;
        const before = pictures.get(editor);
        if (before && before.width === canvas.width && before.height === canvas.height) continue;
        const key = `${editor.annotationElementId}_pdflion_${++count}`;
        const shown = [...editor.div.querySelectorAll(":scope > canvas")];
        editor.setCanvas(key, canvas);
        if (editor.div.querySelectorAll(":scope > canvas").length === shown.length) continue;
        for (const old of shown) old.remove();
        // The cache's entry setCanvas() made, to close it once replaced.
        const data = ui.imageManager.getFromCanvas(key, canvas);
        if (before?.data?.bitmap) {
          before.data.bitmap.close?.();
          before.data.bitmap = null;
        }
        pictures.set(editor, { width: canvas.width, height: canvas.height, data });
      }
    };
    const later = (/** @type {{ pageNumber: number }} */ { pageNumber }) =>
      queueMicrotask(() => sharpen(pageNumber));
    app.eventBus.on("annotationlayerrendered", later);
    app.eventBus.on("editorsrendered", later);
    app.eventBus.on("pagerendered", (/** @type {{ pageNumber: number, isDetailView?: boolean }} */ event) => {
      if (event.isDetailView) later(event);
    });
  }

  /**
   * An annotation changed. Before the first save, a document whose storage
   * is empty again, as after undoing every change, is as it was opened,
   * unless Pencil's drawing is open.
   *
   * @param {any} app
   * @param {boolean} stroke whether it's a stroke of Pencil's open drawing
   */
  function editorChanged(app, stroke) {
    const storage = app.pdfDocument?.annotationStorage;
    if (!storage || (!stroke && storage.size === 0 && !savedSinceOpened)) return;
    if (busy) editedWhileSaving = true;
    storageEdited = true;
    updateEdited(app);
  }

  /**
   * Makes each of Pencil's strokes a drawing of its own as it ends, rather
   * than a stroke of an open drawing that joins the annotations only once
   * another tool is chosen. So the eraser's Object mode erases a stroke
   * alone, and Undo and Redo take a stroke at a time, as pdf.js's own steps
   * of adding a drawing. pdf.js ends a stroke on a pointerup it listens for
   * on window from the stroke's start, after this listener, so the drawing
   * ends a task later, unless another stroke has started meanwhile, and
   * is left unselected, as overrides.css shows drawings and highlights. So is
   * a new highlight, or the next colour chosen would change it, unseen.
   *
   * The browser may run the next press before that task, since it puts
   * input before timers, as Chromium did on a busy Linux runner: the next
   * stroke then joined the drawing. So a press first ends the stroke whose
   * task hasn't run yet, before pdf.js and followLines() see the press.
   *
   * @param {any} app
   */
  function followPencilStrokes(app) {
    const drawsMarks = () =>
      PEN_TOOLS.has(app.pdfViewer?.annotationEditorMode) && !erasing && !areaTool;
    /** @type {ReturnType<typeof setTimeout> | null} the stroke's end, still to come */
    let pending = null;
    const endStroke = () => {
      if (pending !== null) clearTimeout(pending);
      pending = null;
      if (!drawsMarks() || isDrawing()) return;
      const held = heldStroke?.straight ? heldStroke : null;
      if (held) heldStroke = null;
      if (app.pdfViewer.annotationEditorMode !== EDITOR_INK) {
        // Nothing.
      } else if (held) {
        straightenStroke(app, held);
      } else {
        endPencilDrawing(app);
      }
      // pdf.js selects the new one, with its box and toolbar.
      uiManager(app)?.unselectAll();
    };
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(type, () => {
        if (!drawsMarks()) return;
        if (pending !== null) clearTimeout(pending);
        pending = setTimeout(endStroke, 0);
      });
    }
    // Before followLines()'s, which would forget a held stroke.
    window.addEventListener(
      "pointerdown",
      () => {
        if (pending !== null) endStroke();
      },
      true,
    );
  }

  /**
   * Ends Pencil's open drawing, whose strokes join the annotations only
   * then, as unselectAll() does first, but without unselecting anything
   * (commitOrRemove() in src/display/editor/annotation_editor_layer.js).
   *
   * @param {any} app
   */
  function endPencilDrawing(app) {
    const ui = uiManager(app);
    if (!ui || !app.pdfDocument) return;
    for (let index = 0; index < app.pdfViewer.pagesCount; index++) {
      ui.getLayer(index)?.commitOrRemove();
    }
  }

  /**
   * Follows Pencil's strokes, of any pointer, for one held still at its end
   * for LINE_HOLD_TIME while it's straight enough: it then shows as a
   * straight line from where it started to where the pointer is, which
   * moving on before the lift still moves, and the lift makes it a drawing
   * of that line alone (straightenStroke()), whose ends show to be dragged.
   * A line's ends show too while the select tool has it selected alone.
   *
   * @param {any} app
   */
  function followLines(app) {
    const pencil = () =>
      app.pdfViewer?.annotationEditorMode === EDITOR_INK && !erasing && !areaTool;
    // Before the pages' own listeners, and the select tool's.
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (lineDrag || !targetIn(event, PAGE)) return;
        if (heldStroke) {
          const second = !heldStroke.lifted;
          forgetHeldStroke();
          // A second finger: pdf.js ends the stroke, or zooms.
          if (second) return;
        }
        if (startLineDrag(app, event)) return;
        if (!pencil() || event.button !== 0 || isFingerKeptOff(app, event)) return;
        if (pencilLine) {
          pencilLine = null;
          scheduleLineEnds();
        }
        followHeldStroke(app, event);
      },
      true,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (event) => {
          const held = heldStroke;
          const { pointerId, clientX, clientY } = /** @type {PointerEvent} */ (event);
          if (held && pointerId === held.pointerId) {
            if (held.straight && event.isTrusted) held.points.push(clientX, clientY);
            held.lifted = true;
            if (held.timer !== null) clearTimeout(held.timer);
            held.timer = null;
            if (!held.straight || type === "pointercancel") forgetHeldStroke();
          }
          scheduleLineEnds();
        },
        true,
      );
    }
    window.addEventListener(
      "pointermove",
      (event) => {
        const held = heldStroke;
        if (held && event.pointerId === held.pointerId) moveHeldStroke(app, held, event);
        else if (areaDrag && lineOverlay && !lineOverlay.root.hidden) scheduleLineEnds();
      },
      true,
    );
    window.addEventListener("keyup", () => scheduleLineEnds());
    for (const name of [
      "annotationeditormodechanged",
      "annotationeditorstateschanged",
      "scalechanging",
      "rotationchanging",
      "pagerendered",
    ]) {
      app.eventBus.on(name, () => {
        if (name === "annotationeditormodechanged" && !pencil()) pencilLine = null;
        scheduleLineEnds();
      });
    }
  }

  /**
   * Starts following a stroke of Pencil's that a press starts.
   *
   * @param {any} app
   * @param {PointerEvent} down
   */
  function followHeldStroke(app, down) {
    const page = /** @type {HTMLElement | null} */ (targetIn(down, PAGE));
    if (!page) return;
    heldStroke = {
      pointerId: down.pointerId,
      page,
      points: [down.clientX, down.clientY],
      anchor: [down.clientX, down.clientY],
      anchorAt: 2,
      timer: null,
      straight: false,
      shape: null,
      lifted: false,
      drawn: new Set(page.querySelectorAll(".canvasWrapper svg.draw")),
    };
    holdStroke(app, heldStroke);
  }

  /**
   * @param {any} app
   * @param {HeldStroke} held
   * @param {PointerEvent} move
   */
  function moveHeldStroke(app, held, move) {
    const samples = move.getCoalescedEvents?.() ?? [];
    for (const { clientX, clientY } of samples.length ? samples : [move]) {
      held.points.push(clientX, clientY);
    }
    const [x, y] = [move.clientX, move.clientY];
    if (held.shape) {
      scaleHeldShape(held, [x, y]);
    } else if (held.straight) {
      showHeldLine(held, [x, y]);
    } else if (Math.hypot(x - held.anchor[0], y - held.anchor[1]) > LINE_HOLD_SLOP) {
      held.anchor = [x, y];
      held.anchorAt = held.points.length;
      holdStroke(app, held);
    }
  }

  /**
   * Waits LINE_HOLD_TIME for the pointer to move on, after which a stroke
   * that's straight enough shows as a line.
   *
   * @param {any} app
   * @param {HeldStroke} held
   */
  function holdStroke(app, held) {
    if (held.timer !== null) clearTimeout(held.timer);
    held.timer = setTimeout(() => {
      held.timer = null;
      if (heldStroke !== held || !isDrawing()) return;
      const { points, anchor } = held;
      if (app.pdfViewer.annotationEditorMode !== EDITOR_INK) return;
      const geometry = window.PDFLionGeometry;
      // Up to where it's held, without the jitter of a pen held still.
      const stroke = [...points.slice(0, held.anchorAt), ...anchor];
      const straight = geometry.isStraight(stroke, LINE_LIMITS);
      const shape = straight ? null : geometry.recognizeShape(stroke, SHAPE_LIMITS);
      if (!straight && !shape) return;
      held.straight = true;
      if (shape) held.shape = { ...shape, scaled: [...shape.points] };
      // pdf.js's own stroke goes on below, unseen, until the lift.
      for (const svg of held.page.querySelectorAll(".canvasWrapper svg.draw")) {
        if (!held.drawn.has(svg)) svg.classList.add("pdflionStraightened");
      }
      if (held.shape) showHeldShape(held);
      else showHeldLine(held, anchor);
      logAction("Tool", shape?.kind ?? "line");
    }, LINE_HOLD_TIME);
  }

  /**
   * Stops following the stroke being drawn, and shows nothing of it.
   *
   * @param {HeldStroke | null} [held] the stroke, if it's no longer heldStroke
   */
  function forgetHeldStroke(held = heldStroke) {
    if (lineOverlay) lineOverlay.preview.hidden = true;
    if (!held) return;
    if (heldStroke === held) heldStroke = null;
    if (held.timer !== null) clearTimeout(held.timer);
    for (const svg of held.page.querySelectorAll("svg.pdflionStraightened")) {
      svg.classList.remove("pdflionStraightened");
    }
  }

  /**
   * Shows a held stroke as the straight line it becomes, from its start to
   * the pointer, in the look pdf.js draws it in.
   *
   * @param {HeldStroke} held
   * @param {number[]} to where the pointer is, in the window
   */
  function showHeldLine(held, to) {
    const layer = held.page.querySelector(".annotationEditorLayer");
    const overlay = layer && overlayIn(layer);
    if (!layer || !overlay) return;
    showPreview(held, layer, overlay, [held.points[0], held.points[1], to[0], to[1]]);
  }

  /**
   * Shows a held stroke as the shape it becomes, as moving on has scaled it.
   *
   * @param {HeldStroke} held
   */
  function showHeldShape(held) {
    const layer = held.page.querySelector(".annotationEditorLayer");
    const overlay = layer && overlayIn(layer);
    if (!layer || !overlay || !held.shape) return;
    showPreview(held, layer, overlay, held.shape.scaled);
  }

  /**
   * @param {HeldStroke} held
   * @param {Element} layer the page's editing layer
   * @param {NonNullable<typeof lineOverlay>} overlay
   * @param {ArrayLike<number>} points in the window
   */
  function showPreview(held, layer, overlay, points) {
    const { preview } = overlay;
    const drawing = held.page.querySelector(".canvasWrapper svg.pdflionStraightened");
    const line = /** @type {SVGPolylineElement} */ (preview.querySelector("polyline"));
    for (const name of ["stroke", "stroke-width", "stroke-opacity"]) {
      const value = drawing?.getAttribute(name);
      if (value) line.setAttribute(name, value);
    }
    const box = layer.getBoundingClientRect();
    const shown = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      const x = ((points[i] - box.left) / box.width) * 10000;
      const y = ((points[i + 1] - box.top) / box.height) * 10000;
      shown.push(`${x},${y}`);
    }
    line.setAttribute("points", shown.join(" "));
    preview.hidden = false;
  }

  /**
   * Scales a held shape about its middle as the pointer moves on, by how much
   * further from the middle it is than where it was held.
   *
   * @param {HeldStroke} held
   * @param {number[]} to where the pointer is, in the window
   */
  function scaleHeldShape(held, [x, y]) {
    const shape = held.shape;
    if (!shape) return;
    const { points } = shape;
    const [x1, y1, x2, y2] = boxOfPoints(points);
    const [cx, cy] = [(x1 + x2) / 2, (y1 + y2) / 2];
    const from = Math.hypot(held.anchor[0] - cx, held.anchor[1] - cy);
    const factor = from > 0 ? Math.hypot(x - cx, y - cy) / from : 1;
    shape.scaled = [...points].map((value, i) =>
      i % 2 ? cy + (value - cy) * factor : cx + (value - cx) * factor,
    );
    showHeldShape(held);
  }

  /**
   * @param {ArrayLike<number>} points x, y pairs
   * @returns {number[]} x1, y1, x2, y2 of the box around them
   */
  function boxOfPoints(points) {
    const xs = [];
    const ys = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      xs.push(points[i]);
      ys.push(points[i + 1]);
    }
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  /**
   * Ends Pencil's drawing of a stroke held still at its end, and replaces
   * the drawing pdf.js made of it with one of the straight line from its
   * first point to its last, with the same colour, thickness and opacity:
   * one step to undo, as the stroke would have been.
   *
   * @param {any} app
   * @param {HeldStroke} held
   */
  function straightenStroke(app, held) {
    const ui = uiManager(app);
    if (!ui || !app.pdfDocument) return;
    /** @type {any[]} */
    const made = [];
    for (let index = 0; index < app.pdfViewer.pagesCount; index++) {
      const layer = ui.getLayer(index);
      if (!layer) continue;
      // Its step to undo would put the stroke back (onceAdded() in draw.js).
      layer.addUndoableEditor = (/** @type {any} */ editor) => made.push(editor);
      try {
        layer.commitOrRemove();
      } finally {
        delete layer.addUndoableEditor;
      }
    }
    forgetHeldStroke(held);
    const stroke = made.at(-1);
    const data = stroke?.serialize(true);
    const view = stroke && app.pdfViewer.getPageView(stroke.pageIndex);
    if (!stroke || data?.paths?.points?.length !== 1 || view?.div !== held.page) {
      // Not what was expected: the stroke stays, with its step to undo.
      for (const editor of made) editor.parent?.addUndoableEditor(editor);
      return;
    }
    // Where the pointer went, since pdf.js leaves out points near the last,
    // or the shape, as moving on scaled it.
    const { points, shape } = held;
    const shown = shape
      ? window.PDFLionGeometry.shapeStroke(shape.kind, shape.scaled, SHAPE_POINTS_STEP)
      : [points[0], points[1], points.at(-2) ?? 0, points.at(-1) ?? 0];
    /** @type {number[]} */
    const ends = [];
    for (let i = 0; i + 1 < shown.length; i += 2) ends.push(...pdfPointIn(view, shown[i], shown[i + 1]));
    afterLines(async () => {
      const line = await buildLine(ui, stroke, data, ends);
      if (!line) {
        stroke.parent?.addUndoableEditor(stroke);
        return;
      }
      stroke.remove();
      ui.addCommands({
        cmd: () => restoreEditor(ui, line),
        undo: () => line.remove(),
        mustExec: false,
      });
      // A shape has no ends to drag.
      const pencil = app.pdfViewer.annotationEditorMode === EDITOR_INK && !erasing && !areaTool;
      if (pencil && !held.shape) pencilLine = line;
      scheduleLineEnds();
    });
  }

  /**
   * @param {any} view a page's view
   * @param {number} clientX
   * @param {number} clientY
   * @returns {number[]} where a point of the window is on the page, in PDF
   *   coordinates, also off it
   */
  function pdfPointIn(view, clientX, clientY) {
    const { div } = view;
    const { left, top } = div.getBoundingClientRect();
    return view.viewport.convertToPdfPoint(
      clientX - left - div.clientLeft,
      clientY - top - div.clientTop,
    );
  }

  /**
   * Builds a drawing of a straight line or a shape's outline, through the
   * layer's deserialize(), as the eraser builds the pieces of a cut drawing,
   * and adds it to its page with no step to undo.
   *
   * @param {any} ui
   * @param {any} like the editor whose page and look it has
   * @param {any} data its serialize(true)
   * @param {number[]} ends x1, y1, x2, y2 in PDF coordinates, or a shape's
   *   points
   * @returns {Promise<any>} the line's editor, or null
   */
  async function buildLine(ui, like, data, ends) {
    const layer = ui.getLayer(like.pageIndex);
    if (!layer) return null;
    const line = await layer.deserialize({
      annotationType: EDITOR_INK,
      color: data.color,
      thickness: data.thickness,
      opacity: data.opacity,
      paths: { points: [Float32Array.from(ends)] },
      // pdf.js replaces it with the box around the line.
      rect: data.rect,
      rotation: data.rotation,
    });
    if (line) addWithoutUndo(layer, line);
    return line ?? null;
  }

  /**
   * @param {any} editor
   * @returns {{ editor: any, data: any, ends: number[] } | null} a line's
   *   ends, in PDF coordinates, if it's a drawing of Pencil's of one stroke
   *   of two points
   */
  function lineOf(editor) {
    if (editor?.editorType !== "ink" || editor.isEmpty?.() || !editor.div || editor.div.hidden) {
      return null;
    }
    const data = editor.serialize(true);
    const strokes = data?.paths?.points;
    if (strokes?.length !== 1 || strokes[0].length !== 4) return null;
    return { editor, data, ends: [...strokes[0]] };
  }

  /**
   * Runs a step of the lines' work once the steps before it are done.
   *
   * @param {() => unknown} step
   */
  function afterLines(step) {
    linesDone = linesDone.then(step).catch((error) => {
      console.error("Couldn't change the line:", error);
    });
  }

  /**
   * @param {any} app
   * @returns {any} the line whose ends show: Pencil's last, while Pencil is
   *   on, or the select tool's only selected editor, if it's a line
   */
  function lineWithEnds(app) {
    const ui = uiManager(app);
    if (!ui || overview) return null;
    if (areaTool === "select") {
      const selected = document.querySelectorAll(`${PAGE} .annotationEditorLayer .selectedEditor`);
      return selected.length === 1 ? ui.getEditor(selected[0].id) ?? null : null;
    }
    const pencil = app.pdfViewer?.annotationEditorMode === EDITOR_INK && !erasing && !areaTool;
    if (!pencil || !pencilLine) return null;
    // Undone, erased or deleted meanwhile.
    if (ui.getEditor(pencilLine.id) !== pencilLine) pencilLine = null;
    return pencilLine;
  }

  /** @type {number | null} the frame the lines' ends show again at */
  let lineEndsFrame = null;

  /** Shows the ends of the line that has them at the next frame, or hides them. */
  function scheduleLineEnds() {
    const app = /** @type {any} */ (window).PDFViewerApplication;
    if (!app) return;
    lineEndsFrame ??= requestAnimationFrame(() => {
      lineEndsFrame = null;
      showLineEnds(app);
    });
  }

  /** @param {any} app */
  function showLineEnds(app) {
    const line = lineDrag ? null : lineOf(lineWithEnds(app));
    const layer = line?.editor.parent?.div;
    const view = line && app.pdfViewer.getPageView(line.editor.pageIndex);
    if (!line || !layer || !view?.viewport || areaDrag) {
      if (lineOverlay) lineOverlay.root.hidden = true;
      return;
    }
    const overlay = overlayIn(layer);
    if (!overlay) return;
    const { viewport } = view;
    overlay.ends.forEach((end, index) => {
      const [x, y] = viewport.convertToViewportPoint(line.ends[2 * index], line.ends[2 * index + 1]);
      end.style.left = `${(100 * x) / viewport.width}%`;
      end.style.top = `${(100 * y) / viewport.height}%`;
    });
    overlay.root.hidden = false;
  }

  /**
   * @param {Element} layer a page's editing layer
   * @returns {NonNullable<typeof lineOverlay>} what shows a line's ends and a
   *   held stroke's line, moved into the layer
   */
  function overlayIn(layer) {
    if (!lineOverlay) {
      const svgNS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 10000 10000");
      svg.setAttribute("preserveAspectRatio", "none");
      const line = document.createElementNS(svgNS, "polyline");
      line.setAttribute("vector-effect", "non-scaling-stroke");
      line.setAttribute("stroke-linecap", "round");
      line.setAttribute("stroke-linejoin", "round");
      line.setAttribute("fill", "none");
      svg.append(line);
      const preview = createElement("div", { id: "pdflionLinePreview", ariaHidden: "true", hidden: true }, svg);
      const ends = [0, 1].map(() =>
        createElement("div", { className: "pdflionLineEnd", ariaHidden: "true" }),
      );
      const root = createElement("div", { id: "pdflionLineEnds", hidden: true }, ...ends);
      lineOverlay = { root, preview, ends };
    }
    const { root, preview } = lineOverlay;
    if (root.parentElement !== layer || preview.parentElement !== layer) layer.append(preview, root);
    return lineOverlay;
  }

  /**
   * A press on a shown line's end drags it, and with Pencil on, a press on
   * the line drags the whole line, rather than drawing. The select tool
   * drags a selected line itself.
   *
   * @param {any} app
   * @param {PointerEvent} down
   * @returns {boolean} whether it's taken
   */
  function startLineDrag(app, down) {
    const ui = uiManager(app);
    const overlay = lineOverlay;
    if (!ui || !overlay || overlay.root.hidden || down.button !== 0) return false;
    if (isFingerKeptOff(app, down)) return false;
    const line = lineOf(lineWithEnds(app));
    const place = placeOf(app, down);
    if (!line || !place || place.pageIndex !== line.editor.pageIndex) return false;
    const view = app.pdfViewer.getPageView(place.pageIndex);
    const { ends } = line;
    const radius = LINE_END_RADIUS / place.scale;
    const distances = [0, 1].map((i) =>
      Math.hypot(place.point[0] - ends[2 * i], place.point[1] - ends[2 * i + 1]),
    );
    const nearest = distances[0] <= distances[1] ? 0 : 1;
    /** @type {0 | 1 | null} */
    let end = null;
    if (distances[nearest] <= radius) {
      end = nearest;
    } else {
      const reach = PICK_RADIUS / place.scale;
      const onLine = window.PDFLionGeometry.hitsStroke(ends, place.point, reach, line.data.thickness);
      if (areaTool || !onLine) return false;
    }
    down.stopPropagation();
    down.preventDefault();
    const listening = new AbortController();
    lineDrag = {
      original: line.editor,
      shown: line.editor,
      points: ends,
      next: ends,
      end,
      view,
      from: place.point,
      redrawing: false,
      listening,
    };
    const drag = lineDrag;
    overlay.root.hidden = true;
    const options = { capture: true, signal: listening.signal };
    window.addEventListener(
      "pointermove",
      (move) => {
        if (move.pointerId !== down.pointerId) return;
        move.stopPropagation();
        move.preventDefault();
        moveLine(ui, drag, move);
      },
      options,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (lift) => {
          if (/** @type {PointerEvent} */ (lift).pointerId !== down.pointerId) return;
          lift.stopPropagation();
          endLineDrag(app, drag, line.data, type === "pointercancel");
        },
        options,
      );
    }
    // Pencil's or the select tool's touches would scroll the page meanwhile.
    window.addEventListener(
      "touchmove",
      (move) => {
        if (move.cancelable) move.preventDefault();
      },
      { capture: true, passive: false, signal: listening.signal },
    );
    return true;
  }

  /**
   * Moves the dragged end, or the line, to the pointer, kept on the page,
   * and shows it so at the next frame.
   *
   * @param {any} ui
   * @param {LineDrag} drag
   * @param {PointerEvent} move
   */
  function moveLine(ui, drag, move) {
    const { view, points, from, end } = drag;
    const point = pdfPointIn(view, move.clientX, move.clientY);
    const [x1, y1, x2, y2] = view.pdfPage?.view ?? [-Infinity, -Infinity, Infinity, Infinity];
    const keep = (/** @type {number} */ x, /** @type {number} */ y) => [
      Math.min(Math.max(x, x1), x2),
      Math.min(Math.max(y, y1), y2),
    ];
    if (end === null) {
      // The whole line, as far as both its ends stay on the page.
      let [dx, dy] = [point[0] - from[0], point[1] - from[1]];
      dx = Math.min(Math.max(dx, x1 - Math.min(points[0], points[2])), x2 - Math.max(points[0], points[2]));
      dy = Math.min(Math.max(dy, y1 - Math.min(points[1], points[3])), y2 - Math.max(points[1], points[3]));
      drag.next = [points[0] + dx, points[1] + dy, points[2] + dx, points[3] + dy];
    } else {
      const next = [...points];
      [next[2 * end], next[2 * end + 1]] = keep(point[0], point[1]);
      drag.next = next;
    }
    if (drag.redrawing) return;
    drag.redrawing = true;
    requestAnimationFrame(() => {
      drag.redrawing = false;
      afterLines(() => redrawLine(ui, drag));
    });
  }

  /**
   * Shows a dragged line where it is now, as a drawing in place of the one
   * shown before, with no step to undo until the drag ends.
   *
   * @param {any} ui
   * @param {LineDrag} drag
   */
  async function redrawLine(ui, drag) {
    const { shown, next } = drag;
    const data = drag.original.serialize(true) ?? shown.serialize(true);
    if (!data) return;
    const line = await buildLine(ui, drag.original, data, next);
    if (!line) return;
    shown.remove();
    drag.shown = line;
  }

  /**
   * Ends a drag of a line or its end: once it shows where it ended, it's one
   * step to undo, which puts the line back as it was.
   *
   * @param {any} app
   * @param {LineDrag} drag
   * @param {any} data the line's serialize(true) at the start
   * @param {boolean} cancelled
   */
  function endLineDrag(app, drag, data, cancelled) {
    drag.listening.abort();
    afterLines(async () => {
      const ui = uiManager(app);
      if (lineDrag === drag) lineDrag = null;
      if (!ui) return;
      const { original } = drag;
      if (drag.shown !== original) {
        // The last move may not have shown yet.
        const moved = drag.shown.serialize(true)?.paths?.points?.[0];
        if (!cancelled && (!moved || [...moved].some((value, i) => value !== drag.next[i]))) {
          const line = await buildLine(ui, original, data, drag.next);
          if (line) {
            drag.shown.remove();
            drag.shown = line;
          }
        }
        const { shown } = drag;
        if (cancelled) {
          shown.remove();
          restoreEditor(ui, original);
        } else {
          ui.addCommands({
            cmd: () => {
              original.remove();
              restoreEditor(ui, shown);
            },
            undo: () => {
              shown.remove();
              restoreEditor(ui, original);
            },
            mustExec: false,
          });
        }
      }
      const now = drag.shown;
      if (areaTool === "select") {
        commitDrawing(ui);
        ui.toggleSelected(now);
      } else if (pencilLine === original) {
        pencilLine = now;
      }
      logAction("Annotations", drag.end === null ? "line moved" : "line end moved");
      scheduleLineEnds();
    });
  }

  /**
   * Saves by itself, for a host that keeps the document, as the web app's
   * does: a while after each change (scheduleAutosave()), and at once when
   * the page is hidden, as when the app is left, since iPadOS may end it
   * then.
   *
   * @param {any} app
   */
  function followAutosave(app) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") saveNow(app);
    });
    window.addEventListener("pagehide", () => saveNow(app));
  }

  /**
   * Tells the host where the document is shown, at most every
   * VIEW_INTERVAL: the page, the zoom, and the point at the view's top left,
   * as pdf.js's location has them, which pdf.js shows a document at again
   * from its viewer's hash. Not before pdf.js has shown the document where
   * it opens, nor in Presentation Mode, whose zoom fits the screen.
   *
   * @param {any} app
   */
  function followView(app) {
    /** @type {any} pdf.js's last location */
    let location = null;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    app.eventBus.on("updateviewarea", (/** @type {any} */ event) => {
      if (!app.isInitialViewSet || app.pdfViewer.isInPresentationMode) return;
      location = event.location;
      timer ??= setTimeout(() => {
        timer = null;
        const { pageNumber, scale, left, top } = location;
        window.pdflion.setView({ page: pageNumber, zoom: scale, left, top });
      }, VIEW_INTERVAL);
    });
  }

  /**
   * Saves a while after the last change: after AUTOSAVE_DELAY for form
   * values, annotations and inserted or rotated pages, longer for larger
   * documents, and after PAGE_CHANGES_DELAY for changes with pdf.js's page
   * tools, which saving ends the undo of, and never while pdf.js offers to
   * undo one.
   *
   * @param {any} app
   */
  function scheduleAutosave(app) {
    if (autosaveTimer !== null) clearTimeout(autosaveTimer);
    autosaveTimer = null;
    if (!edited) return;
    const delay = hasPageChanges(app)
      ? PAGE_CHANGES_DELAY
      : Math.min(
          AUTOSAVE_MAX_DELAY,
          AUTOSAVE_DELAY + Math.floor(documentSize / 10_000_000) * AUTOSAVE_DELAY_PER_10_MB,
        );
    autosaveTimer = setTimeout(() => {
      autosaveTimer = null;
      // Not in the middle of a stroke, which saving would end, nor while a
      // menu of the toolbar is open, which would close as saving disables
      // its button (updatePageButtons()), taking its focus.
      const later =
        (hasPageChanges(app) && isUndoBarShown()) || isDrawing() || textBox !== null || isMenuOpen();
      if (later) scheduleAutosave(app);
      else saveNow(app);
    }, delay);
  }

  /** @returns {boolean} whether a stroke is being drawn */
  function isDrawing() {
    return document.querySelector(DRAWING_LAYER) !== null;
  }

  /** @returns {boolean} whether pdf.js offers to undo a page change */
  function isUndoBarShown() {
    const bar = document.getElementById(UNDO_BAR);
    return !!bar && !bar.classList.contains("hidden");
  }

  /**
   * Saves the document now, if it has changes, as before its tab closes or
   * when the page is hidden. It waits for a save or a page change under way.
   *
   * @param {any} app
   * @returns {Promise<boolean>} whether the document is saved now
   */
  async function saveNow(app) {
    if (autosaveTimer !== null) clearTimeout(autosaveTimer);
    autosaveTimer = null;
    while (busy) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!edited || !app.pdfDocument) return true;
    return save(app, window.pdflion.save);
  }

  /**
   * Shares the document through the host, which shows the share sheet. It's
   * saved first, so that what's shared is what the host keeps, as it keeps
   * it. Only if that fails does the host get the document as it is here.
   *
   * @param {any} app
   * @returns {Promise<boolean>} whether it was shared
   */
  async function share(app) {
    if (!app.pdfDocument || typeof window.pdflion.share !== "function") return false;
    try {
      const saved = (await saveNow(app)) && !edited;
      return (await window.pdflion.share(saved ? null : await currentBytes(app))) === true;
    } catch (error) {
      console.error("Couldn't share the document:", error);
      return false;
    }
  }

  /**
   * Has Home's thumbnail made once the viewer has shown a page, so that it
   * doesn't hold up the first one.
   *
   * @param {any} app
   */
  function thumbnailOnceShown(app) {
    if (typeof window.pdflion.setThumbnail !== "function") return;
    const { pdfDocument } = app;
    app.eventBus.on(
      "pagerendered",
      () => {
        if (app.pdfDocument === pdfDocument) sendThumbnail(app);
      },
      { once: true },
    );
  }

  /**
   * Renders the first page for Home, as a PNG, with its form values and
   * annotations as they are, and hands it to the host, which keeps it for a
   * document with a file. A PNG too large to keep is rendered smaller.
   *
   * @param {any} app
   */
  async function sendThumbnail(app) {
    const { pdfDocument } = app;
    if (typeof window.pdflion.setThumbnail !== "function" || !pdfDocument) return;
    try {
      const page = await pdfDocument.getPage(1);
      const { width, height } = page.getViewport({ scale: 1 });
      const ratio = window.devicePixelRatio || 1;
      let scale = Math.min(
        Math.min(THUMBNAIL_BOX.width * ratio, THUMBNAIL_MAX_PIXELS) / width,
        Math.min(THUMBNAIL_BOX.height * ratio, THUMBNAIL_MAX_PIXELS) / height,
      );
      for (let attempt = 0; attempt < 3; attempt++, scale *= 0.7) {
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        // Rounded, not floored, since 612 × (180 / 612) is a hair under 180.
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({
          canvasContext: canvas.getContext("2d"),
          viewport,
          annotationMode: ANNOTATIONS_AS_THEY_ARE,
          background: "white",
        }).promise;
        /** @type {Blob | null} */
        const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
        // Another document may have come meanwhile.
        if (app.pdfDocument !== pdfDocument || !png) return;
        if (png.size <= THUMBNAIL_MAX_BYTES) {
          window.pdflion.setThumbnail(new Uint8Array(await png.arrayBuffer()));
          return;
        }
      }
    } catch (error) {
      console.warn("Couldn't make the thumbnail:", error);
    }
  }

  /**
   * Before a save that writes a new file, through extractPages(), asks
   * whether to drop what the file holds and the new one won't. That's a save
   * with page changes from pdf.js's page tools, or of a document a page
   * change made anew. Each item is asked about once per tab.
   *
   * @param {any} app
   * @returns {Promise<boolean>} whether to save
   */
  async function confirmRewrite(app) {
    const pageChanges = hasPageChanges(app);
    if (!pageChanges && !newFile) return true;
    return askToDrop(newFile === "several" || (pageChanges && fromSeveralCopies(app)));
  }

  /**
   * Asks whether to drop what the file holds and a new file of its pages
   * won't, unless the user agreed to already.
   *
   * @param {boolean} several whether the new file is made of several
   * @returns {Promise<boolean>} whether to go ahead
   */
  async function askToDrop(several) {
    const items = toDrop(await droppable, several);
    if (items.length === 0) return true;
    if (!(await pageDialog("rewrite", items))) return false;
    for (const item of items) dropAgreed.add(item);
    return true;
  }

  /**
   * @param {Set<string>} held which of DROPPABLE the file holds
   * @param {boolean} several whether the new file is made of several
   * @returns {string[]} what a new file would drop that the user hasn't
   *   agreed to lose yet
   */
  function toDrop(held, several) {
    return DROPPABLE.filter(
      (item) =>
        held.has(item) && !dropAgreed.has(item) && (several || !DROPPED_FROM_SEVERAL.has(item)),
    );
  }

  /**
   * Whether extractPages() will make the new file of several, although no
   * file was added: with typed form values, withFormValues() gives each copy
   * of a page its own copy of the document.
   *
   * @param {any} app
   * @returns {boolean}
   */
  function fromSeveralCopies({ pdfDocument, pdfThumbnailViewer }) {
    const { pageInfos } = pdfThumbnailViewer.getStructuralChanges();
    return pageInfos.length > 1 && hasFormValues(pdfDocument);
  }

  /**
   * Notes what the file holds that a new file of its pages would drop, from
   * the document shown, once it's the file as opened or saved.
   *
   * @param {any} app
   */
  function noteDroppable(app) {
    newFile = null;
    const found = findDroppable(app.pdfDocument);
    droppable = found;
    droppableHeld = new Set();
    found.then((held) => {
      if (droppable === found) droppableHeld = held;
    });
  }

  /**
   * @param {any} pdfDocument
   * @returns {Promise<Set<string>>} which of DROPPABLE the document holds
   */
  async function findDroppable(pdfDocument) {
    try {
      const { info, metadata } = await pdfDocument.getMetadata();
      /** @type {Record<string, boolean>} */
      const holds = {
        xmp: metadata !== null,
        // Its optional content groups, one for each layer.
        layers: [...(await pdfDocument.getOptionalContentConfig())].length > 0,
        // The JavaScript name tree, and the catalog's actions.
        scripts: (await pdfDocument.getJSActions()) !== null,
        // pdf.js answers with these defaults when the catalog has no entry.
        "viewer-settings":
          (await pdfDocument.getViewerPreferences()) !== null ||
          (await pdfDocument.getOpenAction()) !== null ||
          (await pdfDocument.getPageMode()) !== "UseNone" ||
          (await pdfDocument.getPageLayout()) !== "",
        // A Map, from the worker, whatever the JSDoc says.
        tagging: (await pdfDocument.getMarkInfo())?.get("Marked") === true,
        // The catalog's Lang.
        language: Boolean(info.Language),
        info: ["Title", "Author", "Subject", "Keywords"].some((key) => info[key]),
        "page-labels": (await pdfDocument.getPageLabels()) !== null,
      };
      return new Set(DROPPABLE.filter((item) => holds[item]));
    } catch (error) {
      console.warn("Couldn't read what the document holds:", error);
      return new Set();
    }
  }

  /**
   * The document as Save writes it:
   * - with page changes from pdf.js's page tools, the new file extractPages()
   *   makes of them
   * - with form data or annotations, pdf.js's saveDocument(), which adds them
   *   after the original bytes
   * - otherwise the original bytes, which is how pdf.js's own Download decides
   *
   * @param {any} app
   * @returns {Promise<Uint8Array>}
   */
  async function currentBytes(app) {
    const { pdfDocument, pdfThumbnailViewer } = app;
    if (hasPageChanges(app)) {
      const { pageInfos, copyLevels } = pdfThumbnailViewer.getStructuralChanges();
      return pdfDocument.extractPages(await withFormValues(pdfDocument, pageInfos), copyLevels);
    }
    return pdfDocument.annotationStorage.size > 0
      ? pdfDocument.saveDocument()
      : pdfDocument.getData();
  }

  /**
   * extractPages() brings along only annotations made in the viewer
   * (getNewAnnotationsMap in src/core/core_utils.js), so form values typed
   * since the last save would be lost. With any, the open document's pages
   * come from saveDocument()'s bytes, which hold them. pdf.js applies viewer
   * annotations to the open document only, so nothing is applied twice.
   *
   * @param {any} pdfDocument
   * @param {{ document: Uint8Array | null }[]} pageInfos `document: null`
   *   stands for the open document
   * @returns {Promise<object[]>}
   */
  async function withFormValues(pdfDocument, pageInfos) {
    if (!hasFormValues(pdfDocument)) return pageInfos;
    const saved = await pdfDocument.saveDocument();
    // Each gets its own copy, since posting them to the worker may detach them.
    return pageInfos.map((info) =>
      info.document === null ? { ...info, document: saved.slice() } : info,
    );
  }

  /**
   * @param {any} pdfDocument
   * @returns {boolean} whether the annotation storage holds more than
   *   annotations made in the viewer: form values
   */
  function hasFormValues(pdfDocument) {
    return [...pdfDocument.annotationStorage].some(([key]) => !key.startsWith(EDITOR_PREFIX));
  }

  /**
   * Inserts a new page after the current one, of the size that page is shown
   * at, on a background, and goes to it. From the thumbnails' header, in the
   * sidebar or the page overview, it goes after the last checked page, if
   * any. The page is added after the document's bytes, as an incremental
   * update, so everything the file holds stays as it was.
   *
   * @param {any} app
   * @param {string} background one of PAGE_BACKGROUNDS', such as "lined"
   * @param {boolean} [fromThumbnails] whether the thumbnails' header asked
   * @param {number} [after] the page to insert it after, rather than those
   * @returns {Promise<boolean>} whether the page was inserted
   */
  function insertPage(app, background, fromThumbnails = false, after = 0) {
    logAction("Insert page", after ? `${background}, after page ${after}` : background);
    return runPageChange(app, () => {
      // The page to insert after, which is also the new page's index.
      const index =
        after || ((overview || fromThumbnails) && checkedPages().at(-1)) || app.page;
      const { view, rotate } = app.pdfViewer.getPageView(index - 1).pdfPage;
      const [width, height] = [view[2] - view[0], view[3] - view[1]];
      // A page shown on its side, by its /Rotate, is as wide as it's tall.
      const size = rotate % 180 === 0 ? [width, height] : [height, width];
      return changeDocument(app, index + 1, (bytes) =>
        updateDocument(bytes, (document) => {
          const page = document.insertPage(index, size);
          drawBackground(document, page, background, size);
        }),
      );
    });
  }

  /**
   * Draws a background on a page @cantoo/pdf-lib has just made, in a
   * compressed content stream of its own. A blank page gets none.
   *
   * @param {any} document the PDFDocument
   * @param {any} page its new PDFPage
   * @param {string} background
   * @param {number[]} size the page's width and height
   */
  function drawBackground(document, page, background, [width, height]) {
    const content = window.PDFLionBackgrounds.contentStream(background, width, height);
    if (!content) return;
    const { context } = document;
    page.node.addContentStream(context.register(context.flateStream(content)));
  }

  /**
   * Turns the pages checked in the thumbnails a quarter turn, or the current
   * page if none is. It sets their /Rotate after the document's bytes, as an
   * incremental update, like insertPage(), and they stay checked.
   * View > Rotate Left and Right turn the view instead, which isn't saved.
   *
   * @param {any} app
   * @param {number} delta -90 to turn them left, 90 to turn them right
   * @returns {Promise<boolean>} whether the pages turned
   */
  function rotatePages(app, delta) {
    return runPageChange(app, () => {
      const checked = checkedPages();
      const pages = checked.length > 0 ? checked : [app.page];
      logAction("Rotate pages", `${delta}°, ${pages.length} pages`);
      const change = (/** @type {Uint8Array} */ bytes) =>
        updateDocument(bytes, (document, { degrees }) => {
          for (const number of pages) {
            const page = document.getPage(number - 1);
            const angle = rightAngle(rightAngle(page.getRotation().angle) + delta);
            page.setRotation(degrees(angle));
          }
        });
      return changeDocument(app, app.page, change, { selection: checked });
    });
  }

  /**
   * @param {number} angle a page's /Rotate, in degrees
   * @returns {number} the angle pdf.js turns the page by: 0, 90, 180 or 270,
   *   and 0 for an angle that isn't a quarter turn (`get rotate()` in
   *   src/core/document.js)
   */
  function rightAngle(angle) {
    return angle % 90 === 0 ? ((angle % 360) + 360) % 360 : 0;
  }

  /**
   * @param {any} app
   * @returns {any[]} the images pdf.js has selected, but not signatures
   */
  function selectedImages(app) {
    const ui = uiManager(app);
    if (!ui?.hasSelection || !isToolMode(app.pdfViewer?.annotationEditorMode)) return [];
    return [...document.querySelectorAll(".stampEditor.selectedEditor")]
      .map((div) => ui.getEditor(div.id))
      .filter((editor) => editor?.isSelected && editor.editorType === "stamp");
  }

  /**
   * Sends the selected images to the back: each goes first in its page's
   * /Annots, under every other annotation, which pdf.js draws, prints and
   * saves in that order. pdf.js adds new annotations after the file's, so an
   * image added or moved onto drawings the file already had covers them
   * otherwise, with no tool on and in the file. It's an incremental update
   * after the bytes Save would write, as a text box is saved, and the view
   * stays as it was.
   *
   * pdf.js saves a moved image of the file under its own reference, which
   * finds it, and writes a new one without a name, so that it's found by
   * its page and rect, the last of them, as new ones go last. After pdf.js's
   * page tools moved pages, the references are a new file's, so all go by
   * their rect.
   *
   * @param {any} app
   * @returns {Promise<boolean>} whether the document changed
   */
  async function sendImagesToBack(app) {
    const images = selectedImages(app);
    if (images.length === 0) return false;
    const byReference = !hasPageChanges(app);
    const targets = images.map((editor) => ({
      pageIndex: editor.pageIndex,
      rect: [...editor.getPDFRect()],
      ref: byReference ? referenceOf(editor.annotationElementId) : null,
    }));
    logAction("Send to back", `${targets.length} images`);
    const thaw = freezeView(app);
    try {
      return await runPageChange(app, () =>
        changeDocument(
          app,
          app.page,
          (bytes) =>
            updateDocument(bytes, (document, lib) => {
              if (imagesToBack(document, lib, targets) === 0) throw new Error("No image found");
            }),
          { bookmark: app.pdfViewer._location?.pdfOpenParams?.replace(/^#/, "") },
        ),
      );
    } finally {
      void thaw();
    }
  }

  /**
   * @param {unknown} id an annotation's id in pdf.js, such as `12R`, or
   *   `12R3` for generation 3 (`Ref.toString()` in src/core/primitives.js)
   * @returns {[number, number] | null} its object and generation numbers
   */
  function referenceOf(id) {
    const match = typeof id === "string" ? /^(\d+)R(\d*)$/.exec(id) : null;
    return match ? [Number(match[1]), Number(match[2] || 0)] : null;
  }

  /**
   * Moves images to the front of their pages' /Annots, in the order given.
   *
   * @param {any} document the PDFDocument
   * @param {any} lib @cantoo/pdf-lib
   * @param {{ pageIndex: number, rect: number[], ref: [number, number] | null }[]} targets
   * @returns {number} how many were found
   */
  function imagesToBack(document, lib, targets) {
    const { context } = document;
    const { PDFDict, PDFName, PDFRef } = lib;
    /** @param {any} entry @param {number[]} rect */
    const isImageAt = (entry, rect) => {
      const dict = context.lookup(entry);
      if (!(dict instanceof PDFDict) || dict.get(PDFName.of("Subtype"))?.toString() !== "/Stamp") return false;
      const box = context.lookup(dict.get(PDFName.of("Rect")));
      const values = box?.asArray?.().map((/** @type {any} */ value) => context.lookup(value)?.asNumber?.());
      return values?.length === 4 && values.every((value, i) => Math.abs(value - rect[i]) < 0.5);
    };
    /** @type {Map<number, any[]>} each page's entries to move */
    const moving = new Map();
    for (const { pageIndex, rect, ref } of targets) {
      if (pageIndex < 0 || pageIndex >= document.getPageCount()) continue;
      const annots = document.getPage(pageIndex).node.Annots();
      if (!annots) continue;
      const entries = moving.get(pageIndex) ?? [];
      for (let i = annots.size() - 1; i >= 0; i--) {
        const entry = annots.get(i);
        const found = ref
          ? entry instanceof PDFRef && entry.objectNumber === ref[0] && entry.generationNumber === ref[1]
          : isImageAt(entry, rect);
        if (found && !entries.includes(entry)) {
          entries.push(entry);
          break;
        }
      }
      moving.set(pageIndex, entries);
    }
    let count = 0;
    for (const [pageIndex, entries] of moving) {
      const annots = document.getPage(pageIndex).node.Annots();
      for (const entry of entries) annots.remove(annots.indexOf(entry));
      entries.forEach((entry, i) => annots.insert(i, entry));
      count += entries.length;
    }
    return count;
  }

  /**
   * Recognises the text of scanned pages, and adds it to them as invisible
   * text, which Find, selecting and copying then reach: the pages selected in
   * the thumbnails, while they show, or else every page, of which those without any text
   * already. Each is rendered at OCR_DPI, and Tesseract.js reads it in a
   * worker, in the language chosen, or in the user's and English. The
   * text goes into the pages' content as an incremental update, as Insert
   * Page does (textlayer.js writes it), so the document keeps the rest.
   *
   * A bar at the bottom shows how far it is, with Cancel, which drops what
   * was recognised.
   *
   * @param {any} app
   * @param {string} choice OCR_AUTOMATIC, or one of OCR_LANGUAGES' codes
   * @param {boolean} [fromThumbnails] whether the thumbnails' menu asked,
   *   rather than a menu that takes the pages selected only while the
   *   thumbnails show them
   * @returns {Promise<boolean>} whether text was added
   */
  function recognizeText(app, choice, fromThumbnails = false) {
    logAction("Recognize text", choice);
    rememberOcrLanguage(choice);
    const languages = choice === OCR_AUTOMATIC ? automaticLanguages() : [choice];
    return runPageChange(app, async () => {
      const { pdfDocument } = app;
      const checked = fromThumbnails || thumbnailsShown(app) ? checkedPages() : [];
      const numbers =
        checked.length > 0 ? checked : Array.from({ length: app.pdfViewer.pagesCount }, (_, i) => i + 1);
      const order = pageOrder(app);
      const run = startRecognition(app);
      try {
        let found;
        try {
          found = await recognizePages(app, numbers, languages, run);
          // pdf.js's page tools may have moved pages meanwhile.
          if (app.pdfDocument !== pdfDocument || pageOrder(app) !== order) throw new Error("The pages changed");
        } catch (error) {
          if (run.cancelled) {
            logAction("Recognize text", "cancelled");
            return false;
          }
          console.error("Couldn't recognise the text:", error);
          run.close();
          await pageDialog("ocr-failed");
          return false;
        }
        const { pages, withoutText } = found;
        logAction("Recognize text", `${withoutText} of ${numbers.length} pages without text, text on ${pages.length}`);
        if (withoutText === 0 || pages.length === 0) {
          run.close();
          await pageDialog(withoutText === 0 ? "ocr-has-text" : "ocr-no-text");
          return false;
        }
        // Too late to cancel.
        run.show(t("recognizingTextSaving"), 1, false);
        const changed = await changeDocument(
          app,
          app.page,
          (bytes) => updateDocument(bytes, (document, lib) => addTextLayers(document, lib, pages)),
          { selection: checked, bookmark: app.pdfViewer._location?.pdfOpenParams?.replace(/^#/, "") },
        );
        if (changed) announce(t("textRecognized"));
        return changed;
      } finally {
        run.close();
      }
    });
  }

  /**
   * @param {any} app
   * @returns {string} the order of the pages pdf.js's page tools show, which
   *   changes as they move, copy or delete pages
   */
  function pageOrder(app) {
    return `${app.pdfViewer.pagesCount}:${app.pdfDocument?.pagesMapper?.getMapping?.() ?? ""}`;
  }

  /**
   * @typedef {object} Recognition
   * @property {boolean} cancelled whether Cancel was pressed
   * @property {Promise<never>} whenCancelled rejects once it is
   * @property {any} worker Tesseract.js's, once made
   * @property {((message: any) => void) | null} progress what the worker says,
   *   such as how far it read the page
   * @property {(text: string, share: number | null, cancellable?: boolean) => void} show
   *   what it's doing, how much of it is done, or null for unknown, and
   *   whether Cancel shows
   * @property {() => void} close ends it, and removes the bar
   */

  /**
   * Shows the bar text recognition reports on, with Cancel.
   *
   * @param {any} app
   * @returns {Recognition}
   */
  function startRecognition(app) {
    /** @type {(reason: Error) => void} */
    let cancel = () => {};
    /** @type {Promise<never>} */
    const whenCancelled = new Promise((_, reject) => {
      cancel = reject;
    });
    whenCancelled.catch(() => {});
    const text = createElement("span", { textContent: t("recognizingTextLoading") });
    const progress = createElement("progress", { max: 1 });
    progress.removeAttribute("value");
    const cancelButton = createElement("button", { type: "button", textContent: t("cancel") });
    const bar = createElement("div", { id: "pdflionRecognition" }, text, progress, cancelButton);
    bar.setAttribute("role", "status");
    /** @type {Recognition} */
    const run = {
      cancelled: false,
      whenCancelled,
      worker: null,
      progress: null,
      show(label, share, cancellable = true) {
        text.textContent = label;
        cancelButton.hidden = !cancellable;
        if (share === null) progress.removeAttribute("value");
        else progress.value = Math.min(Math.max(share, 0), 1);
      },
      close() {
        bar.remove();
        const { worker } = run;
        run.worker = null;
        // Ends the recognition under way, if any.
        worker?.terminate().catch(() => {});
      },
    };
    cancelButton.addEventListener("click", () => {
      run.cancelled = true;
      cancel(new Error("Cancelled"));
      run.close();
    });
    (document.getElementById("outerContainer") ?? document.body).append(bar);
    announce(t("recognizingTextLoading"));
    return run;
  }

  /**
   * @typedef {object} RecognizedPage
   * @property {number} number the page's, as pdf.js shows it
   * @property {any[]} lines textlayer.js's lines of the words found
   * @property {any} viewport the one the page was rendered with, which takes
   *   the image's pixels back to the page's coordinates
   */

  /**
   * Finds which of the pages have no text, and recognises theirs.
   *
   * @param {any} app
   * @param {number[]} numbers the pages', as pdf.js shows them
   * @param {string[]} languages Tesseract's, the likeliest first
   * @param {Recognition} run
   * @returns {Promise<{ pages: RecognizedPage[], withoutText: number }>}
   *   the pages it found text on, and how many had none before
   */
  async function recognizePages(app, numbers, languages, run) {
    const { pdfDocument } = app;
    /** @type {<T>(promise: Promise<T>) => Promise<T>} */
    const unlessCancelled = (promise) => Promise.race([promise, run.whenCancelled]);
    const TextLayer = await unlessCancelled(loadScript(TEXT_LAYER_URL, "PDFLionTextLayer"));
    const scanned = [];
    for (const number of numbers) {
      // pdf.js maps the page number it shows to the document's.
      const page = await unlessCancelled(pdfDocument.getPage(number));
      if (!TextLayer.hasText(await unlessCancelled(page.getTextContent()))) scanned.push({ number, page });
    }
    /** @type {RecognizedPage[]} */
    const pages = [];
    if (scanned.length === 0) return { pages, withoutText: 0 };
    const Tesseract = await unlessCancelled(loadScript(`${OCR_URL}tesseract.min.js`, "Tesseract"));
    run.worker = await unlessCancelled(
      Tesseract.createWorker(languages.join("+"), Tesseract.OEM.LSTM_ONLY, {
        // PDFLion's own copies, never a CDN's.
        workerPath: `${OCR_URL}worker.min.js`,
        corePath: `${OCR_URL}tesseract-core-simd-lstm.wasm.js`,
        langPath: OCR_URL,
        // A worker from its URL, rather than from a blob: URL that imports it.
        workerBlobURL: false,
        // The models come from the app's own files, which the web app's
        // service worker keeps, rather than Tesseract.js's IndexedDB cache.
        cacheMethod: "none",
        gzip: true,
        logger: (/** @type {any} */ message) => run.progress?.(message),
      }),
    );
    for (const [index, { number, page }] of scanned.entries()) {
      const label = t("recognizingTextPage", { page: index + 1, pages: scanned.length });
      run.show(label, index / scanned.length);
      run.progress = (message) => {
        if (message?.status === "recognizing text" && Number.isFinite(message.progress)) {
          run.show(label, (index + message.progress) / scanned.length);
        }
      };
      const { canvas, viewport } = await unlessCancelled(pageImage(page));
      const { data } = await unlessCancelled(run.worker.recognize(canvas, {}, { text: false, blocks: true }));
      // Frees the image at once, which WebKit counts against the page.
      canvas.width = canvas.height = 0;
      const lines = TextLayer.linesOf(data?.blocks);
      if (lines.length > 0) pages.push({ number, lines, viewport });
    }
    run.progress = null;
    return { pages, withoutText: scanned.length };
  }

  /**
   * @returns {string[]} what Automatic reads in: the user's first languages
   *   text recognition has, as navigator.languages names them, then English.
   *   Each more language makes it slower, and surer of the wrong language.
   */
  function automaticLanguages() {
    const codes = (navigator.languages ?? []).map((tag) => {
      const primary = tag.toLowerCase().split("-")[0];
      return OCR_LANGUAGES.find(([, tags]) => tags.includes(primary))?.[0];
    });
    const preferred = [...new Set(codes)].filter((code) => !!code && code !== "eng");
    return [...preferred.slice(0, OCR_AUTOMATIC_MOST), "eng"];
  }

  /**
   * @returns {{ code: string, name: string }[]} the languages, named in the
   *   language of PDFLion's texts, sorted by name, as Edit > Recognise Text
   *   lists them (ocrLanguageNames() in src/shared/ocr.js)
   */
  function ocrLanguageNames() {
    const names = new Intl.DisplayNames([t.locale], { type: "language" });
    return OCR_LANGUAGES.map(([code, tags]) => {
      const name = names.of(tags[0]) ?? code;
      return { code, name: name[0].toLocaleUpperCase(t.locale) + name.slice(1) };
    }).sort((a, b) => a.name.localeCompare(b.name, t.locale));
  }

  /** @returns {string} the choice text recognition last read in, which the ⋮ menu marks */
  function lastOcrLanguage() {
    try {
      const choice = localStorage.getItem(OCR_LANGUAGE_KEY);
      return OCR_LANGUAGES.some(([code]) => code === choice) ? /** @type {string} */ (choice) : OCR_AUTOMATIC;
    } catch {
      return OCR_AUTOMATIC;
    }
  }

  /** @param {string} choice */
  function rememberOcrLanguage(choice) {
    try {
      localStorage.setItem(OCR_LANGUAGE_KEY, choice);
    } catch {
      // Storage may be off, and it's only a mark.
    }
  }

  /**
   * Renders a page as scanners scan text, without its annotations, to
   * recognise its text.
   *
   * @param {any} page pdf.js's
   * @returns {Promise<{ canvas: HTMLCanvasElement, viewport: any }>}
   */
  async function pageImage(page) {
    const { width, height } = page.getViewport({ scale: 1 });
    const scale = Math.min(OCR_DPI / 72, OCR_MAX_SIDE / Math.max(width, height, 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    await page.render({
      canvasContext: canvas.getContext("2d"),
      viewport,
      annotationMode: ANNOTATIONS_DISABLED,
      background: "white",
    }).promise;
    return { canvas, viewport };
  }

  /**
   * Adds the text recognised to its pages, invisible, in the standard font
   * Helvetica, whose characters are WinAnsi's: any other becomes "?", as in
   * text boxes. Each page's own content is wrapped in q and Q first
   * (@cantoo/pdf-lib's normalize()), so that it starts from the page's own
   * coordinates.
   *
   * @param {any} document the PDFDocument
   * @param {any} lib @cantoo/pdf-lib
   * @param {RecognizedPage[]} pages
   */
  async function addTextLayers(document, lib, pages) {
    const TextLayer = window.PDFLionTextLayer;
    const font = await document.embedFont(lib.StandardFonts.Helvetica);
    const drawable = new Set(font.getCharacterSet());
    const shown = (/** @type {string} */ value) =>
      [...value].map((c) => (drawable.has(c.codePointAt(0) ?? 0) ? c : "?")).join("");
    const { context } = document;
    for (const { number, lines, viewport } of pages) {
      const { node } = document.getPage(number - 1);
      const name = node.newFontDictionary("PLOCR", font.ref);
      const content = TextLayer.contentStream(lines, {
        toPdf: (/** @type {number} */ x, /** @type {number} */ y) => viewport.convertToPdfPoint(x, y),
        encode: (/** @type {string} */ value) => font.encodeText(shown(value)).toString(),
        measure: (/** @type {string} */ value) => font.widthOfTextAtSize(shown(value), 1),
        font: name.asString(),
      });
      if (content) node.addContentStream(context.register(context.flateStream(content)));
    }
  }

  /**
   * Runs a page change, unless a save or another page change is under way,
   * or the document's pages may not change.
   *
   * @param {any} app
   * @param {() => Promise<boolean>} change
   * @returns {Promise<boolean>} whether the document changed
   */
  async function runPageChange(app, change) {
    if (busy || !app.pdfDocument) return false;
    busy = true;
    updatePageButtons(app);
    try {
      return (await confirmPageChange(app)) && (await change());
    } finally {
      busy = false;
      updatePageButtons(app);
    }
  }

  /**
   * pdf.js's Add file, and files dropped on the thumbnails, add their pages
   * through app.onSaveAndLoad(): extractPages() makes one file of the document
   * and the added files, which then replaces the document. PDFLion's own goes
   * the way of its other page changes instead:
   * - form values typed since the last save come along
   * - it doesn't run during a save or another page change
   * - a locked document says why it can't, and a signed one asks first
   * - the result counts as edited until it's saved
   * - if it has no more pages than before, or pdf.js can't show it, the
   *   document stays as it was and the user hears so
   *
   * pdf.js binds onSaveAndLoad() to its event as the viewer initialises, so
   * this must run before.
   *
   * @param {any} app
   */
  function addFilesAsPageChanges(app) {
    /** @param {{ data: { pageInfos: any[], copyLevels: Int32Array | null } }} event */
    app.onSaveAndLoad = ({ data }) => addPages(app, data);
  }

  /**
   * @param {any} app
   * @param {{ pageInfos: any[], copyLevels: Int32Array | null }} changes the
   *   document's pages, as getStructuralChanges() gives them, then those of
   *   each added file, with the index of the page to insert them after
   * @returns {Promise<boolean>} whether pages were added
   */
  async function addPages(app, { pageInfos, copyLevels }) {
    logAction("Add pages", "from files or copies");
    let added = false;
    if (!busy && app.pdfDocument) {
      busy = true;
      updatePageButtons(app);
      try {
        if (await confirmPageChange(app, "several")) {
          const { pdfDocument } = app;
          const insertAfter =
            pageInfos.find((info) => Number.isInteger(info.insertAfter))?.insertAfter ?? -1;
          // Shows the first added page, which pdf.js also goes to once the
          // pages have loaded.
          added = await changeDocument(
            app,
            insertAfter + 2,
            async () =>
              pdfDocument.extractPages(await withFormValues(pdfDocument, pageInfos), copyLevels),
            { minPages: app.pdfViewer.pagesCount + 1 },
          );
          // The new document has dropped what a new file of several does.
          if (added) newFile = "several";
        }
      } finally {
        busy = false;
        updatePageButtons(app);
      }
    }
    // pdf.js waits for the new document until it's told otherwise, as its
    // waiting bar's close button does.
    if (!added) document.getElementById("viewsManagerStatusWaitingCloseButton")?.click();
    return added;
  }

  /**
   * Changes a document with @cantoo/pdf-lib, as an incremental update: the
   * change goes after its bytes, which stay as they were.
   *
   * @param {Uint8Array} bytes
   * @param {(document: any, lib: any) => unknown} change given a PDFDocument,
   *   and @cantoo/pdf-lib itself
   * @returns {Promise<Uint8Array>} the changed document
   */
  async function updateDocument(bytes, change) {
    const lib = await loadPdfLib();
    // updateMetadata: false keeps the Info dictionary as it is, rather than
    // stamp pdf-lib as its producer.
    const document = await lib.PDFDocument.load(bytes, {
      forIncrementalUpdate: true,
      updateMetadata: false,
    });
    await change(document, lib);
    return document.save();
  }

  /**
   * Changes the document, starting from the bytes Save would write, then
   * shows the result. If the change fails, or pdf.js can't show the result, or
   * it has fewer than `minPages` pages, the user hears so and the document
   * stays as it was.
   *
   * @param {any} app
   * @param {number} page the page to show afterwards
   * @param {(bytes: Uint8Array) => Promise<Uint8Array | null>} change
   * @param {{ minPages?: number, selection?: number[] }} [options]
   *   selection: the pages to check in the thumbnails afterwards
   * @returns {Promise<boolean>} whether the document changed
   */
  async function changeDocument(app, page, change, { minPages = 1, selection = [], bookmark = null } = {}) {
    const wasEdited = edited;
    // A failed open() forgets them.
    const { url, _docFilename: filename, page: pageBefore } = app;
    // The bytes bring pages moved, copied or deleted along, as a new file.
    const rewrite = hasPageChanges(app) ? (fromSeveralCopies(app) ? "several" : "one") : null;
    const bytes = await currentBytes(app);
    let changed;
    try {
      changed = await change(bytes);
      // extractPages() answers null when it fails.
      if (!changed) throw new Error("No changed document");
    } catch (error) {
      console.error("Couldn't change the document:", error);
      await pageDialog("failed");
      return false;
    }
    try {
      await reopen(app, changed, { page, url, filename, selection, bookmark });
      const { numPages } = app.pdfDocument;
      if (numPages < minPages) throw new Error(`The changed document has ${numPages} pages`);
      logAction("Page change", `done, ${numPages} pages`);
      return true;
    } catch (error) {
      // Back to the bytes it had, which hold every change made so far.
      console.error("Couldn't open the changed document:", error);
      const restored = { page: pageBefore, url, filename, edited: wasEdited, selection };
      await reopen(app, bytes, restored).catch(() => {});
      await pageDialog("failed");
      return false;
    } finally {
      // Either way, the document shown is now that new file, which Save asks about.
      if (rewrite && newFile !== "several") newFile = rewrite;
    }
  }

  /**
   * Replaces the document with new bytes in the same tab, as pdf.js's own
   * onSaveAndLoad() does, and keeps the view: the zoom, the rotation, the
   * scroll and spread modes, and the sidebar or the page overview, at `page`.
   * The document keeps its URL and file name, and counts as edited until it's
   * saved. pdf.js forgets which thumbnails were checked, so `selection` names
   * the pages to check again.
   *
   * @param {any} app
   * @param {Uint8Array} bytes
   * @param {{ page: number, url: string, filename: string, edited?: boolean,
   *   selection?: number[] }} options
   */
  async function reopen(
    app,
    bytes,
    { page, url, filename, edited: isEdited = true, selection = [], bookmark = null },
  ) {
    const { eventBus, pdfViewer, viewsManager } = app;
    const { currentScaleValue, pagesRotation, scrollMode, spreadMode } = pdfViewer;
    // pdf.js opens a document with no tool on.
    const tool = currentTool(app);
    // The thumbnails while the overview is open. It stays open, since
    // followOverview() ignores pdf.js switching views while the document loads.
    const sidebarView = viewsManager?.visibleView ?? SIDEBAR_NONE;
    // The changed document has the same fingerprint, so pdf.js would show it
    // where its browser history and its view history left the old one, rather
    // than at initialBookmark. load() reads the option before documentinit.
    const options = window.PDFViewerApplicationOptions;
    const viewOnLoad = options.get("viewOnLoad");
    options.set("viewOnLoad", VIEW_ON_LOAD_INITIAL);
    reopening = true;
    try {
      // showDocumentUrl() needs the metadata, which comes last.
      const shown = Promise.all([
        nextEvent(eventBus, "documentloaded"),
        nextEvent(eventBus, "documentinit"),
        nextEvent(eventBus, "metadataloaded"),
      ]);
      // setInitialView() shows these, and applies them again once every page
      // has loaded.
      app.initialBookmark = bookmark ?? `page=${page}&zoom=${zoomParameter(currentScaleValue)}`;
      app.initialRotation = pagesRotation;
      await app.open({ data: bytes, filename });
      documentSize = bytes.length;
      // open() resolves once pdf.js has the document, before it reads its
      // pages. pagesPromise rejects if it can't set them up, and then no
      // event comes. The page to show must load too.
      await Promise.all([shown, pdfViewer.pagesPromise, app.pdfDocument.getPage(page)]);
      restoreTool(app, tool);
      pdfViewer.scrollMode = scrollMode;
      pdfViewer.spreadMode = spreadMode;
      // The overview may have opened meanwhile, which needs the thumbnails.
      const view = overview ? SIDEBAR_THUMBS : sidebarView;
      if (view) viewsManager.switchView(view, /* forceOpen = */ true);
      else viewsManager?.close();
      // pdf.js would drag pages to where the old document's thumbnails were.
      if (view === SIDEBAR_THUMBS) relayoutThumbnails(app);
      for (const number of selection) checkThumbnail(number);
      // open() with data forgets the URL, which save() compares against.
      showDocumentUrl(app, url);
    } finally {
      options.set("viewOnLoad", viewOnLoad);
      reopening = false;
    }
    reopenedEdited = isEdited;
    updateEdited(app);
  }

  /**
   * Shows the pages in view as they are now, over the viewer, so that
   * reopen() doesn't show them blank and drawn again: a copy of each, with
   * its canvases drawn from the page's, and an open text box as typed, without
   * its frame, handles and bar.
   *
   * @param {any} app
   * @returns {() => Promise<void>} removes the copy once the pages it shows
   *   have rendered again, or after FROZEN_VIEW_WAIT
   */
  function freezeView(app) {
    const container = document.getElementById("viewerContainer");
    const viewer = document.getElementById("viewer");
    if (!container || !viewer) return async () => {};
    const bounds = container.getBoundingClientRect();
    const frozen = createElement("div", { id: "pdflionFrozenView", className: "pdfViewer", inert: true });
    frozen.setAttribute("aria-hidden", "true");
    // pdf.js sizes the pages and their layers by #viewer's --scale-factor.
    for (const name of Array.from(viewer.style)) {
      if (name.startsWith("--")) frozen.style.setProperty(name, viewer.style.getPropertyValue(name));
    }
    /** @type {number[]} */
    const pages = [];
    for (const page of viewer.querySelectorAll(".page[data-page-number]")) {
      const rect = page.getBoundingClientRect();
      const inView =
        rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right;
      if (!inView) continue;
      pages.push(Number(/** @type {HTMLElement} */ (page).dataset.pageNumber));
      const copy = /** @type {HTMLElement} */ (page.cloneNode(true));
      const canvases = page.querySelectorAll("canvas");
      copy.querySelectorAll("canvas").forEach((canvas, i) => {
        try {
          canvas.getContext("2d")?.drawImage(canvases[i], 0, 0);
        } catch {
          // A canvas pdf.js hasn't drawn yet stays blank.
        }
      });
      // So that nothing finds the copy for the page.
      copy.removeAttribute("data-page-number");
      for (const element of copy.querySelectorAll("[id]")) element.removeAttribute("id");
      for (const box of copy.querySelectorAll(".pdflionTextBox")) {
        for (const child of Array.from(box.children)) {
          if (!child.classList.contains("pdflionTextContent")) child.remove();
        }
        box.querySelector(".pdflionTextContent")?.removeAttribute("contenteditable");
      }
      setStyles(copy, {
        position: "absolute",
        margin: "0",
        left: `${rect.left - bounds.left}px`,
        top: `${rect.top - bounds.top}px`,
      });
      frozen.append(copy);
    }
    setStyles(frozen, {
      left: `${bounds.left}px`,
      top: `${bounds.top}px`,
      width: `${bounds.width}px`,
      height: `${bounds.height}px`,
    });
    container.append(frozen);
    // A transformed ancestor would place it in its own box instead.
    const placed = frozen.getBoundingClientRect();
    if (placed.left !== bounds.left || placed.top !== bounds.top) {
      setStyles(frozen, {
        left: `${2 * bounds.left - placed.left}px`,
        top: `${2 * bounds.top - placed.top}px`,
      });
    }
    return async () => {
      const until = performance.now() + FROZEN_VIEW_WAIT;
      const rendered = () =>
        pages.every((number) => app.pdfViewer.getPageView(number - 1)?.renderingState === RENDERING_FINISHED);
      // Timers rather than frames, which a hidden page doesn't get.
      while (!rendered() && performance.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      frozen.remove();
    };
  }

  /**
   * @param {string} url `/doc/<token>/<name>`
   * @returns {string} the document's file name
   */
  function documentName(url) {
    return decodeURIComponent(url.slice(url.lastIndexOf("/") + 1));
  }

  /**
   * @param {string} scaleValue `pdfViewer.currentScaleValue`: a scale, such as
   *   "1.25", or a named zoom, such as "page-fit"
   * @returns {string} the `zoom` of a pdf.js hash: a percentage, or the name
   */
  function zoomParameter(scaleValue) {
    const scale = Number(scaleValue);
    return Number.isFinite(scale) && scale > 0 ? String(scale * 100) : scaleValue;
  }

  /**
   * Turns a tool on again as it was: pdf.js's own, or the eraser, the select
   * or the screenshot tool, in its ink mode, after reopen(), or once a pasted
   * image is let go (returnTool). Not Stamp mode, which has no button.
   *
   * @param {any} app
   * @param {Tool} tool
   */
  function restoreTool(app, { mode, area, erasing: wasErasing }) {
    if (!isToolMode(mode) || mode === EDITOR_STAMP) return;
    if (!uiManager(app) || app.pdfViewer.annotationEditorMode === EDITOR_DISABLE) return;
    const inInk = app.pdfViewer.annotationEditorMode === EDITOR_INK;
    // After reopen(), pdf.js's switch to none may not have come yet, which
    // would end them, and they'd show on in none.
    if (!inInk) {
      stopAreaTool(app);
      stopErasing(app);
    }
    if (area) {
      startAreaTool(app, area);
    } else if (wasErasing) {
      startErasing(app);
    } else if (inInk && mode === EDITOR_INK) {
      stopAreaTool(app, EDITOR_INK);
      stopErasing(app, EDITOR_INK);
    } else if (app.pdfViewer.annotationEditorMode !== mode) {
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode });
    }
  }

  /**
   * @param {any} app
   * @returns {Tool} the tool that's on now
   */
  function currentTool(app) {
    return { mode: app.pdfViewer?.annotationEditorMode ?? EDITOR_NONE, area: areaTool, erasing };
  }

  /**
   * @param {any} app
   * @param {number} mode an `AnnotationEditorType`
   * @returns {Promise<void>} once pdf.js has switched to the mode, rather than
   *   at the next switch, which may be to another, or after MODE_WAIT
   */
  function modeChanged(app, mode) {
    return new Promise((resolve) => {
      const listening = new AbortController();
      const done = () => {
        listening.abort();
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, MODE_WAIT);
      app.eventBus.on(
        "annotationeditormodechanged",
        (/** @type {{ mode: number }} */ event) => {
          if (event.mode === mode) done();
        },
        { signal: listening.signal },
      );
    });
  }

  /**
   * @param {any} eventBus
   * @param {string} name
   * @returns {Promise<void>} settles when pdf.js next dispatches `name`
   */
  function nextEvent(eventBus, name) {
    return new Promise((resolve) => eventBus.on(name, () => resolve(), { once: true }));
  }

  /**
   * Whether the document's pages may change. A locked document says why it
   * can't. A signed document asks first, once. With autosave, a change with
   * pdf.js's page tools also asks first what saving it drops, since it saves
   * without asking (see confirmRewrite()).
   *
   * @param {any} app
   * @param {Rewrite} [rewrite] for a change with pdf.js's page tools, whose
   *   saving writes a new file
   * @returns {Promise<boolean>}
   */
  async function confirmPageChange(app, rewrite = null) {
    const { info } = await app.pdfDocument.getMetadata();
    const reason = lockReason(app.pdfDocument, info);
    if (reason) {
      await pageDialog(reason);
      return false;
    }
    if (info.IsSignaturesPresent && !signedChangesAllowed) {
      if (!(await pageDialog("signed"))) return false;
      signedChangesAllowed = true;
    }
    return !autosaves || !rewrite || askToDrop(rewrite === "several");
  }

  /**
   * @typedef {"one" | "several" | null} Rewrite the new file a change with
   *   pdf.js's page tools makes when it's saved: of the document alone, as
   *   for moving, copying and deleting pages, or of several, as for Add file
   */

  /**
   * Documents with a password (even an owner password only, which opens
   * without asking) and pure XFA forms are locked against page changes.
   * @cantoo/pdf-lib's increments to encrypted files aren't reliable, and pdf.js
   * draws pure XFA forms from their XML, not from pages.
   *
   * @param {any} pdfDocument
   * @param {any} info from getMetadata()
   * @returns {"locked-encrypted" | "locked-xfa" | null}
   */
  function lockReason(pdfDocument, info) {
    if (info.EncryptFilterName) return "locked-encrypted";
    if (pdfDocument.isPureXfa) return "locked-xfa";
    return null;
  }

  /**
   * Finds out whether the document is locked, which `pdflionPagesLocked` on
   * #outerContainer shows (see overrides.css), and whether it's signed.
   *
   * @param {any} app
   */
  async function checkLocked(app) {
    const { pdfDocument } = app;
    locked = true;
    updatePageButtons(app);
    try {
      const { info } = await pdfDocument.getMetadata();
      if (app.pdfDocument !== pdfDocument) return;
      locked = lockReason(pdfDocument, info) !== null;
      signed = Boolean(info.IsSignaturesPresent);
    } catch (error) {
      console.warn("Couldn't read the document's metadata:", error);
    }
    document.getElementById("outerContainer")?.classList.toggle("pdflionPagesLocked", locked);
    updatePageButtons(app);
  }

  /**
   * Keeps pdf.js's page tools from changing the pages of a locked document,
   * and asks before the first page change of a signed one: dragging pages,
   * Copy, Cut and Delete from the Manage menu or the keyboard, Add file, and
   * files dropped on the thumbnails. Capturing on window comes before pdf.js's
   * own listeners. A click on a thumbnail still goes to its page.
   *
   * A locked document's page tools are hidden, and its thumbnails take
   * neither drags nor files. A signed document's change waits for the user's
   * answer, and then goes ahead or is dropped. A drag can't be repeated, so
   * once the user agrees, the next drag moves pages.
   *
   * @param {any} app
   */
  function guardPageTools(app) {
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || !targetIn(event, THUMBNAIL_IMAGE)) return;
        if (!locked && !mustAsk("one")) return;
        // pdf.js would get ready to drag the page.
        event.stopPropagation();
        if (!locked) askOnceDragged(app, event);
      },
      true,
    );
    window.addEventListener(
      "dragenter",
      (event) => {
        // pdf.js would take files dropped on the thumbnails. PDFs dropped
        // there then open as tabs, as anywhere else (preload.cjs).
        if (locked && targetIn(event, THUMBNAILS)) event.stopPropagation();
      },
      true,
    );
    window.addEventListener(
      "drop",
      (event) => {
        const thumbnails = targetIn(event, `${THUMBNAILS}.isDraggingFile`);
        if (!thumbnails || !mustAsk("several")) return;
        // Only readable while the event is dispatched.
        const files = [...(event.dataTransfer?.files ?? [])];
        const { clientX, clientY } = event;
        holdBack(
          app,
          event,
          "several",
          () => {
            const dataTransfer = new DataTransfer();
            for (const file of files) dataTransfer.items.add(file);
            const init = { dataTransfer, clientX, clientY, bubbles: true, cancelable: true };
            thumbnails.dispatchEvent(new DragEvent("drop", init));
          },
          // pdf.js still marks where the files would go, until they leave.
          () =>
            thumbnails.dispatchEvent(
              new DragEvent("dragleave", { clientX: -1, clientY: -1, bubbles: true }),
            ),
        );
      },
      true,
    );
    window.addEventListener(
      "click",
      (event) => {
        const item = targetIn(event, PAGE_CHANGE_ITEMS);
        if (item && mustAsk("one")) holdBack(app, event, "one", () => item.click());
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (!isPageChangeKey(event) || !mustAsk("one")) return;
        const { target, key, code, ctrlKey, metaKey, altKey, shiftKey } = event;
        const init = { key, code, ctrlKey, metaKey, altKey, shiftKey };
        holdBack(app, event, "one", () =>
          target?.dispatchEvent(
            new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }),
          ),
        );
      },
      true,
    );
    window.addEventListener(
      "change",
      (event) => {
        const picker = targetIn(event, ADD_FILE_PICKER);
        if (!picker || !mustAsk("several")) return;
        holdBack(
          app,
          event,
          "several",
          () => picker.dispatchEvent(new Event("change")),
          // So that picking the same files again is a change.
          () => {
            picker.value = "";
          },
        );
      },
      true,
    );
  }

  /**
   * @param {Rewrite} rewrite
   * @returns {boolean} whether a change with pdf.js's page tools must ask
   *   first, or say why it can't
   */
  function mustAsk(rewrite) {
    return (
      locked ||
      (signed && !signedChangesAllowed) ||
      (autosaves && toDrop(droppableHeld, rewrite === "several").length > 0)
    );
  }

  /**
   * @param {Event} event
   * @param {string} selector
   * @returns {any} the event's target, or its closest ancestor, that matches
   *   `selector`, or null
   */
  function targetIn({ target }, selector) {
    return /** @type {any} */ (target)?.closest?.(selector) ?? null;
  }

  /**
   * Whether a key in the thumbnails changes pages, as pdf.js's keydown
   * listener in web/pdf_thumbnail_viewer.js decides: Copy, Cut and Delete,
   * with pages checked.
   *
   * @param {KeyboardEvent} event
   * @returns {boolean}
   */
  function isPageChangeKey(event) {
    const { key, ctrlKey, metaKey } = event;
    const deletion = key === "Delete" || key === "Backspace";
    const copyOrCut = (key === "c" || key === "x") && (ctrlKey || metaKey);
    return (
      (deletion || copyOrCut) &&
      targetIn(event, THUMBNAILS) !== null &&
      document.querySelector(CHECKED_THUMBNAIL) !== null
    );
  }

  /**
   * Holds back an event that would change the pages, asks, then repeats it
   * if the user agrees.
   *
   * @param {any} app
   * @param {Event} event
   * @param {Rewrite} rewrite
   * @param {() => void} repeat
   * @param {() => void} [drop] when the user doesn't agree, or can't
   */
  function holdBack(app, event, rewrite, repeat, drop = () => {}) {
    event.stopPropagation();
    event.preventDefault();
    askToChangePages(app, rewrite).then((agreed) => (agreed ? repeat() : drop()));
  }

  /**
   * Asks once a press on a thumbnail turns into a drag, as far as pdf.js
   * counts it as one. A press that doesn't is a click, which goes to the page.
   *
   * @param {any} app
   * @param {PointerEvent} press
   */
  function askOnceDragged(app, { pointerId, clientX, clientY }) {
    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId !== pointerId) return;
        const dx = Math.abs(event.clientX - clientX);
        const dy = Math.abs(event.clientY - clientY);
        if (dx <= DRAG_THRESHOLD && dy <= DRAG_THRESHOLD) return;
        controller.abort();
        askToChangePages(app, "one");
      },
      { capture: true, signal },
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (event) => {
          if (event.pointerId === pointerId) controller.abort();
        },
        { capture: true, signal },
      );
    }
  }

  /**
   * confirmPageChange(), unless it's already asking.
   *
   * @param {any} app
   * @param {Rewrite} rewrite
   * @returns {Promise<boolean>} whether the pages may change
   */
  function askToChangePages(app, rewrite) {
    asking ??= confirmPageChange(app, rewrite)
      .catch((error) => {
        console.error("Couldn't check whether the pages may change:", error);
        return false;
      })
      .finally(() => {
        asking = null;
      });
    return asking;
  }

  /** @returns {Promise<any>} @cantoo/pdf-lib, loaded the first time it's needed */
  function loadPdfLib() {
    return loadScript(PDF_LIB_URL, "PDFLib");
  }

  /**
   * Loads a classic script the first time it's needed, and again after it
   * failed.
   *
   * @param {string} url
   * @param {string} name the global it defines
   * @returns {Promise<any>} that global
   */
  function loadScript(url, name) {
    let loaded = scripts.get(url);
    if (!loaded) {
      loaded = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = url;
        script.onload = () => resolve(/** @type {any} */ (window)[name]);
        script.onerror = () => {
          scripts.delete(url);
          reject(new Error(`Couldn't load ${url}`));
        };
        document.head.append(script);
      });
      scripts.set(url, loaded);
    }
    return loaded;
  }

  /**
   * Adds Insert Page to the toolbar, at the end of the editing tools.
   *
   * @param {any} app
   * @returns {HTMLButtonElement | null}
   */
  function addInsertButton(app) {
    const separator = document.getElementById("editorModeSeparator");
    if (!separator) return null;
    const { container, button } = addInsertMenu("pdflionInsertPage", "toolbarButton", (background) =>
      insertPage(app, background),
    );
    separator.before(container);
    return button;
  }

  /**
   * Builds Insert Page: a button whose menu has the page backgrounds, each of
   * which inserts a page on it. The menu works as the ★ menu does.
   *
   * @param {string} id the container's, which the button's and the menu's
   *   ids add `Button` and `Menu` to, and the items' `-<background>`
   * @param {string} className the button's
   * @param {(background: string) => void} insert
   * @returns {{ container: HTMLElement, button: HTMLButtonElement }}
   */
  function addInsertMenu(id, className, insert) {
    const button = makeButton(`${id}Button`, className, t("insertPage"));
    button.disabled = true;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", `${id}Menu`);
    const items = createElement(
      "div",
      { className: "menuContainer", role: "menu" },
      ...PAGE_BACKGROUNDS.map(([background, text]) => {
        const item = backgroundItem(`${id}-${background}`, background, text);
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
        item.addEventListener("click", () => insert(background));
        return item;
      }),
    );
    const menu = createElement(
      "div",
      {
        id: `${id}Menu`,
        className: "editorParamsToolbar hidden doorHangerRight menu pdflionInsertPageMenu",
      },
      items,
    );
    const container = createElement(
      "div",
      { id, className: "toolbarButtonWithContainer" },
      button,
      menu,
    );
    followMenu(button, menu, items);
    return { container, button };
  }

  /**
   * @param {string} id
   * @param {string} background
   * @param {string} text its label's text
   * @returns {HTMLButtonElement} an item of a menu of the page backgrounds,
   *   which overrides.css gives the background's icon
   */
  function backgroundItem(id, background, text) {
    const item = makeButton(id, "toolbarButton labeled pdflionBackgroundItem", t(text));
    item.setAttribute("data-background", background);
    return item;
  }

  /**
   * Adds Share, for a host that shares documents, where pdf.js's Download
   * button is, which overrides.css hides: in the toolbar, and in the ⋮ menu
   * from pdf.js's medium view on, as Download is.
   *
   * @param {any} app
   */
  function addShareButtons(app) {
    if (typeof window.pdflion.share !== "function") return;
    const download = document.getElementById("downloadButton");
    if (download) {
      const button = makeButton("pdflionShareButton", "toolbarButton", t("shareButton"));
      button.addEventListener("click", () => share(app));
      download.before(button);
    }
    const secondaryDownload = document.getElementById("secondaryDownload");
    if (secondaryDownload) {
      const item = makeButton("pdflionSecondaryShare", "toolbarButton labeled", t("share"));
      item.addEventListener("click", () => {
        app.secondaryToolbar?.close();
        share(app);
      });
      secondaryDownload.before(item);
    }
  }

  /**
   * Adds the status a host can show of the document, such as the web app's
   * "Not in Files", at the start of the toolbar's right group. A click
   * shares the document, which ends that status.
   *
   * @param {any} app
   */
  function addSaveStatus(app) {
    if (typeof window.pdflion.onSaveStatus !== "function") return;
    const right = document.getElementById("toolbarViewerRight");
    if (!right) return;
    const button = makeButton("pdflionSaveStatus", "toolbarButton", "");
    button.hidden = true;
    button.addEventListener("click", () => share(app));
    right.prepend(button);
    window.pdflion.onSaveStatus((/** @type {string | null} */ status) => {
      button.hidden = !status;
      /** @type {HTMLElement} */ (button.firstElementChild).textContent = status ?? "";
      button.title = status ? t("saveStatus", { status }) : "";
      layoutToolbar();
    });
  }

  /**
   * Adds Undo and Redo before the drawing tools, for a host without a native
   * menu, as on an iPad without a keyboard. They always show, so that the
   * toolbar doesn't shift as a tool is chosen, and work while a drawing tool
   * is on, as Edit > Undo and Redo work for pdf.js then.
   *
   * @param {any} app
   * @returns {HTMLButtonElement[]}
   */
  function addUndoButtons(app) {
    const tools = document.getElementById("editorModeButtons");
    if (hasNativeMenu || !tools) return [];
    const undo = makeButton("pdflionUndo", "toolbarButton", t("undo"));
    const redo = makeButton("pdflionRedo", "toolbarButton", t("redo"));
    undo.disabled = redo.disabled = true;
    undo.addEventListener("click", () => editingAction(app, "undo"));
    redo.addEventListener("click", () => editingAction(app, "redo"));
    const group = createElement(
      "div",
      { id: "pdflionUndoRedo", className: "toolbarHorizontalGroup" },
      undo,
      redo,
    );
    tools.before(group);
    return [undo, redo];
  }

  /**
   * Enables Undo and Redo while a drawing tool is on.
   *
   * @param {any} app
   */
  function followUndoButtons(app) {
    app.eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
      for (const button of undoButtons) button.disabled = !isToolMode(mode);
    });
  }

  /**
   * Adds the host's Open…, New and About to the ⋮ menu: Open… and New at
   * the top, where pdf.js's Open is, which overrides.css hides, and About at
   * the end. Open… must run in the click, since iPadOS opens the file picker
   * only then.
   *
   * @param {any} app
   */
  function addAppMenuItems(app) {
    const container = document.getElementById("secondaryToolbarButtonContainer");
    if (!container) return;
    /**
     * @param {string} id
     * @param {string} label
     * @param {() => void} action
     */
    const item = (id, label, action) => {
      const button = makeButton(id, "toolbarButton labeled", label);
      button.addEventListener("click", () => {
        action();
        app.secondaryToolbar?.close();
      });
      return button;
    };
    const { showOpenPanel, newDocument, showAbout } = window.pdflion;
    const top = [];
    if (typeof showOpenPanel === "function") {
      top.push(item("pdflionSecondaryOpen", t("openFile"), () => window.pdflion.showOpenPanel()));
    }
    if (typeof newDocument === "function") {
      top.push(item("pdflionSecondaryNew", t("new"), () => window.pdflion.newDocument()));
    }
    if (top.length > 0) {
      container.prepend(...top, createElement("div", { className: "horizontalToolbarSeparator" }));
    }
    if (typeof showAbout === "function") {
      container.append(
        createElement("div", { className: "horizontalToolbarSeparator" }),
        item("pdflionSecondaryAbout", t("aboutPdflion"), () => window.pdflion.showAbout()),
      );
    }
    // Where no native menu has Help > Action Log.
    if (typeof window.pdflion.showActionLog === "function") {
      container.append(
        item("pdflionSecondaryActionLog", t("actionLog"), async () =>
          window.pdflion.showActionLog(await actionReport(app)),
        ),
      );
    }
  }

  /**
   * Adds Recognise Text to the ⋮ menu, after Print and Download, as Edit >
   * Recognise Text on the desktop, and the web app's only way to it. It shows
   * the languages below it, Automatic first, as items that open and close
   * under it, as Insert Page's backgrounds do, the last one chosen marked.
   *
   * @param {any} app
   * @returns {HTMLButtonElement[]} the item and the languages', which change pages
   */
  function addRecognizeItem(app) {
    const container = document.getElementById("secondaryToolbarButtonContainer");
    if (!container) return [];
    const button = makeButton("pdflionSecondaryRecognizeText", "toolbarButton labeled", t("recognizeText"));
    button.disabled = true;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "pdflionSecondaryOcrLanguages");
    const choices = [
      { code: OCR_AUTOMATIC, name: t("ocrAutomatic") },
      ...ocrLanguageNames(),
    ].map(({ code, name }) => {
      const choice = makeButton(`pdflionSecondaryOcr-${code}`, "toolbarButton labeled pdflionOcrLanguage", name);
      choice.disabled = true;
      choice.setAttribute("data-language", code);
      choice.setAttribute("role", "menuitemradio");
      choice.addEventListener("click", () => {
        app.secondaryToolbar?.close();
        expand(false);
        void recognizeText(app, code);
      });
      return choice;
    });
    const list = createElement("div", { id: "pdflionSecondaryOcrLanguages", hidden: true }, ...choices);
    /** @param {boolean} open */
    const expand = (open) => {
      button.setAttribute("aria-expanded", String(open));
      list.hidden = !open;
      const last = lastOcrLanguage();
      for (const choice of choices) {
        const chosen = choice.getAttribute("data-language") === last;
        choice.classList.toggle("toggled", chosen);
        choice.setAttribute("aria-checked", String(chosen));
      }
    };
    button.addEventListener("click", () => expand(list.hidden));
    // Download is in a group with Print, which overrides.css always shows.
    const download = document.getElementById("secondaryDownload");
    const group = download?.parentElement === container ? download : download?.parentElement;
    if (group?.parentElement === container) group.after(button, list);
    else container.append(button, list);
    return [button, ...choices];
  }

  /**
   * Adds to the top of the ⋮ menu what the toolbar's narrow steps take from
   * it, which overrides.css shows only then: Find…, Page Overview and Insert
   * Page, once they go. Insert Page shows the backgrounds below it, as items
   * of their own.
   *
   * @param {any} app
   * @returns {HTMLButtonElement[]} the items that change pages
   */
  function addNarrowMenuItems(app) {
    const container = document.getElementById("secondaryToolbarButtonContainer");
    if (!container) return [];
    /**
     * @param {string} id
     * @param {string} label
     * @param {() => void} action
     */
    const item = (id, label, action) => {
      const button = makeButton(id, "toolbarButton labeled", label);
      button.addEventListener("click", () => {
        app.secondaryToolbar?.close();
        action();
      });
      return button;
    };
    const insert = makeButton("pdflionSecondaryInsertPage", "toolbarButton labeled", t("insertPage"));
    insert.disabled = true;
    insert.setAttribute("aria-expanded", "false");
    insert.setAttribute("aria-controls", "pdflionSecondaryBackgrounds");
    /** @param {boolean} open */
    const expand = (open) => {
      insert.setAttribute("aria-expanded", String(open));
      backgrounds.hidden = !open;
    };
    const backgrounds = createElement(
      "div",
      { id: "pdflionSecondaryBackgrounds", hidden: true },
      ...PAGE_BACKGROUNDS.map(([background, text]) => {
        const choice = backgroundItem(`pdflionSecondaryInsertPage-${background}`, background, text);
        choice.addEventListener("click", () => {
          app.secondaryToolbar?.close();
          expand(false);
          insertPage(app, background);
        });
        return choice;
      }),
    );
    insert.addEventListener("click", () => expand(backgrounds.hidden));
    const tiny = createElement(
      "div",
      { className: "pdflionVisibleTiny" },
      item("pdflionSecondaryFind", t("find"), () => app.findBar?.open()),
      item("pdflionSecondaryPageOverview", t("pageOverview"), () => toggleOverview(app)),
      insert,
      backgrounds,
      createElement("div", { className: "horizontalToolbarSeparator" }),
    );
    container.prepend(tiny);
    return [insert];
  }

  /**
   * Adds Page Overview to the toolbar, right of the sidebar's button.
   *
   * @param {any} app
   * @returns {HTMLButtonElement | null}
   */
  function addOverviewButton(app) {
    const sidebarButton = document.getElementById("viewsManagerToggleButton");
    if (!sidebarButton) return null;
    const button = makeButton("pdflionPageOverview", "toolbarButton", t("pageOverview"));
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => toggleOverview(app));
    sidebarButton.after(button);
    return button;
  }

  /**
   * Adds PDFLion's own page tools to the views manager's header, before
   * pdf.js's Add file: Rotate Pages Left and Right, Insert Page, and Select,
   * for touch.
   * overrides.css shows them with Add file, in the sidebar's thumbnails and
   * the overview, and not for a locked document.
   *
   * @param {any} app
   * @returns {HTMLButtonElement[]} the buttons
   */
  function addOverviewTools(app) {
    const addFile = document.getElementById("viewsManagerAddFileButton");
    if (!addFile) return [];
    const tools = document.createElement("div");
    tools.id = "pdflionPageTools";
    const className = "toolbarButton viewsManagerButton";
    const rotateLeft = makeButton("pdflionRotatePagesLeft", className, t("rotatePagesLeft"));
    rotateLeft.addEventListener("click", () => rotatePages(app, -90));
    const rotateRight = makeButton("pdflionRotatePagesRight", className, t("rotatePagesRight"));
    rotateRight.addEventListener("click", () => rotatePages(app, 90));
    const insert = addInsertMenu("pdflionOverviewInsertPage", className, (background) =>
      insertPage(app, background, true),
    );
    const buttons = [rotateLeft, rotateRight, insert.button];
    for (const button of buttons) button.disabled = true;
    // Not a page change, so not among the buttons.
    selectPagesButton = makeButton("pdflionSelectPages", "viewsManagerButton", t("selectPages"));
    selectPagesButton.setAttribute("aria-pressed", "false");
    selectPagesButton.addEventListener("click", () => showSelectingPages(!selectingPages));
    tools.append(rotateLeft, rotateRight, insert.container, selectPagesButton);
    addFile.before(tools);
    return buttons;
  }

  /**
   * A button built like pdf.js's own. overrides.css draws its icon.
   *
   * @param {string} id
   * @param {string} className
   * @param {string} label
   * @returns {HTMLButtonElement}
   */
  function makeButton(id, className, label) {
    const button = document.createElement("button");
    button.id = id;
    button.className = className;
    button.type = "button";
    button.tabIndex = 0;
    button.title = label;
    const text = document.createElement("span");
    text.textContent = label;
    button.append(text);
    return button;
  }

  /**
   * The buttons that change pages work once a document has loaded, while
   * nothing else runs, and for documents that aren't locked.
   *
   * @param {any} app
   */
  function updatePageButtons(app) {
    for (const button of pageButtons) button.disabled = busy || locked || !app.pdfDocument;
  }

  /**
   * The page overview shows the document's pages as a grid of thumbnails
   * across the viewer area, with pdf.js's page tools. It's pdf.js's views
   * manager on its thumbnails, which overrides.css spreads out while
   * #outerContainer has `pdflionPageOverview`. Closing it shows the sidebar
   * as it was.
   *
   * @param {any} app
   * @returns {boolean} whether the overview is open now
   */
  function toggleOverview(app) {
    if (overview) closeOverview(app);
    else openOverview(app);
    return overview;
  }

  /** @param {any} app */
  function openOverview(app) {
    const { viewsManager } = app;
    if (overview || !viewsManager) return;
    viewBeforeOverview = viewsManager.visibleView;
    showOverview(true);
    viewsManager.switchView(SIDEBAR_THUMBS, /* forceOpen = */ true);
    showSidebarButton(app);
    relayoutThumbnails(app);
    // The arrow keys then go from page to page.
    document.querySelector(CURRENT_THUMBNAIL)?.focus();
  }

  /**
   * Closes the overview, and shows the sidebar as it was before, unless pdf.js
   * has closed the views manager meanwhile.
   *
   * @param {any} app
   * @param {{ toSidebar?: boolean }} [options] toSidebar: to show the sidebar,
   *   as toggling it does, which then shows the thumbnails if it was closed
   *   before
   */
  function closeOverview(app, { toSidebar = false } = {}) {
    const { viewsManager, pdfViewer } = app;
    if (!overview) return;
    const focused = document.getElementById("viewsManager")?.contains(document.activeElement);
    showOverview(false);
    if (viewsManager.visibleView === SIDEBAR_THUMBS) {
      // While the thumbnails still show, in the sidebar.
      relayoutThumbnails(app);
      if (viewBeforeOverview !== SIDEBAR_NONE) viewsManager.switchView(viewBeforeOverview);
      else if (!toSidebar) viewsManager.close();
    }
    showSidebarButton(app);
    if (focused) pdfViewer.focus();
  }

  /**
   * Shows whether the overview is open: on #outerContainer, for
   * overrides.css, and on its toolbar button.
   *
   * @param {boolean} open
   */
  function showOverview(open) {
    overview = open;
    document.getElementById("outerContainer")?.classList.toggle("pdflionPageOverview", open);
    overviewButton?.classList.toggle("toggled", open);
    overviewButton?.setAttribute("aria-pressed", String(open));
  }

  /**
   * pdf.js shows its sidebar button on while the views manager is open
   * (`toggleExpandedBtn()` in web/ui_utils.js), as it is for the overview.
   * While the overview is open, only the overview's own button shows on.
   *
   * @param {any} app
   */
  function showSidebarButton(app) {
    const button = document.getElementById("viewsManagerToggleButton");
    const open = !overview && !!app.viewsManager?.isOpen;
    button?.classList.toggle("toggled", open);
    button?.setAttribute("aria-expanded", String(open));
  }

  /**
   * Keeps the overview in step with pdf.js and the window:
   * - pdf.js's sidebar button shows off while it's open, so toggling the
   *   sidebar, with that button, F4 or View > Toggle Sidebar, closes the
   *   overview and shows the sidebar
   * - pdf.js closing the views manager closes it too. reopen() leaves it open.
   * - the document stays where it was behind the overview
   * - Esc closes it, unless pdf.js's own Esc did something: closing a menu
   *   or the find bar, or cancelling a drag of pages
   * - a double click or tap on a page, or Enter, closes it, showing that
   *   page (followThumbnails())
   * - the window resizing moves the thumbnails
   *
   * @param {any} app
   */
  function followOverview(app) {
    const { eventBus, viewsManager } = app;
    if (!viewsManager) return;
    eventBus.on("sidebarviewchanged", (/** @type {{ view: number }} */ { view }) => {
      if (overview && !reopening && view !== SIDEBAR_THUMBS) showOverview(false);
      // pdf.js has shown its sidebar button as the views manager is.
      showSidebarButton(app);
    });
    // F4 and View > Toggle Sidebar call toggle(). pdf.js's sidebar button had
    // it bound before this replaced it (web/sidebar.js), so its clicks come
    // here first.
    const { toggle } = viewsManager;
    viewsManager.toggle = function (/** @type {unknown[]} */ ...args) {
      if (overview) closeOverview(app, { toSidebar: true });
      else toggle.apply(this, args);
    };
    window.addEventListener(
      "click",
      (event) => {
        if (!overview || !targetIn(event, "#viewsManagerToggleButton")) return;
        event.stopImmediatePropagation();
        viewsManager.toggle();
      },
      true,
    );
    // pdf.js moves the document aside by the views manager's width, which
    // onResizing() sets as the views manager resizes. The overview covers it
    // instead, so the document keeps its place and its zoom.
    const { onResizing } = viewsManager;
    viewsManager.onResizing = function (/** @type {number} */ width) {
      if (!overview) onResizing.call(this, width);
    };
    // After pdf.js's own listener, which prevents the default of what it
    // handles. This one does too, so the eraser stays on.
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !overview || event.defaultPrevented) return;
      if (document.querySelector(DRAGGING_PAGES)) return;
      closeOverview(app);
      event.preventDefault();
    });
    window.addEventListener("resize", () => {
      if (overview) relayoutThumbnails(app);
    });
  }

  /**
   * pdf.js works out where the thumbnails are, for dragging pages, when the
   * views manager says it has resized (web/pdf_thumbnail_viewer.js). They move
   * when the overview opens or closes, or the window resizes while it's open.
   *
   * @param {any} app
   */
  function relayoutThumbnails(app) {
    app.eventBus.dispatch("resize", { source: app.viewsManager });
  }

  /** @returns {number[]} the pages checked in the thumbnails, in order */
  function checkedPages() {
    const pages = [...document.querySelectorAll(CHECKED_THUMBNAIL)].map((checkbox) =>
      Number(checkbox.parentElement?.getAttribute("page-number")),
    );
    return pages.filter(Number.isInteger).sort((a, b) => a - b);
  }

  /**
   * Checks a page's thumbnail with a click, as the user would, so that pdf.js
   * selects the page too.
   *
   * @param {number} number
   */
  function checkThumbnail(number) {
    const checkbox = document.querySelector(
      `${THUMBNAILS} > .thumbnail[page-number="${number}"] > input`,
    );
    if (checkbox && !checkbox.checked) checkbox.click();
  }

  /**
   * @param {any} app
   * @returns {boolean} whether the thumbnails show, in the sidebar or the
   *   overview, so that the pages selected there are the ones meant
   */
  function thumbnailsShown(app) {
    const { viewsManager } = app;
    return overview || (!!viewsManager?.isOpen && viewsManager.visibleView === SIDEBAR_THUMBS);
  }

  /**
   * @param {Event} event
   * @returns {number} the page whose thumbnail the event is on, or 0
   */
  function thumbnailPageAt(event) {
    const number = Number(targetIn(event, THUMBNAIL_IMAGE)?.getAttribute("page-number"));
    return Number.isInteger(number) && number > 0 ? number : 0;
  }

  /** @returns {HTMLInputElement[]} pdf.js's checkboxes, in the thumbnails' order */
  function thumbnailCheckboxes() {
    return /** @type {HTMLInputElement[]} */ ([...document.querySelectorAll(THUMBNAIL_CHECKBOX)]);
  }

  /** @returns {boolean} whether pdf.js waits for the pages copied or cut to be pasted */
  function pastingPages() {
    return document.querySelector(PASTING_PAGES) !== null;
  }

  /**
   * @param {any} app
   * @returns {boolean} whether the thumbnails' selection can change: pdf.js's
   *   page tools are on, for a document that isn't locked, and it neither
   *   pastes nor drags pages, which a change of selection would end
   */
  function canSelectPages(app) {
    return (
      !locked &&
      !!app.pdfDocument &&
      thumbnailCheckboxes().length > 0 &&
      !pastingPages() &&
      document.querySelector(DRAGGING_PAGES) === null
    );
  }

  /**
   * Selects exactly these pages, and no others, through pdf.js's own
   * checkboxes, which overrides.css hides: a click on each that differs, as
   * checkThumbnail() does, so that pdf.js selects the page too.
   *
   * @param {Iterable<number>} numbers
   */
  function selectPages(numbers) {
    const chosen = new Set(numbers);
    checkingPages = true;
    try {
      for (const checkbox of thumbnailCheckboxes()) {
        const number = Number(checkbox.parentElement?.getAttribute("page-number"));
        if (checkbox.checked !== chosen.has(number)) checkbox.click();
      }
    } finally {
      checkingPages = false;
    }
  }

  /**
   * @param {MouseEvent | KeyboardEvent} event
   * @returns {boolean} whether ⌘ is held, on Apple's systems, or Ctrl
   *   elsewhere
   */
  function commandKeyHeld(event) {
    const apple = usesCommandKey || /Mac|iPhone|iPad/.test(navigator.platform ?? "");
    return apple ? event.metaKey : event.ctrlKey;
  }

  /**
   * @param {number} from
   * @param {number} to
   * @returns {number[]} the pages from one to the other, both included
   */
  function pageRange(from, to) {
    const [first, last] = from < to ? [from, to] : [to, from];
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  }

  /**
   * Selects pages in the thumbnails as Preview and Finder do, with pdf.js's
   * selection, whose checkboxes overrides.css hides:
   * - a click selects the page alone, and in the sidebar goes to it, as
   *   before. In the overview, it only selects, and a double click or tap,
   *   or Enter, opens the page.
   * - ⇧ selects the pages from the last clicked to this one, and ⌘ (Ctrl)
   *   adds the page or takes it out
   * - a mouse selects as it presses, so that a drag moves the page pressed,
   *   alone, unless it's selected. A finger or a pen may scroll, so they
   *   select with the click.
   * - in Select mode, for touch, a tap adds the page or takes it out
   * - a click beside the pages, and Esc, clear the selection, and ⌘A selects
   *   every page while the thumbnails have the focus or the overview is open
   * - a right click or a long press opens the thumbnails' menu
   *
   * pdf.js stops the click that ends a drag of pages on window, before it
   * gets here. A document whose pages can't change, and pdf.js waiting to
   * paste, keep the selection as it is, and a click goes to the page, as
   * it did. In the overview, that also opens it.
   *
   * @param {any} app
   */
  function followThumbnails(app) {
    const thumbnails = document.querySelector(THUMBNAILS);
    const content = document.getElementById("viewsManagerContent");
    if (!thumbnails || !content) return;
    // Before pdf.js's own listeners on the thumbnails, which bubble.
    thumbnails.addEventListener(
      "pointerdown",
      (event) => {
        const press = /** @type {PointerEvent} */ (event);
        if (press.pointerType !== "mouse" || press.button !== 0 || selectingPages) return;
        if (press.shiftKey || commandKeyHeld(press)) return;
        const number = thumbnailPageAt(press);
        if (!number || !canSelectPages(app) || checkedPages().includes(number)) return;
        selectPages([number]);
        selectionAnchor = number;
      },
      true,
    );
    thumbnails.addEventListener(
      "click",
      (event) => onThumbnailClick(app, /** @type {MouseEvent} */ (event)),
      true,
    );
    thumbnails.addEventListener(
      "keydown",
      (event) => {
        const { key } = /** @type {KeyboardEvent} */ (event);
        if (!overview || (key !== "Enter" && key !== " ") || !targetIn(event, THUMBNAIL_IMAGE)) return;
        // Once pdf.js has gone to the page.
        setTimeout(() => {
          if (overview) closeOverview(app);
        }, 0);
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "a" || !commandKeyHeld(event) || event.altKey || event.shiftKey) return;
        if (targetIn(event, "input, textarea, select, [contenteditable]")) return;
        const focused = document.getElementById("viewsManager")?.contains(document.activeElement);
        if ((!overview && !focused) || !canSelectPages(app)) return;
        selectPages(pageRange(1, thumbnailCheckboxes().length));
        // Neither pdf.js's editors nor the native menu's Select All.
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    // After pdf.js's own listener, which prevents the default of what it
    // handles, and before the overview's, which this one's comes before.
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const focused = document.getElementById("viewsManager")?.contains(document.activeElement);
      if ((!overview && !focused) || !canSelectPages(app)) return;
      if (checkedPages().length > 0) selectPages([]);
      else if (selectingPages) showSelectingPages(false);
      else return;
      event.preventDefault();
    });
    thumbnails.addEventListener("contextmenu", (event) =>
      openThumbnailMenu(app, /** @type {MouseEvent} */ (event)),
    );
    addLongPress(content, undefined, (down) => !locked && thumbnailPageAt(down) > 0);
    // Select mode lasts while the thumbnails show, for one document.
    app.eventBus.on("sidebarviewchanged", () => {
      if (selectingPages && !thumbnailsShown(app)) showSelectingPages(false);
    });
    app.eventBus.on("documentinit", () => {
      selectionAnchor = 0;
      if (selectingPages && !reopening) showSelectingPages(false);
    });
  }

  /**
   * @param {any} app
   * @param {MouseEvent} event a click in the thumbnails: see followThumbnails()
   */
  function onThumbnailClick(app, event) {
    const number = thumbnailPageAt(event);
    if (!number) {
      // Beside the pages, rather than on a checkbox or a paste button.
      const beside = /** @type {any} */ (event.target)?.matches?.(`${THUMBNAILS}, ${THUMBNAILS} > .thumbnail`);
      if (beside && !selectingPages && canSelectPages(app)) selectPages([]);
      return;
    }
    const tap = lastThumbnailTap;
    const twice = tap.number === number && event.timeStamp - tap.time < DOUBLE_TAP_TIME;
    lastThumbnailTap = { number, time: twice ? 0 : event.timeStamp };
    if (!canSelectPages(app)) {
      // pdf.js goes to the page, and a locked document's overview opens it.
      if (overview && !pastingPages()) {
        setTimeout(() => {
          if (overview) closeOverview(app);
        }, 0);
      }
      return;
    }
    const checked = checkedPages();
    const toggles = selectingPages || commandKeyHeld(event);
    if (toggles || (event.shiftKey && selectionAnchor > 0)) {
      event.stopPropagation();
      event.preventDefault();
      if (!toggles) selectPages(pageRange(selectionAnchor, number));
      else {
        selectPages(checked.includes(number) ? checked.filter((page) => page !== number) : [...checked, number]);
        selectionAnchor = number;
      }
      return;
    }
    selectPages([number]);
    selectionAnchor = number;
    if (!overview) return;
    // pdf.js would go to the page.
    event.stopPropagation();
    event.preventDefault();
    if (twice) openFromOverview(app, number);
  }

  /**
   * Shows a page, and closes the overview.
   *
   * @param {any} app
   * @param {number} number
   */
  function openFromOverview(app, number) {
    app.page = number;
    closeOverview(app);
  }

  /**
   * Starts or ends Select mode, in which a tap on a thumbnail adds the page
   * to the selection or takes it out, as in the Files app, rather than going
   * to it. overrides.css shows a check on each thumbnail meanwhile, and the
   * header's Select button, which shows Done, only for touch.
   *
   * @param {boolean} on
   */
  function showSelectingPages(on) {
    selectingPages = on;
    document.getElementById("outerContainer")?.classList.toggle("pdflionSelectingPages", on);
    if (!selectPagesButton) return;
    const label = t(on ? "selectPagesDone" : "selectPages");
    selectPagesButton.title = label;
    /** @type {HTMLElement} */ (selectPagesButton.firstElementChild).textContent = label;
    selectPagesButton.setAttribute("aria-pressed", String(on));
  }

  /**
   * Opens the thumbnails' menu where a contextmenu event is, on a page's
   * thumbnail: Cut, Copy, Paste Before and After, Delete, Rotate Left and
   * Right, Insert Page with the backgrounds, Recognise Text, Export Pages…,
   * Select All, and for touch Select Pages. A page that isn't selected is
   * selected alone first, as in Finder, or added in Select mode. The
   * desktop's host shows it natively, and the web app's page has its own.
   *
   * @param {any} app
   * @param {MouseEvent} event
   */
  function openThumbnailMenu(app, event) {
    const number = thumbnailPageAt(event);
    if (!number || locked || !app.pdfDocument) return;
    event.preventDefault();
    const pasting = pastingPages();
    if (canSelectPages(app)) {
      const checked = checkedPages();
      if (!checked.includes(number)) {
        selectPages(selectingPages ? [...checked, number] : [number]);
        selectionAnchor = number;
      }
    }
    const selected = checkedPages().length;
    /** @type {ThumbnailMenuOptions} */
    const options = {
      selected: selected > 0,
      deletable: selected > 0 && selected < thumbnailCheckboxes().length,
      pasting,
      changeable: !busy,
      // A long press dispatches the event itself (addLongPress()).
      selectMode: !selectingPages && (!event.isTrusted || !!window.matchMedia?.("(pointer: coarse)").matches),
    };
    logAction("Page thumbnails' menu", `${selected} selected`);
    if (typeof window.pdflion.showThumbnailMenu === "function") {
      window.pdflion
        .showThumbnailMenu(options)
        .then((/** @type {unknown} */ choice) => {
          if (typeof choice === "string") runThumbnailChoice(app, choice, number);
        })
        .catch((/** @type {unknown} */ error) => console.warn("Couldn't show the thumbnails' menu:", error));
    } else showOwnThumbnailMenu(app, event, options, number);
  }

  /**
   * Carries out what was chosen in the thumbnails' menu, through pdf.js's
   * own Manage menu and paste buttons, so that guardPageTools() asks first
   * as for those, and PDFLion's page tools.
   *
   * @param {any} app
   * @param {string} choice one of THUMBNAIL_CHOICES, or `insert-` and a
   *   background
   * @param {number} number the page the menu opened on
   */
  function runThumbnailChoice(app, choice, number) {
    logAction("Page thumbnails' menu", choice);
    /** @param {string} selector */
    const click = (selector) => /** @type {HTMLElement | null} */ (document.querySelector(selector))?.click();
    /** @param {number} after the page to paste after, or 0 to paste first */
    const pasteAfter = (after) =>
      click(
        after === 0
          ? `${THUMBNAILS} > .thumbnail[page-number="1"] > .thumbnailPasteButton:first-child`
          : `${THUMBNAILS} > .thumbnail[page-number="${after}"] > .thumbnailImageContainer + .thumbnailPasteButton`,
      );
    const background = choice.startsWith("insert-") ? choice.slice("insert-".length) : null;
    if (background !== null) {
      if (PAGE_BACKGROUNDS.some(([name]) => name === background)) void insertPage(app, background, true);
      return;
    }
    switch (choice) {
      case "cut":
        return click("#viewsManagerStatusActionCut");
      case "copy":
        return click("#viewsManagerStatusActionCopy");
      case "paste-before":
        return pasteAfter(number - 1);
      case "paste-after":
        return pasteAfter(number);
      case "delete":
        return click("#viewsManagerStatusActionDelete");
      case "rotate-left":
        return void rotatePages(app, -90);
      case "rotate-right":
        return void rotatePages(app, 90);
      case "recognize":
        return void recognizeText(app, lastOcrLanguage(), true);
      case "export":
        return click("#viewsManagerStatusActionExport");
      case "select-all":
        if (canSelectPages(app)) selectPages(pageRange(1, thumbnailCheckboxes().length));
        return;
      case "select-pages":
        return showSelectingPages(true);
    }
  }

  /**
   * Shows the thumbnails' menu as the page's own, as showOwnPageMenu() does
   * for the pages: Insert Page shows the backgrounds below it, as items
   * that open and close under it.
   *
   * @param {any} app
   * @param {{ clientX: number, clientY: number }} at
   * @param {ThumbnailMenuOptions} options
   * @param {number} number the page the menu opened on
   */
  function showOwnThumbnailMenu(app, at, options, number) {
    const { selected, deletable, pasting, changeable, selectMode } = options;
    const changes = changeable && !pasting;
    /**
     * @param {string} choice
     * @param {string} text the native menu's, whose access key goes
     * @param {boolean} enabled
     */
    const item = (choice, text, enabled) =>
      ownMenuItem(`pdflionThumbnailMenu-${choice}`, plainLabel(t(text)), enabled, () =>
        runThumbnailChoice(app, choice, number),
      );
    const insert = ownMenuItem("pdflionThumbnailMenu-insert", plainLabel(t("menuInsertPage")), changes, () => {}, false);
    const backgrounds = createElement(
      "div",
      { id: "pdflionThumbnailMenuBackgrounds", hidden: true },
      ...PAGE_BACKGROUNDS.map(([background, text]) => item(`insert-${background}`, text, changes)),
    );
    insert.setAttribute("aria-expanded", "false");
    insert.addEventListener("click", () => {
      backgrounds.hidden = !backgrounds.hidden;
      insert.setAttribute("aria-expanded", String(!backgrounds.hidden));
      keepMenuInWindow();
    });
    const separator = () => createElement("div", { className: "horizontalToolbarSeparator" });
    showOwnMenu(at, [
      item("cut", "menuCut", changes && deletable),
      item("copy", "menuCopy", changes && selected),
      item("paste-before", "menuPasteBefore", changeable && pasting),
      item("paste-after", "menuPasteAfter", changeable && pasting),
      separator(),
      item("delete", "menuDelete", changes && deletable),
      separator(),
      item("rotate-left", "menuRotateLeft", changes),
      item("rotate-right", "menuRotateRight", changes),
      insert,
      backgrounds,
      separator(),
      item("recognize", "menuRecognizeText", changes),
      item("export", "menuExportPages", selected && !pasting),
      separator(),
      item("select-all", "menuSelectAll", !pasting),
      ...(selectMode ? [item("select-pages", "menuSelectPages", !pasting)] : []),
    ]);
  }

  /**
   * @param {string} label a native menu's, with its access key marked by `&`
   * @returns {string} the label without it, and `&&` as `&`
   */
  function plainLabel(label) {
    return label.replace(/&(&?)/g, "$1");
  }

  /**
   * The eraser: a tool after Pencil that erases Pencil's drawings, the file's
   * ink annotations among them. It works in pdf.js's ink mode, where pdf.js
   * turns the file's ink annotations into editors, and while it's on it takes
   * the pointer events over pages before pdf.js would draw with them. In
   * Object mode it removes every drawing it touches, whole. In Line mode it
   * cuts away the parts of strokes under it, and replaces each drawing it
   * cuts with one of what's left, once per frame. A drag is one step to undo.
   *
   * Adds it to the toolbar after Pencil, built like pdf.js's tools: a button,
   * and an option box that shows while it's on, with Line and Object and the
   * eraser's size. overrides.css draws them, and the circle that shows the
   * eraser on the page, since the pointer's own cursor can't grow as large.
   * The labels are English, like the native menus.
   *
   * @param {any} app
   * @returns {EraserTool | null}
   */
  function addEraserTool(app) {
    const pencil = document.getElementById("editorInk");
    const outerContainer = document.getElementById("outerContainer");
    if (!pencil || !outerContainer) return null;
    const button = makeButton("pdflionEditorEraserButton", "toolbarButton", t("eraser"));
    button.disabled = true;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", "pdflionEditorEraserParamsToolbar");
    button.addEventListener("click", () => toggleEraser(app));

    /**
     * @param {"line" | "object"} mode
     * @param {string} text
     * @param {string} title
     */
    const modeChoice = (mode, text, title) => {
      const input = createElement("input", { type: "radio", name: "pdflionEraserMode", value: mode });
      input.addEventListener("change", () => storeEraser({ ...eraser, mode }));
      return { input, label: createElement("label", { className: "pdflionEraserMode", title }, input, text) };
    };
    const line = modeChoice("line", t("eraseLine"), t("eraseLineTitle"));
    const object = modeChoice("object", t("eraseObject"), t("eraseObjectTitle"));
    const size = createElement("input", {
      type: "range",
      id: "pdflionEraserSize",
      className: "editorParamsSlider",
      min: "2",
      max: "50",
      step: "1",
    });
    size.addEventListener("input", () => {
      eraser = { ...eraser, size: Number(size.value) };
    });
    size.addEventListener("change", () => storeEraser(eraser));

    const box = createElement(
      "div",
      {
        id: "pdflionEditorEraserParamsToolbar",
        className: "editorParamsToolbar hidden doorHangerRight",
      },
      createElement(
        "div",
        { className: "editorParamsToolbarContainer" },
        createElement(
          "div",
          { className: "editorParamsSetter", role: "radiogroup", ariaLabel: t("erase") },
          line.label,
          object.label,
        ),
        createElement(
          "div",
          { className: "editorParamsSetter" },
          createElement("label", {
            className: "editorParamsLabel",
            htmlFor: "pdflionEraserSize",
            textContent: t("size"),
          }),
          size,
        ),
      ),
    );
    const container = createElement(
      "div",
      { id: "pdflionEditorEraser", className: "toolbarButtonWithContainer" },
      button,
      box,
    );
    // Pencil comes first, then Highlight, then the eraser.
    const highlight = document.getElementById("editorHighlight");
    if (highlight) {
      highlight.before(pencil);
      highlight.after(container);
    } else {
      pencil.after(container);
    }
    const cursor = createElement("div", { id: "pdflionEraserCursor", hidden: true });
    outerContainer.append(cursor);
    return { button, box, modes: { line: line.input, object: object.input }, size, cursor };
  }

  /**
   * Keeps the eraser in step with pdf.js, main and the user:
   * - its button works whenever pdf.js's tools do
   * - another tool turns it off. Pencil's button would turn ink mode off,
   *   since the eraser leaves pdf.js showing Pencil on, so it just stops
   *   erasing. Esc turns it off, unless pdf.js or the page overview used it.
   * - a press on a page starts erasing, and the circle follows the pointer. A
   *   pen's eraser end erases whatever tool is on (startGesture())
   *
   * Its settings are main's, the same in every tab: see followToolSettings().
   *
   * @param {any} app
   */
  function followEraser(app) {
    app.eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
      if (eraserTool) eraserTool.button.disabled = mode === EDITOR_DISABLE;
      if (!erasing) return;
      if (mode === EDITOR_INK) hidePencil();
      else stopErasing(app);
    });
    window.addEventListener(
      "click",
      (event) => {
        if (!erasing || !targetIn(event, "#editorInkButton")) return;
        event.stopImmediatePropagation();
        stopErasing(app, EDITOR_INK);
      },
      true,
    );
    window.addEventListener("keydown", (event) => {
      if (erasing && event.key === "Escape" && !event.defaultPrevented) {
        stopErasing(app, EDITOR_NONE);
      }
    });
    const container = document.getElementById("viewerContainer");
    container?.addEventListener("pointerdown", (event) => startGesture(app, event), true);
    container?.addEventListener("pointermove", (event) => moveCursor(app, event));
    container?.addEventListener("pointerleave", () => {
      if (eraserTool) eraserTool.cursor.hidden = true;
    });
  }

  /**
   * Turns the eraser on, or off to no tool: its button, and Edit > Eraser.
   *
   * @param {any} app
   * @returns {boolean} whether it's on now
   */
  function toggleEraser(app) {
    if (erasing) stopErasing(app, EDITOR_NONE);
    else startErasing(app);
    return erasing;
  }

  /**
   * Turns the eraser on, in pdf.js's ink mode. Strokes Pencil has just drawn
   * become a drawing first, so that the eraser can take them.
   *
   * @param {any} app
   */
  function startErasing(app) {
    const ui = uiManager(app);
    if (erasing || !ui) return;
    // The select and screenshot tools work in ink mode too, which stays.
    stopAreaTool(app);
    erasing = true;
    showEditedFavourite(null);
    showErasing(true);
    updateFavouritesPressed(app);
    logTool(app);
    if (app.pdfViewer.annotationEditorMode === EDITOR_INK) {
      commitDrawing(ui);
      hidePencil();
    } else {
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_INK });
    }
  }

  /**
   * Turns the eraser off.
   *
   * @param {any} app
   * @param {number} [mode] pdf.js's tool from now on: none, after the eraser's
   *   button or Esc, or Pencil, whose ink mode stays. Without it, pdf.js has
   *   changed tools already.
   */
  function stopErasing(app, mode) {
    if (!erasing) return;
    endGesture(app);
    erasing = false;
    if (editedFavourite?.tool === "eraser") showEditedFavourite(null);
    showErasing(false);
    updateFavouritesPressed(app);
    logTool(app);
    if (mode === EDITOR_NONE) {
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_NONE });
    } else if (mode === EDITOR_INK) {
      // pdf.js shows Pencil on again, with its option box.
      document.getElementById("editorInkButton")?.setAttribute("aria-expanded", "true");
    }
  }

  /** @param {boolean} on whether the eraser is on */
  function showErasing(on) {
    document.getElementById("outerContainer")?.classList.toggle("pdflionErasing", on);
    if (!eraserTool) return;
    const { button, box, cursor } = eraserTool;
    button.classList.toggle("toggled", on);
    button.setAttribute("aria-expanded", String(on));
    box.classList.toggle("hidden", !on);
    if (!on) cursor.hidden = true;
    showActiveTool();
    pencilLine = null;
    scheduleLineEnds();
  }

  /**
   * pdf.js's ink mode shows Pencil on, with its option box open. While the
   * eraser is on, overrides.css shows them off, and this says so too.
   */
  function hidePencil() {
    document.getElementById("editorInkButton")?.setAttribute("aria-expanded", "false");
  }

  /**
   * Follows the tool settings main keeps for every tab, which it sends each
   * tab after every change: the eraser's, the select tool's, the pages'
   * colours, pen-only drawing, and the favourites.
   *
   * @param {any} app
   * @returns {Promise<void>} once main has first sent them
   */
  function followToolSettings(app) {
    /**
     * @param {{ eraser: EraserSettings, select?: SelectSettings, pageColors?: PageColors,
     *   colours?: ColourPresets, penOnly: boolean,
     *   penOnlyChosen: boolean, favourites: Favourite[] }} settings
     */
    const show = (settings) => {
      showEraser(settings.eraser);
      showSelect(settings.select);
      showPageColors(settings.pageColors);
      showColours(settings.colours);
      showPenOnly(settings);
      favourites = settings.favourites;
      showFavourites(app);
    };
    window.pdflion.onToolSettingsChange(show);
    return window.pdflion.getToolSettings().then((settings) => {
      if (settings) show(settings);
    });
  }

  /**
   * Shows the eraser's settings, as main sends them.
   *
   * @param {EraserSettings} settings
   */
  function showEraser(settings) {
    eraser = settings;
    if (!eraserTool) return;
    eraserTool.modes[settings.mode].checked = true;
    eraserTool.size.value = String(settings.size);
  }

  /**
   * Has main keep the eraser's settings, which it sends every tab.
   *
   * @param {EraserSettings} settings
   */
  function storeEraser(settings) {
    eraser = settings;
    window.pdflion.setToolSettings({ eraser: settings });
  }

  /**
   * Starts a drag of the eraser on a page: pdf.js gets none of its pointer
   * events, so it neither draws nor selects drawings. Where the pointer is on
   * the page is read as each event comes, and erasing there waits its turn.
   *
   * A pen's eraser end erases too, with the eraser's settings, whatever tool
   * is on, and that tool stays on: pdf.js has the file's drawings as editors
   * while any of its tools is. With no tool on, the eraser end turns the
   * eraser on, and erases once ink mode has them as editors. It stays on, for
   * Undo, which pdf.js takes only while a tool is on.
   *
   * @param {any} app
   * @param {PointerEvent} event
   */
  function startGesture(app, event) {
    const eraserEnd = event.pointerType === "pen" && event.button === PEN_ERASER_BUTTON;
    if (gesture || !(eraserEnd || (erasing && event.button === 0))) return;
    if (isFingerKeptOff(app, event)) return;
    const ui = uiManager(app);
    const place = placeOf(app, event);
    const tool = app.pdfViewer.annotationEditorMode;
    if (!ui || !place || tool === EDITOR_DISABLE) return;
    event.stopPropagation();
    event.preventDefault();
    const inPlace = !erasing && tool !== EDITOR_NONE;
    if (inPlace) {
      commitDrawing(ui);
    } else if (!erasing) {
      const inkMode = new Promise((resolve) => {
        app.eventBus.on("annotationeditormodechanged", resolve, { once: true });
      });
      startErasing(app);
      afterErasing(() => inkMode);
    }
    const listening = new AbortController();
    const started = /** @type {Gesture} */ ({
      pointerId: event.pointerId,
      mode: eraser.mode,
      last: null,
      drawings: new Map(),
      replacements: new Map(),
      redrawing: false,
      listening,
      inPlace,
    });
    gesture = started;
    moveCursor(app, event);
    const options = { capture: true, signal: listening.signal };
    window.addEventListener(
      "pointermove",
      (move) => {
        if (move.pointerId !== started.pointerId) return;
        move.stopPropagation();
        moveCursor(app, move);
        const next = placeOf(app, move);
        afterErasing(() => eraseTo(app, started, next));
      },
      options,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (end) => {
          if (/** @type {PointerEvent} */ (end).pointerId !== started.pointerId) return;
          end.stopPropagation();
          endGesture(app);
        },
        options,
      );
    }
    afterErasing(() => eraseTo(app, started, place));
  }

  /**
   * Ends a drag of the eraser. Once what it erased shows, it's one step to
   * undo, as pdf.js's own Delete is: undoing puts each drawing back as it
   * was, and redoing shows what the eraser left of it again.
   *
   * @param {any} app
   */
  function endGesture(app) {
    if (!gesture) return;
    const ended = gesture;
    ended.listening.abort();
    gesture = null;
    if (ended.inPlace && !erasing && eraserTool) eraserTool.cursor.hidden = true;
    afterErasing(async () => {
      await redraw(app, ended);
      const ui = uiManager(app);
      const changed = [...ended.drawings.values()].filter(
        (drawing) =>
          drawing !== null && !(drawing.shown.length === 1 && drawing.shown[0] === drawing.editor),
      );
      if (!ui || changed.length === 0) return;
      ui.addCommands({
        cmd: () => {
          for (const { editor, shown } of changed) {
            editor.remove();
            for (const piece of shown) restoreEditor(ui, piece);
          }
        },
        undo: () => {
          for (const { editor, shown } of changed) {
            for (const piece of shown) piece.remove();
            restoreEditor(ui, editor);
          }
        },
        mustExec: false,
      });
    });
  }

  /**
   * Runs a step of the eraser's work once the steps before it are done.
   *
   * @param {() => unknown} step
   */
  function afterErasing(step) {
    erasingDone = erasingDone.then(step).catch((error) => {
      console.error("Couldn't erase:", error);
    });
  }

  /**
   * Erases where the eraser passed since it was last on the page, at points
   * half its size apart, so that a fast drag misses nothing.
   *
   * @param {any} app
   * @param {Gesture} drag
   * @param {{ pageIndex: number, point: number[] } | null} place where the
   *   eraser is now, from placeOf()
   */
  function eraseTo(app, drag, place) {
    const { last } = drag;
    drag.last = place;
    if (!place) return;
    const radius = eraser.size / 2;
    const from = last?.pageIndex === place.pageIndex ? last.point : place.point;
    const path = window.PDFLionGeometry.resample([...from, ...place.point], radius / 2);
    for (let i = 0; i < path.length; i += 2) {
      eraseAt(app, drag, place.pageIndex, [path[i], path[i + 1]], radius);
    }
  }

  /**
   * Erases what the eraser touches on a page, centred on a point: the
   * drawings, in Object mode, or the parts of their strokes, in Line mode,
   * which a frame later show as a drawing of what's left.
   *
   * @param {any} app
   * @param {Gesture} drag
   * @param {number} pageIndex
   * @param {number[]} center in PDF coordinates
   * @param {number} radius
   */
  function eraseAt(app, drag, pageIndex, center, radius) {
    const ui = uiManager(app);
    if (!ui) return;
    const { cutStroke, hitsStroke } = window.PDFLionGeometry;
    for (const editor of [...ui.getEditors(pageIndex)]) {
      const drawing = drag.replacements.get(editor) ?? drawingOf(drag, editor);
      if (!drawing || !touches(drawing, center, radius)) continue;
      if (drag.mode === "object" || drawing.highlight) {
        editor.remove();
        drawing.shown = drawing.shown.filter((piece) => piece !== editor);
        continue;
      }
      // A stroke's round ends reach half its thickness past its points.
      const { thickness } = drawing;
      drawing.strokes = drawing.strokes.flatMap((stroke) =>
        hitsStroke(stroke, center, radius, thickness)
          ? cutStroke(stroke, center, radius + thickness / 2)
          : [stroke],
      );
      drawing.cut = true;
      redrawSoon(app, drag);
    }
  }

  /**
   * Shows the drawings a drag has cut at the next frame, rather than at
   * every pointer event.
   *
   * @param {any} app
   * @param {Gesture} drag
   */
  function redrawSoon(app, drag) {
    if (drag.redrawing) return;
    drag.redrawing = true;
    requestAnimationFrame(() => {
      drag.redrawing = false;
      afterErasing(() => redraw(app, drag));
    });
  }

  /**
   * Replaces each drawing the drag cut since it last showed with a drawing
   * for each stroke left of it, with the same colour, thickness and opacity,
   * so that each piece of a cut line is a drawing of its own, which the
   * eraser's Object mode erases alone. A drawing with nothing left goes.
   *
   * @param {any} app
   * @param {Gesture} drag
   */
  async function redraw(app, drag) {
    const ui = uiManager(app);
    if (!ui) return;
    for (const drawing of drag.drawings.values()) {
      if (!drawing?.cut) continue;
      drawing.cut = false;
      const { editor, data, strokes } = drawing;
      const layer = ui.getLayer(editor.pageIndex);
      /** @type {any[]} */
      const pieces = [];
      for (const stroke of layer ? strokes : []) {
        const piece = await layer.deserialize({
          annotationType: EDITOR_INK,
          color: data.color,
          thickness: data.thickness,
          opacity: data.opacity,
          paths: { points: [Float32Array.from(stroke)] },
          // pdf.js replaces it with the box around the stroke.
          rect: data.rect,
          rotation: data.rotation,
        });
        if (piece) pieces.push(piece);
      }
      for (const piece of drawing.shown) piece.remove();
      for (const piece of pieces) {
        addWithoutUndo(layer, piece);
        drag.replacements.set(piece, drawing);
      }
      drawing.shown = pieces;
    }
  }

  /**
   * Adds an editor the eraser built to its page. pdf.js makes adding a new
   * drawing a step to undo of its own (`onceAdded()` in
   * src/display/editor/draw.js, through the layer's addUndoableEditor()), but
   * the eraser's drag is one step, which endGesture() adds.
   *
   * @param {any} layer
   * @param {any} editor
   */
  function addWithoutUndo(layer, editor) {
    layer.addUndoableEditor = () => {};
    try {
      layer.addOrRebuild(editor);
    } finally {
      delete layer.addUndoableEditor;
    }
  }

  /**
   * @param {Gesture} drag
   * @param {any} editor
   * @returns {Drawing | null} its drawing, if it's Pencil's or a highlight:
   *   not a signature, which is a drawing too
   */
  function drawingOf(drag, editor) {
    const { drawings } = drag;
    if (!drawings.has(editor)) {
      drawings.set(editor, editor.editorType === "highlight" ? highlightOf(editor) : inkOf(editor));
    }
    return drawings.get(editor) ?? null;
  }

  /**
   * @param {any} editor
   * @returns {Drawing | null} a Pencil drawing's strokes and look
   */
  function inkOf(editor) {
    const data = editor.editorType === "ink" ? editor.serialize(true) : null;
    if (!data) return null;
    const strokes = data.paths.points;
    return {
      editor,
      data,
      highlight: false,
      quads: [],
      strokes,
      thickness: data.thickness,
      box: boxAround(strokes),
      shown: [editor],
      cut: false,
    };
  }

  /**
   * A highlight's place, which pdf.js serializes only to save it: a free
   * highlight's line, and a text highlight's boxes, in PDF coordinates, as
   * `serialize()` in src/display/editor/highlight.js works them out.
   *
   * @param {any} editor
   * @returns {Drawing | null}
   */
  function highlightOf(editor) {
    const outlines = editor._drawOutlines;
    if (!outlines || editor.isEmpty?.()) return null;
    /** @type {ArrayLike<number>[]} */
    let strokes = [];
    /** @type {ArrayLike<number>[]} */
    const quads = [];
    let thickness = 0;
    if (outlines.isFree) {
      // Its line, as a list of strokes of x, y pairs.
      strokes = [...outlines.serialize(editor.getPDFRect(), editor._drawRotation).points];
      thickness = editor._drawingOptions?.thickness ?? 0;
    } else {
      const points = outlines.serializeQuadPoints(editor.pageTranslation, editor.pageDimensions);
      // Each box's corners: top left, top right, bottom left, bottom right.
      for (let i = 0; i + 7 < points.length; i += 8) {
        quads.push([
          Math.min(points[i], points[i + 2]),
          Math.min(points[i + 1], points[i + 5]),
          Math.max(points[i], points[i + 2]),
          Math.max(points[i + 1], points[i + 5]),
        ]);
      }
    }
    const box = boxAround([...strokes, ...quads]);
    return {
      editor,
      data: null,
      highlight: true,
      quads,
      strokes,
      thickness,
      box,
      shown: [editor],
      cut: false,
    };
  }

  /**
   * @param {Drawing} drawing
   * @param {number[]} center
   * @param {number} radius
   * @returns {boolean} whether an eraser there touches the drawing's ink, or
   *   a text highlight's boxes
   */
  function touches({ strokes, quads, thickness, box: [x1, y1, x2, y2] }, center, radius) {
    const reach = radius + thickness / 2;
    const [x, y] = center;
    if (x < x1 - reach || x > x2 + reach || y < y1 - reach || y > y2 + reach) return false;
    const inQuad = quads.some(([left, bottom, right, top]) => {
      const dx = Math.max(left - x, 0, x - right);
      const dy = Math.max(bottom - y, 0, y - top);
      return dx * dx + dy * dy <= radius * radius;
    });
    return (
      inQuad ||
      strokes.some((stroke) => window.PDFLionGeometry.hitsStroke(stroke, center, radius, thickness))
    );
  }

  /**
   * @param {ArrayLike<number>[]} strokes
   * @returns {[number, number, number, number]} the smallest box around their points
   */
  function boxAround(strokes) {
    const box = /** @type {[number, number, number, number]} */ ([
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
    ]);
    for (const stroke of strokes) {
      for (let i = 0; i + 1 < stroke.length; i += 2) {
        box[0] = Math.min(box[0], stroke[i]);
        box[1] = Math.min(box[1], stroke[i + 1]);
        box[2] = Math.max(box[2], stroke[i]);
        box[3] = Math.max(box[3], stroke[i + 1]);
      }
    }
    return box;
  }

  /**
   * Puts a removed editor back, as pdf.js's own undo of Delete does
   * (`#addEditorToLayer` in src/display/editor/tools.js).
   *
   * @param {any} ui
   * @param {any} editor
   */
  function restoreEditor(ui, editor) {
    const layer = ui.getLayer(editor.pageIndex);
    if (layer) {
      layer.addOrRebuild(editor);
    } else {
      ui.addEditor(editor);
      ui.addToAnnotationStorage(editor);
    }
  }

  /**
   * Shows the eraser's circle where the pointer is, as large as the eraser at
   * the page's zoom, or hides it off the pages: while the eraser is on, and
   * while a pen's eraser end erases with another tool on. A pen hovering
   * over the page moves it too, but not a finger kept off the pages.
   *
   * @param {any} app
   * @param {PointerEvent} event
   */
  function moveCursor(app, event) {
    if (!(erasing || gesture?.inPlace) || !eraserTool || isFingerKeptOff(app, event)) return;
    const { cursor } = eraserTool;
    const place = placeOf(app, event);
    cursor.hidden = !place;
    if (!place) return;
    const diameter = `${eraser.size * place.scale}px`;
    Object.assign(cursor.style, {
      width: diameter,
      height: diameter,
      left: `${event.clientX}px`,
      top: `${event.clientY}px`,
    });
  }

  /**
   * @param {any} app
   * @param {PointerEvent} event
   * @returns {{ pageIndex: number, point: number[], scale: number } | null}
   *   the page under the pointer, the pointer's place on it in PDF
   *   coordinates, and how many pixels a point is there, or null off the pages
   */
  function placeOf(app, { target, clientX, clientY }) {
    const div = /** @type {any} */ (target)?.closest?.(PAGE);
    if (!div) return null;
    const pageIndex = Number(div.dataset.pageNumber) - 1;
    const view = app.pdfViewer.getPageView(pageIndex);
    if (view?.div !== div || !view.viewport) return null;
    const { left, top } = div.getBoundingClientRect();
    const point = view.viewport.convertToPdfPoint(
      clientX - left - div.clientLeft,
      clientY - top - div.clientTop,
    );
    return { pageIndex, point, scale: view.viewport.scale };
  }

  /**
   * Ends Pencil's drawing session, which makes its strokes one drawing, and
   * unselects the drawings. pdf.js's unselectAll() only commits the session
   * when there is one, so it runs twice.
   *
   * @param {any} ui
   */
  function commitDrawing(ui) {
    ui.unselectAll();
    ui.unselectAll();
  }

  /**
   * Adds the select and screenshot tools to the toolbar, after the eraser,
   * built like pdf.js's tools, without option boxes, and the rectangle a
   * drag of them shows, which overrides.css draws.
   *
   * @param {any} app
   * @returns {Record<AreaToolName, HTMLButtonElement> | null}
   */
  function addAreaTools(app) {
    // After pdf.js's text tool, which PDFLion's Text follows (addTextTool()).
    const after =
      document.getElementById("editorFreeText") ??
      document.getElementById("pdflionEditorEraser") ??
      document.getElementById("editorInk");
    const outerContainer = document.getElementById("outerContainer");
    if (!after || !outerContainer) return null;
    /**
     * @param {AreaToolName} name
     * @param {string} id its container's, which its button's adds `Button` to
     * @param {string} label
     */
    const tool = (name, id, label) => {
      const button = makeButton(`${id}Button`, "toolbarButton", label);
      button.disabled = true;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => toggleAreaTool(app, name));
      const container = createElement(
        "div",
        { id, className: "toolbarButtonWithContainer" },
        button,
      );
      return { button, container };
    };
    const select = tool("select", "pdflionEditorSelect", t("selectTool"));
    const screenshot = tool("screenshot", "pdflionEditorScreenshot", t("screenshotTool"));
    selectOptions = addSelectOptions(select.button, select.container);
    after.after(select.container, screenshot.container);
    marquee = createElement("div", { id: "pdflionMarquee", hidden: true });
    outerContainer.append(marquee);
    return { select: select.button, screenshot: screenshot.button };
  }

  /**
   * Adds the select tool's option box, which shows while it's on, as the
   * eraser's does: whether a drag selects what a rectangle reaches, or what
   * a shape drawn by hand around it does, as main keeps it for every tab.
   *
   * @param {HTMLButtonElement} button the tool's
   * @param {HTMLElement} container the button's
   * @returns {{ box: HTMLElement, modes: Record<SelectSettings["mode"], HTMLInputElement> }}
   */
  function addSelectOptions(button, container) {
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", "pdflionEditorSelectParamsToolbar");
    /**
     * @param {SelectSettings["mode"]} mode
     * @param {string} text
     * @param {string} title
     */
    const modeChoice = (mode, text, title) => {
      const input = createElement("input", { type: "radio", name: "pdflionSelectMode", value: mode });
      input.addEventListener("change", () => storeSelect({ mode }));
      return { input, label: createElement("label", { className: "pdflionEraserMode", title }, input, text) };
    };
    const rectangle = modeChoice("rectangle", t("selectRectangle"), t("selectRectangleTitle"));
    const freeform = modeChoice("freeform", t("selectFreeform"), t("selectFreeformTitle"));
    rectangle.input.checked = true;
    const box = createElement(
      "div",
      {
        id: "pdflionEditorSelectParamsToolbar",
        className: "editorParamsToolbar hidden doorHangerRight",
      },
      createElement(
        "div",
        { className: "editorParamsToolbarContainer" },
        createElement(
          "div",
          { className: "editorParamsSetter", role: "radiogroup", ariaLabel: t("selectBy") },
          rectangle.label,
          freeform.label,
        ),
      ),
    );
    container.append(box);
    return { box, modes: { rectangle: rectangle.input, freeform: freeform.input } };
  }

  /**
   * Shows the select tool's settings, as main sends them.
   *
   * @param {SelectSettings | undefined} settings
   */
  function showSelect(settings) {
    selectSettings = settings?.mode === "freeform" ? { mode: "freeform" } : { mode: "rectangle" };
    if (selectOptions) selectOptions.modes[selectSettings.mode].checked = true;
  }

  /**
   * Has main keep the select tool's settings, which it sends every tab.
   *
   * @param {SelectSettings} settings
   */
  function storeSelect(settings) {
    selectSettings = settings;
    logAction("Select by", settings.mode);
    window.pdflion.setToolSettings({ select: settings });
  }

  /**
   * Adds the colours to Pencil's and Highlight's option boxes: the five
   * presets of each, the free colour, and Change Colours. Pencil's free
   * colour is pdf.js's own input, which takes an opacity too where the
   * browser's colour input does. Highlight's is the bridge's, in place of
   * pdf.js's five fixed swatches, which overrides.css hides.
   *
   * A click on a preset chooses it, for new strokes and the selected ones,
   * as pdf.js's own inputs do. With Change Colours on, or on a right click,
   * it opens a colour picker for the preset instead, whose colour replaces
   * it, in every tab, and is chosen.
   *
   * @param {any} app
   * @returns {{ ink: ColourRow, highlight: ColourRow } | null}
   */
  function addColourRows(app) {
    const inkInput = /** @type {HTMLInputElement | null} */ (document.getElementById("editorInkColor"));
    const inkSetter = typeof inkInput?.closest === "function" ? inkInput.closest(".editorParamsSetter") : null;
    const highlightPicker = document.getElementById("editorHighlightColorPicker");
    if (!inkInput || !inkSetter || !highlightPicker) return null;
    const highlightInput = createElement("input", {
      type: "color",
      id: "pdflionHighlightColor",
      className: "editorParamsColor",
      value: highlightColour,
    });
    highlightInput.addEventListener("input", () => useColour(app, "highlight", highlightInput.value));
    const rows = { ink: colourRow(app, "ink", inkInput), highlight: colourRow(app, "highlight", highlightInput) };
    inkSetter.classList.add("pdflionColourSetter");
    inkSetter.append(rows.ink.row);
    highlightPicker.append(rows.highlight.row);
    inkInput.addEventListener("input", () => showChosenColours());
    return rows;
  }

  /**
   * Follows the colours pdf.js says strokes have: the selected one's, and
   * new ones' once none is. Another tool ends Change Colours.
   *
   * @param {any} app
   */
  function followColours(app) {
    app.eventBus.on("annotationeditorparamschanged", (/** @type {{ details?: [number, unknown][] }} */ { details }) => {
      for (const [type, value] of details ?? []) {
        if (type === HIGHLIGHT_COLOR && typeof value === "string") highlightColour = value.toLowerCase();
      }
      showChosenColours();
    });
    // A colour chosen: for new highlights, or the selected one.
    app.eventBus.on("switchannotationeditorparams", (/** @type {{ type: number, value: unknown }} */ { type, value }) => {
      if (type === HIGHLIGHT_COLOR && typeof value === "string") highlightColour = value.toLowerCase();
    });
    app.eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
      showChangingColours("ink", false);
      showChangingColours("highlight", false);
      if (mode === EDITOR_INK || mode === EDITOR_HIGHLIGHT) applyFirstPresets(app);
    });
  }

  /**
   * @param {any} app
   * @param {"ink" | "highlight"} kind
   * @param {HTMLInputElement} free the free colour's input
   * @returns {ColourRow}
   */
  function colourRow(app, kind, free) {
    free.title = t("otherColour");
    free.classList.add("pdflionFreeColour");
    const name = kind === "ink" ? "Ink" : "Highlight";
    const edit = makeButton(`pdflion${name}ChangeColours`, "toolbarButton pdflionChangeColours", t("changeColours"));
    edit.setAttribute("aria-pressed", "false");
    edit.addEventListener("click", () =>
      showChangingColours(kind, edit.getAttribute("aria-pressed") !== "true"),
    );
    // Opens where the preset is, over it, unseen.
    const picker = createElement("input", { type: "color", className: "pdflionPresetPicker", tabIndex: -1 });
    picker.setAttribute("aria-hidden", "true");
    const swatches = colourPresets[kind].map((_, index) => {
      const swatch = createElement("button", { type: "button", className: "pdflionColour" });
      swatch.setAttribute("role", "radio");
      swatch.addEventListener("click", () => {
        if (edit.getAttribute("aria-pressed") === "true") changePreset(kind, index);
        else useColour(app, kind, colourPresets[kind][index]);
      });
      swatch.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        // A long press has no activation, which a picker needs.
        if (navigator.userActivation?.isActive ?? true) changePreset(kind, index);
        else showChangingColours(kind, true);
      });
      return swatch;
    });
    /** @type {number | null} the preset the picker changes */
    let changing = null;
    picker.addEventListener("input", () => {
      if (changing === null) return;
      swatches[changing].style.setProperty("--swatch", picker.value);
      useColour(app, kind, picker.value);
    });
    picker.addEventListener("change", () => {
      if (changing === null) return;
      const presets = { ...colourPresets, [kind]: [...colourPresets[kind]] };
      presets[kind][changing] = picker.value.toLowerCase();
      changing = null;
      showChangingColours(kind, false);
      storeColours(presets);
      useColour(app, kind, picker.value);
    });
    /**
     * @param {"ink" | "highlight"} which
     * @param {number} index
     */
    const changePreset = (which, index) => {
      const swatch = swatches[index];
      Object.assign(picker.style, { left: `${swatch.offsetLeft}px`, top: `${swatch.offsetTop}px` });
      picker.value = colourPresets[which][index];
      changing = index;
      openPicker(picker);
    };
    const row = createElement(
      "div",
      { className: "pdflionColours", role: "radiogroup", ariaLabel: plainLabel(t("menuStrokeColour")) },
      ...swatches,
      free,
      edit,
      picker,
    );
    return { row, swatches, free, edit, picker };
  }

  /**
   * Opens a colour input's picker, which needs the user's activation.
   *
   * @param {HTMLInputElement} input
   */
  function openPicker(input) {
    try {
      input.showPicker();
    } catch {
      input.click();
    }
  }

  /**
   * Gives new strokes of a kind, and the selected ones, a colour, as pdf.js's
   * own inputs do, and shows it in the option box.
   *
   * @param {any} app
   * @param {"ink" | "highlight"} kind
   * @param {string} hex `#rrggbb`
   */
  function useColour(app, kind, hex) {
    const colour = hex.toLowerCase();
    const type = kind === "ink" ? INK_COLOR : HIGHLIGHT_COLOR;
    if (kind === "highlight") highlightColour = colour;
    const index = colourPresets[kind].indexOf(colour);
    logAction("Colour", `${kind} ${index < 0 ? "other" : `preset ${index + 1}`}`);
    app.eventBus.dispatch("switchannotationeditorparams", { source: null, type, value: colour });
    // pdf.js updates its option boxes only for a selected stroke's colour.
    app.eventBus.dispatch("annotationeditorparamschanged", { source: null, details: [[type, colour]] });
    showChosenColours();
    updateFavouritesPressed(app);
  }

  /**
   * @param {"ink" | "highlight"} kind
   * @returns {string | null} the colour new strokes of that kind take, or
   *   the selected one has
   */
  function currentColour(kind) {
    if (kind === "highlight") return highlightColour;
    const input = /** @type {HTMLInputElement | null} */ (document.getElementById("editorInkColor"));
    return input ? (inkColor(input.value, null)?.color ?? null) : null;
  }

  /** Shows the presets, and which colour is chosen: a preset, or the free colour. */
  function showChosenColours() {
    if (!colourRows) return;
    for (const kind of /** @type {const} */ (["ink", "highlight"])) {
      const { swatches, free } = colourRows[kind];
      const current = currentColour(kind);
      const chosen = current ? colourPresets[kind].indexOf(current) : -1;
      swatches.forEach((swatch, index) => {
        const colour = colourPresets[kind][index];
        const label = plainLabel(t(`menuStrokeColour${colourName(colour)}`));
        swatch.style.setProperty("--swatch", colour);
        swatch.title = label;
        swatch.setAttribute("aria-label", label);
        swatch.setAttribute("aria-checked", String(index === chosen));
      });
      free.classList.toggle("pdflionChosen", !!current && chosen < 0);
      if (kind === "highlight" && current) free.value = current;
    }
  }

  /**
   * @param {"ink" | "highlight"} kind
   * @param {boolean} on whether a click on a preset changes it
   */
  function showChangingColours(kind, on) {
    const row = colourRows?.[kind];
    if (!row) return;
    row.edit.setAttribute("aria-pressed", String(on));
    row.edit.classList.toggle("toggled", on);
    row.edit.title = on ? t("changeColoursHint") : t("changeColours");
    row.row.classList.toggle("pdflionChanging", on);
  }

  /**
   * Shows the colours main keeps for every tab.
   *
   * @param {ColourPresets | undefined} colours
   */
  function showColours(colours) {
    const valid = (/** @type {unknown} */ list) =>
      Array.isArray(list) && list.length === DEFAULT_COLOURS.ink.length && list.every((hex) => /^#[0-9a-f]{6}$/i.test(hex));
    if (!colours || !valid(colours.ink) || !valid(colours.highlight)) return;
    colourPresets = {
      ink: colours.ink.map((hex) => hex.toLowerCase()),
      highlight: colours.highlight.map((hex) => hex.toLowerCase()),
    };
    coloursShown = true;
    showChosenColours();
  }

  /**
   * New drawings and highlights take the first preset of their kind, once
   * per tab, unless a colour was chosen before, as Pencil or Highlight
   * first goes on: pdf.js sets up their defaults only with the first page's
   * editing layer.
   *
   * @param {any} app
   */
  function applyFirstPresets(app) {
    const ui = uiManager(app);
    if (presetsApplied || !coloursShown || !ui) return;
    presetsApplied = true;
    if (ui.hasSelection) return;
    for (const kind of /** @type {const} */ (["ink", "highlight"])) {
      const [first] = colourPresets[kind];
      if (currentColour(kind) === PDFJS_COLOURS[kind] && first !== PDFJS_COLOURS[kind]) {
        useColour(app, kind, first);
      }
    }
  }

  /**
   * Has main keep Pencil's and Highlight's colours, which it sends every tab.
   *
   * @param {ColourPresets} colours
   */
  function storeColours(colours) {
    colourPresets = colours;
    showChosenColours();
    logAction("Colours", "changed");
    window.pdflion.setToolSettings({ colours });
  }

  /**
   * Hides pdf.js's Stamp tool, Add Image, whose images come from the page
   * menu's Add Image from File… and Paste instead, where the menu opened,
   * and which then show in the select tool, to move and resize them. pdf.js
   * never shows the tool by itself; overrides.css hides it too.
   */
  function hideStampTool() {
    const stamp = document.getElementById("editorStamp");
    if (stamp) stamp.hidden = true;
  }

  /**
   * A text box of PDFLion's, open for editing on a page: its place and size
   * in PDF coordinates, and its elements in the page's editing layer.
   *
   * @typedef {object} TextBox
   * @property {number} pageIndex the page shown
   * @property {number} x its left, in PDF coordinates
   * @property {number} top its top
   * @property {number} width in points
   * @property {number} minHeight in points: it's at least as high as its text
   * @property {string} name the annotation's NM, which it keeps
   * @property {string | null} replacing the NM of the annotation it edits
   * @property {number[] | null} savedRect that annotation's Rect, which the
   *   page still draws, and `cover` hides
   * @property {HTMLCanvasElement | null} cover the page without annotations
   *   over savedRect, while the box is open (coverSavedBox())
   * @property {string | null} background #rrggbb, or null for none
   * @property {string | null} original the box as it was opened, as saved
   * @property {HTMLElement} root
   * @property {HTMLElement} content the contenteditable
   * @property {HTMLElement} bar the formatting buttons
   */

  /** @type {TextBox | null} */
  let textBox = null;

  /** Settles once the text box last closed is saved, or wasn't. */
  let textSaved = Promise.resolve();

  /** Whether the open text box has text the document doesn't have yet. */
  let textBoxEdited = false;

  /** The colour and size new text starts in, as last chosen. */
  const textStyle = { color: "#000000", size: 12 };

  /**
   * PDFLion's text boxes in the document as loaded, by their page in it,
   * read with @cantoo/pdf-lib once the text tool goes on, so that a tap on
   * one opens it at once, in the tap, as iPadOS shows its keyboard then.
   * @type {{ pdfDocument: any, pages: Map<number, SavedTextBox[]> | null, ready: Promise<void> } | null}
   */
  let textIndex = null;

  /**
   * @typedef {object} SavedTextBox
   * @property {string} name its NM
   * @property {number[]} rect x1, y1, x2, y2
   * @property {any} model
   * @property {number} width
   * @property {number} minHeight
   * @property {string | null} background #rrggbb, or null for none
   */

  /**
   * Adds PDFLion's text tool in place of pdf.js's, which overrides.css hides:
   * pdf.js's text boxes hold plain text in one size and colour, sized to it.
   *
   * @param {any} app
   * @returns {HTMLButtonElement | null}
   */
  function addTextTool(app) {
    const freeText = document.getElementById("editorFreeText");
    if (!freeText) return null;
    freeText.hidden = true;
    const button = makeButton("pdflionEditorTextButton", "toolbarButton", t("textTool"));
    button.disabled = true;
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => toggleAreaTool(app, "text"));
    freeText.after(
      createElement("div", { id: "pdflionEditorText", className: "toolbarButtonWithContainer" }, button),
    );
    return button;
  }

  /**
   * Follows what the text tool needs: a click on a page opens a text box,
   * a drag of a saved one opens and moves it, a press elsewhere closes the
   * open one, which saves it, and zooming, turning and rendering place it
   * again.
   *
   * @param {any} app
   */
  function followTextBoxes(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    /** @type {{ down: PointerEvent, place: Place } | null} */
    let tap = null;
    // Before pdf.js's and the select tool's, as the area tools' presses.
    window.addEventListener(
      "pointerdown",
      (event) => {
        tap = null;
        if (textBox && !targetIn(event, TEXT_BOX) && !targetIn(event, ".pdflionTextMenu")) {
          // A press elsewhere ends the box, and only that, on the pages.
          const onPage = targetIn(event, PAGE);
          closeTextBox(app);
          if (onPage && areaTool === "text") {
            event.stopPropagation();
            event.preventDefault();
          }
          return;
        }
        if (areaTool !== "text" || event.button !== 0 || targetIn(event, TEXT_BOX)) return;
        if (!targetIn(event, PAGE) || isFingerKeptOff(app, event)) return;
        const place = placeOf(app, event);
        if (!place) return;
        event.stopPropagation();
        event.preventDefault();
        tap = { down: event, place };
        indexTextBoxes(app);
      },
      true,
    );
    // A drag that starts on a saved box opens it, and moves it on from there.
    window.addEventListener(
      "pointermove",
      (event) => {
        if (!tap || areaTool !== "text" || textBox) return;
        const { down, place } = tap;
        if (event.pointerId !== down.pointerId || !event.buttons) return;
        if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) <= CLICK_SLOP) return;
        // Just after a save, the boxes are still being read: the next move looks again.
        if (!textBoxAt(app, place)) return;
        tap = null;
        openTextAt(app, place);
        if (textBox) dragTextBox(app, textBox, down, "move");
      },
      true,
    );
    window.addEventListener("pointercancel", () => (tap = null), true);
    // The box opens in the click, where iPadOS shows the keyboard for it.
    window.addEventListener(
      "click",
      (event) => {
        const pressed = tap;
        tap = null;
        if (!pressed || areaTool !== "text" || textBox) return;
        if (Math.hypot(event.clientX - pressed.down.clientX, event.clientY - pressed.down.clientY) > CLICK_SLOP) return;
        event.stopPropagation();
        indexTextBoxes(app);
        openTextAt(app, pressed.place);
        if (textIndex?.pages) return;
        // Just after a save, the boxes are still being read. The box opens
        // in the tap all the same, where iPadOS shows the keyboard, and
        // becomes the saved one there, if there is one, once they're read.
        const opened = textBox;
        textIndex?.ready.then(() => {
          const saved = textBoxAt(app, pressed.place);
          if (saved && opened && textBox === opened && !textBoxEdited) adoptSavedBox(app, opened, saved);
        });
      },
      true,
    );
    for (const name of ["scalechanging", "rotationchanging", "pagerendered"]) {
      app.eventBus.on(name, () => requestAnimationFrame(() => placeTextBox(app)));
    }
    app.eventBus.on("pagerendered", () => requestAnimationFrame(() => keepSavedBoxCovered(app)));
    app.eventBus.on("annotationlayerrendered", (/** @type {any} */ event) => hideTextPopups(event.source?.div));
    document.addEventListener("selectionchange", () => showTextState());
  }

  /**
   * Keeps pdf.js from showing a text box's text again in a comment popup, as
   * it does for a FreeText annotation with Contents or RC, which PDFLion's
   * boxes have for other apps: a FreeText's text shows on the page already.
   *
   * @param {HTMLElement | undefined} page a page view's div
   */
  function hideTextPopups(page) {
    const layer = page?.querySelector(".annotationLayer");
    if (!layer) return;
    for (const element of layer.querySelectorAll(".freeTextAnnotation[data-annotation-id]")) {
      const id = element.getAttribute("data-annotation-id");
      element.classList.remove("popupTriggerArea");
      element.removeAttribute("aria-haspopup");
      for (const popup of layer.querySelectorAll(".popupAnnotation")) {
        if (popup.getAttribute("data-annotation-id") === `popup_${id}`) popup.classList.add("pdflionNoPopup");
      }
    }
  }

  /**
   * Opens the text box a place has, or a new one there, for a tap.
   *
   * @param {any} app
   * @param {Place} place
   */
  function openTextAt(app, place) {
    const saved = textBoxAt(app, place);
    if (saved) {
      const [x1, , , y2] = saved.rect;
      openTextBox(app, {
        pageIndex: place.pageIndex,
        x: x1,
        top: y2,
        width: saved.width,
        minHeight: saved.minHeight,
        model: saved.model,
        name: saved.name,
        replacing: saved.name,
        savedRect: saved.rect,
        background: saved.background,
      });
      return;
    }
    const view = app.pdfViewer.getPageView(place.pageIndex);
    const [, , right] = view.pdfPage.view;
    const [x, top] = place.point;
    const room = right - x - TEXT_MARGIN;
    openTextBox(app, {
      pageIndex: place.pageIndex,
      x,
      top,
      width: Math.max(Math.min(TEXT_WIDTH, room), TEXT_MIN_WIDTH),
      minHeight: 0,
      model: { blocks: [{ list: null, runs: [{ ...textStyle, text: "" }] }] },
      name: `pdflion-${crypto.randomUUID()}`,
      replacing: null,
      savedRect: null,
      background: null,
    });
  }

  /**
   * @returns {Favourite} the text tool with the colour and size of the text
   *   at the open box's caret, or those new text starts in
   */
  function textFavourite() {
    const node = document.getSelection()?.anchorNode;
    const element = node?.nodeType === ELEMENT_NODE ? /** @type {Element} */ (node) : node?.parentElement;
    if (textBox && element && textBox.content.contains(element)) {
      const { color, size } = styleOf(element, textBox.content);
      return { tool: "freetext", color, size };
    }
    return { tool: "freetext", color: textStyle.color, size: textStyle.size };
  }

  /**
   * Makes a new box that's still empty the saved one it was opened over,
   * with its text, place and size, keeping the focus and the keyboard.
   *
   * @param {any} app
   * @param {TextBox} box
   * @param {SavedTextBox} saved
   */
  function adoptSavedBox(app, box, saved) {
    const [x1, , , y2] = saved.rect;
    Object.assign(box, {
      x: x1,
      top: y2,
      width: saved.width,
      minHeight: saved.minHeight,
      name: saved.name,
      replacing: saved.name,
      savedRect: saved.rect,
      background: saved.background,
      original: originalOf(saved.model, x1, y2, saved.width, saved.minHeight, saved.background),
    });
    showTextModel(box.content, saved.model);
    showTextBackground(box);
    placeTextBox(app);
    coverSavedBox(app, box);
    const range = document.createRange();
    range.selectNodeContents(box.content);
    range.collapse(false);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    showTextState();
  }

  /**
   * @param {any} app
   * @param {Place} place
   * @returns {SavedTextBox | null} the text box of PDFLion's at the place, the
   *   one on top
   */
  function textBoxAt(app, place) {
    const pages = textIndex?.pdfDocument === app.pdfDocument ? textIndex?.pages : null;
    if (!pages) return null;
    // While pages are moved, copied or deleted, the document's order differs.
    const mapping = hasPageChanges(app) ? app.pdfDocument.pagesMapper.getMapping() : null;
    const page = mapping ? mapping[place.pageIndex] - 1 : place.pageIndex;
    const [x, y] = place.point;
    const boxes = pages.get(page) ?? [];
    return [...boxes].reverse().find(({ rect: [x1, y1, x2, y2] }) => x >= x1 && x <= x2 && y >= y1 && y <= y2) ?? null;
  }

  /**
   * Reads PDFLion's text boxes from the document as loaded, once for each
   * document, in the background.
   *
   * @param {any} app
   */
  function indexTextBoxes(app) {
    const { pdfDocument } = app;
    if (!pdfDocument || textIndex?.pdfDocument === pdfDocument) return;
    const index = {
      pdfDocument,
      pages: /** @type {Map<number, SavedTextBox[]> | null} */ (null),
      ready: Promise.resolve(),
    };
    textIndex = index;
    index.ready = (async () => {
      const lib = await loadPdfLib();
      const document = await lib.PDFDocument.load(await pdfDocument.getData(), {
        updateMetadata: false,
        ignoreEncryption: true,
      });
      /** @type {Map<number, SavedTextBox[]>} */
      const pages = new Map();
      document.getPages().forEach((/** @type {any} */ page, /** @type {number} */ number) => {
        for (const dict of annotationsOf(page, lib)) {
          const saved = savedTextBox(dict, lib);
          if (!saved) continue;
          if (!pages.has(number)) pages.set(number, []);
          pages.get(number)?.push(saved);
        }
      });
      index.pages = pages;
    })().catch((error) => {
      console.warn("Couldn't read the text boxes:", error);
      index.pages = new Map();
    });
  }

  /**
   * @param {any} page a PDFPage of @cantoo/pdf-lib
   * @param {any} lib
   * @returns {any[]} its annotations' dictionaries
   */
  function annotationsOf(page, lib) {
    const annots = page.node.Annots();
    if (!annots) return [];
    const dicts = [];
    for (let i = 0; i < annots.size(); i++) {
      const dict = page.doc.context.lookup(annots.get(i));
      if (dict instanceof lib.PDFDict) dicts.push(dict);
    }
    return dicts;
  }

  /**
   * @param {any} dict an annotation's dictionary
   * @param {any} lib
   * @returns {SavedTextBox | null} PDFLion's text box it is, if it is one
   */
  function savedTextBox(dict, lib) {
    const data = dict.get(lib.PDFName.of(TEXT_KEY));
    const name = dict.get(lib.PDFName.of("NM"));
    const rect = dict.get(lib.PDFName.of("Rect"));
    if (!data?.decodeText || !name?.decodeText || !(rect instanceof lib.PDFArray)) return null;
    try {
      const parsed = JSON.parse(data.decodeText());
      const numbers = rect.asArray().map((/** @type {any} */ value) => value.asNumber?.());
      if (numbers.length !== 4 || numbers.some((value) => !Number.isFinite(value))) return null;
      const [x1, y1, x2, y2] = numbers;
      return {
        name: name.decodeText(),
        rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
        model: window.PDFLionRichText.normalize(parsed.model),
        width: Number(parsed.width) > 0 ? Number(parsed.width) : Math.abs(x2 - x1),
        minHeight: Number(parsed.minHeight) >= 0 ? Number(parsed.minHeight) : 0,
        background: window.PDFLionRichText.isColour(parsed.background) ? parsed.background.toLowerCase() : null,
      };
    } catch {
      return null;
    }
  }

  /**
   * Opens a text box on a page, with its formatting buttons, and puts the
   * caret at the end of its text.
   *
   * @param {any} app
   * @param {{ pageIndex: number, x: number, top: number, width: number, minHeight: number,
   *   model: any, name: string, replacing: string | null, savedRect: number[] | null,
   *   background: string | null }} options
   */
  function openTextBox(app, { pageIndex, x, top, width, minHeight, model, name, replacing, savedRect, background }) {
    const layer = uiManager(app)?.getLayer(pageIndex)?.div;
    if (!layer) return;
    const RichText = window.PDFLionRichText;
    const normal = RichText.normalize(model);
    const content = createElement("div", {
      className: "pdflionTextContent",
      contentEditable: "true",
      spellcheck: true,
    });
    content.setAttribute("role", "textbox");
    content.setAttribute("aria-multiline", "true");
    content.setAttribute("aria-label", t("textTool"));
    showTextModel(content, normal);
    const handles = ["n", "ne", "e", "se", "s", "sw", "w", "nw"].map((edge) => {
      const handle = createElement("div", { className: "pdflionTextHandle", ariaHidden: "true" });
      handle.dataset.edge = edge;
      return handle;
    });
    const bar = addTextBar(app);
    const root = createElement(
      "div",
      { className: "pdflionTextBox" },
      content,
      ...handles,
      bar,
    );
    layer.append(root);
    textBox = {
      pageIndex,
      x,
      top,
      width,
      minHeight,
      name,
      replacing,
      savedRect,
      cover: null,
      background,
      original: replacing ? originalOf(normal, x, top, width, minHeight, background) : null,
      root,
      content,
      bar,
    };
    textBoxEdited = false;
    followTextBox(app, textBox, handles);
    showTextBackground(textBox);
    placeTextBox(app);
    coverSavedBox(app, textBox);
    content.focus({ preventScroll: true });
    const range = document.createRange();
    range.selectNodeContents(content);
    range.collapse(false);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    showTextState();
    logAction("Text box", replacing ? "opened" : "new");
  }

  /**
   * @param {any} model
   * @param {number} x
   * @param {number} top
   * @param {number} width
   * @param {number} minHeight
   * @param {string | null} background
   * @returns {string} a box as closeTextBox() compares it with how it was opened
   */
  function originalOf(model, x, top, width, minHeight, background) {
    return JSON.stringify({ model, x, top, width, minHeight, background });
  }

  /**
   * Hides the saved annotation an open box edits, which pdf.js draws in the
   * page's canvas, as it can't make it an editor: a canvas over its Rect
   * shows the page there rendered without annotations, below Pencil's
   * drawings and the box. So the box can be moved off it, and have no
   * background. Made again when the page is rendered anew, as at a zoom.
   *
   * @param {any} app
   * @param {TextBox} box
   */
  async function coverSavedBox(app, box) {
    const view = app.pdfViewer.getPageView(box.pageIndex);
    if (!box.savedRect || !view?.pdfPage || !view.div || textBox !== box) return;
    const { viewport } = view;
    const [x1, y1, x2, y2] = box.savedRect;
    const [ax, ay] = viewport.convertToViewportPoint(x1, y1);
    const [bx, by] = viewport.convertToViewportPoint(x2, y2);
    // A pixel more each way, for the edges' antialiasing.
    const x = Math.floor(Math.min(ax, bx)) - 1;
    const y = Math.floor(Math.min(ay, by)) - 1;
    const width = Math.ceil(Math.max(ax, bx)) + 1 - x;
    const height = Math.ceil(Math.max(ay, by)) + 1 - y;
    const ratio = window.devicePixelRatio || 1;
    const canvas = createElement("canvas", { className: "pdflionTextCover", ariaHidden: "true" });
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    const key = `${viewport.scale}/${viewport.rotation}`;
    canvas.dataset.key = key;
    try {
      await view.pdfPage.render({
        canvasContext: canvas.getContext("2d"),
        viewport: view.pdfPage.getViewport({
          scale: viewport.scale * ratio,
          rotation: viewport.rotation,
          offsetX: -x * ratio,
          offsetY: -y * ratio,
        }),
        annotationMode: ANNOTATIONS_DISABLED,
        background: "white",
      }).promise;
    } catch (error) {
      console.warn("Couldn't hide the saved text box:", error);
      return;
    }
    // The box may have closed, or the page been zoomed, meanwhile.
    if (textBox !== box || view.viewport.scale !== viewport.scale || view.viewport.rotation !== viewport.rotation) {
      return;
    }
    setStyles(canvas, {
      left: `${(100 * x) / viewport.width}%`,
      top: `${(100 * y) / viewport.height}%`,
      width: `${(100 * width) / viewport.width}%`,
      height: `${(100 * height) / viewport.height}%`,
    });
    box.cover?.remove();
    box.cover = canvas;
    // Above the page's canvas, and below the drawings and the editing layer,
    // which stack at 1 and 0 after it (overrides.css).
    const wrapper = view.div.querySelector(".canvasWrapper");
    if (wrapper) wrapper.after(canvas);
    else view.div.prepend(canvas);
  }

  /**
   * Covers the open box's saved annotation again if pdf.js rendered its page
   * anew, at another zoom or turn, or after it dropped the cover.
   *
   * @param {any} app
   */
  function keepSavedBoxCovered(app) {
    const box = textBox;
    if (!box?.savedRect) return;
    const view = app.pdfViewer.getPageView(box.pageIndex);
    if (!view?.div) return;
    const key = `${view.viewport.scale}/${view.viewport.rotation}`;
    if (box.cover?.dataset.key === key && view.div.contains(box.cover)) return;
    coverSavedBox(app, box);
  }

  /**
   * Follows the open box: typing, pasting, which takes plain text, copying,
   * which is the browser's rather than pdf.js's, its handles, which resize
   * it, and its frame, which moves it.
   *
   * @param {any} app
   * @param {TextBox} box
   * @param {HTMLElement[]} handles
   */
  function followTextBox(app, box, handles) {
    const { root, content } = box;
    content.addEventListener("input", () => {
      if (!textBoxEdited) {
        textBoxEdited = true;
        updateEdited(app);
      }
      placeTextBox(app);
    });
    content.addEventListener("paste", (event) => {
      // pdf.js's paste on document would take it, and HTML from elsewhere
      // would bring styles the box can't save.
      event.preventDefault();
      event.stopPropagation();
      const text = event.clipboardData?.getData("text/plain") ?? "";
      if (text) document.execCommand("insertText", false, text);
    });
    for (const type of ["copy", "cut"]) {
      // pdf.js's copy on document would copy its selected editors instead.
      content.addEventListener(type, (event) => event.stopPropagation());
    }
    content.addEventListener("keydown", (event) => {
      // pdf.js's editor shortcuts on window would take Space and Enter, to
      // add one of its editors, and the arrows, to move them.
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        closeTextBox(app);
      }
    });
    for (const handle of handles) {
      handle.addEventListener("pointerdown", (event) => dragTextBox(app, box, event, handle.dataset.edge ?? ""));
    }
    root.addEventListener("pointerdown", (event) => {
      if (event.target === root) dragTextBox(app, box, event, "move");
    });
  }

  /**
   * Resizes the box by an edge or a corner, or moves it by its frame, as
   * the pointer drags, kept on the page and at least TEXT_MIN_WIDTH wide.
   *
   * @param {any} app
   * @param {TextBox} box
   * @param {PointerEvent} down
   * @param {string} edge n, ne, e, se, s, sw, w, nw, or move
   */
  function dragTextBox(app, box, down, edge) {
    if (down.button !== 0) return;
    down.preventDefault();
    down.stopPropagation();
    const layer = box.root.parentElement;
    const view = app.pdfViewer.getPageView(box.pageIndex);
    if (!layer || !view?.pdfPage) return;
    const [left, bottom, right, top] = view.pdfPage.view;
    const scale = layer.offsetWidth / (right - left);
    const [startX, startY] = layerPoint(layer, down);
    const start = { x: box.x, top: box.top, width: box.width, height: box.content.offsetHeight };
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener(
      "pointermove",
      (move) => {
        if (move.pointerId !== down.pointerId) return;
        const [atX, atY] = layerPoint(layer, move);
        // In points, down the page as positive.
        const dx = (atX - startX) / scale;
        const dy = (atY - startY) / scale;
        if (edge === "move") {
          box.x = Math.min(Math.max(start.x + dx, left), right - start.width);
          box.top = Math.max(Math.min(start.top - dy, top), bottom + start.height);
        } else {
          if (edge.includes("e")) box.width = Math.min(Math.max(start.width + dx, TEXT_MIN_WIDTH), right - start.x);
          if (edge.includes("w")) {
            const width = Math.min(Math.max(start.width - dx, TEXT_MIN_WIDTH), start.x + start.width - left);
            box.x = start.x + start.width - width;
            box.width = width;
          }
          if (edge.includes("s")) box.minHeight = Math.max(start.height + dy, 0);
          if (edge.includes("n")) {
            const height = Math.max(start.height - dy, 0);
            box.top = Math.min(start.top - start.height + height, top);
            box.minHeight = box.top - (start.top - start.height);
          }
        }
        textBoxEdited = true;
        placeTextBox(app);
      },
      { signal, capture: true },
    );
    const end = (/** @type {PointerEvent} */ up) => {
      if (up.pointerId !== down.pointerId) return;
      listening.abort();
      updateEdited(app);
      box.content.focus({ preventScroll: true });
    };
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(type, /** @type {EventListener} */ (end), { signal, capture: true });
    }
  }

  /**
   * Places the open box on its page, in percent of the page, and scales its
   * text, laid out in points, to the page's zoom. It goes back into the
   * page's editing layer if pdf.js made the layer anew.
   *
   * @param {any} app
   */
  function placeTextBox(app) {
    const box = textBox;
    if (!box) return;
    const layer = uiManager(app)?.getLayer(box.pageIndex)?.div;
    const view = app.pdfViewer.getPageView(box.pageIndex);
    if (!layer || !view?.pdfPage) return;
    if (box.root.parentElement !== layer) layer.append(box.root);
    const [left, , right, top] = view.pdfPage.view;
    const [, bottom] = view.pdfPage.view;
    const [width, height] = [right - left, top - bottom];
    const scale = layer.offsetWidth / width || 1;
    const { root, content } = box;
    setStyles(content, {
      width: `${box.width}px`,
      minHeight: `${box.minHeight}px`,
      transform: `scale(${scale})`,
      backgroundColor: box.background ?? "transparent",
    });
    setStyles(root, {
      left: `${(100 * (box.x - left)) / width}%`,
      top: `${(100 * (top - box.top)) / height}%`,
      width: `${box.width * scale}px`,
      height: `${content.offsetHeight * scale}px`,
    });
  }

  /**
   * Sets the styles that differ, so that the box's contenteditable keeps the
   * browser's styles for what's typed next, which a change to it ends.
   *
   * @param {HTMLElement} element
   * @param {Record<string, string>} styles
   */
  function setStyles(element, styles) {
    for (const [name, value] of Object.entries(styles)) {
      const style = /** @type {any} */ (element.style);
      if (style[name] !== value) style[name] = value;
    }
  }

  /**
   * Closes the open box, and saves it in the document, as an annotation of
   * PDFLion's, if it changed: an empty one goes, and so does the annotation
   * it was opened from.
   *
   * @param {any} app
   * @returns {Promise<void>} once it's saved, or wasn't
   */
  function closeTextBox(app) {
    const box = textBox;
    if (!box) return textSaved;
    textBox = null;
    closeTextMenus();
    const RichText = window.PDFLionRichText;
    const model = RichText.withoutCarets(readTextModel(box.content));
    const { x, top, width, background } = box;
    const minHeight = Math.min(box.minHeight, Math.max(box.content.offsetHeight, 0));
    textBoxEdited = false;
    const json = originalOf(model, x, top, width, box.minHeight, background);
    const empty = RichText.isEmpty(model);
    if (json === box.original || (empty && !box.replacing)) {
      box.root.remove();
      box.cover?.remove();
      updateEdited(app);
      logAction("Text box", "closed, unchanged");
      return textSaved;
    }
    // Saving reopens the document, whose pages pdf.js empties and draws
    // again: they show as they are, the box as it was typed, until then.
    const thaw = freezeView(app);
    box.root.remove();
    const geometry = { x, top, width, minHeight: Math.max(minHeight, box.minHeight), background };
    textSaved = textSaved.then(async () => {
      try {
        while (busy) await new Promise((resolve) => setTimeout(resolve, 50));
        const changed = await runPageChange(app, () =>
          changeDocument(
            app,
            app.page,
            (bytes) =>
              updateDocument(bytes, (document, lib) =>
                writeTextBox(document, lib, box.pageIndex, box, empty ? null : model, geometry),
              ),
            { bookmark: app.pdfViewer._location?.pdfOpenParams?.replace(/^#/, "") },
          ),
        );
        logAction("Text box", changed ? (empty ? "removed" : "saved") : "not saved");
      } finally {
        // Kept till now, so that the saved box doesn't show where it was
        // while the document changes.
        box.cover?.remove();
        updateEdited(app);
        void thaw();
      }
    });
    return textSaved;
  }

  /**
   * Writes a text box into a page as a FreeText annotation, replacing the
   * one it was opened from, if any: its appearance stream draws the text in
   * the standard fonts, RC has it as rich text and Contents as plain text,
   * for other apps, and TEXT_KEY has the model, to edit it again. It's
   * locked, and locked contents, so that pdf.js never makes it one of its
   * own text boxes, which hold plain text, and draws it as it's saved.
   *
   * @param {any} document the PDFDocument
   * @param {any} lib @cantoo/pdf-lib
   * @param {number} pageIndex
   * @param {TextBox} box
   * @param {any} model null to remove the box
   * @param {{ x: number, top: number, width: number, minHeight: number, background: string | null }} geometry
   */
  async function writeTextBox(document, lib, pageIndex, box, model, geometry) {
    const RichText = window.PDFLionRichText;
    const page = document.getPage(pageIndex);
    const { context } = document;
    if (box.replacing) {
      const annots = page.node.Annots();
      for (let i = (annots?.size() ?? 0) - 1; i >= 0; i--) {
        const dict = context.lookup(annots.get(i));
        const name = dict instanceof lib.PDFDict ? dict.get(lib.PDFName.of("NM")) : null;
        if (name?.decodeText?.() === box.replacing && dict.get(lib.PDFName.of(TEXT_KEY))) annots.remove(i);
      }
    }
    if (!model) return;
    /** @type {Record<string, any>} */
    const fonts = {};
    for (const name of Object.values(RichText.FONTS)) fonts[name] = await document.embedFont(name);
    // The standard fonts draw WinAnsi's characters alone.
    const drawable = new Set(fonts[RichText.FONTS.regular].getCharacterSet());
    const text = (/** @type {string} */ value) =>
      [...value].map((c) => (drawable.has(c.codePointAt(0) ?? 0) || /\s/.test(c) ? c : "?")).join("");
    const shown = RichText.normalize({
      blocks: model.blocks.map((/** @type {any} */ block) => ({
        ...block,
        runs: block.runs.map((/** @type {any} */ run) => ({ ...run, text: text(run.text) })),
      })),
    });
    const measure = (/** @type {string} */ value, /** @type {string} */ font, /** @type {number} */ size) =>
      fonts[font].widthOfTextAtSize(value, size);
    const laid = RichText.layout(shown, geometry.width, measure);
    const height = Math.max(geometry.minHeight, laid.height, 1);
    /** @type {Record<string, string>} */
    const names = {};
    /** @type {Record<string, any>} */
    const resources = {};
    Object.values(RichText.FONTS).forEach((font, i) => {
      names[font] = `PLF${i}`;
      resources[`PLF${i}`] = fonts[font].ref;
    });
    const drawn = RichText.contentStream(
      laid,
      height,
      (/** @type {string} */ value, /** @type {string} */ font) => fonts[font].encodeText(value).toString(),
      names,
    );
    const { background } = geometry;
    const operators = background
      ? `${RichText.backgroundStream(background, geometry.width, height)}\n${drawn}`
      : drawn;
    const appearance = context.flateStream(operators, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, geometry.width, height],
      Resources: { Font: resources },
    });
    const { x, top, width } = geometry;
    const annotation = context.obj({
      Type: "Annot",
      Subtype: "FreeText",
      Rect: [x, top - height, x + width, top],
      F: TEXT_FLAGS,
      NM: lib.PDFHexString.fromText(box.name),
      M: lib.PDFString.fromDate(new Date()),
      Contents: lib.PDFHexString.fromText(RichText.plainText(shown)),
      DA: lib.PDFString.of(`/Helv ${RichText.DEFAULT_SIZE} Tf 0 g`),
      // ASCII, as richTextXhtml() writes it.
      RC: lib.PDFHexString.of(
        [...RichText.richTextXhtml(shown)].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
      ),
      Border: [0, 0, 0],
      // A FreeText's background, for apps that draw it anew.
      ...(background ? { C: RichText.rgb(background) } : {}),
      AP: { N: context.register(appearance) },
      [TEXT_KEY]: lib.PDFHexString.fromText(JSON.stringify({ version: 1, model: shown, ...geometry })),
    });
    page.node.addAnnot(context.register(annotation));
  }

  /**
   * The box's text read as a model: a block for each paragraph, line and
   * list item, of runs in the styles the browser shows them in, where a
   * pixel stands for a point. With it, where each text node and each block's
   * element is in it, to map the selection onto it.
   *
   * @typedef {object} ReadText
   * @property {any} model
   * @property {{ node: Text, block: number, offset: number }[]} texts in order
   * @property {Map<Element, number>} blocks each block's element, and the box's own
   */

  /**
   * @param {HTMLElement} content
   * @returns {ReadText}
   */
  function readText(content) {
    /** @type {{ list: "bullet" | "number" | null, runs: any[] }[]} */
    const blocks = [];
    /** @type {ReadText["texts"]} */
    const texts = [];
    /** @type {Map<Element, number>} */
    const elements = new Map();
    /** @type {{ list: "bullet" | "number" | null, runs: any[], length: number } | null} */
    let current = null;
    /** @param {"bullet" | "number" | null} list @param {Element} element */
    const start = (list, element) => {
      current = { list, runs: [{ ...styleOf(element, content), text: "" }], length: 0 };
      blocks.push(current);
      if (!elements.has(element)) elements.set(element, blocks.length - 1);
      return current;
    };
    /** @param {Node} node @param {"bullet" | "number" | null} list */
    const walk = (node, list) => {
      for (const child of node.childNodes) {
        if (child.nodeType === TEXT_NODE) {
          const parent = /** @type {Element} */ (child.parentElement);
          const block = current ?? start(list, parent);
          const text = child.textContent ?? "";
          texts.push({ node: /** @type {Text} */ (child), block: blocks.length - 1, offset: block.length });
          block.runs.push({ ...styleOf(parent, content), text });
          block.length += text.length;
          continue;
        }
        if (!(child instanceof Element)) continue;
        const tag = child.tagName;
        if (tag === "BR") {
          // A line break, but for the one that holds an empty line open.
          if (child.nextSibling) start(list, /** @type {Element} */ (child.parentElement));
          else current ??= start(list, /** @type {Element} */ (child.parentElement));
        } else if (tag === "UL" || tag === "OL") {
          current = null;
          walk(child, tag === "UL" ? "bullet" : "number");
          current = null;
        } else if (tag === "LI" || tag === "DIV" || tag === "P") {
          start(tag === "LI" ? list : null, child);
          walk(child, list);
          current = null;
        } else {
          walk(child, list);
        }
      }
    };
    walk(content, null);
    if (blocks.length === 0) start(null, content);
    return {
      model: { blocks: blocks.map(({ list, runs }) => ({ list, runs })) },
      texts,
      blocks: elements,
    };
  }

  /**
   * @param {HTMLElement} content
   * @returns {any} the box's text as a model
   */
  function readTextModel(content) {
    return readText(content).model;
  }

  /**
   * Where a place of the DOM is in the box's model.
   *
   * @param {HTMLElement} content
   * @param {ReadText} read
   * @param {Node} node
   * @param {number} offset
   * @returns {{ block: number, offset: number }}
   */
  function positionOf(content, read, node, offset) {
    const text = read.texts.find((entry) => entry.node === node);
    if (text) return { block: text.block, offset: text.offset + offset };
    const range = document.createRange();
    range.setStart(node, offset);
    // The block the place is in: the nearest block element with a place.
    let element = node instanceof Element ? node : node.parentElement;
    while (element && element !== content && !read.blocks.has(element)) element = element.parentElement;
    const block = element ? read.blocks.get(element) : undefined;
    // The last text before the place, in its block, or the block's start.
    let at = block === undefined ? { block: 0, offset: 0 } : { block, offset: 0 };
    for (const entry of read.texts) {
      if (range.comparePoint(entry.node, 0) >= 0) break;
      if (block === undefined || entry.block === block) {
        at = { block: entry.block, offset: entry.offset + (entry.node.textContent?.length ?? 0) };
      }
    }
    return at;
  }

  /**
   * Selects between two places of the box's model, in the DOM it shows.
   * A place between two text nodes goes into the one before it, whose style
   * what's typed takes, as after a CARET run.
   *
   * @param {HTMLElement} content
   * @param {{ block: number, offset: number }} start
   * @param {{ block: number, offset: number }} end
   */
  function selectText(content, start, end) {
    const read = readText(content);
    /** @param {{ block: number, offset: number }} place */
    const point = ({ block, offset }) => {
      const texts = read.texts.filter((entry) => entry.block === block);
      for (const entry of texts) {
        const length = entry.node.textContent?.length ?? 0;
        if (offset <= entry.offset + length && (offset > entry.offset || entry.offset === 0)) {
          return /** @type {[Node, number]} */ ([entry.node, offset - entry.offset]);
        }
      }
      const last = texts.at(-1);
      if (last) return /** @type {[Node, number]} */ ([last.node, last.node.textContent?.length ?? 0]);
      const element = [...read.blocks].find(([, index]) => index === block)?.[0] ?? content;
      return /** @type {[Node, number]} */ ([element, 0]);
    };
    const range = document.createRange();
    range.setStart(...point(start));
    range.setEnd(...point(end));
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  /**
   * Formats the selected text, or what's typed next at the caret, through
   * the box's model, which then shows anew with the selection where it was:
   * browsers' own formatting at a caret is lost or misreported too often.
   *
   * @param {any} app
   * @param {"bold" | "italic" | "underline" | "color" | "size" | "bulleted" | "numbered"} kind
   * @param {string | number} [value] for colour and size
   */
  function formatText(app, kind, value) {
    const box = textBox;
    const range = document.getSelection()?.rangeCount ? document.getSelection()?.getRangeAt(0) : null;
    if (!box || !range || !box.content.contains(range.startContainer)) return;
    const RichText = window.PDFLionRichText;
    const read = readText(box.content);
    const start = positionOf(box.content, read, range.startContainer, range.startOffset);
    const end = range.collapsed ? start : positionOf(box.content, read, range.endContainer, range.endOffset);
    let model = read.model;
    let caret = null;
    if (kind === "bulleted" || kind === "numbered") {
      model = RichText.toggleList(model, start.block, end.block, kind === "bulleted" ? "bullet" : "number");
    } else {
      /** @type {Record<string, unknown>} */
      const style = {};
      if (kind === "color" || kind === "size") style[kind] = value;
      else {
        const has = range.collapsed
          ? RichText.styleAt(model, start)[kind]
          : RichText.rangeHas(model, start, end, kind);
        style[kind] = !has;
      }
      if (range.collapsed) {
        model = RichText.insertCaret(model, start, style);
        caret = { block: start.block, offset: start.offset + 1 };
        // A caret run there already took the style instead.
        if (read.model.blocks[start.block]?.runs.some((/** @type {any} */ run, /** @type {number} */ i, /** @type {any[]} */ runs) =>
          run.text === RichText.CARET && offsetOfRun(runs, i) + 1 === start.offset)) {
          caret = start;
        }
      } else {
        model = RichText.formatRange(model, start, end, style);
      }
    }
    showTextModel(box.content, RichText.normalize(model));
    selectText(box.content, caret ?? start, caret ?? end);
    textBoxEdited = true;
    updateEdited(app);
    placeTextBox(app);
    showTextState();
  }

  /**
   * Shows a model in the box: a div for each paragraph, and lists of items,
   * of spans in their styles, which are set through the DOM, since the
   * viewer's CSP refuses style attributes. An empty block holds a line
   * break, which keeps it open.
   *
   * @param {HTMLElement} content
   * @param {any} model
   */
  function showTextModel(content, model) {
    const RichText = window.PDFLionRichText;
    /** @param {any} run @param {Node} child */
    const span = (run, child) => {
      const element = createElement("span", {}, child);
      Object.assign(element.style, RichText.boxStyle(run));
      return element;
    };
    /** @type {Node[]} */
    const nodes = [];
    /** @type {HTMLElement | null} */
    let list = null;
    for (const block of model.blocks) {
      const tag = block.list === "bullet" ? "UL" : block.list === "number" ? "OL" : null;
      if (list && list.tagName !== tag) list = null;
      if (tag && !list) {
        list = createElement(tag.toLowerCase());
        nodes.push(list);
      }
      const runs = block.runs.filter((/** @type {any} */ run) => run.text);
      const children = runs.length
        ? runs.map((/** @type {any} */ run) => span(run, document.createTextNode(run.text)))
        : [span(block.runs[0], createElement("br"))];
      const element = createElement(tag ? "li" : "div", {}, ...children);
      if (list) list.append(element);
      else nodes.push(element);
    }
    content.replaceChildren(...nodes);
  }

  /**
   * @param {{ text: string }[]} runs
   * @param {number} index
   * @returns {number} where a run starts in its block
   */
  function offsetOfRun(runs, index) {
    return runs.slice(0, index).reduce((sum, run) => sum + run.text.length, 0);
  }

  /**
   * @param {Element} element
   * @param {HTMLElement} content the box, where underlining stops
   * @returns {{ bold: boolean, italic: boolean, underline: boolean, color: string, size: number }}
   */
  function styleOf(element, content) {
    const style = getComputedStyle(element);
    let underline = false;
    for (let at = /** @type {Element | null} */ (element); at && at !== content.parentElement; at = at.parentElement) {
      const line = getComputedStyle(at);
      if (`${line.textDecorationLine} ${line.textDecoration}`.includes("underline")) underline = true;
      if (at === content) break;
    }
    return {
      bold: Number(style.fontWeight) >= 600 || style.fontWeight === "bold",
      italic: style.fontStyle === "italic" || style.fontStyle.startsWith("oblique"),
      underline,
      color: hexColour(style.color),
      size: Math.round(parseFloat(style.fontSize) * 10) / 10 || textStyle.size,
    };
  }

  /** @param {string} colour as getComputedStyle() gives it @returns {string} #rrggbb */
  function hexColour(colour) {
    const parts = colour.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
    return `#${parts.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
  }


  /**
   * @param {any} app
   * @returns {HTMLElement} the box's formatting bar: bold, italic, underline,
   *   colour and size, which open menus, and the two lists. Its buttons
   *   keep the focus in the text, so that they format the selection, or
   *   what's typed next at the caret.
   */
  function addTextBar(app) {
    const RichText = window.PDFLionRichText;
    /**
     * @param {string} name
     * @param {string} label
     * @param {() => void} action
     */
    const button = (name, label, action) => {
      const element = makeButton(`pdflionText-${name}`, `pdflionTextFormat pdflionText-${name}`, label);
      element.tabIndex = -1;
      element.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      element.addEventListener("mousedown", (event) => event.preventDefault());
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        action();
        showTextState();
      });
      return element;
    };
    const command = (/** @type {"bold" | "italic" | "underline" | "bulleted" | "numbered"} */ name, /** @type {string} */ label) =>
      button(name, label, () => formatText(app, name));
    const colour = button("colour", t("textColour"), () =>
      toggleTextMenu(colour, RichText.COLOURS, (value) => {
        textStyle.color = value;
        formatText(app, "color", value);
      }),
    );
    colour.setAttribute("aria-haspopup", "true");
    const background = button("background", t("textBackground"), () =>
      toggleTextMenu(background, [NO_BACKGROUND, ...RichText.BACKGROUNDS], (value) => {
        if (!textBox) return;
        textBox.background = value === NO_BACKGROUND ? null : value;
        showTextBackground(textBox);
        textBoxEdited = true;
        updateEdited(app);
        placeTextBox(app);
      }),
    );
    background.setAttribute("aria-haspopup", "true");
    const size = button("size", t("textSize"), () =>
      toggleTextMenu(size, RichText.SIZES.map(String), (value) => {
        textStyle.size = Number(value);
        formatText(app, "size", Number(value));
      }),
    );
    size.setAttribute("aria-haspopup", "true");
    // The text tool has no option box for Save as Favourite.
    const favourite = button("favourite", SAVE_FAVOURITE, async () => {
      const said = await saveFavourite("freetext");
      announce(said);
      favourite.title = said;
      setTimeout(() => (favourite.title = SAVE_FAVOURITE), FAVOURITE_NOTE_TIME);
    });
    favourite.id = "pdflionSaveFreeTextFavourite";
    const bar = createElement(
      "div",
      { className: "pdflionTextBar" },
      command("bold", t("textBold")),
      command("italic", t("textItalic")),
      command("underline", t("textUnderline")),
      colour,
      background,
      size,
      command("bulleted", t("textBulleted")),
      command("numbered", t("textNumbered")),
      favourite,
    );
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", t("textFormatting"));
    bar.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    return bar;
  }

  /** @type {HTMLElement | null} the colour, background or size menu the bar has open */
  let textMenu = null;

  /** The background menu's first item, for none. */
  const NO_BACKGROUND = "none";

  /**
   * Opens a menu of colours or sizes below a button of the bar, or closes it.
   *
   * @param {HTMLElement} anchor
   * @param {string[]} values #rrggbb, with NO_BACKGROUND among them for
   *   backgrounds, or sizes
   * @param {(value: string) => void} choose
   */
  function toggleTextMenu(anchor, values, choose) {
    const open = textMenu?.dataset.for === anchor.id;
    closeTextMenus();
    if (open || !textBox) return;
    const colours = values.some((value) => value.startsWith("#"));
    const items = values.map((value) => {
      const item = createElement("button", { type: "button", className: "pdflionTextMenuItem", tabIndex: -1 });
      item.setAttribute("role", "menuitem");
      if (value === NO_BACKGROUND) {
        item.classList.add("pdflionNone");
        item.setAttribute("aria-label", t("textNoBackground"));
        item.title = t("textNoBackground");
      } else if (colours) {
        item.style.setProperty("--swatch", value);
        item.setAttribute("aria-label", value);
        item.title = value;
      } else {
        item.textContent = value;
      }
      item.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      item.addEventListener("mousedown", (event) => event.preventDefault());
      item.addEventListener("click", (event) => {
        event.stopPropagation();
        closeTextMenus();
        choose(value);
        showTextState();
      });
      return item;
    });
    const menu = createElement(
      "div",
      { className: `pdflionTextMenu${colours ? " pdflionTextColours" : ""}` },
      ...items,
    );
    menu.dataset.for = anchor.id;
    menu.setAttribute("role", "menu");
    anchor.setAttribute("aria-expanded", "true");
    textBox.bar.append(menu);
    textMenu = menu;
  }

  /** Closes the bar's colour or size menu, if it's open. */
  function closeTextMenus() {
    if (!textMenu) return;
    const anchor = document.getElementById(textMenu.dataset.for ?? "");
    anchor?.setAttribute("aria-expanded", "false");
    textMenu.remove();
    textMenu = null;
  }

  /**
   * Shows on the bar how the text at the caret or the selection's start is
   * styled: bold, italic, underlined, in a list, its colour and its size.
   */
  function showTextState() {
    const box = textBox;
    if (!box) return;
    const node = document.getSelection()?.anchorNode;
    if (!node || !box.content.contains(node)) return;
    const element = node.nodeType === ELEMENT_NODE ? /** @type {Element} */ (node) : node.parentElement;
    if (!element) return;
    const style = styleOf(element, box.content);
    const list = element.closest("ul, ol");
    const on = {
      bold: style.bold,
      italic: style.italic,
      underline: style.underline,
      bulleted: list?.tagName === "UL",
      numbered: list?.tagName === "OL",
    };
    for (const [name, pressed] of Object.entries(on)) {
      const button = box.bar.querySelector(`.pdflionText-${name}`);
      button?.classList.toggle("toggled", pressed);
      button?.setAttribute("aria-pressed", String(pressed));
    }
    const size = /** @type {HTMLElement | null} */ (box.bar.querySelector(".pdflionText-size > span"));
    if (size) size.textContent = String(style.size);
    const colour = /** @type {HTMLElement | null} */ (box.bar.querySelector(".pdflionText-colour"));
    colour?.style.setProperty("--swatch", style.color);
    showTextBackground(box);
  }

  /** @param {TextBox} box shows its background on its bar's button */
  function showTextBackground(box) {
    const button = /** @type {HTMLElement | null} */ (box.bar.querySelector(".pdflionText-background"));
    button?.style.setProperty("--swatch", box.background ?? "transparent");
    button?.classList.toggle("pdflionNone", !box.background);
  }

  /**
   * Keeps the select and screenshot tools in step with pdf.js and the user,
   * as followEraser() does the eraser:
   * - their buttons work whenever pdf.js's tools do
   * - another tool turns them off, and Pencil's button just turns them off
   * - a press on a page selects, moves, or takes a screenshot
   * - Esc ends a drag, then clears the selection, then turns the tool off,
   *   and Delete deletes what's selected
   * - pdf.js's own selecting, as when an editor gets the focus, or a press
   *   on an image's handle reaches the image too, selects without switching
   *   to the editor's tool, which setSelected() in src/display/editor/tools.js
   *   does. An editor selected already stays so, with the rest.
   *
   * @param {any} app
   */
  function followAreaTools(app) {
    app.eventBus.on("annotationeditoruimanager", (/** @type {{ uiManager: any }} */ { uiManager: ui }) => {
      const original = ui.setSelected;
      if (typeof original !== "function") return;
      ui.setSelected = function (/** @type {any} */ editor) {
        if (areaTool !== "select") return original.call(this, editor);
        if (!editor.isSelected) {
          commitDrawing(this);
          this.toggleSelected(editor);
        }
      };
    });
    app.eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
      for (const button of Object.values(areaButtons ?? {})) {
        button.disabled = mode === EDITOR_DISABLE;
      }
      if (!areaTool) return;
      if (mode === EDITOR_INK) hidePencil();
      else stopAreaTool(app);
    });
    window.addEventListener(
      "click",
      (event) => {
        if (!areaTool || !targetIn(event, "#editorInkButton")) return;
        event.stopImmediatePropagation();
        stopAreaTool(app, EDITOR_INK);
      },
      true,
    );
    // Before pdf.js's keyboard manager, which would delete and unselect too.
    window.addEventListener("keydown", (event) => areaKey(app, event), true);
    const container = document.getElementById("viewerContainer");
    container?.addEventListener("pointerdown", (event) => startAreaPress(app, event), true);
    followSelectionGrabs(app);
  }

  /**
   * Turns the select or screenshot tool on, or off to no tool: their buttons.
   *
   * @param {any} app
   * @param {AreaToolName} name
   * @returns {boolean} whether it's on now
   */
  function toggleAreaTool(app, name) {
    if (areaTool === name) stopAreaTool(app, EDITOR_NONE);
    else startAreaTool(app, name);
    return areaTool === name;
  }

  /**
   * Turns the select or screenshot tool on, in pdf.js's ink mode, where pdf.js
   * has every drawing, highlight, text box and image as an editor, and
   * draws nothing, since presses on pages are taken first (startAreaPress()).
   * pdf.js shows Pencil on meanwhile, which overrides.css shows off.
   *
   * @param {any} app
   * @param {AreaToolName} name
   */
  function startAreaTool(app, name) {
    const ui = uiManager(app);
    if (!ui || areaTool === name) return;
    returnTool = null;
    endAreaDrag();
    // The eraser works in ink mode too, which stays.
    if (erasing) stopErasing(app);
    if (areaTool === "select") commitDrawing(ui);
    if (areaTool === "text") closeTextBox(app);
    if (name === "text") indexTextBoxes(app);
    areaTool = name;
    showEditedFavourite(null);
    showAreaTool();
    updateFavouritesPressed(app);
    logTool(app);
    if (app.pdfViewer.annotationEditorMode === EDITOR_INK) {
      commitDrawing(ui);
      hidePencil();
    } else {
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_INK });
    }
  }

  /**
   * Turns the select or screenshot tool off.
   *
   * @param {any} app
   * @param {number} [mode] pdf.js's tool from now on: none, after the tool's
   *   button or Esc, or Pencil, whose ink mode stays. Without it, pdf.js has
   *   changed tools already, or another of PDFLion's takes ink mode over.
   */
  function stopAreaTool(app, mode) {
    returnTool = null;
    if (!areaTool) return;
    endAreaDrag();
    if (areaTool === "text") closeTextBox(app);
    if (areaTool === "select") {
      const ui = uiManager(app);
      if (ui) commitDrawing(ui);
    }
    areaTool = null;
    showAreaTool();
    updateFavouritesPressed(app);
    logTool(app);
    if (mode === EDITOR_NONE) {
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_NONE });
    } else if (mode === EDITOR_INK) {
      // pdf.js shows Pencil on again, with its option box.
      document.getElementById("editorInkButton")?.setAttribute("aria-expanded", "true");
    }
  }

  /** Shows which of the select and screenshot tools is on, if any. */
  function showAreaTool() {
    const outerContainer = document.getElementById("outerContainer");
    outerContainer?.classList.toggle("pdflionSelecting", areaTool === "select");
    outerContainer?.classList.toggle("pdflionCapturing", areaTool === "screenshot");
    outerContainer?.classList.toggle("pdflionTexting", areaTool === "text");
    for (const [name, button] of Object.entries(areaButtons ?? {})) {
      button.classList.toggle("toggled", areaTool === name);
      button.setAttribute("aria-pressed", String(areaTool === name));
    }
    selectOptions?.box.classList.toggle("hidden", areaTool !== "select");
    areaButtons?.select.setAttribute("aria-expanded", String(areaTool === "select"));
    showActiveTool();
    pencilLine = null;
    scheduleLineEnds();
  }

  /**
   * The select and screenshot tools' keys: Esc ends a drag, then clears the
   * selection, then turns the tool off, unless pdf.js or the page overview
   * used it. Delete and Backspace delete what's selected, as one step to
   * undo, unless text is being typed.
   *
   * @param {any} app
   * @param {KeyboardEvent} event
   */
  function areaKey(app, event) {
    // The page's own menu takes them first.
    if (!areaTool || event.defaultPrevented || overview || menuClosing) return;
    const ui = uiManager(app);
    if (event.key === "Escape") {
      if (textBox) closeTextBox(app);
      else if (areaDrag) endAreaDrag();
      else if (areaTool === "select" && ui?.hasSelection) commitDrawing(ui);
      else stopAreaTool(app, EDITOR_NONE);
    } else if (
      (event.key === "Delete" || event.key === "Backspace") &&
      areaTool === "select" &&
      ui?.hasSelection &&
      !isTyping()
    ) {
      ui.delete();
    } else {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  /**
   * A press on a page with the select or screenshot tool on, taken before
   * pdf.js would draw with it:
   * - the select tool takes the drawing, highlight, text box or image under
   *   it, which a drag then moves, with the rest of the selection. Shift or
   *   ⌘ (Ctrl) adds it to the selection, or takes it out. Anywhere else, a
   *   drag selects what's in its rectangle, and a click clears the selection.
   *   A selected image's handles resize it, and its toolbar is pdf.js's.
   * - the screenshot tool copies the rectangle a drag makes.
   *
   * A pen never moves the selection: its drag selects, and its click picks
   * the editor under it alone. A finger, or a mouse, drags the selection
   * from anywhere near a selected editor's box (grabbedAt()). A finger kept
   * off the pages by pen-only drawing does only that, and scrolls elsewhere.
   *
   * @param {any} app
   * @param {PointerEvent} event
   */
  function startAreaPress(app, event) {
    if (!areaTool || areaDrag || event.button !== 0) return;
    // The text tool's are followTextBoxes()'.
    if (areaTool === "text") return;
    const ui = uiManager(app);
    const place = placeOf(app, event);
    if (!ui || !place) return;
    if (areaTool === "select" && targetIn(event, ".resizer, .editToolbar")) return;
    if (isFingerKeptOff(app, event)) {
      const grabbed = areaTool === "select" ? grabbedAt(app, place) : null;
      if (!grabbed) return;
      event.stopPropagation();
      event.preventDefault();
      dragSelection(ui, grabbed, event);
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const pen = event.pointerType === "pen";
    const grabbed = areaTool === "select" && !pen ? grabbedAt(app, place) : null;
    const picked = areaTool === "select" ? (grabbed ?? editorAt(app, place)) : null;
    if (areaTool === "select" && returnTool && !picked && !addsToSelection(event)) {
      // It lets go of what was pasted: back to the tool that was on, which
      // the screenshot tool takes the press in at once.
      const back = returnTool;
      commitDrawing(ui);
      restoreTool(app, back);
      logAction("Tool", "back after paste");
      if (areaTool !== "screenshot") return;
    }
    if (picked && (!pen || addsToSelection(event))) dragSelection(ui, picked, event);
    else drawMarquee(app, event, picked);
  }

  /**
   * @param {any} app
   * @param {{ pageIndex: number, point: number[], scale: number }} place
   * @returns {any} the topmost selected editor on the page whose box comes
   *   within GRAB_RADIUS of the place, from which a finger drags the
   *   selection, or null
   */
  function grabbedAt(app, { pageIndex, point, scale }) {
    const radius = GRAB_RADIUS / scale;
    return (
      selectableEditors(app, pageIndex)
        .reverse()
        .find((editor) => {
          if (!editor.isSelected) return false;
          const rect = editor.getPDFRect?.();
          if (!rect) return false;
          const [x1, y1, x2, y2] = rect;
          const box = [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
          return overlaps(box, [point[0], point[1], point[0], point[1]], radius);
        }) ?? null
    );
  }

  /**
   * Keeps a finger that drags the selection from scrolling the pages, which
   * pen-only drawing lets fingers do in the select tool: its touchstart's
   * default is prevented, as followPen() prevents a pen's.
   *
   * @param {any} app
   */
  function followSelectionGrabs(app) {
    window.addEventListener(
      "touchstart",
      (event) => {
        if (areaTool !== "select" || !penOnly || !event.cancelable) return;
        if (event.touches.length !== 1) return;
        const [touch] = event.changedTouches;
        // Touch.touchType is Safari's, which has a pen's touches as `stylus`.
        if (!touch || /** @type {any} */ (touch).touchType === "stylus") return;
        const place = placeOf(app, {
          target: event.target,
          clientX: touch.clientX,
          clientY: touch.clientY,
        });
        if (place && grabbedAt(app, place)) event.preventDefault();
      },
      { capture: true, passive: false },
    );
  }

  /**
   * @param {any} app
   * @param {number} pageIndex
   * @returns {any[]} the editors on the page the select tool takes, in the
   *   order pdf.js has them, the last on top
   */
  function selectableEditors(app, pageIndex) {
    const ui = uiManager(app);
    if (!ui) return [];
    return [...ui.getEditors(pageIndex)].filter(
      (editor) =>
        SELECTABLE.has(editor.editorType) && editor.div && !editor.div.hidden && !editor.isEmpty?.(),
    );
  }

  /**
   * @param {any} app
   * @param {{ pageIndex: number, point: number[], scale: number }} place
   * @returns {any} the topmost editor the select tool takes there: a text box
   *   or an image whose box it's in, or a drawing or highlight whose ink it's
   *   within PICK_RADIUS of, or null
   */
  function editorAt(app, { pageIndex, point, scale }) {
    const radius = PICK_RADIUS / scale;
    const editors = selectableEditors(app, pageIndex).reverse();
    return (
      editors.find((editor) => {
        const box = boxOf(editor);
        if (box) return overlaps(box, [point[0], point[1], point[0], point[1]], radius);
        const drawing = drawingOfEditor(editor);
        return !!drawing && touches(drawing, point, radius);
      }) ?? null
    );
  }

  /**
   * @param {any} editor
   * @param {number[]} box x1, y1, x2, y2 in PDF coordinates, the lower corner first
   * @returns {boolean} whether the select tool's rectangle takes it: any of
   *   a text box's or an image's box in it, or any of a drawing's or a
   *   highlight's ink
   */
  function inRectangle(editor, box) {
    const own = boxOf(editor);
    if (own) return overlaps(own, box, 0);
    const drawing = drawingOfEditor(editor);
    if (!drawing) return false;
    return (
      drawing.quads.some((quad) => overlaps(quad, box, 0)) ||
      drawing.strokes.some((stroke) =>
        window.PDFLionGeometry.hitsBox(stroke, box, drawing.thickness),
      )
    );
  }

  /**
   * @param {any} editor
   * @returns {number[] | null} a text box's or an image's box in PDF
   *   coordinates, the lower corner first, or null for a drawing or a highlight
   */
  function boxOf(editor) {
    if (editor.editorType !== "freetext" && editor.editorType !== "stamp") return null;
    const rect = editor.getPDFRect?.();
    if (!rect) return null;
    const [x1, y1, x2, y2] = rect;
    return [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)];
  }

  /**
   * @param {any} editor
   * @returns {Drawing | null} a drawing's or a highlight's ink, as the eraser
   *   reads it
   */
  function drawingOfEditor(editor) {
    return editor.editorType === "highlight" ? highlightOf(editor) : inkOf(editor);
  }

  /**
   * @param {ArrayLike<number>} a a box, the lower corner first
   * @param {ArrayLike<number>} b another
   * @param {number} reach how far apart they may be
   * @returns {boolean} whether they overlap, or come that near
   */
  function overlaps(a, b, reach) {
    return (
      a[0] <= b[2] + reach && b[0] <= a[2] + reach && a[1] <= b[3] + reach && b[1] <= a[3] + reach
    );
  }

  /**
   * @param {PointerEvent | MouseEvent} event
   * @returns {boolean} whether it adds to the selection, or takes from it:
   *   with Shift, or ⌘ on Apple's systems and Ctrl elsewhere
   */
  function addsToSelection(event) {
    const apple =
      window.pdflion.commandKey === "meta" || /Mac|iPhone|iPad/.test(navigator.platform ?? "");
    return event.shiftKey || (apple ? event.metaKey : event.ctrlKey);
  }

  /**
   * Selects the editor pressed on, unless it's selected already, and moves
   * the selection with the drag, through pdf.js's own drag of the selected
   * editors, which is one step to undo, also across pages. With Shift or ⌘,
   * the press adds the editor to the selection, or takes it out, instead.
   * pdf.js's own selecting would switch to the editor's tool.
   *
   * @param {any} ui
   * @param {any} editor
   * @param {PointerEvent} down
   */
  function dragSelection(ui, editor, down) {
    if (addsToSelection(down)) {
      ui.toggleSelected(editor);
      return;
    }
    const wasSelected = editor.isSelected;
    if (!wasSelected) {
      commitDrawing(ui);
      ui.toggleSelected(editor);
    }
    ui.setUpDragSession();
    let [lastX, lastY] = [down.clientX, down.clientY];
    let moved = false;
    followAreaDrag(down, {
      move({ clientX, clientY }) {
        if (!moved && Math.hypot(clientX - down.clientX, clientY - down.clientY) < CLICK_SLOP) {
          return;
        }
        moved = true;
        const [tx, ty] = editor.screenToPageTranslation(clientX - lastX, clientY - lastY);
        [lastX, lastY] = [clientX, clientY];
        ui.dragSelectedEditors(tx, ty);
      },
      end() {
        ui.endDragSession();
        // A click on one of several selected selects it alone, as in pdf.js.
        if (!moved && wasSelected) {
          commitDrawing(ui);
          ui.toggleSelected(editor);
        }
      },
    });
  }

  /**
   * Follows a drag of the select or screenshot tool, from its press to its
   * lift, which Esc or another tool cuts short (endAreaDrag()). It leaves
   * the events to others, such as a long press's.
   *
   * @param {PointerEvent} down
   * @param {{ move: (event: PointerEvent) => void, end: (cancelled: boolean) => void }} handlers
   */
  function followAreaDrag(down, { move, end }) {
    const listening = new AbortController();
    /** @type {AreaDrag} */
    const drag = { listening, end };
    areaDrag = drag;
    const options = { capture: true, signal: listening.signal };
    window.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerId === down.pointerId) move(event);
      },
      options,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (event) => {
          if (/** @type {PointerEvent} */ (event).pointerId !== down.pointerId) return;
          finishAreaDrag(drag, type === "pointercancel");
        },
        options,
      );
    }
  }

  /**
   * @param {AreaDrag} drag
   * @param {boolean} cancelled
   */
  function finishAreaDrag(drag, cancelled) {
    drag.listening.abort();
    if (areaDrag === drag) areaDrag = null;
    drag.end(cancelled);
  }

  /** Cuts the drag of the select or screenshot tool under way short, if any. */
  function endAreaDrag() {
    if (areaDrag) finishAreaDrag(areaDrag, true);
  }

  /**
   * Draws the rectangle a drag makes on the page it started on. The select
   * tool then selects what's in it, adding to the selection with Shift or ⌘,
   * and a click clears the selection, or selects the editor it's on alone.
   * The screenshot tool copies it.
   *
   * @param {any} app
   * @param {PointerEvent} down
   * @param {any} [picked] the editor the press is on, for a pen's
   */
  function drawMarquee(app, down, picked = null) {
    const page = /** @type {HTMLElement | null} */ (targetIn(down, PAGE));
    const ui = uiManager(app);
    const box = marquee;
    if (!page || !ui || !box) return;
    const tool = areaTool;
    if (tool === "select" && selectSettings.mode === "freeform") {
      drawLasso(app, page, down, picked);
      return;
    }
    const bounds = page.getBoundingClientRect();
    /** @returns {number[]} the place, kept on the page */
    const clamp = (/** @type {number} */ x, /** @type {number} */ y) => [
      Math.min(Math.max(x, bounds.left), bounds.right),
      Math.min(Math.max(y, bounds.top), bounds.bottom),
    ];
    const start = clamp(down.clientX, down.clientY);
    let end = start;
    followAreaDrag(down, {
      move({ clientX, clientY }) {
        end = clamp(clientX, clientY);
        showMarquee(box, start, end);
      },
      end(cancelled) {
        const big = Math.hypot(end[0] - start[0], end[1] - start[1]) >= CLICK_SLOP;
        if (cancelled || !big || tool !== "screenshot") box.hidden = true;
        if (cancelled) return;
        if (tool === "select") {
          if (!addsToSelection(down)) commitDrawing(ui);
          if (big) selectInRectangle(app, page, start, end);
          else if (picked) ui.toggleSelected(picked);
        } else if (big) {
          copyScreenshot(app, page, start, end);
        }
      },
    });
  }

  /**
   * Draws the shape a freeform selection's drag makes by hand, on the page it
   * started on, closed from its end back to its start, and then selects what
   * it reaches, adding to the selection with Shift or ⌘. A click clears the
   * selection, or selects the editor it's on alone, as the rectangle's does.
   *
   * @param {any} app
   * @param {HTMLElement} page
   * @param {PointerEvent} down
   * @param {any} [picked] the editor the press is on, for a pen's
   */
  function drawLasso(app, page, down, picked = null) {
    const ui = uiManager(app);
    const shape = lasso ?? addLasso();
    const path = shape?.firstElementChild;
    if (!ui || !shape || !path) return;
    const bounds = page.getBoundingClientRect();
    /** @returns {number[]} the place, kept on the page */
    const clamp = (/** @type {number} */ x, /** @type {number} */ y) => [
      Math.min(Math.max(x, bounds.left), bounds.right),
      Math.min(Math.max(y, bounds.top), bounds.bottom),
    ];
    /** @type {number[]} x, y pairs in the window */
    const points = clamp(down.clientX, down.clientY);
    let [left, top, right, bottom] = [points[0], points[1], points[0], points[1]];
    const show = () => {
      let d = `M${points[0]} ${points[1]}`;
      for (let i = 2; i < points.length; i += 2) d += `L${points[i]} ${points[i + 1]}`;
      path.setAttribute("d", `${d}Z`);
      shape.style.display = "";
    };
    followAreaDrag(down, {
      move(event) {
        const events = event.getCoalescedEvents?.() ?? [];
        for (const { clientX, clientY } of events.length > 0 ? events : [event]) {
          const [x, y] = clamp(clientX, clientY);
          const [lastX, lastY] = points.slice(-2);
          if (Math.hypot(x - lastX, y - lastY) < 1) continue;
          points.push(x, y);
          [left, top] = [Math.min(left, x), Math.min(top, y)];
          [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
        }
        show();
      },
      end(cancelled) {
        shape.style.display = "none";
        path.removeAttribute("d");
        if (cancelled) return;
        if (!addsToSelection(down)) commitDrawing(ui);
        const big = Math.hypot(right - left, bottom - top) >= CLICK_SLOP;
        if (big && points.length >= 6) selectInShape(app, page, points);
        else if (picked) ui.toggleSelected(picked);
      },
    });
  }

  /** @returns {SVGSVGElement | null} the shape a freeform selection shows, made at its first */
  function addLasso() {
    const outerContainer = document.getElementById("outerContainer");
    if (!outerContainer) return null;
    lasso = document.createElementNS(SVG_NS, "svg");
    lasso.id = "pdflionLasso";
    lasso.setAttribute("aria-hidden", "true");
    lasso.append(document.createElementNS(SVG_NS, "path"));
    lasso.style.display = "none";
    outerContainer.append(lasso);
    return lasso;
  }

  /**
   * Selects the drawings, highlights, text boxes and images a shape drawn
   * by hand on a page reaches, adding them to the selection.
   *
   * @param {any} app
   * @param {HTMLElement} page
   * @param {number[]} points the shape's outline, x, y pairs in the window
   */
  function selectInShape(app, page, points) {
    const ui = uiManager(app);
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const view = app.pdfViewer.getPageView(pageIndex);
    if (!ui || view?.div !== page || !view.viewport) return;
    const { left, top } = page.getBoundingClientRect();
    const shape = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      shape.push(
        ...view.viewport.convertToPdfPoint(
          points[i] - left - page.clientLeft,
          points[i + 1] - top - page.clientTop,
        ),
      );
    }
    const geometry = window.PDFLionGeometry;
    let count = 0;
    for (const editor of selectableEditors(app, pageIndex)) {
      if (editor.isSelected) continue;
      const own = boxOf(editor);
      const drawing = own ? null : drawingOfEditor(editor);
      const reached = own
        ? geometry.boxHitsShape(own, shape)
        : !!drawing &&
          (drawing.quads.some((quad) => geometry.boxHitsShape(quad, shape)) ||
            drawing.strokes.some((stroke) => geometry.hitsShape(stroke, shape)));
      if (!reached) continue;
      ui.toggleSelected(editor);
      count++;
    }
    logAction("Selected", `freeform, ${count}`);
  }

  /**
   * @param {HTMLElement} box the marquee
   * @param {number[]} start a corner, in the window
   * @param {number[]} end the other
   */
  function showMarquee(box, start, end) {
    box.classList.toggle("pdflionFlash", false);
    Object.assign(box.style, {
      left: `${Math.min(start[0], end[0])}px`,
      top: `${Math.min(start[1], end[1])}px`,
      width: `${Math.abs(end[0] - start[0])}px`,
      height: `${Math.abs(end[1] - start[1])}px`,
    });
    box.hidden = false;
  }

  /**
   * @param {any} app
   * @param {HTMLElement} page
   * @param {number[]} start a corner, in the window
   * @param {number[]} end the other
   * @returns {{ view: any, pageIndex: number, x: number, y: number, width: number,
   *   height: number, box: number[] } | null} the rectangle on the page view,
   *   in CSS pixels from its top left, and in PDF coordinates, the lower
   *   corner first
   */
  function pageRectangle(app, page, start, end) {
    const pageIndex = Number(page.dataset.pageNumber) - 1;
    const view = app.pdfViewer.getPageView(pageIndex);
    if (view?.div !== page || !view.viewport) return null;
    const { left, top } = page.getBoundingClientRect();
    const [ax, ay] = [start[0] - left - page.clientLeft, start[1] - top - page.clientTop];
    const [bx, by] = [end[0] - left - page.clientLeft, end[1] - top - page.clientTop];
    const [p, q] = [view.viewport.convertToPdfPoint(ax, ay), view.viewport.convertToPdfPoint(bx, by)];
    return {
      view,
      pageIndex,
      x: Math.min(ax, bx),
      y: Math.min(ay, by),
      width: Math.abs(bx - ax),
      height: Math.abs(by - ay),
      box: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])],
    };
  }

  /**
   * Selects the drawings, highlights, text boxes and images in a rectangle
   * of a page, adding them to the selection.
   *
   * @param {any} app
   * @param {HTMLElement} page
   * @param {number[]} start a corner, in the window
   * @param {number[]} end the other
   */
  function selectInRectangle(app, page, start, end) {
    const ui = uiManager(app);
    const rectangle = pageRectangle(app, page, start, end);
    if (!ui || !rectangle) return;
    for (const editor of selectableEditors(app, rectangle.pageIndex)) {
      if (!editor.isSelected && inRectangle(editor, rectangle.box)) ui.toggleSelected(editor);
    }
  }

  /**
   * Copies a rectangle of a page to the clipboard as a PNG, as the page shows
   * it, with its annotations, drawings, highlights, text boxes and images,
   * at twice the screen's pixels or more. It writes the clipboard before
   * the image is ready, during the lift that ends the drag, since Safari
   * takes it only then. The rectangle flashes once it's copied.
   *
   * @param {any} app
   * @param {HTMLElement} page
   * @param {number[]} start a corner, in the window
   * @param {number[]} end the other
   */
  function copyScreenshot(app, page, start, end) {
    const rectangle = pageRectangle(app, page, start, end);
    if (!rectangle) {
      if (marquee) marquee.hidden = true;
      return;
    }
    const png = screenshotOf(app, rectangle);
    /** @type {Promise<void>} */
    let copying;
    try {
      copying = navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    } catch (error) {
      copying = Promise.reject(error);
    }
    copying.then(screenshotCopied, (error) => {
      console.error("Couldn't copy the screenshot:", error);
      if (marquee) marquee.hidden = true;
      copyScreenshotAgain(app, rectangle, png);
    });
  }

  function screenshotCopied() {
    logAction("Screenshot", "copied");
    flashMarquee();
    announce(t("screenshotCopied"));
  }

  /**
   * Says that the clipboard didn't take a screenshot, and copies it again
   * with Try Again, as often as it's chosen. A host with `copyScreenshot`,
   * the web app's, asks and copies it itself, during the tap on Try Again,
   * since Safari takes a write only then. Otherwise main gives the page
   * activation before it answers, and the bridge copies it, rendered anew if
   * that failed.
   *
   * @param {any} app
   * @param {{ view: any, x: number, y: number, width: number, height: number }} rectangle
   * @param {Promise<Blob>} png
   */
  async function copyScreenshotAgain(app, rectangle, png) {
    /** @type {Blob | null} */
    let image = await png.catch(() => null);
    if (image && typeof window.pdflion.copyScreenshot === "function") {
      const copied = await window.pdflion.copyScreenshot(image);
      logAction("Dialog", `screenshot-failed: ${copied ? "copied" : "no"}`);
      if (copied) screenshotCopied();
      return;
    }
    while (await pageDialog("screenshot-failed")) {
      const again = image ? Promise.resolve(image) : screenshotOf(app, rectangle);
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": again })]);
        screenshotCopied();
        return;
      } catch (error) {
        console.error("Couldn't copy the screenshot again:", error);
        image ??= await again.catch(() => null);
      }
    }
  }

  /**
   * @param {any} app
   * @param {{ view: any, x: number, y: number, width: number, height: number }} rectangle
   * @returns {Promise<Blob>} the rectangle of the page view as a PNG
   */
  async function screenshotOf(app, { view, x, y, width, height }) {
    // Pencil's open drawing joins the annotations, which the image shows.
    endPencilDrawing(app);
    const ratio = Math.min(
      Math.max(window.devicePixelRatio || 1, SCREENSHOT_RATIO),
      SCREENSHOT_MAX_SIDE / Math.max(width, height),
    );
    const { scale, rotation } = view.viewport;
    const viewport = view.pdfPage.getViewport({
      scale: scale * ratio,
      rotation,
      offsetX: -x * ratio,
      offsetY: -y * ratio,
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * ratio));
    canvas.height = Math.max(1, Math.round(height * ratio));
    await view.pdfPage.render({
      canvasContext: canvas.getContext("2d"),
      viewport,
      annotationMode: ANNOTATIONS_AS_THEY_ARE,
      background: "white",
    }).promise;
    return new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No PNG"))), "image/png"),
    );
  }

  /** Flashes the screenshot's rectangle, once copied, then hides it. */
  function flashMarquee() {
    const box = marquee;
    if (!box || box.hidden) return;
    box.classList.toggle("pdflionFlash", true);
    setTimeout(() => {
      if (!box.classList.contains("pdflionFlash")) return;
      box.classList.toggle("pdflionFlash", false);
      box.hidden = true;
    }, 400);
  }

  /** @param {string} text said to screen readers, through pdf.js's alert */
  function announce(text) {
    const alert = document.getElementById("viewer-alert");
    if (alert) alert.textContent = text;
  }

  /**
   * The pages' context menu, on a right click, or a long press with a finger
   * or a pen, as iPadOS sends none: Cut, Copy, Paste and Delete. They act on
   * the drawings, text boxes and images selected, or Copy on the text
   * selected, and Paste puts what the clipboard holds where the menu opened:
   * an image as pdf.js's image annotation, which can be moved and resized,
   * or drawings, text boxes and images pdf.js copied.
   *
   * The desktop's host shows it natively, and runs Cut, Copy and Paste, which
   * then come as clipboard events. Otherwise the menu is the page's own,
   * whose Paste reads the clipboard during the tap, as Safari requires.
   *
   * @param {any} app
   */
  function followPageMenu(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    container.addEventListener("contextmenu", (event) => openPageMenu(app, event));
    addLongPress(container, undefined, (down) => longPressOpensMenu(app, down));
    window.addEventListener("paste", (event) => pasteAtPlace(app, event), true);
    // Before followEditorCopies(), which keeps what this adds.
    followHighlightCopies(app);
    // The host's menu pastes through paste events, which have pdf.js's type.
    if (typeof window.pdflion.showPageMenu !== "function") followEditorCopies();
  }

  /**
   * Has copies and cuts of the selection take its highlights along, which
   * pdf.js leaves out of them (serialize() in src/display/editor/highlight.js
   * answers null for copying), so that a selection of drawings, highlights,
   * text boxes and images copies and pastes whole. The highlights are read
   * before pdf.js's listeners, since a cut deletes them, and added to what
   * pdf.js put on the clipboard after them, as data its paste deserializes.
   *
   * @param {any} app
   */
  function followHighlightCopies(app) {
    /** @type {object[] | null} */
    let highlights = null;
    for (const type of ["copy", "cut"]) {
      window.addEventListener(
        type,
        (event) => {
          highlights = null;
          const ui = uiManager(app);
          if (!ui?.hasSelection || !isToolMode(app.pdfViewer?.annotationEditorMode)) return;
          const selected = [...document.querySelectorAll(".highlightEditor.selectedEditor")]
            .map((div) => ui.getEditor(div.id))
            .filter((editor) => editor?.isSelected);
          const copies = selected.map(highlightCopy).filter((copy) => copy !== null);
          if (copies.length > 0) highlights = copies;
        },
        true,
      );
      window.addEventListener(type, (event) => {
        const copies = highlights;
        highlights = null;
        const data = /** @type {ClipboardEvent} */ (event).clipboardData;
        if (!copies || !data || !event.defaultPrevented) return;
        /** @type {unknown} */
        let editors = [];
        try {
          editors = JSON.parse(data.getData(EDITORS_TYPE) || "[]");
        } catch {
          // As if pdf.js had copied nothing.
        }
        const all = [...(Array.isArray(editors) ? editors : []), ...copies];
        data.setData(EDITORS_TYPE, JSON.stringify(all));
      });
    }
  }

  /**
   * @param {any} editor a highlight
   * @returns {object | null} it as data the highlight's deserialize() takes,
   *   as a copy: a free highlight's line, or a text highlight's boxes
   */
  function highlightCopy(editor) {
    const outlines = editor._drawOutlines;
    if (!outlines || editor.deleted || editor.isEmpty?.()) return null;
    const rgba = colorValues(String(editor.color ?? ""));
    const copy = {
      annotationType: EDITOR_HIGHLIGHT,
      pageIndex: editor.pageIndex,
      rect: [...editor.getPDFRect()],
      color: rgba ? rgba.slice(0, 3) : [255, 240, 102],
      opacity: editor.opacity,
    };
    if (outlines.isFree) {
      const [line] = outlines.serialize(editor.getPDFRect(), editor._drawRotation).points;
      if (!line) return null;
      return {
        ...copy,
        rotation: editor.rotation,
        thickness: editor._drawingOptions?.thickness,
        inkLists: [Array.from(line)],
      };
    }
    const quadPoints = outlines.serializeQuadPoints(editor.pageTranslation, editor.pageDimensions);
    return { ...copy, rotation: 0, quadPoints: Array.from(quadPoints) };
  }

  /**
   * @param {any} app
   * @returns {any[]} Pencil's drawings and the highlights pdf.js has
   *   selected, in a tool, on every page
   */
  function selectedStrokes(app) {
    const ui = uiManager(app);
    if (!ui?.hasSelection || !isToolMode(app.pdfViewer?.annotationEditorMode)) return [];
    /** @type {Set<any>} */
    const strokes = new Set();
    for (let index = 0; index < (app.pdfViewer.pagesCount ?? 0); index++) {
      for (const editor of ui.getEditors(index)) {
        const kind = editor.editorType;
        if (editor.isSelected && !editor.deleted && (kind === "ink" || kind === "highlight")) strokes.add(editor);
      }
    }
    return [...strokes];
  }

  /**
   * @param {any} editor Pencil's drawing or a highlight
   * @returns {boolean} whether it has a width and can be the other kind: a
   *   drawing or a free highlight, not a text highlight, which is boxes
   */
  function isShaped(editor) {
    return editor.editorType === "ink" || !!editor._drawOutlines?.isFree;
  }

  /**
   * @param {any[]} editors Pencil's drawings and highlights
   * @returns {Pick<PageMenuOptions, "strokes" | "shaped" | "colours" | "colour" | "width" | "type">}
   *   what the page menu offers them, and what they all have
   */
  function strokeState(editors) {
    const shaped = editors.filter(isShaped);
    /** @param {string[]} values @returns {string} the one value, or "" */
    const one = (values) => (new Set(values).size === 1 ? values[0] : "");
    const type = one(shaped.map((editor) => editor.editorType));
    const highlights = editors.length > 0 && editors.every((editor) => editor.editorType === "highlight");
    const colour = one(editors.map(strokePreset));
    return {
      strokes: editors.length > 0,
      shaped: shaped.length > 0,
      colours: [...colourPresets[highlights ? "highlight" : "ink"]],
      colour: colour === "-1" ? "" : colour,
      width: one(shaped.map(strokeWidthName)),
      type: type === "ink" || type === "highlight" ? type : "",
    };
  }

  /**
   * @param {any} editor
   * @returns {string} the index of its colour among its kind's presets, or
   *   "-1"
   */
  function strokePreset(editor) {
    const hex = String(editor.color ?? "").toLowerCase();
    return String(colourPresets[editor.editorType === "ink" ? "ink" : "highlight"].indexOf(hex));
  }

  /**
   * @param {string} hex `#rrggbb`
   * @returns {string} the name in STROKE_COLOURS of the colour nearest it,
   *   in either shade, which the menus label it with, as colourName() in
   *   src/shared/tools.js gives it
   */
  function colourName(hex) {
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
   * @param {any} editor a drawing or a free highlight
   * @returns {string} the name in STROKE_WIDTHS of its width, or ""
   */
  function strokeWidthName(editor) {
    const ink = editor.editorType === "ink";
    const thickness = editor._drawingOptions?.[ink ? "stroke-width" : "thickness"];
    return STROKE_WIDTHS.find((width) => width[ink ? 1 : 2] === thickness)?.[0] ?? "";
  }

  /** @type {Promise<void>} the strokes' changes, one after the other */
  let strokesDone = Promise.resolve();

  /**
   * Gives the strokes selected a colour, a width or a kind from the page
   * menu, as one step to undo. A preset goes in each kind's own, and a free
   * colour as it is. Pencil's
   * drawings and new highlights change in place, through pdf.js's own
   * updateParams(). A drawing made a highlight, or a highlight a drawing,
   * is built anew through the layer's deserialize(), as the eraser builds
   * pieces, keeping its preset and width by name where they have one: a
   * highlight for each of a drawing's strokes. So is a highlight of the
   * file given a width, which pdf.js wouldn't save (#hasElementChanged() in
   * src/display/editor/highlight.js compares only its colour).
   *
   * @param {any} app
   * @param {StrokeChange} change
   * @param {any[]} [editors] the strokes, if not those selected now
   */
  function changeStrokes(app, change, editors = selectedStrokes(app)) {
    strokesDone = strokesDone
      .then(() => restyleStrokes(app, editors, change))
      .catch((error) => console.error("Couldn't change the strokes:", error));
  }

  /**
   * @typedef {object} StrokeChange what the page menu changes of strokes
   * @property {string} [colour] the index of a preset, of each kind's own
   * @property {string} [hex] a free colour, `#rrggbb`
   * @property {string} [width] a name in STROKE_WIDTHS
   * @property {string} [type] `ink` or `highlight`
   */

  /**
   * @param {any} app
   * @param {any[]} editors
   * @param {StrokeChange} change
   */
  async function restyleStrokes(app, editors, { colour, hex, width, type }) {
    const ui = uiManager(app);
    const preset = /^[0-9]$/.test(colour ?? "") ? Number(colour) : -1;
    const free = /^#[0-9a-f]{6}$/i.test(hex ?? "") ? String(hex).toLowerCase() : null;
    /** @param {boolean} ink @returns {string | undefined} */
    const colourOf = (ink) => free ?? colourPresets[ink ? "ink" : "highlight"][preset];
    const recolour = !!free || (preset >= 0 && preset < colourPresets.ink.length);
    const widths = STROKE_WIDTHS.find(([name]) => name === width);
    const kind = type === "ink" || type === "highlight" ? type : null;
    if (!ui || !editors.length || !(recolour || widths || kind)) return;
    logAction("Strokes", `${recolour ? "colour" : width ? "width" : "type"} of ${editors.length}`);
    /** @type {[any, number, unknown][]} each editor changed in place, pdf.js's parameter and its value */
    const updates = [];
    /** @type {[any, object[]][]} each editor built anew, and what deserialize() builds it from */
    const rebuilds = [];
    for (const editor of editors) {
      const ink = editor.editorType === "ink";
      if (recolour) {
        updates.push([editor, ink ? INK_COLOR : HIGHLIGHT_COLOR, colourOf(ink)]);
      } else if (!isShaped(editor)) {
        continue;
      } else if (widths && ink) {
        updates.push([editor, INK_THICKNESS, widths[1]]);
      } else if (widths && !editor.annotationElementId) {
        updates.push([editor, HIGHLIGHT_THICKNESS, widths[2]]);
      } else if (widths) {
        const copy = highlightCopy(editor);
        if (copy) rebuilds.push([editor, [{ ...copy, thickness: widths[2] }]]);
      } else if (kind && kind !== editor.editorType) {
        const data = ink ? inkAsHighlights(editor) : highlightAsInk(editor);
        if (data.length) rebuilds.push([editor, data]);
      }
    }
    /** @type {[any, any[]][]} */
    const built = [];
    for (const [editor, data] of rebuilds) {
      const layer = ui.getLayer(editor.pageIndex);
      const made = [];
      for (const each of data) {
        const piece = layer && (await layer.deserialize(each));
        if (piece) made.push(piece);
      }
      if (made.length && made.length === data.length) built.push([editor, made]);
    }
    /** @type {any[]} */
    const commands = [];
    const addCommands = ui.addCommands;
    // pdf.js adds a step to undo for each editor, which replaces the one
    // before of its type (`overwriteIfSameType`), so only the last editor's
    // change would be undone: they're taken here, into one step.
    ui.addCommands = (/** @type {any} */ params) => {
      if (params.mustExec) params.cmd();
      commands.push(params);
    };
    try {
      for (const [editor, param, value] of updates) {
        if (!editor.deleted) editor.updateParams(param, value);
      }
    } finally {
      ui.addCommands = addCommands;
    }
    for (const [editor, made] of built) {
      editor.remove();
      for (const piece of made) addWithoutUndo(ui.getLayer(editor.pageIndex), piece);
    }
    for (const { post } of commands) post?.();
    if (!commands.length && !built.length) return;
    ui.addCommands({
      cmd: () => {
        for (const { cmd, post } of commands) {
          cmd();
          post?.();
        }
        for (const [editor, made] of built) {
          editor.remove();
          for (const piece of made) restoreEditor(ui, piece);
        }
      },
      undo: () => {
        for (const { undo, post } of [...commands].reverse()) {
          undo();
          post?.();
        }
        for (const [editor, made] of built) {
          for (const piece of made) piece.remove();
          restoreEditor(ui, editor);
        }
      },
      mustExec: false,
    });
    // What was built anew stays selected, to change again.
    if (areaTool === "select") {
      for (const [, made] of built) {
        for (const piece of made) if (!piece.isSelected) ui.toggleSelected(piece);
      }
    }
  }

  /**
   * @param {any} editor Pencil's drawing
   * @returns {object[]} a free highlight for each of its strokes, as data
   *   the highlight's deserialize() takes, in its colour and width by name
   */
  function inkAsHighlights(editor) {
    const data = editor.serialize(true);
    const strokes = data?.paths?.points;
    if (!strokes?.length) return [];
    const width = nearestWidth(data.thickness, 1);
    return [...strokes].map((stroke) => ({
      annotationType: EDITOR_HIGHLIGHT,
      pageIndex: editor.pageIndex,
      rect: data.rect,
      rotation: editor.rotation,
      color: otherShade(data.color, 2),
      opacity: 1,
      thickness: width[2],
      inkLists: [Array.from(stroke)],
    }));
  }

  /**
   * @param {any} editor a free highlight
   * @returns {object[]} Pencil's drawing of its line, as data the drawing's
   *   deserialize() takes, in its colour and width by name
   */
  function highlightAsInk(editor) {
    const copy = /** @type {any} */ (highlightCopy(editor));
    const [line] = copy?.inkLists ?? [];
    if (!line) return [];
    const width = nearestWidth(copy.thickness ?? 12, 2);
    return [
      {
        annotationType: EDITOR_INK,
        color: otherShade(copy.color, 1),
        thickness: width[1],
        opacity: 1,
        paths: { points: [Float32Array.from(line)] },
        // pdf.js replaces it with the box around the line.
        rect: copy.rect,
        rotation: copy.rotation,
      },
    ];
  }

  /**
   * @param {number} thickness
   * @param {1 | 2} shade Pencil's widths, or Highlight's
   * @returns {readonly [string, number, number]} the width of STROKE_WIDTHS
   *   nearest it
   */
  function nearestWidth(thickness, shade) {
    let nearest = STROKE_WIDTHS[0];
    for (const width of STROKE_WIDTHS) {
      if (Math.abs(width[shade] - thickness) < Math.abs(nearest[shade] - thickness)) nearest = width;
    }
    return nearest;
  }

  /**
   * @param {number[]} rgb a colour, from 0 to 255
   * @param {1 | 2} shade Pencil's, or Highlight's
   * @returns {number[]} the preset of that kind in the place the colour has
   *   among the other kind's, or else the colour as it is
   */
  function otherShade(rgb, shade) {
    const hex = `#${[...rgb].map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
    const [from, to] = shade === 1 ? (["highlight", "ink"]) : (["ink", "highlight"]);
    const index = colourPresets[/** @type {"ink" | "highlight"} */ (from)].indexOf(hex);
    if (index < 0) return [...rgb];
    const colour = colourPresets[/** @type {"ink" | "highlight"} */ (to)][index];
    return [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
  }

  /**
   * Opens a colour picker for the strokes selected, whose colour they all
   * take, as one step to undo. A picker needs the user's activation, which
   * the menu's tap gives, or main for its native menu.
   *
   * @param {any} app
   * @param {{ clientX: number, clientY: number }} at where the menu opened
   */
  function pickStrokeColour(app, at) {
    const editors = selectedStrokes(app);
    const outerContainer = document.getElementById("outerContainer");
    if (!editors.length || !outerContainer) return;
    strokePicking?.abort();
    document.getElementById("pdflionStrokeColour")?.remove();
    const input = createElement("input", { type: "color", id: "pdflionStrokeColour", tabIndex: -1 });
    input.setAttribute("aria-hidden", "true");
    Object.assign(input.style, { left: `${at.clientX}px`, top: `${at.clientY}px` });
    const colour = String(editors[0].color ?? "").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(colour)) input.value = colour;
    outerContainer.append(input);
    const picking = new AbortController();
    strokePicking = picking;
    input.addEventListener(
      "change",
      () => {
        picking.abort();
        input.remove();
        changeStrokes(app, { hex: input.value }, editors);
      },
      { signal: picking.signal },
    );
    openPicker(input);
  }

  /** @type {AbortController | null} what ends the colour picker of pickStrokeColour() */
  let strokePicking = null;

  /**
   * @param {any} app
   * @param {PointerEvent} down
   * @returns {boolean} whether a long press there opens the page menu: on a
   *   page where the press draws nothing, so not with Pencil, Highlight,
   *   Text or the eraser, unless only a pen draws and it's a finger, and not
   *   on text with no tool on, where Safari selects it, for its own menu.
   *   pdf.js's text layer covers the whole page, so that's its text alone.
   */
  function longPressOpensMenu(app, down) {
    if (!targetIn(down, PAGE) || targetIn(down, TEXT_BOX)) return false;
    if (areaTool || isFingerKeptOff(app, down)) return true;
    const mode = app.pdfViewer?.annotationEditorMode;
    if (mode === EDITOR_STAMP) return true;
    return mode === EDITOR_NONE && !targetIn(down, TEXT);
  }

  /**
   * Opens the page menu where a contextmenu event is. In the select tool, a
   * drawing, highlight, text box or image under it that isn't selected is
   * selected alone first. Form fields keep the browser's own menu.
   *
   * @param {any} app
   * @param {MouseEvent} event
   */
  function openPageMenu(app, event) {
    if (targetIn(event, "input, textarea, select, [contenteditable]")) return;
    const ui = uiManager(app);
    const place = placeOf(app, /** @type {any} */ (event));
    if (!ui || !place || !app.pdfDocument) return;
    event.preventDefault();
    // A long press started the select or screenshot tool's drag.
    endAreaDrag();
    if (areaTool === "select") {
      const picked = editorAt(app, place);
      if (picked && !picked.isSelected) {
        commitDrawing(ui);
        ui.toggleSelected(picked);
      }
    }
    const mode = app.pdfViewer.annotationEditorMode;
    const options = {
      editors: isToolMode(mode) && !!ui.hasSelection,
      text: !isToolMode(mode) && !!document.getSelection()?.toString(),
      // Whether pdf.js lets the document have new annotations.
      editable: mode !== EDITOR_DISABLE,
      images: selectedImages(app).length > 0,
      ...strokeState(selectedStrokes(app)),
    };
    const at = { ...place, clientX: event.clientX, clientY: event.clientY };
    if (typeof window.pdflion.showPageMenu === "function") showHostPageMenu(app, at, options);
    else showOwnPageMenu(app, at, options);
  }

  /**
   * Shows the host's page menu, which runs Cut, Copy and Paste itself. Its
   * Paste sends a paste event, which pastes at the place (pasteAtPlace()).
   * Its Add Image from File… comes with the activation a file picker needs.
   *
   * @param {any} app
   * @param {Place} place
   * @param {PageMenuOptions} options
   */
  async function showHostPageMenu(app, place, options) {
    pastePlace = place;
    const chosen = await window.pdflion.showPageMenu(options);
    if (chosen === "delete") uiManager(app)?.delete();
    if (chosen === "add-image") pickImage(app, place);
    if (chosen === "send-to-back") void sendImagesToBack(app);
    if (chosen === "colour-other") pickStrokeColour(app, place);
    const stroke = /^(colour|width|type)-(\w+)$/.exec(chosen === "colour-other" ? "" : (chosen ?? ""));
    if (stroke) changeStrokes(app, /** @type {any} */ ({ [stroke[1]]: stroke[2] }));
    const forget = () => {
      if (pastePlace === place) pastePlace = null;
    };
    if (chosen === "paste") setTimeout(forget, PASTE_WAIT);
    else forget();
  }

  /**
   * Shows the page's own menu at the place: Cut, Copy, Paste, Delete,
   * Colour, Line Width and Pen Type, Send to Back, and Add Image from File…,
   * whose picker opens in the tap, as iPadOS requires.
   *
   * @param {any} app
   * @param {Place} place
   * @param {PageMenuOptions} options
   */
  function showOwnPageMenu(app, place, options) {
    const { editors, text, editable, images } = options;
    const item = ownMenuItem;
    showOwnMenu(place, [
      item("pdflionPageMenuCut", t("cut"), editors, () => {
        document.execCommand("copy");
        uiManager(app)?.delete();
      }),
      item("pdflionPageMenuCopy", t("copy"), editors || text, () => document.execCommand("copy")),
      item("pdflionPageMenuPaste", t("paste"), editable, () => pasteFromClipboard(app, place)),
      createElement("div", { className: "horizontalToolbarSeparator" }),
      item("pdflionPageMenuDelete", t("delete"), editors, () => uiManager(app)?.delete()),
      createElement("div", { className: "horizontalToolbarSeparator" }),
      ...ownStrokeItems(app, place, options),
      createElement("div", { className: "horizontalToolbarSeparator" }),
      item("pdflionPageMenuSendToBack", t("sendToBack"), images, () => void sendImagesToBack(app)),
      createElement("div", { className: "horizontalToolbarSeparator" }),
      item("pdflionPageMenuAddImage", t("addImage"), editable, () => pickImage(app, place)),
    ]);
  }

  /**
   * The page's own menu's Colour, Line Width and Pen Type, each with its
   * choices below it, as items that open and close under it, as the
   * thumbnails' menu shows Insert Page's backgrounds, with a check by what
   * the strokes selected have.
   *
   * @param {any} app
   * @param {Place} place where the menu opened
   * @param {PageMenuOptions} options
   * @returns {HTMLElement[]}
   */
  function ownStrokeItems(app, place, { strokes, shaped, colours, colour, width, type }) {
    /**
     * @param {string} name the group's, for its ids
     * @param {string} text the native menu's label
     * @param {boolean} enabled
     * @param {[string, string, boolean, string?][]} choices each one's name,
     *   label, whether it's checked, and its swatch, if any
     * @param {HTMLElement[]} [more] items after the choices
     * @returns {HTMLElement[]} the group's item and its choices
     */
    const group = (name, text, enabled, choices, more = []) => {
      const opener = ownMenuItem(`pdflionPageMenu-${name}`, plainLabel(t(text)), enabled, () => {}, false);
      opener.classList.add("pdflionPageMenuGroup");
      const list = createElement(
        "div",
        { id: `pdflionPageMenu-${name}s`, className: "pdflionPageMenuChoices", hidden: true },
        ...choices.map(([choice, label, checked, swatch]) => {
          const button = ownMenuItem(`pdflionPageMenu-${name}-${choice}`, plainLabel(t(label)), enabled, () =>
            changeStrokes(app, /** @type {any} */ ({ [name]: choice })),
          );
          button.setAttribute("role", "menuitemradio");
          button.setAttribute("aria-checked", String(checked));
          if (swatch) {
            const mark = createElement("span", { className: "pdflionSwatch" });
            mark.style.setProperty("--swatch", swatch);
            button.prepend(mark);
          }
          return button;
        }),
        ...more,
      );
      opener.setAttribute("aria-expanded", "false");
      opener.setAttribute("aria-controls", list.id);
      opener.addEventListener("click", () => {
        list.hidden = !list.hidden;
        opener.setAttribute("aria-expanded", String(!list.hidden));
        keepMenuInWindow();
      });
      return [opener, list];
    };
    return [
      ...group(
        "colour",
        "menuStrokeColour",
        strokes,
        colours.map((hex, index) => [
          String(index),
          `menuStrokeColour${colourName(hex)}`,
          String(index) === colour,
          hex,
        ]),
        [
          ownMenuItem("pdflionPageMenu-colour-other", plainLabel(t("menuStrokeColourOther")), strokes, () =>
            pickStrokeColour(app, place),
          ),
        ],
      ),
      ...group(
        "width",
        "menuStrokeWidth",
        shaped,
        STROKE_WIDTHS.map(([name]) => [name, `menuStrokeWidth${name}`, name === width]),
      ),
      ...group("type", "menuStrokeType", shaped, [
        ["ink", "menuStrokeTypeInk", type === "ink"],
        ["highlight", "menuStrokeTypeHighlight", type === "highlight"],
      ]),
    ];
  }

  /** Keeps the page's own menu in the window, once it's taller. */
  function keepMenuInWindow() {
    const menu = document.getElementById("pdflionPageMenu");
    const box = menu?.getBoundingClientRect();
    if (menu && box && box.bottom > window.innerHeight) {
      menu.style.top = `${Math.max(0, window.innerHeight - box.height)}px`;
    }
  }

  /**
   * @param {string} id
   * @param {string} label
   * @param {boolean} enabled
   * @param {() => void} action
   * @param {boolean} [closes] whether choosing it closes the menu
   * @returns {HTMLButtonElement} an item of the page's own menu
   */
  function ownMenuItem(id, label, enabled, action, closes = true) {
    const button = makeButton(id, "toolbarButton labeled", label);
    button.setAttribute("role", "menuitem");
    button.tabIndex = -1;
    button.disabled = !enabled;
    button.addEventListener("click", () => {
      if (closes) closePageMenu();
      action();
    });
    return button;
  }

  /**
   * Shows a menu of the page's own, for the pages or the thumbnails, where a
   * press was, kept in the window. A press outside it, Esc and the window
   * losing the focus close it, and the arrow keys go from item to item.
   *
   * @param {{ clientX: number, clientY: number }} at
   * @param {HTMLElement[]} items its items and separators
   */
  function showOwnMenu(at, items) {
    closePageMenu();
    const container = document.getElementById("toolbarContainer");
    if (!container) return;
    const menu = createElement(
      "div",
      { id: "pdflionPageMenu", className: "menu" },
      createElement("div", { className: "menuContainer", role: "menu" }, ...items),
    );
    container.append(menu);
    const { width, height } = menu.getBoundingClientRect();
    const left = Math.max(0, Math.min(at.clientX, window.innerWidth - width));
    const top = Math.max(0, Math.min(at.clientY, window.innerHeight - height));
    Object.assign(menu.style, { left: `${left}px`, top: `${top}px` });
    /** @returns {HTMLButtonElement[]} the items that can be chosen now, shown and enabled */
    const choices = () =>
      /** @type {HTMLButtonElement[]} */ ([...menu.querySelectorAll("button")]).filter(
        (choice) => !choice.disabled && choice.getClientRects().length > 0,
      );
    choices()[0]?.focus();
    const closing = new AbortController();
    const { signal } = closing;
    window.addEventListener(
      "pointerdown",
      ({ target }) => {
        if (!menu.contains(/** @type {Node} */ (target))) closePageMenu();
      },
      { capture: true, signal },
    );
    window.addEventListener("blur", () => closePageMenu(), { signal });
    window.addEventListener(
      "keydown",
      (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (event.key === "Escape") closePageMenu();
        else if (step) {
          const shown = choices();
          const index = shown.indexOf(/** @type {any} */ (document.activeElement));
          shown.at((index + step) % shown.length)?.focus();
        } else return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      { capture: true, signal },
    );
    signal.addEventListener("abort", () => menu.remove());
    menuClosing = closing;
  }

  /** Closes the page's own menu, if it's open. */
  function closePageMenu() {
    menuClosing?.abort();
    menuClosing = null;
  }

  /**
   * Keeps what pdf.js copies or cuts of the editors, for the page's own
   * menu, whose Paste reads the clipboard through navigator.clipboard,
   * which shows web pages images and text only, never pdf.js's own type.
   * It's kept for the other tabs too, which share the origin's storage, and
   * forgotten when a copy here holds no editors.
   */
  function followEditorCopies() {
    /** @param {ClipboardEvent} event */
    const keep = (event) => {
      const json = event.clipboardData?.getData(EDITORS_TYPE) || null;
      try {
        if (json) localStorage.setItem(COPIED_EDITORS_KEY, json);
        else localStorage.removeItem(COPIED_EDITORS_KEY);
      } catch {
        // No storage, as in a private window: this tab still has them.
      }
      copiedEditors = json;
    };
    // After pdf.js's listeners on document.
    for (const type of ["copy", "cut"]) {
      window.addEventListener(type, /** @type {EventListener} */ (keep));
    }
  }

  /** @returns {string | null} what pdf.js last copied of the editors, here or in another tab */
  function lastCopiedEditors() {
    try {
      return localStorage.getItem(COPIED_EDITORS_KEY) ?? copiedEditors;
    } catch {
      return copiedEditors;
    }
  }

  /**
   * Pastes from the clipboard at a place, for the page's own menu: it reads
   * the clipboard during the tap on Paste, as Safari requires, which may ask
   * first. An image there pastes as an image. With no image or text, which
   * is all the clipboard shows of pdf.js's copies, or if Safari won't read
   * it, the drawings, text boxes and images pdf.js copied last paste
   * (followEditorCopies()).
   *
   * @param {any} app
   * @param {Place} place
   */
  function pasteFromClipboard(app, place) {
    /** @type {Promise<ClipboardItems>} */
    let reading;
    try {
      reading = navigator.clipboard.read();
    } catch (error) {
      reading = Promise.reject(error);
    }
    reading
      .then(async (items) => {
        for (const item of items) {
          const type = item.types.find((name) => name.startsWith("image/"));
          if (!type) continue;
          const blob = await item.getType(type);
          await insertImageAt(app, place, new File([blob], "image", { type }));
          return;
        }
        // Text copied since, in PDFLion or elsewhere, which pastes nowhere here.
        const text = items.some((item) => item.types.some((name) => name.startsWith("text/")));
        const editors = text ? null : lastCopiedEditors();
        if (editors) await pasteEditorsAt(app, place, editors);
      }, async (error) => {
        console.warn("Couldn't read the clipboard:", error);
        // As when Safari shows nothing of the clipboard, holding pdf.js's
        // copy alone. Paste was chosen, and the copy is PDFLion's own.
        const editors = lastCopiedEditors();
        if (editors) await pasteEditorsAt(app, place, editors);
      })
      .catch((error) => console.warn("Couldn't paste:", error));
  }

  /**
   * Takes the paste event the host's page menu sends after its Paste, and
   * pastes what it holds at the menu's place, rather than where pdf.js would.
   * Other paste events, as from ⌘V, stay pdf.js's, but for an image, which
   * goes in the middle of the page in view, as pdf.js would put it, and
   * shows in the select tool, as from the menu. Text pasted into a field or
   * a text box stays theirs.
   *
   * @param {any} app
   * @param {ClipboardEvent} event
   */
  function pasteAtPlace(app, event) {
    const data = event.clipboardData;
    if (!data) return;
    // The data can be read only while the event is dispatched.
    const image = imageIn(data);
    if (!pastePlace && (!image || targetIn(event, "input, textarea, [contenteditable]"))) return;
    const place = pastePlace ?? middleInView(app);
    pastePlace = null;
    if (!place) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const editors = image ? "" : data.getData(EDITORS_TYPE);
    if (image) insertImageAt(app, place, image);
    else if (editors) pasteEditorsAt(app, place, editors);
  }

  /**
   * @param {DataTransfer} data
   * @returns {File | null} the first image pdf.js takes in it
   */
  function imageIn(data) {
    const item = [...data.items].find(
      (entry) => entry.kind === "file" && IMAGE_TYPES.includes(entry.type),
    );
    return item?.getAsFile() ?? null;
  }

  /**
   * @param {any} app
   * @returns {Place | null} the middle of the part in view of the current page
   */
  function middleInView(app) {
    const { pdfViewer } = app;
    const pageIndex = pdfViewer.currentPageNumber - 1;
    const view = pdfViewer.getPageView(pageIndex);
    const container = document.getElementById("viewerContainer");
    if (!view?.div || !view.viewport || !container) return null;
    const page = view.div.getBoundingClientRect();
    const shown = container.getBoundingClientRect();
    const clientX = (Math.max(page.left, shown.left) + Math.min(page.right, shown.right)) / 2;
    const clientY = (Math.max(page.top, shown.top) + Math.min(page.bottom, shown.bottom)) / 2;
    const point = view.viewport.convertToPdfPoint(
      clientX - page.left - view.div.clientLeft,
      clientY - page.top - view.div.clientTop,
    );
    return { pageIndex, point, scale: view.viewport.scale, clientX, clientY };
  }

  /**
   * Images dropped on a page go where they're dropped, as pasted ones do,
   * rather than to pdf.js, which puts them in the middle of the page in
   * its Stamp mode, which has no button.
   *
   * @param {any} app
   */
  function followImageDrops(app) {
    /** @param {DragEvent} event @returns {boolean} */
    const isImageDrag = (event) =>
      !!targetIn(event, PAGE) &&
      app.pdfViewer?.annotationEditorMode !== EDITOR_DISABLE &&
      [...(event.dataTransfer?.items ?? [])].some(
        (item) => item.kind === "file" && IMAGE_TYPES.includes(item.type),
      );
    window.addEventListener(
      "dragover",
      (event) => {
        if (!isImageDrag(event)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      },
      true,
    );
    window.addEventListener(
      "drop",
      (event) => {
        if (!isImageDrag(event) || !event.dataTransfer) return;
        const place = placeOf(app, event);
        const image = imageIn(event.dataTransfer);
        if (!place || !image) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        insertImageAt(app, { ...place, clientX: event.clientX, clientY: event.clientY }, image);
      },
      true,
    );
  }

  /**
   * Opens a file picker for an image, which goes centred on a place. It must
   * open during a press, or with the activation main grants, since browsers
   * open one only then.
   *
   * @param {any} app
   * @param {Place} place
   */
  function pickImage(app, place) {
    const input = createElement("input", {
      type: "file",
      accept: IMAGE_TYPES.join(","),
      hidden: true,
    });
    input.addEventListener(
      "change",
      () => {
        const [file] = input.files ?? [];
        input.remove();
        if (file && IMAGE_TYPES.includes(file.type)) insertImageAt(app, place, file);
      },
      { once: true },
    );
    input.addEventListener("cancel", () => input.remove(), { once: true });
    document.body.append(input);
    input.click();
  }

  /**
   * Adds an image as pdf.js's image annotation, centred on a place. pdf.js
   * makes them only in its Stamp mode, as its own paste does, whose tool is
   * hidden (hideStampTool()), so the image then shows selected in the select
   * tool, which moves it, and resizes it by its handles.
   *
   * @param {any} app
   * @param {Place} place
   * @param {File} file
   */
  async function insertImageAt(app, place, file) {
    const ui = uiManager(app);
    const mode = app.pdfViewer.annotationEditorMode;
    if (!ui || mode === EDITOR_DISABLE) return;
    const before = currentTool(app);
    if (mode !== EDITOR_STAMP) {
      const changed = modeChanged(app, EDITOR_STAMP);
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_STAMP });
      await changed;
    }
    // pdf.js makes an editor of its tool's kind, so in Stamp mode alone.
    const inStamp = ui.getMode() === EDITOR_STAMP;
    const layer = inStamp ? ui.getLayer(place.pageIndex) : null;
    const [offsetX, offsetY] = layer?.div ? layerPoint(layer.div, place) : [0, 0];
    const editor = layer?.div
      ? layer.createAndAddNewEditor({ offsetX, offsetY }, true, { bitmapFile: file })
      : null;
    if (!editor) {
      const why = !inStamp ? `mode ${ui.getMode()}` : !layer ? "no layer" : "no editor";
      logAction("Image not added", `page ${place.pageIndex + 1}, ${why}`);
    }
    // Stamp mode has no button, so the select tool follows, even without it.
    const selecting = app.pdfViewer.annotationEditorMode === EDITOR_INK ? null : modeChanged(app, EDITOR_INK);
    startAreaTool(app, "select");
    await selecting;
    returnAfterPaste(before);
    if (!editor) return;
    // It loads in the background, and pdf.js selects it as it shows, which
    // in the select tool keeps it selected (followAreaTools()).
    if (areaTool === "select" && !editor.isSelected) {
      commitDrawing(ui);
      ui.toggleSelected(editor);
    }
  }

  /**
   * @param {HTMLElement} div a page's editing layer, which pdf.js lays out
   *   unturned and turns by its `data-main-rotation` (web/pdf_viewer.css)
   * @param {{ clientX: number, clientY: number }} place in the window
   * @returns {number[]} the place in the layer's own, unturned pixels, as
   *   pdf.js places new editors (createAndAddNewEditor() in
   *   src/display/editor/annotation_editor_layer.js)
   */
  function layerPoint(div, { clientX, clientY }) {
    const { left, top } = div.getBoundingClientRect();
    const [dx, dy] = [clientX - left, clientY - top];
    const [width, height] = [div.offsetWidth, div.offsetHeight];
    switch (Number(div.getAttribute("data-main-rotation")) || 0) {
      case 90:
        return [dy, height - dx];
      case 180:
        return [width - dx, height - dy];
      case 270:
        return [width - dy, dx];
      default:
        return [dx, dy];
    }
  }

  /**
   * Pastes the drawings, highlights, text boxes and images pdf.js copied,
   * centred together on a place: pdf.js's own paste puts them on the current
   * page where they were, selected, so the place's page becomes the current
   * one first, and they move from there. Highlights can't move once pasted
   * (translateInPage() in src/display/editor/highlight.js does nothing), so
   * they're pasted where they go. They're pasted in the select tool, to
   * move them on.
   *
   * @param {any} app
   * @param {Place} place
   * @param {string} json what pdf.js copied
   */
  async function pasteEditorsAt(app, place, json) {
    const ui = uiManager(app);
    if (!ui || app.pdfViewer.annotationEditorMode === EDITOR_DISABLE) return;
    /** @type {unknown} */
    let copied;
    try {
      copied = JSON.parse(json);
    } catch {
      return;
    }
    if (!Array.isArray(copied) || copied.length === 0) return;
    const shift = shiftTo(copied, place.point, app.pdfViewer.getPageView(place.pageIndex)?.pdfPage?.view);
    const data = copied.map((editor) =>
      editor?.annotationType === EDITOR_HIGHLIGHT ? shiftedHighlight(editor, shift) : editor,
    );
    const toolBefore = currentTool(app);
    if (areaTool !== "select") {
      const changed =
        app.pdfViewer.annotationEditorMode === EDITOR_INK
          ? null
          : modeChanged(app, EDITOR_INK);
      startAreaTool(app, "select");
      await changed;
    }
    ui.onPageChanging({ pageNumber: place.pageIndex + 1 });
    const before = new Set(ui.getEditors(place.pageIndex));
    const text = JSON.stringify(data);
    await ui.paste({
      preventDefault() {},
      clipboardData: { items: [], getData: (/** @type {string} */ type) => (type === EDITORS_TYPE ? text : "") },
    });
    // In the order they were copied, as pdf.js adds them.
    const pasted = [...ui.getEditors(place.pageIndex)].filter(
      (editor) => editor.isSelected && !before.has(editor),
    );
    if (pasted.length !== data.length) {
      logAction("Paste", `${pasted.length} of ${data.length} pasted`);
    }
    pasted.forEach((editor, index) => {
      if (editor.editorType === "highlight") return;
      // pdf.js may have moved a copy from where it was, so from where it is.
      const rect = editor.getPDFRect?.();
      const wanted = data[index]?.rect;
      if (!rect || !Array.isArray(wanted)) return;
      moveEditorBy(editor, [
        (wanted[0] + wanted[2] - rect[0] - rect[2]) / 2 + shift[0],
        (wanted[1] + wanted[3] - rect[1] - rect[3]) / 2 + shift[1],
      ]);
    });
    returnAfterPaste(toolBefore);
  }

  /**
   * @param {any[]} copied what pdf.js copied, each with its rect
   * @param {number[]} point in PDF coordinates
   * @param {number[]} [page] the page's box, x1, y1, x2, y2
   * @returns {number[]} how far to move them, in PDF coordinates, so that
   *   the middle of the box around them is at the point, kept on the page
   *   as far as it fits, so that they keep their places to each other
   */
  function shiftTo(copied, point, page) {
    const boxes = copied
      .map((editor) => editor?.rect)
      .filter((rect) => Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite));
    if (boxes.length === 0) return [0, 0];
    const xs = boxes.flatMap(([x1, , x2]) => [x1, x2]);
    const ys = boxes.flatMap(([, y1, , y2]) => [y1, y2]);
    const [left, bottom, right, top] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    let dx = point[0] - (left + right) / 2;
    let dy = point[1] - (bottom + top) / 2;
    if (page) {
      /** @param {number} d @param {number} low @param {number} high @param {number} min @param {number} max */
      const keep = (d, low, high, min, max) =>
        high - low > max - min ? d : Math.min(Math.max(d, min - low), max - high);
      dx = keep(dx, left, right, Math.min(page[0], page[2]), Math.max(page[0], page[2]));
      dy = keep(dy, bottom, top, Math.min(page[1], page[3]), Math.max(page[1], page[3]));
    }
    return [dx, dy];
  }

  /**
   * @param {any} highlight as highlightCopy() makes it
   * @param {number[]} shift in PDF coordinates
   * @returns {any} it moved by the shift: its rect, and its line or boxes
   */
  function shiftedHighlight(highlight, [dx, dy]) {
    /** @param {unknown} points x, y pairs @returns {number[]} */
    const moved = (points) =>
      Array.from(/** @type {ArrayLike<number>} */ (points ?? []), (value, i) => value + (i % 2 ? dy : dx));
    const copy = { ...highlight, rect: moved(highlight.rect) };
    if (highlight.quadPoints) copy.quadPoints = moved(highlight.quadPoints);
    if (Array.isArray(highlight.inkLists)) copy.inkLists = highlight.inkLists.map(moved);
    return copy;
  }

  /**
   * Has the next press in the select tool that lets go of what a paste put
   * there turn the tool that was on before on again, if one was.
   *
   * @param {Tool} before
   */
  function returnAfterPaste(before) {
    const wasTool = isToolMode(before.mode) && before.mode !== EDITOR_STAMP;
    returnTool = areaTool === "select" && wasTool && before.area !== "select" ? before : null;
  }

  /**
   * Moves an editor by a shift, without a step to undo of its own: undoing
   * the paste removes it.
   *
   * @param {any} editor
   * @param {number[]} shift in PDF coordinates
   */
  function moveEditorBy(editor, [dx, dy]) {
    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) return;
    // translateInPage() takes a move down the page as positive, turned as
    // the page shows.
    const [x, y] = editor.pageTranslationToScreen(dx, -dy);
    editor.translateInPage(x, y);
    editor.translationDone();
  }

  /**
   * Adds pen-only drawing's item to the top of the ⋮ menu, as a setting
   * of its own that applies to every tool, rather than a switch in some
   * tools' option boxes, which looked as if it applied to that tool alone.
   * Choosing it turns it on or off, and the web app's Home has it too.
   *
   * @param {any} app
   * @returns {HTMLButtonElement | null}
   */
  function addPenOnlyItem(app) {
    const container = document.getElementById("secondaryToolbarButtonContainer");
    if (!container) return null;
    const button = makeButton("pdflionSecondaryPenOnly", "toolbarButton labeled", t("drawOnlyWithPen"));
    button.setAttribute("role", "menuitemcheckbox");
    button.setAttribute("aria-checked", String(penOnly));
    button.classList.toggle("toggled", penOnly);
    button.addEventListener("click", () => {
      storePenOnly(!penOnly);
      app.secondaryToolbar?.close();
    });
    container.prepend(button, createElement("div", { className: "horizontalToolbarSeparator" }));
    return button;
  }

  /**
   * Adds the pages' colours to the ⋮ menu, after pen-only drawing: Original
   * Colours, Sepia and Dark, one of them on, as pdf.js shows its scroll
   * modes. They change how every tab shows its pages, never the document.
   *
   * @param {any} app
   * @returns {Partial<Record<PageColors, HTMLButtonElement>>}
   */
  function addPageColorItems(app) {
    const container = document.getElementById("secondaryToolbarButtonContainer");
    if (!container) return {};
    /** @type {[PageColors, string][]} */
    const choices = [
      ["original", t("pageColorsOriginal")],
      ["sepia", t("pageColorsSepia")],
      ["dark", t("pageColorsDark")],
    ];
    /** @type {Partial<Record<PageColors, HTMLButtonElement>>} */
    const items = {};
    const group = createElement("div", { id: "pdflionPageColors", role: "group", ariaLabel: t("pageColors") });
    for (const [colors, label] of choices) {
      const id = `pdflionSecondaryPageColors${colors[0].toUpperCase()}${colors.slice(1)}`;
      const button = makeButton(id, "toolbarButton labeled pdflionPageColorsItem", label);
      button.setAttribute("role", "menuitemradio");
      button.addEventListener("click", () => {
        storePageColors(colors);
        app.secondaryToolbar?.close();
      });
      group.append(button);
      items[colors] = button;
    }
    container.prepend(group, createElement("div", { className: "horizontalToolbarSeparator" }));
    showPageColors(pageColors, items);
    return items;
  }

  /**
   * Shows the pages in their colours, as main sends them: overrides.css tints
   * or darkens the pages, with their drawings, annotations and images, by
   * the class of #outerContainer.
   *
   * @param {PageColors | undefined} colors
   * @param {Partial<Record<PageColors, HTMLButtonElement>>} [items]
   */
  function showPageColors(colors, items = pageColorItems) {
    pageColors = colors === "sepia" || colors === "dark" ? colors : "original";
    const outerContainer = document.getElementById("outerContainer");
    outerContainer?.classList.toggle("pdflionSepia", pageColors === "sepia");
    outerContainer?.classList.toggle("pdflionDark", pageColors === "dark");
    for (const [name, item] of Object.entries(items)) {
      item?.setAttribute("aria-checked", String(name === pageColors));
      item?.classList.toggle("toggled", name === pageColors);
    }
  }

  /**
   * Has main keep the pages' colours, which it sends every tab.
   *
   * @param {PageColors} colors
   */
  function storePageColors(colors) {
    showPageColors(colors);
    logAction("Page colours", colors);
    window.pdflion.setToolSettings({ pageColors: colors });
  }

  /**
   * Shows whether only a pen draws, as main sends it: on its ⋮ menu item, and on
   * #outerContainer, where overrides.css lets fingers scroll the pages under
   * the eraser and Highlight.
   *
   * @param {{ penOnly?: boolean, penOnlyChosen?: boolean }} settings
   */
  function showPenOnly(settings) {
    penOnly = settings.penOnly === true;
    penOnlyChosen = settings.penOnlyChosen === true;
    document.getElementById("outerContainer")?.classList.toggle("pdflionPenOnly", penOnly);
    penOnlyItem?.setAttribute("aria-checked", String(penOnly));
    // As pdf.js shows the scroll mode chosen, for one.
    penOnlyItem?.classList.toggle("toggled", penOnly);
  }

  /**
   * Has main keep whether only a pen draws, which it sends every tab, and
   * which counts as chosen from then on.
   *
   * @param {boolean} on
   */
  function storePenOnly(on) {
    showPenOnly({ penOnly: on, penOnlyChosen: true });
    window.pdflion.setToolSettings({ penOnly: on });
  }

  /**
   * Pen-only drawing, as iPadOS's "Only Draw with Apple Pencil": the first
   * pen to press on a page turns it on, unless it was ever turned on or off
   * before, and its item in the ⋮ menu turns it off. While it's on and any
   * tool is, a finger's press on a page never reaches pdf.js's layers, which
   * would draw, select or erase with it, nor PDFLion's tools: fingers act as
   * with no tool on. Its default stays, so
   * the browser scrolls, and pdf.js's TouchManager, which follows touch
   * events, pinches. The eraser and its circle leave such fingers alone too.
   *
   * While a pen is down on a page with one of those tools on, or its eraser
   * end with any, a resting palm scrolls nothing: every touchmove is
   * cancelled where it still can be, as pdf.js cancels the pen's own, which
   * Safari sends too. Nor does a palm start pdf.js's pinch then, which would
   * end the stroke, nor does the pen's own touch with a palm already down.
   *
   * Safari's pen touches on a page, by their `touchType`, have their default
   * prevented from the start while one of those tools is on, or Safari would
   * pan with the pen, as it does with fingers, and cancel the stroke.
   *
   * It also keeps a pen from losing pdf.js's drawing: see followLostLifts().
   *
   * @param {any} app
   */
  function followPen(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    followLostLifts(app, container);
    container.addEventListener(
      "pointerdown",
      (event) => {
        if (!(/** @type {any} */ (event.target)?.closest?.(PAGE))) return;
        if (event.pointerType === "pen") pressedWithPen(app, event);
        // A finger places the caret in a text box, and drags its handles.
        else if (isFingerKeptOff(app, event) && !targetIn(event, TEXT_BOX)) event.stopPropagation();
      },
      true,
    );
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(
        type,
        (event) => {
          if (/** @type {PointerEvent} */ (event).pointerId === penDown) penDown = null;
        },
        true,
      );
    }
    window.addEventListener(
      "touchstart",
      (event) => {
        // Touch.touchType is Safari's, which has a pen's touches as `stylus`.
        const stylus = [...event.changedTouches].every(
          (touch) => /** @type {any} */ (touch).touchType === "stylus",
        );
        const tool = app.pdfViewer?.annotationEditorMode;
        if (penDown !== null || (stylus && PEN_TOOLS.has(tool))) event.stopPropagation();
        // The pages' touch-action lets fingers scroll, and the pen's own touch
        // would too: Safari pans with it wherever the pages can scroll its way,
        // and cancels its pointer after the stroke's first point. Cancelling
        // its touchmoves comes too late for that, its touchstart doesn't.
        const target = /** @type {any} */ (event.target);
        const onPage = target?.closest?.(PAGE) && !target?.closest?.(TEXT_BOX);
        if (stylus && onPage && PEN_TOOLS.has(tool) && event.cancelable) event.preventDefault();
      },
      { capture: true, passive: false },
    );
    window.addEventListener(
      "touchmove",
      (event) => {
        if (penDown !== null && event.cancelable) event.preventDefault();
      },
      { capture: true, passive: false },
    );
  }

  /**
   * Keeps a press that ended badly from stopping the next ones, in any tool:
   * - A pen has one tip, so its press means that its last one ended, even if
   *   no lift came, as when iPadOS takes the pen over, and so does any press
   *   outside the pages, which may choose another tool. pdf.js would wait for
   *   that lift, from that pointer, and draw nothing until then
   *   (`CurrentPointers` in src/display/editor/tools.js), and a stroke left
   *   open across tools would end as the new tool's (`#currentDraw` in
   *   src/display/editor/draw.js), so it gets one first.
   * - A layer ignores the press after one it never saw end: one the browser
   *   cancelled, whose `button` isn't 0, or lifted outside the layer
   *   (`pointerup()` in src/display/editor/annotation_editor_layer.js).
   *   Its pointerdown() forgets the press, and with no target does no more.
   *
   * @param {any} app
   * @param {HTMLElement} container #viewerContainer
   */
  function followLostLifts(app, container) {
    window.addEventListener(
      "pointerdown",
      ({ pointerType, target }) => {
        if (penDown === null) return;
        // A finger on the pages may be a palm, while the pen draws.
        if (pointerType !== "pen" && container.contains(/** @type {Node} */ (target))) return;
        pointerType = "pen";
        const lift = { pointerId: penDown, pointerType, button: 0, bubbles: true };
        window.dispatchEvent(new PointerEvent("pointerup", lift));
      },
      true,
    );
    /** @type {number | null} the index of the page last pressed on */
    let pressed = null;
    container.addEventListener(
      "pointerdown",
      ({ target }) => {
        const page = /** @type {any} */ (target)?.closest?.(PAGE);
        pressed = page ? Number(page.dataset.pageNumber) - 1 : null;
      },
      true,
    );
    // After the layer's own listeners. In Highlight its text layer takes presses.
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(type, () => {
        const mode = app.pdfViewer?.annotationEditorMode;
        if (pressed === null || mode === EDITOR_HIGHLIGHT || !isToolMode(mode)) return;
        uiManager(app)?.getLayer(pressed)?.pointerdown({ button: 0, target: null });
        pressed = null;
      });
    }
  }

  /**
   * @param {number | undefined} mode an `AnnotationEditorType`
   * @returns {boolean} whether it's a drawing tool, not none or disabled
   */
  function isToolMode(mode) {
    return mode !== undefined && mode !== EDITOR_NONE && mode !== EDITOR_DISABLE;
  }

  /**
   * A pen pressed on a page: the first ever turns pen-only drawing on.
   *
   * @param {any} app
   * @param {PointerEvent} event
   */
  function pressedWithPen(app, event) {
    if (!penOnly && !penOnlyChosen) storePenOnly(true);
    const tool = app.pdfViewer.annotationEditorMode;
    const eraserEnd = event.button === PEN_ERASER_BUTTON && tool !== EDITOR_DISABLE;
    if (PEN_TOOLS.has(tool) || eraserEnd) penDown = event.pointerId;
  }

  /**
   * @param {any} app
   * @param {PointerEvent} event
   * @returns {boolean} whether it's a finger that only scrolls and zooms, as
   *   with no tool on: pen-only drawing is on, and so is a tool, any of them,
   *   Pencil, Highlight, Text, the eraser, the select and screenshot tools.
   */
  function isFingerKeptOff(app, event) {
    return (
      penOnly && event.pointerType === "touch" && isToolMode(app.pdfViewer?.annotationEditorMode)
    );
  }

  /**
   * Keeps the paper under the fingers of a pinch, as iPadOS does. pdf.js
   * zooms about the fingers' midpoint as if it could always scroll there,
   * but a page narrower than the view stays centred, and the pages stop at
   * the document's edges, so the paper slid away from the fingers, and
   * jumped back once the pages could scroll again.
   *
   * The pinch holds the point of the page under its midpoint where it
   * began. After each of pdf.js's zooms and pans, the pages scroll to put
   * that point back under the midpoint, and what they can't scroll,
   * #viewerContainer makes up by moving, clipped to its place, and settles
   * back as the fingers lift. Moving #viewer instead would shrink what the
   * container scrolls, which clamps its scrolling. pdf.js binds the
   * callbacks as its TouchManager is made, so this goes before.
   *
   * @param {any} app
   */
  function holdPaperWhilePinching(app) {
    const { touchPinchCallback, touchPanCallback, touchPinchEndCallback } = app;
    if (
      typeof touchPinchCallback !== "function" ||
      typeof touchPanCallback !== "function" ||
      typeof touchPinchEndCallback !== "function"
    ) {
      return;
    }
    /**
     * The point held, as shares of its page's content box, which zooming
     * and turning keep.
     * @type {{ page: HTMLElement, x: number, y: number } | null}
     */
    let held = null;
    /** How far the container is moved, in CSS pixels. */
    let shift = [0, 0];
    /** The fingers' midpoint, in the viewer's CSS pixels, by the last touch event. */
    let fingers = /** @type {number[] | null} */ (null);
    /** @type {Animation | null} the container settling back after a pinch */
    let settling = null;
    /** @param {TouchEvent} event */
    const followFingers = ({ touches }) => {
      fingers =
        touches.length >= 2
          ? [
              (touches[0].clientX + touches[1].clientX) / 2,
              (touches[0].clientY + touches[1].clientY) / 2,
            ]
          : null;
    };
    // Before pdf.js's TouchManager, whose listeners are on window too.
    for (const type of ["touchstart", "touchmove"]) {
      window.addEventListener(type, /** @type {EventListener} */ (followFingers), {
        capture: true,
        passive: true,
      });
    }

    const pinching = () => !!app.pdfDocument && !app.pdfViewer?.isInPresentationMode;

    /**
     * @param {number[]} by
     * @returns {Keyframe} the container moved by that much, and clipped to
     *   where it is unmoved, so that it never covers the toolbar
     */
    const moved = ([x, y]) => ({
      translate: `${x}px ${y}px`,
      clipPath: `inset(${Math.max(0, -y)}px ${Math.max(0, x)}px ${Math.max(0, y)}px ${Math.max(0, -x)}px)`,
    });

    /**
     * @param {HTMLElement} container
     * @param {number[]} by
     */
    const move = (container, by) => {
      shift = by;
      const { translate, clipPath } = by[0] || by[1] ? moved(by) : { translate: "", clipPath: "" };
      container.style.translate = /** @type {string} */ (translate);
      container.style.clipPath = /** @type {string} */ (clipPath);
    };

    /**
     * @param {HTMLElement} page
     * @returns {number[]} the place of the point held on it, without the
     *   container's move
     */
    const placeOf = (page) => {
      const box = page.getBoundingClientRect();
      // The content box, without the page's border, which doesn't zoom.
      const { x, y } = /** @type {NonNullable<typeof held>} */ (held);
      return [
        box.left + page.clientLeft + x * page.clientWidth - shift[0],
        box.top + page.clientTop + y * page.clientHeight - shift[1],
      ];
    };

    /**
     * Holds the point under the fingers, at the gesture's first move.
     *
     * @param {number} x
     * @param {number} y
     */
    const hold = (x, y) => {
      if (held?.page.isConnected) return;
      const { container } = app.pdfViewer;
      if (settling) {
        // A pinch while the last one settles takes the pages from where they are.
        const now = getComputedStyle(container).translate.split(" ").map(parseFloat);
        settling.cancel();
        settling = null;
        move(container, [now[0] || 0, now[1] || 0]);
      }
      const page = /** @type {HTMLElement | null} */ (
        document.elementFromPoint(x, y)?.closest(".page[data-page-number]") ??
          app.pdfViewer.getPageView(app.pdfViewer.currentPageNumber - 1)?.div ??
          null
      );
      if (!page || !(page.clientWidth > 0 && page.clientHeight > 0)) return;
      const box = page.getBoundingClientRect();
      held = {
        page,
        x: (x - box.left - page.clientLeft) / page.clientWidth,
        y: (y - box.top - page.clientTop) / page.clientHeight,
      };
    };

    /**
     * Puts the point held under the fingers: as far as the pages scroll,
     * and the rest by moving the container.
     *
     * @param {number} x
     * @param {number} y
     */
    const keepUnder = (x, y) => {
      const page = held?.page;
      if (!page?.isConnected) return;
      const [fromX, fromY] = placeOf(page);
      // pdf.js's own, which keeps what the browser rounds off.
      app.pdfViewer.panBy(x - fromX, y - fromY);
      const [atX, atY] = placeOf(page);
      // Scrolling puts the pages at whole device pixels.
      const rest = (/** @type {number} */ d) => (Math.abs(d) < 1 ? 0 : d);
      move(app.pdfViewer.container, [rest(x - atX), rest(y - atY)]);
    };

    app.touchPinchCallback = function (
      /** @type {number[]} */ origin,
      /** @type {number} */ prevDistance,
      /** @type {number} */ distance,
      /** @type {number} */ panX,
      /** @type {number} */ panY,
    ) {
      if (pinching()) hold(origin[0], origin[1]);
      touchPinchCallback.call(this, origin, prevDistance, distance, panX, panY);
      if (pinching()) keepUnder(origin[0] + panX, origin[1] + panY);
    };
    app.touchPanCallback = function (/** @type {number} */ dx, /** @type {number} */ dy) {
      const at = fingers;
      if (!at || !pinching()) {
        touchPanCallback.call(this, dx, dy);
        return;
      }
      hold(at[0] - dx, at[1] - dy);
      touchPanCallback.call(this, dx, dy);
      keepUnder(at[0], at[1]);
    };
    app.touchPinchEndCallback = function () {
      touchPinchEndCallback.call(this);
      held = null;
      const container = app.pdfViewer?.container;
      const from = shift;
      if (!container || !(from[0] || from[1])) return;
      move(container, [0, 0]);
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const animation = container.animate([moved(from), moved([0, 0])], {
        duration: PINCH_SETTLE_TIME,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
      });
      settling = animation;
      animation.finished.then(
        () => {
          if (settling === animation) settling = null;
        },
        () => {},
      );
    };
  }

  /**
   * Zooms the document for a pinch on a trackpad in Safari, as pdf.js does
   * for Chromium's, which comes as wheel events with ctrlKey. Safari sends
   * it as gesture events alone, without touches, so pdf.js's TouchManager
   * never sees it, and Safari would zoom the whole app. A pinch with fingers
   * on the screen, which brings gesture events too, stays TouchManager's,
   * and so does a pinch that comes as wheel events after all.
   *
   * Safari's own zoom is prevented for every pinch on the pages, fingers'
   * too, which it would otherwise zoom the app by as pdf.js zooms the
   * document, moving the pages under the fingers.
   *
   * @param {any} app
   */
  function followTrackpadPinch(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    /** How many fingers are on the screen, as the last touch event said, and when. */
    let touches = 0;
    let touchedAt = -Infinity;
    /** @param {TouchEvent} event */
    const countTouches = (event) => {
      touches = event.touches?.length ?? 0;
      touchedAt = event.timeStamp;
    };
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      window.addEventListener(type, /** @type {EventListener} */ (countTouches), {
        capture: true,
        passive: true,
      });
    }
    /**
     * The pinch, from the scale it started at, or null for fingers'.
     * @type {{ scale: number, byWheel: boolean } | null}
     */
    let pinch = null;
    window.addEventListener(
      "wheel",
      (event) => {
        if (pinch && event.ctrlKey) pinch.byWheel = true;
      },
      true,
    );
    container.addEventListener("gesturestart", (event) => {
      event.preventDefault();
      // A finger pinch's gesture comes with its second finger's touchstart.
      // A count that old is one whose end never came.
      const fingers = touches > 0 && event.timeStamp - touchedAt < FINGERS_TIME;
      pinch =
        fingers || app.pdfViewer?.isInPresentationMode
          ? null
          : { scale: app.pdfViewer.currentScale, byWheel: false };
    });
    container.addEventListener("gesturechange", (event) => {
      event.preventDefault();
      if (!pinch) return;
      const { scale, clientX, clientY } = /** @type {any} */ (event);
      if (pinch.byWheel || !(scale > 0)) return;
      // From where it started, so that pdf.js's rounding doesn't add up.
      const factor = (pinch.scale * scale) / app.pdfViewer.currentScale;
      if (Math.abs(factor - 1) >= 0.005) app.updateZoom(null, factor, [clientX, clientY]);
    });
    container.addEventListener("gestureend", (event) => {
      event.preventDefault();
      pinch = null;
    });
  }

  /**
   * A scrollbar of the pages' own, on the right, whose thumb a finger, a pen
   * or a pointer drags, where the browser's are overlays that show only as
   * the pages scroll, and can't be dragged, as Safari's on an iPad. With a
   * touch screen alone, since a mouse's browser has scrollbars it drags.
   */
  function addScrollbar() {
    const container = document.getElementById("viewerContainer");
    const main = document.getElementById("mainContainer");
    if (!container || !main) return;
    const bar = document.createElement("div");
    bar.id = "pdflionScrollbar";
    bar.hidden = true;
    // The pages scroll with keys and screen readers as they are.
    bar.setAttribute("aria-hidden", "true");
    const thumb = document.createElement("div");
    thumb.className = "pdflionScrollThumb";
    bar.append(thumb);
    main.append(bar);

    const coarse = window.matchMedia("(pointer: coarse)");
    const overlay = hasOverlayScrollbars();
    let pending = 0;
    const place = () => {
      pending = 0;
      const own = coarse.matches && overlay;
      container.classList.toggle("pdflionOwnScrollbar", own);
      const { scrollTop, scrollHeight, clientHeight } = container;
      const range = scrollHeight - clientHeight;
      // Not for the little that page-fit's margins leave to scroll, where
      // the thumb would fill the track, and take taps beside the page.
      bar.hidden = !own || range < clientHeight * SCROLL_LEAST;
      if (bar.hidden) return;
      const track = bar.clientHeight;
      const share = clientHeight / scrollHeight;
      const size = Math.min(track, Math.max(SCROLL_THUMB_MIN, track * share));
      const top = ((track - size) * Math.min(scrollTop, range)) / range;
      thumb.style.height = `${size}px`;
      thumb.style.transform = `translateY(${top}px)`;
    };
    const update = () => {
      pending ||= requestAnimationFrame(place);
    };
    container.addEventListener("scroll", update, { passive: true });
    const resizes = new ResizeObserver(update);
    resizes.observe(container);
    // The pages, which zooming resizes.
    const viewer = document.getElementById("viewer");
    if (viewer) resizes.observe(viewer);
    coarse.addEventListener("change", update);
    update();

    thumb.addEventListener("pointerdown", (down) => {
      if (down.button !== 0) return;
      down.preventDefault();
      down.stopPropagation();
      try {
        thumb.setPointerCapture(down.pointerId);
      } catch {
        // Not a pointer the browser has down, as the tests' events aren't.
      }
      const start = container.scrollTop;
      const free = bar.clientHeight - thumb.offsetHeight;
      const perPixel = free > 0 ? (container.scrollHeight - container.clientHeight) / free : 0;
      bar.classList.toggle("pdflionDragging", true);
      const dragging = new AbortController();
      const { signal } = dragging;
      thumb.addEventListener(
        "pointermove",
        ({ pointerId, clientY }) => {
          if (pointerId !== down.pointerId) return;
          container.scrollTop = start + (clientY - down.clientY) * perPixel;
        },
        { signal },
      );
      /** @param {PointerEvent} event */
      const end = ({ pointerId }) => {
        if (pointerId !== down.pointerId) return;
        dragging.abort();
        bar.classList.toggle("pdflionDragging", false);
      };
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        thumb.addEventListener(type, /** @type {EventListener} */ (end), { signal });
      }
    });
  }

  /**
   * @returns {boolean} whether the browser's scrollbars are overlays, which
   *   take no room beside what they scroll
   */
  function hasOverlayScrollbars() {
    const probe = document.createElement("div");
    probe.style.cssText =
      "position: absolute; top: -200px; width: 100px; height: 100px; overflow: scroll";
    document.body.append(probe);
    const overlay = probe.offsetWidth === probe.clientWidth;
    probe.remove();
    return overlay;
  }

  /**
   * In Page Scrolling, where pdf.js shows one page at a time, turns pages as
   * a book app does: a tap or click beside the page, on the viewer's dark
   * background, goes to the previous page on the left and the next on the
   * right, and so does a finger's swipe to the right or left. A swipe is
   * left alone where it would draw, with a drawing tool on that fingers draw
   * with, and where the page is wider than the view, which it scrolls.
   * Scrolling down or up with a mouse wheel or a trackpad goes to the next or
   * previous page, once the page is at its edge (`followWheelTurns()`).
   *
   * @param {any} app
   */
  function followPageTurns(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    const isPageMode = () => app.pdfViewer?.scrollMode === SCROLL_MODE_PAGE;
    /**
     * @param {number} delta 1 for the next page, -1 for the previous
     * @returns {boolean} whether the page turned
     */
    const turn = (delta) =>
      delta > 0 ? app.pdfViewer.nextPage() : app.pdfViewer.previousPage();

    followWheelTurns(app, container, isPageMode, turn);

    container.addEventListener("click", (event) => {
      const target = /** @type {Element | null} */ (event.target);
      if (!isPageMode() || !target || target.closest(".page")) return;
      const page = app.pdfViewer.getPageView(app.page - 1)?.div;
      if (!page) return;
      const { left, right } = page.getBoundingClientRect();
      if (event.clientX < left) turn(-1);
      else if (event.clientX > right) turn(1);
    });

    // Touch events, which go on while the browser pans, where it cancels
    // the pointer's events. A pen's own touches, as Safari marks them, are
    // left out.
    /** @type {{ x: number, y: number, time: number } | null} */
    let swipe = null;
    container.addEventListener(
      "touchstart",
      (event) => {
        const [touch] = event.touches;
        // The eraser and the area tools are in ink mode, a tool too.
        const drawsWithFingers =
          isToolMode(app.pdfViewer?.annotationEditorMode) &&
          !isFingerKeptOff(app, /** @type {any} */ ({ pointerType: "touch" }));
        swipe =
          event.touches.length === 1 &&
          /** @type {any} */ (touch).touchType !== "stylus" &&
          isPageMode() &&
          !drawsWithFingers
            ? { x: touch.clientX, y: touch.clientY, time: event.timeStamp }
            : null;
      },
      { capture: true, passive: true },
    );
    container.addEventListener(
      "touchend",
      (event) => {
        const start = swipe;
        swipe = null;
        const [touch] = event.changedTouches;
        if (!start || !touch || event.touches.length > 0) return;
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        const wider = container.scrollWidth > container.clientWidth + 1;
        if (
          !wider &&
          Math.abs(dx) >= SWIPE_DISTANCE &&
          Math.abs(dx) > 2 * Math.abs(dy) &&
          event.timeStamp - start.time <= SWIPE_TIME
        ) {
          turn(dx < 0 ? 1 : -1);
        }
      },
      { capture: true, passive: true },
    );
    container.addEventListener("touchcancel", () => (swipe = null), { capture: true, passive: true });
  }

  /**
   * A finger that pulls the pages up past the end of the document, by more
   * than half the view's height, adds a page there: a hint at the bottom
   * shows how far it has pulled, and its lift opens a sheet of Insert Page's
   * backgrounds (chooseEndPage()). It counts from where the pages reached
   * their end, on the last page, so a swipe that scrolls there first pulls
   * only by the rest. A second finger, a pen's own touches, a drawing tool
   * that fingers draw with, and documents locked against page changes are
   * left alone, as are the page overview and Presentation Mode.
   *
   * @param {any} app
   */
  function followPullForPage(app) {
    const container = document.getElementById("viewerContainer");
    if (!container) return;
    /** @type {{ hint: HTMLElement, text: HTMLElement, progress: HTMLProgressElement } | null} */
    let shown = null;
    /**
     * Shows how far the finger pulled, made at the first pull.
     * @param {number} pulled in CSS pixels
     * @param {number} share of what adds a page
     */
    const showHint = (pulled, share) => {
      if (!shown && pulled < PULL_HINT) return;
      if (!shown) {
        const text = createElement("span");
        const progress = /** @type {HTMLProgressElement} */ (createElement("progress", { max: 1 }));
        const hint = createElement("div", { id: "pdflionPullHint" }, text, progress);
        hint.setAttribute("role", "status");
        document.body.append(hint);
        shown = { hint, text, progress };
      }
      shown.hint.hidden = pulled < PULL_HINT;
      shown.progress.value = Math.min(share, 1);
      shown.text.textContent = t(share >= 1 ? "releaseToAddPage" : "pullToAddPage");
    };
    /** @type {{ id: number, from: number | null, pull: number } | null} */
    let pull = null;
    const atEnd = () =>
      app.pdfDocument &&
      app.page === app.pagesCount &&
      container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
    const end = () => {
      pull = null;
      if (shown) shown.hint.hidden = true;
    };
    container.addEventListener(
      "touchstart",
      (event) => {
        const [touch] = event.touches;
        const drawsWithFingers =
          isToolMode(app.pdfViewer?.annotationEditorMode) &&
          !isFingerKeptOff(app, /** @type {any} */ ({ pointerType: "touch" }));
        if (
          event.touches.length !== 1 ||
          /** @type {any} */ (touch).touchType === "stylus" ||
          drawsWithFingers ||
          busy ||
          locked ||
          overview ||
          endPageSheet ||
          app.pdfViewer?.isInPresentationMode
        ) {
          end();
          return;
        }
        pull = { id: touch.identifier, from: null, pull: 0 };
      },
      { capture: true, passive: true },
    );
    container.addEventListener(
      "touchmove",
      (event) => {
        if (!pull) return;
        const touch = [...event.touches].find(({ identifier }) => identifier === pull?.id);
        if (!touch || event.touches.length !== 1) {
          end();
          return;
        }
        // Where the pages reached their end, and from where the finger came
        // back down, which pulls anew.
        if (pull.from === null || touch.clientY > pull.from) {
          pull.from = atEnd() ? touch.clientY : null;
        }
        pull.pull = pull.from === null ? 0 : pull.from - touch.clientY;
        showHint(pull.pull, pull.pull / (container.clientHeight * PULL_FOR_PAGE));
      },
      { capture: true, passive: true },
    );
    container.addEventListener(
      "touchend",
      (event) => {
        const done = pull;
        if (!done || event.touches.length > 0) return;
        end();
        if (done.pull >= container.clientHeight * PULL_FOR_PAGE && atEnd()) {
          logAction("Pull", "add page at the end");
          chooseEndPage(app);
        }
      },
      { capture: true, passive: true },
    );
    container.addEventListener("touchcancel", end, { capture: true, passive: true });
  }

  /**
   * Asks which background the page added after the last one gets, in a
   * sheet at the bottom of the viewer: Insert Page's backgrounds, and
   * Cancel, which Esc and a press elsewhere do too.
   *
   * @param {any} app
   */
  function chooseEndPage(app) {
    if (endPageSheet) return;
    const closing = new AbortController();
    const close = () => {
      closing.abort();
      sheet.remove();
      endPageSheet = null;
    };
    const items = createElement(
      "div",
      { className: "pdflionEndPageItems" },
      ...PAGE_BACKGROUNDS.map(([background, text]) => {
        const item = backgroundItem(`pdflionEndPage-${background}`, background, text);
        item.addEventListener("click", () => {
          close();
          void insertPage(app, background, false, app.pagesCount);
        });
        return item;
      }),
    );
    const cancel = createElement("button", { type: "button", textContent: t("cancel") });
    cancel.addEventListener("click", close);
    const sheet = createElement(
      "div",
      { id: "pdflionEndPage" },
      createElement("h2", { textContent: t("addPageAtEnd") }),
      items,
      cancel,
    );
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", t("addPageAtEnd"));
    document.body.append(sheet);
    endPageSheet = sheet;
    const { signal } = closing;
    window.addEventListener(
      "pointerdown",
      (event) => {
        if (!sheet.contains(/** @type {Node} */ (event.target))) close();
      },
      { capture: true, signal },
    );
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      },
      { capture: true, signal },
    );
  }

  /**
   * In Page Scrolling, a wheel or trackpad scrolling down past the bottom of
   * the page goes to the next page, at its top, and scrolling up past its top
   * to the previous page, at its bottom, as Preview does. A page that fits
   * the view is always at both. A gesture that scrolled the page turns none,
   * so that reaching the edge stops there, and one that turned a page scrolls
   * the new one no further. Zooming with Ctrl or ⌘, sideways scrolling, and
   * fields and text boxes, which scroll themselves, are left alone.
   *
   * @param {any} app
   * @param {HTMLElement} container `#viewerContainer`
   * @param {() => boolean} isPageMode
   * @param {(delta: number) => boolean} turn
   */
  function followWheelTurns(app, container, isPageMode, turn) {
    /** @type {{ last: number, scrolled: boolean, turned: boolean, push: number } | null} */
    let gesture = null;
    container.addEventListener(
      "wheel",
      (event) => {
        if (
          !isPageMode() ||
          app.pdfViewer.isInPresentationMode ||
          event.ctrlKey ||
          event.metaKey
        ) {
          gesture = null;
          return;
        }
        const target = /** @type {Element | null} */ (event.target);
        if (target?.closest?.("input, textarea, select, [contenteditable]")) return;
        if (event.timeStamp - (gesture?.last ?? -Infinity) > WHEEL_GESTURE_GAP) {
          gesture = { last: 0, scrolled: false, turned: false, push: 0 };
        }
        const now = /** @type {NonNullable<typeof gesture>} */ (gesture);
        now.last = event.timeStamp;
        if (now.turned) {
          event.preventDefault();
          return;
        }
        if (event.deltaY === 0 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        const down = event.deltaY > 0;
        // The paper's own edge, inside pdf.js's transparent border, since
        // the margins around it may scroll a little more, as with Page Fit.
        const pages = [...container.querySelectorAll("#viewer .page")].map((page) => {
          const top = page.getBoundingClientRect().top + page.clientTop;
          return { top, bottom: top + page.clientHeight };
        });
        if (pages.length === 0) return;
        const view = container.getBoundingClientRect();
        const atEdge = down
          ? Math.max(...pages.map(({ bottom }) => bottom)) <= view.bottom + 1
          : Math.min(...pages.map(({ top }) => top)) >= view.top - 1;
        if (!atEdge) {
          now.scrolled = true;
          return;
        }
        if (now.scrolled) return;
        // Lines and pages, as some mice scroll on Windows and Linux, count
        // as a push enough each.
        now.push +=
          event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? Math.abs(event.deltaY) : WHEEL_TURN_PUSH;
        if (now.push < WHEEL_TURN_PUSH) return;
        event.preventDefault();
        now.turned = true;
        if (turn(down ? 1 : -1) && !down) container.scrollTop = container.scrollHeight;
      },
      { passive: false },
    );
  }

  /**
   * Adds Save as Favourite to the end of the option boxes of Highlight, Text,
   * Pencil and the eraser.
   */
  function addSaveFavouriteButtons() {
    for (const [tool, { name }] of Object.entries(FAVOURITE_TOOLS)) {
      // PDFLion's text tool saves it from its box's bar.
      if (tool === "freetext") continue;
      const container = document.querySelector(
        `#editor${name}ParamsToolbar > .editorParamsToolbarContainer`,
      );
      if (container) addSaveFavouriteButton(tool, name, container);
    }
    if (eraserTool) addSaveFavouriteButton("eraser", "Eraser", eraserTool.box.children[0]);
  }

  /**
   * Adds Save as Favourite to an option box, as an outlined button. A click
   * has main keep the tool's settings for every tab, and the button says for
   * a moment what it did.
   *
   * @param {string} tool
   * @param {string} name in the button's id
   * @param {Element} container
   */
  function addSaveFavouriteButton(tool, name, container) {
    const label = createElement("span", { textContent: SAVE_FAVOURITE, ariaLive: "polite" });
    const button = createElement(
      "button",
      {
        type: "button",
        id: `pdflionSave${name}Favourite`,
        className: "secondaryButton pdflionSaveFavourite",
      },
      label,
    );
    let timer = 0;
    button.addEventListener("click", async () => {
      label.textContent = await saveFavourite(/** @type {Favourite["tool"]} */ (tool));
      clearTimeout(timer);
      timer = setTimeout(() => {
        label.textContent = saveLabel(tool);
      }, FAVOURITE_NOTE_TIME);
    });
    saveLabels.set(tool, label);
    container.append(button);
  }

  /**
   * @param {string} tool
   * @returns {string} what its option box's button does now
   */
  function saveLabel(tool) {
    return editedFavourite?.tool === tool ? t("updateFavourite") : SAVE_FAVOURITE;
  }

  /**
   * Has the favourite's tool's option box update it, or none any more.
   *
   * @param {Favourite | null} favourite
   */
  function showEditedFavourite(favourite) {
    editedFavourite = favourite;
    for (const [tool, label] of saveLabels) label.textContent = saveLabel(tool);
  }

  /**
   * Has main keep a tool's settings, as its option box shows them, as a
   * favourite, unless they're one already, or in place of the favourite being
   * edited. Main drops repeats too.
   *
   * @param {Favourite["tool"]} tool
   * @returns {Promise<string>} what happened, for the button to say
   */
  async function saveFavourite(tool) {
    const favourite = readFavourite(tool);
    if (!favourite) return t("chooseColourFirst");
    await toolSettingsLoaded;
    if (!favourites) return t("couldntSave");
    const edited = editedFavourite?.tool === tool ? editedFavourite : null;
    // Another tab may have removed it, and then it's a new one.
    const index = edited ? favourites.findIndex((other) => sameFavourite(other, edited)) : -1;
    const repeat = favourites.some(
      (other, at) => at !== index && sameFavourite(other, favourite),
    );
    if (repeat) return t("alreadyFavourite");
    favourites =
      index === -1
        ? [...favourites, favourite]
        : favourites.map((other, at) => (at === index ? favourite : other));
    window.pdflion.setToolSettings({ favourites });
    if (edited) {
      showEditedFavourite(null);
      closeOptionBox(tool);
    }
    return t("saved");
  }

  /**
   * Reads a tool's settings from its option box, where pdf.js shows those it
   * draws with, or the selected drawing's (`annotationeditorparamschanged`
   * in web/annotation_editor_params.js). Highlight's colour is the one
   * pdf.js last said it has (highlightColour).
   *
   * @param {Favourite["tool"]} tool
   * @returns {Favourite | null} null if the box shows no colour
   */
  function readFavourite(tool) {
    if (tool === "eraser") return { tool, ...eraser };
    const input = (/** @type {string} */ id) =>
      /** @type {HTMLInputElement} */ (document.getElementById(id));
    if (tool === "highlight") {
      return {
        tool,
        color: highlightColour,
        thickness: input("editorFreeHighlightThickness").valueAsNumber,
      };
    }
    if (tool === "freetext") return textFavourite();
    const ink = inkColor(input("editorInkColor").value, input("editorInkOpacity"));
    if (!ink) return null;
    return {
      tool,
      color: ink.color,
      thickness: input("editorInkThickness").valueAsNumber,
      opacity: ink.opacity,
    };
  }

  /**
   * Pencil's colour and opacity. pdf.js shows the opacity in a slider of its
   * own, or where the colour input takes an alpha channel, in the colour, and
   * removes the slider (web/annotation_editor_params.js). The colour's value
   * then comes in the browser's own format: `#rrggbbaa`, or Safari's and
   * Firefox's `color(srgb r g b / a)`, which pdf.js reads with getRGBA() in
   * src/display/display_utils.js, as this does.
   *
   * @param {string} value the colour input's
   * @param {HTMLInputElement | null} slider the opacity's, if there is one
   * @returns {{ color: string, opacity: number } | null}
   */
  function inkColor(value, slider) {
    const rgba = colorValues(value.trim());
    if (!rgba) return null;
    const [r, g, b, alpha] = rgba;
    const color = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    // As the slider would have it: in steps of 0.05, from 0.05.
    const steps = Math.max(1, Math.round(alpha * 20));
    return { color, opacity: slider?.valueAsNumber ?? steps / 20 };
  }

  /**
   * @param {string} value a colour input's
   * @returns {[number, number, number, number] | null} its red, green and
   *   blue, from 0 to 255, and its alpha, from 0 to 1
   */
  function colorValues(value) {
    const clamp = (/** @type {number} */ part) => Math.min(255, Math.max(0, Math.round(part)));
    const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value);
    if (hex) {
      const [, rgb, alpha = "ff"] = hex;
      return [0, 2, 4]
        .map((at) => parseInt(rgb.slice(at, at + 2), 16))
        .concat(parseInt(alpha, 16) / 255);
    }
    const number = String.raw`(-?[\d.]+(?:e-?\d+)?)`;
    const srgb = new RegExp(
      String.raw`^color\(srgb\s+${number}\s+${number}\s+${number}(?:\s*\/\s*(${number.slice(1, -1)}%?|none))?\)$`,
      "i",
    ).exec(value);
    if (srgb) {
      const [, r, g, b, alpha] = srgb;
      const opacity =
        alpha === undefined || alpha === "none"
          ? 1
          : alpha.endsWith("%")
            ? parseFloat(alpha) / 100
            : parseFloat(alpha);
      return [
        ...[r, g, b].map((part) => clamp(parseFloat(part) * 255)),
        Math.min(1, Math.max(0, opacity)),
      ];
    }
    const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(value);
    if (rgb) {
      const [, r, g, b, alpha = "1"] = rgb;
      const opacity = alpha.endsWith("%") ? parseFloat(alpha) / 100 : parseFloat(alpha);
      return [...[r, g, b].map((part) => clamp(parseFloat(part))), Math.min(1, opacity)];
    }
    return null;
  }

  /**
   * @param {Favourite} a
   * @param {Favourite} b
   * @returns {boolean} whether they're the same tool with the same settings.
   *   Favourites of one tool have the same fields.
   */
  function sameFavourite(a, b) {
    const [first, second] = /** @type {Record<string, unknown>[]} */ ([a, b]);
    return Object.keys(first).every((key) => first[key] === second[key]);
  }

  /**
   * Adds the favourites' group to the toolbar, before pdf.js's drawing tools,
   * followed by a divider: a button for each favourite that fits, then a ★
   * button whose menu has the rest. showFavourites() fills it, and it shows
   * once there are any. overrides.css draws it.
   *
   * @returns {FavouritesBar | null}
   */
  function addFavouritesBar() {
    const tools = document.getElementById("editorModeButtons");
    if (!tools) return null;
    const moreButton = makeButton(
      "pdflionFavouritesMoreButton",
      "toolbarButton",
      t("moreFavourites"),
    );
    moreButton.disabled = true;
    moreButton.setAttribute("aria-expanded", "false");
    moreButton.setAttribute("aria-haspopup", "true");
    moreButton.setAttribute("aria-controls", "pdflionFavouritesMenu");
    const items = createElement("div", { className: "menuContainer", role: "menu" });
    // Built like pdf.js's Stamp menu, #editorStampParamsToolbar in web/viewer.html.
    const menu = createElement(
      "div",
      { id: "pdflionFavouritesMenu", className: "editorParamsToolbar hidden doorHangerRight menu" },
      items,
    );
    const more = createElement(
      "div",
      { id: "pdflionFavouritesMore", className: "toolbarButtonWithContainer", hidden: true },
      moreButton,
      menu,
    );
    const group = createElement(
      "div",
      { id: "pdflionFavourites", className: "toolbarHorizontalGroup", hidden: true },
      more,
    );
    const separator = createElement("div", {
      id: "pdflionFavouritesSeparator",
      className: "verticalToolbarSeparator",
      hidden: true,
    });
    tools.before(group);
    tools.before(separator);
    const closeMenu = followMenu(moreButton, menu, items);
    return { group, separator, more, moreButton, items, closeMenu };
  }

  /** @type {Set<HTMLElement>} the menus of followMenu() that are open */
  const openMenus = new Set();

  /** @returns {boolean} whether a menu of followMenu() is open, and still in the page */
  function isMenuOpen() {
    for (const menu of openMenus) if (!menu.isConnected) openMenus.delete(menu);
    return openMenus.size > 0;
  }

  /**
   * Makes the ★ menu work like pdf.js's menus (web/menu.js): its button opens
   * and closes it, the arrow keys, Home, End and an item's first letter move
   * through it, and Esc, choosing an item, or a press or the focus outside it
   * closes it.
   *
   * @param {HTMLButtonElement} button
   * @param {HTMLElement} menu
   * @param {HTMLElement} items the menu's items' container
   * @returns {() => void} what closes it
   */
  function followMenu(button, menu, items) {
    /** @type {AbortController | null} while it's open */
    let open = null;
    const close = () => {
      if (!open) return;
      open.abort();
      open = null;
      openMenus.delete(menu);
      menu.classList.toggle("hidden", true);
      button.setAttribute("aria-expanded", "false");
      if (menu.contains(document.activeElement)) button.focus();
    };
    const choices = () =>
      /** @type {HTMLButtonElement[]} */ ([...items.children]).filter(
        (item) => item.tagName === "BUTTON" && !item.hidden && !item.disabled,
      );
    /** @param {"first" | "last"} [focus] which item takes the focus */
    const show = (focus) => {
      if (!open) {
        open = new AbortController();
        const { signal } = open;
        openMenus.add(menu);
        menu.classList.toggle("hidden", false);
        button.setAttribute("aria-expanded", "true");
        window.addEventListener(
          "pointerdown",
          ({ target }) => {
            if (!button.contains(target) && !menu.contains(target)) close();
          },
          { signal },
        );
        window.addEventListener("blur", close, { signal });
      }
      if (focus) choices().at(focus === "first" ? 0 : -1)?.focus();
    };
    /**
     * @param {EventTarget | null} from the item with the focus
     * @param {1 | -1} step
     * @param {(item: HTMLElement) => boolean} [check]
     */
    const moveFocus = (from, step, check = () => true) => {
      const list = choices();
      const start = list.indexOf(/** @type {any} */ (from));
      for (let i = 1; i <= list.length; i++) {
        const item = list[(((start + step * i) % list.length) + list.length) % list.length];
        if (check(item)) {
          item.focus();
          return;
        }
      }
    };
    /** @param {Event} event */
    const stop = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };

    button.addEventListener("click", () => (open ? close() : show()));
    button.addEventListener("keydown", (event) => {
      /** @type {Record<string, "first" | "last">} */
      const opening = { " ": "first", Enter: "first", ArrowDown: "first", Home: "first" };
      const focus = opening[event.key] ?? (["ArrowUp", "End"].includes(event.key) ? "last" : null);
      if (focus) show(focus);
      else if (event.key === "Escape" && open) close();
      else return;
      stop(event);
    });
    menu.addEventListener(
      "keydown",
      (event) => {
        const { key, target } = event;
        if (key === "Escape") close();
        else if (key === "ArrowDown") moveFocus(target, 1);
        else if (key === "ArrowUp") moveFocus(target, -1);
        else if (key === "Home" || key === "End") show(key === "Home" ? "first" : "last");
        else if (/^\p{L}$/u.test(key)) {
          const letter = key.toLocaleLowerCase();
          moveFocus(target, 1, (item) => item.textContent.toLocaleLowerCase().startsWith(letter));
        } else return;
        stop(event);
      },
      true,
    );
    // Before the item's own click, which uses its favourite.
    menu.addEventListener("click", close, true);
    for (const element of [button, menu]) {
      element.addEventListener("focusout", (/** @type {FocusEvent} */ { relatedTarget }) => {
        const to = /** @type {Node | null} */ (relatedTarget);
        if (!button.contains(to) && !menu.contains(to)) close();
      });
    }
    return close;
  }

  /**
   * Fills the favourites' group with main's favourites: a button each in the
   * toolbar and an item each in the ★ menu, of which layoutToolbar()
   * shows one.
   *
   * @param {any} app
   */
  function showFavourites(app) {
    if (!favouritesBar) return;
    const { group, more, items } = favouritesBar;
    favouriteButtons = (favourites ?? []).map((favourite) => ({
      favourite,
      button: favouriteButton(app, favourite, false),
      item: favouriteButton(app, favourite, true),
    }));
    group.replaceChildren(...favouriteButtons.map(({ button }) => button), more);
    items.replaceChildren(...favouriteButtons.map(({ item }) => item));
    layoutToolbar();
    updateFavouritesPressed(app);
  }

  /**
   * A favourite's button: its tool's icon in its colour, which overrides.css
   * draws, and its size. A click uses it, a drag onto another favourite moves
   * it there, and its context menu, also after a long press, edits or removes
   * it. A
   * finger or a pen drags it once it has held it long enough for the menu
   * (dragFavourite()).
   *
   * @param {any} app
   * @param {Favourite} favourite
   * @param {boolean} inMenu whether it's an item of the ★ menu, which shows
   *   its description, rather than a button of the toolbar
   * @returns {HTMLButtonElement}
   */
  function favouriteButton(app, favourite, inMenu) {
    const description = describeFavourite(favourite);
    const button = createElement(
      "button",
      {
        type: "button",
        className: `toolbarButton${inMenu ? " labeled" : ""} pdflionFavourite`,
        tabIndex: inMenu ? -1 : 0,
        disabled: !toolsEnabled,
      },
      createElement("span", { className: "pdflionFavouriteIcon", ariaHidden: "true" }),
      createElement("span", { textContent: description }),
    );
    if (inMenu) button.setAttribute("role", "menuitemradio");
    else button.title = description;
    button.setAttribute("data-tool", favourite.tool);
    button.setAttribute("data-size", String(favourite.size ?? favourite.thickness));
    if (favourite.color) button.style.setProperty("--pdflion-favourite-color", favourite.color);
    button.addEventListener("click", () => useFavourite(app, favourite));
    button.addEventListener("contextmenu", (/** @type {Event} */ event) => {
      event.preventDefault();
      window.pdflion.showFavouriteMenu(favourite);
    });
    favouriteOf.set(button, { favourite, inMenu });
    addLongPress(button, (down) => dragFavourite(app, favourite, button, down));
    button.draggable = true;
    // A finger or a pen drags it through dragFavourite() alone: iPadOS would
    // start a drag of its own with the long press that opens the menu.
    button.addEventListener("pointerdown", ({ pointerType, pointerId }) => {
      if (pointerType === "mouse") return;
      button.draggable = false;
      const pressing = new AbortController();
      /** @param {PointerEvent} event */
      const ended = (event) => {
        if (event.pointerId !== pointerId) return;
        button.draggable = true;
        pressing.abort();
      };
      const options = { capture: true, signal: pressing.signal };
      window.addEventListener("pointerup", ended, options);
      window.addEventListener("pointercancel", ended, options);
    });
    button.addEventListener("dragstart", (/** @type {DragEvent} */ event) => {
      favouriteDrag = { favourite, over: null, after: false };
      const { dataTransfer } = event;
      if (dataTransfer) {
        dataTransfer.effectAllowed = "move";
        dataTransfer.setData(FAVOURITE_DRAG_TYPE, "");
      }
      button.classList.toggle("pdflionDragged", true);
    });
    button.addEventListener("dragover", (/** @type {DragEvent} */ event) => {
      if (!favouriteDrag || !event.dataTransfer?.types.includes(FAVOURITE_DRAG_TYPE)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      showFavouriteDrop(button, isDropAfter(button, inMenu, event));
    });
    button.addEventListener("dragleave", (/** @type {DragEvent} */ event) => {
      const to = /** @type {Node | null} */ (event.relatedTarget);
      if (favouriteDrag?.over === button && !button.contains(to)) showFavouriteDrop(null, false);
    });
    button.addEventListener("drop", (/** @type {DragEvent} */ event) => {
      if (!favouriteDrag?.over) return;
      event.preventDefault();
      const { favourite: moved, after } = favouriteDrag;
      // The moved favourite's button goes, and with it maybe its dragend.
      showFavouriteDrop(null, false);
      favouriteDrag = null;
      moveFavourite(app, moved, favourite, after);
    });
    button.addEventListener("dragend", () => {
      button.classList.toggle("pdflionDragged", false);
      showFavouriteDrop(null, false);
      favouriteDrag = null;
    });
    return button;
  }

  /**
   * Whether a favourite dragged to a place goes after the favourite there,
   * rather than before it: across the toolbar, which pdf.js lays out right to
   * left for some languages, or down the ★ menu.
   *
   * @param {HTMLElement} over the favourite's button or ★ menu item
   * @param {boolean} inMenu whether it's an item of the ★ menu
   * @param {{ clientX: number, clientY: number }} at
   */
  function isDropAfter(over, inMenu, { clientX, clientY }) {
    const box = over.getBoundingClientRect();
    return inMenu
      ? clientY > box.top + box.height / 2
      : (clientX > box.left + box.width / 2) !== (document.documentElement.dir === "rtl");
  }

  /**
   * Drags a favourite with a finger or a pen, once a long press has opened
   * its menu, as iPadOS's own context menus do: moving on closes the menu,
   * and lifting over another favourite, in the toolbar or the ★ menu, moves
   * it there. Meanwhile the browser neither scrolls nor zooms.
   *
   * @param {any} app
   * @param {Favourite} favourite
   * @param {HTMLElement} button
   * @param {PointerEvent} down the press
   */
  function dragFavourite(app, favourite, button, down) {
    const following = new AbortController();
    const { signal } = following;
    let dragging = false;
    window.addEventListener(
      "touchmove",
      (event) => {
        if (event.cancelable) event.preventDefault();
      },
      { capture: true, passive: false, signal },
    );
    /** @param {PointerEvent} event */
    const moved = (event) => {
      if (event.pointerId !== down.pointerId) return;
      if (!dragging) {
        const far =
          Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) > LONG_PRESS_SLOP;
        if (!far) return;
        dragging = true;
        if (typeof window.pdflion.closeMenu === "function") window.pdflion.closeMenu();
        favouriteDrag = { favourite, over: null, after: false };
        button.classList.toggle("pdflionDragged", true);
      }
      const at = document.elementFromPoint(event.clientX, event.clientY);
      const over = /** @type {HTMLElement | null} */ (at?.closest(".pdflionFavourite") ?? null);
      const there = over ? favouriteOf.get(over) : undefined;
      if (over && there) showFavouriteDrop(over, isDropAfter(over, there.inMenu, event));
      else showFavouriteDrop(null, false);
    };
    /** @param {PointerEvent} event */
    const ended = (event) => {
      if (event.pointerId !== down.pointerId) return;
      following.abort();
      if (!dragging || !favouriteDrag) return;
      const { over, after } = favouriteDrag;
      button.classList.toggle("pdflionDragged", false);
      showFavouriteDrop(null, false);
      favouriteDrag = null;
      const target = over ? favouriteOf.get(over)?.favourite : undefined;
      if (event.type === "pointerup" && target) moveFavourite(app, favourite, target, after);
    };
    window.addEventListener("pointermove", moved, { capture: true, signal });
    window.addEventListener("pointerup", ended, { capture: true, signal });
    window.addEventListener("pointercancel", ended, { capture: true, signal });
  }

  /**
   * Opens an element's context menu after a long press with a finger or a
   * pen, of LONG_PRESS_TIME without moving more than LONG_PRESS_SLOP, which
   * iPadOS doesn't: it sends a contextmenu event where the press is. The
   * browser's own, as Chromium sends after a touch's long press, and a click
   * after the press, are dropped. A drag after it closes the host's menu,
   * since iPadOS starts one with a long press too. As in src/tabs/tabs.js
   * and src/home/home.js, but on the pages too, which scroll and have text:
   * - A finger's or a pen's press is followed by its touch events, which go
   *   on where Safari cancels its pointer, as it does when its own long
   *   press begins. A press during which the element scrolled opens nothing.
   * - Text Safari selected during the press is unselected before the menu
   *   opens, and nothing more until the press ends.
   *
   * It follows the press from before the element's own listeners, which may
   * stop it, as the select tool's on the pages do, and sends the event at
   * the press's target.
   *
   * @param {HTMLElement} element
   * @param {(down: PointerEvent) => void} [held] called once the menu has
   *   opened, while the press goes on
   * @param {(down: PointerEvent) => boolean} [accepts] whether a press there
   *   may open the menu
   */
  function addLongPress(element, held, accepts = () => true) {
    /** Whether the last press opened the menu, until the next. */
    let opened = false;
    element.addEventListener("pointerdown", (down) => {
      opened = false;
      if (down.pointerType === "mouse" || down.button !== 0 || !accepts(down)) return;
      const pressing = new AbortController();
      const { signal } = pressing;
      const stop = () => pressing.abort();
      const scrolled = [element.scrollLeft, element.scrollTop];
      const unselected = !document.getSelection()?.toString();
      const timer = setTimeout(() => {
        stop();
        if (element.scrollLeft !== scrolled[0] || element.scrollTop !== scrolled[1]) return;
        opened = true;
        if (unselected) keepUnselected();
        const { clientX, clientY } = down;
        const menu = new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY,
        });
        const target = /** @type {any} */ (down.target);
        const at = typeof target?.dispatchEvent === "function" && element.contains(target);
        (at ? target : element).dispatchEvent(menu);
        held?.(down);
      }, LONG_PRESS_TIME);
      signal.addEventListener("abort", () => clearTimeout(timer));
      /** @param {PointerEvent} event */
      const moved = ({ pointerId, clientX, clientY }) => {
        const far = Math.hypot(clientX - down.clientX, clientY - down.clientY) > LONG_PRESS_SLOP;
        if (pointerId === down.pointerId && far) stop();
      };
      /** @param {PointerEvent} event */
      const ended = ({ pointerId }) => {
        if (pointerId === down.pointerId) stop();
      };
      // Before any listener that stops them, as the eraser's do.
      window.addEventListener("pointermove", moved, { signal, capture: true });
      window.addEventListener("pointerup", ended, { signal, capture: true });
      followPressTouches(down, stop, signal);
      element.addEventListener("dragstart", stop, { signal });
      element.addEventListener("contextmenu", (event) => event.isTrusted && stop(), { signal });
    }, true);
    // Before the element's own listeners.
    element.addEventListener(
      "contextmenu",
      (event) => {
        if (!event.isTrusted || !opened) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    // Not the clicks with which selectPages() checks pages, as the
    // thumbnails' menu opens.
    element.addEventListener(
      "click",
      (event) => {
        if (!opened || checkingPages) return;
        opened = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    // The lift of a press that opened the menu sends no mouse events and no
    // click, through which Safari would focus this frame, and the web app's
    // menu, the shell's, would close as its window lost the focus.
    element.addEventListener("touchend", (event) => opened && event.preventDefault(), {
      capture: true,
      passive: false,
    });
    element.addEventListener("keydown", () => {
      opened = false;
    });
    element.addEventListener("dragstart", () => {
      if (opened && typeof window.pdflion.closeMenu === "function") window.pdflion.closeMenu();
    });
  }

  /**
   * Ends a long press, as addLongPress() follows it, when its finger or pen
   * moves too far or lifts, by its touch events, or a second finger lands,
   * which pinches. Safari cancels the pointer as its own long press begins,
   * so a pointercancel ends only a mouse's. A press with no touch events, as
   * the tests dispatch, ends with its pointerup.
   *
   * @param {PointerEvent} down
   * @param {() => void} stop
   * @param {AbortSignal} signal
   */
  function followPressTouches(down, stop, signal) {
    const options = { signal, capture: true, passive: true };
    if (down.pointerType === "mouse") {
      window.addEventListener(
        "pointercancel",
        ({ pointerId }) => pointerId === down.pointerId && stop(),
        options,
      );
      return;
    }
    /**
     * @param {TouchEvent} event
     * @returns {Touch[]} the touches down
     */
    const touchesOf = (event) => [...(event.touches ?? [])];
    window.addEventListener(
      "touchstart",
      (event) => down.pointerType === "touch" && touchesOf(event).length > 1 && stop(),
      options,
    );
    window.addEventListener(
      "touchmove",
      (event) => {
        const touches = touchesOf(event);
        if (touches.length !== 1) return;
        const [{ clientX, clientY }] = touches;
        if (Math.hypot(clientX - down.clientX, clientY - down.clientY) > LONG_PRESS_SLOP) stop();
      },
      options,
    );
    window.addEventListener(
      "touchend",
      (event) => touchesOf(event).length === 0 && stop(),
      options,
    );
  }

  /**
   * Unselects the text Safari selected during a long press that opened a
   * menu, and keeps it from selecting more until the press ends.
   */
  function keepUnselected() {
    document.getSelection()?.removeAllRanges();
    const holding = new AbortController();
    const { signal } = holding;
    document.addEventListener("selectstart", (event) => event.preventDefault(), {
      signal,
      capture: true,
    });
    const end = () => holding.abort();
    for (const type of ["pointerup", "touchend", "touchcancel"]) {
      window.addEventListener(type, end, { signal, capture: true });
    }
    // In case the end never comes, as for a press the browser took over.
    setTimeout(end, 5000);
  }

  /**
   * Shows where a dragged favourite would go, before or after another, which
   * overrides.css marks.
   *
   * @param {HTMLElement | null} over the favourite it's over, or none
   * @param {boolean} after
   */
  function showFavouriteDrop(over, after) {
    if (!favouriteDrag) return;
    favouriteDrag.over?.classList.toggle("pdflionDropBefore", false);
    favouriteDrag.over?.classList.toggle("pdflionDropAfter", false);
    over?.classList.toggle(after ? "pdflionDropAfter" : "pdflionDropBefore", true);
    Object.assign(favouriteDrag, { over, after });
  }

  /**
   * Moves a favourite before or after another, and has main keep the new
   * order, which it sends every tab.
   *
   * @param {any} app
   * @param {Favourite} moved
   * @param {Favourite} target
   * @param {boolean} after
   */
  function moveFavourite(app, moved, target, after) {
    if (!favourites || moved === target) return;
    const order = favourites.filter((favourite) => favourite !== moved);
    const index = order.indexOf(target);
    if (index === -1 || order.length !== favourites.length - 1) return;
    order.splice(index + (after ? 1 : 0), 0, moved);
    favourites = order;
    window.pdflion.setToolSettings({ favourites });
    showFavourites(app);
  }

  /**
   * @param {Favourite} favourite
   * @returns {string} what it is, such as "Pencil, #1E66F5, 1 pt, 100 %", or
   *   "Eraser, Line, 10 pt"
   */
  function describeFavourite({ tool, color, thickness, size, opacity, mode }) {
    const parts = [
      tool === "eraser" ? t("eraser") : FAVOURITE_TOOLS[tool].label,
      tool === "eraser" ? t(mode === "line" ? "eraseLine" : "eraseObject") : color?.toUpperCase(),
      t("points", { size: size ?? thickness }),
    ];
    if (opacity !== undefined) parts.push(t("percent", { percent: Math.round(opacity * 100) }));
    return parts.join(", ");
  }

  /**
   * Turns a favourite's tool on with its settings, for what's drawn next, as
   * pdf.js's own tool buttons and option boxes would. Pencil's open drawing
   * is committed and the selection cleared first, or pdf.js would give them
   * the settings too (`updateParams()` in src/display/editor/tools.js, and
   * `updateDefaultParams()` in src/display/editor/draw.js). Switching tools
   * clears the selection only later, and not at all for the same tool.
   *
   * The tool's option box stays closed, since the favourite chose its
   * settings. pdf.js opens it as it switches tools, which followFavourites()
   * undoes then.
   *
   * @param {any} app
   * @param {Favourite} favourite
   */
  function useFavourite(app, favourite) {
    const ui = uiManager(app);
    if (!ui) return;
    commitDrawing(ui);
    showEditedFavourite(null);
    // The favourite that's on turns its tool off, as the tool's own button does.
    if (isFavouriteOn(app, favourite)) {
      if (erasing) stopErasing(app, EDITOR_NONE);
      else app.eventBus.dispatch("switchannotationeditormode", { source: null, mode: EDITOR_NONE });
      return;
    }
    turnOnFavourite(app, favourite);
  }

  /**
   * Edits a favourite, from its context menu: its tool goes on with its
   * settings, and its option box opens, whose Save as Favourite now updates
   * it, in its place among them. Another tool ends that.
   *
   * @param {any} app
   * @param {Favourite} favourite
   */
  function editFavourite(app, favourite) {
    const ui = uiManager(app);
    if (!ui || !toolsEnabled) return;
    commitDrawing(ui);
    showEditedFavourite(null);
    if (!isFavouriteOn(app, favourite)) turnOnFavourite(app, favourite);
    // pdf.js opens the box as it switches to the tool, which then stays open.
    favouriteMode = null;
    // The text tool's bar saves it, once a tap opens a box.
    if (favourite.tool !== "freetext") openOptionBox(favourite.tool);
    showEditedFavourite(favourite);
  }

  /**
   * @param {any} app
   * @param {Favourite} favourite
   */
  function turnOnFavourite(app, favourite) {
    if (favourite.tool === "eraser") {
      useEraserFavourite(app, favourite);
      return;
    }
    // pdf.js's text tool is PDFLion's, in which new text takes its settings.
    if (favourite.tool === "freetext") {
      textStyle.color = favourite.color;
      textStyle.size = favourite.size ?? textStyle.size;
      if (areaTool !== "text") startAreaTool(app, "text");
      updateFavouritesPressed(app);
      return;
    }
    const { mode, params } = FAVOURITE_TOOLS[favourite.tool];
    if (erasing && mode === EDITOR_INK) stopErasing(app, EDITOR_INK);
    if (areaTool && mode === EDITOR_INK) stopAreaTool(app, EDITOR_INK);
    if (app.pdfViewer.annotationEditorMode !== mode) {
      favouriteMode = mode;
      app.eventBus.dispatch("switchannotationeditormode", { source: null, mode });
    } else {
      closeOptionBox(favourite.tool);
    }
    const values = /** @type {Record<string, unknown>} */ (favourite);
    const details = Object.entries(params).map(([name, type]) => [type, values[name]]);
    for (const [type, value] of details) {
      app.eventBus.dispatch("switchannotationeditorparams", { source: null, type, value });
    }
    // pdf.js updates its option boxes for a selected drawing's settings, not
    // for settings that didn't come from them.
    app.eventBus.dispatch("annotationeditorparamschanged", { source: null, details });
  }

  /**
   * Turns the eraser on with a favourite's settings, which become its
   * settings in every tab, as if chosen in its option box, which stays closed.
   *
   * @param {any} app
   * @param {Favourite} favourite
   */
  function useEraserFavourite(app, favourite) {
    const { mode, size } = /** @type {EraserSettings} */ (/** @type {unknown} */ (favourite));
    const settings = { mode, size };
    showEraser(settings);
    storeEraser(settings);
    startErasing(app);
    closeOptionBox("eraser");
    updateFavouritesPressed(app);
  }

  /**
   * @param {any} app
   * @returns {Favourite | null} the tool that's on with its settings, as its
   *   option box shows them
   */
  function currentFavourite(app) {
    if (areaTool === "text") return { tool: "freetext", color: textStyle.color, size: textStyle.size };
    if (areaTool) return null;
    if (erasing) return readFavourite("eraser");
    const mode = app.pdfViewer?.annotationEditorMode;
    const tool = Object.keys(FAVOURITE_TOOLS).find((name) => FAVOURITE_TOOLS[name].mode === mode);
    return tool ? readFavourite(/** @type {Favourite["tool"]} */ (tool)) : null;
  }

  /**
   * @param {any} app
   * @param {Favourite} favourite
   * @returns {boolean} whether its tool is on with its settings
   */
  function isFavouriteOn(app, favourite) {
    const current = currentFavourite(app);
    return !!current && sameFavourite(favourite, current);
  }

  /**
   * Shows as pressed the favourites whose tool is on with their settings,
   * as its option box shows them. It reads
   * them once pdf.js has shown a change: Highlight's colour picker marks the
   * chosen swatch only after dispatching it (src/display/editor/color_picker.js).
   *
   * @param {any} app
   */
  function updateFavouritesPressed(app) {
    Promise.resolve().then(() => {
      const current = currentFavourite(app);
      for (const { favourite, button, item } of favouriteButtons) {
        const on = !!current && sameFavourite(favourite, current);
        button.classList.toggle("toggled", on);
        button.setAttribute("aria-pressed", String(on));
        item.classList.toggle("toggled", on);
        item.setAttribute("aria-checked", String(on));
      }
    });
  }

  /**
   * Fits the toolbar into the window, giving up as little as it can, in this
   * order: the 32 px buttons, then favourites, which move into the ★ menu
   * from the last, then pdf.js's own steps, from whose medium view on all
   * favourites are in the menu. It takes none of them before pdf.js does at
   * the window's width. As the window narrows, the toolbar only ever loses
   * more.
   */
  function layoutToolbar() {
    const count = favouriteButtons.length;
    if (favouritesBar) {
      const { group, separator } = favouritesBar;
      group.hidden = separator.hidden = count === 0;
    }
    const container = document.getElementById("toolbarContainer");
    const viewer = document.getElementById("toolbarViewer");
    if (!container || !viewer) {
      // Nothing to measure: the favourites all show in the toolbar.
      showInToolbar(count);
      return;
    }
    const fits = () => toolbarOverflow(viewer) <= 0;
    let step = PDFJS_STEPS.find(([query]) => window.matchMedia(query).matches)?.[1] ?? 0;
    showToolbarStep(container, step);
    if (step < MEDIUM_STEP) {
      showInToolbar(count);
      while (step < MEDIUM_STEP - 1 && !fits()) showToolbarStep(container, ++step);
      if (fits() || fitFavourites(viewer)) return;
      step = MEDIUM_STEP;
      showToolbarStep(container, step);
    }
    showInToolbar(0);
    while (step < TOOLBAR_STEPS.length && !fits()) showToolbarStep(container, ++step);
  }

  /**
   * Moves favourites into the ★ menu, from the last, until the rest fit.
   *
   * @param {HTMLElement} viewer #toolbarViewer
   * @returns {boolean} whether the toolbar fits, with the ★ button at least
   */
  function fitFavourites(viewer) {
    const count = favouriteButtons.length;
    if (!favouritesBar || count === 0) return false;
    const over = toolbarOverflow(viewer);
    const width = favouriteButtons[0].button.getBoundingClientRect().width;
    const room = width + parseFloat(getComputedStyle(favouritesBar.group).columnGap);
    // The ★ button takes a favourite's room.
    showInToolbar(Math.max(0, count - 1 - Math.ceil(over / room)));
    return toolbarOverflow(viewer) <= 0;
  }

  /**
   * @param {HTMLElement} container #toolbarContainer
   * @param {number} step how many of TOOLBAR_STEPS it takes
   */
  function showToolbarStep(container, step) {
    TOOLBAR_STEPS.forEach((name, index) => container.classList.toggle(name, index < step));
  }

  /** @param {number} shown how many favourites, from the first, the toolbar shows */
  function showInToolbar(shown) {
    if (!favouritesBar) return;
    favouriteButtons.forEach(({ button, item }, index) => {
      button.hidden = index >= shown;
      item.hidden = index < shown;
    });
    const all = shown === favouriteButtons.length;
    if (all) favouritesBar.closeMenu();
    favouritesBar.more.hidden = all;
  }

  /**
   * @param {HTMLElement} viewer #toolbarViewer, whose groups keep their width
   *   (web/viewer.css)
   * @returns {number} by how much its groups, with the gaps between them, are
   *   wider than it, in pixels
   */
  function toolbarOverflow(viewer) {
    const width = (/** @type {Element} */ element) => element.getBoundingClientRect().width;
    const groups = [...viewer.children];
    // #toolbarViewer is a .toolbarHorizontalGroup too, with its gap (overrides.css).
    const gaps = (groups.length - 1) * (parseFloat(getComputedStyle(viewer).columnGap) || 0);
    const used = groups.reduce((sum, group) => sum + width(group), gaps);
    // Less than half a pixel is rounding.
    return used - width(viewer) - 0.5;
  }

  /**
   * Fits the toolbar into the window again whenever the room in it changes:
   * with the window's width, or with what pdf.js's groups show, such as the
   * number of pages, the zoom menu's labels, or a signed document's button.
   * The first time is before the toolbar is first shown.
   */
  function followToolbarWidth() {
    // Not #toolbarViewerRight, which holds the favourites, and changes as they move.
    const resizing = new ResizeObserver(() => layoutToolbar());
    for (const id of ["toolbarViewer", "toolbarViewerLeft", "toolbarViewerMiddle"]) {
      const element = document.getElementById(id);
      if (element) resizing.observe(element);
    }
    const tools = document.getElementById("editorModeButtons");
    if (tools) resizing.observe(tools);
  }

  /**
   * Closes a drawing tool's option box, which pdf.js opens with its tool
   * (`toggleExpandedBtn()` in web/toolbar.js). The tool's button still shows
   * the tool on.
   *
   * @param {Favourite["tool"]} tool
   */
  function closeOptionBox(tool) {
    showOptionBox(tool, false);
  }

  /**
   * Opens a drawing tool's option box, as pdf.js does with its tool.
   *
   * @param {Favourite["tool"]} tool
   */
  function openOptionBox(tool) {
    showOptionBox(tool, true);
  }

  /**
   * @param {Favourite["tool"]} tool
   * @param {boolean} open
   */
  function showOptionBox(tool, open) {
    const name = tool === "eraser" ? null : FAVOURITE_TOOLS[tool].name;
    const button = name ? document.getElementById(`editor${name}Button`) : eraserTool?.button;
    const box = name ? document.getElementById(`editor${name}ParamsToolbar`) : eraserTool?.box;
    button?.setAttribute("aria-expanded", String(open));
    box?.classList.toggle("hidden", !open);
  }

  /**
   * Keeps the favourites in step with pdf.js: they work whenever its drawing
   * tools do, and show as pressed while their tool is on with their settings.
   * A tool a favourite turned on keeps its option box closed, which pdf.js
   * opened just before, since its event bus calls other listeners after its
   * own (web/event_utils.js). Another tool ends the editing of a favourite.
   *
   * @param {any} app
   */
  function followFavourites(app) {
    window.pdflion.onEditFavourite?.((/** @type {Favourite} */ favourite) => {
      editFavourite(app, favourite);
    });
    app.eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
      const edited = editedFavourite?.tool;
      if (edited && edited !== "eraser" && FAVOURITE_TOOLS[edited].mode !== mode) {
        showEditedFavourite(null);
      }
      toolsEnabled = mode !== EDITOR_DISABLE;
      if (favouritesBar) favouritesBar.moreButton.disabled = !toolsEnabled;
      if (toolsMenu) toolsMenu.button.disabled = !toolsEnabled;
      for (const { button, item } of favouriteButtons) {
        button.disabled = item.disabled = !toolsEnabled;
      }
      const tool = Object.keys(FAVOURITE_TOOLS).find((name) => FAVOURITE_TOOLS[name].mode === mode);
      if (tool && mode === favouriteMode) closeOptionBox(/** @type {Favourite["tool"]} */ (tool));
      favouriteMode = null;
      updateFavouritesPressed(app);
    });
    // The settings pdf.js shows change: the user's, a selected drawing's or a favourite's.
    for (const name of ["switchannotationeditorparams", "annotationeditorparamschanged"]) {
      app.eventBus.on(name, () => updateFavouritesPressed(app));
    }
  }

  /**
   * Adds one button for the drawing tools, before them, for the toolbar's
   * step that has no room for them (`pdflionToolbarTools`), which
   * overrides.css shows it at, with their buttons out of sight. It shows the
   * tool that's on, and its menu has them all. The tools' option boxes still
   * open from their own places, which are then at its right.
   *
   * @param {any} app
   * @returns {ToolsMenu | null}
   */
  function addToolsMenu(app) {
    const tools = document.getElementById("editorModeButtons");
    if (!tools) return null;
    const button = makeButton("pdflionToolsButton", "toolbarButton", t("drawingTools"));
    button.disabled = true;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", "pdflionToolsMenu");
    const items = createElement("div", { className: "menuContainer", role: "menu" });
    const menu = createElement(
      "div",
      { id: "pdflionToolsMenu", className: "editorParamsToolbar hidden doorHangerRight menu" },
      items,
    );
    tools.before(
      createElement(
        "div",
        { id: "pdflionTools", className: "toolbarButtonWithContainer" },
        button,
        menu,
      ),
    );
    // Before followMenu()'s own listeners, which open it.
    button.addEventListener("click", () => fillToolsMenu(app));
    button.addEventListener("keydown", () => fillToolsMenu(app));
    return { button, items, closeMenu: followMenu(button, menu, items) };
  }

  /**
   * Adds a narrow button in place of pdf.js's zoom select, #scaleSelect,
   * which overrides.css hides. The button shows an icon for a named zoom,
   * such as Page Width, and the percentage for any other. Its menu lists the
   * select's choices, in pdf.js's words, the named ones with their icons, and
   * choosing one picks it in the select, whose change pdf.js follows.
   *
   * @param {any} app
   * @returns {ZoomMenu | null}
   */
  function addZoomMenu(app) {
    const select = /** @type {HTMLSelectElement | null} */ (document.getElementById("scaleSelect"));
    const container = document.getElementById("scaleSelectContainer");
    if (!select || !container) return null;
    const button = makeButton("pdflionZoomButton", "toolbarButton", t("zoom"));
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", "pdflionZoomMenu");
    const items = createElement("div", { className: "menuContainer", role: "menu" });
    const menu = createElement(
      "div",
      { id: "pdflionZoomMenu", className: "editorParamsToolbar hidden doorHanger menu" },
      items,
    );
    container.after(
      createElement(
        "div",
        { id: "pdflionZoom", className: "toolbarButtonWithContainer" },
        button,
        menu,
      ),
    );
    // Before followMenu()'s own listeners, which open it.
    button.addEventListener("click", () => fillZoomMenu(app));
    button.addEventListener("keydown", () => fillZoomMenu(app));
    followMenu(button, menu, items);
    return { button, items };
  }

  /**
   * Fills the zoom menu with the zoom select's choices, the chosen one
   * checked. pdf.js translates their labels, so they're read each time.
   *
   * @param {any} app
   */
  function fillZoomMenu(app) {
    const select = /** @type {HTMLSelectElement | null} */ (document.getElementById("scaleSelect"));
    if (!zoomMenu || !select) return;
    const entries = [...select.options]
      .filter((option) => !option.hidden && !option.disabled)
      .map((option) => {
        const label = option.textContent?.trim() || option.value;
        const item = makeButton(
          `pdflionZoom-${option.value}`,
          "toolbarButton labeled pdflionZoomItem",
          label,
        );
        item.setAttribute("role", "menuitemradio");
        item.setAttribute("aria-checked", String(option.selected));
        item.setAttribute("data-zoom", option.value);
        item.tabIndex = -1;
        item.addEventListener("click", () => {
          select.value = option.value;
          select.dispatchEvent(new Event("change"));
          app.pdfViewer?.focus();
        });
        return item;
      });
    zoomMenu.items.replaceChildren(...entries);
  }

  /**
   * Keeps the zoom button showing the zoom: a named zoom's icon, and else
   * the percentage, as pdf.js shows it in its select.
   *
   * @param {any} app
   */
  function followZoomMenu(app) {
    const show = () => {
      if (!zoomMenu) return;
      const { button } = zoomMenu;
      const value = app.pdfViewer?.currentScaleValue;
      const scale = app.pdfViewer?.currentScale;
      const named = typeof value === "string" && ZOOM_NAMES.includes(value);
      const percent = `${Math.round((scale || 1) * 100)}%`;
      const select = /** @type {HTMLSelectElement | null} */ (
        document.getElementById("scaleSelect")
      );
      const label = named
        ? select?.selectedOptions[0]?.textContent?.trim() || value
        : percent;
      if (named) button.setAttribute("data-zoom", value);
      else button.removeAttribute("data-zoom");
      button.classList.toggle("pdflionZoomPercent", !named);
      const text = /** @type {HTMLElement} */ (button.firstElementChild);
      text.textContent = named ? label : percent;
      button.title = named ? `${label} (${percent})` : percent;
    };
    app.eventBus.on("scalechanging", () => show());
    app.eventBus.on("pagesinit", () => show());
    show();
  }

  /**
   * Fills the drawing tools' menu with the tools pdf.js shows, the one that's
   * on checked. Choosing one clicks its button. At the toolbar's last step,
   * Undo and Redo come first.
   *
   * @param {any} app
   */
  function fillToolsMenu(app) {
    if (!toolsMenu) return;
    /** @type {HTMLElement[]} */
    const entries = [];
    const last = document
      .getElementById("toolbarContainer")
      ?.classList.contains("pdflionToolbarMinimal");
    if (last && undoButtons.length > 0) {
      for (const button of undoButtons) {
        const item = makeButton(`${button.id}Item`, "toolbarButton labeled", button.title);
        item.setAttribute("role", "menuitem");
        item.tabIndex = -1;
        item.disabled = button.disabled;
        item.addEventListener("click", () => button.click());
        entries.push(item);
      }
      entries.push(createElement("div", { className: "horizontalToolbarSeparator" }));
    }
    for (const tool of toolButtons()) {
      const label = tool.textContent?.trim() || tool.title;
      const item = makeButton(`${tool.id}Item`, "toolbarButton labeled pdflionToolItem", label);
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(isToolOn(tool)));
      item.setAttribute("data-tool", tool.id);
      item.tabIndex = -1;
      item.disabled = tool.disabled;
      item.addEventListener("click", () => tool.click());
      entries.push(item);
    }
    toolsMenu.items.replaceChildren(...entries);
  }

  /**
   * @returns {HTMLButtonElement[]} the drawing tools' buttons pdf.js shows,
   *   the eraser's among them, but not a signed document's, which stays
   */
  function toolButtons() {
    const containers = document.querySelectorAll(
      "#editorModeButtons > .toolbarButtonWithContainer:not(#signatureProperties, [hidden])",
    );
    return /** @type {HTMLButtonElement[]} */ (
      [...containers]
        .map((container) => container.querySelector(":scope > .toolbarButton"))
        .filter(
          (button) => button?.tagName === "BUTTON" && !(/** @type {HTMLElement} */ (button).hidden),
        )
    );
  }

  /**
   * @param {HTMLButtonElement} tool
   * @returns {boolean} whether it's on: pdf.js shows Pencil on while the
   *   eraser, the select tool or the screenshot tool is
   */
  function isToolOn(tool) {
    if (areaTool) return tool === areaButtons?.[areaTool];
    return erasing ? tool === eraserTool?.button : tool.classList.contains("toggled");
  }

  /** Shows the tool that's on on the tools' button, which overrides.css draws. */
  function showActiveTool() {
    if (!toolsMenu) return;
    const on = toolButtons().find(isToolOn);
    const { button } = toolsMenu;
    if (on) button.setAttribute("data-tool", on.id);
    else button.removeAttribute("data-tool");
    button.classList.toggle("toggled", !!on);
  }

  /**
   * Keeps the tools' button showing the tool that's on, after pdf.js has
   * shown it on its own button.
   *
   * @param {any} app
   */
  function followToolsMenu(app) {
    app.eventBus.on("annotationeditormodechanged", () => showActiveTool());
  }

  /**
   * Edit > Undo or Redo, for pdf.js's annotations, which Chromium's undo and
   * redo don't reach. They apply while a drawing tool is on, as pdf.js's own
   * ⌘Z and ⇧⌘Z do, and not while text is being typed, which is Chromium's to
   * undo.
   *
   * @param {any} app
   * @param {"undo" | "redo"} name
   * @returns {boolean} whether pdf.js took it
   */
  function editingAction(app, name) {
    const ui = uiManager(app);
    const mode = app.pdfViewer.annotationEditorMode;
    if (!ui || mode === EDITOR_NONE || mode === EDITOR_DISABLE) return false;
    if (ui.isEditorHandlingKeyboard || isTyping()) return false;
    app.eventBus.dispatch("editingaction", { source: null, name });
    return true;
  }

  /**
   * @returns {boolean} whether the focus is where text is typed, where pdf.js
   *   leaves ⌘Z to Chromium (`textInputChecker` in src/display/editor/tools.js)
   */
  function isTyping() {
    const element = /** @type {any} */ (document.activeElement);
    if (element?.isContentEditable || element?.tagName === "TEXTAREA") return true;
    return element?.tagName === "INPUT" && (element.type === "text" || element.type === "number");
  }

  /**
   * @param {any} app
   * @returns {any} pdf.js's AnnotationEditorUIManager, once a document has
   *   loaded, as web/app.js reaches it
   */
  function uiManager(app) {
    return app.pdfViewer?._layerProperties?.annotationEditorUIManager ?? null;
  }

  /**
   * @param {string} tagName
   * @param {object} [properties]
   * @param {(Node | string)[]} children
   * @returns {any} a new element
   */
  function createElement(tagName, properties = {}, ...children) {
    const element = Object.assign(document.createElement(tagName), properties);
    element.append(...children);
    return element;
  }

  /**
   * Points pdf.js at the document's URL after Save As, so the title and
   * Document Properties show the new file name. Titles it like
   * _initializeMetadata does on load: "PDF title - file name".
   *
   * @param {any} app
   * @param {string} url `/doc/<token>/<name>`
   */
  function showDocumentUrl(app, url) {
    app.setTitleUsingUrl(url, url);
    const pdfTitle = app._docTitle;
    if (pdfTitle) app.setTitle(`${pdfTitle} - ${app._title}`);
  }
})();
