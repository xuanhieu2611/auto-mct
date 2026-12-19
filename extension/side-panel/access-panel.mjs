import { hasH5Access, requestH5Access } from '../game/inspect.mjs';

// Chrome withholds the game site until the player allows it once. Every routine needs it, so the
// panel asks above everything else until it is granted. The app always has it, so this stays hidden there.
// Returns `show(api)`, which checks again for another account.
export function mountAccessPanel({ document, window, api }) {
  const banner = document.getElementById('access');
  const allow = document.getElementById('allow-h5');
  const status = document.getElementById('access-status');
  async function refresh() {
    try {
      banner.hidden = await hasH5Access(api);
    } catch {
      banner.hidden = true;
    }
  }
  allow.addEventListener('click', async () => {
    allow.disabled = true;
    status.textContent = '';
    try {
      // Chrome asks only from a user gesture, so the request comes first.
      if (!(await requestH5Access(api))) status.textContent = 'Chrome chưa cấp quyền. Bấm lại và chọn Cho phép.';
    } catch {
      status.textContent = 'Không xin được quyền. Xem mục Quyền truy cập trang web của tiện ích trong Chrome.';
    } finally {
      allow.disabled = false;
      await refresh();
    }
  });
  window.addEventListener('focus', refresh);
  void refresh();
  return (next) => {
    api = next;
    void refresh();
  };
}
