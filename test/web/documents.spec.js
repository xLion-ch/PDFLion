/**
 * How the service worker serves the library's documents at doc/<id>/<name>,
 * with the contract of the desktop's /doc/: whole or as byte ranges, with an
 * ETag of the revision, and 412 for a stale If-Match.
 */
import fs from "node:fs/promises";
import {
  TRACEMONKEY,
  commandKey,
  documentFrame,
  drawStroke,
  expect,
  openAppExplained,
  openFromHome,
  readLibrary,
  test,
} from "./pdflion.js";

const PAPER = "compressed.tracemonkey-pldi-09.pdf";

/**
 * @typedef {object} Answer
 * @property {number} status
 * @property {Record<string, string>} headers
 * @property {number} length of the body
 * @property {string} start the body's first bytes, as Latin-1
 */

/**
 * Fetches a path below the app's folder from a viewer's frame, as its
 * bridge.js does: the service worker controls it, and its CSP lets it
 * connect to its own origin, where the shell's and Home's don't.
 *
 * @param {import("@playwright/test").Page | import("@playwright/test").Frame} frame
 * @param {string} path
 * @param {RequestInit} [init]
 * @returns {Promise<Answer>}
 */
function fetchFrom(frame, path, init = {}) {
  return frame.evaluate(
    async ({ path, init }) => {
      // The viewer is at viewer/web/viewer.html.
      const response = await fetch(new URL(`../../${path}`, location.href), init);
      const body = new Uint8Array(await response.arrayBuffer());
      return {
        status: response.status,
        headers: Object.fromEntries(response.headers),
        length: body.length,
        start: String.fromCharCode(...body.subarray(0, 8)),
      };
    },
    { path, init },
  );
}

/**
 * Opens the paper, and answers its record.
 *
 * @param {import("@playwright/test").Page} page
 */
async function openPaper(page) {
  await openAppExplained(page);
  await openFromHome(page, [TRACEMONKEY]);
  const viewer = await documentFrame(page, PAPER);
  const [record] = await readLibrary(page);
  return { viewer, record, path: `doc/${record.id}/${encodeURIComponent(PAPER)}` };
}

test("a document comes whole, with its type, size and revision", async ({ page }) => {
  const { viewer, record, path } = await openPaper(page);
  const size = (await fs.stat(TRACEMONKEY)).size;
  const answer = await fetchFrom(viewer, path);
  expect(answer).toMatchObject({ status: 200, length: size, start: "%PDF-1.4" });
  expect(answer.headers).toMatchObject({
    "content-type": "application/pdf",
    "accept-ranges": "bytes",
    "cache-control": "no-store",
    "content-length": String(size),
    etag: `"${record.id}-0"`,
  });
});

test("a document comes as byte ranges, and a range past its end is refused", async ({ page }) => {
  const { viewer, path } = await openPaper(page);
  const size = (await fs.stat(TRACEMONKEY)).size;
  const first = await fetchFrom(viewer, path, { headers: { Range: "bytes=0-99" } });
  expect(first).toMatchObject({ status: 206, length: 100, start: "%PDF-1.4" });
  expect(first.headers["content-range"]).toBe(`bytes 0-99/${size}`);

  // The last bytes, by a suffix, end with %%EOF.
  const last = await fetchFrom(viewer, path, { headers: { Range: "bytes=-6" } });
  expect(last.status).toBe(206);
  expect(last.headers["content-range"]).toBe(`bytes ${size - 6}-${size - 1}/${size}`);
  expect(last.start).toMatch(/%%EOF/);

  // Across a megabyte, where the service worker's chunks meet.
  const across = await fetchFrom(viewer, path, {
    headers: { Range: `bytes=${size - 1000}-${size + 5000}` },
  });
  expect(across).toMatchObject({ status: 206, length: 1000 });

  const past = await fetchFrom(viewer, path, { headers: { Range: `bytes=${size}-` } });
  expect(past.status).toBe(416);
  expect(past.headers["content-range"]).toBe(`bytes */${size}`);
});

test("a stale If-Match gets 412, and a save raises the revision in the ETag", async ({ page }) => {
  const { viewer, record, path } = await openPaper(page);
  const etag = `"${record.id}-0"`;
  expect((await fetchFrom(viewer, path, { headers: { "If-Match": etag } })).status).toBe(200);

  await drawStroke(page, viewer);
  await page.keyboard.press(`${await commandKey(page)}+s`);
  await expect.poll(async () => (await readLibrary(page))[0].revision).toBe(1);
  const stale = await fetchFrom(viewer, path, { headers: { "If-Match": etag, Range: "bytes=0-9" } });
  expect(stale.status).toBe(412);
  const fresh = await fetchFrom(viewer, path);
  expect(fresh.headers.etag).toBe(`"${record.id}-1"`);
  // The save appended the drawing.
  expect(fresh.length).toBeGreaterThan((await fs.stat(TRACEMONKEY)).size);
});

test("HEAD answers the headers alone, and other methods are refused", async ({ page }) => {
  const { viewer, path } = await openPaper(page);
  const head = await fetchFrom(viewer, path, { method: "HEAD" });
  expect(head).toMatchObject({ status: 200, length: 0 });
  expect(head.headers["content-length"]).toBe(String((await fs.stat(TRACEMONKEY)).size));
  const post = await fetchFrom(viewer, path, { method: "POST", body: "x" });
  expect(post.status).toBe(405);
  expect(post.headers.allow).toBe("GET, HEAD");
});

test("documents the library doesn't have, and paths that aren't a document's, are 404", async ({
  page,
}) => {
  const { viewer, record } = await openPaper(page);
  for (const path of [
    "doc/00000000-0000-4000-8000-000000000000/Missing.pdf",
    "doc/not-an-id/Paper.pdf",
    `doc/${record.id}/`,
    `doc/${record.id}/${PAPER}/more`,
    "doc/",
  ]) {
    expect((await fetchFrom(viewer, path)).status, path).toBe(404);
  }
});

test("a document deleted from the library is gone from doc/ too", async ({ page }) => {
  const { path } = await openPaper(page);
  await page.locator("#tabs .tab.home").click();
  await page.frameLocator("#frames > .page.active").locator(".new:visible").first().click();
  const viewer = await documentFrame(page, "Untitled.pdf");
  await page.locator("#tabs .tab.home").click();
  const home = page.frameLocator("#frames > .page.active");
  await home.locator(".card", { hasText: PAPER }).dispatchEvent("contextmenu");
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await readLibrary(page)).map((record) => record.name)).toEqual(["Untitled.pdf"]);
  expect((await fetchFrom(viewer, path)).status).toBe(404);
});

test("the app's files come from its cache, whatever their query", async ({ page }) => {
  const { viewer } = await openPaper(page);
  const plain = await fetchFrom(viewer, "web/version.js");
  const queried = await fetchFrom(viewer, "web/version.js?v=other");
  expect(plain.status).toBe(200);
  expect(queried).toEqual(plain);
  // The folder itself is index.html.
  const folder = await fetchFrom(viewer, "./");
  expect(folder.status).toBe(200);
  expect(folder.headers["content-type"]).toMatch(/^text\/html/);
});

test("the shell and Home can fetch nothing, by their CSP", async ({ page }) => {
  const home = await openAppExplained(page);
  for (const frame of [page.mainFrame(), home]) {
    const result = await frame.evaluate(() =>
      fetch(new URL("web/version.js", document.baseURI)).then(
        () => "fetched",
        (/** @type {Error} */ error) => error.name,
      ),
    );
    expect(result, frame.url()).toBe("TypeError");
  }
});
