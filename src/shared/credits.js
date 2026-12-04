/**
 * The third-party projects PDFLion is made of and made with, for the About
 * panel. README.md lists the same ones under Credits, and credits.test.js
 * checks that both name the same links. A new dependency goes into both.
 * Free of Electron and Node, in src/shared/, so that the web app can use it
 * too, and unit tests under plain Node.
 */

import { t } from "./i18n.js";

/**
 * @typedef {object} Component
 * @property {string} name
 * @property {string} [by] who makes it
 * @property {string} [license] SPDX identifier where there is one; none for design guidelines
 * @property {string} url the project's home page or repository
 */

/** @type {{ heading: string, components: Component[] }[]} */
export const CREDITS = [
  {
    heading: "Built on",
    components: [
      {
        name: "pdf.js",
        by: "Mozilla",
        license: "Apache-2.0",
        url: "https://github.com/mozilla/pdf.js",
      },
      { name: "Electron", license: "MIT", url: "https://www.electronjs.org" },
      {
        name: "@cantoo/pdf-lib",
        by: "Cantoo",
        license: "MIT",
        url: "https://github.com/cantoo-scribe/pdf-lib",
      },
      // Recognises the text of scanned pages (bridge.js's recognizeText()).
      {
        name: "Tesseract.js",
        by: "Project Naptha",
        license: "Apache-2.0",
        url: "https://github.com/naptha/tesseract.js",
      },
      // Downloads and installs updates (updates.js).
      {
        name: "electron-updater",
        license: "MIT",
        url: "https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater",
      },
      {
        name: "Material Symbols",
        by: "Google",
        license: "Apache-2.0",
        url: "https://github.com/google/material-design-icons",
      },
      // The app icon, resources/icon.svg.
      {
        name: "Lion icon",
        by: "SVG Repo",
        license: "public domain",
        url: "https://www.svgrepo.com/svg/484717/lion",
      },
      { name: "Material Design 3", by: "Google", url: "https://m3.material.io" },
      // Its paper size data: which regions get Letter for File > New (blank.js).
      {
        name: "Unicode CLDR",
        by: "Unicode",
        license: "Unicode-3.0",
        url: "https://cldr.unicode.org",
      },
    ],
  },
  {
    // In the pdf.js build: Fluent in web/viewer.mjs, the translations in
    // web/locale/, and the rest as named by the license files in web/wasm/,
    // web/standard_fonts/, web/cmaps/ and web/iccs/.
    heading: "pdf.js includes",
    components: [
      {
        name: "Fluent",
        by: "Mozilla",
        license: "Apache-2.0",
        url: "https://github.com/projectfluent/fluent.js",
      },
      {
        name: "Firefox translations",
        by: "Mozilla's localizers",
        license: "MPL-2.0",
        url: "https://github.com/mozilla-l10n/firefox-l10n",
      },
      { name: "OpenJPEG", license: "BSD-2-Clause", url: "https://github.com/uclouvain/openjpeg" },
      {
        name: "PDFium's JBIG2 decoder and Foxit fonts",
        license: "BSD-3-Clause",
        url: "https://pdfium.googlesource.com/pdfium/",
      },
      {
        name: "qcms",
        by: "Mozilla",
        license: "MIT",
        url: "https://github.com/FirefoxGraphics/qcms",
      },
      {
        name: "QuickJS",
        by: "Fabrice Bellard and Charlie Gordon",
        license: "MIT",
        url: "https://bellard.org/quickjs/",
      },
      {
        name: "Liberation Sans",
        by: "Red Hat",
        license: "GPL-2.0 with font exception",
        url: "https://github.com/liberationfonts/liberation-fonts",
      },
      {
        name: "Adobe CMaps",
        license: "BSD-3-Clause",
        url: "https://github.com/adobe-type-tools/cmap-resources",
      },
      {
        name: "Compact ICC Profiles",
        license: "CC0-1.0",
        url: "https://github.com/saucecontrol/Compact-ICC-Profiles",
      },
    ],
  },
  {
    // Bundled in its browser build, dist/pdf-lib.min.js, as its package.json
    // and the notices in dist/pdf-lib.js name them. It also has code from
    // pdf.js, credited above.
    heading: "@cantoo/pdf-lib includes",
    components: [
      {
        name: "pdf-lib",
        by: "Andrew Dillon",
        license: "MIT",
        url: "https://github.com/Hopding/pdf-lib",
      },
      {
        name: "standard-fonts",
        by: "Andrew Dillon",
        license: "MIT",
        url: "https://github.com/Hopding/standard-fonts",
      },
      {
        name: "fflate",
        by: "Arjun Barrett",
        license: "MIT",
        url: "https://github.com/101arrowz/fflate",
      },
      {
        name: "culori",
        by: "Dan Burzo",
        license: "MIT",
        url: "https://github.com/Evercoder/culori",
      },
      {
        name: "node-html-better-parser",
        license: "MIT",
        url: "https://github.com/Sharcoux/node-html-parser",
      },
      {
        name: "html-entities",
        by: "Marat Dulin",
        license: "MIT",
        url: "https://github.com/mdevils/html-entities",
      },
      {
        name: "tslib",
        by: "Microsoft",
        license: "0BSD",
        url: "https://github.com/microsoft/tslib",
      },
      {
        name: "UPNG.js and UZIP.js",
        by: "Photopea",
        license: "MIT",
        url: "https://github.com/photopea/UPNG.js",
      },
      {
        name: "base64-arraybuffer",
        by: "Niklas von Hertzen",
        license: "MIT",
        url: "https://github.com/niklasvh/base64-arraybuffer",
      },
      {
        name: "PDFKit's path drawing",
        by: "Devon Govett",
        license: "MIT",
        url: "https://github.com/foliojs/pdfkit",
      },
    ],
  },
  {
    // What the viewer loads from /ocr/ (src/shared/ocr.js): its WebAssembly
    // core, tesseract.js-core, built from Tesseract, Leptonica and the image
    // libraries the binary names; the models; and, bundled in dist/'s
    // tesseract.min.js and worker.min.js, its dependencies, as its
    // package.json and the dist/*.LICENSE.txt notices name them.
    heading: "Tesseract.js includes",
    components: [
      {
        name: "tesseract.js-core",
        by: "Project Naptha",
        license: "Apache-2.0",
        url: "https://github.com/naptha/tesseract.js-core",
      },
      {
        name: "Tesseract OCR",
        by: "Google and the Tesseract contributors",
        license: "Apache-2.0",
        url: "https://github.com/tesseract-ocr/tesseract",
      },
      {
        name: "Tesseract's models (tessdata_best)",
        by: "Google",
        license: "Apache-2.0",
        url: "https://github.com/tesseract-ocr/tessdata_best",
      },
      // The models as npm packages, @tesseract.js-data/<language>.
      {
        name: "@tesseract.js-data",
        by: "Project Naptha",
        license: "MIT",
        url: "https://github.com/naptha/tessdata",
      },
      { name: "Leptonica", by: "Dan Bloomberg", license: "BSD-2-Clause", url: "http://www.leptonica.org" },
      { name: "libpng", license: "libpng-2.0", url: "http://www.libpng.org/pub/png/libpng.html" },
      { name: "zlib", by: "Jean-loup Gailly and Mark Adler", license: "Zlib", url: "https://zlib.net" },
      { name: "libjpeg", by: "the Independent JPEG Group", license: "IJG", url: "https://www.ijg.org" },
      { name: "LibTIFF", license: "libtiff", url: "https://libtiff.gitlab.io/libtiff/" },
      {
        name: "libwebp",
        by: "Google",
        license: "BSD-3-Clause",
        url: "https://chromium.googlesource.com/webm/libwebp",
      },
      {
        name: "wasm-feature-detect",
        by: "Google Chrome Labs",
        license: "Apache-2.0",
        url: "https://github.com/GoogleChromeLabs/wasm-feature-detect",
      },
      { name: "zlib.js", by: "Yuta Imaya", license: "MIT", url: "https://github.com/imaya/zlib.js" },
      { name: "bmp-js", by: "shaozilee", license: "MIT", url: "https://github.com/shaozilee/bmp-js" },
      {
        name: "idb-keyval",
        by: "Jake Archibald",
        license: "Apache-2.0",
        url: "https://github.com/jakearchibald/idb-keyval",
      },
      { name: "is-url", by: "Segment", license: "MIT", url: "https://github.com/segmentio/is-url" },
      {
        name: "regenerator-runtime",
        by: "Facebook",
        license: "MIT",
        url: "https://github.com/facebook/regenerator",
      },
      { name: "buffer", by: "Feross Aboukhadijeh", license: "MIT", url: "https://github.com/feross/buffer" },
      { name: "ieee754", by: "Feross Aboukhadijeh", license: "BSD-3-Clause", url: "https://github.com/feross/ieee754" },
    ],
  },
  {
    // Its dependencies, which electron-builder packs into app.asar, as
    // `npm ls --omit=dev --all` lists them.
    heading: "electron-updater includes",
    components: [
      {
        name: "builder-util-runtime",
        license: "MIT",
        url: "https://github.com/electron-userland/electron-builder/tree/master/packages/builder-util-runtime",
      },
      {
        name: "debug",
        by: "TJ Holowaychuk and Josh Junon",
        license: "MIT",
        url: "https://github.com/debug-js/debug",
      },
      { name: "ms", by: "Vercel", license: "MIT", url: "https://github.com/vercel/ms" },
      {
        name: "sax",
        by: "Isaac Z. Schlueter",
        license: "BlueOak-1.0.0",
        url: "https://github.com/isaacs/sax-js",
      },
      {
        name: "fs-extra",
        by: "JP Richardson",
        license: "MIT",
        url: "https://github.com/jprichardson/node-fs-extra",
      },
      {
        name: "jsonfile",
        by: "JP Richardson",
        license: "MIT",
        url: "https://github.com/jprichardson/node-jsonfile",
      },
      {
        name: "graceful-fs",
        by: "Isaac Z. Schlueter and Ben Noordhuis",
        license: "ISC",
        url: "https://github.com/isaacs/node-graceful-fs",
      },
      {
        name: "universalify",
        by: "Ryan Zimmerman",
        license: "MIT",
        url: "https://github.com/RyanZim/universalify",
      },
      {
        name: "js-yaml",
        by: "Vitaly Puzrin",
        license: "MIT",
        url: "https://github.com/nodeca/js-yaml",
      },
      // A port of Python's argparse, under Python's license.
      { name: "argparse", license: "Python-2.0", url: "https://github.com/nodeca/argparse" },
      {
        name: "lazy-val",
        by: "Vladimir Krivosheev",
        license: "MIT",
        url: "https://github.com/develar/lazy-val",
      },
      {
        name: "lodash.escaperegexp and lodash.isequal",
        by: "the JS Foundation",
        license: "MIT",
        url: "https://lodash.com",
      },
      {
        name: "semver",
        by: "Isaac Z. Schlueter",
        license: "ISC",
        url: "https://github.com/npm/node-semver",
      },
      {
        name: "tiny-typed-emitter",
        by: "Zurab Benashvili",
        license: "MIT",
        url: "https://github.com/binier/tiny-typed-emitter",
      },
    ],
  },
  {
    heading: "Electron includes",
    components: [
      { name: "Chromium", license: "BSD-3-Clause", url: "https://www.chromium.org" },
      { name: "Node.js", license: "MIT", url: "https://nodejs.org" },
      // Electron's autoUpdater on macOS, which installs the updates there, and
      // the frameworks it brings into the Mac app.
      {
        name: "Squirrel.Mac",
        by: "GitHub",
        license: "MIT",
        url: "https://github.com/Squirrel/Squirrel.Mac",
      },
      { name: "Mantle", license: "MIT", url: "https://github.com/Mantle/Mantle" },
      { name: "ReactiveObjC", license: "MIT", url: "https://github.com/ReactiveCocoa/ReactiveObjC" },
    ],
  },
  {
    heading: "Built and tested with",
    components: [
      { name: "electron-builder", license: "MIT", url: "https://www.electron.build" },
      { name: "NSIS", license: "Zlib", url: "https://nsis.sourceforge.io" },
      {
        name: "fpm",
        by: "Jordan Sissel",
        license: "MIT",
        url: "https://github.com/jordansissel/fpm",
      },
      { name: "Playwright", by: "Microsoft", license: "Apache-2.0", url: "https://playwright.dev" },
      // Playwright's build of it, which the web app's tests and trials run in
      // (test/web/, test/trials/run.js).
      { name: "WebKit", license: "BSD-2-Clause and LGPL-2.1", url: "https://webkit.org" },
      // The steps of .github/workflows/ci.yml that aren't commands, the web
      // app's deploy to GitHub Pages too.
      {
        name: "actions/checkout, setup-node, cache, upload-artifact, download-artifact, upload-pages-artifact and deploy-pages",
        by: "GitHub",
        license: "MIT",
        url: "https://github.com/actions",
      },
      // gh, with which CI's release job publishes the releases.
      { name: "GitHub CLI", by: "GitHub", license: "MIT", url: "https://cli.github.com" },
      // The virtual display CI's Linux end-to-end tests run on.
      {
        name: "Xvfb",
        by: "X.Org",
        license: "MIT",
        url: "https://gitlab.freedesktop.org/xorg/xserver",
      },
    ],
  },
];

/**
 * The About panel's credits: a line with each component's name, maker and
 * license, then its link, grouped under headings.
 *
 * @param {Record<string, string | null>} versions versions to show, by component name
 * @returns {string}
 */
export function creditsText(versions) {
  return CREDITS.map(({ heading, components }) =>
    [
      `${creditsHeading(heading)}:`,
      ...components.flatMap(({ name, by, license, url }) => {
        const version = versions[name];
        const named = `${name}${version ? ` ${version}` : ""}`;
        const title = by ? t("creditsBy", { name: named, by }) : named;
        return [license ? `${title} (${license})` : title, url];
      }),
    ].join("\n"),
  ).join("\n\n");
}

/**
 * @param {string} heading one of CREDITS's, in English
 * @returns {string} it in the language set
 */
export function creditsHeading(heading) {
  if (heading === "Built on") return t("creditsBuiltOn");
  if (heading === "Built and tested with") return t("creditsBuiltWith");
  const [, name] = /^(.+) includes$/.exec(heading) ?? [];
  return name ? t("creditsIncludes", { name }) : heading;
}
