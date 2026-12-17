// Which pages a game view may open itself. Pure: no electron import, so tests load it directly.
export const GAME_URL = 'https://h5.mongchiton.vn/choi/';

const GAME_DOMAINS = ['mongchiton.vn', 'tepaylink.vn'];

function parse(url) {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

// The game and its payment pages, on the domain itself or any subdomain of it.
export function isGameUrl(url) {
  const parsed = parse(url);
  if (!parsed || !['https:', 'http:'].includes(parsed.protocol)) return false;
  return GAME_DOMAINS.some(domain => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`));
}

// The game page itself. Every server's entry is this page, with a one-time ticket in the hash.
export function isGamePage(url) {
  const parsed = parse(url);
  return Boolean(parsed) && parsed.origin === new URL(GAME_URL).origin && ['/choi', '/choi/'].includes(parsed.pathname);
}

// Anything else goes to the system browser, but only plain web links.
export function isExternalWebUrl(url) {
  const parsed = parse(url);
  return Boolean(parsed) && ['https:', 'http:'].includes(parsed.protocol);
}

// Where a game view's new tab goes. The server picker opens the game in a new tab, first blank and then
// sent to the game page once the server hands out a ticket. Each account has one view, so the game loads there.
export function newTabTarget(url) {
  if (isGamePage(url)) return 'game';
  if (!url || url === 'about:blank') return 'blank';
  return isExternalWebUrl(url) ? 'external' : 'none';
}
