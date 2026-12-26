import { watchPage } from './watch-page.mjs';

// Resolves a function that ends the watch.
export async function watchSkillNotices(api, target, { onNotice, onStop, signal }) {
  const { close } = await watchPage(api, target, {
    file: 'game/skill-notices.js', name: 'mct-skill-notices', failed: 'Không gắn được bộ theo dõi thông báo.',
    onMessage: message => { if (message.type === 'notice') onNotice(message.name); },
    onStop, signal,
  });
  return close;
}
