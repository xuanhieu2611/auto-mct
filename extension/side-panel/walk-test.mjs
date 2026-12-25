// TEMPORARY, with runner/walk-test.mjs: the developer view's table comparing each Cách đi giữa các chiêu.
import { WALK_MODES } from '../runner/walk-test.mjs';

const NAMES = { loop: 'Đi vòng quanh', nearest: 'Tới quái gần nhất', nearestArea: 'Tới quái gần nhất, diện rộng trước' };
const number = (value, digits = 0) => value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const perMinute = field => row => number(row[field] * 60_000 / row.ms);
const METRICS = [
  ['Time', (row) => {
    const seconds = Math.floor(row.ms / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }],
  ['EXP/hour', row => row.exp === null ? '?' : `${number(row.exp * 3_600_000 / row.ms, 2)}%`],
  ['Kills/min', perMinute('kills')],
  ['Casts/min', perMinute('casts')],
  ['Tiles/min', perMinute('tiles')],
  ['Standing still', row => row.activeMs ? `${number(row.stillMs / row.activeMs * 100)}%` : '-'],
];

export function mountWalkTest({ document, onReset }) {
  const box = document.getElementById('walk-test');
  const reset = document.getElementById('walk-test-reset');
  const body = document.getElementById('walk-test-rows');
  const cells = METRICS.map(([label]) => {
    const row = document.createElement('tr');
    const head = document.createElement('th');
    head.scope = 'row';
    head.textContent = label;
    const values = WALK_MODES.map(() => document.createElement('td'));
    row.append(head, ...values);
    body.append(row);
    return values;
  });
  let totals = {};
  const value = (mode, format) => totals[mode]?.ms > 0 ? format(totals[mode]) : '-';
  const measured = () => WALK_MODES.filter(mode => totals[mode]?.ms > 0);
  reset.addEventListener('click', () => onReset());
  return {
    render(next = {}) {
      totals = next;
      box.hidden = !Object.keys(totals).length;
      METRICS.forEach(([, format], i) => WALK_MODES.forEach((mode, j) => {
        const text = value(mode, format);
        if (cells[i][j].textContent !== text) cells[i][j].textContent = text;
      }));
    },
    // For the copied log.
    lines: () => measured().map(mode => `Walk test, ${NAMES[mode]}: ${METRICS.map(([label, format]) => `${label} ${value(mode, format)}`).join(' · ')}`),
  };
}
