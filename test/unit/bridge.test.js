import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const SRC = path.resolve(fileURLToPath(import.meta.url), "..", "..", "..", "src");
const BRIDGE = fs.readFileSync(path.join(SRC, "viewer", "bridge.js"), "utf8");
const GEOMETRY = fs.readFileSync(path.join(SRC, "viewer", "geometry.js"), "utf8");
const BACKGROUNDS = fs.readFileSync(path.join(SRC, "viewer", "backgrounds.js"), "utf8");
const RICH_TEXT = fs.readFileSync(path.join(SRC, "viewer", "richtext.js"), "utf8");
const TEXTS = fs.readFileSync(path.join(SRC, "shared", "texts.js"), "utf8");
const TEXT_LAYER = fs.readFileSync(path.join(SRC, "viewer", "textlayer.js"), "utf8");

/** Lets pending promises and stream reads settle. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * @param {any[][]} calls
 * @param {string} name
 * @returns {any[][]} the calls of `name`
 */
const named = (calls, name) => calls.filter(([other]) => other === name);

// What bridge.js looks for in pdf.js's page tools.
const THUMBNAILS = "#thumbnailsView";
const THUMBNAIL_IMAGE = "#thumbnailsView > .thumbnail > .thumbnailImageContainer";
const CURRENT_THUMBNAIL = `${THUMBNAIL_IMAGE}[aria-current="page"]`;
const THUMBNAIL_CHECKBOX = "#thumbnailsView > .thumbnail > input";
const CHECKED_THUMBNAIL = "#thumbnailsView > .thumbnail > input:checked";
const DRAGGING_PAGES = "#thumbnailsView.isDragging";
const TAKING_FILES = "#thumbnailsView.isDraggingFile";
const PAGE_CHANGE_ITEMS =
  "#viewsManagerStatusActionCopy, #viewsManagerStatusActionCut, #viewsManagerStatusActionDelete";
const ADD_FILE_PICKER = "#viewsManagerAddFilePicker";

/**
 * What pdf.js answers about a document that holds nothing a new file of its
 * pages would drop, as getMetadata()'s `metadata` and the other calls.
 */
const NOTHING_HELD = {
  metadata: /** @type {object | null} */ (null),
  /** The ids of its optional content groups. */
  layers: /** @type {string[]} */ ([]),
  jsActions: /** @type {object | null} */ (null),
  viewerPreferences: /** @type {object | null} */ (null),
  openAction: /** @type {object | null} */ (null),
  pageMode: "UseNone",
  pageLayout: "",
  markInfo: /** @type {Map<string, boolean> | null} */ (null),
  pageLabels: /** @type {string[] | null} */ (null),
};

/** A stand-in for a DOM event the page makes, with what it was made with. */
class SyntheticEvent {
  /** @param {string} type @param {object} [init] */
  constructor(type, init = {}) {
    Object.assign(this, {
      type,
      defaultPrevented: false,
      stopped: false,
      immediateStopped: false,
      ...init,
    });
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  stopImmediatePropagation() {
    this.stopped = this.immediateStopped = true;
  }
}

/**
 * @param {number} number
 * @returns {any} a page's thumbnail, as an event's target
 */
function thumbnail(number) {
  return {
    /** @param {string} selector */
    closest(selector) {
      return selector === "#thumbnailsView > .thumbnail > .thumbnailImageContainer" ? this : null;
    },
    /** @param {string} name */
    getAttribute: (name) => (name === "page-number" ? String(number) : null),
    matches: () => false,
  };
}

/** @returns {any} the thumbnails' container itself, beside the pages, as an event's target */
function beside() {
  return { closest: () => null, matches: () => true };
}

/**
 * Dispatches an event on the thumbnails, as the browser would, and lets
 * what it starts run.
 *
 * @param {any} bridge
 * @param {any} target
 * @param {object} [init] the event's other properties
 * @returns {Promise<any>} the event, which records whether it was stopped or prevented
 */
async function click(bridge, target, init = {}) {
  const event = thumbnailEvent("click", target, init);
  bridge.thumbnailsView.dispatchEvent(event);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return event;
}

/**
 * @param {string} type
 * @param {any} target
 * @param {object} [init]
 * @returns {any} an event of the thumbnails
 */
function thumbnailEvent(type, target, init = {}) {
  return {
    type,
    target,
    timeStamp: 0,
    button: 0,
    pointerType: "mouse",
    isTrusted: true,
    clientX: 10,
    clientY: 20,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    stopped: false,
    prevented: false,
    stopPropagation() {
      this.stopped = true;
    },
    stopImmediatePropagation() {
      this.stopped = true;
    },
    preventDefault() {
      this.prevented = true;
      this.defaultPrevented = true;
    },
    ...init,
  };
}

/**
 * A stand-in element that is, or is in, what `selectors` select.
 *
 * @param {...string} selectors
 */
function element(...selectors) {
  return {
    /** @type {any[]} */
    dispatched: [],
    clicks: 0,
    value: "picked.pdf",
    /** @param {string} selector */
    closest(selector) {
      return selectors.includes(selector) ? this : null;
    },
    /** @param {any} event */
    dispatchEvent(event) {
      this.dispatched.push(event);
      return true;
    },
    click() {
      this.clicks++;
    },
  };
}

/**
 * A stand-in for the PDFDataRangeTransport in pdf.js's src/display/api.js,
 * which records what the bridge hands it.
 */
class FakeRangeTransport {
  /** @param {number} length */
  constructor(length, initialData) {
    this.length = length;
    this.initialData = initialData;
    /** @type {Uint8Array[]} */
    this.progressive = [];
    this.done = false;
    /** @type {[number, Uint8Array][]} */
    this.ranges = [];
  }
  onDataProgressiveRead(chunk) {
    this.progressive.push(chunk);
  }
  onDataProgressiveDone() {
    this.done = true;
  }
  onDataRange(begin, chunk) {
    this.ranges.push([begin, chunk]);
  }
}

/**
 * Runs bridge.js the way viewer.html does, in a page with stand-ins for what
 * it uses: window.pdflion from the preload, and pdf.js's PDFViewerApplication.
 *
 * @param {object} [options]
 * @param {string} [options.commandKey] what the preload reports: `meta` or `ctrl`
 * @param {(url: string, init?: RequestInit) => Promise<Response>} [options.fetch]
 * @param {boolean} [options.toolbar] whether the page has pdf.js's toolbar
 * @param {string} [options.href] the viewer's URL
 * @param {object} [options.host] more of window.pdflion, which bridge.js
 *   reads as it runs, such as the web app's `autosave` and `nativeMenu`
 * @param {boolean} [options.embedded] whether the viewer is in a frame of
 *   a page it can reach, as in the web app
 */
function loadBridge({
  commandKey = "meta",
  fetch,
  toolbar = true,
  href = "https://app.test/viewer/web/viewer.html?file=x",
  host = {},
  embedded = false,
} = {}) {
  /** @type {any[][]} */
  const calls = [];
  const record =
    (name) =>
    (...args) => {
      calls.push([name, ...args]);
    };

  const pdflion = {
    commandKey,
    /** @type {((command: string) => unknown) | null} */
    handle: null,
    /** @type {boolean[]} */
    edited: [],
    /** @type {[string, Uint8Array][]} */
    writes: [],
    /** What main's save and saveAs answer: the document's path, or null. */
    answer: /** @type {string | null} */ ("/doc/t/a.pdf"),
    /** Runs while main "writes", e.g. to edit the document meanwhile. */
    duringWrite: () => {},
    onCommand(callback) {
      this.handle = callback;
    },
    async save(bytes) {
      pdflion.writes.push(["save", bytes]);
      pdflion.duringWrite();
      return pdflion.answer;
    },
    async saveAs(bytes) {
      pdflion.writes.push(["saveAs", bytes]);
      return pdflion.answer;
    },
    setEdited(value) {
      pdflion.edited.push(value);
    },
    /** @type {[string, string[] | undefined][]} */
    dialogs: [],
    /** What a prompt answers: whether the user goes ahead. */
    dialogAnswer: true,
    async pageDialog(reason, items) {
      // A copy, since the bridge's arrays come from another realm.
      pdflion.dialogs.push([reason, items && [...items]]);
      return pdflion.dialogAnswer;
    },
    /** The tool settings main keeps. */
    toolSettings: { eraser: { mode: "object", size: 24 }, favourites: [] },
    /** @type {object[]} what the page asked main to store */
    storedToolSettings: [],
    /** @type {((settings: object) => void) | null} */
    toolSettingsListener: null,
    async getToolSettings() {
      return pdflion.toolSettings;
    },
    /** @param {object} changes */
    setToolSettings(changes) {
      pdflion.storedToolSettings.push(JSON.parse(JSON.stringify(changes)));
    },
    /** @param {(settings: object) => void} callback */
    onToolSettingsChange(callback) {
      pdflion.toolSettingsListener = callback;
    },
    /** @type {object[]} the favourites whose context menu the page asked for */
    favouriteMenus: [],
    /** @param {object} favourite */
    showFavouriteMenu(favourite) {
      pdflion.favouriteMenus.push(JSON.parse(JSON.stringify(favourite)));
    },
    /** @type {((favourite: object) => void) | null} */
    editFavouriteListener: null,
    /** @param {(favourite: object) => void} callback */
    onEditFavourite(callback) {
      pdflion.editFavouriteListener = callback;
    },
    ...host,
  };

  /**
   * A stand-in DOM element, enough for the toolbar's buttons, the views
   * manager's header and the script tag.
   */
  class Element {
    /** @param {string} tagName */
    constructor(tagName) {
      this.tagName = tagName.toUpperCase();
      /** Whether it's in the page, which the stand-ins take as given. */
      this.isConnected = true;
      /** @type {Element[]} */
      this.children = [];
      /**
       * Each type's listeners, as one function, which runs those that capture
       * first, until one stops the event's propagation at once.
       * @type {Record<string, Function>}
       */
      this.listeners = {};
      /** @type {Record<string, { listener: Function, capture: boolean }[]>} */
      this.added = {};
      /** @type {Record<string, string>} */
      this.attributes = {};
      this.classes = new Set();
      this.classList = {
        /** @param {string} name @param {boolean} force */
        toggle: (name, force) => {
          if (force) this.classes.add(name);
          else this.classes.delete(name);
        },
        /** @param {string} name */
        contains: (name) => this.classes.has(name),
      };
      /** @type {Element | null} */
      this.parentElement = null;
      this.textContent = "";
      /** @type {Record<string, string> & { setProperty?: Function }} */
      this.style = {
        /** @param {string} name @param {string} value */
        setProperty(name, value) {
          this[name] = value;
        },
      };
    }
    /** @param {Element[]} children */
    append(...children) {
      this.children.push(...children);
      for (const child of children) if (child instanceof Element) child.parentElement = this;
    }
    /** @param {Element[]} children */
    prepend(...children) {
      this.children.unshift(...children);
      for (const child of children) if (child instanceof Element) child.parentElement = this;
    }
    /** @returns {Element | undefined} */
    get firstElementChild() {
      return this.children.find((child) => child instanceof Element);
    }
    /** @param {Element[]} children */
    replaceChildren(...children) {
      this.children = children;
    }
    /**
     * @param {unknown} other
     * @returns {boolean} whether it's this element or in it
     */
    contains(other) {
      return other === this || this.children.some((child) => child.contains?.(other));
    }
    focus() {
      document.activeElement = this;
    }
    /** @param {Element[]} nodes moved from where they are, as the DOM's before() does */
    before(...nodes) {
      const siblings = this.siblings();
      for (const node of nodes) if (siblings.includes(node)) siblings.splice(siblings.indexOf(node), 1);
      siblings.splice(siblings.indexOf(this), 0, ...nodes);
    }
    /** @param {Element[]} nodes */
    after(...nodes) {
      const siblings = this.siblings();
      siblings.splice(siblings.indexOf(this) + 1, 0, ...nodes);
    }
    /**
     * @returns {Element[]} the list this element is in: the toolbar, the
     *   header, or the ⋮ menu
     */
    siblings() {
      const lists = [document.toolbar, document.header, menuContainer.children];
      return lists.find((list) => list.includes(this)) ?? [];
    }
    /** @param {string} name @param {string} value */
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
    /** @param {string} name */
    removeAttribute(name) {
      delete this.attributes[name];
    }
    /** @param {string} name */
    getAttribute(name) {
      return this.attributes[name] ?? null;
    }
    /**
     * @param {string} type
     * @param {Function} listener
     * @param {boolean | { capture?: boolean }} [options]
     */
    addEventListener(type, listener, options) {
      const capture = options === true || (typeof options === "object" && options.capture === true);
      const added = (this.added[type] ??= []);
      added.push({ listener, capture });
      const ordered = [
        ...added.filter((entry) => entry.capture),
        ...added.filter((entry) => !entry.capture),
      ];
      this.listeners[type] =
        ordered.length === 1
          ? listener
          : (/** @type {any} */ event, /** @type {any[]} */ ...rest) => {
              for (const entry of ordered) {
                entry.listener(event, ...rest);
                if (event?.immediateStopped) break;
              }
            };
    }
    /**
     * @param {any} event
     * @returns {boolean} whether no listener prevented its default
     */
    dispatchEvent(event) {
      this.listeners[event.type]?.(event);
      return !event.defaultPrevented;
    }
    /** A click, as on a button, which runs its click listeners. */
    click() {
      this.clicks = (this.clicks ?? 0) + 1;
      this.listeners.click?.(new SyntheticEvent("click"));
    }
    /**
     * @param {string} selector only `:scope > .toolbarButton`, the button of
     *   a tool's container
     * @returns {Element | null}
     */
    querySelector(selector) {
      if (selector !== ":scope > .toolbarButton") return null;
      return this.children.find((child) => /\btoolbarButton\b/.test(child.className ?? "")) ?? null;
    }
    /** Takes it out of its parent, or the list it's in. */
    remove() {
      const list = this.parentElement?.children ?? this.siblings();
      if (list.includes(this)) list.splice(list.indexOf(this), 1);
      this.parentElement = null;
    }
    /** A canvas's context, which page.render() draws on. */
    getContext() {
      return {};
    }
    /**
     * A canvas's PNG, of as many bytes as `canvas.bytes()` says.
     * @param {(blob: Blob) => void} callback
     * @param {string} type
     */
    toBlob(callback, type) {
      calls.push(["toBlob", this.width, this.height, type]);
      const size = canvas.bytes(this.width, this.height);
      setImmediate(() => callback(new Blob([new Uint8Array(size)], { type })));
    }
  }

  /** What a canvas's PNG weighs. */
  const canvas = { bytes: (/** @type {number} */ _width, /** @type {number} */ _height) => 1000 };

  const sidebarButton = Object.assign(new Element("button"), { id: "viewsManagerToggleButton" });
  const separator = Object.assign(new Element("div"), { id: "editorModeSeparator" });
  /** pdf.js's Download, in the toolbar and in the ⋮ menu, where Share goes. */
  const downloadButton = Object.assign(new Element("button"), { id: "downloadButton" });
  const secondaryDownload = Object.assign(new Element("button"), { id: "secondaryDownload" });
  /** The ⋮ menu's items, from Download on. */
  const menuContainer = Object.assign(new Element("div"), {
    id: "secondaryToolbarButtonContainer",
  });
  menuContainer.append(secondaryDownload);
  /** The toolbar's right group, which starts with the status. */
  const toolbarRight = Object.assign(new Element("div"), { id: "toolbarViewerRight" });
  /** pdf.js's bar that offers to undo a page change, hidden until one. */
  const undoBar = Object.assign(new Element("div"), { id: "viewsManagerStatusUndo" });
  undoBar.classes.add("hidden");
  /** The current page's thumbnail, which takes the focus. */
  const currentThumbnail = { focus: record("thumbnail.focus") };

  /**
   * @param {number} number
   * @returns {object} the checkbox of a page's thumbnail, which a click checks
   *   or unchecks, as in pdf.js
   */
  const checkbox = (number) => ({
    parentElement: { getAttribute: (/** @type {string} */ name) => (name === "page-number" ? String(number) : null) },
    get checked() {
      return document.checkedPages.includes(number);
    },
    click() {
      calls.push(["thumbnail.click", number]);
      const { checkedPages } = document;
      document.checkedPages = this.checked
        ? checkedPages.filter((other) => other !== number)
        : [...checkedPages, number];
    },
  });
  const addFileButton = Object.assign(new Element("button"), { id: "viewsManagerAddFileButton" });
  /** The views manager, which has the focus while `activeElement` is `inside`. */
  const viewsManagerElement = {
    id: "viewsManager",
    /** @param {unknown} element */
    contains: (element) => element === viewsManagerElement.inside,
    inside: {},
  };
  /**
   * The close button of the views manager's waiting bar, which ends pdf.js's
   * wait for added files.
   */
  const stopWaiting = Object.assign(new Element("button"), {
    id: "viewsManagerStatusWaitingCloseButton",
    clicks: 0,
    click() {
      this.clicks++;
    },
  });
  /** The viewer's outermost element, whose classes overrides.css styles by. */
  const outerContainer = {
    id: "outerContainer",
    classes: new Set(),
    classList: {
      /** @param {string} name @param {boolean} force */
      toggle(name, force) {
        if (force) outerContainer.classes.add(name);
        else outerContainer.classes.delete(name);
      },
    },
    /** @type {Element[]} what the bridge adds to it, such as the eraser's cursor */
    children: [],
    /** @param {Element[]} children */
    append(...children) {
      outerContainer.children.push(...children);
      for (const child of children) if (child instanceof Element) child.parentElement = /** @type {any} */ (outerContainer);
    },
  };
  const viewerContainer = Object.assign(new Element("div"), { id: "viewerContainer" });
  /** The thumbnails' container, whose clicks pdf.js stops. */
  const thumbnailsView = Object.assign(new Element("div"), { id: "thumbnailsView" });
  /** What scrolls the thumbnails, which a long press there opens their menu on. */
  const viewsManagerContent = Object.assign(new Element("div"), { id: "viewsManagerContent" });
  /**
   * pdf.js's drawing tools' group, which the stand-in toolbar shows as
   * coming before them, rather than holding them.
   */
  const editorModeButtons = Object.assign(new Element("div"), { id: "editorModeButtons" });
  /** pdf.js's Highlight, before which Pencil and the eraser go. */
  const highlight = Object.assign(new Element("div"), { id: "editorHighlight" });
  /** pdf.js's Pencil, after which the eraser goes, and its button. */
  const pencil = Object.assign(new Element("div"), { id: "editorInk" });
  /** pdf.js's Text, which PDFLion's own text tool follows, and hides. */
  const freeText = Object.assign(new Element("div"), { id: "editorFreeText" });
  const pencilButton = Object.assign(new Element("button"), { id: "editorInkButton" });
  /**
   * What the option boxes of Highlight, Text and Pencil hold, by the name in
   * their ids, where Save as Favourite goes.
   */
  const optionBoxes = {
    Highlight: new Element("div"),
    FreeText: new Element("div"),
    Ink: new Element("div"),
  };
  /**
   * The drawing tools' buttons and option boxes, by the name in their ids,
   * which pdf.js's toolbar shows open with their tool.
   */
  const toolButtons = {
    Highlight: Object.assign(new Element("button"), {
      id: "editorHighlightButton",
      textContent: "Highlight",
    }),
    FreeText: Object.assign(new Element("button"), {
      id: "editorFreeTextButton",
      textContent: "Text",
    }),
    Ink: Object.assign(pencilButton, { textContent: "Draw" }),
  };
  const toolBoxes = {
    Highlight: new Element("div"),
    FreeText: new Element("div"),
    Ink: new Element("div"),
  };
  /**
   * The inputs of the option boxes, by id, with the settings pdf.js shows in
   * them: its defaults.
   * @type {Record<string, { value?: string, valueAsNumber?: number }>}
   */
  const params = {
    editorFreeHighlightThickness: { valueAsNumber: 12 },
    editorFreeTextColor: { value: "#000000" },
    editorFreeTextFontSize: { valueAsNumber: 10 },
    editorInkColor: { value: "#000000" },
    editorInkThickness: { valueAsNumber: 1 },
    editorInkOpacity: { valueAsNumber: 1 },
  };
  const document = {
    title: "",
    /** pdf.js sets `dir` to the language's direction. */
    documentElement: { dir: "ltr" },
    listeners: /** @type {Record<string, Function>} */ ({}),
    addEventListener(type, listener) {
      this.listeners[type] = listener;
    },
    /**
     * The toolbar's children: the sidebar's button, then from
     * #editorModeButtons on, and in the web app Download.
     */
    toolbar: /** @type {Element[]} */ ([
      sidebarButton,
      editorModeButtons,
      highlight,
      freeText,
      pencil,
      separator,
      ...(host.share ? [downloadButton] : []),
    ]),
    /** Whether a stroke is being drawn. */
    drawing: false,
    visibilityState: "visible",
    /** The views manager header's children, from Add file on. */
    header: /** @type {Element[]} */ ([addFileButton]),
    /** @param {string} id */
    getElementById(id) {
      if (id === stopWaiting.id) return stopWaiting;
      if (id === outerContainer.id) return outerContainer;
      if (id === viewsManagerElement.id) return viewsManagerElement;
      if (id === pencilButton.id) return pencilButton;
      if (id === viewerContainer.id) return viewerContainer;
      if (id === viewsManagerContent.id) return viewsManagerContent;
      if (id === undoBar.id) return undoBar;
      if (toolbar && id === menuContainer.id) return menuContainer;
      if (toolbar && id === secondaryDownload.id) return secondaryDownload;
      if (toolbar && id === toolbarRight.id) return toolbarRight;
      if (Object.hasOwn(params, id)) return params[id];
      const [, name, part] = /^editor(Highlight|FreeText|Ink)(Button|ParamsToolbar)$/.exec(id) ?? [];
      if (name) return (part === "Button" ? toolButtons : toolBoxes)[name];
      if (!toolbar) return null;
      return [...this.toolbar, ...this.header].find((element) => element.id === id) ?? null;
    },
    /** The text selected, which a long press that opens a menu unselects. */
    selection: "",
    getSelection() {
      return {
        toString: () => this.selection,
        removeAllRanges: () => {
          this.selection = "";
        },
      };
    },
    /** @type {unknown} */
    activeElement: null,
    /** Whether a thumbnail's checkbox is checked. */
    checked: false,
    /** The numbers of the thumbnails whose checkboxes are checked, for querySelectorAll(). */
    checkedPages: /** @type {number[]} */ ([]),
    /** How many thumbnails have checkboxes, as pdf.js's page tools give them. */
    thumbnailCount: 0,
    /** Whether pdf.js waits to paste pages copied or cut. */
    pasting: false,
    /** @type {Record<string, any>} more elements, by the selector the bridge finds them with */
    elements: {},
    /** Whether pdf.js is dragging pages in the thumbnails. */
    dragging: false,
    /**
     * The `data-color` of the swatch Highlight's colour picker shows as
     * chosen, or null for none.
     * @type {string | null}
     */
    /** @param {string} selector */
    querySelector(selector) {
      if (selector === ".annotationEditorLayer.drawing" && this.drawing) return {};
      if (selector === CHECKED_THUMBNAIL && this.checked) return {};
      if (selector === DRAGGING_PAGES && this.dragging) return {};
      if (selector === "#thumbnailsView.pasteMode" && this.pasting) return {};
      if (Object.hasOwn(this.elements, selector)) return this.elements[selector];
      if (selector === CURRENT_THUMBNAIL) return currentThumbnail;
      if (selector === THUMBNAILS) return thumbnailsView;
      const [, box] =
        /^#editor(\w+)ParamsToolbar > \.editorParamsToolbarContainer$/.exec(selector) ?? [];
      if (box) return (toolbar && optionBoxes[box]) || null;
      // The eraser's, once the bridge has added it after Pencil.
      if (selector === "#pdflionEditorEraserParamsToolbar > .editorParamsToolbarContainer") {
        const eraser = this.toolbar.find((element) => element.id === "pdflionEditorEraser");
        return eraser?.children[1].children[0] ?? null;
      }
      const [, number] =
        /^#thumbnailsView > \.thumbnail\[page-number="(\d+)"\] > input$/.exec(selector) ?? [];
      return number ? checkbox(Number(number)) : null;
    },
    /** @param {string} selector */
    querySelectorAll(selector) {
      // The drawing tools' containers, each with its button: pdf.js's, and the eraser's.
      if (selector.startsWith("#editorModeButtons > .toolbarButtonWithContainer")) {
        const eraser = this.toolbar.find((element) => element.id === "pdflionEditorEraser");
        const tool = (/** @type {Element} */ button) => ({ querySelector: () => button });
        return [
          tool(toolButtons.Highlight),
          tool(toolButtons.FreeText),
          tool(pencilButton),
          ...(eraser ? [eraser] : []),
        ];
      }
      if (selector === THUMBNAIL_CHECKBOX) {
        return Array.from({ length: this.thumbnailCount }, (_, i) => checkbox(i + 1));
      }
      if (selector !== CHECKED_THUMBNAIL) return [];
      return this.checkedPages.map((number) => ({
        parentElement: { getAttribute: (name) => (name === "page-number" ? String(number) : null) },
      }));
    },
    /** @param {string} tagName */
    createElement: (tagName) => new Element(tagName),
    head: {
      /**
       * Loads a script, as protocol.js would serve it: @cantoo/pdf-lib's,
       * textlayer.js, or Tesseract.js's.
       */
      append(script) {
        calls.push(["script", script.src]);
        setImmediate(() => {
          const { pathname } = new URL(script.src);
          if (pathname.endsWith("/lib/pdf-lib.min.js")) {
            page.PDFLib = pdfLib;
            script.onload();
          } else if (pathname.endsWith("/pdflion/textlayer.js")) {
            vm.runInContext(TEXT_LAYER, page, { filename: "textlayer.js" });
            script.onload();
          } else if (pathname.endsWith("/ocr/tesseract.min.js") && tesseract.available) {
            page.Tesseract = tesseract;
            script.onload();
          } else {
            script.onerror();
          }
        });
      },
    },
  };

  /**
   * A stand-in for @cantoo/pdf-lib: a "document" is its bytes, and a change
   * appends a marker byte, as an incremental update appends after them.
   */
  const pdfLib = {
    /** Set to make load() throw, as for a file the library can't read. */
    failure: /** @type {Error | null} */ (null),
    /** Each page's /Rotate, as the file has it, by index: 0 where it's missing. */
    rotations: /** @type {number[]} */ ([]),
    /** @param {number} angle */
    degrees: (angle) => ({ type: "degrees", angle }),
    StandardFonts: { Helvetica: "Helvetica" },
    PDFDocument: {
      async load(bytes, options) {
        // Copies, since the bridge's arrays and objects come from another realm.
        calls.push(["PDFLib.load", [...bytes], { ...options }]);
        if (pdfLib.failure) throw pdfLib.failure;
        return {
          insertPage: (index, size) => {
            calls.push(["PDFLib.insertPage", index, [...size]]);
            return {
              node: {
                addContentStream: (/** @type {any} */ ref) =>
                  calls.push(["PDFLib.addContentStream", index, ref]),
              },
            };
          },
          context: {
            /** A stream is its contents, and its reference the stream itself. */
            flateStream: (/** @type {string} */ contents) => ({ flate: contents }),
            register: (/** @type {any} */ stream) => stream,
          },
          /**
           * Helvetica, whose characters are ASCII's here, half an em wide,
           * and which encodes text as itself, in angle brackets.
           * @param {string} name
           */
          embedFont: async (name) => ({
            ref: `${name}Ref`,
            getCharacterSet: () => Array.from({ length: 95 }, (_, i) => 32 + i),
            encodeText: (/** @type {string} */ text) => ({ toString: () => `<${text}>` }),
            widthOfTextAtSize: (/** @type {string} */ text, /** @type {number} */ size) =>
              text.length * 0.5 * size,
          }),
          /** @param {number} index */
          getPage: (index) => ({
            node: {
              newFontDictionary: (/** @type {string} */ tag, /** @type {any} */ ref) => {
                calls.push(["PDFLib.newFontDictionary", index, tag, ref]);
                return { asString: () => `/${tag}-1` };
              },
              addContentStream: (/** @type {any} */ ref) => calls.push(["PDFLib.addContentStream", index, ref]),
            },
            getRotation: () => pdfLib.degrees(pdfLib.rotations[index] ?? 0),
            setRotation: (/** @type {{ type: string, angle: number }} */ rotation) =>
              calls.push(["PDFLib.setRotation", index, { ...rotation }]),
          }),
          save: async () => new Uint8Array([...bytes, 0xff]),
        };
      },
    },
  };

  /**
   * A stand-in for Tesseract.js, whose worker recognises the next of
   * `results` on each page: Tesseract's `blocks`.
   */
  const tesseract = {
    /** Whether /ocr/ serves it. */
    available: true,
    /** @type {any[][]} the blocks found on each page recognised, in turn */
    results: [],
    /** @type {Promise<void> | null} what recognising a page waits for, if anything */
    hold: null,
    OEM: { LSTM_ONLY: 1 },
    /**
     * @param {string} languages
     * @param {number} oem
     * @param {any} options
     */
    async createWorker(languages, oem, options) {
      const { logger, ...rest } = options;
      calls.push(["Tesseract.createWorker", languages, oem, { ...rest }]);
      return {
        async recognize(/** @type {any} */ image, /** @type {any} */ _options, /** @type {any} */ output) {
          calls.push(["Tesseract.recognize", image.width, image.height, { ...output }]);
          logger({ status: "recognizing text", progress: 0.5 });
          await tesseract.hold;
          return { data: { blocks: tesseract.results.shift() ?? [] } };
        },
        terminate: async () => calls.push(["Tesseract.terminate"]),
      };
    },
  };

  const eventBus = {
    /** @type {{ name: string, listener: Function, once: boolean }[]} */
    listeners: [],
    /** @type {[string, any][]} each event dispatched, with its data */
    dispatched: [],
    on(name, listener, options) {
      this.listeners.push({ name, listener, once: options?.once ?? false });
    },
    /** @param {string} name @param {object} [data] */
    dispatch(name, data = {}) {
      this.dispatched.push([name, data]);
      for (const entry of [...this.listeners]) {
        if (entry.name !== name) continue;
        if (entry.once) this.listeners.splice(this.listeners.indexOf(entry), 1);
        entry.listener(data);
      }
    },
  };

  /**
   * A stand-in for pdf.js's ViewsManager, which tells what it shows with
   * sidebarviewchanged, as web/views_manager.js does.
   */
  const viewsManager = {
    /** What it shows, as a `SidebarView`: 0 while it's closed, 1 for the thumbnails. */
    visibleView: 0,
    /** The view it last showed, which it shows when it opens. */
    active: 1,
    get isOpen() {
      return this.visibleView !== 0;
    },
    /** What its sidebar button, F4 and View > Toggle Sidebar call. */
    toggle() {
      calls.push(["viewsManager.toggle"]);
      this.show(this.isOpen ? 0 : this.active);
    },
    /** @param {[number, boolean?]} args the view, and whether to open */
    switchView(...args) {
      calls.push(["viewsManager.switchView", ...args]);
      const [view, forceOpen] = args;
      if (forceOpen || this.visibleView !== 0) this.show(view);
    },
    close() {
      calls.push(["viewsManager.close"]);
      this.show(0);
    },
    /** @param {number} view */
    show(view) {
      if (view === this.visibleView) return;
      this.visibleView = view;
      if (view !== 0) this.active = view;
      // As open() and close() show the sidebar button, before they say so.
      sidebarButton.classList.toggle("toggled", view !== 0);
      sidebarButton.setAttribute("aria-expanded", String(view !== 0));
      eventBus.dispatch("sidebarviewchanged", { view });
    },
    /** Sets `--viewsManager-width`, by which pdf.js moves the document aside. */
    onResizing: record("viewsManager.onResizing"),
  };

  /**
   * @typedef {object} DocumentOptions
   * @property {boolean} [formData] whether a form value was typed
   * @property {object} [info] what getMetadata() answers as `info`
   * @property {boolean} [isPureXfa]
   * @property {number[]} [data] the document's bytes
   * @property {number} [numPages]
   * @property {Partial<typeof NOTHING_HELD>} [holds] what pdf.js answers about
   *   what the document holds, for what NOTHING_HELD doesn't
   * @property {string[]} [pageTexts] the text of each page, as shown, which
   *   getTextContent() gives: none for a page without
   */

  /**
   * @param {DocumentOptions} options
   * @returns {any} a stand-in for pdf.js's PDFDocumentProxy
   */
  const newDocument = ({
    formData = false,
    info = {},
    isPureXfa = false,
    data = [9],
    numPages = 1,
    holds = {},
    pageTexts = [],
  }) => {
    const entries = formData ? [["4R", { value: "Ada" }]] : [];
    const held = { ...NOTHING_HELD, ...holds };
    return {
      numPages,
      /** The order of the pages pdf.js's page tools show, once they changed it. */
      pagesMapper: {
        /** @type {Uint32Array | null} */
        order: null,
        getMapping() {
          return this.order ?? undefined;
        },
      },
      annotationStorage: {
        get size() {
          return entries.length;
        },
        onSetModified: null,
        onResetModified: null,
        /** @param {[string, unknown]} entry */
        add: (entry) => entries.push(entry),
        [Symbol.iterator]: () => entries[Symbol.iterator](),
      },
      saveDocument: async () => new Uint8Array([1, 2, 3]),
      getData: async () => new Uint8Array(data),
      getMetadata: async () => ({
        info: { EncryptFilterName: null, ...info },
        metadata: held.metadata,
      }),
      getOptionalContentConfig: async () => new Map(held.layers.map((id) => [id, {}])),
      getJSActions: async () => held.jsActions,
      getViewerPreferences: async () => held.viewerPreferences,
      getOpenAction: async () => held.openAction,
      getPageMode: async () => held.pageMode,
      getPageLayout: async () => held.pageLayout,
      getMarkInfo: async () => held.markInfo,
      getPageLabels: async () => held.pageLabels,
      // A US Letter page, which records what renders it.
      getPage: async (/** @type {number} */ number) => ({
        getViewport: ({ scale }) => ({
          width: 612 * scale,
          height: 792 * scale,
          /** From the image's pixels, y down, to the page's points, y up. */
          convertToPdfPoint: (/** @type {number} */ x, /** @type {number} */ y) => [x / scale, 792 - y / scale],
        }),
        getTextContent: async () => ({ items: pageTexts[number - 1] ? [{ str: pageTexts[number - 1] }] : [] }),
        render: (/** @type {any} */ params) => {
          const { viewport, annotationMode, background } = params;
          calls.push(["render", viewport.width, annotationMode, background]);
          return { promise: Promise.resolve() };
        },
      }),
      isPureXfa,
      extractPages: async (pageInfos, copyLevels) => {
        calls.push(["extractPages", pageInfos, copyLevels]);
        return new Uint8Array([7]);
      },
    };
  };

  /** A stand-in for pdf.js's AnnotationEditorUIManager. */
  const uiManager = {
    /** Whether an editor takes the keys, as a Text box being typed in does. */
    isEditorHandlingKeyboard: false,
    unselectAll: record("ui.unselectAll"),
    addCommands: record("ui.addCommands"),
    undo: record("ui.undo"),
    redo: record("ui.redo"),
    /** A page's editing layer, which only pages pdf.js has shown have. */
    getLayer: (/** @type {number} */ _index) => /** @type {any} */ (undefined),
    *getEditors() {},
  };

  const app = {
    initializedPromise: Promise.resolve(),
    eventBus,
    /** Whether pdf.js has shown the document where it opens. */
    isInitialViewSet: true,
    url: "/doc/t/a.pdf",
    _docFilename: "a.pdf",
    page: 1,
    pdfViewer: {
      /** How many pages the viewer shows, with the page tools' changes. */
      pagesCount: 1,
      currentScaleValue: "auto",
      isInPresentationMode: false,
      pagesRotation: 0,
      /** @type {Promise<void> | null} */
      pagesPromise: null,
      scrollMode: 0,
      spreadMode: 0,
      /** Each page's view and /Rotate, as pdf.js's PDFPageProxy has them. */
      pages: [{ view: [0, 0, 612, 792], rotate: 0 }],
      /** @param {number} index */
      getPageView(index) {
        return { pdfPage: this.pages[index], div: this.pageDiv, viewport: this.viewport };
      },
      /** @type {any} the first page's div, for the eraser */
      pageDiv: undefined,
      /** @type {any} the first page's viewport, for the eraser */
      viewport: undefined,
      focus: record("pdfViewer.focus"),
      /** pdf.js's tool, as an `AnnotationEditorType`: none until one is chosen. */
      annotationEditorMode: 0,
      _layerProperties: { annotationEditorUIManager: uiManager },
    },
    /** @type {any} */
    pdfThumbnailViewer: null,
    findBar: { open: record("findBar.open") },
    secondaryToolbar: { close: record("secondaryToolbar.close") },
    viewsManager,
    pdfScriptingManager: {
      dispatchWillSave: async () => calls.push(["willSave"]),
      dispatchDidSave: async () => calls.push(["didSave"]),
    },
    triggerPrinting: record("triggerPrinting"),
    zoomIn: record("zoomIn"),
    zoomOut: record("zoomOut"),
    rotatePages: record("rotatePages"),
    requestPresentationMode: record("requestPresentationMode"),
    /** @param {string} url */
    setTitleUsingUrl(url, downloadUrl) {
      calls.push(["setTitleUsingUrl", url, downloadUrl]);
      app.url = url;
    },
    /** @param {string} title */
    setTitle(title) {
      document.title = title;
    },
    /** @type {any} */
    initialBookmark: null,
    /** @type {any} */
    initialRotation: null,
    /** Fails the next open() with data, as for bytes pdf.js can't read. */
    failNextOpen: false,
    /** Fails the pages of the next document opened with data, as for a broken page tree. */
    failNextPages: false,
    /** How many pages the documents opened with data have. */
    openedPages: 1,
    /**
     * Records the call. With data, it stands in for a reload: a new document,
     * and later its documentloaded, documentinit and metadataloaded.
     */
    async open(args) {
      calls.push(["open", args]);
      if (!args?.data) return;
      // pdf.js closes the open document first, and makes new thumbnails, none checked.
      app.pdfDocument = null;
      document.checkedPages = [];
      if (app.failNextOpen) {
        app.failNextOpen = false;
        throw new Error("Invalid PDF structure.");
      }
      app.url = "";
      // pdf.js sets its own initial view, from what it remembers.
      Object.assign(app.pdfViewer, { scrollMode: 0, spreadMode: 0, pagesCount: app.openedPages });
      app.pdfDocument = newDocument({ data: [...args.data], numPages: app.openedPages });
      if (app.failNextPages) {
        // pdf.js has the document, but not its pages, and sends no events.
        app.failNextPages = false;
        app.pdfViewer.pagesPromise = Promise.reject(new Error("Invalid page tree"));
        return;
      }
      app.pdfViewer.pagesPromise = Promise.resolve();
      setImmediate(() => {
        eventBus.dispatch("documentloaded");
        eventBus.dispatch("documentinit");
        eventBus.dispatch("metadataloaded");
      });
    },
    /** @type {any} */
    pdfDocument: null,
  };

  // pdf.js switches tools, as web/app.js and web/pdf_viewer.js do.
  eventBus.on("switchannotationeditormode", (/** @type {{ mode: number }} */ { mode }) => {
    app.pdfViewer.annotationEditorMode = mode;
    eventBus.dispatch("annotationeditormodechanged", { mode });
  });
  // pdf.js's toolbar shows each tool on, with its option box open, while its
  // mode is, before the bridge hears of it (#editorModeChanged in
  // web/toolbar.js).
  eventBus.on("annotationeditormodechanged", (/** @type {{ mode: number }} */ { mode }) => {
    for (const [name, type] of /** @type {const} */ ([["FreeText", 3], ["Highlight", 9], ["Ink", 15]])) {
      toolButtons[name].classList.toggle("toggled", mode === type);
      toolButtons[name].setAttribute("aria-expanded", String(mode === type));
      toolBoxes[name].classList.toggle("hidden", mode !== type);
    }
  });

  const page = {
    pdflion,
    PDFViewerApplication: app,
    PDFViewerApplicationOptions: {
      setAll(options) {
        page.options = { ...options };
      },
      /** Other options, as set() leaves them. */
      values: /** @type {Record<string, unknown>} */ ({ viewOnLoad: 0 }),
      /** @param {string} name */
      get(name) {
        return this.values[name];
      },
      set(name, value) {
        calls.push(["options.set", name, value]);
        this.values[name] = value;
      },
    },
    pdfjsLib: { PDFDataRangeTransport: FakeRangeTransport },
    /** @type {any} */
    options: null,
    /** @type {Record<string, { listener: Function, signal?: AbortSignal }[]>} */
    listeners: {},
    addEventListener(type, listener, options) {
      (page.listeners[type] ??= []).push({ listener, signal: options?.signal });
    },
    document,
    DataTransfer: class {
      constructor() {
        /** @type {unknown[]} */
        this.files = [];
        this.items = { add: (/** @type {unknown} */ file) => this.files.push(file) };
      }
    },
    DragEvent: SyntheticEvent,
    KeyboardEvent: SyntheticEvent,
    MouseEvent: SyntheticEvent,
    Event: SyntheticEvent,
    // Node gives custom schemes an opaque origin, where Chromium treats the
    // registered pdflion: scheme as standard. An https origin stands in.
    location: { href, origin: new URL(href).origin },
    fetch,
    URL,
    AbortController,
    requestAnimationFrame: (/** @type {() => void} */ callback) => setImmediate(callback),
    // Node's own, looked up as they're called, which mock.timers replaces.
    setTimeout: (/** @type {() => void} */ callback, /** @type {number} */ delay) =>
      setTimeout(callback, delay),
    clearTimeout: (/** @type {any} */ timer) => clearTimeout(timer),
    // The stand-in toolbar has no layout to watch.
    ResizeObserver: class {
      observe() {}
    },
    console: { warn: record("console.warn"), error: record("console.error") },
  };
  page.window = page;
  /** The page the viewer is in a frame of, whose document gets webviewerloaded. */
  const embedder = {
    /** @type {Map<string, Function>} */
    listeners: new Map(),
    document: {
      addEventListener(type, listener) {
        embedder.listeners.set(type, listener);
      },
      removeEventListener(type, listener) {
        if (embedder.listeners.get(type) === listener) embedder.listeners.delete(type);
      },
    },
  };
  page.parent = embedded ? embedder : page;
  page.navigator ??= { languages: ["en-US"] };
  vm.runInNewContext(GEOMETRY, page, { filename: "geometry.js" });
  vm.runInNewContext(BACKGROUNDS, page, { filename: "backgrounds.js" });
  vm.runInNewContext(RICH_TEXT, page, { filename: "richtext.js" });
  vm.runInNewContext(TEXTS, page, { filename: "texts.js" });
  vm.runInNewContext(BRIDGE, page, { filename: "bridge.js" });

  return {
    page,
    pdflion,
    app,
    calls,
    canvas,
    /**
     * Dispatches webviewerloaded, as pdf.js does: at the embedding page's
     * document, for a viewer in a frame, else at its own. Then waits for
     * the viewer to "initialise".
     */
    async load() {
      if (embedded) {
        // The viewer's window, as bridge.js sees it: the context's global.
        const source = vm.runInContext("window", page);
        /** @type {Function} */ (embedder.listeners.get("webviewerloaded"))({ detail: { source } });
      } else {
        document.listeners.webviewerloaded();
      }
      await settle();
    },
    embedder,
    downloadButton,
    secondaryDownload,
    menuContainer,
    toolbarRight,
    undoBar,
    pdfLib,
    tesseract,
    /** The toolbar's elements, in order. */
    get toolbar() {
      return document.toolbar;
    },
    /** The views manager header's elements, in order. */
    get header() {
      return document.header;
    },
    /**
     * Pretends pdf.js has loaded a document.
     * @param {DocumentOptions} [options]
     */
    openDocument(options = {}) {
      app.pdfDocument = newDocument(options);
      app.pdfViewer.pagesCount = app.pdfDocument.numPages;
      eventBus.dispatch("documentloaded");
      return app.pdfDocument.annotationStorage;
    },
    /**
     * Pretends pages were moved, copied or deleted in pdf.js's page tools, or
     * such a change undone.
     *
     * @param {number[]} order the document's page numbers, in the order shown
     * @param {any[]} [pageInfos] what getStructuralChanges() gives for them
     */
    changePages(order, pageInfos = [{ document: null, includePages: order.map((n) => n - 1) }]) {
      app.pdfDocument.pagesMapper.order = Uint32Array.from(order);
      app.pdfThumbnailViewer = {
        // Stays true once pages changed, as in pdf.js, until another document opens.
        hasStructuralChanges: () => app.pdfDocument.pagesMapper.order !== null,
        getStructuralChanges: () => ({ pageInfos, copyLevels: null }),
      };
      app.pdfViewer.pagesCount = order.length;
      eventBus.dispatch("pagesedited");
    },
    stopWaiting,
    /** @param {string} command */
    run(command) {
      return /** @type {Function} */ (pdflion.handle)(command);
    },
    /** @param {Partial<KeyboardEvent>} key */
    keepsFromPdfjs(key) {
      const event = this.fire("keydown", {
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        ...key,
      });
      return event.stopped;
    },
    /**
     * Dispatches an event to the page's listeners on window, as capturing ones
     * get it first.
     *
     * @param {string} type
     * @param {object} [init] the event's properties
     * @returns {any} the event, which records whether it was stopped or prevented
     */
    fire(type, init = {}) {
      const event = {
        type,
        target: null,
        button: 0,
        pointerId: 1,
        clientX: 0,
        clientY: 0,
        stopped: false,
        prevented: false,
        stopPropagation() {
          this.stopped = true;
        },
        stopImmediatePropagation() {
          this.stopped = true;
        },
        preventDefault() {
          this.prevented = true;
        },
        ...init,
      };
      for (const { listener, signal } of page.listeners[type] ?? []) {
        if (!signal?.aborted) listener(event);
      }
      return event;
    },
    outerContainer,
    viewsManagerElement,
    pencil,
    pencilButton,
    uiManager,
    viewerContainer,
    thumbnailsView,
    optionBoxes,
    params,
    document,
    editorModeButtons,
    toolButtons,
    toolBoxes,
  };
}

describe("bridge.js viewer options", () => {
  it("sets them before the viewer initialises", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.deepEqual(bridge.page.options, {
      disablePreferences: true,
      defaultUrl: "",
      externalLinkTarget: 2,
      enableSplitMerge: true,
      enableMerge: true,
      // SidebarView.NONE: never the sidebar as a document opens.
      sidebarViewOnLoad: 0,
    });
  });

  it("hides pdf.js's changes marker in the title", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.app.setTitle("* Report");
    assert.equal(bridge.page.document.title, "Report");
  });
});

describe("bridge.js commands", () => {
  for (const [command, expected] of [
    ["print", ["triggerPrinting"]],
    ["zoomIn", ["zoomIn"]],
    ["zoomOut", ["zoomOut"]],
    ["find", ["findBar.open"]],
    ["toggleSidebar", ["viewsManager.toggle"]],
    ["rotateLeft", ["rotatePages", -90]],
    ["rotateRight", ["rotatePages", 90]],
    ["presentation", ["requestPresentationMode"]],
  ]) {
    it(`maps ${command} to pdf.js`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.run(command);
      assert.deepEqual(bridge.calls.at(-1), expected);
    });
  }

  it("maps actualSize to pdf.js's Actual Size zoom", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.run("actualSize");
    assert.equal(bridge.app.pdfViewer.currentScaleValue, "page-actual");
  });

  it("answers unknown commands with null", async () => {
    const bridge = loadBridge();
    await bridge.load();
    for (const command of ["nope", "__proto__", "constructor", "hasOwnProperty", "toString"]) {
      assert.equal(bridge.run(command), null, command);
    }
  });

  it("knows every command the menu sends", async () => {
    const menu = fs.readFileSync(path.join(SRC, "main", "menu.js"), "utf8");
    const commands = [...menu.matchAll(/commandItem\(\s*t\("[^"]*"\),\s*"(\w+)"/g)].map(([, c]) => c);
    assert.ok(commands.length >= 10, `found only ${commands}`);
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.pdflion.answer = null; // so save and saveAs write nothing
    for (const command of commands) {
      assert.notEqual(await bridge.run(command), null, command);
    }
  });
});

describe("bridge.js action log", () => {
  /**
   * @param {string} report what the actionLog command answers
   * @returns {string[]} its actions, without their times
   */
  const actionsOf = (report) =>
    report
      .split("\n")
      .slice(report.split("\n").indexOf("") + 2)
      .map((line) => line.replace(/^\d\d:\d\d:\d\d\.\d{3} {2}/, ""));

  it("logs commands, edits, saves and errors, with what the document is like now", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ info: { PDFFormatVersion: "1.7" } });
    for (let index = 0; index < 3; index++) bridge.run("zoomIn");
    storage.onSetModified();
    assert.equal(await bridge.run("save"), true);
    bridge.page.console.warn("Warning: a damaged font");
    bridge.page.console.error("Couldn't do it:", new TypeError("x is undefined"));
    bridge.app.eventBus.dispatch("find", { type: "again", query: "secret" });
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });

    const report = /** @type {string} */ (await bridge.run("actionLog"));
    const lines = report.split("\n");
    assert.equal(lines[0], "Document: 1 pages, 1 bytes, PDF 1.7");
    assert.match(lines[1], /^State: page 1, zoom \d+% \(auto\), rotation 0°, .*tool Pencil, unedited$/);
    assert.match(lines[2], /^Viewer: /);
    assert.equal(lines[4], "Last 11 actions, oldest first:");
    assert.match(lines[5], /^\d\d:\d\d:\d\d\.\d{3} {2}Opened: 1 pages$/);
    assert.deepEqual(actionsOf(report), [
      "Opened: 1 pages",
      "Command: zoomIn ×3",
      "Edited: yes",
      "Command: save",
      "Save: started",
      "Save: saved, 1 bytes",
      "Edited: no",
      "Warning: Warning: a damaged font",
      "Error: Couldn't do it: TypeError: x is undefined",
      // Never the query, which is the user's.
      "Find: again",
      "Tool: Pencil",
    ]);
    // Still on the console.
    assert.equal(named(bridge.calls, "console.error").length, 1);
  });

  it("keeps the last 50 actions, and merges runs of zooming and turning pages", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    const { eventBus } = bridge.app;
    for (const scale of [1, 1.25, 1.5]) eventBus.dispatch("scalechanging", { scale, presetValue: scale });
    eventBus.dispatch("scalechanging", { scale: 0.8, presetValue: "page-fit" });
    for (const pageNumber of [2, 3, 4]) eventBus.dispatch("pagechanging", { pageNumber });
    assert.deepEqual(actionsOf(await bridge.run("actionLog")).slice(1), [
      "Zoom: 100% → page-fit",
      "Page: 2 → 4",
    ]);

    for (let index = 0; index < 60; index++) bridge.run(index % 2 ? "zoomIn" : "zoomOut");
    const actions = actionsOf(await bridge.run("actionLog"));
    assert.equal(actions.length, 50);
    assert.deepEqual(actions.slice(-2), ["Command: zoomOut", "Command: zoomIn"]);
  });

  it("logs the page dialogs and their answers", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { IsSignaturesPresent: true } });
    bridge.pdflion.dialogAnswer = false;
    assert.equal(await bridge.run("rotateRight"), undefined);
    await bridge.run("insertBlankPage");
    const actions = actionsOf(await bridge.run("actionLog"));
    assert.deepEqual(actions.slice(-3), [
      "Command: insertBlankPage",
      "Insert page: blank",
      "Dialog: signed: no",
    ]);
  });

  it("gives the web app's ⋮ menu Action Log…, which hands the host the log", async () => {
    /** @type {string[]} */
    const reports = [];
    const bridge = loadBridge({ host: { showActionLog: (report) => reports.push(report) } });
    await bridge.load();
    bridge.openDocument();
    const item = bridge.menuContainer.children.find((child) => child.id === "pdflionSecondaryActionLog");
    assert.ok(item);
    item.listeners.click();
    await settle();
    assert.equal(reports.length, 1);
    assert.match(reports[0], /^Document: 1 pages\n/);
    assert.deepEqual(named(bridge.calls, "secondaryToolbar.close").length, 1);
  });

  it("adds no Action Log… where the native menu has it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.ok(!bridge.menuContainer.children.some((child) => child.id === "pdflionSecondaryActionLog"));
  });
});

describe("bridge.js save", () => {
  it("writes nothing when the document is unchanged", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual(bridge.pdflion.writes, []);
  });

  it("writes the original bytes when there are no form data or annotations", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument();
    storage.onSetModified();
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual(
      bridge.pdflion.writes.map(([how, bytes]) => [how, [...bytes]]),
      [["save", [9]]],
    );
    assert.deepEqual(bridge.pdflion.edited, [true, false]);
    assert.deepEqual(
      bridge.calls.filter(([name]) => name.endsWith("Save")),
      [["willSave"], ["didSave"]],
    );
  });

  it("writes pdf.js's saved document when there is form data", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    await bridge.run("save");
    assert.deepEqual([...bridge.pdflion.writes[0][1]], [1, 2, 3]);
  });

  it("stays edited when the write fails", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    bridge.pdflion.answer = null;
    assert.equal(await bridge.run("save"), false);
    assert.deepEqual(bridge.pdflion.edited, [true]);
  });

  it("ignores pdf.js clearing the edited flag before main has written", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    bridge.pdflion.answer = null;
    bridge.pdflion.duringWrite = () => storage.onResetModified(); // as saveDocument() does
    await bridge.run("save");
    assert.deepEqual(bridge.pdflion.edited, [true]);
  });

  it("stays edited after changes made during the save", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    bridge.pdflion.duringWrite = () => storage.onSetModified();
    assert.equal(await bridge.run("save"), true);
    assert.equal(bridge.pdflion.edited.at(-1), true);
  });

  it("shows the new file's name after Save As", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.pdflion.answer = "/doc/t/Copy.pdf";
    assert.equal(await bridge.run("saveAs"), true);
    assert.deepEqual(
      bridge.pdflion.writes.map(([how]) => how),
      ["saveAs"],
    );
    assert.deepEqual(
      bridge.calls.find(([name]) => name === "setTitleUsingUrl"),
      ["setTitleUsingUrl", "/doc/t/Copy.pdf", "/doc/t/Copy.pdf"],
    );
  });
});

describe("bridge.js menu shortcuts", () => {
  /** @param {string} key @param {string} modifiers e.g. "meta+shift" */
  const press = (key, modifiers = "") => ({
    key,
    metaKey: modifiers.includes("meta"),
    ctrlKey: modifiers.includes("ctrl"),
    altKey: modifiers.includes("alt"),
    shiftKey: modifiers.includes("shift"),
  });

  it("keeps pdf.js from the ⌘ shortcuts it shares with the menu on macOS", () => {
    const bridge = loadBridge({ commandKey: "meta" });
    for (const key of ["o", "s", "p", "f", "+", "=", "-", "0"]) {
      assert.ok(bridge.keepsFromPdfjs(press(key, "meta")), `⌘${key}`);
    }
    assert.ok(bridge.keepsFromPdfjs(press("F", "meta+shift")), "⇧⌘F");
  });

  it("leaves pdf.js every other key on macOS", () => {
    const bridge = loadBridge({ commandKey: "meta" });
    for (const [key, modifiers] of [
      ["s", "ctrl"],
      ["s", "meta+shift"],
      ["s", "meta+alt"],
      ["c", "meta"],
      ["F4", ""],
      ["f", ""],
    ]) {
      assert.ok(!bridge.keepsFromPdfjs(press(key, modifiers)), `${modifiers}+${key}`);
    }
  });

  it("keeps pdf.js from the Ctrl shortcuts and F4 on Windows and Linux", () => {
    const bridge = loadBridge({ commandKey: "ctrl" });
    for (const key of ["o", "s", "p", "f", "+", "=", "-", "0"]) {
      assert.ok(bridge.keepsFromPdfjs(press(key, "ctrl")), `Ctrl+${key}`);
    }
    assert.ok(bridge.keepsFromPdfjs(press("F", "ctrl+shift")), "Ctrl+Shift+F");
    assert.ok(bridge.keepsFromPdfjs(press("F4")), "F4");
  });

  it("leaves pdf.js AltGr characters and other keys on Windows and Linux", () => {
    const bridge = loadBridge({ commandKey: "ctrl" });
    for (const [key, modifiers] of [
      ["s", "ctrl+alt"], // AltGr+S
      ["s", "meta"],
      ["F4", "shift"],
      ["F4", "alt"],
      ["c", "ctrl"],
    ]) {
      assert.ok(!bridge.keepsFromPdfjs(press(key, modifiers)), `${modifiers}+${key}`);
    }
  });
});

describe("bridge.js range loading", () => {
  const ETAG = '"7-1000-5"';

  /** A fetch that answers the document request and then each range request. */
  function fakeFetch({
    document = () =>
      new Response(new Uint8Array(1000), { headers: { "Content-Length": "1000", ETag: ETAG } }),
    range = () => new Response(new Uint8Array(100), { status: 206 }),
  } = {}) {
    /** @type {[string, RequestInit | undefined][]} */
    const requests = [];
    const fetch = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
      requests.push([url, init]);
      return /** @type {any} */ (init)?.headers ? range() : document();
    };
    return { fetch, requests };
  }

  it("opens /doc/ URLs through a transport that streams the file", async () => {
    const { fetch } = fakeFetch();
    const bridge = loadBridge({ fetch });
    await bridge.load();
    await bridge.app.open({ url: "/doc/t/a.pdf" });
    await settle();
    const [[name, args]] = bridge.calls;
    assert.equal(name, "open");
    assert.equal(args.url, "/doc/t/a.pdf");
    const transport = args.range;
    assert.ok(transport instanceof FakeRangeTransport);
    assert.equal(transport.length, 1000);
    assert.equal(
      transport.progressive.reduce((sum, chunk) => sum + chunk.length, 0),
      1000,
    );
    assert.ok(transport.done);
  });

  it("fetches ranges with the stream's ETag", async () => {
    const { fetch, requests } = fakeFetch();
    const bridge = loadBridge({ fetch });
    await bridge.load();
    await bridge.app.open({ url: "/doc/t/a.pdf" });
    const transport = bridge.calls[0][1].range;
    await transport.requestDataRange(100, 200);
    // Spread, since the page made the object in its own realm.
    assert.deepEqual(
      { ...requests.at(-1)?.[1]?.headers },
      { Range: "bytes=100-199", "If-Match": ETAG },
    );
    assert.equal(transport.ranges.length, 1);
    assert.equal(transport.ranges[0][0], 100);
    assert.equal(transport.ranges[0][1].length, 100);
  });

  it("leaves a refused range to the stream", async () => {
    const { fetch } = fakeFetch({ range: () => new Response(null, { status: 412 }) });
    const bridge = loadBridge({ fetch });
    await bridge.load();
    await bridge.app.open({ url: "/doc/t/a.pdf" });
    const transport = bridge.calls[0][1].range;
    await transport.requestDataRange(100, 200);
    assert.deepEqual(transport.ranges, []);
    assert.equal(bridge.calls.at(-1)?.[0], "console.warn");
  });

  it("ignores ranges that arrive after the document closed", async () => {
    const { fetch } = fakeFetch();
    const bridge = loadBridge({ fetch });
    await bridge.load();
    await bridge.app.open({ url: "/doc/t/a.pdf" });
    const transport = bridge.calls[0][1].range;
    transport.abort();
    await transport.requestDataRange(100, 200);
    assert.deepEqual(transport.ranges, []);
  });

  it("leaves other documents to pdf.js", async () => {
    const { fetch, requests } = fakeFetch();
    const bridge = loadBridge({ fetch });
    await bridge.load();
    for (const args of [
      { url: "https://example.com/doc/a.pdf" },
      { url: "/viewer/a.pdf" },
      { data: new Uint8Array(1) },
    ]) {
      await bridge.app.open(args);
      assert.equal(bridge.calls.at(-1)?.[1], args);
    }
    assert.deepEqual(requests, []);
  });

  it("finds /doc/ next to the viewer, below another path", async () => {
    const { fetch, requests } = fakeFetch();
    const bridge = loadBridge({ fetch, href: "https://app.test/PDFLion/viewer/web/viewer.html" });
    await bridge.load();
    await bridge.app.open({ url: "/PDFLion/doc/t/a.pdf" });
    assert.ok(bridge.calls.at(-1)?.[1].range instanceof FakeRangeTransport);
    assert.equal(requests.length, 1);

    const outside = { url: "/doc/t/a.pdf" };
    await bridge.app.open(outside);
    assert.equal(bridge.calls.at(-1)?.[1], outside);
    assert.equal(requests.length, 1);
  });

  it("leaves a document main can't serve to pdf.js, which reports it", async () => {
    const { fetch } = fakeFetch({ document: () => new Response("Not found", { status: 404 }) });
    const bridge = loadBridge({ fetch });
    await bridge.load();
    const args = { url: "/doc/t/gone.pdf" };
    await bridge.app.open(args);
    assert.equal(bridge.calls.at(-1)?.[1], args);
  });
});

describe("bridge.js Home", () => {
  /** Lets the thumbnail's render, PNG and bytes come through. */
  const settleThumbnail = async () => {
    for (let i = 0; i < 10; i++) await settle();
  };

  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @returns {Uint8Array[]} the thumbnails the bridge hands the host
   */
  const thumbnails = (bridge) => {
    /** @type {Uint8Array[]} */
    const sent = [];
    bridge.pdflion.setThumbnail = (/** @type {Uint8Array} */ png) => sent.push(png);
    return sent;
  };

  it("adds no Home button, since the tab strip has Home", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const [sidebar, overview] = bridge.toolbar;
    assert.equal(sidebar.id, "viewsManagerToggleButton");
    assert.equal(overview.id, "pdflionPageOverview");
  });

  it("hands over the first page as a PNG once the viewer has shown a page", async () => {
    const bridge = loadBridge();
    const sent = thumbnails(bridge);
    await bridge.load();
    bridge.openDocument();
    await settleThumbnail();
    assert.deepEqual(sent, []);

    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 3 });
    await settleThumbnail();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].length, 1000);
    // US Letter, fitting 180 × 240 CSS pixels, with its annotations as they are.
    assert.deepEqual(named(bridge.calls, "toBlob"), [["toBlob", 180, 233, "image/png"]]);
    assert.deepEqual(
      named(bridge.calls, "render").map(([name, width, mode, background]) => [
        name,
        Math.round(width),
        mode,
        background,
      ]),
      [["render", 180, 3, "white"]],
    );

    // Once per document.
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 4 });
    await settleThumbnail();
    assert.equal(sent.length, 1);
  });

  it("fits 180 × 240 CSS pixels at the screen's pixel ratio, and 512 pixels", async () => {
    for (const [ratio, size] of [
      [2, [360, 466]],
      [3, [396, 512]],
    ]) {
      const bridge = loadBridge();
      bridge.page.devicePixelRatio = ratio;
      thumbnails(bridge);
      await bridge.load();
      bridge.openDocument();
      bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
      await settleThumbnail();
      const made = named(bridge.calls, "toBlob");
      assert.deepEqual(made, [["toBlob", ...size, "image/png"]], `${ratio}x`);
    }
  });

  it("renders smaller until the PNG is small enough to keep", async () => {
    const bridge = loadBridge();
    const sent = thumbnails(bridge);
    bridge.canvas.bytes = (width) => (width > 130 ? 300 * 1024 : 2000);
    await bridge.load();
    bridge.openDocument();
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
    await settleThumbnail();
    assert.deepEqual(
      named(bridge.calls, "toBlob").map(([, width]) => width),
      [180, 126],
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0].length, 2000);
  });

  it("gives up after three tries at a PNG too large to keep", async () => {
    const bridge = loadBridge();
    const sent = thumbnails(bridge);
    bridge.canvas.bytes = () => 300 * 1024;
    await bridge.load();
    bridge.openDocument();
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
    await settleThumbnail();
    assert.equal(named(bridge.calls, "toBlob").length, 3);
    assert.deepEqual(sent, []);
  });

  it("hands over a thumbnail after each save, and none for a page change", async () => {
    const bridge = loadBridge();
    const sent = thumbnails(bridge);
    await bridge.load();
    const storage = bridge.openDocument();
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
    await settleThumbnail();
    assert.equal(sent.length, 1);

    storage.onSetModified();
    assert.equal(await bridge.run("save"), true);
    await settleThumbnail();
    assert.equal(sent.length, 2);

    // Inserting a page reopens the document, which isn't saved yet.
    await bridge.run("insertBlankPage");
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
    await settleThumbnail();
    assert.equal(sent.length, 2);
  });

  it("hands over nothing to a host without thumbnails", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.app.eventBus.dispatch("pagerendered", { pageNumber: 1 });
    await settleThumbnail();
    assert.deepEqual(named(bridge.calls, "render"), []);
  });
});

/** The backgrounds Insert Page's menus list, with their labels. */
const BACKGROUND_LABELS = [
  ["blank", "Blank"],
  ["lined", "Lined (5\u00a0mm)"],
  ["grid", "Grid (5\u00a0mm)"],
  ["dotted", "Dotted (5\u00a0mm)"],
  ["fine-dotted", "Dotted (1\u00a0mm)"],
  ["isometric", "Isometric"],
];

/** The commands of Edit > Insert Page, by background. */
const INSERT_COMMANDS = {
  blank: "insertBlankPage",
  lined: "insertLinedPage",
  grid: "insertGridPage",
  dotted: "insertDottedPage",
  "fine-dotted": "insertFineDottedPage",
  isometric: "insertIsometricPage",
};

describe("bridge.js Insert Page", () => {
  it("adds a toolbar button with a menu of the backgrounds, enabled once a document that can change has loaded", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const container = bridge.toolbar.find((element) => element.id === "pdflionInsertPage");
    assert.ok(container);
    assert.equal(bridge.toolbar.indexOf(container), bridge.toolbar.length - 2, "before the separator");
    assert.equal(container.className, "toolbarButtonWithContainer");
    const [button, menu] = container.children;
    assert.equal(button.id, "pdflionInsertPageButton");
    assert.equal(button.className, "toolbarButton");
    assert.equal(button.title, "Insert Page");
    assert.equal(button.attributes["aria-haspopup"], "true");
    assert.equal(button.attributes["aria-controls"], "pdflionInsertPageMenu");
    assert.equal(menu.id, "pdflionInsertPageMenu");
    const items = menu.children[0].children;
    assert.deepEqual(
      items.map((item) => [item.id, item.attributes["data-background"], item.children[0].textContent]),
      BACKGROUND_LABELS.map(([background, label]) => [
        `pdflionInsertPage-${background}`,
        background,
        label,
      ]),
    );
    for (const item of items) {
      assert.equal(item.className, "toolbarButton labeled pdflionBackgroundItem");
      assert.equal(item.attributes.role, "menuitem");
    }
    assert.equal(button.disabled, true);
    bridge.openDocument();
    await settle();
    assert.equal(button.disabled, false);

    button.listeners.click();
    assert.equal(button.attributes["aria-expanded"], "true");
    assert.equal(menu.classes.has("hidden"), false);
    // Choosing one closes the menu first, then inserts the page.
    menu.listeners.click();
    items[1].listeners.click();
    assert.equal(button.attributes["aria-expanded"], "false");
    for (let turn = 0; turn < 10; turn++) await settle();
    assert.equal(named(bridge.calls, "PDFLib.insertPage").length, 1);
    const [[, index, { flate }]] = named(bridge.calls, "PDFLib.addContentStream");
    assert.equal(index, 1);
    assert.equal(flate, bridge.page.PDFLionBackgrounds.contentStream("lined", 612, 792));
  });

  it("keeps the button disabled for a locked document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { EncryptFilterName: "Standard" } });
    await settle();
    const container = bridge.toolbar.find((element) => element.id === "pdflionInsertPage");
    assert.equal(container.children[0].disabled, true);
  });

  it("lists the backgrounds backgrounds.js draws", () => {
    const bridge = loadBridge();
    assert.deepEqual(
      [...bridge.page.PDFLionBackgrounds.BACKGROUNDS],
      BACKGROUND_LABELS.map(([background]) => background),
    );
  });

  for (const [background, command] of Object.entries(INSERT_COMMANDS)) {
    it(`inserts a page on ${background} for ${command}`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument();
      assert.equal(await bridge.run(command), true);
      assert.deepEqual(named(bridge.calls, "PDFLib.insertPage"), [["PDFLib.insertPage", 1, [612, 792]]]);
      const streams = named(bridge.calls, "PDFLib.addContentStream");
      if (background === "blank") {
        assert.deepEqual(streams, []);
      } else {
        const content = bridge.page.PDFLionBackgrounds.contentStream(background, 612, 792);
        assert.ok(content.length > 0);
        assert.deepEqual(streams, [["PDFLib.addContentStream", 1, { flate: content }]]);
      }
    });
  }

  it("draws the background at the size of a page shown on its side", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.app.pdfViewer.pages = [{ view: [0, 0, 612, 792], rotate: 90 }];
    assert.equal(await bridge.run("insertGridPage"), true);
    const [[, , { flate }]] = named(bridge.calls, "PDFLib.addContentStream");
    assert.equal(flate, bridge.page.PDFLionBackgrounds.contentStream("grid", 792, 612));
  });

  it("does without a toolbar", async () => {
    const bridge = loadBridge({ toolbar: false });
    await bridge.load();
    bridge.openDocument();
    assert.equal(await bridge.run("insertBlankPage"), true);
  });

  it("inserts a page of the current page's size after it, as an increment, and shows it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    assert.equal(await bridge.run("insertBlankPage"), true);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), [
      ["PDFLib.load", [9], { forIncrementalUpdate: true, updateMetadata: false }],
    ]);
    assert.deepEqual(named(bridge.calls, "PDFLib.insertPage"), [["PDFLib.insertPage", 1, [612, 792]]]);
    const [[, args]] = named(bridge.calls, "open");
    assert.deepEqual([...args.data], [9, 0xff]);
    assert.equal(args.filename, "a.pdf");
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=auto");
    // It keeps its URL, which save() compares against.
    assert.equal(bridge.app.url, "/doc/t/a.pdf");
    assert.deepEqual(bridge.pdflion.edited, [true]);
    assert.deepEqual(bridge.pdflion.dialogs, []);
    // Shown at initialBookmark, not where pdf.js's history left the document.
    assert.deepEqual(named(bridge.calls, "options.set"), [
      ["options.set", "viewOnLoad", 1],
      ["options.set", "viewOnLoad", 0],
    ]);
  });

  it("inserts after the current page", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.app.pdfViewer.pages = [
      { view: [0, 0, 612, 792], rotate: 0 },
      { view: [10, 20, 310, 420], rotate: 0 },
      { view: [0, 0, 612, 792], rotate: 0 },
    ];
    bridge.app.page = 2;
    await bridge.run("insertBlankPage");
    assert.deepEqual(named(bridge.calls, "PDFLib.insertPage"), [["PDFLib.insertPage", 2, [300, 400]]]);
    assert.equal(bridge.app.initialBookmark, "page=3&zoom=auto");
  });

  for (const rotate of [90, 270, -90]) {
    it(`gives the new page the size of a page shown on its side by /Rotate ${rotate}`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument();
      bridge.app.pdfViewer.pages = [{ view: [0, 0, 612, 792], rotate }];
      await bridge.run("insertBlankPage");
      assert.deepEqual(named(bridge.calls, "PDFLib.insertPage")[0][2], [792, 612]);
    });
  }

  it("keeps the zoom, rotation, scroll and spread modes, and the sidebar", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    Object.assign(bridge.app.pdfViewer, {
      currentScaleValue: "1.5",
      pagesRotation: 90,
      scrollMode: 3,
      spreadMode: 1,
    });
    bridge.app.viewsManager.visibleView = 1;
    await bridge.run("insertBlankPage");
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=150");
    assert.equal(bridge.app.initialRotation, 90);
    assert.equal(bridge.app.pdfViewer.scrollMode, 3);
    assert.equal(bridge.app.pdfViewer.spreadMode, 1);
    assert.deepEqual(named(bridge.calls, "viewsManager.switchView"), [["viewsManager.switchView", 1, true]]);

    bridge.app.viewsManager.visibleView = 0;
    bridge.app.pdfViewer.currentScaleValue = "page-fit";
    await bridge.run("insertBlankPage");
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=page-fit");
    assert.equal(named(bridge.calls, "viewsManager.close").length, 1);
  });

  it("stays edited until saved, and then saves the changed document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    await bridge.run("insertBlankPage");
    assert.equal(bridge.pdflion.edited.at(-1), true);
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual([...bridge.pdflion.writes[0][1]], [9, 0xff]);
    assert.equal(bridge.pdflion.edited.at(-1), false);
  });

  it("keeps typed form values, by changing the bytes Save would write", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    await bridge.run("insertBlankPage");
    assert.deepEqual(named(bridge.calls, "PDFLib.load")[0][1], [1, 2, 3]);
    assert.deepEqual(bridge.pdflion.edited, [true, true]);
  });

  it("changes nothing, and says so, when the library can't read the document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.pdfLib.failure = new Error("Page dictionary kid reference points to wrong type");
    assert.equal(await bridge.run("insertBlankPage"), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["failed", undefined]]);
    assert.deepEqual(named(bridge.calls, "open"), []);
    assert.deepEqual(bridge.pdflion.edited, []);
  });

  for (const [what, failure] of [
    ["open the result", "failNextOpen"],
    ["read the result's pages", "failNextPages"],
  ]) {
    it(`goes back to the document as it was when pdf.js can't ${what}`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument();
      bridge.app[failure] = true;
      assert.equal(await bridge.run("insertBlankPage"), false);
      assert.deepEqual(
        named(bridge.calls, "open").map(([, args]) => [...args.data]),
        [[9, 0xff], [9]],
      );
      assert.deepEqual(bridge.pdflion.dialogs, [["failed", undefined]]);
      assert.deepEqual(bridge.pdflion.edited, [false]);
      assert.equal(bridge.app.url, "/doc/t/a.pdf");
      // Nothing is left running.
      assert.equal(await bridge.run("insertBlankPage"), true);
    });
  }

  for (const [description, options, reason] of [
    ["with a password", { info: { EncryptFilterName: "Standard" } }, "locked-encrypted"],
    ["that are pure XFA forms", { isPureXfa: true }, "locked-xfa"],
  ]) {
    it(`refuses documents ${description}, saying why`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument(/** @type {any} */ (options));
      assert.equal(await bridge.run("insertBlankPage"), false);
      assert.deepEqual(bridge.pdflion.dialogs, [[reason, undefined]]);
      assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
    });
  }

  it("asks once before changing a signed document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { IsSignaturesPresent: true } });
    bridge.pdflion.dialogAnswer = false;
    assert.equal(await bridge.run("insertBlankPage"), false);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);

    bridge.pdflion.dialogAnswer = true;
    assert.equal(await bridge.run("insertBlankPage"), true);
    // The answer outlives the reopened document.
    bridge.app.pdfDocument.getMetadata = async () => ({ info: { IsSignaturesPresent: true } });
    assert.equal(await bridge.run("insertBlankPage"), true);
    assert.deepEqual(bridge.pdflion.dialogs, [
      ["signed", undefined],
      ["signed", undefined],
    ]);
  });

  it("runs one page change or save at a time", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument();
    const inserting = bridge.run("insertBlankPage");
    storage.onSetModified();
    assert.equal(await bridge.run("save"), false);
    assert.equal(await inserting, true);

    storage.onSetModified();
    /** @type {Promise<unknown> | undefined} */
    let insertDuringSave;
    bridge.pdflion.duringWrite = () => {
      insertDuringSave = bridge.run("insertBlankPage");
    };
    await bridge.run("save");
    assert.equal(await insertDuringSave, false);
  });

  it("loads @cantoo/pdf-lib from /lib/ once", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    await bridge.run("insertBlankPage");
    await bridge.run("insertBlankPage");
    assert.deepEqual(named(bridge.calls, "script"), [
      ["script", "https://app.test/lib/pdf-lib.min.js"],
    ]);
  });

  it("loads @cantoo/pdf-lib from /lib/ next to the viewer, below another path", async () => {
    const bridge = loadBridge({ href: "https://app.test/PDFLion/viewer/web/viewer.html?file=x" });
    await bridge.load();
    bridge.openDocument();
    await bridge.run("insertBlankPage");
    assert.deepEqual(named(bridge.calls, "script"), [
      ["script", "https://app.test/PDFLion/lib/pdf-lib.min.js"],
    ]);
  });
});

describe("bridge.js page overview", () => {
  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @returns {number} how often the views manager said it resized, as pdf.js
   *   needs to work out where the thumbnails are
   */
  const relayouts = (bridge) =>
    bridge.app.eventBus.dispatched.filter(
      ([name, data]) => name === "resize" && data.source === bridge.app.viewsManager,
    ).length;

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const isOpen = (bridge) => bridge.outerContainer.classes.has("pdflionPageOverview");

  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @returns {[boolean, string]} whether pdf.js's sidebar button shows on, by
   *   its class and by its `aria-expanded`
   */
  const sidebarShown = (bridge) => {
    const [button] = bridge.toolbar;
    return [button.classes.has("toggled"), button.attributes["aria-expanded"]];
  };

  it("adds a toolbar button right of the sidebar's, and page tools to the views manager", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const [sidebar, button] = bridge.toolbar;
    assert.equal(sidebar.id, "viewsManagerToggleButton");
    assert.equal(button.id, "pdflionPageOverview");
    assert.equal(button.className, "toolbarButton");
    assert.equal(button.title, "Page Overview");
    assert.equal(button.attributes["aria-pressed"], "false");

    const [tools, addFile] = bridge.header;
    assert.equal(tools.id, "pdflionPageTools");
    assert.equal(addFile.id, "viewsManagerAddFileButton");
    assert.deepEqual(
      tools.children.map(({ id, title, disabled }) => [id, title, disabled]),
      [
        ["pdflionRotatePagesLeft", "Rotate Pages Left", true],
        ["pdflionRotatePagesRight", "Rotate Pages Right", true],
        ["pdflionOverviewInsertPage", undefined, undefined],
        ["pdflionSelectPages", "Select", undefined],
      ],
    );
    const [insert, menu] = tools.children[2].children;
    assert.equal(tools.children[2].className, "toolbarButtonWithContainer");
    assert.deepEqual([insert.id, insert.title, insert.disabled], ["pdflionOverviewInsertPageButton", "Insert Page", true]);
    assert.deepEqual(
      menu.children[0].children.map((item) => item.attributes["data-background"]),
      BACKGROUND_LABELS.map(([background]) => background),
    );
    const buttons = [tools.children[0], tools.children[1], insert];
    for (const button of buttons) {
      assert.equal(button.className, "toolbarButton viewsManagerButton");
    }
    bridge.openDocument();
    await settle();
    for (const button of buttons) assert.equal(button.disabled, false, button.id);
  });

  for (const [before, description] of [
    [0, "closed"],
    [1, "on the thumbnails"],
    [2, "on the outline"],
  ]) {
    it(`opens on the thumbnails, and leaves the sidebar ${description} as it was`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument();
      const { viewsManager } = bridge.app;
      viewsManager.visibleView = before;
      const button = bridge.toolbar[1];

      assert.equal(bridge.run("pageOverview"), true);
      assert.ok(isOpen(bridge));
      assert.equal(viewsManager.visibleView, 1);
      assert.deepEqual(named(bridge.calls, "viewsManager.switchView")[0], ["viewsManager.switchView", 1, true]);
      assert.ok(button.classes.has("toggled"));
      assert.equal(button.attributes["aria-pressed"], "true");
      assert.deepEqual(sidebarShown(bridge), [false, "false"], "only the overview's button is on");
      assert.equal(relayouts(bridge), 1);
      // So that the arrow keys go from page to page.
      assert.equal(named(bridge.calls, "thumbnail.focus").length, 1);

      assert.equal(bridge.run("pageOverview"), false);
      assert.ok(!isOpen(bridge));
      assert.equal(viewsManager.visibleView, before);
      assert.ok(!button.classes.has("toggled"));
      assert.equal(button.attributes["aria-pressed"], "false");
      assert.deepEqual(sidebarShown(bridge), [before !== 0, String(before !== 0)]);
      // Laid out again in the sidebar, before it closes or switches views.
      assert.equal(relayouts(bridge), 2);
    });
  }

  it("opens and closes with its toolbar button", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const button = bridge.toolbar[1];
    button.listeners.click();
    assert.ok(isOpen(bridge));
    button.listeners.click();
    assert.ok(!isOpen(bridge));
  });

  it("keeps the document where it was while it's open", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { viewsManager } = bridge.app;
    viewsManager.onResizing(250);
    bridge.run("pageOverview");
    viewsManager.onResizing(1200);
    bridge.run("pageOverview");
    viewsManager.onResizing(250);
    assert.deepEqual(named(bridge.calls, "viewsManager.onResizing"), [
      ["viewsManager.onResizing", 250],
      ["viewsManager.onResizing", 250],
    ]);
  });

  it("closes with Esc, unless pdf.js used it, or it cancels a drag of pages", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.run("pageOverview");
    bridge.fire("keydown", { key: "Escape", defaultPrevented: true });
    assert.ok(isOpen(bridge), "pdf.js closed something with it");
    bridge.page.document.dragging = true;
    bridge.fire("keydown", { key: "Escape" });
    assert.ok(isOpen(bridge), "pdf.js cancelled the drag with it");
    bridge.page.document.dragging = false;
    bridge.fire("keydown", { key: "Enter" });
    assert.ok(isOpen(bridge));
    bridge.fire("keydown", { key: "Escape" });
    assert.ok(!isOpen(bridge));
  });

  it("opens a page with a click where pages can't be selected, once pdf.js went to it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.run("pageOverview");
    await click(bridge, beside());
    assert.ok(isOpen(bridge));
    await click(bridge, thumbnail(2));
    assert.ok(!isOpen(bridge));
    // Closed, a click on a thumbnail in the sidebar leaves it open.
    bridge.app.viewsManager.visibleView = 1;
    await click(bridge, thumbnail(2));
    assert.equal(bridge.app.viewsManager.visibleView, 1);
  });

  it("gives the focus to the document when it closes with the focus inside", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.run("pageOverview");
    bridge.run("pageOverview");
    assert.deepEqual(named(bridge.calls, "pdfViewer.focus"), []);

    bridge.run("pageOverview");
    bridge.page.document.activeElement = bridge.viewsManagerElement.inside;
    bridge.fire("keydown", { key: "Escape" });
    assert.equal(named(bridge.calls, "pdfViewer.focus").length, 1);
  });

  it("closes when pdf.js closes the views manager", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.run("pageOverview");
    bridge.app.viewsManager.close();
    assert.ok(!isOpen(bridge));
    assert.ok(!bridge.toolbar[1].classes.has("toggled"));
    // The next toggle opens it again.
    assert.equal(bridge.run("pageOverview"), true);
  });

  it("shows the sidebar instead when the sidebar is toggled while it's open", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { viewsManager } = bridge.app;
    const toggleButton = element("#viewsManagerToggleButton");

    // pdf.js's sidebar button, whose own listener mustn't toggle it as well.
    bridge.run("pageOverview");
    assert.ok(bridge.fire("click", { target: toggleButton }).stopped);
    assert.ok(!isOpen(bridge));
    assert.equal(viewsManager.visibleView, 1, "the thumbnails, in the sidebar");
    assert.deepEqual(sidebarShown(bridge), [true, "true"]);

    // View > Toggle Sidebar, and F4 in pdf.js, which call toggle(), with the
    // outline in the sidebar before.
    viewsManager.switchView(2);
    bridge.run("pageOverview");
    bridge.run("toggleSidebar");
    assert.ok(!isOpen(bridge));
    assert.equal(viewsManager.visibleView, 2);
    assert.deepEqual(sidebarShown(bridge), [true, "true"]);

    // Without the overview, as pdf.js toggles it.
    bridge.run("toggleSidebar");
    assert.equal(viewsManager.visibleView, 0);
    assert.ok(!bridge.fire("click", { target: toggleButton }).stopped);
  });

  it("keeps pdf.js's sidebar button off while reopen() shows a changed document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    const { app } = bridge;
    app.pdfViewer.pages = Array(3).fill({ view: [0, 0, 612, 792], rotate: 0 });
    // Say pdf.js closes the views manager as it loads it: reopen() opens it again.
    const { open } = app;
    app.open = async (/** @type {any} */ args) => {
      if (args?.data) app.viewsManager.close();
      return open(args);
    };
    bridge.run("pageOverview");
    await bridge.run("insertBlankPage");
    await settle();
    assert.equal(named(bridge.calls, "PDFLib.insertPage").length, 1);
    assert.ok(isOpen(bridge));
    assert.equal(app.viewsManager.visibleView, 1);
    assert.deepEqual(sidebarShown(bridge), [false, "false"]);
  });

  it("lays the thumbnails out again when the window resizes while it's open", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.fire("resize");
    assert.equal(relayouts(bridge), 0);
    bridge.run("pageOverview");
    bridge.fire("resize");
    assert.equal(relayouts(bridge), 2);
  });

  it("stays open while a page change reopens the document", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.run("pageOverview");
    // pdf.js opens the views manager on the document's page mode, such as its outline.
    const { open } = bridge.app;
    bridge.app.open = async (args) => {
      await open(args);
      bridge.app.viewsManager.switchView(2, true);
    };
    const before = relayouts(bridge);
    assert.equal(await bridge.run("insertBlankPage"), true);
    assert.ok(isOpen(bridge));
    assert.equal(bridge.app.viewsManager.visibleView, 1);
    // The new document's thumbnails are laid out.
    assert.equal(relayouts(bridge), before + 1);
  });

  it("inserts a blank page after the last checked page", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    bridge.app.pdfViewer.pages = [
      { view: [0, 0, 612, 792], rotate: 0 },
      { view: [0, 0, 612, 792], rotate: 0 },
      { view: [0, 0, 300, 400], rotate: 0 },
    ];
    bridge.page.document.checkedPages = [1, 3];
    bridge.run("pageOverview");
    // The first of Insert Page's menu, Blank.
    const [, menu] = bridge.header[0].children[2].children;
    await menu.children[0].children[0].listeners.click();
    assert.deepEqual(named(bridge.calls, "PDFLib.insertPage"), [["PDFLib.insertPage", 3, [300, 400]]]);
    assert.equal(bridge.app.initialBookmark, "page=4&zoom=auto");
  });

  it("inserts after the current page with no page checked, or outside the overview", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    bridge.app.pdfViewer.pages = Array(3).fill({ view: [0, 0, 612, 792], rotate: 0 });
    bridge.app.page = 2;
    bridge.run("pageOverview");
    await bridge.run("insertBlankPage");
    bridge.run("pageOverview");
    bridge.page.document.checkedPages = [3];
    bridge.app.page = 2;
    await bridge.run("insertBlankPage");
    assert.deepEqual(
      named(bridge.calls, "PDFLib.insertPage").map(([, index]) => index),
      [2, 2],
    );
  });
});

describe("bridge.js thumbnails' selection", () => {
  /**
   * @param {object} [options] loadBridge()'s
   * @returns {Promise<any>} a bridge with a document of 4 pages, whose
   *   thumbnails show in the sidebar
   */
  const withThumbnails = async (options) => {
    const bridge = loadBridge(options);
    await bridge.load();
    bridge.openDocument({ numPages: 4 });
    await settle();
    bridge.page.document.thumbnailCount = 4;
    bridge.app.viewsManager.visibleView = 1;
    return bridge;
  };

  /** @param {any} bridge @returns {number[]} */
  const selected = (bridge) => [...bridge.page.document.checkedPages].sort((a, b) => a - b);

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const isOpen = (bridge) => bridge.outerContainer.classes.has("pdflionPageOverview");

  it("selects a page alone with a click in the sidebar, and lets pdf.js go to it", async () => {
    const bridge = await withThumbnails();
    bridge.page.document.checkedPages = [1, 3];
    const event = await click(bridge, thumbnail(2));
    assert.deepEqual(selected(bridge), [2]);
    assert.equal(event.stopped, false, "pdf.js goes to the page");
  });

  it("selects a page as a mouse presses it, unless it's selected, so that a drag moves it", async () => {
    const bridge = await withThumbnails();
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("pointerdown", thumbnail(3)));
    assert.deepEqual(selected(bridge), [3]);
    bridge.page.document.checkedPages = [2, 3];
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("pointerdown", thumbnail(3)));
    assert.deepEqual(selected(bridge), [2, 3], "a drag moves the selection");
    // A finger may scroll instead.
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("pointerdown", thumbnail(1), { pointerType: "touch" }));
    assert.deepEqual(selected(bridge), [2, 3]);
  });

  it("adds or takes out a page with ⌘, and selects a range with ⇧", async () => {
    const bridge = await withThumbnails();
    await click(bridge, thumbnail(1));
    const added = await click(bridge, thumbnail(3), { metaKey: true });
    assert.deepEqual(selected(bridge), [1, 3]);
    assert.equal(added.stopped, true, "pdf.js doesn't go to the page");
    await click(bridge, thumbnail(1), { metaKey: true });
    assert.deepEqual(selected(bridge), [3]);
    // From the page clicked last.
    await click(bridge, thumbnail(4), { shiftKey: true });
    assert.deepEqual(selected(bridge), [1, 2, 3, 4]);
  });

  it("takes Ctrl rather than ⌘ where shortcuts use it", async () => {
    const bridge = await withThumbnails({ commandKey: "ctrl" });
    await click(bridge, thumbnail(1));
    await click(bridge, thumbnail(2), { ctrlKey: true });
    assert.deepEqual(selected(bridge), [1, 2]);
  });

  it("clears the selection with a click beside the pages, or Esc in the thumbnails", async () => {
    const bridge = await withThumbnails();
    bridge.page.document.checkedPages = [1, 2];
    await click(bridge, beside());
    assert.deepEqual(selected(bridge), []);
    bridge.page.document.checkedPages = [4];
    bridge.page.document.activeElement = bridge.viewsManagerElement.inside;
    assert.ok(bridge.fire("keydown", { key: "Escape" }).prevented);
    assert.deepEqual(selected(bridge), []);
  });

  it("selects every page with ⌘A while the thumbnails have the focus", async () => {
    const bridge = await withThumbnails();
    const outside = bridge.fire("keydown", { key: "a", metaKey: true });
    assert.equal(outside.prevented, false);
    assert.deepEqual(selected(bridge), []);
    bridge.page.document.activeElement = bridge.viewsManagerElement.inside;
    assert.ok(bridge.fire("keydown", { key: "a", metaKey: true }).prevented);
    assert.deepEqual(selected(bridge), [1, 2, 3, 4]);
  });

  it("only selects with a click in the overview, and opens the page with a double click", async () => {
    const bridge = await withThumbnails();
    bridge.run("pageOverview");
    const first = await click(bridge, thumbnail(3), { timeStamp: 1000 });
    assert.equal(first.stopped, true, "pdf.js doesn't go to the page");
    assert.deepEqual(selected(bridge), [3]);
    assert.ok(isOpen(bridge));
    await click(bridge, thumbnail(3), { timeStamp: 2000 });
    assert.ok(isOpen(bridge), "too late for a double click");
    await click(bridge, thumbnail(3), { timeStamp: 2300 });
    assert.ok(!isOpen(bridge));
    assert.equal(bridge.app.page, 3);
  });

  it("toggles pages with taps in Select mode, until Done", async () => {
    const bridge = await withThumbnails();
    const button = bridge.header[0].children.find((/** @type {any} */ child) => child.id === "pdflionSelectPages");
    button.listeners.click();
    assert.ok(bridge.outerContainer.classes.has("pdflionSelectingPages"));
    assert.equal(button.children[0].textContent, "Done");
    await click(bridge, thumbnail(1), { pointerType: "touch" });
    await click(bridge, thumbnail(4), { pointerType: "touch" });
    assert.deepEqual(selected(bridge), [1, 4]);
    await click(bridge, thumbnail(1), { pointerType: "touch" });
    assert.deepEqual(selected(bridge), [4]);
    button.listeners.click();
    assert.ok(!bridge.outerContainer.classes.has("pdflionSelectingPages"));
    assert.equal(button.children[0].textContent, "Select");
  });

  it("leaves the selection to pdf.js while it waits to paste pages", async () => {
    const bridge = await withThumbnails();
    bridge.page.document.checkedPages = [];
    bridge.page.document.pasting = true;
    const event = await click(bridge, thumbnail(2));
    assert.deepEqual(selected(bridge), []);
    assert.equal(event.stopped, false);
  });

  it("asks the host for the thumbnails' menu, selecting the page pressed alone first", async () => {
    const bridge = await withThumbnails();
    bridge.page.document.checkedPages = [1];
    /** @type {any[]} */
    const asked = [];
    /** @type {(choice: string | null) => void} */
    let answer = () => {};
    bridge.pdflion.showThumbnailMenu = (/** @type {any} */ options) => {
      asked.push({ ...options });
      return new Promise((resolve) => (answer = resolve));
    };
    const event = thumbnailEvent("contextmenu", thumbnail(3), { button: 2 });
    bridge.thumbnailsView.dispatchEvent(event);
    assert.ok(event.prevented);
    assert.deepEqual(selected(bridge), [3]);
    assert.deepEqual(asked, [
      { selected: true, deletable: true, pasting: false, changeable: true, selectMode: false },
    ]);
    const deleteItem = element();
    bridge.page.document.elements["#viewsManagerStatusActionDelete"] = deleteItem;
    answer("delete");
    await settle();
    assert.equal(deleteItem.clicks, 1);

    // A long press, which the bridge dispatches itself, offers Select Pages.
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("contextmenu", thumbnail(3), { isTrusted: false }));
    assert.equal(asked[1].selectMode, true);
    answer("select-pages");
    await settle();
    assert.ok(bridge.outerContainer.classes.has("pdflionSelectingPages"));

    // A page pressed in Select mode joins the selection.
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("contextmenu", thumbnail(1), { isTrusted: false }));
    assert.deepEqual(selected(bridge), [1, 3]);
    assert.equal(asked[2].selectMode, false);
    answer("select-all");
    await settle();
    assert.deepEqual(selected(bridge), [1, 2, 3, 4]);
    assert.equal(asked[2].deletable, true);
  });

  it("pastes before or after the page pressed through pdf.js's paste buttons", async () => {
    const bridge = await withThumbnails();
    bridge.page.document.pasting = true;
    /** @type {(choice: string | null) => void} */
    let answer = () => {};
    /** @type {any[]} */
    const asked = [];
    bridge.pdflion.showThumbnailMenu = (/** @type {any} */ options) => {
      asked.push({ ...options });
      return new Promise((resolve) => (answer = resolve));
    };
    const first = element();
    const afterTwo = element();
    const { elements } = bridge.page.document;
    elements['#thumbnailsView > .thumbnail[page-number="1"] > .thumbnailPasteButton:first-child'] = first;
    elements['#thumbnailsView > .thumbnail[page-number="2"] > .thumbnailImageContainer + .thumbnailPasteButton'] =
      afterTwo;
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("contextmenu", thumbnail(1)));
    assert.equal(asked[0].pasting, true);
    assert.equal(asked[0].selected, false, "pasting leaves the selection alone");
    answer("paste-before");
    await settle();
    assert.equal(first.clicks, 1);
    bridge.thumbnailsView.dispatchEvent(thumbnailEvent("contextmenu", thumbnail(2)));
    answer("paste-after");
    await settle();
    assert.equal(afterTwo.clicks, 1);
  });
});

describe("bridge.js text recognition", () => {
  /**
   * @param {string} text
   * @param {number[]} box x0, y0, x1, y1 in the image's pixels
   * @param {number} [confidence]
   */
  const word = (text, [x0, y0, x1, y1], confidence = 90) => ({ text, confidence, bbox: { x0, y0, x1, y1 } });

  /**
   * @param {any[]} words
   * @returns {any[]} Tesseract's blocks of one line of them
   */
  const lineOf = (words) => {
    const x0 = Math.min(...words.map((w) => w.bbox.x0));
    const x1 = Math.max(...words.map((w) => w.bbox.x1));
    const y0 = Math.min(...words.map((w) => w.bbox.y0));
    const y1 = Math.max(...words.map((w) => w.bbox.y1));
    const bbox = { x0, y0, x1, y1 };
    return [{ paragraphs: [{ lines: [{ words, bbox, baseline: { x0, y0: y1 - 10, x1, y1: y1 - 10 } }] }] }];
  };

  it("recognises the pages without text, and adds theirs as invisible text in an increment", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3, pageTexts: ["Typed", "", "  "] });
    bridge.tesseract.results = [
      lineOf([word("Hello", [100, 100, 300, 150]), word("Welt", [340, 100, 500, 150])]),
      lineOf([word("~", [100, 100, 120, 150], 10)]),
    ];
    assert.equal(await bridge.run("recognizeText"), true);
    // Its own copies of Tesseract.js's files, in the user's language.
    assert.deepEqual(named(bridge.calls, "Tesseract.createWorker"), [
      [
        "Tesseract.createWorker",
        "eng",
        1,
        {
          workerPath: "https://app.test/ocr/worker.min.js",
          corePath: "https://app.test/ocr/tesseract-core-simd-lstm.wasm.js",
          langPath: "https://app.test/ocr/",
          workerBlobURL: false,
          cacheMethod: "none",
          gzip: true,
        },
      ],
    ]);
    // Pages 2 and 3, at 300 dpi.
    assert.deepEqual(named(bridge.calls, "Tesseract.recognize"), [
      ["Tesseract.recognize", 2550, 3300, { text: false, blocks: true }],
      ["Tesseract.recognize", 2550, 3300, { text: false, blocks: true }],
    ]);
    assert.deepEqual(
      named(bridge.calls, "render").map(([, width, annotationMode, background]) => [width, annotationMode, background]),
      [
        [2550, 0, "white"],
        [2550, 0, "white"],
      ],
    );
    assert.deepEqual(named(bridge.calls, "Tesseract.terminate"), [["Tesseract.terminate"]]);
    // Page 3's word was too unsure to keep, so only page 2 gets text.
    assert.deepEqual(named(bridge.calls, "PDFLib.newFontDictionary"), [
      ["PDFLib.newFontDictionary", 1, "PLOCR", "HelveticaRef"],
    ]);
    const [[, index, { flate }]] = named(bridge.calls, "PDFLib.addContentStream");
    assert.equal(index, 1);
    assert.match(flate, /^q\nBT\n3 Tr\n\/PLOCR-1 1 Tf\n/);
    assert.match(flate, /Tm <Hello > Tj\n.* Tm <Welt> Tj\nET\nQ\n$/);
    const [[, args]] = named(bridge.calls, "open");
    assert.deepEqual([...args.data], [9, 0xff]);
    assert.deepEqual(bridge.pdflion.dialogs, []);
    // The bar showed, and went.
    assert.equal(bridge.outerContainer.children.some((/** @type {any} */ child) => child.id === "pdflionRecognition"), false);
  });

  it("reads Automatic in the user's first two languages it has, and English", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.page.navigator = { languages: ["de-CH", "en-GB", "ja", "nb", "fr"] };
    bridge.tesseract.results = [lineOf([word("Hallo", [100, 100, 300, 150])])];
    assert.equal(await bridge.run("recognizeText"), true);
    assert.equal(named(bridge.calls, "Tesseract.createWorker")[0][1], "deu+nor+eng");
  });

  it("reads in the language chosen alone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.tesseract.results = [lineOf([word("Ciao", [100, 100, 300, 150])])];
    assert.equal(await bridge.run("recognizeText_ita"), true);
    assert.equal(named(bridge.calls, "Tesseract.createWorker")[0][1], "ita");
  });

  it("knows each language src/shared/ocr.js lists, as menu.js names its commands", async () => {
    const shared = fs.readFileSync(path.join(SRC, "shared", "ocr.js"), "utf8");
    const codes = [...shared.matchAll(/\{ code: "(\w+)", tags: \[([^\]]*)\] \}/g)];
    assert.equal(codes.length, 14);
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ pageTexts: ["Text"] });
    for (const [, code] of codes) {
      assert.equal(await bridge.run(`recognizeText_${code}`), false, code);
    }
    assert.equal(bridge.pdflion.dialogs.length, 14);
    assert.match(BRIDGE, new RegExp(codes.map(([, code, tags]) => `\\["${code}", \\[${tags}\\]\\]`).join(",\\s*")));
  });

  it("recognises only the pages selected in the thumbnails", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    bridge.page.document.checkedPages = [3];
    // Only while the thumbnails show them.
    bridge.app.viewsManager.visibleView = 1;
    bridge.tesseract.results = [lineOf([word("Drei", [100, 100, 300, 150])])];
    assert.equal(await bridge.run("recognizeText"), true);
    assert.equal(named(bridge.calls, "Tesseract.recognize").length, 1);
    assert.deepEqual(
      named(bridge.calls, "PDFLib.addContentStream").map(([, index]) => index),
      [2],
    );
  });

  it("says so, and changes nothing, when every page has text", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2, pageTexts: ["One", "Two"] });
    assert.equal(await bridge.run("recognizeText"), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["ocr-has-text", undefined]]);
    assert.deepEqual(named(bridge.calls, "Tesseract.createWorker"), []);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
  });

  it("says so, and changes nothing, when it finds no text", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    assert.equal(await bridge.run("recognizeText"), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["ocr-no-text", undefined]]);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
    assert.deepEqual(named(bridge.calls, "Tesseract.terminate"), [["Tesseract.terminate"]]);
  });

  it("says it failed, and changes nothing, when Tesseract.js doesn't load", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.tesseract.available = false;
    assert.equal(await bridge.run("recognizeText"), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["ocr-failed", undefined]]);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
  });

  it("shows how far it is, and Cancel drops what it recognised", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2 });
    bridge.tesseract.results = [lineOf([word("Eins", [100, 100, 300, 150])])];
    bridge.tesseract.hold = new Promise(() => {});
    const done = bridge.run("recognizeText");
    for (let i = 0; i < 50 && !named(bridge.calls, "Tesseract.recognize").length; i++) await settle();
    const bar = bridge.outerContainer.children.find((/** @type {any} */ child) => child.id === "pdflionRecognition");
    assert.ok(bar, "the bar shows");
    const [label, progress, cancel] = bar.children;
    // Page 1 of 2, half read.
    assert.equal(label.textContent, "Recognising text: page 1 of 2");
    assert.equal(progress.value, 0.25);
    cancel.click();
    assert.equal(await done, false);
    assert.deepEqual(bridge.pdflion.dialogs, []);
    assert.deepEqual(named(bridge.calls, "Tesseract.terminate"), [["Tesseract.terminate"]]);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
    assert.equal(bar.parentElement, null);
    // Done, so another can start.
    bridge.tesseract.hold = null;
    bridge.tesseract.results = [lineOf([word("Zwei", [100, 100, 300, 150])])];
    assert.equal(await bridge.run("recognizeText"), true);
  });

  it("leaves a locked document alone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { EncryptFilterName: "Standard" } });
    assert.equal(await bridge.run("recognizeText"), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["locked-encrypted", undefined]]);
    assert.deepEqual(named(bridge.calls, "script"), []);
  });

  it("adds Recognise Text to the ⋮ menu, with Automatic and the languages by name below it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { children } = bridge.menuContainer;
    const item = children.find((child) => child.id === "pdflionSecondaryRecognizeText");
    const list = children[children.indexOf(item) + 1];
    assert.equal(list.id, "pdflionSecondaryOcrLanguages");
    assert.equal(list.hidden, true);
    const names = list.children.map((choice) => choice.title);
    assert.deepEqual(names.slice(0, 4), ["Automatic", "Catalan", "Czech", "Danish"]);
    assert.equal(names.length, 15);
    assert.ok(list.children.every((choice) => choice.disabled));
    bridge.openDocument();
    await settle();
    assert.ok([item, ...list.children].every((choice) => !choice.disabled));

    item.click();
    assert.equal(list.hidden, false);
    assert.equal(item.attributes["aria-expanded"], "true");
    // The last one chosen is marked: Automatic, until another is.
    assert.equal(list.children[0].classes.has("toggled"), true);
    bridge.tesseract.results = [lineOf([word("Hej", [100, 100, 300, 150])])];
    list.children.find((choice) => choice.title === "Danish").click();
    assert.equal(list.hidden, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(named(bridge.calls, "secondaryToolbar.close").length, 1);
    assert.equal(named(bridge.calls, "Tesseract.createWorker")[0][1], "dan");
  });
});

describe("bridge.js rotating pages", () => {
  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @returns {[number, number][]} each page turned, by index, and its new /Rotate
   */
  const turned = (bridge) =>
    named(bridge.calls, "PDFLib.setRotation").map(([, index, { type, angle }]) => {
      assert.equal(type, "degrees");
      return [index, angle];
    });

  /**
   * Opens a three-page document and clicks one of the overview's buttons.
   *
   * @param {"left" | "right"} direction
   * @param {object} [state]
   * @param {number[]} [state.checked] the pages checked in the thumbnails
   * @param {number[]} [state.rotations] each page's /Rotate
   * @param {number} [state.page] the current page
   */
  async function rotate(direction, { checked = [], rotations = [], page = 1 } = {}) {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    await settle();
    bridge.app.openedPages = 3;
    bridge.app.page = page;
    bridge.page.document.checkedPages = checked;
    bridge.pdfLib.rotations = rotations;
    const [rotateLeft, rotateRight] = bridge.header[0].children;
    const button = direction === "left" ? rotateLeft : rotateRight;
    const done = await button.listeners.click();
    return { bridge, done };
  }

  it("turns the checked pages right, as an increment, and keeps them checked", async () => {
    const { bridge, done } = await rotate("right", { checked: [3, 1], page: 2 });
    assert.equal(done, true);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), [
      ["PDFLib.load", [9], { forIncrementalUpdate: true, updateMetadata: false }],
    ]);
    assert.deepEqual(turned(bridge), [
      [0, 90],
      [2, 90],
    ]);
    const [[, args]] = named(bridge.calls, "open");
    assert.deepEqual([...args.data], [9, 0xff]);
    // At the page it showed, with the same pages checked, in a new document.
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=auto");
    assert.deepEqual(named(bridge.calls, "thumbnail.click"), [
      ["thumbnail.click", 1],
      ["thumbnail.click", 3],
    ]);
    assert.deepEqual(bridge.page.document.checkedPages, [1, 3]);
    assert.deepEqual(bridge.pdflion.edited, [true]);
  });

  it("turns the current page when no page is checked", async () => {
    const { bridge } = await rotate("left", { page: 2 });
    assert.deepEqual(turned(bridge), [[1, 270]]);
    assert.deepEqual(named(bridge.calls, "thumbnail.click"), []);
  });

  for (const [rotation, direction, expected] of /** @type {const} */ ([
    [0, "right", 90],
    [90, "right", 180],
    [270, "right", 0],
    [0, "left", 270],
    [90, "left", 0],
    // As pdf.js shows them: past 360 and below 0 wrap around, and an angle
    // that isn't a quarter turn counts as none.
    [450, "right", 180],
    [-90, "right", 0],
    [-450, "left", 180],
    [45, "left", 270],
  ])) {
    it(`turns a page at ${rotation}° ${direction} to ${expected}°`, async () => {
      const { bridge } = await rotate(direction, { rotations: [rotation] });
      assert.deepEqual(turned(bridge), [[0, expected]]);
    });
  }

  it("keeps the pages checked when pdf.js can't show the result", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    await settle();
    bridge.app.openedPages = 3;
    bridge.app.failNextOpen = true;
    bridge.page.document.checkedPages = [2];
    assert.equal(await bridge.header[0].children[1].listeners.click(), false);
    assert.deepEqual(
      named(bridge.calls, "open").map(([, args]) => [...args.data]),
      [[9, 0xff], [9]],
    );
    assert.deepEqual(bridge.pdflion.dialogs, [["failed", undefined]]);
    assert.deepEqual(bridge.page.document.checkedPages, [2]);
  });

  it("refuses a document with a password, saying why", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { EncryptFilterName: "Standard" } });
    await settle();
    const [rotateLeft, rotateRight, insert] = bridge.header[0].children;
    for (const button of [rotateLeft, rotateRight, insert.children[0]]) {
      assert.equal(button.disabled, true);
    }
    assert.equal(await rotateRight.listeners.click(), false);
    assert.deepEqual(bridge.pdflion.dialogs, [["locked-encrypted", undefined]]);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
  });

  it("doesn't run during a save", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    await settle();
    bridge.app.pdfDocument.annotationStorage.onSetModified();
    /** @type {Promise<unknown> | undefined} */
    let rotating;
    bridge.pdflion.duringWrite = () => {
      rotating = bridge.header[0].children[1].listeners.click();
    };
    await bridge.run("save");
    assert.equal(await rotating, false);
    assert.deepEqual(named(bridge.calls, "PDFLib.load"), []);
  });
});

describe("bridge.js eraser", () => {
  /** @param {ReturnType<typeof loadBridge>} bridge */
  const eraserOf = (bridge) => {
    const container = bridge.toolbar.find((element) => element.id === "pdflionEditorEraser");
    const [button, box] = container.children;
    const [settings] = box.children;
    const [modes, sizeSetter] = settings.children;
    const [line, object] = modes.children.map((/** @type {any} */ label) => label.children[0]);
    return { container, button, box, line, object, size: sizeSetter.children[1] };
  };

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const mode = (bridge) => bridge.app.pdfViewer.annotationEditorMode;

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const isErasing = (bridge) => bridge.outerContainer.classes.has("pdflionErasing");

  /** @param {ReturnType<typeof loadBridge>} bridge @param {number} mode */
  const switchTool = (bridge, mode) =>
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode });

  it("adds a button after Pencil and Highlight, with an option box and a circle for the pages", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { container, button, box, line, object, size } = eraserOf(bridge);
    assert.equal(bridge.toolbar.indexOf(container), bridge.toolbar.indexOf(bridge.pencil) + 2);
    assert.equal(container.className, "toolbarButtonWithContainer");
    assert.equal(button.id, "pdflionEditorEraserButton");
    assert.equal(button.title, "Eraser");
    assert.equal(button.attributes["aria-controls"], box.id);
    assert.equal(box.className, "editorParamsToolbar hidden doorHangerRight");
    assert.deepEqual([line.value, object.value], ["line", "object"]);
    assert.equal(line.disabled, undefined);
    assert.equal(object.disabled, undefined);
    assert.deepEqual([size.min, size.max], ["2", "50"]);
    const [cursor] = bridge.outerContainer.children;
    assert.equal(cursor.id, "pdflionEraserCursor");
    assert.equal(cursor.hidden, true);
  });

  it("works whenever pdf.js's tools do", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { button } = eraserOf(bridge);
    assert.equal(button.disabled, true);
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    assert.equal(button.disabled, false);
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: -1 });
    assert.equal(button.disabled, true);
  });

  it("shows the settings main keeps for every tab, and has main keep new ones", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { object, size } = eraserOf(bridge);
    assert.equal(size.value, "24");
    assert.equal(object.checked, true);
    bridge.pdflion.toolSettingsListener?.({ eraser: { mode: "object", size: 40 }, favourites: [] });
    assert.equal(size.value, "40");

    size.value = "30";
    size.listeners.input();
    assert.deepEqual(bridge.pdflion.storedToolSettings, [], "not before the slider is let go");
    size.listeners.change();
    assert.deepEqual(bridge.pdflion.storedToolSettings, [{ eraser: { mode: "object", size: 30 } }]);
  });

  it("turns on in pdf.js's ink mode, shown as Pencil's, and off with its button", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { button, box } = eraserOf(bridge);
    button.listeners.click();
    assert.equal(mode(bridge), 15);
    assert.ok(isErasing(bridge));
    assert.ok(button.classes.has("toggled"));
    assert.equal(button.attributes["aria-expanded"], "true");
    assert.ok(!box.classes.has("hidden"));
    assert.equal(bridge.pencilButton.attributes["aria-expanded"], "false");

    button.listeners.click();
    assert.equal(mode(bridge), 0);
    assert.ok(!isErasing(bridge));
    assert.ok(!button.classes.has("toggled"));
    assert.equal(button.attributes["aria-expanded"], "false");
    assert.ok(box.classes.has("hidden"));
  });

  it("turns on and off with Edit > Eraser, while its button works", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.equal(bridge.run("eraser"), false);
    assert.ok(!isErasing(bridge), "not before pdf.js's tools work");

    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    assert.equal(bridge.run("eraser"), true);
    assert.ok(isErasing(bridge));
    assert.equal(mode(bridge), 15);
    assert.ok(eraserOf(bridge).button.classes.has("toggled"));

    assert.equal(bridge.run("eraser"), false);
    assert.ok(!isErasing(bridge));
    assert.equal(mode(bridge), 0);
  });

  it("makes Pencil's strokes a drawing first, when Pencil is on", async () => {
    const bridge = loadBridge();
    await bridge.load();
    switchTool(bridge, 15);
    eraserOf(bridge).button.listeners.click();
    assert.ok(isErasing(bridge));
    // Once to commit Pencil's drawing session, once to unselect the drawing.
    assert.equal(named(bridge.calls, "ui.unselectAll").length, 2);
    assert.equal(mode(bridge), 15);
  });

  it("stops for another tool, and for Pencil, whose ink mode stays", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { button } = eraserOf(bridge);
    button.listeners.click();
    switchTool(bridge, 3);
    assert.ok(!isErasing(bridge));
    assert.equal(mode(bridge), 3);

    button.listeners.click();
    assert.equal(mode(bridge), 15);
    // pdf.js would turn Pencil off, since ink mode shows it on.
    const click = bridge.fire("click", { target: element("#editorInkButton") });
    assert.ok(click.stopped);
    assert.ok(!isErasing(bridge));
    assert.equal(mode(bridge), 15);
    assert.equal(bridge.pencilButton.attributes["aria-expanded"], "true");
    // Pencil works as pdf.js has it when the eraser is off.
    assert.ok(!bridge.fire("click", { target: element("#editorInkButton") }).stopped);
  });

  it("stops with Esc, unless pdf.js or the page overview used it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    eraserOf(bridge).button.listeners.click();
    bridge.fire("keydown", { key: "Escape", defaultPrevented: true });
    assert.ok(isErasing(bridge));
    bridge.fire("keydown", { key: "Escape" });
    assert.ok(!isErasing(bridge));
    assert.equal(mode(bridge), 0);
  });

  /** Lets the eraser's queued work, frames and pdf.js's editors settle. */
  const settleAll = async () => {
    for (let turn = 0; turn < 10; turn++) await settle();
  };

  /**
   * Turns the eraser on over a first page at the window's top left, 792
   * points tall at 100 %, with stand-ins for pdf.js's editors on it. Like
   * pdf.js's, its layer makes adding a new drawing a step to undo.
   *
   * @param {ReturnType<typeof loadBridge>} bridge
   * @param {{ id: string, editorType: string, strokes: number[][] }[]} drawings
   * @param {{ mode: string, size: number }} [eraser]
   * @param {{ on?: boolean }} [options] on: false leaves the eraser off, and
   *   pdf.js with no tool on
   */
  async function erasing(bridge, drawings, eraser = { mode: "object", size: 10 }, { on = true } = {}) {
    await bridge.load();
    const { app, uiManager, viewerContainer, calls } = bridge;
    const pageDiv = {
      dataset: { pageNumber: "1" },
      clientLeft: 0,
      clientTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      /** @param {string} selector */
      closest: (selector) => (selector === "#viewerContainer .page[data-page-number]" ? pageDiv : null),
    };
    app.pdfViewer.pageDiv = pageDiv;
    app.pdfViewer.viewport = {
      scale: 1,
      convertToPdfPoint: (/** @type {number} */ x, /** @type {number} */ y) => [x, 792 - y],
    };
    /** @type {any[]} the editors on the page */
    const editors = [];
    /**
     * @param {string} id
     * @param {string} editorType
     * @param {any} data what serialize(true) gives
     */
    const editor = (id, editorType, data) => ({
      id,
      editorType,
      pageIndex: 0,
      added: true,
      data,
      serialize: (/** @type {boolean} */ isForCopying) =>
        isForCopying && !editorType.endsWith("highlight") ? data : null,
      // A highlight's place, as pdf.js's outlines give it: a free highlight's
      // line, or a text highlight's boxes, of four corners each.
      ...(editorType === "highlight" && {
        _drawOutlines: {
          isFree: true,
          serialize: () => ({ points: data.paths.points }),
        },
        _drawingOptions: { thickness: data.thickness },
        getPDFRect: () => data.rect,
      }),
      ...(editorType === "texthighlight" && {
        editorType: "highlight",
        _drawOutlines: {
          isFree: false,
          serializeQuadPoints: () =>
            data.paths.points.flatMap(([x1, y1, x2, y2]) => [x1, y2, x2, y2, x1, y1, x2, y1]),
        },
      }),
      remove() {
        calls.push(["remove", id]);
        editors.splice(editors.indexOf(this), 1);
      },
    });
    for (const { id, editorType, strokes } of drawings) {
      editors.push(
        editor(id, editorType, {
          paths: { points: strokes },
          color: [255, 0, 0],
          thickness: 2,
          opacity: 0.5,
          rotation: 0,
          rect: [1, 2, 3, 4],
        }),
      );
    }
    uiManager.getEditors = function* () {
      yield* [...editors];
    };
    /** @type {any[]} */
    const commands = [];
    uiManager.addCommands = (/** @type {any} */ command) => commands.push(command);
    let built = 0;
    class Layer {
      /** @param {any} data */
      async deserialize(data) {
        calls.push(["deserialize", data]);
        const points = data.paths.points.map((/** @type {Float32Array} */ p) => [...p]);
        // New, unlike the drawings already on the page.
        return Object.assign(editor(`built ${++built}`, "ink", { ...data, paths: { points } }), {
          added: false,
        });
      }
      /** @param {any} added */
      addOrRebuild(added) {
        calls.push(["addOrRebuild", added.id]);
        editors.push(added);
        if (!added.added) this.addUndoableEditor(added);
        added.added = true;
      }
      /** @param {any} added */
      addUndoableEditor(added) {
        commands.push({ added: added.id });
      }
      // followLostLifts() has it forget a press after each lift.
      pointerdown() {}
    }
    const layer = new Layer();
    uiManager.getLayer = () => layer;

    app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    bridge.pdflion.toolSettingsListener?.({ eraser, favourites: [] });
    if (on) eraserOf(bridge).button.listeners.click();
    /** @type {any} */
    let down;
    return {
      editors,
      commands,
      pageDiv,
      /**
       * Drags pointer 7 along points in the window, which at 100 % are PDF
       * points from the top. The drag stays down unless `up`.
       *
       * @param {number[][]} points
       * @param {boolean} [up]
       * @param {{ pointerType?: string, button?: number }} [pointer] the
       *   press's, a mouse's left button unless given
       */
      async drag(points, up = true, pointer = {}) {
        const [[clientX, clientY], ...moves] = points;
        if (!down) {
          down = {
            target: pageDiv,
            pointerType: "mouse",
            button: 0,
            ...pointer,
            pointerId: 7,
            clientX,
            clientY,
            stopped: false,
            prevented: false,
          };
          Object.assign(down, {
            stopPropagation: () => (down.stopped = true),
            preventDefault: () => (down.prevented = true),
          });
          viewerContainer.listeners.pointerdown(down);
        } else {
          moves.unshift([clientX, clientY]);
        }
        for (const [x, y] of moves) {
          assert.ok(bridge.fire("pointermove", { target: pageDiv, pointerId: 7, clientX: x, clientY: y }).stopped);
          await settleAll();
        }
        if (up) {
          bridge.fire("pointerup", { target: pageDiv, pointerId: 7 });
          await settleAll();
          down = undefined;
        }
        return down;
      },
      /** @returns {string[]} the ids of the editors on the page */
      ids: () => editors.map((shown) => shown.id),
    };
  }

  /** @param {any[]} calls @returns {any[]} the data each editor was built from */
  const built = (calls) => named(calls, "deserialize").map(([, data]) => data);

  it("erases the drawings and highlights it touches, whole, but no signature, as one step to undo", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, [
      { id: "crossed", editorType: "ink", strokes: [[100, 700, 300, 700]] },
      { id: "missed", editorType: "ink", strokes: [[100, 500, 300, 500]] },
      { id: "signature", editorType: "signature", strokes: [[100, 700, 300, 700]] },
      { id: "highlight", editorType: "highlight", strokes: [[100, 700, 300, 700]] },
      // A box from x 190 to 210, y 640 to 660, which the drag passes through.
      { id: "text", editorType: "texthighlight", strokes: [[190, 640, 210, 660]] },
      { id: "far text", editorType: "texthighlight", strokes: [[400, 640, 420, 660]] },
    ]);
    // Down from above the strokes at y 700, then on across them.
    const down = await page.drag([[200, 50], [200, 150]], false);
    assert.ok(down.stopped && down.prevented, "pdf.js gets no press to draw with");
    assert.deepEqual(page.ids(), ["missed", "signature", "far text"]);
    assert.deepEqual(page.commands, [], "not before the drag ends");
    // Another pointer's events are left alone.
    assert.ok(!bridge.fire("pointerup", { target: down.target, pointerId: 8 }).stopped);
    await page.drag([[200, 150]]);

    assert.equal(page.commands.length, 1);
    const [{ cmd, undo, mustExec }] = page.commands;
    assert.equal(mustExec, false);
    undo();
    assert.deepEqual(page.ids(), ["missed", "signature", "far text", "crossed", "highlight", "text"]);
    cmd();
    assert.deepEqual(page.ids(), ["missed", "signature", "far text"]);
    assert.deepEqual(built(bridge.calls), []);
    // The drag is over.
    bridge.fire("pointermove", { target: down.target, pointerId: 7, clientX: 200, clientY: 300 });
    await settleAll();
    assert.deepEqual(page.ids(), ["missed", "signature", "far text"]);

    // A drag that erases nothing is no step to undo.
    await page.drag([[200, 400], [200, 450]]);
    assert.equal(page.commands.length, 1);
  });

  it("cuts strokes in Line mode, and shows each stroke left as a drawing, as one step to undo", async () => {
    const bridge = loadBridge();
    const page = await erasing(
      bridge,
      [{ id: "long", editorType: "ink", strokes: [[100, 700, 300, 700], [100, 500, 300, 500]] }],
      { mode: "line", size: 20 },
    );
    // Across the first stroke at x 200, which the eraser's path, a point
    // every 5, passes 2 points off at the closest. It reaches its radius, 10,
    // and half the stroke's thickness, 1, from there.
    await page.drag([[200, 50], [200, 150]], false);
    const first = built(bridge.calls);
    const across = Math.sqrt(11 ** 2 - 2 ** 2);
    const round = (/** @type {number} */ value) => Math.round(value * 100) / 100;
    assert.deepEqual(
      first.map((drawing) => [
        ...drawing.paths.points.map((/** @type {Float32Array} */ points) => [...points].map(round)),
      ]),
      [
        [[100, 700, round(200 - across), 700]],
        [[round(200 + across), 700, 300, 700]],
        [[100, 500, 300, 500]],
      ],
    );
    for (const drawing of first) {
      assert.ok(drawing.paths.points.every((/** @type {any} */ points) => points.constructor.name === "Float32Array"));
      assert.deepEqual(
        { ...drawing, paths: undefined },
        { annotationType: 15, color: [255, 0, 0], thickness: 2, opacity: 0.5, paths: undefined, rect: [1, 2, 3, 4], rotation: 0 },
      );
    }
    assert.deepEqual(page.ids(), ["built 1", "built 2", "built 3"]);

    // On to the right, across the first stroke again, in a later frame.
    await page.drag([[260, 150], [260, 50]]);
    assert.equal(built(bridge.calls).length, 7);
    assert.deepEqual(page.ids(), ["built 4", "built 5", "built 6", "built 7"]);
    // pdf.js would make each new drawing a step to undo.
    assert.equal(page.commands.length, 1);
    const [{ cmd, undo }] = page.commands;
    undo();
    assert.deepEqual(page.ids(), ["long"]);
    cmd();
    assert.deepEqual(page.ids(), ["built 4", "built 5", "built 6", "built 7"]);
  });

  it("removes a drawing in Line mode once nothing is left of it", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, [{ id: "short", editorType: "ink", strokes: [[195, 700, 205, 700]] }], {
      mode: "line",
      size: 30,
    });
    await page.drag([[200, 50], [200, 150]]);
    assert.deepEqual(built(bridge.calls), []);
    assert.deepEqual(page.ids(), []);
    page.commands[0].undo();
    assert.deepEqual(page.ids(), ["short"]);
  });

  /** A press with a pen's eraser end, as Pointer Events report it. */
  const ERASER_END = { pointerType: "pen", button: 5 };

  /** Drawings across and away from a drag down x 200, from y 50 to 150. */
  const CROSSED_AND_MISSED = [
    { id: "crossed", editorType: "ink", strokes: [[100, 700, 300, 700]] },
    { id: "missed", editorType: "ink", strokes: [[100, 500, 300, 500]] },
  ];

  it("erases with a pen's eraser end too, while it's on", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, CROSSED_AND_MISSED);
    await page.drag([[200, 50], [200, 150]], true, ERASER_END);
    assert.deepEqual(page.ids(), ["missed"]);
    assert.equal(page.commands.length, 1);
  });

  it("erases with a pen's eraser end whatever tool is on, which stays on", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, CROSSED_AND_MISSED, undefined, { on: false });
    switchTool(bridge, 9);
    const unselected = named(bridge.calls, "ui.unselectAll").length;
    const [cursor] = bridge.outerContainer.children;

    const down = await page.drag([[200, 50], [200, 150]], false, ERASER_END);
    assert.ok(down.stopped && down.prevented, "pdf.js gets no press to draw with");
    // As when the eraser turns on: Pencil's strokes become a drawing first.
    assert.equal(named(bridge.calls, "ui.unselectAll").length - unselected, 2);
    assert.equal(cursor.hidden, false, "the circle shows while it erases");
    await page.drag([[200, 150]]);

    assert.deepEqual(page.ids(), ["missed"]);
    assert.equal(page.commands.length, 1, "one step to undo, as with the eraser");
    page.commands[0].undo();
    assert.deepEqual(page.ids(), ["missed", "crossed"]);
    assert.equal(mode(bridge), 9);
    assert.ok(!isErasing(bridge));
    assert.equal(cursor.hidden, true);
  });

  it("turns on for a pen's eraser end with no tool on, and erases once ink mode is", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, CROSSED_AND_MISSED, undefined, { on: false });
    // pdf.js switches tools asynchronously, and has the file's drawings as
    // editors only once its new mode is on.
    const { app, uiManager } = bridge;
    const switching = app.eventBus.listeners.find(({ name }) => name === "switchannotationeditormode");
    assert.ok(switching);
    switching.listener = ({ mode }) =>
      setImmediate(() => {
        app.pdfViewer.annotationEditorMode = mode;
        app.eventBus.dispatch("annotationeditormodechanged", { mode });
      });
    const editorsOnPage = uiManager.getEditors;
    uiManager.getEditors = function* (/** @type {number} */ pageIndex) {
      if (mode(bridge) !== 0) yield* editorsOnPage(pageIndex);
    };

    await page.drag([[200, 50], [200, 150]], true, ERASER_END);
    assert.ok(isErasing(bridge));
    assert.equal(mode(bridge), 15);
    assert.deepEqual(page.ids(), ["missed"]);
    assert.equal(page.commands.length, 1);
  });

  it("leaves a pen's tip and other presses to pdf.js while it's off", async () => {
    const bridge = loadBridge();
    const page = await erasing(bridge, CROSSED_AND_MISSED, undefined, { on: false });
    /** @param {object} pointer */
    const press = (pointer) => {
      const down = { target: page.pageDiv, pointerId: 9, clientX: 200, clientY: 50, stopped: false, ...pointer };
      Object.assign(down, { stopPropagation: () => (down.stopped = true), preventDefault: () => {} });
      bridge.viewerContainer.listeners.pointerdown(down);
      return down;
    };
    switchTool(bridge, 15);
    for (const pointer of [
      { pointerType: "pen", button: 0 },
      { pointerType: "mouse", button: 0 },
      { pointerType: "mouse", button: 5 },
    ]) {
      assert.ok(!press(pointer).stopped, JSON.stringify(pointer));
    }
    // Nor the eraser end while pdf.js's tools don't work.
    bridge.app.pdfViewer.annotationEditorMode = -1;
    assert.ok(!press(ERASER_END).stopped);
    await settleAll();
    assert.deepEqual(page.ids(), ["crossed", "missed"]);
  });

  it("goes nowhere without a document to edit", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.app.pdfViewer._layerProperties.annotationEditorUIManager = null;
    eraserOf(bridge).button.listeners.click();
    assert.ok(!isErasing(bridge));
    assert.equal(mode(bridge), 0);
  });
});

describe("bridge.js Save as Favourite", () => {
  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @param {"Highlight" | "FreeText" | "Ink"} name the tool's, in its option box's id
   */
  const buttonOf = (bridge, name) =>
    bridge.optionBoxes[name].children.find(
      (/** @type {any} */ child) => child.id === `pdflionSave${name}Favourite`,
    );

  /**
   * Clicks a tool's Save as Favourite.
   *
   * @param {ReturnType<typeof loadBridge>} bridge
   * @param {"Highlight" | "FreeText" | "Ink"} name
   * @returns {Promise<string>} what the button says then
   */
  const save = async (bridge, name) => {
    const button = buttonOf(bridge, name);
    button.listeners.click();
    await settle();
    return button.children[0].textContent;
  };

  const pencil = { tool: "ink", color: "#1e66f5", thickness: 5, opacity: 0.35 };

  it("goes at the end of the option boxes of Highlight and Pencil, outlined", async () => {
    const bridge = loadBridge();
    await bridge.load();
    // PDFLion's text tool saves it from its box's bar.
    assert.equal(buttonOf(bridge, "FreeText"), undefined);
    for (const name of /** @type {const} */ (["Highlight", "Ink"])) {
      const button = buttonOf(bridge, name);
      assert.equal(button.id, `pdflionSave${name}Favourite`);
      assert.equal(button.type, "button");
      assert.equal(button.className, "secondaryButton pdflionSaveFavourite");
      const [label] = button.children;
      assert.equal(label.textContent, "Save as Favourite");
      assert.equal(label.ariaLive, "polite", "says what a click did");
    }
  });

  it("adds each tool's settings, as its option box shows them, to main's favourites", async () => {
    const bridge = loadBridge();
    const kept = { tool: "freetext", color: "#000000", size: 30 };
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, favourites: [kept] };
    await bridge.load();
    Object.assign(bridge.params, {
      editorInkColor: { value: "#1e66f5" },
      editorInkThickness: { valueAsNumber: 5 },
      editorInkOpacity: { valueAsNumber: 0.35 },
      editorFreeTextColor: { value: "#e64553" },
      editorFreeTextFontSize: { valueAsNumber: 24 },
      editorFreeHighlightThickness: { valueAsNumber: 16 },
    });
    // As for a selected highlight, whose colour pdf.js says.
    bridge.app.eventBus.dispatch("annotationeditorparamschanged", { details: [[31, "#53FFBC"]] });

    assert.equal(await save(bridge, "Ink"), "Saved");
    // pdf.js's colours are in upper case.
    const highlight = { tool: "highlight", color: "#53ffbc", thickness: 16 };
    assert.equal(await save(bridge, "Highlight"), "Saved");
    assert.deepEqual(bridge.pdflion.storedToolSettings, [
      { favourites: [kept, pencil] },
      { favourites: [kept, pencil, highlight] },
    ]);

    // Main sends every tab the favourites after each change, from any tab.
    bridge.pdflion.toolSettingsListener?.({ eraser: { mode: "object", size: 10 }, favourites: [] });
    assert.equal(await save(bridge, "Ink"), "Saved");
    assert.deepEqual(bridge.pdflion.storedToolSettings.at(-1), { favourites: [pencil] });
  });

  it("adds the eraser's settings to main's favourites", async () => {
    const bridge = loadBridge();
    bridge.pdflion.toolSettings = { eraser: { mode: "line", size: 25 }, favourites: [] };
    await bridge.load();
    const box = bridge.toolbar.find((element) => element.id === "pdflionEditorEraser").children[1];
    const save = box.children[0].children.find(
      (/** @type {any} */ child) => child.id === "pdflionSaveEraserFavourite",
    );
    await save.listeners.click();
    assert.deepEqual(JSON.parse(JSON.stringify(bridge.pdflion.storedToolSettings)), [
      { favourites: [{ tool: "eraser", mode: "line", size: 25 }] },
    ]);
  });

  it("adds nothing that's a favourite already, and says so", async () => {
    const bridge = loadBridge();
    const highlight = { tool: "highlight", color: "#ffff98", thickness: 12 };
    bridge.pdflion.toolSettings = {
      eraser: { mode: "object", size: 10 },
      favourites: [highlight, { ...pencil, opacity: 1 }],
    };
    await bridge.load();
    assert.equal(await save(bridge, "Highlight"), "Already a Favourite");
    Object.assign(bridge.params, {
      editorInkColor: { value: "#1e66f5" },
      editorInkThickness: { valueAsNumber: 5 },
      editorInkOpacity: { valueAsNumber: 0.35 },
    });
    assert.equal(await save(bridge, "Ink"), "Saved", "another opacity");
    assert.equal(await save(bridge, "Ink"), "Already a Favourite", "before main sends it back");
    assert.equal(bridge.pdflion.storedToolSettings.length, 1);
  });

  it("reads Pencil's opacity from its colour where pdf.js shows it there", async () => {
    const bridge = loadBridge();
    await bridge.load();
    // pdf.js removes the slider where the colour input takes an alpha channel.
    delete bridge.params.editorInkOpacity;
    const opacities = [];
    for (const value of ["#1E66F580", "#1e66f5", "#1e66f500", "#1e66f5f3"]) {
      bridge.params.editorInkColor = { value };
      await save(bridge, "Ink");
      const { color, opacity } = bridge.pdflion.storedToolSettings.at(-1).favourites.at(-1);
      assert.equal(color, "#1e66f5");
      opacities.push(opacity);
    }
    // In the slider's steps, from its least.
    assert.deepEqual(opacities, [0.5, 1, 0.05, 0.95]);

    // Safari's and Firefox's alpha inputs give CSS Color 4 values instead.
    for (const [value, opacity] of [
      ["color(srgb 0.117647 0.4 0.960784 / 0.35)", 0.35],
      ["color(srgb 0.117647 0.4 0.960784 / 70%)", 0.7],
      ["rgba(30, 102, 245, 0.6)", 0.6],
    ]) {
      bridge.params.editorInkColor = { value };
      await save(bridge, "Ink");
      assert.deepEqual(
        { ...bridge.pdflion.storedToolSettings.at(-1).favourites.at(-1) },
        { tool: "ink", color: "#1e66f5", thickness: 1, opacity },
        value,
      );
    }

    // Without alpha, as the opaque one saved before.
    bridge.params.editorInkColor = { value: "color(srgb 0.117647 0.4 0.960784)" };
    assert.equal(await save(bridge, "Ink"), "Already a Favourite");

    bridge.params.editorInkColor = { value: "blue" };
    assert.equal(await save(bridge, "Ink"), "Choose a Colour First");
  });

  it("says what it did for two seconds, then its label again", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const bridge = loadBridge();
    await bridge.load();
    assert.equal(await save(bridge, "Ink"), "Saved");
    t.mock.timers.tick(1500);
    assert.equal(await save(bridge, "Ink"), "Already a Favourite");
    t.mock.timers.tick(1999);
    assert.equal(buttonOf(bridge, "Ink").children[0].textContent, "Already a Favourite");
    t.mock.timers.tick(1);
    assert.equal(buttonOf(bridge, "Ink").children[0].textContent, "Save as Favourite");
  });

  it("waits for main's favourites, and adds none without them", async () => {
    const bridge = loadBridge();
    const kept = { tool: "freetext", color: "#000000", size: 30 };
    /** @type {(settings: object | null) => void} */
    let answer = () => {};
    bridge.pdflion.getToolSettings = () => new Promise((resolve) => (answer = resolve));
    await bridge.load();
    const button = buttonOf(bridge, "Ink");
    button.listeners.click();
    await settle();
    assert.deepEqual(bridge.pdflion.storedToolSettings, []);
    assert.equal(button.children[0].textContent, "Save as Favourite");
    answer({ eraser: { mode: "object", size: 10 }, favourites: [kept] });
    await settle();
    assert.equal(button.children[0].textContent, "Saved");
    assert.deepEqual(bridge.pdflion.storedToolSettings, [
      { favourites: [kept, { tool: "ink", color: "#000000", thickness: 1, opacity: 1 }] },
    ]);

    const refused = loadBridge();
    refused.pdflion.getToolSettings = async () => null;
    await refused.load();
    assert.equal(await save(refused, "Ink"), "Couldn’t Save");
    assert.deepEqual(refused.pdflion.storedToolSettings, []);
  });

  it("goes nowhere without pdf.js's option boxes", async () => {
    const bridge = loadBridge({ toolbar: false });
    await bridge.load();
    for (const box of Object.values(bridge.optionBoxes)) assert.deepEqual(box.children, []);
  });
});

describe("bridge.js favourites in the toolbar", () => {
  const pencil = { tool: "ink", color: "#1e66f5", thickness: 5, opacity: 0.35 };
  const text = { tool: "freetext", color: "#e64553", size: 24 };
  const highlight = { tool: "highlight", color: "#ffff98", thickness: 12 };

  /** @param {unknown} value @returns {any} a copy from this realm, to compare */
  const plain = (value) => JSON.parse(JSON.stringify(value));

  /**
   * Loads the bridge with these favourites from main, where pdf.js's drawing
   * tools work, with none on.
   *
   * @param {object[]} favourites
   */
  const withFavourites = async (favourites) => {
    const bridge = loadBridge();
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, favourites };
    await bridge.load();
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    await settle();
    return bridge;
  };

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const barOf = (bridge) => {
    const group = bridge.toolbar.find((element) => element.id === "pdflionFavourites");
    const separator = bridge.toolbar.find((element) => element.id === "pdflionFavouritesSeparator");
    const more = group.children.at(-1);
    const [moreButton, menu] = more.children;
    return {
      group,
      separator,
      buttons: group.children.slice(0, -1),
      moreButton,
      items: menu.children[0].children,
    };
  };

  /**
   * @param {any} button
   * @returns {{ pressed: string, toggled: boolean }}
   */
  const pressed = (button) => ({
    pressed: button.attributes["aria-pressed"],
    toggled: button.classes.has("toggled"),
  });

  it("go before pdf.js's drawing tools, with a divider, once there are any", async () => {
    const bridge = await withFavourites([]);
    const { group, separator } = barOf(bridge);
    const at = (/** @type {any} */ element) => bridge.toolbar.indexOf(element);
    // Then the tools' button, for the toolbar's narrow steps.
    const tools = bridge.toolbar.find((element) => element.id === "pdflionTools");
    assert.deepEqual(
      [at(group) + 1, at(separator) + 1, at(tools) + 1],
      [at(separator), at(tools), at(bridge.editorModeButtons)],
    );
    assert.equal(separator.className, "verticalToolbarSeparator");
    assert.deepEqual([group.hidden, separator.hidden], [true, true]);

    bridge.pdflion.toolSettingsListener?.({ eraser: { mode: "object", size: 10 }, favourites: [pencil] });
    assert.deepEqual([group.hidden, separator.hidden], [false, false]);
    bridge.pdflion.toolSettingsListener?.({ eraser: { mode: "object", size: 10 }, favourites: [] });
    assert.deepEqual([group.hidden, separator.hidden], [true, true]);
  });

  it("show each favourite's tool, colour and size, and describe it", async () => {
    const bridge = await withFavourites([pencil, text, highlight]);
    const { buttons, items, moreButton } = barOf(bridge);
    assert.deepEqual(
      buttons.map((/** @type {any} */ button) => [
        button.title,
        button.attributes["data-tool"],
        button.attributes["data-size"],
        button.style["--pdflion-favourite-color"],
      ]),
      [
        ["Pencil, #1E66F5, 5 pt, 35 %", "ink", "5", "#1e66f5"],
        ["Text, #E64553, 24 pt", "freetext", "24", "#e64553"],
        ["Highlight, #FFFF98, 12 pt", "highlight", "12", "#ffff98"],
      ],
    );
    const [icon, label] = buttons[0].children;
    assert.equal(icon.className, "pdflionFavouriteIcon");
    assert.equal(label.textContent, "Pencil, #1E66F5, 5 pt, 35 %");
    assert.equal(buttons[0].className, "toolbarButton pdflionFavourite");

    // The ★ menu has an item for each, which shows when its button doesn't.
    assert.equal(moreButton.title, "More Favourites");
    assert.equal(moreButton.attributes["aria-controls"], "pdflionFavouritesMenu");
    assert.deepEqual(
      items.map((/** @type {any} */ item) => [
        item.className,
        item.attributes.role,
        item.tabIndex,
        item.children[1].textContent,
        item.title,
      ]),
      [
        ["toolbarButton labeled pdflionFavourite", "menuitemradio", -1, "Pencil, #1E66F5, 5 pt, 35 %", undefined],
        ["toolbarButton labeled pdflionFavourite", "menuitemradio", -1, "Text, #E64553, 24 pt", undefined],
        ["toolbarButton labeled pdflionFavourite", "menuitemradio", -1, "Highlight, #FFFF98, 12 pt", undefined],
      ],
    );
  });

  it("turn a favourite's tool on with its settings, once the selection is clear", async () => {
    const bridge = await withFavourites([pencil, text]);
    const { dispatched } = bridge.app.eventBus;
    bridge.uiManager.unselectAll = () => dispatched.push(["unselectAll", {}]);
    const [pencilButton, textButton] = barOf(bridge).buttons;

    let from = dispatched.length;
    pencilButton.listeners.click();
    assert.deepEqual(
      plain(dispatched.slice(from)).filter(([name]) => name !== "annotationeditormodechanged"),
      [
        // Pencil's open drawing becomes a drawing, then the selection clears.
        ["unselectAll", {}],
        ["unselectAll", {}],
        ["switchannotationeditormode", { source: null, mode: 15 }],
        ["switchannotationeditorparams", { source: null, type: 21, value: "#1e66f5" }],
        ["switchannotationeditorparams", { source: null, type: 22, value: 5 }],
        ["switchannotationeditorparams", { source: null, type: 23, value: 0.35 }],
        // pdf.js's option box shows them.
        [
          "annotationeditorparamschanged",
          { source: null, details: [[21, "#1e66f5"], [22, 5], [23, 0.35]] },
        ],
      ],
    );

    // With its tool on, only the settings change.
    from = dispatched.length;
    pencilButton.listeners.click();
    assert.ok(!dispatched.slice(from).some(([name]) => name === "switchannotationeditormode"));

    // Text is PDFLion's own tool, in pdf.js's ink mode, which keeps the
    // settings for the text it adds.
    from = dispatched.length;
    textButton.listeners.click();
    assert.deepEqual(
      plain(dispatched.slice(from)).filter(([name]) => name.startsWith("switch")),
      [],
      "Pencil's ink mode stays",
    );
    const tool = bridge.toolbar.find((element) => element.id === "pdflionEditorText");
    assert.equal(tool?.children[0].attributes["aria-pressed"], "true");
  });

  it("stop the eraser for a Pencil favourite, whose ink mode stays", async () => {
    const bridge = await withFavourites([pencil]);
    const eraser = bridge.toolbar.find((element) => element.id === "pdflionEditorEraser");
    eraser.children[0].listeners.click();
    assert.ok(bridge.outerContainer.classes.has("pdflionErasing"));
    const from = bridge.app.eventBus.dispatched.length;
    barOf(bridge).buttons[0].listeners.click();
    assert.ok(!bridge.outerContainer.classes.has("pdflionErasing"));
    assert.ok(bridge.pencilButton.classes.has("toggled"), "Pencil shows on");
    assert.equal(bridge.pencilButton.attributes["aria-expanded"], "false", "with its box closed");
    assert.ok(bridge.toolBoxes.Ink.classes.has("hidden"));
    const switches = bridge.app.eventBus.dispatched
      .slice(from)
      .filter(([name]) => name === "switchannotationeditormode");
    assert.deepEqual(switches, []);
  });

  it("save the eraser as a favourite, and turn it on with those settings, with its box closed", async () => {
    const eraserFavourite = { tool: "eraser", mode: "line", size: 30 };
    const bridge = await withFavourites([eraserFavourite]);
    const eraser = bridge.toolbar.find((element) => element.id === "pdflionEditorEraser");
    const [eraserButton, box] = eraser.children;
    const [button] = barOf(bridge).buttons;
    assert.equal(button.title, "Eraser, Line, 30 pt");
    assert.equal(button.attributes["data-tool"], "eraser");
    assert.equal(button.attributes["data-size"], "30");

    button.listeners.click();
    await settle();
    assert.ok(bridge.outerContainer.classes.has("pdflionErasing"));
    assert.ok(box.classes.has("hidden"), "its box stays closed");
    assert.equal(eraserButton.attributes["aria-expanded"], "false");
    assert.deepEqual(plain(bridge.pdflion.storedToolSettings.at(-1)), {
      eraser: { mode: "line", size: 30 },
    });
    assert.equal(button.attributes["aria-pressed"], "true");

    // Once more turns it off, as a tool's own favourite does.
    button.listeners.click();
    await settle();
    assert.ok(!bridge.outerContainer.classes.has("pdflionErasing"));
    assert.equal(button.attributes["aria-pressed"], "false");
  });

  it("edit a favourite in its tool's option box, and update it in its place", async () => {
    const bridge = await withFavourites([text, pencil, highlight]);
    const { toolBoxes } = bridge;
    const save = bridge.document
      .querySelector("#editorInkParamsToolbar > .editorParamsToolbarContainer")
      .children.find((/** @type {any} */ child) => child.id === "pdflionSaveInkFavourite");
    const label = save.children[0];
    assert.equal(label.textContent, "Save as Favourite");

    bridge.pdflion.editFavouriteListener?.(pencil);
    await settle();
    assert.ok(bridge.pencilButton.classes.has("toggled"), "its tool goes on");
    assert.ok(!toolBoxes.Ink.classes.has("hidden"), "its box stays open");
    assert.equal(label.textContent, "Update Favourite");

    Object.assign(bridge.params, {
      editorInkColor: { value: "#e64553" },
      editorInkThickness: { valueAsNumber: 9 },
      editorInkOpacity: { valueAsNumber: 0.5 },
    });
    await save.listeners.click();
    const changed = { tool: "ink", color: "#e64553", thickness: 9, opacity: 0.5 };
    assert.deepEqual(plain(bridge.pdflion.storedToolSettings.at(-1)), {
      favourites: [text, changed, highlight],
    });
    assert.ok(toolBoxes.Ink.classes.has("hidden"), "its box closes");
  });

  it("end editing a favourite with another tool, and refuse a repeat", async () => {
    const other = { tool: "ink", color: "#e64553", thickness: 9, opacity: 0.5 };
    const bridge = await withFavourites([pencil, other]);
    const save = bridge.document
      .querySelector("#editorInkParamsToolbar > .editorParamsToolbarContainer")
      .children.find((/** @type {any} */ child) => child.id === "pdflionSaveInkFavourite");
    bridge.pdflion.editFavouriteListener?.(pencil);
    await settle();
    Object.assign(bridge.params, {
      editorInkColor: { value: "#e64553" },
      editorInkThickness: { valueAsNumber: 9 },
      editorInkOpacity: { valueAsNumber: 0.5 },
    });
    const stored = bridge.pdflion.storedToolSettings.length;
    await save.listeners.click();
    assert.equal(save.children[0].textContent, "Already a Favourite");
    assert.equal(bridge.pdflion.storedToolSettings.length, stored);
    assert.ok(!bridge.toolBoxes.Ink.classes.has("hidden"), "its box stays open");

    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 3 });
    await settle();
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    await settle();
    await save.listeners.click();
    assert.equal(save.children[0].textContent, "Already a Favourite", "a save, not an update");
  });

  it("keep the tool's option box closed, unlike pdf.js's own tool buttons", async () => {
    const bridge = await withFavourites([pencil, text]);
    const { toolButtons, toolBoxes } = bridge;
    const [pencilButton, textButton] = barOf(bridge).buttons;
    /** @param {"Ink" | "FreeText"} name */
    const shown = (name) => ({
      on: toolButtons[name].classes.has("toggled"),
      expanded: toolButtons[name].attributes["aria-expanded"],
      open: !toolBoxes[name].classes.has("hidden"),
    });

    pencilButton.listeners.click();
    assert.deepEqual(shown("Ink"), { on: true, expanded: "false", open: false });
    // Opened by hand, then the same tool's favourite again.
    toolBoxes.Ink.classList.toggle("hidden", false);
    pencilButton.listeners.click();
    assert.deepEqual(shown("Ink"), { on: true, expanded: "false", open: false });

    // PDFLion's text tool has no option box, and pdf.js's stays closed.
    textButton.listeners.click();
    assert.deepEqual(shown("FreeText"), { on: false, expanded: "false", open: false });

    // pdf.js's own tool buttons still open it, also the last favourite's tool.
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 0 });
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    assert.deepEqual(shown("Ink"), { on: true, expanded: "true", open: true });
  });

  /**
   * Drags one favourite's button onto another's, and drops it there.
   *
   * @param {any} from
   * @param {any} to
   * @param {object} [options]
   * @param {boolean} [options.after] onto the far half of `to`, rather than the near one
   * @param {"x" | "y"} [options.axis] across, or down
   * @returns {{ marked: string[], dropped: boolean }} how `to` showed the
   *   drop, and whether it took it
   */
  const drag = (from, to, { after = false, axis = "x" } = {}) => {
    /** @type {string[]} */
    const types = [];
    const dataTransfer = {
      types,
      effectAllowed: "",
      dropEffect: "",
      setData: (/** @type {string} */ type) => types.push(type),
    };
    from.listeners.dragstart({ dataTransfer });
    to.getBoundingClientRect = () => ({ left: 100, top: 100, width: 40, height: 40 });
    const near = 110;
    const far = 130;
    let dropped = false;
    const event = {
      dataTransfer,
      clientX: axis === "x" && after ? far : near,
      clientY: axis === "y" && after ? far : near,
      preventDefault: () => (dropped = true),
    };
    to.listeners.dragover(event);
    const marked = [...to.classes].filter((name) => name.startsWith("pdflionDrop"));
    to.listeners.drop(event);
    from.listeners.dragend?.();
    return { marked, dropped };
  };

  it("move when dragged onto another, before or after it, for every tab", async () => {
    const bridge = await withFavourites([pencil, text, highlight]);
    const stored = () => bridge.pdflion.storedToolSettings.at(-1)?.favourites;
    const [first, , third] = barOf(bridge).buttons;
    assert.ok(first.draggable);

    assert.deepEqual(drag(first, third, { after: true }), { marked: ["pdflionDropAfter"], dropped: true });
    assert.deepEqual(stored(), [text, highlight, pencil]);
    assert.ok(!third.classes.has("pdflionDropAfter"), "no mark once dropped");
    assert.deepEqual(
      barOf(bridge).buttons.map((/** @type {any} */ button) => button.title),
      ["Text, #E64553, 24 pt", "Highlight, #FFFF98, 12 pt", "Pencil, #1E66F5, 5 pt, 35 %"],
    );

    const [textButton, , pencilButton] = barOf(bridge).buttons;
    assert.deepEqual(drag(pencilButton, textButton), { marked: ["pdflionDropBefore"], dropped: true });
    assert.deepEqual(stored(), [pencil, text, highlight]);

    // Down the ★ menu.
    const [pencilItem, textItem] = barOf(bridge).items;
    drag(pencilItem, textItem, { after: true, axis: "y" });
    assert.deepEqual(stored(), [text, pencil, highlight]);
  });

  it("move the other way across a toolbar laid out right to left", async () => {
    const bridge = await withFavourites([pencil, text]);
    bridge.document.documentElement.dir = "rtl";
    const [first, second] = barOf(bridge).buttons;
    // The near half, on the left, is after it there.
    assert.deepEqual(drag(first, second).marked, ["pdflionDropAfter"]);
    assert.deepEqual(bridge.pdflion.storedToolSettings.at(-1)?.favourites, [text, pencil]);
  });

  it("stay as they are when dropped onto themselves, and leave other drags alone", async () => {
    const bridge = await withFavourites([pencil, text]);
    const [first, second] = barOf(bridge).buttons;
    drag(first, first, { after: true });
    assert.deepEqual(bridge.pdflion.storedToolSettings, []);

    // A file dragged over them, also after a favourite's drag whose end
    // never came, as when its button went.
    first.listeners.dragstart({ dataTransfer: { types: [], setData() {} } });
    let taken = false;
    second.listeners.dragover({
      dataTransfer: { types: ["Files"] },
      clientX: 110,
      clientY: 110,
      preventDefault: () => (taken = true),
    });
    assert.equal(taken, false);
  });

  it("show as pressed while their tool is on with their settings, as its option box shows them", async () => {
    const bridge = await withFavourites([pencil, highlight]);
    const { eventBus } = bridge.app;
    const [pencilButton, highlightButton] = barOf(bridge).buttons;
    const [pencilItem] = barOf(bridge).items;
    assert.deepEqual(pressed(pencilButton), { pressed: "false", toggled: false });

    Object.assign(bridge.params, {
      editorInkColor: { value: "#1e66f5" },
      editorInkThickness: { valueAsNumber: 5 },
      editorInkOpacity: { valueAsNumber: 0.35 },
    });
    eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    await settle();
    assert.deepEqual(pressed(pencilButton), { pressed: "true", toggled: true });
    assert.equal(pencilItem.attributes["aria-checked"], "true");
    assert.ok(pencilItem.classes.has("toggled"));
    assert.deepEqual(pressed(highlightButton), { pressed: "false", toggled: false });

    // The user moves a slider, which pdf.js passes on.
    bridge.params.editorInkThickness = { valueAsNumber: 6 };
    eventBus.dispatch("switchannotationeditorparams", { type: 22, value: 6 });
    await settle();
    assert.deepEqual(pressed(pencilButton), { pressed: "false", toggled: false });
    // A selected drawing's settings, which pdf.js shows.
    bridge.params.editorInkThickness = { valueAsNumber: 5 };
    eventBus.dispatch("annotationeditorparamschanged", { details: [[22, 5]] });
    await settle();
    assert.deepEqual(pressed(pencilButton), { pressed: "true", toggled: true });

    // Not while the eraser is on, in Pencil's ink mode.
    bridge.toolbar.find((element) => element.id === "pdflionEditorEraser").children[0].listeners.click();
    await settle();
    assert.deepEqual(pressed(pencilButton), { pressed: "false", toggled: false });

    eventBus.dispatch("switchannotationeditormode", { mode: 9 });
    await settle();
    assert.deepEqual(pressed(highlightButton), { pressed: "true", toggled: true });
    eventBus.dispatch("switchannotationeditorparams", { type: 31, value: "#53FFBC" });
    await settle();
    assert.deepEqual(pressed(highlightButton), { pressed: "false", toggled: false });
  });

  it("work only while pdf.js's drawing tools do", async () => {
    const bridge = loadBridge();
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, favourites: [pencil] };
    await bridge.load();
    const { buttons, items, moreButton } = barOf(bridge);
    const disabled = () => [buttons[0].disabled, items[0].disabled, moreButton.disabled];
    assert.deepEqual(disabled(), [true, true, true]);
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    assert.deepEqual(disabled(), [false, false, false]);
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: -1 });
    assert.deepEqual(disabled(), [true, true, true]);

    // Favourites that come later too.
    bridge.pdflion.toolSettingsListener?.({ eraser: { mode: "object", size: 10 }, favourites: [text] });
    assert.equal(barOf(bridge).buttons[0].disabled, true);
  });

  it("open a favourite's context menu, which removes it", async () => {
    const bridge = await withFavourites([pencil, text]);
    const { buttons, items } = barOf(bridge);
    for (const button of [buttons[1], items[0]]) {
      let prevented = false;
      button.listeners.contextmenu({ preventDefault: () => (prevented = true) });
      assert.ok(prevented, "Chromium shows no menu of its own");
    }
    assert.deepEqual(bridge.pdflion.favouriteMenus, [text, pencil]);
  });

  it("follow the favourites main sends every tab", async () => {
    const bridge = await withFavourites([pencil]);
    bridge.pdflion.toolSettingsListener?.({
      eraser: { mode: "object", size: 10 },
      favourites: [text, pencil, highlight],
    });
    const { buttons, items } = barOf(bridge);
    assert.deepEqual(
      [...buttons, ...items].map((/** @type {any} */ button) => button.children[1].textContent),
      [
        "Text, #E64553, 24 pt",
        "Pencil, #1E66F5, 5 pt, 35 %",
        "Highlight, #FFFF98, 12 pt",
        "Text, #E64553, 24 pt",
        "Pencil, #1E66F5, 5 pt, 35 %",
        "Highlight, #FFFF98, 12 pt",
      ],
    );
    // Without a toolbar to measure, all show there.
    assert.deepEqual(
      [...buttons, ...items].map((/** @type {any} */ button) => button.hidden),
      [false, false, false, true, true, true],
    );
  });

  it("go nowhere without pdf.js's toolbar", async () => {
    const bridge = loadBridge({ toolbar: false });
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, favourites: [pencil] };
    await bridge.load();
    assert.ok(!bridge.toolbar.some((element) => element.id === "pdflionFavourites"));
  });
});

describe("bridge.js Undo and Redo", () => {
  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @returns {string[]} the editing actions dispatched to pdf.js
   */
  const actions = (bridge) =>
    bridge.app.eventBus.dispatched
      .filter(([name]) => name === "editingaction")
      .map(([, data]) => data.name);

  it("leave them to Chromium without a drawing tool", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.equal(bridge.run("undo"), false);
    assert.equal(bridge.run("redo"), false);
    assert.deepEqual(actions(bridge), []);
  });

  it("send them to pdf.js while a drawing tool is on", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    assert.equal(bridge.run("undo"), true);
    assert.equal(bridge.run("redo"), true);
    // A checkbox has the focus, but no text is being typed.
    bridge.page.document.activeElement = { tagName: "INPUT", type: "checkbox" };
    assert.equal(bridge.run("undo"), true);
    assert.deepEqual(actions(bridge), ["undo", "redo", "undo"]);
  });

  for (const [description, typing] of [
    ["in a text field", { activeElement: { tagName: "INPUT", type: "text" } }],
    ["in a number field", { activeElement: { tagName: "INPUT", type: "number" } }],
    ["in a text area", { activeElement: { tagName: "TEXTAREA" } }],
    ["in editable content", { activeElement: { isContentEditable: true } }],
    ["in a Text box of pdf.js's", { isEditorHandlingKeyboard: true }],
  ]) {
    it(`leave typing ${description} to Chromium`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 3 });
      if ("activeElement" in typing) bridge.page.document.activeElement = typing.activeElement;
      if ("isEditorHandlingKeyboard" in typing) bridge.uiManager.isEditorHandlingKeyboard = true;
      assert.equal(bridge.run("undo"), false);
      assert.deepEqual(actions(bridge), []);
    });
  }
});

describe("bridge.js document bytes", () => {
  /**
   * Page 2, then page 1 of another document, as pdf.js's page tools describe them.
   * @param {Uint8Array} other
   */
  const pageInfos = (other) => [
    { document: null, includePages: [[1, 0]] },
    { document: other, includePages: [[0, 1]] },
  ];

  it("writes pdf.js's page changes", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ numPages: 2 });
    const other = new Uint8Array([5]);
    bridge.changePages([2, 1], pageInfos(other));
    storage.add(["pdfjs_internal_editor_0", {}]);
    storage.onSetModified();
    await bridge.run("save");
    assert.deepEqual([...bridge.pdflion.writes[0][1]], [7]);
    const [[, infos, copyLevels]] = named(bridge.calls, "extractPages");
    // Only viewer annotations, which pdf.js brings along itself.
    assert.equal(infos[0].document, null);
    assert.equal(infos[1].document, other);
    assert.equal(copyLevels, null);
  });

  it("brings typed form values along with pdf.js's page changes", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true, numPages: 2 });
    const other = new Uint8Array([5]);
    bridge.changePages([2, 1], pageInfos(other));
    storage.onSetModified();
    await bridge.run("save");
    const [[, infos]] = named(bridge.calls, "extractPages");
    assert.deepEqual([...infos[0].document], [1, 2, 3]);
    assert.deepEqual(infos[0].includePages, [[1, 0]]);
    assert.equal(infos[1].document, other);
  });

  it("writes the document as it was once page changes are undone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2 });
    bridge.changePages([2, 1]);
    bridge.changePages([1, 2]);
    assert.equal(await bridge.run("saveAs"), true);
    assert.deepEqual([...bridge.pdflion.writes[0][1]], [9]);
    assert.deepEqual(named(bridge.calls, "extractPages"), []);
  });
});

describe("bridge.js page tools", () => {
  it("count pages moved, copied or deleted as edits, until they're undone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    bridge.changePages([2, 1, 3]);
    bridge.changePages([1, 3]);
    // pdf.js keeps an order once it has changed one, even when it's undone.
    bridge.changePages([1, 2, 3]);
    assert.deepEqual(bridge.pdflion.edited, [true, true, false]);
  });

  it("leave each shown page cached at its place, where getPage() finds it", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 3 });
    /** pdf.js's cache of pages by their place, which a page's number updates. */
    const cache = new Map();
    class Page {
      #number = 0;
      get pageNumber() {
        return this.#number;
      }
      set pageNumber(number) {
        this.#number = number;
        cache.set(number, this);
      }
    }
    const [first, second, third] = [1, 2, 3].map((number) =>
      Object.assign(new Page(), { pageNumber: number }),
    );
    const { pdfViewer } = bridge.app;

    // Deleting page 2 moves page 3 to its place.
    third.pageNumber = 2;
    pdfViewer.pages = [first, third];
    bridge.changePages([1, 3]);
    assert.equal(cache.get(2), third);

    // Undoing it moves page 3 back. Page 2 keeps its number, so pdf.js leaves
    // page 3 cached at its place.
    third.pageNumber = 3;
    pdfViewer.pages = [first, second, third];
    bridge.changePages([1, 2, 3]);
    for (const [index, page] of [first, second, third].entries()) {
      assert.equal(cache.get(index + 1), page, `page ${index + 1}`);
    }
  });

  it("keep the document edited when its form changes are undone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ numPages: 2 });
    bridge.changePages([2, 1]);
    storage.onSetModified();
    storage.onResetModified();
    assert.deepEqual(bridge.pdflion.edited, [true, true, true]);
  });

  it("keep a document with an inserted page edited when its form changes are undone", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    await bridge.run("insertBlankPage");
    const storage = bridge.app.pdfDocument.annotationStorage;
    storage.onSetModified();
    storage.onResetModified();
    assert.deepEqual(bridge.pdflion.edited, [true, true, true]);
  });
});

describe("bridge.js save with page changes", () => {
  it("writes them, then shows the file as saved", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2 });
    bridge.changePages([2, 1]);
    bridge.app.page = 2;
    bridge.app.openedPages = 2;
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual([...bridge.pdflion.writes[0][1]], [7]);
    const [[, args]] = named(bridge.calls, "open");
    assert.deepEqual([...args.data], [7]);
    assert.equal(args.filename, "a.pdf");
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=auto");
    assert.equal(bridge.app.url, "/doc/t/a.pdf");
    assert.deepEqual(bridge.pdflion.edited, [true, false]);
    // pdf.js's page tools start afresh.
    assert.equal(bridge.app.pdfThumbnailViewer.hasStructuralChanges(), false);
    // The scripts hear of the save before the document is replaced.
    assert.deepEqual(
      bridge.calls.map(([name]) => name).filter((name) => /Save$|^open$/.test(name)),
      ["willSave", "didSave", "open"],
    );
  });

  it("shows the file under its new name after Save As", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2 });
    bridge.changePages([2, 1]);
    bridge.pdflion.answer = "/doc/u/Copy%20of%20a.pdf";
    assert.equal(await bridge.run("saveAs"), true);
    const [[, args]] = named(bridge.calls, "open");
    assert.equal(args.filename, "Copy of a.pdf");
    assert.equal(bridge.app.url, "/doc/u/Copy%20of%20a.pdf");
  });

  for (const [what, change] of [
    ["pages", (/** @type {any} */ bridge) => bridge.changePages([2, 3, 1])],
    [
      "form values",
      (/** @type {any} */ bridge) => bridge.app.pdfDocument.annotationStorage.onSetModified(),
    ],
  ]) {
    it(`keeps the document as it is, edited, when ${what} change during the save`, async () => {
      const bridge = loadBridge();
      await bridge.load();
      bridge.openDocument({ numPages: 3 });
      bridge.changePages([2, 1, 3]);
      bridge.pdflion.duringWrite = () => change(bridge);
      assert.equal(await bridge.run("save"), true);
      assert.deepEqual(named(bridge.calls, "open"), []);
      assert.equal(bridge.pdflion.edited.at(-1), true);
    });
  }

  it("stays saved when pdf.js can't show the saved file", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2 });
    bridge.changePages([2, 1]);
    bridge.app.failNextOpen = true;
    assert.equal(await bridge.run("save"), true);
    assert.equal(named(bridge.calls, "console.error").length, 1);
    assert.equal(bridge.pdflion.edited.at(-1), false);
  });
});

describe("bridge.js Add file", () => {
  /**
   * What pdf.js's Add file hands onSaveAndLoad() for a file of its own: the
   * open document, then the file, to insert after the first page.
   */
  const addition = () => ({
    pageInfos: [{ document: null }, { document: new Uint8Array([5]), insertAfter: 0 }],
    copyLevels: null,
  });

  /**
   * Opens a two-page document, whose pages after adding a file are `openedPages`.
   * @param {object} [options] for openDocument()
   */
  async function withDocument(options = {}, openedPages = 4) {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2, ...options });
    bridge.app.openedPages = openedPages;
    return bridge;
  }

  it("adds the file's pages, shows the first, and counts them as edits", async () => {
    const bridge = await withDocument();
    const data = addition();
    assert.equal(await bridge.app.onSaveAndLoad({ source: {}, data }), true);
    const [[, pageInfos, copyLevels]] = named(bridge.calls, "extractPages");
    assert.equal(pageInfos, data.pageInfos);
    assert.equal(copyLevels, null);
    const [[, args]] = named(bridge.calls, "open");
    assert.deepEqual([...args.data], [7]);
    assert.equal(args.filename, "a.pdf");
    assert.equal(bridge.app.initialBookmark, "page=2&zoom=auto");
    assert.equal(bridge.app.url, "/doc/t/a.pdf");
    assert.deepEqual(bridge.pdflion.edited, [true]);
    assert.equal(bridge.stopWaiting.clicks, 0);
  });

  it("brings typed form values along", async () => {
    const bridge = await withDocument({ formData: true });
    await bridge.app.onSaveAndLoad({ data: addition() });
    const [[, pageInfos]] = named(bridge.calls, "extractPages");
    assert.deepEqual([...pageInfos[0].document], [1, 2, 3]);
    assert.deepEqual([...pageInfos[1].document], [5]);
  });

  it("goes back to the document as it was, and says so, when the file adds no pages", async () => {
    const bridge = await withDocument({}, 2);
    assert.equal(await bridge.app.onSaveAndLoad({ data: addition() }), false);
    assert.deepEqual(
      named(bridge.calls, "open").map(([, args]) => [...args.data]),
      [[7], [9]],
    );
    assert.deepEqual(bridge.pdflion.dialogs, [["failed", undefined]]);
    assert.equal(bridge.pdflion.edited.at(-1), false);
    assert.equal(bridge.stopWaiting.clicks, 1);
  });

  it("changes nothing, and says so, when pdf.js can't make the new document", async () => {
    const bridge = await withDocument();
    bridge.app.pdfDocument.extractPages = async () => null;
    assert.equal(await bridge.app.onSaveAndLoad({ data: addition() }), false);
    assert.deepEqual(named(bridge.calls, "open"), []);
    assert.deepEqual(bridge.pdflion.dialogs, [["failed", undefined]]);
    assert.equal(bridge.stopWaiting.clicks, 1);
  });

  for (const [description, options, answer, reason] of [
    [
      "refuses a document with a password",
      { info: { EncryptFilterName: "Standard" } },
      true,
      "locked-encrypted",
    ],
    [
      "leaves a signed document if the user says so",
      { info: { IsSignaturesPresent: true } },
      false,
      "signed",
    ],
  ]) {
    it(/** @type {string} */ (description), async () => {
      const bridge = await withDocument(/** @type {object} */ (options));
      bridge.pdflion.dialogAnswer = /** @type {boolean} */ (answer);
      assert.equal(await bridge.app.onSaveAndLoad({ data: addition() }), false);
      assert.deepEqual(bridge.pdflion.dialogs, [[reason, undefined]]);
      assert.deepEqual(named(bridge.calls, "extractPages"), []);
      assert.equal(bridge.stopWaiting.clicks, 1);
    });
  }

  it("doesn't run during a save", async () => {
    const bridge = await withDocument();
    bridge.app.pdfDocument.annotationStorage.onSetModified();
    /** @type {Promise<unknown> | undefined} */
    let adding;
    bridge.pdflion.duringWrite = () => {
      adding = bridge.app.onSaveAndLoad({ data: addition() });
    };
    await bridge.run("save");
    assert.equal(await adding, false);
    assert.equal(bridge.stopWaiting.clicks, 1);
    assert.deepEqual(named(bridge.calls, "extractPages"), []);
  });
});

describe("bridge.js page tools of a locked document", () => {
  /** @param {object} [options] for openDocument() */
  async function withLocked(options = { info: { EncryptFilterName: "Standard" }, numPages: 2 }) {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument(options);
    await settle();
    return bridge;
  }

  for (const [description, options] of [
    ["with a password", { info: { EncryptFilterName: "Standard" } }],
    ["that are pure XFA forms", { isPureXfa: true }],
  ]) {
    it(`are hidden for documents ${description}`, async () => {
      const bridge = await withLocked(options);
      assert.ok(bridge.outerContainer.classes.has("pdflionPagesLocked"));
    });
  }

  it("show for other documents", async () => {
    const bridge = await withLocked({});
    assert.ok(!bridge.outerContainer.classes.has("pdflionPagesLocked"));
  });

  it("keep thumbnails from being dragged, but not from being clicked", async () => {
    const bridge = await withLocked();
    const image = element(THUMBNAIL_IMAGE);
    assert.ok(bridge.fire("pointerdown", { target: image }).stopped);
    assert.ok(!bridge.fire("pointerdown", { target: image, button: 2 }).stopped);
    assert.ok(!bridge.fire("click", { target: image }).stopped);
    bridge.fire("pointermove", { target: image, clientX: 50 });
    await settle();
    assert.deepEqual(bridge.pdflion.dialogs, []);
  });

  it("keep files from being dropped on the thumbnails", async () => {
    const bridge = await withLocked();
    assert.ok(bridge.fire("dragenter", { target: element(THUMBNAILS) }).stopped);
    assert.ok(!bridge.fire("dragenter", { target: element("#viewerContainer") }).stopped);
  });

  it("say why Copy, Cut and Delete can't change pages", async () => {
    const bridge = await withLocked();
    const item = element(PAGE_CHANGE_ITEMS);
    const click = bridge.fire("click", { target: item });
    assert.ok(click.stopped && click.prevented);
    await settle();
    assert.deepEqual(bridge.pdflion.dialogs, [["locked-encrypted", undefined]]);
    assert.equal(item.clicks, 0);
  });

  it("leave the pages of other documents to pdf.js", async () => {
    const bridge = await withLocked({ numPages: 2 });
    bridge.page.document.checked = true;
    assert.ok(!bridge.fire("pointerdown", { target: element(THUMBNAIL_IMAGE) }).stopped);
    assert.ok(!bridge.fire("dragenter", { target: element(THUMBNAILS) }).stopped);
    assert.ok(!bridge.fire("click", { target: element(PAGE_CHANGE_ITEMS) }).stopped);
    assert.ok(!bridge.fire("keydown", { target: element(THUMBNAILS), key: "Delete" }).stopped);
    assert.ok(!bridge.fire("change", { target: element(ADD_FILE_PICKER) }).stopped);
    assert.ok(!bridge.fire("drop", { target: element(TAKING_FILES) }).stopped);
  });
});

describe("bridge.js page tools of a signed document", () => {
  /** @param {boolean} answer what the user answers to the prompt */
  async function withSigned(answer = true) {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ info: { IsSignaturesPresent: true }, numPages: 2 });
    await settle();
    bridge.pdflion.dialogAnswer = answer;
    return bridge;
  }

  /** @param {any} bridge */
  const asked = (bridge) => bridge.pdflion.dialogs.map(([reason]) => reason);

  it("ask once a press on a thumbnail turns into a drag, which they drop", async () => {
    const bridge = await withSigned();
    const image = element(THUMBNAIL_IMAGE);
    // A click goes to its page.
    assert.ok(bridge.fire("pointerdown", { target: image, clientX: 10, clientY: 10 }).stopped);
    bridge.fire("pointermove", { clientX: 13, clientY: 15 });
    bridge.fire("pointerup", {});
    bridge.fire("pointermove", { clientX: 40, clientY: 40 });
    await settle();
    assert.deepEqual(asked(bridge), []);

    bridge.fire("pointerdown", { target: image, clientX: 10, clientY: 10 });
    bridge.fire("pointermove", { pointerId: 2, clientX: 40, clientY: 40 });
    await settle();
    assert.deepEqual(asked(bridge), []);
    bridge.fire("pointermove", { clientX: 10, clientY: 16 });
    bridge.fire("pointermove", { clientX: 10, clientY: 30 });
    await settle();
    assert.deepEqual(asked(bridge), ["signed"]);

    // The next drag moves pages.
    assert.ok(!bridge.fire("pointerdown", { target: image }).stopped);
  });

  it("keep dropping drags while the user says no", async () => {
    const bridge = await withSigned(false);
    const image = element(THUMBNAIL_IMAGE);
    bridge.fire("pointerdown", { target: image });
    bridge.fire("pointermove", { clientX: 30 });
    await settle();
    assert.ok(bridge.fire("pointerdown", { target: image }).stopped);
  });

  it("hold back Copy, Cut and Delete until the user agrees, then go ahead", async () => {
    const bridge = await withSigned();
    const item = element(PAGE_CHANGE_ITEMS);
    const click = bridge.fire("click", { target: item });
    assert.ok(click.stopped && click.prevented);
    await settle();
    assert.deepEqual(asked(bridge), ["signed"]);
    assert.equal(item.clicks, 1);
    // Only the first change asks.
    assert.ok(!bridge.fire("click", { target: item }).stopped);
  });

  it("drop Copy, Cut and Delete when the user says no", async () => {
    const bridge = await withSigned(false);
    const item = element(PAGE_CHANGE_ITEMS);
    bridge.fire("click", { target: item });
    await settle();
    assert.equal(item.clicks, 0);
    assert.ok(bridge.fire("click", { target: item }).stopped);
  });

  it("hold back the keys that change checked pages in the thumbnails", async () => {
    const bridge = await withSigned();
    const thumbnails = element(THUMBNAILS);
    for (const [key, modifiers] of [
      ["Delete", {}],
      ["c", {}],
      ["x", { altKey: true }],
    ]) {
      assert.ok(!bridge.fire("keydown", { target: thumbnails, key, ...modifiers }).stopped, key);
    }
    // Nothing checked, nothing to change.
    assert.ok(!bridge.fire("keydown", { target: thumbnails, key: "Delete" }).stopped);

    bridge.page.document.checked = true;
    assert.ok(!bridge.fire("keydown", { target: element(), key: "Delete" }).stopped);
    const keydown = bridge.fire("keydown", { target: thumbnails, key: "x", metaKey: true });
    assert.ok(keydown.stopped && keydown.prevented);
    await settle();
    assert.deepEqual(asked(bridge), ["signed"]);
    const [repeated] = thumbnails.dispatched;
    assert.equal(repeated.type, "keydown");
    assert.equal(repeated.key, "x");
    assert.equal(repeated.metaKey, true);
    assert.equal(repeated.bubbles, true);
  });

  it("hold back files chosen with Add file", async () => {
    const bridge = await withSigned();
    const picker = element(ADD_FILE_PICKER);
    assert.ok(bridge.fire("change", { target: picker }).stopped);
    await settle();
    assert.deepEqual(
      picker.dispatched.map(({ type }) => type),
      ["change"],
    );
  });

  it("forget files chosen with Add file when the user says no", async () => {
    const bridge = await withSigned(false);
    const picker = element(ADD_FILE_PICKER);
    bridge.fire("change", { target: picker });
    await settle();
    assert.deepEqual(picker.dispatched, []);
    assert.equal(picker.value, "");
  });

  for (const [answer, outcome] of [
    [true, "drop them where they were dropped"],
    [false, "end pdf.js's drag"],
  ]) {
    it(`hold back files dropped on the thumbnails, then ${outcome}`, async () => {
      const bridge = await withSigned(answer);
      const thumbnails = element(TAKING_FILES);
      const file = { name: "more.pdf" };
      const drop = bridge.fire("drop", {
        target: thumbnails,
        clientX: 20,
        clientY: 30,
        dataTransfer: { files: [file] },
      });
      assert.ok(drop.stopped && drop.prevented);
      await settle();
      const [event] = thumbnails.dispatched;
      if (answer) {
        assert.equal(event.type, "drop");
        assert.deepEqual([event.clientX, event.clientY], [20, 30]);
        assert.equal(event.dataTransfer.files[0], file);
      } else {
        assert.equal(event.type, "dragleave");
        assert.deepEqual([event.clientX, event.clientY], [-1, -1]);
      }
    });
  }

  it("ask once at a time", async () => {
    const bridge = await withSigned();
    bridge.fire("click", { target: element(PAGE_CHANGE_ITEMS) });
    bridge.fire("change", { target: element(ADD_FILE_PICKER) });
    await settle();
    assert.deepEqual(asked(bridge), ["signed"]);
  });
});

describe("bridge.js saving a new file", () => {
  /** @param {object} [options] for openDocument() */
  async function withDocument(options = {}) {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument({ numPages: 2, ...options });
    return bridge;
  }

  /** @param {any} bridge @param {object} [data] what Add file hands onSaveAndLoad() */
  async function addFile(bridge) {
    bridge.app.openedPages = bridge.app.pdfViewer.pagesCount + 1;
    const pageInfos = [{ document: null }, { document: new Uint8Array([5]), insertAfter: 0 }];
    assert.equal(await bridge.app.onSaveAndLoad({ data: { pageInfos, copyLevels: null } }), true);
  }

  const RICH = {
    info: { Title: "Report", Language: "de-CH" },
    holds: { metadata: {}, layers: ["7R"], pageMode: "UseOutlines", pageLabels: ["i", "ii"] },
  };

  it("asks first what the file would lose, as a single file", async () => {
    const bridge = await withDocument(RICH);
    bridge.changePages([2, 1]);
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual(bridge.pdflion.dialogs, [
      ["rewrite", ["xmp", "layers", "viewer-settings", "language"]],
    ]);
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("also names the Info dictionary and page labels after Add file", async () => {
    const bridge = await withDocument(RICH);
    await addFile(bridge);
    await bridge.run("save");
    assert.deepEqual(bridge.pdflion.dialogs, [
      ["rewrite", ["xmp", "layers", "viewer-settings", "language", "info", "page-labels"]],
    ]);
  });

  it("also names them for copied pages with typed form values", async () => {
    const bridge = await withDocument({ ...RICH, formData: true });
    bridge.changePages(
      [1, 2, 1],
      [
        { document: null, includePages: [0, 1] },
        { document: null, includePages: [0] },
      ],
    );
    await bridge.run("save");
    assert.deepEqual(bridge.pdflion.dialogs[0][1].slice(-2), ["info", "page-labels"]);
  });

  it("asks too after a page change that brought moved pages along", async () => {
    const bridge = await withDocument(RICH);
    bridge.changePages([2, 1]);
    bridge.app.openedPages = 3;
    assert.equal(await bridge.run("insertBlankPage"), true);
    assert.deepEqual(bridge.pdflion.dialogs, []);
    await bridge.run("save");
    assert.deepEqual(bridge.pdflion.dialogs, [
      ["rewrite", ["xmp", "layers", "viewer-settings", "language"]],
    ]);
  });

  it("saves nothing when the user cancels, and asks again next time", async () => {
    const bridge = await withDocument(RICH);
    bridge.changePages([2, 1]);
    bridge.pdflion.dialogAnswer = false;
    assert.equal(await bridge.run("save"), false);
    assert.deepEqual(bridge.pdflion.writes, []);
    assert.equal(bridge.pdflion.edited.at(-1), true);
    bridge.pdflion.dialogAnswer = true;
    assert.equal(await bridge.run("save"), true);
    assert.equal(bridge.pdflion.dialogs.length, 2);
  });

  it("asks about each item once", async () => {
    const bridge = await withDocument(RICH);
    bridge.changePages([2, 1]);
    // Save As, cancelled after the prompt.
    bridge.pdflion.answer = null;
    assert.equal(await bridge.run("saveAs"), false);
    bridge.pdflion.answer = "/doc/t/a.pdf";
    assert.equal(await bridge.run("save"), true);
    assert.equal(bridge.pdflion.dialogs.length, 1);
  });

  it("asks nothing when the file holds none of it", async () => {
    const bridge = await withDocument();
    bridge.changePages([2, 1]);
    await bridge.run("save");
    await addFile(bridge);
    await bridge.run("save");
    assert.deepEqual(bridge.pdflion.dialogs, []);
  });

  it("asks nothing for an inserted page, which goes after the file", async () => {
    const bridge = await withDocument(RICH);
    await bridge.run("insertBlankPage");
    assert.equal(await bridge.run("save"), true);
    assert.deepEqual(bridge.pdflion.dialogs, []);
  });

  it("asks nothing once the file is saved without it", async () => {
    const bridge = await withDocument({ holds: { metadata: {} } });
    bridge.changePages([2, 1]);
    await bridge.run("save");
    // The saved file, reopened, has no XMP metadata. Nor would this one.
    bridge.app.pdfDocument.numPages = 2;
    bridge.changePages([2, 1]);
    await bridge.run("save");
    assert.equal(bridge.pdflion.dialogs.length, 1);
  });

  for (const [item, options] of [
    ["xmp", { holds: { metadata: {} } }],
    ["layers", { holds: { layers: ["7R"] } }],
    ["scripts", { holds: { jsActions: {} } }],
    ["viewer-settings", { holds: { viewerPreferences: {} } }],
    ["viewer-settings", { holds: { openAction: { dest: [] } } }],
    ["viewer-settings", { holds: { pageMode: "FullScreen" } }],
    ["viewer-settings", { holds: { pageLayout: "TwoColumnLeft" } }],
    ["tagging", { holds: { markInfo: new Map([["Marked", true]]) } }],
    ["language", { info: { Language: "en-US" } }],
    ["info", { info: { Author: "Ada" } }],
    ["info", { info: { Keywords: "lion" } }],
    ["page-labels", { holds: { pageLabels: ["A-1"] } }],
  ]) {
    it(`finds ${item} in ${JSON.stringify(options)}`, async () => {
      const bridge = await withDocument(options);
      await addFile(bridge);
      await bridge.run("save");
      assert.deepEqual(bridge.pdflion.dialogs, [["rewrite", [item]]]);
    });
  }

  for (const [what, options] of [
    ["tags that aren't marked", { holds: { markInfo: new Map([["Marked", false]]) } }],
    ["Info entries other than the title, author, subject and keywords", { info: { Producer: "TeX" } }],
  ]) {
    it(`doesn't count ${what}`, async () => {
      const bridge = await withDocument(options);
      await addFile(bridge);
      await bridge.run("save");
      assert.deepEqual(bridge.pdflion.dialogs, []);
    });
  }
});

describe("bridge.js in a frame", () => {
  it("initialises on webviewerloaded at the embedding page, for its own viewer", async () => {
    const bridge = loadBridge({ embedded: true });
    // Another frame's viewer, whose event the page gets too.
    bridge.embedder.listeners.get("webviewerloaded")?.({ detail: { source: {} } });
    assert.equal(bridge.page.options, null);
    await bridge.load();
    assert.equal(bridge.page.options.enableSplitMerge, true);
    // It stops listening there.
    assert.equal(bridge.embedder.listeners.has("webviewerloaded"), false);
  });

  it("listens at its own document without a page it can reach", async () => {
    const bridge = loadBridge();
    assert.equal(bridge.embedder.listeners.size, 0);
    await bridge.load();
    assert.equal(bridge.page.options.defaultUrl, "");
  });
});

describe("bridge.js without a native menu", () => {
  const WEB = { nativeMenu: false };

  it("leaves pdf.js the shortcuts a native menu would take", async () => {
    const bridge = loadBridge({ host: WEB });
    await bridge.load();
    for (const key of ["o", "s", "p", "f", "+", "0"]) {
      assert.equal(bridge.keepsFromPdfjs({ key, metaKey: true }), false, key);
    }
  });

  it("adds Undo and Redo before the drawing tools, which work while one is on", async () => {
    const bridge = loadBridge({ host: WEB });
    await bridge.load();
    const group = bridge.toolbar.find((element) => element.id === "pdflionUndoRedo");
    // Then the tools' button, for the toolbar's narrow steps.
    const tools = bridge.toolbar.find((element) => element.id === "pdflionTools");
    assert.equal(bridge.toolbar.indexOf(group) + 1, bridge.toolbar.indexOf(tools));
    assert.equal(
      bridge.toolbar.indexOf(tools) + 1,
      bridge.toolbar.indexOf(bridge.editorModeButtons),
    );
    const [undo, redo] = group.children;
    assert.deepEqual([undo.id, redo.id], ["pdflionUndo", "pdflionRedo"]);
    assert.ok(!group.hidden, "they always show, so that the toolbar doesn't shift");
    assert.deepEqual([undo.disabled, redo.disabled], [true, true]);

    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    assert.deepEqual([undo.disabled, redo.disabled], [false, false]);
    undo.listeners.click();
    redo.listeners.click();
    const actions = bridge.app.eventBus.dispatched.filter(([name]) => name === "editingaction");
    assert.deepEqual(
      actions.map(([, data]) => data.name),
      ["undo", "redo"],
    );
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 0 });
    assert.ok(!group.hidden);
    assert.deepEqual([undo.disabled, redo.disabled], [true, true]);
  });

  it("adds no Undo and Redo where a native menu has them", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.ok(!bridge.toolbar.some((element) => element.id === "pdflionUndoRedo"));
    assert.equal(bridge.keepsFromPdfjs({ key: "s", metaKey: true }), true);
  });

  it("adds the host's Open…, New and About to the ⋮ menu", async () => {
    /** @type {string[]} */
    const asked = [];
    const bridge = loadBridge({
      host: {
        showOpenPanel: () => asked.push("open"),
        newDocument: () => asked.push("new"),
        showAbout: () => asked.push("about"),
      },
    });
    await bridge.load();
    const items = bridge.menuContainer.children;
    const ids = items.map((item) => item.id ?? item.className);
    assert.deepEqual(ids, [
      // What the toolbar's narrowest steps move there.
      "pdflionVisibleTiny",
      // Pen-only drawing, a setting for every tool, and the pages' colours.
      "pdflionSecondaryPenOnly",
      "horizontalToolbarSeparator",
      "pdflionPageColors",
      "horizontalToolbarSeparator",
      "pdflionSecondaryOpen",
      "pdflionSecondaryNew",
      "horizontalToolbarSeparator",
      "secondaryDownload",
      "pdflionSecondaryRecognizeText",
      "pdflionSecondaryOcrLanguages",
      "horizontalToolbarSeparator",
      "pdflionSecondaryAbout",
    ]);
    for (const id of ["pdflionSecondaryOpen", "pdflionSecondaryNew", "pdflionSecondaryAbout"]) {
      items.find((item) => item.id === id).listeners.click();
    }
    assert.deepEqual(asked, ["open", "new", "about"]);
    assert.equal(named(bridge.calls, "secondaryToolbar.close").length, 3);
  });
});

describe("bridge.js Share", () => {
  /** @param {object} [host] more of the host */
  async function sharing(host = {}) {
    /** @type {(Uint8Array | null)[]} */
    const shared = [];
    const bridge = loadBridge({
      host: {
        share: async (/** @type {Uint8Array | null} */ bytes) => {
          shared.push(bytes);
          return true;
        },
        ...host,
      },
    });
    await bridge.load();
    return { bridge, shared };
  }

  it("adds Share where Download is, in the toolbar and in the ⋮ menu", async () => {
    const { bridge, shared } = await sharing();
    const at = bridge.toolbar.indexOf(bridge.downloadButton);
    assert.equal(bridge.toolbar[at - 1].id, "pdflionShareButton");
    const items = bridge.menuContainer.children;
    assert.equal(items[items.indexOf(bridge.secondaryDownload) - 1].id, "pdflionSecondaryShare");

    bridge.openDocument();
    bridge.toolbar[at - 1].listeners.click();
    await settle();
    // Saved, so the host shares what it keeps.
    assert.deepEqual(shared, [null]);
  });

  it("saves changes first, and hands over the document if that fails", async () => {
    const { bridge, shared } = await sharing();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    assert.equal(await bridge.run("share"), true);
    assert.deepEqual(shared, [null]);
    assert.equal(bridge.pdflion.writes.length, 1);

    storage.onSetModified();
    bridge.pdflion.answer = null;
    assert.equal(await bridge.run("share"), true);
    assert.deepEqual([...(/** @type {Uint8Array} */ (shared[1]))], [1, 2, 3]);
  });

  it("shows the host's status, whose click shares", async () => {
    /** @type {((status: string | null) => void) | null} */
    let report = null;
    const { bridge, shared } = await sharing({
      onSaveStatus: (/** @type {(status: string | null) => void} */ callback) => {
        report = callback;
      },
    });
    const [status] = bridge.toolbarRight.children;
    assert.equal(status.id, "pdflionSaveStatus");
    assert.equal(status.hidden, true);
    /** @type {Function} */ (report)("Not in Files");
    assert.equal(status.hidden, false);
    assert.equal(status.children[0].textContent, "Not in Files");
    bridge.openDocument();
    status.listeners.click();
    await settle();
    assert.equal(shared.length, 1);
    /** @type {Function} */ (report)(null);
    assert.equal(status.hidden, true);
  });

  it("adds neither for a host that doesn't share", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.ok(!bridge.toolbar.some((element) => element.id === "pdflionShareButton"));
    assert.equal(bridge.toolbarRight.children.length, 0);
  });
});

describe("bridge.js changes to annotations", () => {
  it("counts a stroke of Pencil's open drawing, which isn't an annotation yet", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    bridge.app.eventBus.dispatch("annotationeditoruimanager", { uiManager: bridge.uiManager });
    // Another change to an empty storage is undone.
    bridge.uiManager.undo();
    assert.deepEqual(bridge.pdflion.edited, []);
    bridge.uiManager.addCommands({ type: 41 });
    assert.deepEqual(bridge.pdflion.edited, [true]);
    // pdf.js still gets them.
    assert.deepEqual(named(bridge.calls, "ui.addCommands"), [["ui.addCommands", { type: 41 }]]);
  });

  it("counts changes to annotations that are saved already", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument();
    bridge.app.eventBus.dispatch("annotationeditoruimanager", { uiManager: bridge.uiManager });
    storage.add(["pdfjs_internal_editor_0", {}]);
    storage.onSetModified();
    await bridge.run("save");
    assert.equal(bridge.pdflion.edited.at(-1), false);
    // A drawing moved: pdf.js's storage doesn't hear of it.
    bridge.uiManager.addCommands({ type: 0 });
    assert.equal(bridge.pdflion.edited.at(-1), true);
  });

  it("ends each of Pencil's strokes as a drawing, a task after its lift or at the next press", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const bridge = loadBridge();
    await bridge.load();
    bridge.openDocument();
    /** @type {number[]} */
    const ended = [];
    bridge.uiManager.getLayer = (/** @type {number} */ index) => ({
      commitOrRemove: () => ended.push(index),
    });
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });
    const unselected = () => named(bridge.calls, "ui.unselectAll").length;
    const before = unselected();

    bridge.fire("pointerup", {});
    assert.deepEqual(ended, []);
    t.mock.timers.tick(0);
    assert.deepEqual(ended, [0]);
    assert.equal(unselected() - before, 1);

    // The browser may run the next press first, which would add its stroke
    // to the drawing.
    bridge.fire("pointerup", {});
    bridge.fire("pointerdown", {});
    assert.deepEqual(ended, [0, 0]);
    t.mock.timers.tick(0);
    assert.deepEqual(ended, [0, 0]);
    assert.equal(unselected() - before, 2);

    // A second finger lifting while a stroke is drawn ends nothing.
    bridge.document.drawing = true;
    bridge.fire("pointerup", {});
    bridge.fire("pointerdown", {});
    t.mock.timers.tick(0);
    assert.deepEqual(ended, [0, 0]);
  });

  it("ends Pencil's open drawing before saving, so that it's saved, and unselects nothing", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ numPages: 2 });
    /** @type {number[]} */
    const ended = [];
    bridge.uiManager.getLayer = (/** @type {number} */ index) => ({
      commitOrRemove: () => ended.push(index),
    });
    storage.onSetModified();
    await bridge.run("save");
    assert.deepEqual(ended, [0, 1]);
    assert.deepEqual(named(bridge.calls, "ui.unselectAll"), []);
  });
});

describe("bridge.js view", () => {
  /**
   * @param {number} page
   * @param {number | string} scale
   * @returns {{ location: object }} pdf.js's updateviewarea event
   */
  const viewArea = (page, scale) => ({
    location: { pageNumber: page, scale, left: -8.4, top: 700.2, rotation: 0, pdfOpenParams: "#x" },
  });

  it("tells a host with setView where the document is, at most every 500 ms", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    /** @type {object[]} */
    const views = [];
    const bridge = loadBridge({ host: { setView: (/** @type {object} */ view) => views.push({ ...view }) } });
    await bridge.load();
    bridge.app.eventBus.dispatch("updateviewarea", viewArea(2, 100));
    bridge.app.eventBus.dispatch("updateviewarea", viewArea(3, "page-fit"));
    t.mock.timers.tick(499);
    assert.deepEqual(views, []);
    t.mock.timers.tick(1);
    assert.deepEqual(views, [{ page: 3, zoom: "page-fit", left: -8.4, top: 700.2 }]);

    // Not before pdf.js has shown the document where it opens, nor in
    // Presentation Mode.
    bridge.app.isInitialViewSet = false;
    bridge.app.eventBus.dispatch("updateviewarea", viewArea(4, 100));
    bridge.app.isInitialViewSet = true;
    bridge.app.pdfViewer.isInPresentationMode = true;
    bridge.app.eventBus.dispatch("updateviewarea", viewArea(5, 100));
    t.mock.timers.tick(1000);
    assert.equal(views.length, 1);
  });

  it("tells a host without setView nothing", async () => {
    const bridge = loadBridge();
    await bridge.load();
    assert.doesNotThrow(() => bridge.app.eventBus.dispatch("updateviewarea", viewArea(2, 100)));
  });
});

describe("bridge.js autosave", () => {
  const AUTOSAVE = { autosave: true };

  /** @param {object} [options] for openDocument() */
  async function autosaving(options = {}) {
    const bridge = loadBridge({ host: AUTOSAVE });
    await bridge.load();
    const storage = bridge.openDocument(options);
    return { bridge, storage };
  }

  it("saves 2 s after the last change to form values or annotations", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge, storage } = await autosaving({ formData: true });
    storage.onSetModified();
    t.mock.timers.tick(1999);
    assert.equal(bridge.pdflion.writes.length, 0);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 1);
    assert.equal(bridge.pdflion.edited.at(-1), false);
  });

  it("waits longer for larger documents, up to 30 s", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const body = new Uint8Array(45_000_000);
    const bridge = loadBridge({
      host: AUTOSAVE,
      fetch: async () =>
        new Response(body, { headers: { "Content-Length": String(body.length), ETag: '"1"' } }),
    });
    await bridge.load();
    await bridge.app.open({ url: "/doc/t/a.pdf" });
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    // 2 s, and 1 s for each 10 MB.
    t.mock.timers.tick(5999);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 0);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("waits 30 s after page changes, and longer while pdf.js offers to undo them", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge } = await autosaving({ numPages: 2 });
    bridge.changePages([2, 1]);
    bridge.undoBar.classes.delete("hidden");
    t.mock.timers.tick(30_000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 0);
    bridge.undoBar.classes.add("hidden");
    t.mock.timers.tick(30_000);
    for (let i = 0; i < 5; i++) await settle();
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("waits while a stroke is being drawn", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge, storage } = await autosaving({ formData: true });
    storage.onSetModified();
    bridge.document.drawing = true;
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 0);
    bridge.document.drawing = false;
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("waits while a menu of the toolbar is open, which saving would close", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge, storage } = await autosaving({ formData: true });
    await settle();
    const [button, menu] = /** @type {any} */ (bridge.toolbar.find((element) => element.id === "pdflionInsertPage"))
      .children;
    storage.onSetModified();
    button.listeners.click();
    assert.equal(menu.classes.has("hidden"), false);
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 0);
    assert.equal(button.disabled, false, "its button stays enabled");
    button.listeners.click();
    t.mock.timers.tick(2000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("saves at once when the page is hidden, and for saveNow", async () => {
    const { bridge, storage } = await autosaving({ formData: true });
    storage.onSetModified();
    bridge.document.visibilityState = "hidden";
    bridge.document.listeners.visibilitychange();
    await settle();
    assert.equal(bridge.pdflion.writes.length, 1);

    storage.onSetModified();
    assert.equal(await bridge.run("saveNow"), true);
    assert.equal(bridge.pdflion.writes.length, 2);
    // Nothing to save is saved already.
    assert.equal(await bridge.run("saveNow"), true);
    assert.equal(bridge.pdflion.writes.length, 2);
  });

  it("doesn't save by itself for a host that saves on Save", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const bridge = loadBridge();
    await bridge.load();
    const storage = bridge.openDocument({ formData: true });
    storage.onSetModified();
    t.mock.timers.tick(60_000);
    await settle();
    assert.equal(bridge.pdflion.writes.length, 0);
  });

  it("asks what saving drops before a page change, not when it saves", async () => {
    const { bridge } = await autosaving({ numPages: 2, holds: { metadata: {} } });
    await settle();
    // A press on a thumbnail, which pdf.js would drag, waits for the answer.
    const press = bridge.fire("pointerdown", {
      target: element("#thumbnailsView > .thumbnail > .thumbnailImageContainer"),
    });
    assert.equal(press.stopped, true);
    bridge.fire("pointermove", { clientX: 20, clientY: 0 });
    await settle();
    assert.deepEqual(bridge.pdflion.dialogs, [["rewrite", ["xmp"]]]);

    // Agreed, the next drag goes ahead, and saving doesn't ask again.
    const next = bridge.fire("pointerdown", {
      target: element("#thumbnailsView > .thumbnail > .thumbnailImageContainer"),
    });
    assert.equal(next.stopped, false);
    bridge.changePages([2, 1]);
    assert.equal(await bridge.run("saveNow"), true);
    assert.equal(bridge.pdflion.dialogs.length, 1);
    assert.equal(bridge.pdflion.writes.length, 1);
  });

  it("drops a page change whose loss the user doesn't agree to", async () => {
    const { bridge } = await autosaving({ numPages: 2, holds: { metadata: {} } });
    await settle();
    bridge.pdflion.dialogAnswer = false;
    const item = element("#viewsManagerStatusActionCopy, #viewsManagerStatusActionCut, #viewsManagerStatusActionDelete");
    const click = bridge.fire("click", { target: item });
    assert.equal(click.prevented, true);
    await settle();
    assert.deepEqual(bridge.pdflion.dialogs, [["rewrite", ["xmp"]]]);
    assert.equal(item.clicks, 0);
  });
});

describe("bridge.js pen-only drawing", () => {
  /** A page of the document, as pdf.js shows it. */
  const PAGE = "#viewerContainer .page[data-page-number]";

  /**
   * @param {object} [settings] what main has of pen-only drawing
   * @returns {Promise<ReturnType<typeof loadBridge>>}
   */
  const withPenOnly = async (settings = {}) => {
    const bridge = loadBridge();
    bridge.pdflion.toolSettings = {
      eraser: { mode: "object", size: 10 },
      favourites: [],
      ...settings,
    };
    await bridge.load();
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    await settle();
    return bridge;
  };

  /**
   * @param {ReturnType<typeof loadBridge>} bridge
   * @param {object} pointer the press's
   * @param {boolean} [onPage]
   * @returns {any} the press, which records whether it was stopped
   */
  const press = (bridge, pointer, onPage = true) => {
    const down = {
      target: Object.assign(element(...(onPage ? [PAGE] : [])), { dataset: { pageNumber: "1" } }),
      button: 0,
      pointerId: 4,
      clientX: 10,
      clientY: 10,
      stopped: false,
      prevented: false,
      ...pointer,
    };
    Object.assign(down, {
      stopPropagation: () => (down.stopped = true),
      preventDefault: () => (down.prevented = true),
    });
    bridge.viewerContainer.listeners.pointerdown(down);
    return down;
  };

  /** @param {ReturnType<typeof loadBridge>} bridge @param {number} mode */
  const switchTool = (bridge, mode) =>
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode });

  /** @param {ReturnType<typeof loadBridge>} bridge @returns {any} pen-only drawing's ⋮ menu item */
  const penOnlyItem = (bridge) => {
    const item = bridge.menuContainer.children.find(
      (/** @type {any} */ element) => element.id === "pdflionSecondaryPenOnly",
    );
    assert.ok(item, "in the ⋮ menu");
    assert.equal(item.children[0].textContent, "Draw Only with a Pen");
    assert.equal(item.attributes.role, "menuitemcheckbox");
    return item;
  };

  it("adds an item to the ⋮ menu, not to the tools' option boxes, which shows main's setting and changes it", async () => {
    const bridge = await withPenOnly();
    const item = penOnlyItem(bridge);
    assert.equal(item.attributes["aria-checked"], "false");
    assert.ok(
      !bridge.optionBoxes.Ink.children.some((/** @type {any} */ child) => child.className === "pdflionPenOnlySetter"),
    );

    bridge.pdflion.toolSettingsListener?.({
      eraser: { mode: "object", size: 10 },
      penOnly: true,
      favourites: [],
    });
    assert.equal(item.attributes["aria-checked"], "true");
    assert.ok(item.classes.has("toggled"));
    assert.ok(bridge.outerContainer.classes.has("pdflionPenOnly"));

    item.listeners.click();
    assert.deepEqual(bridge.pdflion.storedToolSettings, [{ penOnly: false }]);
    assert.equal(item.attributes["aria-checked"], "false");
    assert.ok(!bridge.outerContainer.classes.has("pdflionPenOnly"));
  });

  it("turns on with the first pen to press on a page, unless it was ever chosen", async () => {
    let bridge = await withPenOnly();
    press(bridge, { pointerType: "pen" }, false);
    press(bridge, { pointerType: "touch" });
    press(bridge, { pointerType: "mouse" });
    assert.deepEqual(
      bridge.pdflion.storedToolSettings,
      [],
      "not off the pages, nor for other pointers",
    );
    const down = press(bridge, { pointerType: "pen" });
    assert.equal(down.stopped, false, "pdf.js gets it");
    assert.deepEqual(bridge.pdflion.storedToolSettings, [{ penOnly: true }]);
    assert.ok(bridge.outerContainer.classes.has("pdflionPenOnly"));
    press(bridge, { pointerType: "pen" });
    assert.equal(bridge.pdflion.storedToolSettings.length, 1, "once");

    bridge = await withPenOnly({ penOnly: false, penOnlyChosen: true });
    press(bridge, { pointerType: "pen" });
    assert.deepEqual(bridge.pdflion.storedToolSettings, []);
  });

  it("keeps a finger's presses on pages from pdf.js while it's on, with any tool", async () => {
    const bridge = await withPenOnly({ penOnly: true, penOnlyChosen: true });
    for (const [mode, kept] of [
      [0, false],
      [3, true],
      [13, true],
      [9, true],
      [15, true],
    ]) {
      switchTool(bridge, mode);
      assert.equal(press(bridge, { pointerType: "touch" }).stopped, kept, `mode ${mode}`);
      assert.equal(
        press(bridge, { pointerType: "touch" }, false).stopped,
        false,
        `mode ${mode}, off the pages`,
      );
      assert.equal(press(bridge, { pointerType: "pen" }).stopped, false, `mode ${mode}, a pen`);
      assert.equal(press(bridge, { pointerType: "mouse" }).stopped, false, `mode ${mode}, a mouse`);
      bridge.fire("pointerup", { pointerId: 4 });
    }
    // The browser still scrolls and pinches with it.
    switchTool(bridge, 15);
    assert.equal(press(bridge, { pointerType: "touch" }).prevented, false);

    bridge.pdflion.toolSettingsListener?.({
      eraser: { mode: "object", size: 10 },
      penOnly: false,
      favourites: [],
    });
    assert.equal(press(bridge, { pointerType: "touch" }).stopped, false, "once it's off");
  });

  it("leaves a finger to scroll while the eraser is on, and doesn't show the eraser's circle for it", async () => {
    const bridge = await withPenOnly({ penOnly: true, penOnlyChosen: true });
    const eraser = bridge.toolbar.find((element) => element.id === "pdflionEditorEraser");
    eraser.children[0].listeners.click();
    assert.equal(bridge.app.pdfViewer.annotationEditorMode, 15);
    bridge.app.pdfViewer.pageDiv = {
      dataset: { pageNumber: "1" },
      clientLeft: 0,
      clientTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      closest: (/** @type {string} */ selector) =>
        selector === PAGE ? bridge.app.pdfViewer.pageDiv : null,
    };
    bridge.app.pdfViewer.viewport = {
      scale: 1,
      convertToPdfPoint: (/** @type {number} */ x, /** @type {number} */ y) => [x, y],
    };
    const target = bridge.app.pdfViewer.pageDiv;
    const finger = press(bridge, { pointerType: "touch", target });
    assert.equal(finger.prevented, false, "no drag of the eraser, which would stop scrolling");
    assert.equal(
      bridge.fire("pointermove", { pointerType: "touch", pointerId: 4, target }).stopped,
      false,
    );
    const cursor = bridge.outerContainer.children.find(
      (child) => child.id === "pdflionEraserCursor",
    );
    bridge.viewerContainer.listeners.pointermove({
      pointerType: "touch",
      target,
      clientX: 5,
      clientY: 5,
    });
    assert.equal(cursor.hidden, true);
    // A pen, also hovering, shows it.
    bridge.viewerContainer.listeners.pointermove({
      pointerType: "pen",
      buttons: 0,
      target,
      clientX: 5,
      clientY: 5,
    });
    assert.equal(cursor.hidden, false);
  });

  it("cancels touchmoves while a pen draws, and keeps palms and the pen's own touches from pdf.js's pinching", async () => {
    const bridge = await withPenOnly({ penOnly: false, penOnlyChosen: true });
    const finger = { changedTouches: [{ touchType: "direct" }], cancelable: true };
    const stylus = { changedTouches: [{ touchType: "stylus" }], cancelable: true };
    const touchmove = () => bridge.fire("touchmove", { cancelable: true }).prevented;

    // A pen down with no tool on draws nothing, and changes nothing.
    press(bridge, { pointerType: "pen", pointerId: 7 });
    assert.equal(touchmove(), false);
    assert.equal(bridge.fire("touchstart", finger).stopped, false);
    assert.equal(bridge.fire("touchstart", stylus).stopped, false);
    bridge.fire("pointerup", { pointerId: 7 });

    switchTool(bridge, 15);
    // The pen's own touch, as Safari sends it, never pinches with Pencil on.
    assert.equal(bridge.fire("touchstart", stylus).stopped, true);
    assert.equal(bridge.fire("touchstart", finger).stopped, false);
    press(bridge, { pointerType: "pen", pointerId: 7 });
    assert.equal(touchmove(), true);
    assert.equal(
      bridge.fire("touchmove", { cancelable: false }).prevented,
      false,
      "not once it can't be",
    );
    assert.equal(bridge.fire("touchstart", finger).stopped, true, "a palm");
    bridge.fire("pointerup", { pointerId: 8 });
    assert.equal(touchmove(), true, "until the pen lifts");
    bridge.fire("pointercancel", { pointerId: 7 });
    assert.equal(touchmove(), false);
    assert.equal(bridge.fire("touchstart", finger).stopped, false);

    // A pen's eraser end, with any tool on.
    switchTool(bridge, 3);
    press(bridge, { pointerType: "pen", pointerId: 7, button: 5 });
    assert.equal(touchmove(), true);
    bridge.fire("pointerup", { pointerId: 7 });
    assert.equal(touchmove(), false);
  });
});

describe("bridge.js long presses", () => {
  const pencil = { tool: "ink", color: "#1e66f5", thickness: 5, opacity: 0.35 };

  /**
   * @param {object} [host] more of the host
   * @returns {Promise<{ bridge: ReturnType<typeof loadBridge>, button: any, item: any }>}
   *   a favourite's button in the toolbar and its item in the ★ menu
   */
  const withFavourite = async (host = {}) => {
    const bridge = loadBridge({ host });
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, favourites: [pencil] };
    await bridge.load();
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    await settle();
    const group = bridge.toolbar.find((element) => element.id === "pdflionFavourites");
    const [button, more] = group.children;
    const [, menu] = more.children;
    return { bridge, button, item: menu.children[0].children[0] };
  };

  /**
   * @param {any} button
   * @param {object} [pointer]
   */
  const pressOn = (button, pointer = {}) =>
    button.listeners.pointerdown({
      pointerType: "touch",
      button: 0,
      pointerId: 9,
      clientX: 30,
      clientY: 12,
      ...pointer,
    });

  it("show a favourite's menu once, after half a second, and drop the click after them", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const pointerType of ["touch", "pen"]) {
      const { bridge, button, item } = await withFavourite();
      for (const target of [button, item]) {
        bridge.pdflion.favouriteMenus.length = 0;
        pressOn(target, { pointerType });
        t.mock.timers.tick(499);
        assert.deepEqual(bridge.pdflion.favouriteMenus, []);
        t.mock.timers.tick(1);
        assert.deepEqual(bridge.pdflion.favouriteMenus, [pencil], pointerType);
        t.mock.timers.tick(1000);
        assert.equal(bridge.pdflion.favouriteMenus.length, 1, "once");

        bridge.fire("pointerup", { pointerId: 9 });
        const click = new SyntheticEvent("click");
        target.listeners.click(click);
        assert.ok(click.defaultPrevented);
        assert.equal(bridge.app.pdfViewer.annotationEditorMode, 0, "the favourite isn't used");
        target.listeners.click(new SyntheticEvent("click"));
        assert.equal(bridge.app.pdfViewer.annotationEditorMode, 15, "the next click uses it");
        bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 0 });
      }
    }
  });

  it("aren't a mouse's, nor a press that moves or lifts first", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge, button } = await withFavourite();
    pressOn(button, { pointerType: "mouse" });
    t.mock.timers.tick(600);
    pressOn(button);
    bridge.fire("pointermove", { pointerId: 9, clientX: 37, clientY: 19 });
    t.mock.timers.tick(200);
    bridge.fire("pointermove", { pointerId: 2, clientX: 300, clientY: 12 });
    bridge.fire("pointermove", { pointerId: 9, clientX: 41, clientY: 12 });
    t.mock.timers.tick(400);
    pressOn(button);
    t.mock.timers.tick(300);
    bridge.fire("pointerup", { pointerId: 9 });
    t.mock.timers.tick(300);
    pressOn(button);
    button.listeners.dragstart?.(new SyntheticEvent("dragstart", { dataTransfer: null }));
    t.mock.timers.tick(600);
    assert.deepEqual(bridge.pdflion.favouriteMenus, []);
  });

  it("leave the browser's own long press alone, and drop it after theirs", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bridge, button } = await withFavourite();
    // Chromium's, during the press: the menu shows for it alone.
    pressOn(button);
    t.mock.timers.tick(300);
    button.listeners.contextmenu(new SyntheticEvent("contextmenu", { isTrusted: true }));
    t.mock.timers.tick(600);
    assert.equal(bridge.pdflion.favouriteMenus.length, 1);

    // After the long press's own.
    pressOn(button);
    t.mock.timers.tick(500);
    const late = new SyntheticEvent("contextmenu", { isTrusted: true });
    button.listeners.contextmenu(late);
    assert.ok(late.defaultPrevented && late.immediateStopped);
    assert.equal(bridge.pdflion.favouriteMenus.length, 2);
  });

  it("close the host's menu once the favourite is dragged after them", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let closed = 0;
    const { bridge, button } = await withFavourite({ closeMenu: () => closed++ });
    const drag = () =>
      new SyntheticEvent("dragstart", { dataTransfer: { types: [], setData() {} } });
    button.listeners.dragstart(drag());
    assert.equal(closed, 0, "not without a long press");
    pressOn(button);
    t.mock.timers.tick(500);
    assert.equal(bridge.pdflion.favouriteMenus.length, 1);
    button.listeners.dragstart(drag());
    assert.equal(closed, 1);
  });
});

describe("bridge.js the toolbar's narrowest steps", () => {
  /** @param {ReturnType<typeof loadBridge>} bridge */
  const toolsOf = (bridge) => {
    const container = bridge.toolbar.find((element) => element.id === "pdflionTools");
    const [button, menu] = container.children;
    return { container, button, menu, items: () => menu.children[0].children };
  };

  it("have a button for the drawing tools, with a menu of them, which shows the one that's on", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const { button, menu, items } = toolsOf(bridge);
    assert.equal(button.id, "pdflionToolsButton");
    assert.equal(button.title, "Drawing Tools");
    assert.equal(menu.id, "pdflionToolsMenu");
    assert.equal(button.attributes["aria-controls"], "pdflionToolsMenu");
    assert.equal(button.disabled, true, "until pdf.js's tools work");
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    assert.equal(button.disabled, false);
    assert.equal(button.attributes["data-tool"], undefined);

    button.listeners.click();
    const labels = () =>
      items().map((/** @type {any} */ item) => [
        item.children[0].textContent,
        item.attributes["aria-checked"],
      ]);
    assert.deepEqual(labels(), [
      ["Highlight", "false"],
      ["Text", "false"],
      ["Draw", "false"],
      ["Eraser", "false"],
    ]);
    assert.deepEqual(
      items().map((/** @type {any} */ item) => [
        item.attributes.role,
        item.attributes["data-tool"],
      ]),
      [
        ["menuitemradio", "editorHighlightButton"],
        ["menuitemradio", "editorFreeTextButton"],
        ["menuitemradio", "editorInkButton"],
        ["menuitemradio", "pdflionEditorEraserButton"],
      ],
    );

    // Choosing one clicks its button.
    items()[3].listeners.click();
    assert.ok(bridge.outerContainer.classes.has("pdflionErasing"));
    assert.equal(
      button.attributes["data-tool"],
      "pdflionEditorEraserButton",
      "the eraser, not Pencil",
    );
    assert.ok(button.classes.has("toggled"));
    button.listeners.click();
    assert.deepEqual(labels()[2], ["Draw", "false"]);
    assert.deepEqual(labels()[3], ["Eraser", "true"]);

    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 9 });
    assert.equal(button.attributes["data-tool"], "editorHighlightButton");
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 0 });
    assert.equal(button.attributes["data-tool"], undefined);
    assert.ok(!button.classes.has("toggled"));
  });

  it("put Undo and Redo first in the tools' menu at the last step, disabled with no tool on", async () => {
    const bridge = loadBridge({ host: { nativeMenu: false } });
    await bridge.load();
    const container = Object.assign(bridge.document.createElement("div"), {
      id: "toolbarContainer",
    });
    bridge.toolbar.push(container);
    const { button, items } = toolsOf(bridge);
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 15 });

    button.listeners.click();
    assert.equal(
      items()[0].attributes["data-tool"],
      "editorHighlightButton",
      "not before the last step",
    );
    container.classes.add("pdflionToolbarMinimal");
    button.listeners.click();
    const [undo, redo, separator] = items();
    assert.deepEqual(
      [undo.id, redo.id, separator.className],
      ["pdflionUndoItem", "pdflionRedoItem", "horizontalToolbarSeparator"],
    );
    undo.listeners.click();
    redo.listeners.click();
    const actions = bridge.app.eventBus.dispatched.filter(([name]) => name === "editingaction");
    assert.deepEqual(
      actions.map(([, data]) => data.name),
      ["undo", "redo"],
    );

    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 0 });
    button.listeners.click();
    const [undoOff, redoOff] = items();
    assert.deepEqual([undoOff.id, undoOff.disabled], ["pdflionUndoItem", true]);
    assert.deepEqual([redoOff.id, redoOff.disabled], ["pdflionRedoItem", true]);
  });

  it("have Find…, Page Overview and Insert Page in the ⋮ menu", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const [tiny] = bridge.menuContainer.children;
    assert.equal(tiny.className, "pdflionVisibleTiny");
    const [find, overview, insert, backgrounds, separator] = tiny.children;
    assert.equal(separator.className, "horizontalToolbarSeparator");
    assert.deepEqual(
      [find, overview, insert].map((item) => [item.id, item.children[0].textContent]),
      [
        ["pdflionSecondaryFind", "Find…"],
        ["pdflionSecondaryPageOverview", "Page Overview"],
        ["pdflionSecondaryInsertPage", "Insert Page"],
      ],
    );

    find.listeners.click();
    overview.listeners.click();
    assert.equal(named(bridge.calls, "findBar.open").length, 1);
    assert.ok(bridge.outerContainer.classes.has("pdflionPageOverview"));
    assert.equal(named(bridge.calls, "secondaryToolbar.close").length, 2);

    // Insert Page works as its button does, and shows the backgrounds below it.
    assert.equal(insert.disabled, true);
    bridge.openDocument();
    await settle();
    assert.equal(insert.disabled, false);
    assert.equal(backgrounds.id, "pdflionSecondaryBackgrounds");
    assert.equal(backgrounds.hidden, true);
    assert.equal(insert.attributes["aria-expanded"], "false");
    assert.deepEqual(
      backgrounds.children.map((item) => [item.id, item.children[0].textContent]),
      BACKGROUND_LABELS.map(([background, label]) => [
        `pdflionSecondaryInsertPage-${background}`,
        label,
      ]),
    );
    insert.listeners.click();
    assert.equal(backgrounds.hidden, false);
    assert.equal(insert.attributes["aria-expanded"], "true");
    insert.listeners.click();
    assert.equal(backgrounds.hidden, true);

    insert.listeners.click();
    backgrounds.children[5].listeners.click();
    assert.equal(backgrounds.hidden, true, "closed once one is chosen");
    assert.equal(named(bridge.calls, "secondaryToolbar.close").length, 3);
    for (let turn = 0; turn < 10; turn++) await settle();
    const [[, , { flate }]] = named(bridge.calls, "PDFLib.addContentStream");
    assert.equal(flate, bridge.page.PDFLionBackgrounds.contentStream("isometric", 612, 792));
  });
});

describe("bridge.js select and screenshot tools", () => {
  /** @param {ReturnType<typeof loadBridge>} bridge */
  const buttonsOf = (bridge) => {
    const find = (/** @type {string} */ id) => bridge.toolbar.find((element) => element.id === id);
    return {
      select: find("pdflionEditorSelect").children[0],
      screenshot: find("pdflionEditorScreenshot").children[0],
    };
  };

  /** @param {ReturnType<typeof loadBridge>} bridge */
  const mode = (bridge) => bridge.app.pdfViewer.annotationEditorMode;

  /**
   * Turns the select tool on over a first page at the window's top left, 792
   * points tall at 100 %, with stand-ins for pdf.js's editors on it: Pencil's
   * drawings by their strokes, and text boxes and signatures by their boxes.
   *
   * @param {ReturnType<typeof loadBridge>} bridge
   * @param {{ id: string, editorType: string, strokes?: number[][], box?: number[] }[]} shown
   */
  async function selecting(bridge, shown) {
    await bridge.load();
    const { app, uiManager, calls } = bridge;
    const pageDiv = {
      dataset: { pageNumber: "1" },
      clientLeft: 0,
      clientTop: 0,
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 612, bottom: 792 }),
      /** @param {string} selector */
      closest: (selector) => (selector === "#viewerContainer .page[data-page-number]" ? pageDiv : null),
    };
    app.pdfViewer.pageDiv = pageDiv;
    app.pdfViewer.viewport = {
      scale: 1,
      convertToPdfPoint: (/** @type {number} */ x, /** @type {number} */ y) => [x, 792 - y],
    };
    const editors = shown.map(({ id, editorType, strokes = [], box }) => ({
      id,
      editorType,
      pageIndex: 0,
      isSelected: false,
      div: {},
      serialize: () => (editorType === "ink" ? { paths: { points: strokes }, thickness: 2 } : null),
      getPDFRect: () => box,
      screenToPageTranslation: (/** @type {number} */ x, /** @type {number} */ y) => [x, y],
    }));
    uiManager.getEditors = function* () {
      yield* editors;
    };
    Object.defineProperty(uiManager, "hasSelection", {
      get: () => editors.some((editor) => editor.isSelected),
      configurable: true,
    });
    uiManager.unselectAll = () => {
      calls.push(["ui.unselectAll"]);
      for (const editor of editors) editor.isSelected = false;
    };
    uiManager.toggleSelected = (/** @type {any} */ editor) => {
      editor.isSelected = !editor.isSelected;
    };
    uiManager.setUpDragSession = () => calls.push(["ui.setUpDragSession"]);
    uiManager.dragSelectedEditors = (/** @type {number} */ x, /** @type {number} */ y) =>
      calls.push(["ui.dragSelectedEditors", x, y]);
    uiManager.endDragSession = () => calls.push(["ui.endDragSession"]);
    uiManager.delete = () => calls.push(["ui.delete"]);
    app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    buttonsOf(bridge).select.listeners.click();
    /**
     * @param {number[][]} points in the window, which at 100 % are PDF points from the top
     * @param {object} [init] the press's
     */
    const drag = (points, init = {}) => {
      const [[clientX, clientY], ...moves] = points;
      const press = {
        target: pageDiv,
        pointerType: "mouse",
        button: 0,
        pointerId: 7,
        clientX,
        clientY,
        stopped: false,
        prevented: false,
        stopPropagation() {
          this.stopped = true;
        },
        preventDefault() {
          this.prevented = true;
        },
        ...init,
      };
      bridge.viewerContainer.listeners.pointerdown(press);
      for (const [x, y] of moves) bridge.fire("pointermove", { target: pageDiv, pointerId: 7, clientX: x, clientY: y });
      bridge.fire("pointerup", { target: pageDiv, pointerId: 7 });
      return press;
    };
    return { editors, drag, selected: () => editors.filter((e) => e.isSelected).map((e) => e.id) };
  }

  it("puts Pencil first, then Highlight and the eraser, and Select and Screenshot after Text, which work whenever pdf.js's tools do", async () => {
    const bridge = loadBridge();
    await bridge.load();
    const ids = bridge.toolbar.map((element) => element.id);
    const pencil = ids.indexOf("editorInk");
    assert.deepEqual(ids.slice(pencil, pencil + 7), [
      "editorInk",
      "editorHighlight",
      "pdflionEditorEraser",
      "editorFreeText",
      "pdflionEditorText",
      "pdflionEditorSelect",
      "pdflionEditorScreenshot",
    ]);
    const { select, screenshot } = buttonsOf(bridge);
    assert.deepEqual([select.title, screenshot.title], ["Select", "Screenshot"]);
    assert.equal(select.disabled, true);
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    assert.deepEqual([select.disabled, screenshot.disabled], [false, false]);
    const [, marquee] = bridge.outerContainer.children;
    assert.deepEqual([marquee.id, marquee.hidden], ["pdflionMarquee", true]);
  });

  it("turn on in pdf.js's ink mode, one at a time, and off for another tool or Pencil", async () => {
    const bridge = loadBridge();
    await bridge.load();
    bridge.app.eventBus.dispatch("annotationeditormodechanged", { mode: 0 });
    const { select, screenshot } = buttonsOf(bridge);
    const classes = bridge.outerContainer.classes;
    select.listeners.click();
    assert.equal(mode(bridge), 15);
    assert.ok(classes.has("pdflionSelecting"));
    assert.equal(select.attributes["aria-pressed"], "true");
    assert.equal(bridge.pencilButton.attributes["aria-expanded"], "false");

    screenshot.listeners.click();
    assert.ok(!classes.has("pdflionSelecting") && classes.has("pdflionCapturing"));
    assert.equal(select.attributes["aria-pressed"], "false");
    assert.equal(mode(bridge), 15);

    // Pencil's button turns it off, and leaves Pencil on.
    const click = bridge.fire("click", { target: element("#editorInkButton") });
    assert.ok(click.stopped);
    assert.ok(!classes.has("pdflionCapturing"));
    assert.equal(mode(bridge), 15);

    select.listeners.click();
    bridge.app.eventBus.dispatch("switchannotationeditormode", { mode: 3 });
    assert.ok(!classes.has("pdflionSelecting"));
    select.listeners.click();
    select.listeners.click();
    assert.equal(mode(bridge), 0, "its button turns it off to no tool");
  });

  it("selects the drawings and text boxes a rectangle reaches, but no signature", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [
      // Strokes at y 700 and 500 in PDF coordinates, 92 and 292 down the window.
      { id: "crossed", editorType: "ink", strokes: [[100, 700, 300, 700]] },
      { id: "missed", editorType: "ink", strokes: [[100, 500, 300, 500]] },
      { id: "text", editorType: "freetext", box: [250, 640, 350, 720] },
      { id: "signature", editorType: "signature", box: [100, 690, 300, 710] },
    ]);
    // A drag from 50, 50 to 260, 120: x 50 to 260, y 672 to 742.
    const press = page.drag([[50, 50], [150, 100], [260, 120]]);
    assert.ok(press.stopped && press.prevented, "pdf.js gets no press to draw with");
    assert.deepEqual(page.selected(), ["crossed", "text"]);

    // A click elsewhere clears the selection, and Shift adds to it.
    page.drag([[500, 500]]);
    assert.deepEqual(page.selected(), []);
    page.drag([[90, 280], [320, 300]]);
    page.drag([[50, 50], [260, 120]], { shiftKey: true });
    assert.deepEqual(page.selected(), ["crossed", "missed", "text"]);
  });

  it("moves the selection with a drag on what's selected, through pdf.js's drag session", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [
      { id: "a", editorType: "ink", strokes: [[100, 700, 300, 700]] },
      { id: "b", editorType: "ink", strokes: [[100, 500, 300, 500]] },
    ]);
    page.drag([[50, 80], [320, 320]]);
    assert.deepEqual(page.selected(), ["a", "b"]);
    // On a's ink, 92 down the window.
    page.drag([[200, 92], [200, 142], [200, 192]]);
    assert.deepEqual(page.selected(), ["a", "b"]);
    assert.deepEqual(
      named(bridge.calls, "ui.dragSelectedEditors").map(([, x, y]) => [x, y]),
      [[0, 50], [0, 50]],
    );
    assert.equal(named(bridge.calls, "ui.endDragSession").length, 1);

    // A click on one of them selects it alone.
    page.drag([[200, 292]]);
    assert.deepEqual(page.selected(), ["b"]);
  });

  it("deletes the selection with Delete, and Esc clears it, then turns the tool off", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [{ id: "a", editorType: "ink", strokes: [[100, 700, 300, 700]] }]);
    page.drag([[200, 92]]);
    assert.ok(bridge.fire("keydown", { key: "Delete" }).stopped);
    assert.equal(named(bridge.calls, "ui.delete").length, 1);

    bridge.fire("keydown", { key: "Escape" });
    assert.deepEqual(page.selected(), []);
    assert.ok(bridge.outerContainer.classes.has("pdflionSelecting"));
    bridge.fire("keydown", { key: "Escape" });
    assert.ok(!bridge.outerContainer.classes.has("pdflionSelecting"));
    assert.equal(mode(bridge), 0);
  });

  it("keeps pdf.js's own selecting from switching to the editor's tool", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [{ id: "image", editorType: "stamp", box: [100, 600, 200, 700] }]);
    const switched = named(bridge.calls, "updateToolbar").length;
    bridge.uiManager.setSelected = (/** @type {any} */ editor) => bridge.calls.push(["updateToolbar", editor.id]);
    bridge.app.eventBus.dispatch("annotationeditoruimanager", { uiManager: bridge.uiManager });
    bridge.uiManager.setSelected(page.editors[0]);
    assert.deepEqual(page.selected(), ["image"]);
    assert.equal(named(bridge.calls, "updateToolbar").length, switched);

    // pdf.js's own once the tool is off.
    bridge.fire("keydown", { key: "Escape" });
    bridge.fire("keydown", { key: "Escape" });
    bridge.uiManager.setSelected(page.editors[0]);
    assert.equal(named(bridge.calls, "updateToolbar").length, switched + 1);
  });

  it("opens the host's page menu on a page, and deletes or pastes as it says", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [{ id: "a", editorType: "ink", strokes: [[100, 700, 300, 700]] }]);
    bridge.openDocument();
    /** @type {any[]} */
    const asked = [];
    /** @type {(choice: string | null) => void} */
    let answer = () => {};
    bridge.pdflion.showPageMenu = (/** @type {any} */ options) => {
      asked.push({ ...options });
      return new Promise((resolve) => (answer = resolve));
    };
    const menu = (/** @type {number} */ clientX, /** @type {number} */ clientY) => {
      const event = { target: bridge.app.pdfViewer.pageDiv, clientX, clientY, prevented: false };
      Object.assign(event, { preventDefault: () => (event.prevented = true) });
      bridge.viewerContainer.listeners.contextmenu(event);
      return event;
    };

    // On the drawing, which it selects.
    assert.ok(menu(200, 92).prevented);
    assert.deepEqual(JSON.parse(JSON.stringify(asked)), [
      {
        editors: true,
        text: false,
        editable: true,
        images: false,
        strokes: true,
        shaped: true,
        colours: ["#000000", "#188038", "#1a73e8", "#9334e6", "#d93025"],
        colour: "",
        width: "",
        type: "ink",
      },
    ]);
    assert.deepEqual(page.selected(), ["a"]);
    answer("delete");
    await settle();
    assert.equal(named(bridge.calls, "ui.delete").length, 1);

    // Paste then expects a paste event, which goes where the menu opened.
    menu(300, 400);
    answer("paste");
    await settle();
    const paste = bridge.fire("paste", {
      clipboardData: { items: [], getData: () => "" },
    });
    assert.ok(paste.stopped && paste.prevented, "pdf.js's own paste doesn't run");
    // Another one, as from ⌘V, is pdf.js's.
    assert.ok(!bridge.fire("paste", { clipboardData: { items: [], getData: () => "" } }).stopped);
  });

  it("gives the strokes selected a colour, a width or a kind from the page menu, as one step to undo", async () => {
    const bridge = loadBridge();
    const page = await selecting(bridge, [
      { id: "a", editorType: "ink", strokes: [[100, 700, 300, 700]] },
      { id: "b", editorType: "ink", strokes: [[100, 500, 300, 500]] },
      { id: "c", editorType: "highlight", box: [100, 300, 300, 320] },
    ]);
    bridge.openDocument();
    const { uiManager, calls } = bridge;
    /** @type {any[]} */
    const commands = [];
    uiManager.addCommands = (/** @type {any} */ command) => {
      if (command.mustExec) command.cmd();
      // As pdf.js's command manager, which keeps only the last of a type.
      const last = commands.at(-1);
      if (command.overwriteIfSameType && last && last.type === command.type) commands.pop();
      commands.push(command);
    };
    const editors = [...page.editors];
    for (const editor of editors) {
      const ink = editor.editorType === "ink";
      Object.assign(editor, {
        color: ink ? "#000000" : "#FFFF98",
        _drawingOptions: ink ? { "stroke-width": 1 } : { thickness: 12 },
        ...(!ink && {
          _drawOutlines: { isFree: true, serialize: () => ({ points: [Float32Array.from([100, 310, 300, 310])] }) },
        }),
        rotation: 0,
        serialize: () => ({
          paths: { points: [Float32Array.from([100, 700, 300, 700])] },
          color: [26, 115, 232],
          thickness: editor._drawingOptions["stroke-width"],
          rect: [100, 690, 300, 710],
        }),
        /** @param {number} type @param {string | number} value */
        updateParams(type, value) {
          const name = /** @type {Record<number, string>} */ ({ 21: "color", 22: "stroke-width", 31: "color", 32: "thickness" })[type];
          const get = () => (name === "color" ? editor.color : editor._drawingOptions[name]);
          const set = (/** @type {any} */ to) => (name === "color" ? (editor.color = to) : (editor._drawingOptions[name] = to));
          const saved = get();
          uiManager.addCommands({ cmd: () => set(value), undo: () => set(saved), mustExec: true, type, overwriteIfSameType: true });
        },
        remove() {
          calls.push(["remove", editor.id]);
          if (page.editors.includes(editor)) page.editors.splice(page.editors.indexOf(editor), 1);
          editor.isSelected = false;
        },
      });
      editor.isSelected = true;
    }
    let built = 0;
    class Layer {
      /** @param {any} data */
      async deserialize(data) {
        calls.push(["deserialize", data]);
        return { id: `built ${++built}`, editorType: "highlight", pageIndex: 0, isSelected: false, remove() { calls.push(["remove", this.id]); } };
      }
      /** @param {any} added */
      addOrRebuild(added) {
        calls.push(["addOrRebuild", added.id]);
        this.addUndoableEditor(added);
      }
      /** @param {any} added */
      addUndoableEditor(added) {
        commands.push({ added: added.id });
      }
    }
    const layer = new Layer();
    uiManager.getLayer = () => layer;
    /** @type {any[]} */
    const asked = [];
    /** @type {(choice: string | null) => void} */
    let answer = () => {};
    bridge.pdflion.showPageMenu = (/** @type {any} */ options) => {
      asked.push(options);
      return new Promise((resolve) => (answer = resolve));
    };
    const choose = async (/** @type {string} */ choice) => {
      const event = { target: bridge.app.pdfViewer.pageDiv, clientX: 200, clientY: 92, preventDefault() {} };
      bridge.viewerContainer.listeners.contextmenu(event);
      answer(choice);
      await settle();
      await settle();
    };

    // The third preset: each kind's own.
    await choose("colour-2");
    assert.deepEqual(
      JSON.parse(JSON.stringify({ ...asked[0], editors: false, text: false, editable: false, images: false })),
      {
        editors: false,
        text: false,
        editable: false,
        images: false,
        strokes: true,
        shaped: true,
        colours: ["#000000", "#188038", "#1a73e8", "#9334e6", "#d93025"],
        colour: "0",
        width: "",
        type: "",
      },
    );
    assert.deepEqual(editors.map((editor) => editor.color), ["#1a73e8", "#1a73e8", "#80ebff"]);
    assert.equal(commands.length, 1, "one step to undo");
    commands[0].undo();
    assert.deepEqual(editors.map((editor) => editor.color), ["#000000", "#000000", "#FFFF98"]);
    commands[0].cmd();

    await choose("width-Thick");
    assert.equal(asked[1].colour, "2");
    assert.deepEqual(
      editors.map((editor) => editor._drawingOptions["stroke-width"] ?? editor._drawingOptions.thickness),
      [8, 8, 20],
    );
    assert.equal(commands.length, 2);

    await choose("type-highlight");
    assert.equal(asked[2].width, "Thick");
    const data = named(calls, "deserialize").map(([, each]) => each);
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          data.map(({ annotationType, color, thickness, opacity, inkLists }) => ({ annotationType, color, thickness, opacity, inkLists })),
        ),
      ),
      [0, 1].map(() => ({ annotationType: 9, color: [128, 235, 255], thickness: 20, opacity: 1, inkLists: [[100, 700, 300, 700]] })),
    );
    assert.deepEqual(named(calls, "remove").map(([, id]) => id), ["a", "b"]);
    assert.equal(commands.length, 3, "the highlights built add no steps of their own");
    commands[2].undo();
    assert.deepEqual(named(calls, "remove").map(([, id]) => id), ["a", "b", "built 1", "built 2"]);
    assert.deepEqual(named(calls, "addOrRebuild").slice(-2).map(([, id]) => id), ["a", "b"]);
    commands[2].cmd();

    // Other Colour… opens a colour picker, whose colour they all take as it is.
    const steps = commands.length;
    await choose("colour-other");
    const picker = bridge.outerContainer.children.find((/** @type {any} */ child) => child.id === "pdflionStrokeColour");
    assert.equal(picker?.clicks, 1);
    picker.value = "#123456";
    picker.listeners.change();
    await settle();
    assert.equal(editors[2].color, "#123456");
    assert.equal(commands.length, steps + 1, "one step to undo");
  });

  it("offers the presets of Highlight for highlights alone, and the colours main keeps", async () => {
    const bridge = loadBridge();
    const colours = {
      ink: ["#111111", "#222222", "#333333", "#444444", "#555555"],
      highlight: ["#aaaaaa", "#bbbbbb", "#cccccc", "#dddddd", "#eeeeee"],
    };
    bridge.pdflion.toolSettings = { eraser: { mode: "object", size: 10 }, colours, favourites: [] };
    const page = await selecting(bridge, [{ id: "c", editorType: "highlight", box: [100, 300, 300, 320] }]);
    bridge.openDocument();
    for (const editor of page.editors) Object.assign(editor, { color: "#CCCCCC", isSelected: true });
    /** @type {any[]} */
    const asked = [];
    bridge.pdflion.showPageMenu = (/** @type {any} */ options) => {
      asked.push(options);
      return Promise.resolve(null);
    };
    bridge.viewerContainer.listeners.contextmenu({
      target: bridge.app.pdfViewer.pageDiv,
      clientX: 200,
      clientY: 92,
      preventDefault() {},
    });
    assert.deepEqual(JSON.parse(JSON.stringify([asked[0].colours, asked[0].colour])), [colours.highlight, "2"]);
  });

  it("repeats src/shared/tools.js's stroke colours and widths, and the default colours", async () => {
    const { DEFAULT_COLOURS, STROKE_COLOURS, STROKE_WIDTHS } = await import("../../src/shared/tools.js");
    for (const list of [STROKE_COLOURS, STROKE_WIDTHS, ...Object.values(DEFAULT_COLOURS).map((colours) => [colours])]) {
      const literal = list.map((entry) => `[${entry.map((part) => JSON.stringify(part)).join(", ")}]`).join(",\\s*");
      assert.match(BRIDGE, new RegExp(literal.replace(/[[\]]/g, "\\$&")));
    }
  });
});
