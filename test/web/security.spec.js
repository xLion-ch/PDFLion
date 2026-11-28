/**
 * What the web app refuses: ports from frames that aren't its tabs', a
 * frame's messages of another kind or with payloads that don't check, the
 * shell in a frame, and code its CSP doesn't allow.
 */
import {
  TRACEMONKEY,
  documentFrame,
  expect,
  homeFrame,
  openAppExplained,
  openFromHome,
  readLibrary,
  test,
} from "./pdflion.js";

/** @typedef {import("@playwright/test").Frame} Frame */

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * Connects to the shell from a frame with a port of the test's own, as a
 * host does, and sends it messages.
 *
 * @param {Frame} frame
 * @param {"viewer" | "home"} kind what it says it is
 * @param {{ type: string, args: unknown[] }[]} messages each with an id for
 *   its reply
 * @returns {Promise<unknown[]>} the replies, or "none" for each that got
 *   none within a second
 */
function sendAs(frame, kind, messages) {
  return frame.evaluate(
    ({ kind, messages }) =>
      new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        // An about:blank frame's own location.origin is "null", though it
        // has its parent's origin.
        window.parent.postMessage({ pdflion: "connect", kind }, window.parent.location.origin, [port2]);
        /** @type {unknown[]} */
        const replies = messages.map(() => "none");
        port1.onmessage = ({ data }) => {
          if (data?.type === "reply" && typeof data.id === "number") replies[data.id] = data.result;
        };
        messages.forEach((message, id) => port1.postMessage({ ...message, id }));
        setTimeout(() => resolve(replies), 1000);
      }),
    { kind, messages },
  );
}

test("a frame that isn't a tab's can't connect to the shell", async ({ page }) => {
  await openAppExplained(page);
  // A frame of the shell's own origin, which no tab shows.
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.name = "intruder";
    document.body.append(frame);
  });
  const intruder = /** @type {Frame} */ (page.frame({ name: "intruder" }));
  for (const kind of /** @type {const} */ (["viewer", "home"])) {
    const replies = await sendAs(intruder, kind, [
      { type: "newDocument", args: [] },
      { type: "getToolSettings", args: [] },
    ]);
    expect(replies).toEqual(["none", "none"]);
  }
  await page.waitForTimeout(500);
  expect(await readLibrary(page)).toEqual([]);
});

test("a viewer's frame can't send Home's messages, nor Home's a viewer's", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  const [record] = await readLibrary(page);

  // A viewer that says it's Home isn't taken at all.
  expect(await sendAs(viewer, "home", [{ type: "getToolSettings", args: [] }])).toEqual(["none"]);
  // As a viewer, Home's messages are unknown, and so are made-up ones.
  expect(
    await sendAs(viewer, "viewer", [
      { type: "remove", args: [record.id] },
      { type: "constructor", args: [] },
      { type: "getToolSettings", args: [] },
    ]),
  ).toEqual(["none", "none", expect.objectContaining({ penOnly: false })]);
  await page.waitForTimeout(500);
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(await readLibrary(page)).toHaveLength(1);

  // Home can't save into a document.
  await page.locator("#tabs .tab.home").click();
  const home = await homeFrame(page);
  expect(await sendAs(home, "home", [{ type: "save", args: [new Uint8Array([37, 80, 68, 70])] }])).toEqual([
    "none",
  ]);
  expect((await readLibrary(page))[0].revision).toBe(0);
});

test("a viewer's payloads that don't check are refused", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  const replies = await sendAs(viewer, "viewer", [
    // Bytes that aren't a Uint8Array, or are empty.
    { type: "save", args: ["%PDF-1.7"] },
    { type: "save", args: [[]] },
    // A page dialog with a reason wording.js doesn't have.
    { type: "pageDialog", args: ["formatDisk", []] },
    // Tool settings outside tools.js's ranges.
    { type: "setToolSettings", args: [{ eraser: { mode: "everything", size: 1e9 } }] },
    { type: "getToolSettings", args: [] },
    // Not files.
    { type: "openFiles", args: [["/etc/passwd"], false] },
    // Arguments that aren't a list.
    { type: "newDocument", args: "now" },
  ]);
  expect(replies.slice(0, 3)).toEqual([null, null, false]);
  expect(replies[4]).toMatchObject({ eraser: { mode: "object" } });
  expect(/** @type {any} */ (replies[4]).eraser.size).toBeLessThanOrEqual(50);
  expect(replies[5]).toBe(false);
  expect(replies[6]).toBe("none");
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(await readLibrary(page)).toMatchObject([{ name: PAPER, revision: 0 }]);
});

test("the shell in a frame of another page starts nothing, and shows nothing", async ({ page }) => {
  await openAppExplained(page);
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.name = "nested";
    frame.src = location.href;
    document.body.append(frame);
  });
  await expect.poll(() => page.frame({ name: "nested" })?.url() ?? "").toMatch(/\/PDFLion\/$/);
  const nested = /** @type {Frame} */ (page.frame({ name: "nested" }));
  await nested.waitForLoadState();
  await expect.poll(() => nested.evaluate(() => document.body.childElementCount)).toBe(0);
  // It took no tabs, and made no frames of its own.
  expect(await nested.evaluate(() => typeof window.pdflionTabs)).toBe("undefined");
  expect(page.frames().filter((frame) => frame.parentFrame() === nested)).toHaveLength(0);
  // The real shell still has one tab.
  await expect(page.locator("#tabs .tab")).toHaveCount(1);
});

test("the pages' CSPs run no inline scripts, and allow no eval", async ({ page }) => {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  // An inline script added to the page doesn't run.
  // (Playwright's own evaluate() is exempt from the CSP, so eval can't be
  // tried from here, only read from the policy below.)
  for (const frame of [page.mainFrame(), viewer]) {
    const outcome = await frame.evaluate(async () => {
      /** @type {string[]} */
      const violations = [];
      document.addEventListener("securitypolicyviolation", (event) => violations.push(event.effectiveDirective));
      const script = document.createElement("script");
      script.textContent = "window.inlineRan = true";
      document.body.append(script);
      await new Promise((resolve) => setTimeout(resolve, 200));
      return { ran: window.inlineRan === true, violations };
    });
    expect(outcome.ran, frame.url()).toBe(false);
    expect(outcome.violations.join(), frame.url()).toMatch(/script-src/);
  }
  // Each page has its policy as a <meta>, since GitHub Pages sends no
  // headers. The viewer has pdf.js's own too, and the browser enforces both.
  await page.locator("#tabs .tab.home").click();
  for (const frame of [page.mainFrame(), viewer, await homeFrame(page)]) {
    const policies = await frame
      .locator('meta[http-equiv="Content-Security-Policy"]')
      .evaluateAll((metas) => metas.map((meta) => meta.getAttribute("content") ?? ""));
    expect(policies.length, frame.url()).toBeGreaterThan(0);
    for (const policy of policies) {
      expect(policy, frame.url()).toMatch(/default-src 'none'/);
      expect(policy, frame.url()).not.toMatch(/'unsafe-eval'|'unsafe-inline'/);
    }
  }
  // PDFLion's own lets the viewer connect only to its origin.
  expect(
    await viewer.locator('meta[http-equiv="Content-Security-Policy"][content*="connect-src \'self\'"]').count(),
  ).toBe(1);
});
