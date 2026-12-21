// Nhận quà claims the free gifts of the game's two gift windows: Mỗi ngày tích lũy (the HUD's Điểm danh), and
// Hoạt động with its Năng động and Phần thưởng đăng nhập và online tabs. Each is opened in turn, in this order, and
// every gift it shows as claimable is claimed one at a time, each confirmed before the next.
export const GIFT_PANELS = ['sign', 'active', 'online'];

// A gift's state in the game's store: not yet reached, claimable, or claimed.
export const CLAIMABLE = 1;
export const CLAIMED = 2;

const claimable = entry => entry?.state === CLAIMABLE;

// The gifts one window or tab offers now, from the facts the gift page read of it, in the window's own order.
// Each is { kind, day | index, label, items }, `items` the bag items it gives as { id, count, name }:
// - sign: Mỗi ngày tích lũy's Tích lũy for today, then each Quà tích lũy N ngày tab claimable.
// - active: Năng động's báo danh, then each chest claimable.
// - online: each Quà đăng nhập N ngày claimable, then the Hộp quà online once its countdown is over.
export function giftsOf(panel, facts) {
  if (!facts) return [];
  if (panel === 'sign') {
    if (!facts.open) return [];
    return [
      ...(facts.signed ? [] : [{ kind: 'sign', label: 'Tích lũy hôm nay', items: [] }]),
      ...facts.tiers.filter(claimable).map(({ day, items }) => ({ kind: 'tier', day, label: `Quà tích lũy ${day} ngày`, items })),
    ];
  }
  if (panel === 'active') {
    return [
      ...(facts.checked ? [] : [{ kind: 'check', label: 'Báo danh Năng động', items: [] }]),
      ...facts.chests.filter(claimable).map(({ index, need, items }) => ({ kind: 'chest', index, label: `Rương Năng động ${need}`, items })),
    ];
  }
  if (panel === 'online') {
    return [
      ...facts.logins.filter(claimable).map(({ day, items }) => ({ kind: 'login', day, label: `Quà đăng nhập ${day} ngày`, items })),
      ...(facts.box === 0 ? [{ kind: 'box', label: 'Hộp quà online', items: [] }] : []),
    ];
  }
  return [];
}

export const giftKey = ({ kind, day, index }) => `${kind}:${day ?? index ?? ''}`;

// The next gift to claim, skipping any already claimed in this run, so a claim is never sent twice even if the game
// still lists it.
export function nextGift(panel, facts, claimed) {
  return giftsOf(panel, facts).find(gift => !claimed.has(giftKey(gift))) ?? null;
}

// The Hộp quà online's countdown, as the game writes it.
export function boxWait(seconds) {
  return `${Math.floor(seconds / 60)} phút ${seconds % 60} giây`;
}

// The run's last line: what it claimed, and how long the Hộp quà online still has to go, if it has.
export function giftSummary(labels, boxLeft) {
  const claimed = labels.length ? `Đã nhận ${labels.length} quà: ${labels.join(', ')}.` : 'Không có quà nào để nhận lúc này.';
  return boxLeft > 0 ? `${claimed} Hộp quà online còn ${boxWait(boxLeft)}.` : claimed;
}
