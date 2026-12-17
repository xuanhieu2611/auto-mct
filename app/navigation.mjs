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

// Anything else goes to the system browser, but only plain web links.
export function isExternalWebUrl(url) {
  const parsed = parse(url);
  return Boolean(parsed) && ['https:', 'http:'].includes(parsed.protocol);
}
