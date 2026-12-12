# Mission findings

These notes come from the original in-tab [mission prototype](../../tools/legacy/daily-mission-auto.js). The Chrome side panel does not implement missions yet.

## What was observed

- One supervised daily run completed all 20 missions with help on collection and transient dialogs. After the last hand-in, the tracker can disappear; the game log showed the successful turn-in and rewards. An absent tracker alone is not proof of completion.
- Weekly mission 2 was completed. The next weekly acceptance panel showed the 200-mission limit, accepted count, and target. The prototype accepts recognized weekly missions at their current reward level without spending consumables. Other weekly NPC and objective flows are not fully verified, and weekly item submission requires manual inspection.
- The game world uses `canvas#game`, but the tracker and most menus are HTML. Scope reads to the selected mission: different trackers can name the same NPC. Use tracker and dialogue changes to verify progress instead of treating a click or popup as proof.

## Evidence to carry into the extension

| Step | Observed signal or behavior |
| --- | --- |
| Read the tracker | Daily `.tt-quest.tt-loop[data-task="3002"]`, weekly task `3001`. The tracker gives `Lần [n/20]` or `Lần [n/200]`, states such as `Chưa nhận`, `Chưa xong`, and `Có thể trả`, and `.q-link.q-go` links. |
| Travel and arrive | Clicking `[Tương Dương]Trưởng Lão` uses built-in pathfinding. `.wm-banner` indicates travel and `.minimap-pos` gives coordinates. On arrival look for the correct NPC dialog and `(nhận)` or `(giao)` action. The prototype bounds travel retries at three after 30 seconds without a coordinate change, or 60 seconds with a travel banner. A real stall has not been tested. |
| Accept a daily | `.lt-body` contains the reward panel, with `.lt-c-prize-lv`, `.lt-c-richer`, and `.lt-c-ok`. Reward increments can vary, so reread the level after each `Thưởng Phạt Lệnh` confirmation. The prototype targets level 10 on dailies only. |
| Finish combat | `Đánh bại` supplies a target link. `.hud-autofight` controls auto-attack; `.af-tip` indicates its state. Read that indicator rather than blindly toggling or relying on `Z`. Use tracker progress, then the NPC `(giao)` dialogue, to confirm combat and turn-in separately. |
| Handle collection | A `Thu thập` link led to the merchant, but opening `☞ Giao dịch` required a canvas interaction. `Lý Nguyên Chân` sold one `Bì Giáp` for 150 đồng plus 15 tax. The shop exposes `.it-shop-cell`, `.it-shop-name`, and `.it-shop-price`, then a quantity/confirmation dialog. At the elder, `(giao)` opens the separate `Nộp` step. This is one observation, not a general merchant or price rule. |

## Deliberate limits

The prior scope allowed `Thưởng Phạt Lệnh` to maximize daily rewards and the exact requested quantity of mission items from NPC shops for in-game currency. The legacy script also has experimental collection branches for merchant interaction and purchase prompts. Matching the prompt's item and quantity does not verify the price, tax, or total, so don't rely on this path for unattended purchases. Keep collection manual until these checks are implemented and tested. Never blindly accept a generic `Đồng ý`, sell items, or make real-money purchases. Do not hard-code a merchant's observed canvas position.

See [PvE and XP experiments](training-xp.md) for training comparisons and further weekly observations, and the [roadmap](../roadmap.md) for the first mission slice.
