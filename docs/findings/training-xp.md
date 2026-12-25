# XP farming experiments

## One-shot movement comparison

Live pilot on 2026-12-14 UTC, level 74, **Cổ Mộ Mật Thất 2** on S14 Bá Long. Each of the eight runs started at tile `(29, 15)` with range 6, **Chỉ đánh quái**, the same hotbar, and pickup off. Each sample was about 28 seconds, with a 450 ms tail for attacks already sent and at least 9 seconds back at the anchor before restarting. Order: normal, fixed step, interruptible, stationary, then the reverse. The two comparison variants reused the current one-shot target selection: stationary disabled patrol, and fixed step restored the earlier mandatory one-tile walk after each monster cast. Neither changed the shipped trainer.

| Custom trainer | EXP by run | EXP/min | Attack casts/min | Zero-HP hits/min |
| --- | ---: | ---: | ---: | ---: |
| Normal Tự Đánh (one-shot off) | 203,808 / 227,216 | 459,873 | 154.7 | 125.9 |
| One-shot, fixed step | 242,528 / 232,320 | 507,786 | 145.4 | 128.3 |
| One-shot, stationary | 236,016 / 214,016 | 481,833 | 144.5 | 132.8 |
| One-shot, interruptible walk | 201,872 / 169,136 | 396,263 | 126.0 | 100.4 |

Rates use each mode's combined elapsed time. Attack casts exclude heals and buffs. Zero-HP hits count monsters attributed to the character by a client hit event with positive damage and zero or lower reported HP, once per actor object. The counter only observed **Kỵ Binh Phản Bội** and is a kill proxy, not a server kill total. EXP per such hit varied, so do not convert EXP directly into kills. Mob availability and occasional nearby players varied, and two runs per mode are not enough to choose a universal default. At this spot, fixed step led in EXP, normal led in casts, stationary led on the kill proxy, and interruptible walk trailed on all three. An earlier baseline was excluded because manual movement interrupted the comparison.

### One-minute rerun with credited kills

Same character, map, tile, range, hotbar, and pickup setting. One nominal 60-second sample per mode, with at least 12 seconds at the anchor between samples and a 450 ms tail. This rerun also tested the combat code from `origin/main` at `a6021f3`, instrumented only to count attack casts. This is distinct from both the current trainer with one-shot off and the one-shot variant with patrol disabled.

| Run order | Mode | EXP/min | Attack casts/min | Credited kills (one minute) | Mobs in range at start | EXP above 3,168 per credited kill |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1 | One-shot, interruptible walk | 411,180 | 133.9 | 116 | 3 | 44,000 |
| 2 | One-shot, no patrol | 410,462 | 138.9 | 113 | 8 | 52,800 |
| 3 | GitHub baseline (`a6021f3`) | 504,876 | 151.9 | 140 | 11 | 61,600 |
| 4 | One-shot, fixed step | 368,691 | 138.9 | 104 | 4 | 39,600 |
| 5 | Current Tự Đánh, one-shot off | 506,551 | 160.9 | 135 | 8 | 79,200 |

Kills use the client's `combat:death` events credited to the character. Every credited monster was **Kỵ Binh Phản Bội**. The common single EXP increment was 3,168; the measured totals exceeded `credited kills × 3,168` by varying multiples of 4,400. The source was not verified. The original GitHub version led on credited kills even though current Tự Đánh narrowly led on EXP. Interruptible walking slightly beat no patrol on kills and EXP, while the forced step did not repeat its earlier win. Starting mob counts, nearby players, and active buffs varied. Treat these results as spot checks, not a new default.

### Moonwalk follow-up

Same spot and settings as the one-minute rerun. Four 60-second samples finished before the harness stopped on a hotbar change; the reverse-order repeats did not finish. The two prototypes were tested live, not added to the extension.

| Mode | Credited kills | Attack casts | EXP gained | Mobs in range at start |
| --- | ---: | ---: | ---: | ---: |
| Current Tự Đánh, one-shot off | 146 | 150 | 493,328 | 8 |
| Normal targeting with interruptible walking in idle gaps | 151 | 154 | 539,968 | 9 |
| Existing Moonwalk (one-shot on) | 111 | 136 | 404,448 | 6 |
| Moonwalk that steers toward fresh monsters | 97 | 128 | 377,696 | 3 |

The hybrid retained normal target selection and approaches; it patrolled only when there was no ready shot or approach to make. The steering variant redirected 29 patrol legs toward fresh monsters when the regular leg would end out of range of the next available attack. Different starting mob counts and one run per mode make the small hybrid lead inconclusive and do not support replacing the existing Moonwalk with the steering variant. Use credited kills as the primary metric because Liên Trảm streak bonuses can affect EXP independently.

## Simulated walking comparison

Run on 2026-12-24. **This is a simulation, not live evidence.** It compares how **Một chiêu một quái** walks between shots, for each choice in [Cách đi giữa các chiêu](../../extension/README.md#cách-đi-giữa-các-chiêu-experimental).

- **Code:** our real `combatPage` driven by the test fixture. Our rows use the code as committed with this section.
- **Vua Auto:** our own reimplementation of its fast mode rules from the [static trace](vlcm-master.md), not its code. Its walk to 3 tiles from the target is inferred.
- **Map:** the real Cổ Mộ Mật Thất collision grid (`gumuzhen.vmap`) around tile `(29, 19)`, training range 15, with monsters spread over +/-20 tiles.
- **Monsters:** the chase, 12-tile leash, and 5-second respawn rules of the public offline server (VLCM-Offline, commit `c1f38282`). How well they fit the live server is unknown.
- **Character:** five attack skills at the client table's cooldowns, walking at 150 px/s.
- **Not modeled:** damage taken, other players, server delays, and loot.

Each row is the mean of six setups: 1, 2, or 4 hits to kill, with monsters chasing only once hit, or also on sight within 6 tiles. Each setup ran 8 seeds of 5 minutes. The 90-monster count was chosen because it gave attack casts per minute close to the live runs at range 6 above; kills did not match as well. Blocks are the distinct 4x4-tile blocks visited per 30 seconds.

| Monsters | Walking | Kills/min | Time standing still | Blocks per 30 s | Monsters following |
| ---: | --- | ---: | ---: | ---: | ---: |
| 22 | Đi vòng quanh | 56 | 0% | 29.4 | 1.5 |
| 22 | Tới quái gần nhất | 80 | 2% | 20.2 | 1.8 |
| 22 | Vua Auto fast mode | 79 | 6% | 16.6 | 2.7 |
| 22 | Tới quái chưa đánh | 77 | 0% | 25.7 | 1.8 |
| 90 | Đi vòng quanh | 135 | 0% | 29.4 | 4.9 |
| 90 | Tới quái gần nhất | 144 | 42% | 18.3 | 4.7 |
| 90 | Vua Auto fast mode | 135 | 29% | 19.6 | 6.3 |
| 90 | Tới quái chưa đánh | 143 | 0% | 29.2 | 5.3 |

In the most crowded setup (90 monsters, 4 hits to kill, chasing on sight), **Tới quái gần nhất** got 82 kills/min but stood still 96% of the time and visited 2.4 blocks per 30 seconds. **Tới quái chưa đánh** got 76 kills/min, stood still under 1% of the time, and visited 22.2 blocks.

With only the one-hit setups (both chase rules, 16 runs per row), the gaps in a crowd are small:

| Monsters | Walking | Kills/min | Time standing still | Blocks per 30 s | Monsters following |
| ---: | --- | ---: | ---: | ---: | ---: |
| 22 | Đi vòng quanh | 83 | 0% | 29.4 | 0.3 |
| 22 | Tới quái gần nhất | 115 | 0% | 20.6 | 0.0 |
| 22 | Vua Auto fast mode | 121 | 2% | 16.1 | 0.0 |
| 22 | Tới quái chưa đánh | 113 | 0% | 22.5 | 0.0 |
| 90 | Đi vòng quanh | 208 | 0% | 29.4 | 1.1 |
| 90 | Tới quái gần nhất | 214 | 10% | 29.1 | 1.0 |
| 90 | Vua Auto fast mode | 205 | 26% | 20.9 | 0.8 |
| 90 | Tới quái chưa đánh | 216 | 0% | 32.3 | 1.2 |

The user, who kills most monsters in one hit, reported standing still far more than the 10% here, so the live spot differs from this model in some way.

In this simulation, **Tới quái chưa đánh** moves more than **Tới quái gần nhất** for about the same or slightly fewer kills. The live test below didn't bear this out, and **Tới quái chưa đánh** was removed.

### Live walk test (temporary)

The developer view's **Walk test** table on **Luyện** compares the choices live. It adds up every run of each choice until **Reset**, per account, and **Sao chép nhật ký** includes it. It measures only one-shot farming inside a training area. Kills are the client's `combat:death` events crediting the character (`killerId`), traced in a readable live client copy. Standing still is the share of living time with no route and no tile change. EXP is a percentage of a level, so EXP pills, streaks, and a level-up between runs still skew it.

First result, run by the user on 2026-12-24 in Cổ Mộ Mật Thất with no one else training there. One run per choice:

| Walking | Range | Time | EXP/hour | Kills/min | Casts/min | Kills per cast | Tiles/min | Standing still |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Đi vòng quanh | 5 | 5:14 | 3.88% | 286 | 209 | 1.37 | 829 | 6% |
| Tới quái gần nhất | 10 | 5:12 | 4.12% | 288 | 202 | 1.43 | 257 | 68% |
| Tới quái chưa đánh (removed) | 10 | 5:16 | 3.41% | 252 | 205 | 1.23 | 699 | 8% |

The loop's shorter range makes its row not directly comparable. The first two tie on kills. **Tới quái chưa đánh** goes toward its nearest unshot monster, but beside one it fell back to the loop, whose points lie on the border of the area; the user saw it stay near an edge, where part of its reach falls outside the area it targets in. That is the likely cause, not a tested one. Casts barely differ, so kills per cast separates the choices here.

**Next to compare:** **Tới quái gần nhất, diện rộng trước** is **Tới quái gần nhất** with ready area skills cast first. In the offline server's skill table (VLCM-Offline `c1f38282`), Chiến Thiên Phục Ma (51013), Sư Tử Hống (53021), and Thiên Hoan Chưởng (53023) have mode 0, flag 4, a range of 5 tiles, and at most 8 targets, and that server hits around the caster. The other attacks there have at most 1 target. Not checked against the live server. Compare the two at the same range.

Once a choice is made, record the result here and delete the test: `runner/walk-test.mjs`, `side-panel/walk-test.mjs`, their test, `resetWalkTest` in `app/`, and everything else named `walkTest` or `walk-test`.

## Level 86 farming comparison

Recorded on 2026-12-08 UTC using the character's EXP counter with Tự Đánh active. Each sample lasted about 5 minutes and 4 seconds. Party, buffs, and other conditions were not controlled.

| Map | Channel | Monsters | EXP gained | EXP/min | EXP/hour |
|---|---:|---|---:|---:|---:|
| Viên Nguyệt | 5 | Not recorded | 4,165,884 | 822,255 | 49.34 million |
| Cổ Mộ | 5 | Not recorded | 3,734,305 | 737,915 | 44.27 million |
| Cổ Mộ Mật Thất 3 | 3 | Level 78 (user-reported) | 5,123,840 | 1,012,397 | 60.74 million |

Cổ Mộ Mật Thất 3 was approximately 23% faster than Viên Nguyệt and 37% faster than Cổ Mộ in these short samples. Differences cannot be attributed to the map alone.

## Tự Đánh baseline

Recorded on 2026-11-17. The character was farming enemies using Tự Đánh.

| Time (UTC) | Current EXP | EXP required for next level |
|---|---:|---:|
| 06:03:34.212 | 27,117,911 | 56,914,887 |
| 06:04:37.704 | 27,217,551 | 56,914,887 |
| 06:05:41.269 | 27,305,955 | 56,914,887 |
| 06:06:37.521 | 27,355,351 | 56,914,887 |
| 06:07:40.989 | 27,410,047 | 56,914,887 |
| 06:08:44.605 | 27,459,443 | 56,914,887 |
| 06:09:48.076 | 27,507,143 | 56,914,887 |
| 06:10:51.674 | 27,559,931 | 56,914,887 |
| 06:11:55.154 | 27,627,241 | 56,914,887 |

- Overall: 509,330 EXP in 8 minutes 20.942 seconds, approximately 61,005 EXP/minute or 3.66 million EXP/hour.
- First sample: approximately 88,800 EXP/minute over 2 minutes 7 seconds.
- Later sample: approximately 51,359 EXP/minute over 5 minutes 18 seconds.
- Rates varied significantly; longer measurements may be more representative.

### Short control run for the PvE auto-trainer

Recorded on 2026-11-29 UTC in Đại Thắng Quan, starting near (43, 17) at level 68. This was a low-level monster spot, so the result is not comparable to the earlier farming session.

- 45.1 seconds with Tự Đánh active: +123 character XP (about 164 XP/minute).
- 34 target acquisitions observed, all Lưu Khấu Tinh Anh. This is not a kill count. Mean distance at acquisition was 5.4 tiles; maximum sample was 9.9 tiles, not a proven range limit.
- Tracked a live target for about 99% of samples, spent about 15% of the run moving, and covered about 44 tiles. No jumps observed. Health stayed at 100%.
- The indicator returned about 0.3 seconds after clicking the toggle; XP first increased about 1.3 seconds after the indicator returned. This is not a first-hit measurement.
- The game was configured to use all skills, auto-pickup and auto-supply. The manual hotbar's cast counters did not advance, so skill use was not confirmed by this probe. Settings were left unchanged and Tự Đánh was switched back off.
- Suggested comparison: alternate timed runs of each trainer at the same spot with matched settings where possible; record XP per minute, time moving, and time without a target. Use multiple runs to account for respawns.

### Mechanics confirmed from the H5 client

- The `Tự Đánh` button and `Z` enter the same handler. It requests a server-side mode change, and the on-screen indicator follows the server's state reply. The client accepts server-selected targets and movement destinations, then runs movement locally. The built-in target ranking, skill rotation and radius enforcement are not exposed in this client module. This does not establish whether the mode continues after tab closure.
- `Ctrl+Z` settings, including `afkRangeCount` and the use-all-skills option, are sent to the server. The range represents a count of map cells in the UI; the exact server distance metric and whether it bounds destinations, paths, or target acquisition were not verified.
- Manual skill handling is different: when a valid target is selected, the client can queue an attack, path toward the target, and cast when in range. The range check uses world coordinates with 25 world units per tile, not CSS pixels. Skill `2` has a nominal range of 16 tiles; skill `3` has a nominal AoE range of 5 tiles and a configured maximum of 8 targets. The client supports approaching a selected target for skill `3` as well, even though it is an area skill.
- A queued cast re-checks reach every frame. If the target moves out of range, the client re-paths toward the target's current position, at most every 400 ms, until it's in range, dead, or gone. It never checks a training area, so it follows a fleeing target. Click-to-move, keyboard walking, losing the action lock, or casting another skill cancels it. No public method cancels it alone. `game.haltHere()` trims the current route to the current tile and sends a stop, as the portal pull does. `game.findRoute(tx, ty)` returns a flat tile path from the next waypoint without walking, and `game.startRoute(path)` walks it. Traced in VLCM-Offline build `7c1bebf98598`; the live build obfuscates its strings, so the custom trainer feature-checks these methods at start. Live build `0d9fd47ae15f` (static trace, 2026-12-18): a halt doesn't drop the queued cast, so the client walks toward the target again 400 ms later. It drops the cast on its next frame when the character is moving on a route other than the chase's own, so Tự Đánh drops a chase it won't allow by walking one step of its own. A chase toward a player within the players-first range counts as a hunt. The user reported the character stuck live at the area edge until the target was far away, and the fix is fixture-tested only.
- In live build `0d9fd47ae15f`, `game.findRoute` passes through the grid pathfinder's flat `Int16Array` of tile pairs. The [grid module](https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/chunk-JCWZ3BKM.js) allocates this type even for a single-tile result. Checking only `Array.isArray` silently rejects live patrol and approach routes and misses active typed routes when enforcing the boundary.
- For the custom trainer, keep the training radius (which monsters can be selected) separate from the cast range (whether the character needs to approach). Keep one queued cast during approach and retarget when the enemy dies or becomes invalid. Favor AoE for close clusters and account for both cooldowns rather than sending both hotkeys back to back.

### Faster retargeting and out-of-range approach pilot

Two 40-second trials per mode in Đại Thắng Quan, starting at (42, 16) at level 68. Run order was built-in → old → updated, then updated → old → built-in. Both custom versions used a 20-tile area and skills 2 and 3. The built-in mode's existing 99-cell range, auto-pickup, and all-skills settings were left unchanged. This was a low-level training spot and not a settings-matched comparison with the built-in mode.

| Mode | XP/min, run 1 | XP/min, run 2 | Mean XP/min | Median death to next target, runs 1 / 2 |
|---|---:|---:|---:|---:|
| Tự Đánh | 102 | 91 | 97 | 675 / 600 ms (only 1 / 3 measured handoffs) |
| Previous trainer | 82 | 82 | 82 | 301 / 76 ms |
| Updated trainer | 93 | 118 | 106 | 224 / 78 ms |

- The updated trainer earned about 28% more XP than the previous version in this pilot (141 vs 110 XP over the two trials). It did not beat Tự Đánh in both runs. Target-to-first-damage medians for both custom versions stayed around 1.6 seconds; this measurement includes the client and the game's combat updates, not just cooldown.
- The main trials had enough in-range targets that the updated trainer never queued a walking approach. A separate live trial restricted the candidate pool to one monster about 17.8 tiles away. One press of skill 2 made the character walk into range, fire, and defeat the target in about 2.5 seconds. This verifies the approach path, not its effect on XP/min.
- Used character XP as the throughput metric. Nearby deaths seen by the probe were not reliably attributable to the character, so they were not used to report kills per minute. For the next comparison, use longer trials at the intended farming spot and match the built-in range and pickup settings where practical.

## Weekly missions

Recorded on 2026-11-17 while doing Nhiệm Vụ Tuần.

| Time (UTC) | Current EXP | Weekly mission state |
|---|---:|---|
| 06:20:27.906 | 27,796,391 | 2/200, ready to turn in |
| 06:21:31.382 | 27,854,791 | 3/200, 0/15 |
| 06:22:37.636 | 27,854,791 | 3/200, 0/15 |
| 06:23:41.125 | 27,891,295 | 3/200, ready to turn in |
| 06:24:44.591 | 27,904,695 | 4/200, 0/40 |
| 06:25:48.062 | 27,948,079 | 4/200, 23/40 |

- Gained 151,688 EXP in 5 minutes 20.156 seconds: approximately 28,428 EXP/minute or 1.71 million EXP/hour.
- This is approximately 47% of the overall farming baseline. The sample includes travel and turn-ins, starts with a mission ready to turn in, and ends mid-mission; uncollected rewards are not included. A longer sample would improve the comparison.

## Weekly missions - second complete sample

Recorded on 2026-11-17 after a disconnection; the interrupted sample was excluded.

| Time (UTC) | Current EXP | Weekly mission state |
|---|---:|---|
| 06:34:32.030 | 28,191,608 | 7/200, 0/15 |
| 06:35:35.505 | 28,222,348 | 7/200, ready to turn in |
| 06:36:38.991 | 28,250,748 | 8/200, 0/15 |
| 06:37:42.507 | 28,267,028 | 8/200, ready to turn in |
| 06:38:45.965 | 28,285,428 | 9/200, 0/15 |
| 06:39:49.441 | 28,305,408 | 9/200, ready to turn in |
| 06:40:52.900 | 28,323,808 | 10/200, 0/15 |
| 06:41:56.385 | 28,337,728 | 10/200, 12/15 |
| 06:42:59.865 | 28,341,568 | 10/200, ready to turn in |
| 06:44:03.354 | 28,366,048 | 11/200, 1/20 |
| 06:45:06.826 | 28,410,630 | 11/200, ready to turn in |

- Gained 219,022 EXP in 10 minutes 34.796 seconds: approximately 20,702 EXP/minute or 1.24 million EXP/hour.
- Approximately 34% of the overall farming baseline. This includes travel and turn-ins, but ends before the mission 11 reward is collected.
