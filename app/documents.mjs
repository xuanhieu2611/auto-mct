// Chrome-style document IDs for an account's game view. Pure: no electron import, so tests load it directly.
// Each main-frame load is a new document, `${accountId}:${loads}`, so a script aimed at an old page is refused.
export function createDocumentIds(accountId) {
  let loads = 0;
  const current = () => `${accountId}:${loads}`;
  return {
    current,
    navigated() {
      loads++;
    },
    // The requested document, or the current one when none is given. A stale one throws, as Chrome rejects it.
    claim(requested) {
      const id = current();
      if (requested != null && requested !== id) throw new Error(`No document with id ${requested}.`);
      return id;
    },
  };
}
