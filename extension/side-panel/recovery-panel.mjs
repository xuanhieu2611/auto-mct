// Kết nối lại: the line under the running bar. While a routine waits for the game to reconnect it says so, with a Dừng
// that gives the wait up; afterwards it keeps the last news, such as why a routine wasn't resumed, until another starts.
// Returns `show(session)`, which shows another account's.
export function mountRecoveryPanel({ document, session, onChange = () => {} }) {
  const box = document.getElementById('recovery');
  const message = document.getElementById('recovery-message');
  const stop = document.getElementById('stop-recovery');
  let current;
  let detach = () => {};
  function render() {
    const snap = current.snapshot();
    const routine = snap.phase === 'waiting' ? `${snap.routine}: ` : '';
    const text = snap.message ? `${routine}${snap.message}` : '';
    if (message.textContent !== text) message.textContent = text;
    box.hidden = !text;
    stop.hidden = snap.phase !== 'waiting';
    box.dataset.link = snap.link;
  }
  function show(next) {
    detach();
    current = next;
    detach = next.subscribe(() => {
      render();
      onChange();
    });
    render();
  }
  stop.addEventListener('click', () => void current.stop());
  show(session);
  return { show };
}
