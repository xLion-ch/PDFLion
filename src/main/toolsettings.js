/**
 * The tool settings every tab shares, kept in state.json: the eraser's mode
 * and size, the select tool's mode, the pages' colours, whether only a pen draws and whether that was ever chosen, under
 * `toolSettings`, and the favourites, under `favourites`.
 * tools.js checks them. A change from one tab reaches every tab, so that all
 * windows show the same favourites. A favourite's context menu is native.
 *
 * The channel names are repeated in src/preload/preload.cjs, which can't
 * import this module.
 */
import { ipcMain, Menu } from "electron";
import { fromViewer } from "./ipc.js";
import { getState, setState } from "./state.js";
import * as tabs from "./tabs.js";
import {
  changeToolSettings,
  parseFavourite,
  parseToolSettings,
  readToolSettings,
  removeFavourite,
} from "../shared/tools.js";
import { t } from "../shared/i18n.js";

/** Must run once the app is ready, before any window loads. */
export function handleToolSettings() {
  ipcMain.handle("pdflion:get-tool-settings", (event) => {
    if (!tabs.fromWebContents(event.sender) || !fromViewer(event)) return null;
    return currentToolSettings();
  });

  ipcMain.on("pdflion:set-tool-settings", (event, settings) => {
    const changes = parseToolSettings(settings);
    if (!tabs.fromWebContents(event.sender) || !fromViewer(event) || !changes) return;
    updateToolSettings(changes);
  });

  ipcMain.on("pdflion:favourite-menu", (event, value) => {
    const tab = tabs.fromWebContents(event.sender);
    const favourite = parseFavourite(value);
    if (!tab || !fromViewer(event) || !favourite) return;
    const win = tabs.windowOf(tab);
    if (!win) return;
    Menu.buildFromTemplate([
      {
        label: t("editFavourite"),
        click: () => {
          if (!tab.webContents.isDestroyed()) {
            tab.webContents.send("pdflion:edit-favourite", favourite);
          }
        },
      },
      {
        label: t("removeFavourite"),
        click: () =>
          updateToolSettings({
            favourites: removeFavourite(currentToolSettings().favourites, favourite),
          }),
      },
    ]).popup({ window: win });
  });
}

/** @returns {import("../shared/tools.js").ToolSettings} the settings every tab shares */
export function currentToolSettings() {
  return readToolSettings(getState("toolSettings"), getState("favourites"));
}

/**
 * Stores changed tool settings, from a tab or an import, and sends every tab
 * all of them.
 *
 * @param {Partial<import("../shared/tools.js").ToolSettings>} changes checked
 *   with tools.js
 */
export function updateToolSettings(changes) {
  const { eraser, select, pageColors, colours, penOnly, favourites } = changes;
  const changed = changeToolSettings(currentToolSettings(), changes);
  if (eraser || select || pageColors || colours || penOnly !== undefined) {
    setState("toolSettings", {
      eraser: changed.eraser,
      select: changed.select,
      pageColors: changed.pageColors,
      colours: changed.colours,
      penOnly: changed.penOnly,
      penOnlyChosen: changed.penOnlyChosen,
    });
  }
  if (favourites) setState("favourites", favourites);
  const settings = currentToolSettings();
  for (const tab of tabs.allTabs()) {
    if (!tabs.isHome(tab) && !tab.webContents.isDestroyed()) {
      tab.webContents.send("pdflion:tool-settings-changed", settings);
    }
  }
}
