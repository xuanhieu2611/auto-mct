// Remembers one account's last action that spends or gives away something until the game confirms it, so a routine the
// connection cut off in the middle of one isn't resumed: nothing says whether it went through.
// `track` wraps a page adapter. `spends(name, settings)` names such a command, or gives null, and
// `confirms(name, result, sent)` says whether a later command's result proves it, given the settings it was sent with. A routine that goes on to
// start another step has settled the last one by its own rules. `onWalk(result)` hears how each walk goes.
export function createSpendLedger() {
  let pending = null;
  let sent = null;
  const settled = result => result.done === true || result.arrived === true || result.entered === true;

  return {
    // What was sent and never confirmed, or null.
    pending: () => pending,
    clear() { pending = null; },
    track: (adapter, { spends = () => null, confirms = () => false, onResult = () => {} } = {}) => ({
      ...adapter,
      async command(target, runId, name, settings) {
        if (name === 'start') pending = null;
        const what = spends(name, settings);
        if (what) {
          pending = what;
          sent = settings;
        }
        const result = await adapter.command(target, runId, name, settings);
        if (what && !result.active && !result.uncertain && !result.sent) pending = null;
        if (['status', 'stop'].includes(name) && !result.active && settled(result)) pending = null;
        if (pending && confirms(name, result, sent)) pending = null;
        onResult(name, result);
        return result;
      },
    }),
  };
}

// The commands that spend, per page, in the words of the message that names them.
export const SPENDS = Object.freeze({
  supply: (name, settings) => (name === 'start' ? { repair: 'sửa đồ', buy: 'mua thuốc' }[settings?.op]
    : { 'exp-use': 'dùng Kinh Nghiệm Đơn x2', 'stone-use': 'dùng Đá Mài' }[name]) ?? null,
  mission: (name, settings) => (name !== 'start' ? null
    : { buy: 'mua vật phẩm nhiệm vụ', reward: 'tăng phần thưởng nhiệm vụ', abandon: 'hủy nhiệm vụ', handin: 'trả nhiệm vụ' }[settings?.op] ?? null),
  escort: (name, settings) => (name === 'start' && settings?.op === 'accept' ? 'nhận vận tiêu' : null),
  assassin: (name, settings) => (name === 'start' ? { reroll: 'đổi mục tiêu Thích Khách', extra: 'dùng Thích Khách Mật Lệnh' }[settings?.op] ?? null : null),
  teleport: name => (name === 'enter' ? 'dịch chuyển qua NPC' : null),
  cross: (name, settings) => (name === 'start' && settings?.paidGate ? 'qua cổng tốn Hoa Hồng' : null),
});

// An item used from the bag is confirmed by the next read that counts one less.
export const usedOne = (name, result, sent) => ['exp-read', 'stone-read'].includes(name) && result.done === true
  && Number.isSafeInteger(sent?.count) && result.count === sent.count - 1;
