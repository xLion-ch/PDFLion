import {
  clickMenu,
  documentPage,
  documentPages,
  expect,
  isEdited,
  openFile,
  readFromMain,
  rendered,
  tempDir,
  test,
  tracemonkey,
  windowCount,
} from "./pdflion.js";

test("opens a PDF in a window, titled with its name", async ({ pdflion }) => {
  const file = await tracemonkey(await tempDir());
  const { app, page } = await pdflion([file]);

  await expect(page).toHaveTitle("tracemonkey.pdf");
  expect(await page.evaluate(() => PDFViewerApplication.pagesCount)).toBe(14);
  const win = await app.browserWindow(page);
  expect(await win.evaluate((win) => win.getTitle())).toBe("tracemonkey.pdf");
  if (process.platform === "darwin") {
    expect(await win.evaluate((win) => win.getRepresentedFilename())).toBe(file);
  }
});

test("the viewer loads the eraser's geometry", async ({ pdflion }) => {
  const { page } = await pdflion([await tracemonkey(await tempDir())]);
  expect(
    await page.evaluate(() => {
      const runs = /** @type {any} */ (window).PDFLionGeometry.cutStroke([0, 0, 100, 0], [50, 0], 10);
      return runs.map((/** @type {Float32Array} */ run) => [...run]);
    }),
  ).toEqual([
    [0, 0, 40, 0],
    [60, 0, 100, 0],
  ]);
});

test("the ⋮ menu's page colours show every tab's pages sepia or dark, and change nothing", async ({
  pdflion,
}) => {
  const dir = await tempDir();
  const [first, second] = [await tracemonkey(dir, "first.pdf"), await tracemonkey(dir, "second.pdf")];
  const { app, page } = await pdflion([first]);
  await rendered(page);
  const filter = (/** @type {import("./pdflion.js").Page} */ on) =>
    on.evaluate(() => {
      const canvas = document.querySelector('.page[data-page-number="1"] .canvasWrapper > canvas');
      return canvas ? getComputedStyle(canvas).filter : null;
    });
  expect(await filter(page)).toBe("none");
  await expect(page.locator("#pdflionSecondaryPageColorsOriginal")).toHaveAttribute("aria-checked", "true");

  await page.locator("#secondaryToolbarToggleButton").click();
  await page.locator("#pdflionSecondaryPageColorsDark").click();
  await expect(page.locator("#outerContainer")).toHaveClass(/\bpdflionDark\b/);
  expect(await filter(page)).toContain("invert");
  await expect(page.locator("#pdflionSecondaryPageColorsDark")).toHaveAttribute("aria-checked", "true");
  expect(await isEdited(app, page)).toBe(false);

  // Every tab, as tool settings are.
  await openFile(app, second);
  const other = await documentPage(app, "second.pdf");
  await rendered(other);
  await expect(other.locator("#outerContainer")).toHaveClass(/\bpdflionDark\b/);

  await other.locator("#secondaryToolbarToggleButton").click();
  await other.locator("#pdflionSecondaryPageColorsSepia").click();
  await expect(other.locator("#outerContainer")).toHaveClass(/\bpdflionSepia\b/);
  expect(await filter(other)).toContain("sepia");
  await expect(page.locator("#outerContainer")).toHaveClass(/\bpdflionSepia\b/);
  await expect(page.locator("#outerContainer")).not.toHaveClass(/\bpdflionDark\b/);

  await other.locator("#secondaryToolbarToggleButton").click();
  await other.locator("#pdflionSecondaryPageColorsOriginal").click();
  await expect(other.locator("#outerContainer")).not.toHaveClass(/\bpdflionSepia\b/);
  expect(await filter(other)).toBe("none");
});

test("opening a file again keeps its tab, and another file opens as a tab", async ({
  pdflion,
}) => {
  const dir = await tempDir();
  const [first, second] = [
    await tracemonkey(dir, "first.pdf"),
    await tracemonkey(dir, "second.pdf"),
  ];
  const { app } = await pdflion([first]);

  await openFile(app, first);
  await expect.poll(() => documentPages(app).length).toBe(1);

  await openFile(app, second);
  const page = await documentPage(app, "second.pdf");
  await rendered(page);
  await expect(page).toHaveTitle("second.pdf");
  expect(documentPages(app)).toHaveLength(2);
  expect(await windowCount(app)).toBe(1);
});

test("menu commands reach pdf.js", async ({ pdflion }) => {
  const { app, page } = await pdflion([await tracemonkey(await tempDir())]);
  /** @param {() => unknown} read evaluated in the page */
  const viewer = (read) => () => page.evaluate(read);

  await test.step("zoom", async () => {
    const scale = viewer(() => PDFViewerApplication.pdfViewer.currentScale);
    const before = /** @type {number} */ (await scale());
    await clickMenu(app, page, "zoomIn");
    await expect.poll(scale).toBeGreaterThan(before);
    const zoomedIn = /** @type {number} */ (await scale());
    await clickMenu(app, page, "zoomOut");
    await expect.poll(scale).toBeLessThan(zoomedIn);
    await clickMenu(app, page, "actualSize");
    await expect
      .poll(viewer(() => PDFViewerApplication.pdfViewer.currentScaleValue))
      .toBe("page-actual");
    await expect.poll(scale).toBe(1);
  });

  await test.step("rotate", async () => {
    const rotation = viewer(() => PDFViewerApplication.pdfViewer.pagesRotation);
    await clickMenu(app, page, "rotateRight");
    await expect.poll(rotation).toBe(90);
    await clickMenu(app, page, "rotateLeft");
    await clickMenu(app, page, "rotateLeft");
    await expect.poll(rotation).toBe(270);
  });

  await test.step("sidebar", async () => {
    const isOpen = viewer(() => PDFViewerApplication.viewsManager.isOpen);
    const before = await isOpen();
    await clickMenu(app, page, "toggleSidebar");
    await expect.poll(isOpen).toBe(!before);
    await clickMenu(app, page, "toggleSidebar");
    await expect.poll(isOpen).toBe(before);
  });

  await test.step("find", async () => {
    await clickMenu(app, page, "find");
    await expect.poll(viewer(() => PDFViewerApplication.findBar.opened)).toBe(true);
  });
});

test("in Page Scrolling, the wheel turns pages once a page is at its edge", async ({ pdflion }) => {
  const { page } = await pdflion([await tracemonkey(await tempDir())]);
  await page.evaluate(() => {
    PDFViewerApplication.pdfViewer.scrollMode = 3;
    PDFViewerApplication.pdfViewer.currentScaleValue = "page-fit";
  });
  const current = () => page.evaluate(() => PDFViewerApplication.page);
  const scrollTop = () =>
    page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById("viewerContainer")).scrollTop);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (
    await page.locator("#viewerContainer").boundingBox()
  );
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  /** @param {number} deltaY */
  const wheel = async (deltaY) => {
    // Apart enough to be gestures of their own.
    await page.waitForTimeout(400);
    await page.mouse.wheel(0, deltaY);
  };

  // A page that fits the view is at both edges.
  await wheel(100);
  await expect.poll(current).toBe(2);
  await wheel(-100);
  await expect.poll(current).toBe(1);

  // A taller page scrolls first, and a gesture that scrolled turns none.
  await page.evaluate(() => {
    PDFViewerApplication.pdfViewer.currentScaleValue = "3";
  });
  await page.evaluate(() => {
    /** @type {HTMLElement} */ (document.getElementById("viewerContainer")).scrollTop = 0;
  });
  await wheel(100);
  await expect.poll(scrollTop).toBeGreaterThan(0);
  expect(await current()).toBe(1);
  await page.evaluate(() => {
    const container = /** @type {HTMLElement} */ (document.getElementById("viewerContainer"));
    container.scrollTop = container.scrollHeight;
  });
  await wheel(100);
  await expect.poll(current).toBe(2);
  await expect.poll(scrollTop).toBeLessThan(20);
  // Back up, to the previous page's bottom.
  await wheel(-100);
  await expect.poll(current).toBe(1);
  expect(await scrollTop()).toBeGreaterThan(1000);
});

test("Help > Action Log shows the document's last actions, and copies them", async ({ pdflion }) => {
  const { app, page } = await pdflion([await tracemonkey(await tempDir())]);
  await rendered(page);
  await clickMenu(app, page, "zoomIn");
  await clickMenu(app, page, "rotateRight");
  await expect.poll(() => page.evaluate(() => PDFViewerApplication.pdfViewer.pagesRotation)).toBe(90);

  // Answers Copy, and records what the box said. The clipboard's text goes back afterwards.
  const before = await app.evaluate(({ clipboard, dialog }) => {
    dialog.showMessageBox = async (...args) => {
      const options = args.at(-1);
      /** @type {any} */ (globalThis).actionLog = { message: options.message, detail: options.detail };
      return { response: options.buttons.indexOf("Copy"), checkboxChecked: false };
    };
    return clipboard.readText();
  });
  try {
    await clickMenu(app, page, "actionLog");
    const shown = await expect
      .poll(() => app.evaluate(() => /** @type {any} */ (globalThis).actionLog ?? null))
      .not.toBeNull()
      .then(() => app.evaluate(() => /** @type {any} */ (globalThis).actionLog));
    expect(shown.message).toBe("The last actions in the document “tracemonkey.pdf”");
    const lines = shown.detail.split("\n");
    expect(lines[0]).toMatch(/^PDFLion \S+ \(dev\), Electron \S+, Chromium \S+, Node\.js \S+$/);
    expect(lines[2]).toMatch(/^Document: 14 pages, \d+ bytes, PDF 1\.4/);
    expect(shown.detail).toMatch(/\d\d:\d\d:\d\d\.\d{3} {2}Opened: 14 pages\n/);
    expect(shown.detail).toContain("Command: zoomIn\n");
    expect(shown.detail).toContain("Command: rotateRight\n");
    expect(shown.detail).toContain("View rotation: 90°");
    // No file's name or path.
    expect(shown.detail).not.toContain("tracemonkey");
    await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(shown.detail);
  } finally {
    await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), before);
  }
});

test("Presentation Mode fills the screen, also when chosen with the mouse", async ({ pdflion }) => {
  const { app, page } = await pdflion([await tracemonkey(await tempDir())]);
  const win = await app.browserWindow(page);
  // Read from main: page.evaluate() would count as a user gesture.
  /** @param {string} code */
  const read = (code) => readFromMain(app, page, code);
  const presenting = () => read("PDFViewerApplication.pdfViewer.isInPresentationMode");

  // A click on the native menu gives the page no user activation, which
  // requestFullscreen() needs. So wait until earlier gestures have expired.
  await expect.poll(() => read("navigator.userActivation.isActive")).toBe(false);
  await clickMenu(app, page, "presentation");
  await expect.poll(presenting).toBe(true);

  // Leaving full screen, as with the window's green button, ends it. Escape
  // works too, but only once macOS has settled into the full-screen space.
  await expect.poll(() => win.evaluate((win) => win.isFullScreen())).toBe(true);
  await win.evaluate((win) => win.setFullScreen(false));
  await expect.poll(presenting).toBe(false);
});

test("Print renders every page before the print dialog", async ({ pdflion }) => {
  const { app, page } = await pdflion([await tracemonkey(await tempDir())]);
  // pdf.js keeps the window.print it finds at load and calls it once every
  // page is rendered. Stand in for it, rather than open the dialog.
  await page.addInitScript(() => {
    window.print = () => {
      /** @type {any} */ (window).printedPages = document.querySelectorAll(
        "#printContainer > .printedPage",
      ).length;
    };
  });
  await page.reload();
  await rendered(page);
  // pdf.js prints only once it has every page, and fetches them after the
  // first renders. Before that it alerts, which Playwright dismisses.
  await page.waitForFunction(() => PDFViewerApplication.pdfViewer.pageViewsReady);

  await clickMenu(app, page, "print");
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).printedPages)).toBe(14);
});
