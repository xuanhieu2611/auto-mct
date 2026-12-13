# Game client findings

## VLCM-Offline

[Võ Lâm Chi Mộng Offline](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline) gave us a readable copy of the H5 client and assets, plus a Node.js replacement backend for self-hosted play. We traced [commit `c1f3828`](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline/tree/c1f38282bf2d18868fffe0cd448fbe3ee4e3debd), which mirrors H5 build `7c1bebf98598`. The backend is not the original game server. Its simplified upgrade costs and zeroed training fields make it useful for controlled tests, not for validating the live economy, training progression, or consumable behavior.

**It is a reference, not a dependency.** Auto MCT does not bundle its client or assets, and the demo, tests, and live extension do not need a local backend running. The extension stays in the user's existing H5 game tab and leaves authentication and the live connection to the game.

## How it changed the design

1. **Reading the skill panel doesn't require opening it.** The client stores skill definitions, learned levels, and upgrade records outside the UI. Those records arrive independently of Võ công. This made a read-only preview possible without clicking through tabs.
2. **Training is a trigger, not an eligibility check.** The normal upgrade formula in the traced panel is `total - train` for chân khí; Võ Công Đơn is a separate choice. A full-training notice doesn't prove the next upgrade costs zero or that the character meets the level and đồng requirements. Read the actual record again before approving or sending anything.
3. **Desktop and touch differ.** The normal action callback was reachable through the panel reference only on touch in the traced build. The live desktop probe also didn't find that callback. The inspected live desktop build `0d9fd47ae15f` had a separate viable route through the existing client sender. That route is build-pinned. Unknown desktop builds without a supported callback are blocked rather than falling back to hidden clicks.

The [original source trace](../tasks/001-feasibility.md) links to the specific upstream client and server files and records how the desktop path was investigated.

## What we actually verified

| Evidence | Result | Limit |
| --- | --- | --- |
| Static trace of VLCM-Offline | Identified where upgrade state lives and how the skill panel derives costs and delegates the action. | Not a server-side proof. The original self-hosted one-shot milestone has no recorded successful run. |
| Live read-only spot check | User reported that the learned-skill preview matched Võ công. Desktop game state was available without the panel callback. | Not a check of all skills, builds, or eligibility cases. |
| User-run one-shot upgrades | Thoát Bào Liệt Giáp went from 70 to 71; Chiến Ý Kích Ngang reached 51 and used 13 chân khí as previewed. The user later reported the raised test limit worked smoothly. | The first run did not independently confirm that the panel stayed closed throughout. The desktop code checks the menu before submission. The later test report did not specify the amount spent. |
| Live buff check (2026-12-12, user-approved, one character) | Casting Chiến Ý Kích Ngang (`52008`, level 51) and Võ Thần Lâm Thể (`52009`, level 48) added a `game.buffStore.own` entry with the skill's ID and a 58 s / 55 s total, about level + 7 s. Cách Không Độ Khí (`52006`) and Từ Hàng Phổ Độ (`52007`) were sent at full HP and added no buff. | Phá Huyết Cuồng Sát (`58001`) and Ngưng Huyết Ly Hồn (`58002`) weren't learned; their buff IDs rely on the offline server. Heal amounts weren't observed. |
| Node and isolated Chrome fixtures | The watcher ignored a startup notice, handled a fresh one once, verified the result, and honored Stop. Node fixtures exercise stale costs, duplicate notices, and uncertain outcomes. | A real notification-triggered upgrade has not been recorded. |

Manual test approval permits 1 to 999 chân khí, not 1,000. Automatic upgrades may spend đồng but require exactly zero chân khí. Neither mode uses Võ Công Đơn or retries an uncertain result. Publisher rules on automation are still unverified.
