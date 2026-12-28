# Host contract (public API, version 1)

For apps that show a diagram page inside a sandboxed iframe (`<iframe sandbox="allow-scripts" srcdoc=...>`: no file picker, downloads or IndexedDB). The page then never writes files: Save, dirty state and picking go through `postMessage`. A page opened any other way (top level, `file://`, claude.ai artifact, playground) ignores every host message.

The page accepts messages only when `event.source === window.parent` and it is framed. It sends with `window.parent.postMessage(msg, '*')`.

## Host to diagram

| Message | Effect |
|---|---|
| `{ type: 'diagram-host-hello', version: 1, mode: 'html' \| 'mermaid', source?: string, view?: 'embed' \| 'full', look?: Look, actions?: Actions }` | Enters hosted mode and replies `diagram-host-ready`. `html`: `source` is the file text on disk (a later hello replaces it). `mermaid`: no source. Ignored on a claude.ai artifact or playground page. `view` and `look`: see [Embed view](#embed-view). `actions`: see [Host actions](#host-actions). |
| `{ type: 'save-confirmed' }` | The pending Save was written: the page is clean. In `html` mode the sent html becomes the new `source`. |
| `{ type: 'save-failed', message?: string }` | The page stays dirty and shows `message` as a toast. |
| `{ type: 'diagram-save-request' }` | Same as the Save button. |
| `{ type: 'diagram-pick-at', id: string, x: number, y: number }` | `x`/`y` are CSS px in the frame viewport. Replies `diagram-item-picked` for any selectable item at that point across all diagram types. |
| `{ type: 'export-png' }` | Same as Export > PNG. |
| `{ type: 'set-theme', theme: 'light' \| 'dark' }` | Switches the theme without storing it. |
| `{ type: 'diagram-set-view', view: 'embed' \| 'full', actions?: Actions }` | Switches between the embed view and the full page with its editor. Unsaved edits stay. Optional `actions`: see [Host actions](#host-actions). |
| `{ type: 'diagram-set-actions', actions: Actions }` | Updates the host Cancel and Done toolbar buttons while hosted. |
| `{ type: 'diagram-set-look', look: Look }` | Applies a look after the hello, e.g. when the font files have loaded. |
| `{ type: 'diagram-fit', animate?: boolean }` | Same as Fit: shows the whole diagram. |

## Diagram to host

| Message | When |
|---|---|
| `{ type: 'diagram-host-ready', version: 1, mode }` | Reply to a hello. |
| `{ type: 'diagram-dirty', dirty: boolean }` | Each time the unsaved state changes while hosted; once right after ready. |
| `{ type: 'save-html-diagram', html: string }` | Save in `html` mode. |
| `{ type: 'save-mermaid-diagram', mermaid: string }` | Save in `mermaid` mode. |
| `{ type: 'diagram-item-picked', id, item: null \| { kind, itemId, label } }` | Reply to a pick. `id` echoes the request; `kind` and `itemId` are the type's own item kind and id (`node`, `edge`, `note`, `lane`, `participant`, `table`, `col`, `element`, `item`, ...); `label` is the visible text, one line. |
| `{ type: 'diagram-host-action', action: 'done' \| 'cancel' }` | User clicked the host Done or Cancel toolbar button (when hosted and not busy). |
| `{ type: 'diagram-size', width: number \| null, height: number, padX: number, padY: number }` | Embed view only: when the view opens and each time the drawing changes size. |
| `{ type: 'diagram-escape' }` | Embed view only: Escape was pressed, so the host can take the focus back. |

After a save message the host answers `save-confirmed` or `save-failed`. With no answer in 15 s the page toasts "Save did not complete" and stays dirty.

## Rule: html saves come from `source`

The `html` payload is the `source` string with the data block, title, and reading guide updated. It is never the live page, because the host injects helpers (`<script data-sb-host-script>`, `<style data-sb-host-style>`) into the live page and those must not reach the file. Send the real file text as `source`.

## Host actions

A page that supports host Cancel and Done buttons names the capability in its head: `<meta name="diagram-host-actions" content="done cancel">`. Pages without the tag ignore `actions` and `diagram-set-actions`.

```ts
type Actions = { done?: boolean; cancel?: boolean; busy?: boolean };
```

Non-object `actions` values are ignored. Each field is coerced with `=== true`.

- When hosted and `actions.done === true`, the top-right toolbar shows `... | Cancel | Save | Done`: **Done** (`#btn-host-done`) is the primary accent button, **Save** (`#btn-save`) switches to a secondary style and stays clickable, and **Cancel** (`#btn-host-cancel`) shows as a secondary button when `actions.cancel === true`.
- When `actions.busy === true`, **Cancel** and **Done** are disabled, `aria-busy="true"` is set on **Done**, and clicks are ignored.
- When not hosted or `actions.done !== true`, **Cancel** and **Done** stay hidden and **Save** keeps its primary button styling.

## Embed view

A page that has it names it in its head, so a host can look for it in the file text before it loads the page: `<meta name="diagram-host-views" content="full embed">`. Pages from version 1.13 and older do not have the tag and ignore the messages of this section.

In the embed view the page is a figure inside the host's page: read-only, without header, dock, side panels, dot grid or border. Pan, zoom and folding still work. The host draws the controls (Edit, Fit, Full screen) and sizes the frame.

**Frame height.** `diagram-size` gives the drawing at 100% and the margin around it, in CSS px:

```js
height = Math.ceil(size.height * Math.min(1, (frameWidth - size.padX) / size.width) + size.padY)
```

`width: null` (Gantt) means that the drawing fills the frame's width, and `height` is the full frame height. The host may use a smaller height: the page fits the drawing into the frame it gets, and fits it again when the frame changes size, unless the reader has panned or zoomed.

**Look.** All fields are optional, and a wrong value is ignored:

```js
{ background: '#fff',                      // canvas
  accent: '#0a66c2', onAccent: '#fff',     // both or none
  font: { family: 'Inter', faces: [{ data: ArrayBuffer, weight: '100 900', unicodeRange: 'U+0-10FFFF' }] } }
```

`background` applies to the embed view only. A page with its own `#diagram-theme` keeps its accent and font. `faces` carries the font files as data, because a sandboxed page cannot load them from the host. Leave `faces` empty for a font that the reader's system has.
