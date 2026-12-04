# Host contract (public API, version 1)

For apps that show a diagram page inside a sandboxed iframe (`<iframe sandbox="allow-scripts" srcdoc=...>`: no file picker, downloads or IndexedDB). The page then never writes files: Save, dirty state and picking go through `postMessage`. A page opened any other way (top level, `file://`, claude.ai artifact, playground) ignores every host message except as noted below.

The page accepts messages only when `event.source === window.parent` and it is framed. It sends with `window.parent.postMessage(msg, '*')`.

## Host to diagram

| Message | Effect |
|---|---|
| `{ type: 'diagram-host-hello', version: 1, mode: 'html' \| 'mermaid', source?: string }` | Enters hosted mode and replies `diagram-host-ready`. `html`: `source` is the file text on disk (a later hello replaces it). `mermaid`: no source. Ignored on a claude.ai artifact or playground page. |
| `{ type: 'save-confirmed' }` | The pending Save was written: the page is clean. In `html` mode the sent html becomes the new `source`. |
| `{ type: 'save-failed', message?: string }` | The page stays dirty and shows `message` as a toast. |
| `{ type: 'diagram-save-request' }` | Same as the Save button. |
| `{ type: 'diagram-pick-at', id: string, x: number, y: number }` | `x`/`y` are CSS px in the frame viewport. Replies `diagram-item-picked`. Works for every type (the type's `searchItems()` list). |
| `{ type: 'export-png' }` | Same as Export > PNG. |
| `{ type: 'set-theme', theme: 'light' \| 'dark' }` | Switches the theme without storing it. |

`export-png` and `set-theme` also work without a hello when the page has `<meta name="sb-mermaid-host">` (old hosts). With that meta and no hello, Save still posts `save-mermaid-diagram` and marks the page clean at once (deprecated, one release).

## Diagram to host

| Message | When |
|---|---|
| `{ type: 'diagram-host-ready', version: 1, mode }` | Reply to a hello. |
| `{ type: 'diagram-dirty', dirty: boolean }` | Each time the unsaved state changes while hosted; once right after ready. |
| `{ type: 'save-html-diagram', html: string }` | Save in `html` mode. |
| `{ type: 'save-mermaid-diagram', mermaid: string }` | Save in `mermaid` mode. |
| `{ type: 'diagram-item-picked', id, item: null \| { kind, itemId, label } }` | Reply to a pick. `id` echoes the request; `kind` and `itemId` are the type's own item kind and id (`node`, `edge`, `note`, `lane`, `participant`, `table`, `col`, `element`, `item`, ...); `label` is the visible text, one line. |

After a save message the host answers `save-confirmed` or `save-failed`. With no answer in 15 s the page toasts "Save did not complete" and stays dirty.

## Rule: html saves come from `source`

`html` is `buildSavedHtml(source)`: the `source` text with the data block, title and reading guide updated. It is never the live page, because the host injects helpers (`<script data-sb-host-script>`, `<style data-sb-host-style>`) into the live page and those must not reach the file. Send the real file text as `source`.
