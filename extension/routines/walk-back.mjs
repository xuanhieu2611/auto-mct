// After a death sends the character to town, Tự Đánh can walk back and train again. A spot where the
// character keeps dying is a reason to stop, so walk-backs end after this many within this window.
export const WALK_BACK_LIMIT = 3;
export const WALK_BACK_WINDOW_MS = 30 * 60_000;

// `walks` holds the times of earlier walk-backs in this chain.
export const walkBackAllowed = (walks, now) => walks.filter(at => now - at < WALK_BACK_WINDOW_MS).length < WALK_BACK_LIMIT;
