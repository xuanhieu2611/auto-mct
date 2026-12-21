import { createBagUseCheck } from './bag-use.mjs';

export function createExpPillCheck(command, canSend) {
  return createBagUseCheck(command, canSend, {
    key: 'exp', name: 'Kinh Nghiệm Đơn x2',
    shouldUse: facts => facts.expBuff === false && facts.cooldown === 0,
    confirmed: facts => facts.buff === true,
    readArgs: pending => ({ confirming: pending !== null }),
  });
}
