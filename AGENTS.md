# Daily Mission Bot

## Purpose and safety

Local, client-side automation for the browser MMO at `https://h5.mongchiton.vn/choi/`, focused on `Nhiệm Vụ Ngày` (20 daily missions). The user prefers building their own tool rather than downloading third-party MMO bots. Game rules regarding automation have not been verified; do not claim the bot is permitted or ban-proof.

The user may play and upgrade their character while the bot runs. Never blindly confirm unrelated dialogs, sell items, make real-money purchases, or log/exfiltrate credentials. The user authorized consuming `Thưởng Phạt Lệnh` to maximize daily mission rewards and buying the exact quantity requested by collection missions from NPC shops using in-game currency. Pause for unknown objectives, dialogs, or costs. Keep a visible stop control.

## Current implementation

- `daily-mission-auto.js` is a self-contained browser-evaluated function supporting daily (default) and weekly modes. It runs a one-second interval in the existing game tab, not as a separate background process. Reloading or closing the tab stops it. The panel provides Stop, and Continue/Dismiss after stopping. See `README.md` for launch commands.
- To run from this directory: `CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "$(< daily-mission-auto.js)"`. The CLI may need Chrome remote debugging enabled and the game tab selected first using `pages` and `selectpage <id>`. Read the `chrome-devtools-axi` skill and CLI help for current usage. Do not inspect unrelated browser tabs.
- It handles acceptance, reward level 10, combat, return travel, NPC hand-in, and the `Nộp` button for an already collected item. It stops on `Thu thập` objectives: navigating to merchants and buying items is not yet automated.
- It retries NPC travel when coordinates have not changed for 30 seconds with no pathfinding banner, or 60 seconds with one, up to three retries. This retry path has not been tested against a real stall. Unexpected confirmations stop the bot; close the unrelated game dialog before clicking Continue.
- One supervised 20-mission run completed, with manual assistance for the collection mission and transient dialogs. This is a prototype, not a fully tested general-purpose bot. No tests or dependencies are currently configured. Use `node --check daily-mission-auto.js` for a syntax check.

## Observed game flow and DOM

The game world uses `canvas#game`, but most menus and the mission tracker are HTML. Prefer reading the DOM and clicking specific elements over screen coordinates. The DOM changes asynchronously; wait for observed state changes rather than assuming clicks succeeded.

- Daily tracker: `.tt-quest.tt-loop[data-task="3002"]`. It contains `Lần [n/20]`, `Chưa nhận`, `Chưa xong`, or `Có thể trả`, and `.q-link.q-go` links. Weekly tracker: task `3001`, observed at `Lần [2/200]` with an `Đánh bại` objective. Weekly mission 2 was completed, and the next mission displayed an `.lt-body` panel identifying the weekly 200 limit, accepted count, and target. The bot proceeds at the existing reward level without spending consumables. Further weekly flows remain unverified; supervise runs. Scope selectors to the selected quest: weekly missions can contain identical NPC text.
- NPC link `[Tương Dương]Trưởng Lão` invokes built-in pathfinding. `.wm-banner` is the travel indicator; `.minimap-pos` contains coordinates. On arrival the NPC dialog exposes buttons containing `Nhiệm Vụ Ngày` and `(nhận)` or `(giao)`.
- Reward panel: `.lt-body`, `.lt-c-prize-lv`, `.lt-c-richer`, `.lt-c-ok`. Levels vary initially and top out at 10. Increasing rewards opens a confirmation mentioning `Thưởng Phạt Lệnh`; increments can vary. Read the level after each confirmation. These are consumable in-game items.
- `Đánh bại`: click the target's quest link to travel. The bottom `.hud-autofight` button toggles auto-attack; `.af-tip` indicates the active state. Do not blindly toggle it or rely on the Z key, which the user reported as unreliable. Combat progress appears in the tracker. On completion, follow the turn-in NPC link and click the NPC's `(giao)` button.
- `Thu thập`: clicking the requested item link led to its merchant, but the merchant still had to be clicked in the canvas and `☞ Giao dịch` selected. For `Bì Giáp`, merchant `Lý Nguyên Chân` sold the requested item for 150 đồng plus 15 tax. In the shop, `.it-shop-cell` contains `.it-shop-name` and `.it-shop-price`; selecting the item opened a quantity/confirmation dialog. The game log confirmed a cost of 165 đồng for one. Once back at the elder, click `(giao)`, then `Nộp` in the item submission dialog. Collection workflows, merchant selection, currency, item matching, and quantities need robust handling before automation; don't assume all merchants or items behave identically.
- The completion popup is not proof of movement or of NPC arrival. Use the tracker state, travel banner, coordinates, and actual NPC dialog. After the 20th hand-in the daily tracker entry may disappear; the game log showed successful turn-in and completion rewards.

## Engineering cautions

The script is intentionally small but tightly coupled to observed game markup. In particular, generic visible `Đồng ý` detection can stop when the user opens unrelated panels; do not relax it into blindly confirming dialogs. Improve scoping and state verification before expanding autonomy. Keep bounded retries, detect stalled combat/travel, and preserve user control. Canvas coordinates and entity positions depend on viewport and game state; don't hard-code the one observed merchant position.
