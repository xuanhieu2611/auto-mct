const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/navigation.mjs');

test('the game and payment domains stay in the game view', async () => {
  const { isGameUrl, GAME_URL } = await load;
  for (const url of [GAME_URL, 'https://mongchiton.vn/', 'https://id.mongchiton.vn/login', 'https://pay.tepaylink.vn/x']) {
    assert.equal(isGameUrl(url), true, url);
  }
});

test('lookalike hosts and other schemes do not', async () => {
  const { isGameUrl } = await load;
  for (const url of ['https://evilmongchiton.vn/', 'https://mongchiton.vn.example.com/', 'file:///etc/hosts', 'javascript:alert(1)', 'not a url']) {
    assert.equal(isGameUrl(url), false, url);
  }
});

test('only web links go to the system browser', async () => {
  const { isExternalWebUrl } = await load;
  assert.equal(isExternalWebUrl('https://example.com/'), true);
  assert.equal(isExternalWebUrl('http://example.com/'), true);
  for (const url of ['file:///etc/hosts', 'smb://share', 'mailto:a@b.c', 'not a url']) {
    assert.equal(isExternalWebUrl(url), false, url);
  }
});

test('only the game page itself counts as the game page', async () => {
  const { isGamePage, GAME_URL } = await load;
  for (const url of [GAME_URL, 'https://h5.mongchiton.vn/choi', 'https://h5.mongchiton.vn/choi/#t=abc&s=1012&n=13']) {
    assert.equal(isGamePage(url), true, url);
  }
  for (const url of ['https://h5.mongchiton.vn/', 'http://h5.mongchiton.vn/choi/', 'https://pay.tepaylink.vn/choi/', 'https://h5.mongchiton.vn/choi/x', 'not a url']) {
    assert.equal(isGamePage(url), false, url);
  }
});

test('a new tab to the game loads in place, a blank one is followed, and others leave the app', async () => {
  const { newTabTarget } = await load;
  assert.equal(newTabTarget('https://h5.mongchiton.vn/choi/#t=abc&s=1012'), 'game');
  assert.equal(newTabTarget(''), 'blank');
  assert.equal(newTabTarget('about:blank'), 'blank');
  assert.equal(newTabTarget('https://discord.gg/x'), 'external');
  assert.equal(newTabTarget('https://pay.tepaylink.vn/x'), 'external');
  assert.equal(newTabTarget('file:///etc/hosts'), 'none');
});
