> [!NOTE]
> This project contains AI-generated code.

![PDFLion Logo](resources/icon.svg)

# PDFLion

A PDF viewer for macOS, Windows and Linux. It's based on Mozilla's [pdf.js](https://github.com/mozilla/pdf.js).

- Opens PDFs from the file manager, the Open dialog, or dropped on a window, as tabs of the front window. Tabs can be dragged into another order, onto another window, or out into a window of their own.
- Saves form data and annotations into the file, or to a new one with Save As, and asks about unsaved changes before closing or quitting.
- File > New opens an untitled document with one blank page, US Letter or A4, whichever your region uses.
- In the sidebar's thumbnails, and in View > Page Overview, which shows them as a grid across the window, pages can be moved, copied, cut, deleted and exported, and PDFs or images added. A click on a page in the overview opens it. These changes are saved as a new file, which leaves out some of what the old one held, such as XMP metadata, layers and document scripts, and PDFLion asks first.
- Edit > Insert Page, also in the toolbar and above the thumbnails, adds a page after the current one, blank, lined, as a grid or dotted 5 mm apart, dotted 1 mm apart, or isometric, in light grey to write and draw over. It and Rotate Pages Left and Right above the thumbnails, in the sidebar and the page overview, are saved as additions to the end of the file, so everything else in it stays as it was.
- Edit > Recognise Text, also in the ⋮ menu, makes scans searchable: it reads the text of the pages without any, or of those checked in the thumbnails, and adds it to them invisibly, so that Find, selecting and copying reach it. It reads in your system's languages and English, or in the one chosen: Catalan, Czech, Danish, Dutch, English, French, German, Icelandic, Italian, Norwegian, Polish, Portuguese, Spanish or Swedish. It runs on your computer, and the text is saved as an addition to the end of the file. Polish and Czech letters that aren't in the standard PDF fonts, such as ł and ř, are saved as "?".
- Documents with a password can't have their pages changed or their text recognised, and signed documents ask first.
- Select, after the Eraser, selects drawings, highlights, text boxes and images within a rectangle, or by a click, with Shift or ⌘ (Ctrl) to add. A drag moves them, also to another page, Delete deletes them, and a selected image's handles resize it. Screenshot copies a rectangle of a page as an image, with its drawings.
- A right click on a page, or a long press with a finger or a pen, opens a menu with Cut, Copy, Paste, Delete, Colour, Line Width, Pen Type, Send to Back and Add Image from File…. Colour, Line Width and Pen Type change the drawings and highlights selected, Colour to one of the five or any other, or make drawings highlights and back, each one step to undo. Send to Back puts the images selected under the page's drawings, in the file too. Paste puts an image copied anywhere, or copied drawings, text boxes and images, where the menu opened, and Add Image from File… the image chosen. An image pasted, added or dropped on a page shows selected in Select, to move and resize it. pdf.js's own Add Image tool is gone.
- Each of Pencil's strokes is a drawing of its own, which Undo takes back alone. The Eraser, after Pencil and Highlight, erases the parts of lines it passes over, each piece left a drawing of its own, or whole drawings, also those another app left in the file, and highlights whole. A pen's eraser end erases too, without picking the Eraser.
- A stroke of Pencil's held still at its end for a second becomes a straight line, if it was nearly straight, as in Apple's Notes. Moving on before lifting moves the line's end. Its two ends then show as handles, which drag it longer or turn it, and a drag on the line moves it, while Pencil stays on, until a press elsewhere draws again. Select shows the ends of a line selected alone, also once the document is saved and opened again. A closed stroke held still the same way becomes a rectangle, a triangle, a circle or an ellipse, and moving on before lifting scales it.
- Text, in place of pdf.js's, opens a text box with a tap, which its handles resize freely, its text wrapping, and its frame moves. Its bar makes the selected text, or what's typed next, bold, italic, underlined, of a colour and a size, and lines bulleted or numbered lists. A tap elsewhere saves it into the PDF, as rich text other apps read, and a tap on it opens it again.
- Pencil and Highlight each offer five colours, which Change Colours, or a right click on one, replaces with any colour, for every window, and a free colour. The page menu's Colour offers the same.
- Save as Favourite, in the options of Highlight, Pencil and the Eraser, and in the text box's bar, keeps the tool's settings, such as a blue pencil 1 point wide, as a button in the toolbar of every window. A click on the favourite that's on turns its tool off.
- With a pen, such as a Surface Pen, only the pen draws once it has touched a page, as on an iPad: fingers scroll and zoom while any tool is on, as with none: Pencil, Highlight, Text, the Eraser, Select and Screenshot alike. Draw Only with a Pen, at the top of the ⋮ menu, turns that off for every tool.
- On a touchscreen whose browser shows no scrollbars to drag, as on an iPad, the pages get a scrollbar of their own on the right, whose thumb a finger or a pen drags.
- In Page Scrolling, a tap or click beside the page, or a swipe across it, turns to the previous or next page.
- Zoom, from a narrow button that shows the zoom's icon or percentage, rotation, search, sidebar, Presentation Mode and printing, from the menus and the platform's usual shortcuts.
- Follows the system's light or dark appearance, and its language: PDFLion's menus, buttons and messages are in English, German, French and Italian, and English for any other language. The viewer comes in pdf.js's many languages.
- Remembers the last window's place and recently opened files, and updates itself from the releases on GitHub.

PDFLion's only network requests of its own are its checks for updates. Links in a document open in your browser or mail app, and only `http`, `https` and `mailto` links open at all.

## Installing

PDFLion runs on macOS 13 Ventura or later, on Apple silicon and Intel Macs, on 64-bit Windows 10 and 11, and on 64-bit Ubuntu 22.04 and Linux Mint 21 or later. Pick the build for your computer from the [latest release](https://github.com/xLion-ch/PDFLion/releases/latest):

| Build | For |
|---|---|
| `PDFLion-<version>-mac-arm64.dmg` | Macs with Apple silicon (M1 and later) |
| `PDFLion-<version>-mac-x64.dmg` | Intel Macs |
| `PDFLion-<version>-win-x64.exe` | Windows; Windows on Arm runs it emulated |
| `PDFLion-<version>-linux-amd64.deb` | Ubuntu and Linux Mint on Intel and AMD processors |

PDFLion isn't signed with an Apple or Microsoft certificate, so macOS and Windows warn the first time.

**macOS:** open the DMG and drag PDFLion to Applications. The first launch is blocked with a message that Apple couldn't check the app: open System Settings > Privacy & Security, and click Open Anyway by the message about PDFLion. To make it the default for PDFs, select a PDF in Finder, choose File > Get Info, pick PDFLion under Open With, and click Change All.

**Windows:** run the installer. SmartScreen shows "Windows protected your PC": click More info, then Run anyway. PDFLion installs for your user only, without administrator rights, and appears under Open with for PDFs. To make it the default, use Settings > Apps > Default apps. Uninstall it from Settings > Apps.

**Linux:** in the folder with the package, run `sudo apt install ./PDFLion-<version>-linux-amd64.deb`. PDFLion appears among your apps, and under Open With for PDFs in Files and Nemo, where you can also make it the default. Uninstall it with `sudo apt remove pdflion`.

**iPad:** PDFLion is a web app there, with iPadOS 18 or later. Open [xlion-ch.github.io/PDFLion](https://xlion-ch.github.io/PDFLion/) in Safari, and add it with Share > Add to Home Screen: Safari deletes a website's data after 7 days without use, but not a Home Screen app's. The first visit downloads the app, about 12 MB, after which it works offline. PDFLion keeps its own copy of each document you open, through Open… or by dragging it from Files, and saves your changes into it. The file in Files changes only when you share the document and choose Save to Files, and until then PDFLion marks it "Not in Files". Removing the app from the Home Screen deletes its documents, so export them first (see Moving to another computer). Added in dark mode, its icon has a dark background, and it keeps the icon it was added with. Android tablets run it in Chrome, which hasn't been tried by hand.

### Updates

PDFLion checks for a new release when it starts and every 6 hours, downloads it in the background, and asks whether to restart now. Restart Now asks about unsaved changes first. Otherwise the update installs when you quit PDFLion, except on Linux, where installing asks for an administrator's password, so it installs only with Restart Now. On macOS PDFLion updates only from the Applications folder.

Check for Updates… and Check for Updates Automatically are in the PDFLion menu on macOS, and in the Help menu on Windows and Linux. A check tells GitHub your computer's IP address, and nothing else. A copy without Check for Updates… is from before updates came in: download the latest release once.

The web app checks when it opens, when the iPad is back online, and every 6 hours, downloads only what changed, and asks whether to restart now. Restart Now saves your documents first, and brings your tabs back. Otherwise the new version starts the next time PDFLion opens after iPadOS has closed it. Check for Updates… is in Home's ⓘ menu.

### Moving to another computer

File > Export Settings… saves your favourites, the eraser's and Pencil's settings and whether updates are checked automatically, as `PDFLion Settings.json`. File > Import Settings… on the other computer, on any of the three systems, asks first, then replaces those settings and adds the favourites you don't have there yet. Neither takes your documents or the recent documents along.

The web app keeps its documents itself, so its Home has Export… and Import… in the ⓘ menu. Export… makes the settings file, or a backup, `PDFLion Backup <date>.zip`, with the settings and every document under its own name, to save to Files. Import… takes either, on the same iPad or another, asks first, and never replaces a document: one changed since the backup comes in as a copy. To get the settings out of a backup on a Mac or PC, open the ZIP in Finder or Explorer, and import the `PDFLion Settings.json` inside with File > Import Settings….

## Shortcuts

| | macOS | Windows | Linux |
|---|---|---|---|
| New | ⌘N | Ctrl+N | Ctrl+N |
| Open… | ⌘O | Ctrl+O | Ctrl+O |
| Home | ⇧⌘H | Ctrl+Shift+H | Ctrl+Shift+H |
| Save / Save As… | ⌘S / ⇧⌘S | Ctrl+S / Ctrl+Shift+S | Ctrl+S / Ctrl+Shift+S |
| Print… | ⌘P | Ctrl+P | Ctrl+P |
| Close Tab | ⌘W | Ctrl+W | Ctrl+W |
| Close Window | ⇧⌘W | Ctrl+Shift+W | Ctrl+Shift+W |
| Show Next Tab | ⌃Tab or ⇧⌘] | Ctrl+Tab or Ctrl+Page Down | Ctrl+Tab or Ctrl+Page Down |
| Show Previous Tab | ⌃⇧Tab or ⇧⌘[ | Ctrl+Shift+Tab or Ctrl+Page Up | Ctrl+Shift+Tab or Ctrl+Page Up |
| Find… | ⌘F | Ctrl+F | Ctrl+F |
| Insert Page > Blank | ⇧⌘N | Ctrl+Shift+N | Ctrl+Shift+N |
| Eraser | ⇧⌘E | Ctrl+Shift+E | Ctrl+Shift+E |
| Toggle Sidebar | ⌥⌘S | F4 | F4 |
| Page Overview | ⌥⌘6 | Ctrl+Shift+O | Ctrl+Shift+O |
| Zoom In / Zoom Out | ⌘+ / ⌘− | Ctrl++ / Ctrl+− | Ctrl++ / Ctrl+− |
| Actual Size | ⌘0 | Ctrl+0 | Ctrl+0 |
| Rotate Left / Right | ⌘L / ⌘R | Ctrl+L / Ctrl+R | Ctrl+L / Ctrl+R |
| Presentation Mode | ⇧⌘F | Ctrl+Shift+F | Ctrl+Shift+F |
| Full Screen | ⌃⌘F | F11 | F11 |
| Quit | ⌘Q | (closing the last window) | Ctrl+Q |

## Building from source

You need [Node.js](https://nodejs.org) 24 (see `.nvmrc`), Git, and a Mac, a Windows PC or a Linux PC.

```sh
git clone --recurse-submodules https://github.com/xLion-ch/PDFLion.git
cd PDFLion
npm install
npm start                      # runs PDFLion from the source; the first run also builds pdf.js
npm start -- path/to/file.pdf  # and opens a file
npm run build                  # runs all the tests, then builds the installers into dist/
```

`npm run build` builds both Mac versions on a Mac, and with Rosetta (`softwareupdate --install-rosetta`) the Windows installer too, the Windows installer on Windows, and the `.deb` on Linux, which needs `ar` (`sudo apt install binutils`).

## Development

```sh
npm test               # unit tests
npm run test:e2e       # end-to-end tests, in invisible windows that never take the focus (not on CI)
npm run test:web       # build the web app, and test it in Playwright's WebKit and Chromium
npm run pdfjs:check    # is there a newer pdf.js release?
npm run pdfjs:update   # switch to it and rebuild pdf.js
```

GitHub Actions runs the tests on macOS, Windows and Linux, and the web app's on macOS, for every pull request into `main`, and every push to `main` or `dev` that changes more than Markdown files. Only for a push to `main` does it then build the installers, and release them (see Releasing). They're numbered `<major>.<minor>.<commits>`, from `package.json` and the commit count. `node scripts/version.js` prints the version of the commit checked out.

pdf.js is a Git submodule in `vendor/pdf.js`, pinned to a release and never edited. PDFLion adds to it from outside, in `src/viewer/`, and the main process is in `src/main/`. [CLAUDE.md](CLAUDE.md) describes the architecture, the rules and the decisions behind them.

### Trying the web app on an iPad

The web app for the iPad, in `src/web/`, runs the same viewer in Safari, keeps its own copy of each document, and saves into it by itself, with Share to put a document back into Files. Once it has run, it works offline, and it updates itself when a new build is served. GitHub Pages serves each release's at `https://xlion-ch.github.io/PDFLion/`, and `scripts/serve-web.js` serves a build at `/PDFLion/` the way Pages does.

```sh
npm run web:build                 # build dist/web/
npm run web:serve                 # serve it at http://localhost:8080/PDFLion/
npm run web:serve -- --https      # the same over HTTPS, for an iPad on the same network
```

The app runs from the copy its service worker keeps, so a reload shows the same build. After `npm run web:build`, a build with other files is offered as an update: at once with the ⓘ menu's Check for Updates…, and its Restart Now brings it up.

CI keeps the web app of each pull request from this repository as `PDFLion-<version>-web`, for 14 days, under the run's Artifacts. To try the build that would be released, download it, unzip it into a folder, and serve that with `npm run web:serve -- --https <folder>`.

Trials in `test/trials/` find out what the web app can rely on: today's viewer, and pages that measure memory, large files in IndexedDB, large backups, the Apple Pencil, keys, printing and safe areas.

```sh
npm run web:trials                # build dist/trials/ and serve it at http://localhost:8080/PDFLion/
npm run web:trials -- --https     # the same over HTTPS, for an iPad on the same network
node test/trials/run.js           # the trials that need no hands, in Playwright's WebKit and Chromium
```

Each trial shows its results, and sends them to the Mac, into `test/trials/results.jsonl`. The iOS Simulator reaches the Mac at `localhost`, which counts as secure: boot an iPad there, and open `http://localhost:8080/PDFLion/` in its Safari, or run `xcrun simctl openurl booted http://localhost:8080/PDFLion/`. A real iPad needs HTTPS for the service worker, with a certificate it trusts:

1. Run `npm run web:serve -- --https`, or `npm run web:trials -- --https`, and allow Node to accept incoming connections if macOS asks. It prints the addresses, such as `https://Your-Mac.local:8080/PDFLion/`. The first run makes the certificate, which `~/.pdflion-web-server/` keeps.
2. On the iPad, open `https://Your-Mac.local:8080/certificate.crt` in Safari, going past the warning with Show Details, and allow the download. Or AirDrop `~/.pdflion-web-server/certificate.crt` to it.
3. Install it from Settings > Profile Downloaded, then turn it on under Settings > General > About > Certificate Trust Settings.
4. Open the printed address. To try it as a Home Screen app too, add it with Share > Add to Home Screen.

The certificate is a root the iPad trusts. Its name constraints keep it to `localhost`, `.local` names and private network addresses, but keep its key in `~/.pdflion-web-server/` to yourself. Afterwards, remove the profile under Settings > General > VPN & Device Management. A new certificate, made when the Mac's name changes, needs trusting again.

## Releasing

Every push to `main` that changes more than Markdown files is a release. Once its tests and builds pass on all three platforms and the web app's tests pass, CI publishes the GitHub release `v<version>`, with the installers, the Mac `.zip` files and the update files, then deploys the web app of the same commit to GitHub Pages. Installed copies, and web apps on Home Screens, update to it within 6 hours. A failed run releases and deploys nothing, a commit is never released twice, and an older commit's run never deploys its web app over a newer one's. So:

1. Make the change on `dev`, and open a pull request from `dev` into `main`. CI runs the tests, and keeps the web app's build to try, but builds no installers.
2. Go through the checks by hand below that the change touches, with installers built from `dev` with `npm run build` on each platform, and the pull request's web app served to an iPad (see Trying the web app on an iPad). The installers are `<major>.<minor>.0`, so with automatic checks on, they update themselves to the latest release. The Windows and Linux checks haven't been done for any release yet.
3. Merge it. CI then builds the installers, releases them, and deploys the web app.

If the deploy fails after the release is out, re-run the run's failed jobs, which deploys that release's web app.

To raise the major or minor version, edit `package.json`, keeping the patch version at 0. Update pdf.js in a pull request of its own, as [CLAUDE.md](CLAUDE.md) describes.

The releases rely on settings of the repository on GitHub:

- A ruleset protects `main`: changes come through pull requests, the checks `pdf.js`, `mac`, `windows`, `linux` and `web` must pass, and `main` can't be force-pushed, which could lower the version, or deleted. `pdf.js` is required too, since GitHub counts skipped checks as passed.
- The `release` environment allows only `main`, and so does `github-pages`, which the deploy runs in.
- Settings > Pages builds from GitHub Actions, with Enforce HTTPS on.
- The xLion-ch account has no other GitHub Pages site with scripts from others: every Pages site of the account shares the web app's origin, `xlion-ch.github.io`, and could read its documents.
- Everyone who can push to `main` or change these settings uses two-factor authentication.

### Checks by hand

On a Mac with Apple silicon:

- The DMG installs on a Mac that has never run PDFLion, and the app starts once allowed under Privacy & Security. Made the default in Finder's Open With, it opens PDFs.
- The shortcuts work from the keyboard, without pdf.js also acting on them: ⌘S saves without a download, ⇧⌘F starts Presentation Mode, ⇧⌘N inserts one page, ⌥⌘6 opens and closes the page overview, also with a Swiss German or French keyboard layout, and ⇧⌘E turns the eraser on and off, also with the overview open or Pencil on.
- The title bar's proxy icon follows the selected tab, and opened files appear in the Dock menu's recent documents.
- Clicking the Dock icon with no window open shows Home, and so does ⇧⌘H.
- With "Prefer tabs when opening documents" set to Always, windows still don't become macOS's own tabs.
- The viewer follows the appearance setting, Print shows the native dialog with every page, and a trackpad pinch zooms the pages, not the window.
- The previous release, downloaded from GitHub and installed in Applications, offers the latest about 10 seconds after it starts. Restart Now with an edited document asks about it first, then installs and starts the new version, with no prompt about modifying apps and no other Gatekeeper warning. Later, then ⌘Q, installs it without starting PDFLion again. Started from Downloads without moving it, Check for Updates… says it can't be installed there.
- On an Intel Mac, or under Rosetta, the x64 build starts.

On a Windows PC:

- `npm run build` passes in PowerShell.
- The installer runs without administrator rights after SmartScreen's More info > Run anyway. Made the default under Open with, PDFLion opens PDFs, and uninstalling removes the app and its file association.
- Ctrl+O, Ctrl+S, Ctrl+P, Ctrl+F, Ctrl+Shift+F, Ctrl++, Ctrl+=, Ctrl+−, Ctrl+0, F4, F11, Ctrl+W, Ctrl+Shift+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Page Down, Ctrl+Page Up, Ctrl+Shift+N, Ctrl+Shift+O and Ctrl+Shift+E each do one thing, and pdf.js doesn't also act on them. AltGr characters can still be typed into form fields, and Alt+F opens the File menu.
- Editing a form puts `*` before the title, and closing the window, Exit, and closing the last window each ask about it.
- A PDF opened from Explorer while PDFLion runs opens as a tab of its front window, in front of other windows, or selects its tab if it's open already. A PDF dropped from Explorer onto a window opens as a tab there.
- A launch without a file shows Home, and so does a launch with a file that can't be read, once it has said so. Started again without a file, PDFLion brings its window forward with Home.
- Saving a file another app has open, and saving to a network share, either works or shows an error and keeps the changes. If antivirus scanning makes saving fail with `EPERM` or `EBUSY`, saving needs a short retry. A large PDF on a network share shows its first page before the rest has loaded.
- Shutting down or signing out with unsaved changes waits while PDFLion asks about them.
- The taskbar button groups with the pinned or Start menu shortcut, and the jump list shows recent files.
- The viewer follows Settings > Personalization > Colors, and a touchpad or touchscreen pinch zooms the pages.
- The previous release offers the latest about 10 seconds after it starts, and SmartScreen and Defender let the downloaded installer run. Restart Now with an edited document asks about it first, then installs without showing the installer or asking for administrator rights, and starts the new version. Later, then quitting, installs it without starting PDFLion again. Shutting down with an update downloaded doesn't install it, and the next launch offers it again.

On Ubuntu 24.04 in its default Wayland session, and on Linux Mint 22 Cinnamon, which uses X11:

- `npm run build` passes.
- `sudo apt install ./dist/PDFLion-<version>-linux-amd64.deb` installs it, and PDFLion starts from the app menu with Chromium's sandbox on: `grep Seccomp /proc/$(pgrep -f -- --type=renderer | head -1)/status` shows `Seccomp: 2`.
- The app menu and the dock show PDFLion's icon, and the dock groups its windows with the launcher.
- PDFLion is under Open With for PDFs in Files and Nemo, and PDFs keep their own icon. Made the default, it opens PDFs, and `sudo apt remove pdflion` removes the app and its Open With entry.
- A PDF opened from the file manager while PDFLion runs opens as a tab of its front window, or selects its tab if it's open already.
- Ctrl+O, Ctrl+S, Ctrl+P, Ctrl+F, Ctrl+Shift+F, Ctrl++, Ctrl+=, Ctrl+−, Ctrl+0, F4, F11, Ctrl+Q, Ctrl+W, Ctrl+Shift+W, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+Page Down, Ctrl+Page Up, Ctrl+Shift+N, Ctrl+Shift+O and Ctrl+Shift+E each do one thing, and pdf.js doesn't also act on them, also in a text field while an input method such as IBus runs. Alt+F opens the File menu.
- Editing a form puts `*` before the title, and closing the window, File > Quit, and closing the last window each ask about it, with Save as the rightmost button. Shutting down with unsaved changes shows that prompt for as long as systemd waits.
- A launch from the app menu shows Home, and starting it again brings its window forward with Home.
- File > Open Recent lists opened files, and Help > About PDFLion shows the version, the icon and the credits.
- On Wayland and on X11, the viewer follows the light or dark style, Print shows every page, and a touchpad pinch zooms the pages.
- The previous release's `.deb` offers the latest about 10 seconds after it starts. Restart Now with an edited document asks about it first, then shows the password prompt, installs and starts the new version, with its sandbox on. Cancelling the prompt, which electron-updater then shows again, for `apt-get install -f`, leaves PDFLion running, and it says the update wasn't installed. Answering only the second prompt mustn't restart the old version as if it had updated. Quitting installs nothing.

On every platform, and on Linux both on Wayland and on X11:

- A tab dragged within the tab bar moves there, onto another window's tab bar joins it there, onto another window's document becomes its last tab, and outside every window opens in a window of its own, under the pointer where the platform allows. Home stays the leftmost tab, nothing can be dropped before it, and it can't be dragged. A window left with only Home after its last document leaves closes, and the document keeps its scroll position and unsaved changes. Esc cancels a drag, except on Wayland, where it tears the tab off.
- Clicking a tab, Show Next Tab and Show Previous Tab give that document the keys: the arrow keys scroll it right away.
- With one document, an edited form shows as `name.pdf — Edited` with a dot in the close button on macOS, and `*name.pdf` on Windows and Linux. With several, the edited tab shows a dot instead of its close button until the pointer is over it. Closing a window with several edited tabs asks about each in turn, showing it, and Cancel keeps the window open.
- Presentation Mode fills the screen without the tab bar, and leaving full screen ends it.
- The tab bar follows the light or dark appearance, and high contrast where there is one.
- The toolbar's own buttons, Insert Page with its menu, the page overview's and the favourites', show in light and dark mode and in high contrast.
- Each background of Insert Page prints as it shows, and looks the same in Preview, Acrobat and a browser, the dots too.
- Insert Page is disabled for a document with a password. On a document signed with a real signing tool, inserting or rotating pages asks first, and Acrobat still validates the signed revision afterwards.
- In the thumbnails and the page overview, dragging pages with a mouse, a trackpad or a touchscreen moves them, in the overview also to another row. A PDF dragged from the file manager onto the thumbnails adds its pages there, and onto the document opens as a tab. Export selected asks where to save the pages. Moved and rotated pages stay so after saving and reopening, also in Preview, Acrobat or a browser. A document with a password shows no checkboxes, Manage menu or add button, and its pages can't be dragged. A signed document asks before the first drag. Moving pages in a document with XMP metadata, such as one from Word or Pages, asks at Save, naming what goes.
- While the page overview is open, its toolbar button shows on and the sidebar's off, and in the narrowest window, 560 pixels wide, it shows one column with its header's buttons inside. Closing it leaves the document and the sidebar as they were.
- The Eraser works with a mouse, a trackpad, a touchscreen and a pen, with its circle as large as the eraser at every zoom. A fast Line drag across many strokes cuts them all where it passed, without lag, and what's left keeps its look, also in Preview or Acrobat after saving. It erases another app's drawing, such as Preview's markup, and saving removes it there too. While it's on, the Eraser shows on and Pencil off, and Pencil turns it off and draws. Edit > Undo and Redo, clicked in the menu, undo and redo erasing, and in a form field ⌘Z (Ctrl+Z) still undoes typing.
- Select works with a mouse, a trackpad, a touchscreen and a pen: a rectangle selects drawings, highlights, text boxes and images, a drag moves them, also onto the next page, and Undo puts them back. A selected image's corner handles resize it, keeping its shape, and Select stays on. Screenshot's image pastes into Preview, Pages or Word as the rectangle showed, sharp on a Retina screen.
- A line drawn with Pencil and held for a second snaps straight with a mouse, a trackpad, a touchscreen and a pen, in the colour, thickness and opacity chosen, and a curve held so stays as drawn. Its ends' handles show on the white page in light and dark mode, and drag at any zoom and on a page turned with View > Rotate. Undo takes the line back in one step, and then each drag of it. Saved, it opens as a line in Preview and Acrobat.
- Select two strokes of Pencil's, and right-click one: Colour, Line Width and Pen Type show a check by what they have, and give both a colour, a width, or make them highlights in Highlight's colour in the same place and back, in place, each undone by one Undo. Colour's Other Colour… opens the system's colour picker, whose colour both take.
- Pencil's options show Black, Green, Blue, Purple and Red, Highlight's its yellow, green, blue, pink and red, with a colour wheel and Change Colours. A click on one draws in it. Change Colours, then a click on one, opens the system's colour picker, whose colour replaces it in every window, and after a restart, and a new tab's Pencil starts in the first. Picking a colour in the wheel shows it in the wheel, with no preset checked. On an iPad, the same with taps. Saved, reopened, and in Preview, they keep it. On an iPad, the same with a long press.
- A right click on a page shows Cut, Copy, Paste, Delete, Colour, Line Width, Pen Type, Send to Back and Add Image from File…, Paste enabled only for an image or copied drawings, and Send to Back only for an image selected in Select. Draw a stroke, save, reopen, and paste an image over it: with no tool on it covers the stroke, and after Send to Back it doesn't, also once saved and reopened, or in Preview. An image of the file, with Pencil turned on at 50 % and then zoomed to 400 %, stays sharp. Add Image from File… opens the system's Open dialog for images, and puts a PNG, JPEG or SVG chosen where the menu opened. ⌘V (Ctrl+V) of an image puts it in the middle of the page, an image dragged from Finder or Explorer where it's dropped, and the toolbar has no Add Image. An image copied in Preview, a browser or a screenshot (⌃⇧⌘4) pastes centred where the menu opened, also on a page turned with View > Rotate. On an iPad, a long press opens the same menu, and Paste asks, or not for the app's own screenshot. Saving and reopening keeps the pasted image, also in Preview or Acrobat.
- A pen's eraser end, such as a Surface Pen's, erases with Pencil on, which then draws on, with Highlight on, and with no tool on, which turns the Eraser on, and its drag doesn't scroll the page.
- A document opens without the sidebar, also one that was closed with it open, or whose file asks for its thumbnails or outline.
- Edit > Recognise Text > Automatic, on a scanned letter in the system's language, and German, French and Italian on scans in those languages: the bar shows each page's progress, the pages look as they did, and Find, selecting and copying get the text, its accents and umlauts, word by word and in place. After saving, Preview's and Acrobat's search find the words too, and a selection there covers them. Cancel stops at once and changes nothing. A 20-page scan finishes, and a document with text says it has some.
- On a touchscreen with a pen, such as a Surface's: the pen's first stroke turns Draw Only with a Pen on, which the ⋮ menu shows, after which a finger scrolls and pinches with Pencil, Highlight or the Eraser on, and draws or erases nothing, while Select and Screenshot still take a finger. A palm resting on the screen while the pen draws neither scrolls nor ends the stroke. Turned off, it stays off, also after a restart. A long press of a finger on a favourite shows its menu once, without picking the favourite, and the toolbar's buttons stay large enough to tap.
- Save as Favourite shows as an outlined button, which Tab reaches, and says Saved, then Already a Favourite when clicked again.
- Edit Favourite, from a favourite's context menu, opens its tool's options with its settings, where Update Favourite changes it in its place, in every window. Choosing another tool leaves it as it was.
- Favourites in pale and dark colours show in light and dark mode, with legible sizes. With twenty, the toolbar shows as many as fit, and the ★ menu the rest, scrolling in a short window, and both follow the window as it's resized. The ★ menu works with Tab, the arrow keys, Enter and Esc. A favourite picks its tool with the tool's options closed, and picking one with a drawing selected leaves the drawing as it was.
- A favourite dragged onto another, with a mouse or a trackpad, shows a line where it'll go, and moves there in every window: in the toolbar, in the ★ menu, and from the menu onto the toolbar.
- In system languages other than English and German, the toolbar fits as a window narrows a little at a time: its buttons get smaller, then favourites move into the ★ menu, the previous and next page buttons go, and last the zoom button. Nothing comes back until the window gets wider.
- Home lists the documents opened, newest first, with their first pages, folders and times, and marks those open in a tab. Home is every window's leftmost tab, a Home icon without a close button, and stays when the last document closes. A card opens its document in a new tab, and Open…, New and a PDF dragged from the file manager do too. Close Tab (⌘W, Ctrl+W) on Home closes the window, and asks about edited documents first. The context menu's Show in Finder, Explorer or Files shows the file, and Remove from Recent and Clear take documents off. The arrow keys, Return and Delete (Backspace on macOS) work on the cards, and VoiceOver, Narrator or Orca reads each card's name, folder and time. Home follows the light or dark appearance and high contrast, and fits a window 560 pixels wide.
- File > Export Settings… writes the favourites and settings, and File > Import Settings… on another platform asks first, then adds the favourites to every window's toolbar, without repeats. A file that isn't a settings file shows an alert and changes nothing.
- File > New gives a US Letter page with the region set to the United States or Canada, and an A4 page with Switzerland or the United Kingdom. ⌘N works on macOS with no window open. Closing an edited new document asks about saving, and Save asks where.
- Each of Pencil's strokes counts as a change, shows no box or delete button, and Save keeps it: after saving, reopening the file shows them. A stroke started over another draws, and the Eraser's Object mode erases one stroke at a time.
- With the system set to German, French or Italian, the menus, Home, the tab bar, the toolbar's own buttons and PDFLion's alerts are in that language, and in Swiss German without ß. Access keys work in Windows' and Linux's menus.

The web app, on an iPad with iPadOS 18 and one with iPadOS 26, in Safari and as a Home Screen app, served as above:

- Home's Open… shows the Files picker, and the PDFs picked open as tabs after Home, which stays as the leftmost tab, an icon alone, a 44-point target. Picking the same file again opens the document PDFLion keeps. A PDF dragged from Files in Split View onto Home, the strip or a document opens too.
- A change saves by itself after about 2 seconds. The first save ever explains that the file in Files hasn't changed, and later the first save of each document says so in a message at the bottom, with Share…. The toolbar's status and Home's card say "Not in Files", or "Only in PDFLion" for a new document.
- Share, in the ⋮ menu with Print, or a tap on the toolbar's status, shows the share sheet. Save to Files asks to replace the file there, then replaces it, and the status goes. Mail attaches the document as it is.
- Drawing, then going to the Home Screen and ending PDFLion in the app switcher, then opening it again, keeps the drawing in the document, and brings back the tabs, the one that showed, and each document's page and zoom.
- With six documents open, switching between them keeps working, those not shown for longest load again where they were, and iPadOS doesn't reload the app. A 200 MB PDF opens, and autosaves without stalling drawing.
- After one launch online, the app and its documents open in Airplane Mode, also after ending it in the app switcher. A new build served meanwhile is offered once Wi-Fi is back, or from the ⓘ menu's Check for Updates…: Restart Now brings it up with the tabs, and Later keeps the old one until the app has been ended.
- A page deleted in the sidebar asks first if the document has XMP metadata, and is saved once another tab shows or the app is left, and not while pdf.js offers to undo it.
- With a hardware keyboard, ⌘O, ⌘N, ⌘W, ⌘S, ⇧⌘S, ⇧⌘N, ⌥⌘6, ⇧⌘E, ⇧⌘H, ⌃Tab and ⌃⇧Tab each do one thing, where iPadOS lets them through, and ⌘P, ⌘F and the zoom keys stay pdf.js's.
- With a trackpad, or a long press of a finger or the Pencil, a card's context menu renames and deletes its document, which asks first, and a tab's closes it or the others. A long press on a favourite shows Edit Favourite and Remove Favourite, and dragging it on moves it among the others.
- Drawing with each kind of Apple Pencil keeps up with it, without gaps. The first stroke turns Draw Only with a Pen on, after which fingers scroll and pinch the pages with Pencil, Highlight or the Eraser on, and a palm resting on the screen neither scrolls nor draws. On an iPad with Pencil hover, the Eraser's circle follows the hovering Pencil. Scribble writes into form fields and text boxes. With Text on, a tap opens a box with the keyboard, its handles resize it with a finger or the Pencil, and its bar's bold, colour, size and lists format what's selected and what's typed next.
- A Pencil stroke held still at its end for a second snaps straight, or into a rectangle, a triangle or a circle if it's closed, with no menu or magnifier from Safari, and the Pencil drags the line's ends and the line, while a finger beside it scrolls with Draw Only with a Pen on.
- A pinch or a double tap on the toolbar, the strip or Home zooms nothing, and a long press there shows no callout. Buttons, tabs, menu items and cards are easy to tap.
- A pinch with two fingers on the pages zooms the document smoothly about the fingers, and the app stays as it was. So does a pinch on the Magic Keyboard's trackpad, or at least the app doesn't zoom, from the Home Screen too.
- A long press with a finger beside the text, with no tool on, opens the page menu, and Paste puts an image copied in Photos there. On text, it selects a word. Nothing marks the whole page.
- Select and Screenshot work with a finger and with the Pencil, also after the Pencil turned Draw Only with a Pen on.
- Recognise Text, from the ⋮ menu, reads a 10-page scan photographed with Files' Scan Documents, in Automatic and in a language chosen, also in Airplane Mode, without Safari reloading the tab, and Find then finds its words.
- A scrollbar shows on the right of the pages, whose thumb a finger or the Pencil drags through the document, and it follows a scroll with a finger.
- In Split View, Slide Over, Stage Manager and iPadOS 26's windows at their smallest, the toolbar fits, putting the drawing tools into one button and Find, Page Overview and Insert Page, with its backgrounds below it, into the ⋮ menu as it narrows, and nothing is under the window controls.
- Home's ⓘ menu shows About, with the versions and credits, Check for Updates…, Export…, Import…, the pen setting, and the storage the documents take.
- Export… with the documents, then Save to Files, gives a ZIP that Files opens, with every document. Deleting the app from the Home Screen, adding it again and importing that ZIP brings back the documents, their "Not in Files" marks and the settings, and importing it again adds nothing. A backup of more than 1 GB exports and imports, with its progress shown. Settings exported on a Mac, AirDropped to the iPad and imported there, add the favourites, and the iPad's Settings Only imports on a Mac.
- Links in a document open in Safari, and the viewer and Home opened on their own show nothing.

## License

PDFLion is licensed under the [Apache License 2.0](LICENSE).

## Credits

PDFLion is built on:

- [pdf.js](https://github.com/mozilla/pdf.js) by Mozilla (Apache-2.0)
- [Electron](https://www.electronjs.org) (MIT)
- [@cantoo/pdf-lib](https://github.com/cantoo-scribe/pdf-lib) by Cantoo, which inserts pages (MIT)
- [Tesseract.js](https://github.com/naptha/tesseract.js) by Project Naptha, which recognises the text of scanned pages (Apache-2.0)
- [electron-updater](https://github.com/electron-userland/electron-builder/tree/master/packages/electron-updater), which downloads and installs updates (MIT)
- [Material Symbols](https://github.com/google/material-design-icons) by Google, the viewer's icons (Apache-2.0)
- a [lion icon](https://www.svgrepo.com/svg/484717/lion) from SVG Repo, the app icon (public domain)
- [Material Design 3](https://m3.material.io) by Google, the design guidelines the viewer follows
- [Unicode CLDR](https://cldr.unicode.org) by Unicode, whose paper size data decides between US Letter and A4 for new documents (Unicode-3.0)

pdf.js includes:

- [Fluent](https://github.com/projectfluent/fluent.js) by Mozilla, which localizes the viewer (Apache-2.0)
- the viewer's translations, by [Firefox's localizers](https://github.com/mozilla-l10n/firefox-l10n) (MPL-2.0)
- [OpenJPEG](https://github.com/uclouvain/openjpeg), for JPEG 2000 images (BSD-2-Clause)
- the JBIG2 image decoder and the Foxit fonts from [PDFium](https://pdfium.googlesource.com/pdfium/) (BSD-3-Clause)
- [qcms](https://github.com/FirefoxGraphics/qcms) by Mozilla, for colour management (MIT)
- [QuickJS](https://bellard.org/quickjs/) by Fabrice Bellard and Charlie Gordon, which runs a PDF's scripts in a sandbox (MIT)
- [Liberation Sans](https://github.com/liberationfonts/liberation-fonts) by Red Hat, for fonts a PDF uses without embedding them (GPL-2.0 with the font exception)
- [Adobe's CMaps](https://github.com/adobe-type-tools/cmap-resources), for Chinese, Japanese and Korean text (BSD-3-Clause)
- a CMYK colour profile from [Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles) (CC0-1.0)

@cantoo/pdf-lib includes, in the build PDFLion ships:

- [pdf-lib](https://github.com/Hopding/pdf-lib) by Andrew Dillon, of which it's a fork (MIT)
- [standard-fonts](https://github.com/Hopding/standard-fonts) by Andrew Dillon, with Adobe's metrics of the 14 standard PDF fonts (MIT)
- [fflate](https://github.com/101arrowz/fflate) by Arjun Barrett, for compression (MIT)
- [culori](https://github.com/Evercoder/culori) by Dan Burzo, for colours (MIT)
- [node-html-better-parser](https://github.com/Sharcoux/node-html-parser) and [html-entities](https://github.com/mdevils/html-entities) by Marat Dulin, for SVG (MIT)
- [tslib](https://github.com/microsoft/tslib) by Microsoft (0BSD)
- [UPNG.js and UZIP.js](https://github.com/photopea/UPNG.js) by Photopea, for PNG images (MIT)
- [base64-arraybuffer](https://github.com/niklasvh/base64-arraybuffer) by Niklas von Hertzen (MIT)
- path drawing from [PDFKit](https://github.com/foliojs/pdfkit) by Devon Govett (MIT), and stream decoding from pdf.js

Tesseract.js includes, in the files PDFLion ships:

- [tesseract.js-core](https://github.com/naptha/tesseract.js-core) by Project Naptha, Tesseract compiled to WebAssembly (Apache-2.0), built from:
  - [Tesseract OCR](https://github.com/tesseract-ocr/tesseract) by Google and the Tesseract contributors (Apache-2.0)
  - [Leptonica](http://www.leptonica.org) by Dan Bloomberg, for images (BSD-2-Clause)
  - [libpng](http://www.libpng.org/pub/png/libpng.html) (libpng-2.0), [zlib](https://zlib.net) by Jean-loup Gailly and Mark Adler (Zlib), [libjpeg](https://www.ijg.org) by the Independent JPEG Group (IJG), [LibTIFF](https://libtiff.gitlab.io/libtiff/) (libtiff) and [libwebp](https://chromium.googlesource.com/webm/libwebp) by Google (BSD-3-Clause)
- [Tesseract's models](https://github.com/tesseract-ocr/tessdata_best) by Google, for the 14 languages it reads (Apache-2.0), as the npm packages of [@tesseract.js-data](https://github.com/naptha/tessdata) by Project Naptha (MIT)
- [wasm-feature-detect](https://github.com/GoogleChromeLabs/wasm-feature-detect) by Google Chrome Labs (Apache-2.0), [idb-keyval](https://github.com/jakearchibald/idb-keyval) by Jake Archibald (Apache-2.0), [zlib.js](https://github.com/imaya/zlib.js) by Yuta Imaya (MIT), [bmp-js](https://github.com/shaozilee/bmp-js) by shaozilee (MIT), [is-url](https://github.com/segmentio/is-url) by Segment (MIT), [regenerator-runtime](https://github.com/facebook/regenerator) by Facebook (MIT), [buffer](https://github.com/feross/buffer) (MIT) and [ieee754](https://github.com/feross/ieee754) (BSD-3-Clause) by Feross Aboukhadijeh, bundled in its scripts

electron-updater includes:

- [builder-util-runtime](https://github.com/electron-userland/electron-builder/tree/master/packages/builder-util-runtime) (MIT)
- [debug](https://github.com/debug-js/debug) by TJ Holowaychuk and Josh Junon (MIT)
- [ms](https://github.com/vercel/ms) by Vercel (MIT)
- [sax](https://github.com/isaacs/sax-js) by Isaac Z. Schlueter, which reads the release feed (BlueOak-1.0.0)
- [fs-extra](https://github.com/jprichardson/node-fs-extra) and [jsonfile](https://github.com/jprichardson/node-jsonfile) by JP Richardson (MIT)
- [graceful-fs](https://github.com/isaacs/node-graceful-fs) by Isaac Z. Schlueter and Ben Noordhuis (ISC)
- [universalify](https://github.com/RyanZim/universalify) by Ryan Zimmerman (MIT)
- [js-yaml](https://github.com/nodeca/js-yaml) by Vitaly Puzrin, which reads the update files (MIT)
- [argparse](https://github.com/nodeca/argparse), a port of Python's (Python-2.0)
- [lazy-val](https://github.com/develar/lazy-val) by Vladimir Krivosheev (MIT)
- [lodash.escaperegexp and lodash.isequal](https://lodash.com) by the JS Foundation (MIT)
- [semver](https://github.com/npm/node-semver) by Isaac Z. Schlueter, which compares versions (ISC)
- [tiny-typed-emitter](https://github.com/binier/tiny-typed-emitter) by Zurab Benashvili (MIT)

Electron includes:

- [Chromium](https://www.chromium.org) (BSD-3-Clause), and the third-party code listed in its `LICENSES.chromium.html`
- [Node.js](https://nodejs.org) (MIT)
- [Squirrel.Mac](https://github.com/Squirrel/Squirrel.Mac) by GitHub, which installs updates on macOS, with [Mantle](https://github.com/Mantle/Mantle) and [ReactiveObjC](https://github.com/ReactiveCocoa/ReactiveObjC) (MIT)

PDFLion is built and tested with:

- [electron-builder](https://www.electron.build) (MIT)
- [NSIS](https://nsis.sourceforge.io), which electron-builder uses for the Windows installer (Zlib)
- [fpm](https://github.com/jordansissel/fpm) by Jordan Sissel, which electron-builder uses for the Linux package (MIT)
- [Playwright](https://playwright.dev) by Microsoft (Apache-2.0)
- [WebKit](https://webkit.org), whose build by Playwright the web app's tests and trials run in (BSD-2-Clause and LGPL-2.1)
- [actions/checkout, setup-node, cache, upload-artifact, download-artifact, upload-pages-artifact and deploy-pages](https://github.com/actions) by GitHub, which run the tests and builds on GitHub Actions, and deploy the web app to GitHub Pages (MIT)
- [GitHub CLI](https://cli.github.com) by GitHub, with which CI publishes the releases (MIT)
- [Xvfb](https://gitlab.freedesktop.org/xorg/xserver) by X.Org, the virtual display the Linux tests run on there (MIT)

The license texts ship with the app: pdf.js's and its components' in `pdfjs/`, Electron's in `LICENSE.electron.txt`, and Chromium's in `LICENSES.chromium.html`. The About panel lists the same projects, with the versions of pdf.js, Electron, Chromium and Node.js.
