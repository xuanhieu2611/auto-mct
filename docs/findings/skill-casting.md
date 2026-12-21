# Skill casting findings

How Tự Đánh fires skills: the rule it follows now, what the client tells it about cooldowns, how the rule changed, and what live tests have shown. Every routine that fights runs through the same code, `extension/game/combat-page.mjs`, so this covers training, phó bản, Nhiệm vụ, Thích Khách, and Liên Đấu 3vs3 alike. Add each change to the rule under [History](#history) and each user-run live test under [Live tests](#live-tests). Line numbers are approximate and drift as the file changes.

## Current logic

1. **One cast per tick.** The page runs `tick()` (near line 1609) every 80 ms (`setInterval(runTick, 80)`, near line 1998). Each tick sends at most one skill, a buff, a heal, or an attack, through the client's own skill routine, `game.skillBar.cast(known)` (`cast`, near line 1076). It sends nothing while the client holds a queued cast (`hotbar.pending()`), while `game.canAct` isn't true, or during a back-off after the client itself refused a cast: 200 ms, or 3 s after 6 refusals in a row ("Game không nhận chiêu.", `rejectedCast`, near line 1102). That back-off is for the client not sending at all; a send the server refuses is handled below.
2. **Buffs and heals first.** `support()` (near line 1052) runs before any attack, with its own rules: a heal while HP is below 80%, at most once a second; a buff when it is missing or has less than 5 s left, waiting until 1 s after the last cast, and skipped for 10 s, 1 minute, then 10 minutes after each one that doesn't show up. It uses the same `ready` and MP checks as attacks but not the rotation below. See [how buffs and heals work](../../extension/README.md#how-buffs-and-heals-work).
3. **The candidates.** The attacks on hotbar slots 1 to 10 (`equipped()`, near line 236, in slot order) that:
   - are off cooldown in the client: `known.cdEnd <= game.nowMs` (`ready`, near line 252);
   - weren't sent in the last 300 ms: `game.nowMs - known.sentAt >= 300`, the client's own resend rule;
   - cost no more MP than the character has;
   - reach the target from where the character stands (`inReach`, near line 1122: within `def.range` tiles, measured from the character's moving position).
4. **The choice: cast longest ago.** Among the candidates, the one whose last accepted cast is oldest goes next (`waited` and `nextInRotation`, near line 1843). Skills not cast yet this session count as oldest. Ties go to the lower hotbar slot, since the list is in slot order and only a strictly older cast replaces the pick.
5. **Only an accepted cast counts.** A cast is stamped in `lastCast` (by skill ID, near line 382) only when our own `combat:swing` arrives naming that skill (`onSwing`, near line 683). The client draws even its own casts only from the server's Cast broadcast (`main.js` near line 4686), so `combat:swing` with our character as attacker means the server accepted it. The `Cd` message isn't used, since it can list skills that weren't cast (tab-mates) and a skill with no cooldown may get none. A send the server refuses (`skill:fail`) or never answers stamps nothing, so that skill keeps its place and goes first again once its 300 ms rule allows.
6. **The approach.** When no candidate reaches the target, the attack next in line, by the same rule, among the ready ones (or among all affordable ones when none is ready) sets the reach: `approachTo` (near line 1194) walks to a tile inside its `def.range`, or, in a fight with a player and with **Nhảy liên tục khi PK** on, `leapAt` (near line 1226) jumps instead. While in the air with nothing in reach, it waits. Next to a spacing boss it holds its distance rather than walk in for a shorter skill.
7. **After a cast.** With a player target, the jump planner (`leapAt`) jumps on the same tick, so casts and jumps alternate. Nothing waits for damage between casts.
8. **Without the game's event bus.** If `window.vlcm.bus` has no `on`/`off` (`hasInputEvents`, near line 88), `onSwing` is never registered, no cast is stamped, and every skill ties: the rotation falls back to plain slot order, the lowest ready slot in reach first.
9. **Players who can't be hit.** A player carrying the game's protection or invincibility (buffs 80001, 80004, 4001, 4004, 4011, Trạng thái hòa bình included) is never a target, so no skill is spent on them (`shielded`, near line 624, inside `attackable`). See the [extension guide](../../extension/README.md#try-custom-tự-đánh), step 2, and the "Không PK người có bảo vệ, vô địch" row in the [client findings](game-client.md#what-we-actually-verified).

## How cooldowns reach the client

A short summary of the static trace of live build `0df63b6751ac` (2026-12-21). The full rows, with file and line pointers, are "Static trace of skill cooldowns and the Võ công tab's short cooldown" and "Static trace of the game's own PK skill rotation (`Ht`)" in the [client findings](game-client.md#what-we-actually-verified).

- **Server only.** Sending a cast stamps only that skill's `sentAt`. No client rule puts a skill, or its tab-mates, on cooldown. Only the server's `Cd` (213) and the full skill list `State` (211) write `cdEnd`.
- **`Cd` and `grp`.** `Cd` lists `{ id, remaining ms, total ms }` per skill. When it lists more than one skill, they all get `grp` = the smallest id listed. The client never uses `def.tab` (1 Phái, 2 Giang Hồ, 3 Kỹ năng khác) for timing.
- **Refusals.** The server's `Fail` (215) carries a skill id and a reason, emitted as `skill:fail`, and changes no cooldown. Reason 2 is "Kỹ năng đang chờ" (the skill's own cooldown); reason 7 is "Đang chờ phục hồi" (a shared cooldown).
- **The 300 ms rule.** The client doesn't send the same skill again within 300 ms of its last send. Tự Đánh's `ready` applies the same rule.
- **The round-trip gap.** A cooldown arrives one round trip after the send. Until then, the cast skill's tab-mates look ready to Tự Đánh. If one is sent in that gap, it is presumably refused with reason 7; since the order fix, that costs it no turn, only its 300 ms gap before a resend.
- **Unknown statically:** whether the tab-mates' short cooldown comes in the same `Cd` as the cast skill, and how long it is. The live check that would settle it is in the cooldown row.

## History

Newest first. Add each later change to the casting rule here, with its date and commit.

- **2026-12-21, commit `06dcaa7`: from "tried longest ago" to "cast longest ago".** The rotation now picks the attack whose last accepted cast (our own `combat:swing`) is oldest, never-cast skills first, ties by slot. Why: a try counted as soon as it was sent, even when the server refused it, so after a refusal that skill went behind every other one and kept losing its turn, though it never cast.
- **Before 2026-12-21: tried longest ago.** `lastTried` stamped each attack when `cast()` sent it, accepted or not, and the rotation picked the attack tried longest ago, untried skills by slot. It kept a skill passed over for cooldown or reach from being sent to the back, but not one refused by the server.

## Worked example

A hotbar with P1 and P2 from Phái and G1 from Giang Hồ, all ready, none cast yet. "Before" is the old rule, "Now" is the current one, and "With tab lock" is the idea [below](#ideas-not-built-yet).

| Step | Before | Now | With tab lock |
|---|---|---|---|
| 1 | P1 cast | P1 cast | P1 cast |
| 2, 80 ms later, before Phái's cooldown update arrives | P2 sent, refused, goes to the back | P2 sent, refused, keeps its turn | P2 skipped, G1 cast |
| 3 | G1 cast | G1 cast | Update arrives. P2 shows the cooldown the update gives it. |
| Then | P2 waits 300 ms and is behind P1 and G1 | P2 waits 300 ms, then is first in line | P2 casts once its cooldown ends |

## Ideas not built yet

**Tab lock.** After a send, skip that skill's Võ công tab-mates (same `def.tab`) until the server's cooldown update for the cast arrives, at most 0.5 s, casting from other tabs meanwhile. A `skill:fail` for the sent skill's id would also end the lock. The aim is to stop sending a tab-mate into the round-trip gap, where it is refused.

On hold, as the user chose on 2026-12-21:
- The user worried that the lock could idle a tab when the tab's short cooldown length is unknown.
- That the tab-mates come in the same `Cd` as the cast skill is inferred from `grp`, not proven. If they don't, nothing would end the lock early, and it would wait the full 0.5 s after every cast.
- The live check in the cooldown row of the [client findings](game-client.md#what-we-actually-verified) would settle both questions: one cast by hand, then a log of every skill's `cdEnd` changes with `remaining`, `total`, and `grp`.

**Reference: the game's own PK mode (`Ht`).** It walks the attacks oldest `sentAt` first, slot order breaking ties, and casts the first that is ready. It treats a skill whose `cdEnd` is still ahead after its own cooldown (`cdOwn`) has passed as held by a shared wait, and skips later skills of the same `grp`. It waits 350 ms after each cast, then for the server's answer (a `cdEnd` change, our own `combat:swing`, or `skill:fail`), at most 1.5 s. It has no length of its own for the shared cooldown. See its row in the [client findings](game-client.md#what-we-actually-verified).

## Live tests

User-run live evidence, kept separate from the static findings and fixture tests above. None yet. Add one entry per test, newest first:

- **Date:**
- **Version or commit:**
- **Tự Đánh mode:** monsters or PK, and the mode's choices
- **Hotbar:** each skill with its tab and slot
- **Target:**
- **Duration:**
- **Casts accepted:**
- **Refusals by reason:** for example reason 2, reason 7
- **What the user saw:**
- **Conclusion:**
