const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup() {
  let now = 100000, timer, opened = false;
  const listeners = {};
  const elements = [];
  const el = tag => ({tagName:tag, style:{}, children:[], textContent:'', append(...children) { this.children.push(...children); }, contains(target) { return this === target || this.children.includes(target); }, getClientRects() { return [1]; }});
  const button = el('button');
  button.click = () => { opened = true; };
  const notice = el('div');
  notice.textContent = 'Độ luyện Test Skill đã đạt tối đa, hãy thăng cấp!';
  const skillPanel = el('div');
  skillPanel.getClientRects = () => opened ? [1] : [];
  const tab = el('button');
  tab.textContent = 'Phái';
  tab.classList = {contains: () => false};
  tab.click = () => {};
  skillPanel.querySelectorAll = selector => selector === '.skill-tab' ? [tab] : [];
  const document = {
    body:{append(e) { elements.push(e); }},
    createElement:el,
    addEventListener(type, fn) { listeners[type] = fn; },
    removeEventListener(type) { delete listeners[type]; },
    querySelector(selector) { return selector === '.hud-fn-skill' ? button : null; },
    querySelectorAll(selector) {
      if (selector === '.tip-right-line.tip-tu-co') return [notice];
      if (selector === '.skill-panel') return opened ? [skillPanel] : [];
      if (selector === '.it-window, .lt-body, .skill-panel') return opened ? [skillPanel] : [];
      return [];
    }
  };
  const clock = class extends Date { static now() { return now; } };
  const context = {document, window:{}, Date:clock, console:{info() {}}, setInterval(fn) { timer = fn; return 1; }, clearInterval() { timer = null; }};
  vm.runInNewContext(`${fs.readFileSync(`${__dirname}/../../tools/legacy/skill-upgrader.js`, 'utf8')}\nstartSkillUpgrader();`, context);
  return {context, elements, listeners, tick(ms) { now += ms; timer?.(); }, close() { opened = false; }, get opened() { return opened; }, get status() { return elements[0].children[0].textContent; }};
}

test('manual input defers the job until idle and reuses its own open panel', () => {
  const h = setup();
  assert.equal(h.opened, true);
  h.listeners.pointerdown({isTrusted:true, target:{}});
  assert.match(h.status, /Waiting for idle/);
  h.tick(14000);
  assert.match(h.status, /Waiting for idle/);
  h.listeners.keydown({isTrusted:true, target:{}});
  h.tick(14000);
  assert.match(h.status, /Waiting for idle/);
  h.tick(1000);
  assert.equal(h.opened, true);
  assert.match(h.status, /Searching Phái/);
});

test('an unexpectedly closed panel is retried after the delay, with a bounded retry limit', () => {
  const h = setup();
  for (let i = 0; i < 3; i++) {
    h.close();
    h.tick(500);
    assert.match(h.status, /Waiting for idle/);
    h.tick(15000);
    assert.equal(h.opened, true);
  }
  h.close();
  h.tick(500);
  assert.match(h.status, /Retry limit reached/);
  assert.equal(h.context.window.__skillUpgrader, undefined);
});
