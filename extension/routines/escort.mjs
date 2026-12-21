// Vận tiêu: a personal escort taken at Hàn Nã Sơn in Tương Dương, led to its destination and handed in there, trip
// after trip while the game still gives turns today; or, for a guild member, the bang chủ's guild escort joined from
// its invitation, followed, and handed in. Every decision here reads the facts the escort page reports.

// The escort NPC, where personal escorts are taken (the client's own constants).
export const ESCORT_NPC = { id: 1643, name: 'Hàn Nã Sơn', sceneId: 20002, sceneName: 'Tương Dương' };
export const MODES = ['personal', 'guild'];
// The carts, destinations, and rewards the game offers, by the names its accept and reward panels show.
export const CARTS = [
  'Tiêu Xa Hắc Mã', 'Tiêu Xa Xích Thố', 'Tiêu Xa Đích Lô', 'Tiêu Xa Kim Ngưu', 'Tiêu Xa Sát Lang',
  'Tiêu Xa Thánh Hổ', 'Tiêu Xa Sư Tử', 'Tiêu Xa Viêm Báo', 'Tiêu Xa Kỳ Lân', 'Tiêu Xa Long Lân',
];
export const DESTINATIONS = ['Tuyệt Tình Cốc', 'Chung Nam Sơn 1', 'Hoa Sơn'];
export const REWARDS = [
  'Long Thú Cân', 'Bích Linh Đơn', 'Bồ Đề Đơn', 'Luyện Cốt Đơn', 'Tư Chất Đơn', 'Tục Mệnh Đơn', 'Tụ Pháp Đơn',
  'Kinh Mạch Đồng Nhân', 'Chân Long Đồng Nhân', 'Loa Nhỏ', 'Bia Ám Khí', 'Búp Bê Chân Khí (Đầy)',
];
// Chỉ đi khi hòa bình: a personal escort starts only with Trạng thái hòa bình (buff 80001) for longer than this.
export const PEACE_MS = 15 * 60_000;
// A guild member waits this long for the bang chủ's invitation.
export const INVITE_WAIT_MS = 2 * 60_000;
// The escort's types and running status in the game's store.
export const PERSONAL = 1;
export const GUILD = 2;

// The player's choices, saved per account. Anything missing or unknown falls back to the first choice; the reward
// has none, so it must be picked.
export function normalizeEscortSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: MODES.includes(settings.mode) ? settings.mode : 'personal',
    cart: CARTS.includes(settings.cart) ? settings.cart : CARTS[0],
    destination: DESTINATIONS.includes(settings.destination) ? settings.destination : DESTINATIONS[0],
    reward: REWARDS.includes(settings.reward) ? settings.reward : '',
    peaceOnly: settings.peaceOnly === true,
  };
}

export const peaceful = facts => facts.peace?.on === true && facts.peace.left > PEACE_MS;

// Why the chosen cart can't be taken, from the server's cart list, or '' when it can: it must be offered and enabled,
// lead to the chosen destination at the character's level, offer the chosen reward, and its deposit must be in the bag.
export function cartProblem(settings, facts) {
  const cart = facts.carts?.carts?.find(entry => entry.name === settings.cart);
  if (!cart) return `Game không có ${settings.cart}.`;
  if (!cart.enable) return `${settings.cart} chưa dùng được.`;
  const line = cart.lines.find(entry => entry.name === settings.destination);
  if (!line) return `${settings.cart} không đi ${settings.destination}.`;
  if (line.level > facts.level) return `${settings.destination} cần cấp ${line.level}.`;
  if (!cart.goods.some(item => item.name === settings.reward)) return `${settings.cart} không có phần thưởng ${settings.reward}.`;
  if (!(facts.copper >= cart.deposit)) return `Không đủ ${cart.deposit} đồng tiền bảo đảm cho ${settings.cart}.`;
  return '';
}

// The next step, from one read of the game. `trips` counts the escorts handed in this run. Each step is one of:
// - wait: the game's escort data isn't in yet; read again.
// - go: walk up to Hàn Nã Sơn; accept: take the personal escort there.
// - lead: lead the personal cart to its destination; follow: follow the guild cart.
// - goEnd: walk up to the escort's end NPC; handin: hand in there and pick the reward.
// - invite: wait for the bang chủ's invitation and join.
// - done, or stop with `outcome` 'skipped' (nothing to do now) or 'stopped' (the player is needed).
export function nextEscortStep(settings, facts, trips = 0) {
  const stop = (message, outcome = 'stopped') => ({ kind: 'stop', message, outcome });
  if (facts.dead) return stop('Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.');
  if (!facts.known) return { kind: 'wait', message: 'Đang đọc dữ liệu vận tiêu…' };
  const { state } = facts;
  const handin = () => (facts.nearEnd ? { kind: 'handin' } : { kind: 'goEnd' });
  if (settings.mode === 'personal') {
    if (state.type === GUILD) return stop('Nhân vật đang đi vận tiêu bang hội.');
    if (state.type === PERSONAL) {
      if (facts.failed) return stop('Chuyến tiêu thất bại. Hãy hủy nhiệm vụ trong game.');
      return facts.nearEnd ? { kind: 'handin' } : { kind: 'lead' };
    }
    const none = (message) => (trips ? { kind: 'done', message } : stop(message, 'skipped'));
    if (facts.guild === 0) return stop('Nhân vật chưa vào bang hội, nên chưa đi vận tiêu được.', 'skipped');
    if (facts.guild === null || !facts.carts) return { kind: 'wait', message: 'Đang đọc dữ liệu vận tiêu…' };
    if (facts.carts.times === 0) return none('Đã hết lượt vận tiêu cá nhân hôm nay.');
    if (!state.canSelf) return none('Game chưa cho nhận vận tiêu cá nhân lúc này.');
    if (settings.peaceOnly && !peaceful(facts)) return none('Trạng thái hòa bình không còn hơn 15 phút, nên chưa đi tiêu.');
    if (!settings.reward) return stop('Hãy chọn phần thưởng vận tiêu trước.');
    const problem = cartProblem(settings, facts);
    if (problem) return stop(problem);
    return facts.nearAccept ? { kind: 'accept' } : { kind: 'go' };
  }
  if (state.type === PERSONAL) return stop('Nhân vật đang đi vận tiêu cá nhân.');
  // A member may still be given the reward after the bang chủ hands in, once the trip is no longer active.
  if (state.canReceive && state.owner === false && !facts.failed) return handin();
  if (state.type === GUILD) {
    if (state.owner !== false) return stop('Auto MCT chỉ đi theo vận tiêu bang hội, không dẫn Tiêu Xa của bang.');
    if (facts.failed) return stop('Chuyến tiêu bang thất bại.');
    return { kind: 'follow' };
  }
  if (trips) return { kind: 'done', message: 'Đã giao vận tiêu bang hội.' };
  if (facts.guild === 0) return stop('Nhân vật chưa vào bang hội, nên chưa đi vận tiêu được.', 'skipped');
  if (!settings.reward) return stop('Hãy chọn phần thưởng vận tiêu trước.');
  return { kind: 'invite' };
}

// The travel page's destination for an NPC of the escort, flying free with Võ Lâm Lệnh when the server allows it.
export const escortTrip = (target, npc) => ({
  origin: target.origin, characterId: target.characterId, sceneId: npc.sceneId, sceneName: npc.sceneName,
  npcId: npc.id, npcName: npc.name, vipFlight: true,
});

// The run's last line.
export function escortSummary(mode, trips) {
  if (mode === 'guild') return 'Đã giao vận tiêu bang hội.';
  return `Đã giao ${trips} chuyến vận tiêu cá nhân.`;
}
