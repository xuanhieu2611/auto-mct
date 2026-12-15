const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const source = readFileSync(`${__dirname}/../../extension/game/broadcast-filter.js`, 'utf8');
const load = import('../../extension/game/broadcast-filter.mjs');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

// Sanitized from a 50 s sample of the live `.tip-switch` feed: other players' broadcasts.
const ACHIEVEMENT = 'Chúc mừng \' TestHero1 \' đạt [\' Số liên trảm [Như Ma] \'], nhận được tpoint khóa và sinh lực.';
const ONLINE = 'Chúc mừng \' TestHero2 \' đạt [\' Online trong tuần được 14 giờ \'], nhận được tpoint khóa và sinh lực.';
const STREAK = '[14]TestHero3 hạ gục liên tiếp 5 người chơi, kiếm khí bức người, quần hùng phải dè chừng!';

function element(text, className = 'tip-switch-line') {
  const attributes = new Set();
  return {
    nodeType: 1, textContent: text, attributes,
    matches: selector => selector === `.${className}`,
    setAttribute: name => attributes.add(name),
  };
}

function fixture({ saved = {}, existing = [] } = {}) {
  const rootAttributes = new Set();
  const styles = [];
  const observers = [];
  let onChanged;
  let feed = { children: existing };
  const ui = { querySelector: selector => (selector === ':scope > .tip-switch' ? feed : null) };
  const context = {
    location: { pathname: '/choi/' },
    document: {
      documentElement: { toggleAttribute: (name, on) => (on ? rootAttributes.add(name) : rootAttributes.delete(name)) },
      head: { append: node => styles.push(node.textContent) },
      createElement: () => ({ textContent: '' }),
      getElementById: id => (id === 'ui' ? ui : null),
    },
    MutationObserver: class {
      constructor(fn) { this.fn = fn; this.target = null; observers.push(this); }
      observe(target, options) { this.target = target; this.options = options; }
      disconnect() { this.target = null; }
    },
    chrome: { storage: {
      local: { get: async key => (key in saved ? { [key]: saved[key] } : {}) },
      onChanged: { addListener(fn) { onChanged = fn; } },
    } },
  };
  vm.createContext(context);
  const run = () => vm.runInContext(source, context);
  run();
  const watching = target => observers.filter(observer => observer.target === target);
  return {
    run, styles, ui, watching,
    hiding: () => rootAttributes.has('data-mct-hide-broadcasts'),
    add: (...nodes) => { for (const observer of watching(feed)) observer.fn([{ addedNodes: nodes }]); },
    replaceFeed: children => {
      feed = { children };
      for (const observer of watching(ui)) observer.fn([]);
      return feed;
    },
    change: (changes, area = 'local') => onChanged(changes, area),
  };
}

test('tags only player broadcasts, including ones already on screen', async () => {
  const before = element(ACHIEVEMENT);
  const f = fixture({ existing: [before] });
  const own = element('Bạn đã vào Tương Dương');
  const right = element(ACHIEVEMENT, 'tip-right-line');
  const text = { nodeType: 3, textContent: ACHIEVEMENT };
  const lines = [element(ONLINE), element(STREAK), own, right];
  f.add(...lines, text);
  assert.ok(before.attributes.has('data-mct-broadcast'));
  assert.ok(lines[0].attributes.has('data-mct-broadcast'));
  assert.ok(lines[1].attributes.has('data-mct-broadcast'));
  assert.equal(own.attributes.size, 0);
  assert.equal(right.attributes.size, 0);
  // Hidden in place so the game's own layout and removal timers keep running.
  assert.match(f.styles[0], /\[data-mct-hide-broadcasts\] \.tip-switch-line\[data-mct-broadcast\] \{ visibility: hidden/);
  await tick();
});

test('watches only the feed and its direct children, following a replaced feed', () => {
  const f = fixture();
  const options = target => f.watching(target).map(observer => JSON.stringify(observer.options));
  assert.deepEqual(options(f.ui), ['{"childList":true}']);
  const later = element(STREAK);
  const feed = f.replaceFeed([later]);
  assert.ok(later.attributes.has('data-mct-broadcast'));
  assert.deepEqual(options(feed), ['{"childList":true}']);
  const next = element(ACHIEVEMENT);
  f.add(next);
  assert.ok(next.attributes.has('data-mct-broadcast'));
});

test('hides by default and follows the saved switch live', async () => {
  const f = fixture();
  await tick();
  assert.equal(f.hiding(), true);
  f.change({ hideBroadcasts: { newValue: false } });
  assert.equal(f.hiding(), false);
  f.change({ hideBroadcasts: { newValue: true } }, 'sync');
  assert.equal(f.hiding(), false);
  f.change({ hideBroadcasts: { newValue: true } });
  assert.equal(f.hiding(), true);
});

test('a saved off switch shows broadcasts, and a second injection adds nothing', async () => {
  const f = fixture({ saved: { hideBroadcasts: false } });
  await tick();
  assert.equal(f.hiding(), false);
  f.run();
  assert.equal(f.styles.length, 1);
});

test('the panel injects only into an active game tab and tolerates blocked access', async () => {
  const { attachBroadcastFilter } = await load;
  const calls = [];
  const api = url => ({
    tabs: { query: async () => [{ id: 7, url }] },
    scripting: { executeScript: async options => {
      calls.push(options);
      if (url.startsWith('http://localhost')) throw new Error('Cannot access contents of the page.');
    } },
  });
  assert.equal(await attachBroadcastFilter(api('https://example.com/choi/')), false);
  assert.equal(calls.length, 0);
  assert.equal(await attachBroadcastFilter(api('https://h5.mongchiton.vn/choi/')), true);
  assert.deepEqual(calls[0], { target: { tabId: 7 }, files: ['game/broadcast-filter.js'] });
  assert.equal(await attachBroadcastFilter(api('http://localhost:3100/choi/')), false);
});
