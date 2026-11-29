# Live sharing: plan

Several devices work on one document at once, over the same Wi-Fi. They pair with QR codes and need no server. This is a plan, not yet built.

## What was decided

| Question | Decision |
|---|---|
| Pairings | iPad ↔ Mac/PC, and Mac/PC ↔ Mac/PC. Not iPad ↔ iPad |
| Owner | With an iPad involved, the Mac or PC. Between desktops, the one that shows the QR code. So the web app only joins and never hosts |
| Group size | Several guests. The owner is the hub that relays everything, and each guest pairs with it separately |
| What syncs | Annotations (Pencil, highlights, text boxes, images, erasing), form values, and page changes |
| Pairing | The owner shows a QR code that the guest scans. The guest shows one back that the owner's camera scans, or else a text code the owner pastes |
| Getting the document | The owner sends its current bytes. The guest needs nothing beforehand |
| After the session | The guest keeps a copy: in the library on an iPad ("Only in PDFLion"), as an untitled document on a desktop |
| Strokes | Sent when they end, not point by point |
| Presence | A participants list, page markers on the thumbnails, and Follow mode |
| Undo | Each device undoes only its own changes |
| Saving | Only the owner writes the file. A guest's ⌘S asks the owner to save |
| Disconnects | The guest keeps editing and queues its changes, then catches up when it reconnects |

Working names: **Share Live…** on the owner, **Join Live Session…** on a guest.

## How it fits together

```
 owner (desktop viewer tab)                     guest (desktop tab or iPad frame)
 ┌───────────────────────────┐   WebRTC data   ┌───────────────────────────┐
 │ bridge.js ── live glue    │◄──────────────► │ live glue ── bridge.js    │
 │ live.js   sequencer, hub  │   channel, LAN  │ live.js   queue, replica  │
 │ shared/live/*  (pure)     │   only, DTLS    │ shared/live/*  (pure)     │
 └───────────┬───────────────┘                 └───────────┬───────────────┘
             │ existing channels: save, page dialogs       │ host: store copy (web), untitled copy (desktop)
           main                                        shell / main
```

- **The connection lives in the viewer page of the shared document's tab**, on both the desktop and the web. All peer input stays in the sandboxed renderer and never reaches main. Main sees only the existing save and dialog requests, plus one new request: storing a guest's copy. A desktop tab that moves to another window keeps its `webContents`, so a session survives the move.
- **Code layout:**
  - `src/shared/live/` holds pure modules, unit tested:
    - `codec.js`: compact offers and answers ↔ SDP, and the QR payload
    - `qr.js`: a QR encoder, byte mode, ECC M
    - `protocol.js`: message shapes, size limits, validation
    - `oplog.js`: sequencing, last-writer-wins, the queue, catch-up
  - `src/viewer/live.js`: the peer connections, chunking and backpressure, pairing UI and dialogs. It doesn't touch pdf.js.
  - `bridge.js` stays the only code that touches pdf.js. It gets the glue: watching editors and forms, applying remote changes, page changes, presence.
- **No ICE servers** (`iceServers: []`): only host candidates, so sessions work on the local network only, and PDFLion makes no requests to anyone else.

## Pairing

1. The owner chooses **Share Live…** (File menu, a `commandItem()` and a `COMMANDS` entry, so Home has none). For each further guest, it chooses **Add Device…** in the participants list. A dialog in the viewer shows the QR code.
2. The owner's QR code holds a compact offer, not raw SDP: protocol version, session id, guest slot id, DTLS fingerprint, ICE ufrag and password, and the gathered candidates (mDNS name or IP, and port). That's about 120 bytes, a version 6–8 QR code in alphanumeric mode (base45). Candidates are gathered completely before showing it (no trickle ICE), with a timeout. A code is single-use, and expires after 5 minutes or once answered.
3. The guest chooses **Join Live Session…**: in Home on both platforms, and in the File menu on the desktop. It opens a new tab in join mode (`viewer.html?live=join`), whose page scans with the camera. `codec.js` rebuilds the SDP, and the guest answers.
4. The guest shows its answer as a QR code, with **Copy Code** beside it. The owner's dialog scans it with the camera, or takes a pasted code: Universal Clipboard makes that one tap between Apple devices, and a PC without a camera pastes.
5. The data channel opens. Before the guest is let in, the owner asks: "Let "Claudio's iPad" join?", with the guest's name and platform from `hello`.
6. The owner sends a **snapshot**, and the guest opens it.

QR decoding: use `jsQR` (Apache-2.0) everywhere, so every platform behaves the same. Safari has no `BarcodeDetector`, and Chromium has it only on some platforms. It's vendored into `/lib/` like pdf-lib's build, and listed in `credits.js` and README. That changes two Decisions: the desktop's production dependencies go from two to three, and the web app gets its first dependency. If that isn't acceptable, the alternative is writing a QR decoder of our own, about 1500 lines.

## The session model

The owner is the **sequencer**. Every change goes to the owner, which applies it, gives it the next `seq`, and relays it to every guest, the sender included as an acknowledgement. Guests apply their own changes at once and reconcile when the relayed version comes back.

- **Epochs:** a session moves from epoch to epoch at each page change. An epoch's base is a set of bytes everyone has open. Changes name their epoch, and the owner drops those of an earlier one (see Page changes).
- **Identities:** each editor gets a session id (`sid`). An annotation from the file uses its PDF annotation id (`annotationElementId`), the same on every device since everyone opened the same bytes. A new editor gets a UUID from the device that made it. `bridge.js` keeps `sid ↔ editor` maps (a `Map` and a `WeakMap`).
- **Messages** (validated by `protocol.js`, sizes capped):

  | Message | Contents |
  |---|---|
  | `hello` | protocol version, app version, device name, platform |
  | `snapshot` | epoch, SHA-256, bytes (chunked), editors not yet saved as `{sid, data}`, form values, last `seq` |
  | `put` / `remove` | an editor by `sid`, with its serialized data |
  | `form` | a field id and its value |
  | `page-change` | a request: insert, rotate, arrange, or add file (with the file's bytes) |
  | `epoch` | the new base bytes after a page change |
  | `presence` | page, zoom, top left |
  | `save` / `saved` | the save request and its answer, with the revision |
  | `bye` | the session ends |

- **Binary data:** 64 KiB chunks over one ordered, reliable channel (`pdflion-live-1`), with backpressure through `bufferedAmountLowThreshold` and a SHA-256 check at the end. A guest stores the bytes before it opens them: the iPad in the library, then from `doc/<id>`; a desktop through a new `pdflion:live-copy`, which mints an untitled token in `documents.js`.

## Annotations and form values

- **Finding changes:** `followEditorChanges()` already wraps the UI manager's `addCommands`, `undo` and `redo`. A task after each, the glue diffs the editors (`serialize(true)` by `sid`) against the last state it sent, and sends `put` and `remove` for the differences. That covers every tool, the eraser's Line mode cuts (one `remove`, then a `put` for each piece), Select's moves, and pasting, without knowing about any of them. Pencil strokes go out as `followPencilStrokes()` ends them.
- **Applying remote changes:** through the layer's `deserialize()` and `addWithoutUndo()`, as the eraser does, and `remove()` for a removal. A changed editor is replaced as a whole. A remote change never goes into the local undo history. If the local user has that editor selected or is dragging it, the remote change waits until the selection ends.
- **Form values:** wrap `annotationStorage.setValue()` and send a `form` for keys that aren't editors (`EDITOR_PREFIX`). Apply one with `setValue()`, then dispatch pdf.js's `updatefromsandbox` at the field's element so it shows (`annotation_layer.js`).
- **Conflicts:** last writer wins per `sid`, in the owner's order. A guest whose change lost gets the winning version relayed and replaces its own.
- **Undoing your own changes only:** remote changes never enter pdf.js's undo history, so Undo already reaches only local commands. If Undo would touch a `sid` that another device changed since, the glue sends nothing for it, puts the session's version back, and the action log records "undo skipped". pdf.js's undo closures can hold an editor that a remote change has since replaced. That needs tests: undo after a remote move, recolour, erase or delete of the same editor.
- **To check against pdf.js:** that `serialize(true)` gives a highlight's full data (the eraser found highlights serialize to nothing until saved, which is why it reads `highlightOf()`), and that it gives a stamp's image bytes.

## Page changes

Only the owner changes the file's pages, so its bytes stay the single source.

- A guest sends its page change as a request instead of making it:
  - Insert Page: after which page, the background, the page size
  - Rotate Pages: the pages, the direction
  - pdf.js's page tools: `getStructuralChanges()`'s `pageInfos` and `copyLevels`, the open document as `null`
  - Add file: those files' bytes
- The device whose user made the change shows the prompts first, with what that tab already has: `confirmPageChange()`, signing, `confirmRewrite()`. The locks are the same everywhere, since the bytes are.
- **The barrier:** the owner announces the page change, guests send their queued changes and hold new ones, and the drawing tools pause briefly with a busy indicator. The owner makes the change through the existing paths (`runPageChange()`; `insertPage()` and `rotatePages()` need their page passed in rather than read from `app.page`), with `currentBytes()`. It sends an `epoch` with the new bytes, and everyone calls `reopen()`.
- During a session, page changes from pdf.js's page tools are applied at once, rather than waiting in `pagesMapper` until Save. So their undo bar goes, as on the web.
- After a reopen, every annotation not yet saved is part of the new bytes, with new PDF ids. So the `sid` maps start afresh, every device loses its undo history (as `reopen()` does today), and a guest's queued `put`s for editors made before the change are sent again as new editors. Its queued changes to anything older are dropped, and the action log says so.
- The owner's file isn't written until Save, and the document counts as edited.

## Presence

- **Participants list:** a toolbar button, `#pdflionLiveButton`, shows the session's devices, each with a name and colour. Its menu works like the ★ menu, with Follow per device, Add Device… and End Session on the owner, and Leave on a guest. It's a new step to give up in `layoutToolbar()`'s list, into the ⋮ menu.
- **Page markers:** a coloured dot for each device on its page's thumbnail and in the overview, styled in `overrides.css`.
- **Follow mode:** follows another device's `presence`, taken from what `followView()` already has. Each device sends it at most every 250 ms. Following shows the page and zoom from `presence` (`pdfLinkService.setHash()`), and stops on any scroll, zoom or tool of one's own.

## Saving and ending

- The owner's Save works as today. Afterwards it sends `saved`, and the guests' edited state follows the owner's.
- A guest's ⌘S, and the web guest's autosave, send `save`. The owner saves, showing Save As for an untitled document, and the guest shows "Waiting for <owner> to save" until it does. A guest's library copy isn't written during the session.
- The owner's close prompts work as today. Closing the tab, End Session or quitting sends `bye`. The guest then gets a snackbar on the web and an alert on the desktop, saying the session ended and it has its own copy now. That copy is stored (library or untitled) with every change it has.

## Disconnects

- **A short drop** (`iceConnectionState` `disconnected`, then `connected` again) recovers by itself. Changes queue meanwhile and go out on reconnect.
- **A failed connection** can't be restarted without signalling, and there's no server. So reconnecting takes a new QR code: the participants list shows the device as disconnected, with **Reconnect Device…** on the owner, and the guest scans as before. The QR code carries the session id and guest id. The guest sends its last `seq` and its queue, and the owner sends what it missed: from its log within the same epoch, or a fresh snapshot after a page change. Then it takes the queue, with the epoch rules above. This is the most honest version of "reconnect and keep the queue" without a server. I'll test early whether an iPad that sleeps briefly comes back without a new code.
- On the iPad, the queue is kept in the library's `session` store, so even a relaunch can resume.
- A session tab never sleeps in the web app (`sleepTabs()` skips it, through a new host member `setLive()`).

## Security

- **Pairing is authentication.** The QR codes carry the DTLS fingerprints, so only the device that scanned can connect. Codes are single-use and expire after 5 minutes, and the owner confirms each guest by name.
- **A peer is untrusted.** `protocol.js` checks every message's shape and size, and rebuilds editors and form values from known fields before `deserialize()`. Caps include: 4 guests, message sizes, documents of at most the size the app already handles, and a rate limit on changes. Bytes from a peer open only in the sandboxed viewer, as any PDF does.
- **Camera:**
  - Desktop: `permissions.js` allows `media` with only `video`, for the viewer's main frame, only while its pairing dialog asks. That takes a flag from the bridge through the preload.
  - macOS: `NSCameraUsageDescription` through `mac.extendInfo`, the camera entitlement under the hardened runtime, and `systemPreferences.askForMediaAccess("camera")`.
  - Web: the viewer frames get `allow="camera"` in `shell.js`.
- **CSP:** WebRTC isn't governed by `connect-src` in today's browsers. Check that none of the CSPs needs a change, and that none blocks it.
- **Network:** LAN only, with no STUN or TURN. The Security rules' "PDFLion's only network requests" gets a sentence for peer connections that the user starts. The web app's rule likewise.
- **Versions:** both sides need the same protocol version. Otherwise the guest is told which side to update. The web app and desktop release together, so that's rare.
- **Action log:** `logAction()` records pairing, joins and leaves, epochs, skipped undos and dropped queue entries, never device names or document content.

## Phases

0. **Try it on devices first (go or no-go).** A throwaway page in `test/trials/` connects, with a hand-built SDP and no ICE servers:
   - Electron on the Mac to the iPad as a Home Screen app on the same Wi-Fi, then to Windows and to Linux.
   - Measure the QR size, scanning with the camera inside the Home Screen app, mDNS resolution on Windows and Linux, and what happens when the iPad sleeps for 10 s and for 60 s.
   - Check whether a guest Wi-Fi with client isolation fails clearly.
1. **Shared modules** with unit tests: `codec.js` (round trips against real SDP from Chromium and WebKit), `qr.js` (against known vectors), `protocol.js`, `oplog.js` (ordering, last-writer-wins, catch-up, epoch rules).
2. **Pairing and transport:**
   - The dialogs, scanning, Copy Code and paste, chunked snapshots, and the guest opening its copy, on desktop and web.
   - The texts in all four languages (`texts.js`, wording in `wording.js`), and the menu items.
   - Tests: two Electron instances on one machine, with WebRTC over loopback, Chromium's fake camera fed a QR video (`--use-fake-device-for-media-stream`, `--use-file-for-fake-video-capture`), and the paste path.
   - A cross test with Electron as owner and Playwright's WebKit as an iPad guest, in one test.
3. **Annotations and forms:** the diffing, applying, conflicts, and own-only undo, with a test for each tool and for undo against remote changes.
4. **Page changes:** requests, the barrier, epochs, and the queue across an epoch.
5. **Presence:** the participants list, page markers, Follow mode, and the toolbar step.
6. **Saving and ending:** guest save requests, `bye`, and the copies (library or untitled).
7. **Disconnects:** the queue, short drops, Reconnect Device…, and resuming after an iPad relaunch.
8. **Several guests:** Add Device…, relaying, and the cap. The hub is in the model from phase 1, so this is mostly UI and tests.
9. **Documentation:**
   - CLAUDE.md: a "Live sharing" section, Layout, Security rules, Decisions (dependencies, network), Known limitations, and the pdf.js update checklist (`serialize(true)`, `deserialize()`, `updatefromsandbox`, `annotationElementId`, `getStructuralChanges()`).
   - README's Credits and the checks by hand.

Each phase leaves `dev` working. Phases 1–3 are the core, and the rest builds on them.

## Risks and open questions

- **Phase 0 decides everything:** WebRTC with host candidates only between a Home Screen app and Electron, and mDNS on Windows and Linux. If mDNS fails, granting the camera usually exposes real IPs, and the guest has scanned with it by then.
- **Undo against remote changes** is where bugs will be. pdf.js's undo closures hold editor objects.
- **Large documents:** sending a few hundred MB to an iPad over Wi-Fi takes a while and uses memory. Show progress, and maybe cap the size.
- **The new dependency:** jsQR, or a decoder of our own.
- **Pens:** a guest drawing with the Pencil while the owner draws with a mouse is the main case for `followPen()`. Strokes arrive only when they end, so long strokes appear late on the other devices.
- **Signed documents:** every page change already goes through the owner, and the signing prompt is asked on the device that made the change. Whether the owner should also confirm is open.
- **Untested:** the whole feature on Windows and Linux, as always.
