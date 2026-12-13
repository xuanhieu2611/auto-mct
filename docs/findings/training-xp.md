# XP farming experiments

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
- A queued cast re-checks reach every frame. If the target moves out of range, the client re-paths toward the target's current position, at most every 400 ms, until it's in range, dead, or gone. It never checks a training area, so it follows a fleeing target. Click-to-move, keyboard walking, losing the action lock, or casting another skill cancels it. No public method cancels it alone. `game.haltHere()` trims the current route to the current tile and sends a stop, as the portal pull does. `game.findRoute(tx, ty)` returns a flat tile path from the next waypoint without walking, and `game.startRoute(path)` walks it. Traced in VLCM-Offline build `7c1bebf98598`; the live build obfuscates its strings, so the custom trainer feature-checks these methods at start.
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
