      // --- SHARED NOTES CONTROLLER ---
      // One notes controller every diagram type plugs into (flowchart, usecase, erd, c4, gantt). It owns the typing
      // state, text cleanup, empty-note removal, the fold-into-badge on removal and the click-away-to-finish rule.
      // The type keeps its own cards, layout, selection and visibility, and passes small hooks:
      //
      //   createNotes({
      //     data()            -> the chart data object (notes live in data().notes)
      //     cardOf(id)        -> the note's card element, or null
      //     anchorEl(note)    -> element the card folds into on removal (null folds into nothing).
      //                          Omit it when the type animates removal itself (c4 re-renders with a FLIP).
      //     canEdit()         -> optional; false blocks editing (presentation mode)
      //     openCard(note)    -> select the note, make sure its card exists, return the card (or null: edit is dropped)
      //     beforeEdit(note, card, text) -> optional; run right before enabling contentEditable (e.g. unwrap wrapped text)
      //     selectAll         -> optional; true selects all text on edit instead of placing the caret at the end
      //     afterFocus(card)  -> optional; after the caret is placed (pan the card into view)
      //     beforeRemove(note)-> optional; capture anything the re-render needs; the result arrives as ctx.token
      //     clearSelection(id)-> drop the note from the type's selection if it is selected
      //     render(ctx)       -> re-render. ctx = { note, token, reason: 'text' | 'remove' | 'cleared' | 'same' }
      //                          ('cleared' = an emptied note removed on commit; 'same' = typing ended unchanged)
      //     onChange()        -> mark the diagram as edited (undo step, unsaved state)
      //     restoreSwitch     -> optional; a note given up right after being added puts the Notes switch back
      //   })
      //
      //   controller: begin(note, isNew), edit(id), commit(note, textEl), remove(id, record = true),
      //               editingId(), isEditing(id), list(), byId(id)
      function createNotes(opts) {
        let editing = null;   // the note being typed
        let draft = null;     // { id, isNew, wasOn, before }
        const list = () => { const n = opts.data().notes; return Array.isArray(n) ? n : []; };
        const byId = (id) => list().find((n) => n && n.id === id) || null;
        const textOf = (n) => (n && typeof n.text === 'string' ? n.text.trim() : '');
        const clean = (s) => s.replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

        // Call after pushing a new note and before the first render: it counts as live while typed into
        function begin(note, isNew) {
          draft = { id: note.id, isNew: !!isNew, wasOn: opts.data().showNotes === true, before: isNew ? '' : textOf(note) };
          editing = note.id;
        }

        function edit(id) {
          const note = byId(id);
          if (!note || (opts.canEdit && !opts.canEdit())) return;
          const prev = { editing, draft };
          if (editing !== id || !draft) begin(note, false);
          const card = opts.openCard(note);
          const text = card && card.querySelector('.note-text');
          if (!text) { if (!card) ({ editing, draft } = prev); return; }
          if (opts.beforeEdit) opts.beforeEdit(note, card, text);
          text.contentEditable = 'true';
          text.focus();
          const range = document.createRange();
          range.selectNodeContents(text);
          if (!opts.selectAll) range.collapse(false);   // caret at the end: adding to a note is more common than replacing it
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          if (opts.afterFocus) opts.afterFocus(card);
        }

        function remove(id, record = true, reason = 'remove') {
          const note = byId(id);
          if (!note) return;
          const card = opts.cardOf(id);
          if (opts.anchorEl && card) motion.foldNote(card, opts.anchorEl(note));   // morph into the badge, never fade
          const token = opts.beforeRemove ? opts.beforeRemove(note) : undefined;
          const data = opts.data();
          data.notes = list().filter((n) => n && n.id !== id);
          if (!data.notes.length) delete data.notes;
          if (editing === id) { editing = null; draft = null; }
          opts.clearSelection(id);
          opts.render({ note, token, reason });
          if (record) opts.onChange();
        }

        function commit(note, textEl) {
          textEl.contentEditable = 'false';
          if (editing !== note.id) return;
          const d = draft;
          editing = null; draft = null;
          const value = clean(textEl.innerText);
          if (!value) {
            if (opts.restoreSwitch && d && d.isNew && !d.wasOn) delete opts.data().showNotes;   // a note given up leaves the switch as it was
            remove(note.id, !(d && d.isNew), 'cleared');
            return;
          }
          if (d && value === d.before) { textEl.textContent = note.text; opts.render({ note, reason: 'same' }); return; }
          note.text = value;
          textEl.textContent = value;
          opts.render({ note, reason: 'text' });
          opts.onChange();
        }

        // A press anywhere else ends the typing (a node press calls preventDefault, which would keep the focus in the note)
        window.addEventListener('pointerdown', (e) => {
          if (!editing) return;
          const card = opts.cardOf(editing);
          if (card && card.contains(e.target)) return;
          const text = card && card.querySelector('.note-text'), note = byId(editing);
          if (text && note) { text.blur(); commit(note, text); }   // no-op if the blur already committed it
        }, true);

        return { begin, edit, commit, remove, list, byId, editingId: () => editing, isEditing: (id) => editing === id };
      }

      // --- SHARED NOTE FITTING ---
      // Where a note card goes beside what it explains: the free spot nearest to `a` (the target's box {x,y,w,h}), about
      // `idealGap` away, for a card of size `s` {w,h}, that overlaps none of `boxes` (the other items and the cards placed so far).
      // Candidates are tried on a `step` grid in a fixed order, and only boxes near the target are looked at, so the cost does not
      // grow with the size of the diagram. `bounds` ({w,h}) is optional: a spot outside it costs more than any overlap, so a card
      // leaves the canvas only when nothing inside is free. Returns { x, y, w, h }; the caller pushes it onto `boxes`.
      function fitNoteBox(a, s, boxes, o) {
        const { gap = 8, minGap = 10, idealGap = 20, reach = 160, step = 8, bounds = null } = o || {};
        const hit = (b, c, g) => b.x < c.x + c.w + g && b.x + b.w + g > c.x && b.y < c.y + c.h + g && b.y + b.h + g > c.y;
        const win = { x: a.x - s.w - reach, y: a.y - s.h - reach, w: a.w + 2 * s.w + 2 * reach, h: a.h + 2 * s.h + 2 * reach };
        const near = boxes.filter((c) => hit(win, c, gap));
        let best = null;
        for (let y = Math.round(win.y); y <= a.y + a.h + reach; y += step) {
          for (let x = Math.round(win.x); x <= a.x + a.w + reach; x += step) {
            const d = Math.hypot(Math.max(0, a.x - (x + s.w), x - (a.x + a.w)), Math.max(0, a.y - (y + s.h), y - (a.y + a.h)));
            if (d < minGap) continue;
            let cost = Math.abs(d - idealGap) * 10 + Math.hypot(x + s.w / 2 - a.x - a.w / 2, y + s.h / 2 - a.y - a.h / 2) / 2;   // the nearest side, then the one it faces squarely
            if (best && cost >= best.cost) continue;
            const b = { x, y, w: s.w, h: s.h };
            if (bounds && (x < 0 || y < 0 || x + s.w > bounds.w || y + s.h > bounds.h)) cost += 1e6;
            if (near.some((c) => hit(b, c, gap))) cost += 1e5;
            if (!best || cost < best.cost) best = { x, y, cost };
          }
        }
        return best ? { x: best.x, y: best.y, w: s.w, h: s.h } : { x: Math.round(a.x + a.w + idealGap), y: Math.round(a.y), w: s.w, h: s.h };
      }
