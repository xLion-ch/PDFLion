/**
 * Help > Action Log: the last actions in the focused window's document, as
 * its bridge.js logs them, with what the document is like now, and the app's
 * and the system's versions, to tell what led to a problem. Copy puts it on
 * the clipboard as text, to paste into a report. It names no file, so that
 * it can be shared as it is: only the dialog's title names the document.
 */
import { app, clipboard, dialog } from "electron";
import { actionLog, COPY, isActionReport, OK } from "../shared/wording.js";
import { runCommand } from "./ipc.js";
import * as tabs from "./tabs.js";

const isLinux = process.platform === "linux";

/** The systems' names, as their users know them. */
const SYSTEMS = { darwin: "macOS", win32: "Windows", linux: "Linux" };

/**
 * Asks a tab's bridge.js for its action log, and shows it.
 *
 * @param {tabs.Tab} tab a document's
 */
export async function showActionLog(tab) {
  const log = await runCommand(tab, "actionLog");
  const win = tabs.windowOf(tab);
  // The page's own text, which it may have made up, but shown as text alone.
  if (!win || !isActionReport(log)) return;
  const report = `${appVersions()}\n${log}`;
  const { message, detail } = actionLog(tabs.documentName(tab), report);
  // macOS and Windows show the first button as the main one. GNOME puts it
  // last, rightmost.
  const buttons = isLinux ? [OK, COPY] : [COPY, OK];
  const { response } = await dialog.showMessageBox(win, {
    type: "info",
    message,
    detail,
    buttons,
    defaultId: buttons.indexOf(COPY),
    cancelId: buttons.indexOf(OK),
    noLink: true,
  });
  if (buttons[response] === COPY) clipboard.writeText(report);
}

/** @returns {string} PDFLion's version, what it runs on, and the system's */
function appVersions() {
  const build = app.isPackaged ? "" : " (dev)";
  const system = SYSTEMS[/** @type {keyof typeof SYSTEMS} */ (process.platform)] ?? process.platform;
  const { electron, chrome, node } = process.versions;
  return [
    `PDFLion ${app.getVersion()}${build}, Electron ${electron}, Chromium ${chrome}, Node.js ${node}`,
    `System: ${system} ${process.getSystemVersion()}, ${process.arch}, ${app.getLocale()}`,
  ].join("\n");
}
