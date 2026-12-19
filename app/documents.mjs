// Chrome-style document IDs for an account's game view. Pure: no electron import, so tests load it directly.
// Each main-frame load is a new document, `${accountId}:${loads}`, so a script aimed at an old page is refused.
export function createDocumentIds(accountId) {
  let loads = 0;
  // Rejects scripts still running in the current document, for when it goes away.
  const running = new Set();
  const current = () => `${accountId}:${loads}`;
  // The requested document, or the current one when none is given. A stale one throws, as Chrome rejects it.
  function claim(requested) {
    const id = current();
    if (requested != null && requested !== id) throw new Error(`No document with id ${requested}.`);
    return id;
  }
  return {
    current,
    claim,
    // A new page, a crash, or a closed view: the old document's scripts are refused, even ones already running.
    navigated() {
      loads++;
      for (const reject of [...running]) reject(new Error('The game document changed.'));
      running.clear();
    },
    // Runs work() in the requested document and resolves { documentId, result }. A reply that arrives after the
    // document changed is refused rather than handed to whoever asked about the old page.
    async run(requested, work) {
      const documentId = claim(requested);
      let reject;
      const changed = new Promise((_resolve, fail) => { reject = fail; });
      running.add(reject);
      try {
        const result = await Promise.race([work(), changed]);
        return { documentId, result };
      } finally {
        running.delete(reject);
      }
    },
  };
}
