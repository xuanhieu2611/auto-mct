// Cài đặt on a fake DOM: search finds settings by name with their section, sections open one at a time, and each
// section's summary says what inside it is on.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/side-panel/settings-list.mjs');

const SECTIONS = [
  { id: 'set-death', title: 'Khi chết', group: 'Luyện', settings: [
    { label: 'Hồi sinh tại chỗ khi luyện' }, { label: 'Hồi sinh tại chỗ trong phó bản' }, { label: 'Quay lại chỗ luyện' },
  ] },
  { id: 'set-dungeon', title: 'Phó bản', group: 'Việc hàng ngày', settings: [{ label: 'Giữ khoảng cách với boss' }] },
  { id: 'set-display', title: 'Hiển thị', group: 'Chung', settings: [{ label: 'Ẩn thông báo đầu màn hình' }, { label: 'Đồ họa nhẹ' }] },
];

test('search lists each matching setting with its section, ignoring case, Vietnamese letters included', async () => {
  const { searchSettings } = await load;
  assert.deepEqual(searchSettings(SECTIONS, 'hồi sinh'), [
    { sectionId: 'set-death', label: 'Hồi sinh tại chỗ khi luyện', where: 'Khi chết' },
    { sectionId: 'set-death', label: 'Hồi sinh tại chỗ trong phó bản', where: 'Khi chết' },
  ]);
  assert.deepEqual(searchSettings(SECTIONS, '  ĐỒ HỌA '), [{ sectionId: 'set-display', label: 'Đồ họa nhẹ', where: 'Hiển thị' }]);
});

test('search lists a section by its title, in its group, before the settings that match inside', async () => {
  const { searchSettings } = await load;
  assert.deepEqual(searchSettings(SECTIONS, 'phó bản'), [
    { sectionId: 'set-death', label: 'Hồi sinh tại chỗ trong phó bản', where: 'Khi chết' },
    { sectionId: 'set-dungeon', label: 'Phó bản', where: 'Việc hàng ngày' },
  ]);
  assert.deepEqual(searchSettings(SECTIONS, 'không có'), []);
  assert.deepEqual(searchSettings(SECTIONS, '   '), []);
});

test('the section summaries name what is on and mark what spends', async () => {
  const { deathSummary, dungeonSummary, missionSummary, escortSummary, assassinSummary, arenaSummary, displaySummary } = await load;
  assert.deepEqual(deathSummary({ trainingRevive: true, dungeonRevive: true, walkBack: true }), [['Hồi sinh', true], ['Quay lại']]);
  assert.deepEqual(deathSummary({ trainingRevive: false, dungeonRevive: true, walkBack: false }), [['Hồi sinh trong phó bản', true]]);
  assert.deepEqual(deathSummary({ trainingRevive: true, dungeonRevive: false, walkBack: false }), [['Hồi sinh khi luyện', true]]);
  assert.deepEqual(deathSummary({ trainingRevive: false, dungeonRevive: false, walkBack: false }), []);
  assert.deepEqual(dungeonSummary({ bossSpacing: false }), []);
  assert.deepEqual(dungeonSummary({ bossSpacing: true }), [['Giữ khoảng cách']]);
  assert.deepEqual(missionSummary({ raise: 'prize', skip: true }), [['Chỉ làm lần 10, 20'], ['Tăng tới Chân Long', true]]);
  assert.deepEqual(missionSummary({ raise: 'off', skip: false }), []);
  assert.deepEqual(escortSummary({ mode: 'personal', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn' }), [['Cá nhân'], ['Tiêu Xa Hắc Mã'], ['Hoa Sơn']]);
  assert.deepEqual(escortSummary({ mode: 'guild', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn' }), [['Bang hội']]);
  assert.deepEqual(assassinSummary({ rerollMap: false, rerollDeaths: true, extras: true, extraCount: '3' }), [['Đổi mục tiêu (5 TPoint)', true], ['Thêm 3 mật lệnh', true]]);
  assert.deepEqual(assassinSummary({ rerollMap: false, rerollDeaths: false, extras: false, extraCount: '1' }), []);
  assert.deepEqual(arenaSummary({ lead: false, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: false, sort: false, stopAtLimit: true }), [['Thành viên'], ['Nhặt Thần Phù'], ['Nhặt đồ trong trận'], ['Nhận lợi ích'], ['Dừng khi đủ danh vọng']]);
  assert.deepEqual(arenaSummary({ lead: true, matchPower: true, matchLevel: false }), [['Đội trưởng'], ['Bắt cặp theo lực chiến']]);
  assert.deepEqual(displaySummary({ hideBroadcasts: true, lowGraphics: false }), [['Ẩn thông báo']]);
});

// Three sections in a scroll area whose layout the test sets: each section's top, relative to the scroll area's.
function mountList(document, mountSettingsList) {
  const byId = id => document.getElementById(id);
  const ids = ['set-fight', 'set-loot', 'set-death'];
  const tops = Object.fromEntries(ids.map((id, index) => [id, index * 60]));
  const transitions = [];
  for (const id of ids) {
    byId(id).getBoundingClientRect = () => ({ top: tops[id] });
    byId(`${id}-body`).inert = true;
    const style = {};
    Object.defineProperty(style, 'transition', { set: value => transitions.push([id, value]), get: () => '' });
    byId(`${id}-body`).style = style;
  }
  byId('settings-list').querySelectorAll = () => ids.map(byId);
  const scroller = byId('scroller');
  scroller.scrollTop = 0;
  scroller.getBoundingClientRect = () => ({ top: 0 });
  scroller.scrollTo = ({ top }) => { scroller.scrollTop = top; };
  const list = mountSettingsList({ document, scroller });
  const open = id => byId(id).getAttribute('data-open') !== null;
  return { list, byId, tops, transitions, scroller, openIds: () => ids.filter(open) };
}

test('sections open one at a time under their header, and the opened one scrolls to the top', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { mountSettingsList } = await load;
  const document = createDocument();
  const { byId, tops, transitions, scroller, openIds } = mountList(document, mountSettingsList);

  byId('set-loot-head').click();
  assert.deepEqual(openIds(), ['set-loot']);
  assert.equal(byId('set-loot-head').getAttribute('aria-expanded'), 'true');
  assert.equal(byId('set-loot-body').inert, false);
  assert.equal(scroller.scrollTop, 60 - 8, 'the opened section lands 8 px below the top');

  // Opening another closes the first at once, without its animation.
  tops['set-death'] = 120 - scroller.scrollTop;
  byId('set-death-head').click();
  assert.deepEqual(openIds(), ['set-death']);
  assert.equal(byId('set-loot-head').getAttribute('aria-expanded'), 'false');
  assert.equal(byId('set-loot-body').inert, true);
  assert.deepEqual(transitions, [['set-loot', 'none'], ['set-loot', '']]);

  // Tapping the open header closes it; a header pinned above its section's top scrolls back into view.
  scroller.scrollTop = 400;
  tops['set-death'] = -150;
  byId('set-death-head').click();
  assert.deepEqual(openIds(), []);
  assert.equal(scroller.scrollTop, 400 - 150 - 8);
});

test('opening a section at a setting scrolls to that row once it has opened, and highlights it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { mountSettingsList } = await load;
  const document = createDocument();
  const { list, byId, scroller, openIds } = mountList(document, mountSettingsList);
  const row = document.createElement('div');
  row.getBoundingClientRect = () => ({ top: 300 - scroller.scrollTop });
  byId('set-death-head').offsetHeight = 56;

  list.open('set-death', row);
  assert.deepEqual(openIds(), ['set-death']);
  assert.equal(row.getAttribute('data-flash'), null);
  t.mock.timers.tick(260);
  assert.equal(scroller.scrollTop, 300 - 56 - 16);
  assert.equal(row.getAttribute('data-flash'), '');
  t.mock.timers.tick(2400);
  assert.equal(row.getAttribute('data-flash'), null);
});

test('a link to a section highlights the whole section, a tap on its header does not', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { mountSettingsList } = await load;
  const document = createDocument();
  const { list, byId } = mountList(document, mountSettingsList);

  byId('set-loot-head').click();
  t.mock.timers.tick(260);
  assert.equal(byId('set-loot').getAttribute('data-flash'), null);

  list.open('set-death', null, byId('set-death-head'));
  t.mock.timers.tick(260);
  assert.equal(byId('set-death').getAttribute('data-flash'), '');
});

test('a section summary written by the list says Tắt or Mặc định and greys its icon when nothing is on', async () => {
  const { mountSettingsList } = await load;
  const document = createDocument();
  const { list, byId } = mountList(document, mountSettingsList);
  assert.equal(byId('set-death-sum').textContent, 'Tắt');
  assert.equal(byId('set-dungeon-sum').textContent, 'Mặc định');
  assert.equal(byId('set-dungeon-ico').getAttribute('data-on'), null);
  byId('training-revive').checked = true;
  byId('dungeon-boss-spacing').checked = true;
  byId('settings').dispatchEvent({ type: 'change' });
  assert.equal(byId('set-death-sum').textContent, 'Hồi sinh khi luyện');
  assert.equal(byId('set-death-ico').getAttribute('data-on'), '');
  assert.equal(byId('set-dungeon-sum').textContent, 'Giữ khoảng cách');
  byId('dungeon-boss-spacing').checked = false;
  list.sync();
  assert.equal(byId('set-dungeon-sum').getAttribute('data-off'), '');
});
