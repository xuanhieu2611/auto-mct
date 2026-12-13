# Game client findings

## VLCM-Offline

[Võ Lâm Chi Mộng Offline](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline) gave us a readable copy of the H5 client and assets, plus a Node.js replacement backend for self-hosted play. We traced [commit `c1f3828`](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline/tree/c1f38282bf2d18868fffe0cd448fbe3ee4e3debd), which mirrors H5 build `7c1bebf98598`. The backend is not the original game server. Its simplified upgrade costs and zeroed training fields make it useful for controlled tests, not for validating the live economy, training progression, or consumable behavior.

**It is a reference, not a dependency.** Auto MCT does not bundle its client or assets, and the demo, tests, and live extension do not need a local backend running. The extension stays in the user's existing H5 game tab and leaves authentication and the live connection to the game.

## How it changed the design

1. **Reading the skill panel doesn't require opening it.** The client stores skill definitions, learned levels, and upgrade records outside the UI. Those records arrive independently of Võ công. This made a read-only preview possible without clicking through tabs.
2. **Training is a trigger, not an eligibility check.** The normal upgrade formula in the traced panel is `total - train` for chân khí; Võ Công Đơn is a separate choice. A full-training notice doesn't prove the next upgrade costs zero or that the character meets the level and đồng requirements. Read the actual record again before approving or sending anything.
3. **Desktop and touch differ.** The normal action callback was reachable through the panel reference only on touch in the traced build. The live desktop probe also didn't find that callback. The inspected live desktop build `0d9fd47ae15f` had a separate viable route through the existing client sender. That route is build-pinned. Unknown desktop builds without a supported callback are blocked rather than falling back to hidden clicks.

The [original source trace](../tasks/001-feasibility.md) links to the specific upstream client and server files and records how the desktop path was investigated.

## Field death and revival

[VLCM-Offline's death handler](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline/blob/c1f38282bf2d18868fffe0cd448fbe3ee4e3debd/mongchiton-runtime/server/src/gameplay/death.cjs) uses one Hoa Hồng to revive at the death tile at level 30 or above, allows a free revive below level 30, and sends normal field deaths to Tương Dương after **30 seconds** if no choice is made. This is the offline server's timer, not a measurement of live H5.

Static inspection of the offline client and live build `0d9fd47ae15f` found the same normal field dialog (`.pk-revive`), with **Hồi sinh** enabled when the death notice reports roses or a free revive. Special modes can use different items or rules. The trainer uses only the enabled, visible normal-field button and lets the game handle the request. No live consumable spend has been tested.

## What we actually verified

| Evidence | Result | Limit |
| --- | --- | --- |
| Static trace of VLCM-Offline | Identified where upgrade state lives and how the skill panel derives costs and delegates the action. | Not a server-side proof. The original self-hosted one-shot milestone has no recorded successful run. |
| Live read-only spot check | User reported that the learned-skill preview matched Võ công. Desktop game state was available without the panel callback. | Not a check of all skills, builds, or eligibility cases. |
| User-run one-shot upgrades | Thoát Bào Liệt Giáp went from 70 to 71; Chiến Ý Kích Ngang reached 51 and used 13 chân khí as previewed. The user later reported the raised test limit worked smoothly. | The first run did not independently confirm that the panel stayed closed throughout. The desktop code checks the menu before submission. The later test report did not specify the amount spent. |
| Live buff check (2026-12-12, user-approved, one character) | Casting Chiến Ý Kích Ngang (`52008`, level 51) and Võ Thần Lâm Thể (`52009`, level 48) added a `game.buffStore.own` entry with the skill's ID and a 58 s / 55 s total, about level + 7 s. Cách Không Độ Khí (`52006`) and Từ Hàng Phổ Độ (`52007`) were sent at full HP and added no buff. | Phá Huyết Cuồng Sát (`58001`) and Ngưng Huyết Ly Hồn (`58002`) weren't learned; their buff IDs rely on the offline server. Heal amounts weren't observed. |
| Static trace of live build `0d9fd47ae15f` (2026-12-12) | The public `main.js` has string obfuscation. After decoding its string table, it has the world map's auto-travel: `bus.emit('travel:to', { sceneId, tx, ty })` walks through portals with `moveTo` and the portal-step `Transport` packet, and it reports `travel:started` and `travel:ended` with reasons such as `arrived`, `manual`, `dead`, and `timeout`. `travel:cancel` halts it. The paid `WorldFly` flight runs only from `worldmap:place` and `auto:bay`, not from `travel:to`. With no walking route, the client walks to a teleport NPC instead. The same build has the Cổ Mộ Mật Thất NPC teleport panel, which asks to confirm a đồng cost. | Static only. The teleport NPC, floor costs, and a live trip have not been observed. |
| Static trace of the NPC menu, live build `0d9fd47ae15f` (2026-12-12) | Clicking an NPC (`game.interact`) asks the server for its menu, and the client emits `npc:menu-open` with `{ npcId, menu, handled, go }`. Setting `handled` keeps the dialog closed. `menu.trans` lists teleports as `{ func, sceneId, name, cost, levelMin, levelMax, open, des }`. Function 37 is Cổ Mộ Mật Thất, and the client sends it to its own floor panel rather than the generic list. `go(sceneId)` sends `Transfer(npcId, sceneId)`, as that panel does after its đồng prompt. NPC characters are kind 2, keyed by `0xc0000000 + npcId`. The user reported that the entrance is Truyền Tống (1656) in Tương Dương, that floors 1 and 2 are free, and that walking back works live. The in-game Cổ Mộ panel asks to confirm only when the cost is above 0. | User-run live tests later reported that the free floor teleport and walk back work. A priced floor and the approval step haven't been tested live. |
| Node and isolated Chrome fixtures | The watcher ignored a startup notice, handled a fresh one once, verified the result, and honored Stop. Node fixtures exercise stale costs, duplicate notices, and uncertain outcomes. | A real notification-triggered upgrade has not been recorded. |

Manual test approval permits 1 to 999 chân khí, not 1,000. Automatic upgrades may spend đồng but require exactly zero chân khí. Neither mode uses Võ Công Đơn or retries an uncertain result. Publisher rules on automation are still unverified.
