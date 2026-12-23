// Presentation only: our own scrollbar for a scroll container whose system scrollbar is hidden, so it never takes
// width or shifts the layout. A thin bar over the right edge shows while there is more to scroll: faint at rest,
// darker while scrolling, wider near the pointer, and draggable. A soft fade at the bottom shows while more content
// sits below. The container's parent is the positioned view that holds the bar and the fade.

const INSET = 4;
const MIN_HEIGHT = 32;

// The bar's height and offset from the view's top, in pixels, or null when nothing scrolls.
export function thumbMetrics({ scrollHeight, clientHeight, scrollTop }) {
  if (scrollHeight <= clientHeight + 1) return null;
  const track = clientHeight - 2 * INSET;
  const height = Math.max(MIN_HEIGHT, track * clientHeight / scrollHeight);
  const range = scrollHeight - clientHeight;
  const at = Math.min(range, Math.max(0, scrollTop));
  return { height, top: INSET + (track - height) * at / range };
}

// Returns `refresh()`, which lays the bar out again and briefly highlights it when there is more to scroll, and
// `center(element)`, which scrolls the container so an element inside it sits in the middle.
export function mountScrollArea(container) {
  const document = container.ownerDocument;
  const view = container.parentElement;
  const thumb = document.createElement('div');
  thumb.className = 'thumb';
  thumb.setAttribute('aria-hidden', 'true');
  thumb.hidden = true;
  view.append(thumb);
  let hideTimer = 0;
  let near = false;
  let held = null;

  function layout() {
    const { scrollHeight, clientHeight, scrollTop } = container;
    const metrics = thumbMetrics({ scrollHeight, clientHeight, scrollTop });
    thumb.hidden = !metrics;
    view.toggleAttribute('data-more', Boolean(metrics) && scrollTop < scrollHeight - clientHeight - 2);
    if (!metrics) return;
    thumb.style.height = `${metrics.height}px`;
    thumb.style.transform = `translateY(${metrics.top}px)`;
  }
  function show() {
    thumb.classList.add('show');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!near && !held) thumb.classList.remove('show'); }, 900);
  }

  container.addEventListener('scroll', () => { layout(); show(); }, { passive: true });
  // The container changes size with the window, and its content as it renders; a list grows by its children.
  const resized = new ResizeObserver(layout);
  resized.observe(container);
  if (container.firstElementChild) resized.observe(container.firstElementChild);
  new MutationObserver(layout).observe(container, { childList: true });

  view.addEventListener('pointermove', (event) => {
    const was = near;
    near = view.getBoundingClientRect().right - event.clientX < 16;
    thumb.classList.toggle('wide', near || Boolean(held));
    if (near || was) show();
  });
  view.addEventListener('pointerleave', () => {
    near = false;
    if (!held) thumb.classList.remove('wide');
    show();
  });
  thumb.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    thumb.setPointerCapture(event.pointerId);
    held = { y: event.clientY, top: container.scrollTop };
  });
  thumb.addEventListener('pointermove', (event) => {
    if (!held) return;
    const { scrollHeight, clientHeight } = container;
    const metrics = thumbMetrics({ scrollHeight, clientHeight, scrollTop: container.scrollTop });
    const track = clientHeight - 2 * INSET;
    if (!metrics || track <= metrics.height) return;
    container.scrollTop = held.top + (event.clientY - held.y) * (scrollHeight - clientHeight) / (track - metrics.height);
  });
  const release = () => {
    held = null;
    show();
  };
  thumb.addEventListener('pointerup', release);
  thumb.addEventListener('pointercancel', release);
  layout();

  return {
    refresh() {
      layout();
      if (!thumb.hidden) show();
    },
    center(element) {
      const box = container.getBoundingClientRect();
      const target = element.getBoundingClientRect();
      container.scrollTop += target.top - box.top - (container.clientHeight - target.height) / 2;
    },
  };
}
