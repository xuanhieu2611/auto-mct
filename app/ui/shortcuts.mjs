// The Phím tắt card's page. It covers the window, clear but for the card, so a click anywhere else closes it.
// Main closes it on Escape and on any shortcut.
const card = document.getElementById('card');
for (const key of document.querySelectorAll('[data-mod]')) key.textContent = mctShortcuts.mac ? 'Cmd' : 'Ctrl';

// Under the button that opened it, by its distance from the window's right edge, which a resize keeps.
const place = new URLSearchParams(location.search);
card.style.right = `${Number(place.get('right'))}px`;
card.style.top = `${Number(place.get('top'))}px`;
card.style.maxHeight = `calc(100% - ${Number(place.get('top')) + 12}px)`;

document.addEventListener('click', (event) => {
  if (!card.contains(event.target) || event.target.closest('#close')) mctShortcuts.close();
});
card.focus();
