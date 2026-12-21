const CONFIRM_MS = 4000;
const CHECK_MS = 2000;

export function createRepairStoneCheck(command, canSend) {
  return createBagUseCheck(command, canSend, {
    key: 'stone', name: 'Đá Mài',
    shouldUse: facts => facts.broken.length > 0,
    confirmed: facts => facts.broken.length === 0,
    readArgs: pending => pending ? { confirmingCount: pending.count } : undefined,
  });
}

// One checker per item per combat run. A sent request can only be confirmed or stop the run.
export function createBagUseCheck(command, canSend, { key, name, shouldUse, confirmed, readArgs }) {
  const unconfirmed = `Chưa xác nhận được đã dùng đúng một ${name}. Tự Đánh đã dừng; hãy kiểm tra trong game.`;
  const prompted = `Game hiện hộp thoại khi bật Tự dùng ${name}. Tự Đánh đã dừng.`;
  let pending = null;
  let checking = false;
  let nextCheck = 0;
  return {
    busy: () => checking || pending !== null,
    async poll(active) {
      if (!active) return pending ? unconfirmed : undefined;
      if (!pending && Date.now() < nextCheck) return;
      checking = true;
      try {
        const facts = await command(`${key}-read`, readArgs?.(pending));
        if (facts.prompted) return prompted;
        if (pending) {
          if (Date.now() >= pending.until) return unconfirmed;
          if (!facts.done) return;
          if (facts.count !== pending.count && facts.count !== pending.count - 1) return unconfirmed;
          if (facts.count === pending.count - 1 && confirmed(facts)) pending = null;
          return;
        }
        nextCheck = Date.now() + CHECK_MS;
        if (facts.done !== true || facts.ready !== true || !(facts.count > 0) || !shouldUse(facts) || !canSend()) return;
        // The outcome is ambiguous even if the adapter throws after use.
        pending = { count: facts.count, until: Date.now() + CONFIRM_MS };
        const sent = await command(`${key}-use`, { count: pending.count });
        if (sent.prompted) return prompted;
        if (sent.unavailable) return `${sent.message} Tự Đánh đã dừng.`;
        if (sent.sent !== true) pending = null; // The adapter rechecked and did not send.
      } catch {
        return `Không kiểm tra được ${name}. Tự Đánh đã dừng; hãy kiểm tra trong game.`;
      } finally {
        checking = false;
      }
    },
  };
}
