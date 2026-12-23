// Presentation only: dragging Phó bản cards into the queue, and the queue's rows to another place. It uses pointer
// events rather than native drag and drop, so the floating copy is its own and touch works. A drag starts once the
// pointer moves 5 px from a card, a row's grip, or a row's body (not its inputs, labels, or buttons). A floating copy
// follows the pointer, a dashed slot shows where the item will land while the other rows slide out of the way, and the
// scroll area scrolls near its top and bottom edges. It changes nothing itself: a drop calls `add(id, index)` for a
// card or `move(from, to)` for a row, and the panel saves. A card dropped outside the queue does nothing, and a row
// dropped outside stays where it was. A press without movement is left to the card's own click.

// How far the pointer moves before a press becomes a drag, in pixels.
const THRESHOLD = 5;
// How near the scroll area's top or bottom edge the pointer scrolls it, and how far each frame, in pixels.
const EDGE = 40;
const STEP = 10;
// How far beside and above or below the queue a drop still lands in it, in pixels.
const REACH_X = 24;
const REACH_Y = 40;
const SLIDE = 'transform 180ms cubic-bezier(.23, 1, .32, 1)';

// Where an item dropped at `pointerY` lands among the other rows, given each one's middle from top to bottom: before
// the first row whose middle is below the pointer, else at the end.
export function dropIndex(rowMiddles, pointerY) {
  const index = rowMiddles.findIndex(middle => pointerY < middle);
  return index < 0 ? rowMiddles.length : index;
}

// `list` is the queue (its rows are its `.dq` children), `cards` holds the `.dadd` cards, each naming its phó bản in
// `data-id`, and `scroller` is the scroll area they sit in. No drag starts while `locked()`. Returns `cancel()`, which
// ends a drag without dropping, for when the queue locks or another account shows.
export function mountQueueDrag({ document, list, cards, scroller, locked, add, move }) {
  let drag = null;
  const rowsOf = () => list.querySelectorAll(':scope > .dq');

  function press(event, source) {
    if (event.button !== 0 || !event.isPrimary || drag || locked()) return;
    drag = { ...source, pointerId: event.pointerId, x: event.clientX, y: event.clientY, started: false, to: null };
    const window = document.defaultView;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }
  cards.addEventListener('pointerdown', (event) => {
    const card = event.target.closest('.dadd');
    if (card && !card.disabled) press(event, { card, id: card.dataset.id });
  });
  list.addEventListener('pointerdown', (event) => {
    const row = event.target.closest('.dq');
    if (!row || (!event.target.closest('.grip') && event.target.closest('input, label, button'))) return;
    press(event, { row, from: [...rowsOf()].indexOf(row) });
  });

  // The rows other than the dragged one or the new slot.
  const others = () => [...rowsOf()].filter(row => row !== drag.slot);

  // Rows slide from where they were to their new place (FLIP), instead of jumping.
  function slide(change) {
    const rows = others();
    const before = rows.map(row => row.getBoundingClientRect().top);
    change();
    for (const row of rows) {
      row.style.transition = 'none';
      row.style.transform = '';
    }
    rows.forEach((row, index) => {
      const shift = before[index] - row.getBoundingClientRect().top;
      if (!shift) return;
      row.style.transform = `translateY(${shift}px)`;
      document.defaultView.requestAnimationFrame(() => {
        row.style.transition = SLIDE;
        row.style.transform = '';
      });
    });
  }

  function begin() {
    const source = drag.card ?? drag.row;
    const box = source.getBoundingClientRect();
    drag.dx = drag.x - box.left;
    drag.dy = drag.y - box.top;
    const ghost = source.cloneNode(true);
    ghost.removeAttribute('id');
    ghost.classList.add('drag-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.style.width = `${box.width}px`;
    document.body.append(ghost);
    drag.ghost = ghost;
    if (drag.row) {
      drag.slot = drag.row;
      drag.home = drag.row.nextElementSibling;
      drag.row.classList.add('slot');
    } else {
      drag.slot = document.createElement('li');
      drag.slot.className = 'dq slot slot-new';
    }
    document.body.classList.add('dragging');
    drag.started = true;
    drag.timer = setInterval(autoScroll, 16);
  }

  // Middles come from the layout, not the screen, so rows still sliding don't move them.
  function place() {
    const { lastX: x, lastY: y } = drag;
    const box = list.getBoundingClientRect();
    const over = x > box.left - REACH_X && x < box.right + REACH_X && y > box.top - REACH_Y && y < box.bottom + REACH_Y;
    list.classList.toggle('over', over);
    if (!over) {
      drag.to = null;
      if (drag.card && drag.slot.isConnected) slide(() => drag.slot.remove());
      else if (drag.row && drag.slot.nextElementSibling !== drag.home) slide(() => list.insertBefore(drag.slot, drag.home));
      return;
    }
    const rows = others();
    const top = box.top + list.clientTop;
    drag.to = dropIndex(rows.map(row => top + row.offsetTop + row.offsetHeight / 2), y);
    const next = rows[drag.to] ?? null;
    if (drag.slot.parentNode === list && drag.slot.nextElementSibling === next) return;
    slide(() => list.insertBefore(drag.slot, next));
  }

  function autoScroll() {
    const box = scroller.getBoundingClientRect();
    const step = drag.lastY < box.top + EDGE ? -STEP : drag.lastY > box.bottom - EDGE ? STEP : 0;
    if (!step) return;
    const was = scroller.scrollTop;
    scroller.scrollTop += step;
    if (scroller.scrollTop !== was) place();
  }

  function onMove(event) {
    if (event.pointerId !== drag.pointerId) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < THRESHOLD) return;
      begin();
    }
    event.preventDefault();
    drag.ghost.style.left = `${event.clientX - drag.dx}px`;
    drag.ghost.style.top = `${event.clientY - drag.dy}px`;
    place();
  }
  function onUp(event) {
    if (event.pointerId === drag.pointerId) finish(event.type === 'pointerup');
  }

  // The click a released drag makes is not a click on a card.
  const swallow = (event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  // Puts everything back as it was, then drops the item where its slot was, if it was over the queue.
  function finish(drop) {
    const done = drag;
    drag = null;
    const window = document.defaultView;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!done.started) return;
    clearInterval(done.timer);
    done.ghost.remove();
    document.body.classList.remove('dragging');
    list.classList.remove('over');
    if (done.row) {
      done.row.classList.remove('slot');
      list.insertBefore(done.row, done.home);
    } else {
      done.slot.remove();
    }
    for (const row of rowsOf()) {
      row.style.transition = '';
      row.style.transform = '';
    }
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    if (!drop || done.to === null || locked()) return;
    if (done.card) add(done.id, done.to);
    else if (done.to !== done.from) move(done.from, done.to);
  }

  return {
    cancel() {
      if (drag) finish(false);
    },
  };
}
