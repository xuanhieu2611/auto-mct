# How ShibaAutoMKH automates the game, compared with Auto MCT

**Sample:** a friend's Windows folder `ShibaAutoMKH` holding `ShibaAutoMKH.exe` (SHA-256 `e632773b4bcabf277623460fe57090e7cbd1aa90c70db017bf4753e4e3f4aa73`), `res/wrapper.swf` (SHA-256 `d2e0807acc855e8a08c92ee1d5f8607b51a5bb2a3756bb10128fdfb48671c8e4`, `BuildInfo.VERSION` `2026.12.17.2135`), and a bundled Adobe AIR app, `mongkiemhiep/air`, named **Mộng Kiếm Hiệp** (`com.mongkiemhiep.pc` 0.1.16). **Auto MCT baseline:** `4feced2`.

ShibaAutoMKH plays the same game through its old **Flash client**, not the H5 one we use. It is a packet bot: it loads the game's Flash client, reaches into its classes, and writes game packets itself. Its protocol and opcodes don't carry over to H5, but its game knowledge does: map, NPC, and item IDs agree with the H5 client's (Tương Dương 20002, Liên Trảm 20032, Doanh Trại 1 at 20060, Thưởng Phạt Lệnh 1014), and it covers activities we don't yet, such as world boss hunting, Sóc Báu, Phu Tử Trận, and rotating between training spots.

## What the analysis covers

JPEXS FFDec 26.6.0 exported both SWFs to ActionScript. `wrapper.swf` decompiles to readable code: `Wrapper.as` (the loader), `Main.as` (about 62,000 lines, all the automation), `TSocket.as`, and two helpers. Names and log text are plain; some fields are renamed (`var_123`, `method_xoatui2`). REA 7.2.0's `inspect-managed-members` read `ShibaAutoMKH.exe` statically: it is a .NET Framework WinForms app protected by ConfuserEx (invisible member names, encrypted strings, `SuppressIldasm`), so only a few type names survive. The live H5 build `0df63b6751ac` was downloaded and decoded as in [reading the live client](../development.md#reading-the-live-client) to check the boss list against it.

Nothing was run: not the exe, not the SWFs, and not a game session. The licence key the friend shared was not needed, since the analysis reads code and this build has its licence check switched off (`LICENCE_ENFORCED = false`). The extracted copy lives outside the repo at `~/Downloads/ShibaAutoMKH-rea/`: `wrapper-as/` holds the ActionScript, `exe-members.json` REA's dump, and `fn.py` prints any `Main.as` function without decompiler noise. Line numbers below are in `wrapper-as/Main.as`. No vendor code or binaries are committed here.

**Every claim on this page is static:** read from the decompiled code. None proves what the bot does at run time or what the server accepts.

## How ShibaAutoMKH is wired

- **The exe is a dashboard and launcher.** Its surviving type names are `VlcmDashboard.Core.AppSettings` and `VlcmDashboard.Bridge.*` (`FeatureCatalog`, `TaskDef`, `SettingDef`, `HotkeyDef`, `ScheduleEntry`, `QueueItem`, `TrainSpot`). That is the namespace of [VLCM Master](vlcm-master.md)'s dashboard, whose ZIP also shipped "a Flash engine, proxy hooks"; this looks like that author's Flash-client build. (Static.)
- **The SWF loads the real game client and attaches to it.** `Wrapper` reads `token`, `data`, `ver`, `tracking_url`, `user`, `char`, `line`, and `sv` from its launch parameters, downloads `<server>/cdn/eflashdir0918/program526/game/TGameLoader.swf`, loads it into its own application domain with `loadBytes`, then creates `Main` and calls `attach(loader, user, char, line, sv)`. `Main` then reaches the game's own classes (`com.tgame.*` managers, `pipeManager`, `pathManager`, `netWorkManager`) by name. (Static.)
- **It acts by writing packets and posting client messages.** Most actions build a `ByteArray` and call the client's `netWorkManager.sendMsg(opcode, body)`, with five-digit opcodes such as 10013, 40021, and 50223. To attack it posts the client's own `CHANGED_LOCKEDCHAR_BASE_ATTR` and `HIT_CHAR` messages; to walk it calls `pathManager.mainCharWalk("map,x,y,0")`. The H5 client's opcodes are different (651 for dungeon entry, 1201 for skill upgrade), so none of these packets apply to us. (Static.)
- **It also logs in and picks the character.** It handles the login, server-line, and character-list packets (10022 and others) and chooses the saved line and character. The SWF gets a session token from the launcher; what the exe stores could not be read through its obfuscation. (Static.)
- **The dashboard talks to it over localhost.** `Main` posts state to `http://127.0.0.1:17778/api/sync` and applies the reply's tasks and settings (`bridgeRunTask`, `bridgeApplySetting`, around line 12181). Settings live in a Flash shared object under the prefix `tplv2_`. (Static.)
- **Licensing exists but is off.** A trial list is fetched from a Google Drive URL and cached for 7 days, and some features (Túi Phúc spins) check the account against it, but `LICENCE_ENFORCED` is `false` in this build. (Static.)

## What it automates

`bridgeTasksBase` (line 10358) lists the tasks the dashboard can start: `train`, `dailyQuest`, `weeklyQuest`, `mainlineQuest`, `sideQuest`, `nvTao3Skill`, `phoban` (levels 15, 20, 25, 40, 60), `vantieu`, `guildEscortJoin`, `thichkhach`, `liendau`, `giftcode`, `boss`, `socbau`, `tuiphuc`, `quaythong`, `horseCatch`, `wedding`, `autopk`, `trade`, `antiqueSell`, plus side jobs for the warehouse, a stall, bag cleanup, item use, and skill and meridian growth.

| Task | What it does | Auto MCT |
| --- | --- | --- |
| Train | Trains at a spot, optionally a list of spots it rotates through; repairs, buys potions, uses Võ Lâm Lệnh (Tuần) | Tự Đánh, one spot; no repair or potion trips |
| Daily, weekly missions | Rounds with abandon limits, Thưởng Phạt Lệnh, item buying | Nhiệm vụ |
| Main, side, newbie quests | Levels a new character | None |
| Phó bản | 15, 20, 25, 40, 60 in a queue; code for 30, 50, 70 | Phó bản queue: 15, 20, 25, 35, Mê Cung |
| Vận tiêu, Thích Khách, Liên Đấu, gifts | As in [Autonhalam](autonhalam.md) | Built |
| Boss thế giới | Hunts world bosses from the server's boss list, channel by channel | None |
| Sóc Báu | Hunts the Sóc Báu in Tương Dương at 13:00 and 19:00, every channel | None |
| Gift codes | Redeems codes at the Sứ giả hoạt động | None |
| Túi Phúc, Quay thông | Opens Túi Phúc until a wanted prize; spins Quay thông | None |
| Ăn cưới | Eats at wedding feasts, paying the lì xì | Skipped |
| Trade, stall, antiques, warehouse | Moves items and đồng between accounts, lists items for sale, sells antiques, stores items | None |
| Bag cleanup, item use | Deletes listed items, opens chests, learns books, wears better gear | None |
| Skill and meridian growth | Raises Môn phái, Giang hồ, Bang hội skills to caps; Xung Mạch | Tự nâng võ công only |
| Horse catching, Auto PK, guild flag | Catches and trains horses, hunts players and carts, attacks or guards a guild flag | Bắt in missions only |

## Game knowledge worth keeping

### Boss thế giới

`bossTick` (line 42675) and its helpers.

- **It works from the server's boss list.** It asks with 40021 every 5 s and reads, per boss, the ID, name, level, map, spawn time, scene, coordinates, HP percent, and killer. It hunts only bosses the player ticked, between levels 20 and 100 by default. (Static.)
- **The H5 client has the same list.** Its `activity` plugin (`main.js` near line 19815, decoder in `chunk-PZ2RIQ5K.js`) asks with `BossInfo` (950) when the **Thông tin BOSS** tab opens and emits `activity:data { kind: "boss", data }`, where `data` is `{ next, secs, rows }` and each row is `{ id, name, level, model, map, sceneId, x, y, percent, killer, killerId, killerOnline, des, skill }`. A row's map cell travels with `travel:to { sceneId, tx, ty }`. `percent` 0 shows **(Chưa hiện)**. The same plugin's `List` (951) reply carries each activity's `done/max` count, NPC, scene, and coordinates. (Static, live build `0df63b6751ac`.)
- **Choosing a boss.** On each channel it fetches the list, then goes for the ticked boss with the most HP that hasn't died this round; with none alive, the first ticked boss in list order. If its boss reads 0% while another is alive, it switches. It leaves for the next boss when the boss dies to someone else, when 5 or more players stand within 15 tiles, when it can't arrive within 90 s, or when the boss hasn't appeared some seconds after its spawn time. (Static.)
- **Rounds and channels.** Rounds are at 08:30, 12:30, 17:30, and 23:30 by the server clock. It tries channels 1 to 8 in turn, giving up on a channel it can't switch to within 4 minutes (`bossLineStep`), then walks back to its training spot and channel and restarts training. It reaches the map with the VIP teleport. (Static.)
- **Fighting and looting.** It sets the training spot to the boss's position with at least a 15-tile range and lets its trainer fight. After the kill it loots until nothing new has dropped for 1.2 s, at most 20 s. Bosses of level 120 and above get a jump-in, one-hit approach and a second round on the corpse. A death is revived up to 3 times. (Static.)

### Sóc Báu

`socTick` (line 47890). Sóc Báu appears in Tương Dương (20002) from 13:00 to 13:30 and from 19:00 to 19:30, Vietnam time, one per channel. The bot starts 2 minutes early, stops every other task, and visits channels 1 to 8 starting from its own: in each it waits 1.5 s after arriving, looks up to 4 s for a monster named **Sóc Báu**, fights it for at most 150 s, loots for 1.5 to 20 s, and moves on. A channel it can't switch to in 30 s is skipped. At the end of the window it returns to its home channel and marks the slot done for the day. The H5 client's own Trợ Chiến hunts "Sóc báu, Boss, giặc Mông Cổ, Tứ linh thú" too ([official automation](official-automation.md)). (Static.)

### Training support

- **Rotating spots.** With a list of spots, the trainer moves to the next one when fewer than 2 living monsters stand within the training range for a set number of seconds (`spotsHopCheck`, line 14388), then settles 1 s and targets the nearest monster. (Static.)
- **Repair.** When any worn equipment (`kind` 2) has durability 0, it uses a return charm to Tương Dương, walks to NPC 1638 (default tile 39, 92), and sends repair-all every 1.5 s until nothing is broken, then goes back to its spot (`goToXiangyangRepairNpc`, line 35414). (Static.)
- **Potions.** A list of `name: quantity` lines (default `Ninh Hoàn: 2000`) is bought from NPC 1639 whenever any listed potion runs out (`runNpcDrugRestockStep`, line 55202). (Static.)
- **Võ Lâm Lệnh (Tuần).** Without the weekly VIP teleport, it uses a **Võ Lâm Lệnh (Tuần)** from the bag, up to 3 times 5 s apart, and walks if that fails, trying again after 10 minutes (`handleWeeklyVoLamLenh`, line 37254). The H5 client names the item in `chunk-S6PWPGG3.js`. (Static.)

### Phó bản

- **Maps** (line 62031): Liên Trảm 20032; Thiên Quan 20038 to 20050; Doanh Trại 20060 to 20069 alternating with 20110 to 20119, 20 floors; Phu Tử Trận 20175; Mê Cung 20033 and 20177 to 20191; Vạn Thú Trận 20195; Tàng Kinh Các 20231 to 20240; phó bản 70 at 20194. These agree with [our maps](pho-ban.md) where we have them. (Static.)
- **Phu Tử Trận (level 30)** (`PhoBan_30`, line 27165). On entering 20175 it puts away the fighting mount and turns off ám khí and the bow. It walks to NPC 1738 at (12, 14) and reads that NPC's hint, "gợi ý lượt này", as a list of monster names: the order to kill them in. It walks to the monster area at (36, 25) and kills one monster per name in that order, nearest first, patrolling 8 waypoints when none is in sight, then returns to the NPC for the next wave's order. It attacks with one single-target skill per sect. For the boss **Khôi Khôi** (the hint says "khôi"), it mounts and brings the fighting mount back out. (Static.)
- **Vạn Thú, Tàng Kinh Các, phó bản 70.** Vạn Thú stands at (54, 54) and kills whatever appears, leaving after 4 minutes without a monster. Tàng Kinh Các stands at (53, 43), or (58, 44) on floors 9 and 10, kills the nearest monster within 25 tiles, and takes the next floor's gate once it opens. Phó bản 70 visits 4 points, moving on after 60 s without a monster. These levels are not in the bot's run queue, so this code may be old. (Static.)
- **Turns.** It reads each phó bản's turns left from the Hoạt động tab and skips one for the day after 3 "chưa mở" refusals. (Static.)

### Ground pickup

Static comparison of the Shiba sample above and H5 build `0df63b6751ac`; no game account or live throughput measurement was used.

| Behavior | ShibaAutoMKH | Auto MCT |
| --- | --- | --- |
| Drop selection | The dungeon bag routine (`findNearestPickupBag`, `Main.as` near 55563) picks the nearest bag by Manhattan distance in all-items mode. In list mode, earlier matching entries win before distance. | `pickDrop` in `extension/game/combat-page.mjs` filters by category and equipment settings, then chooses the nearest eligible drop by Chebyshev distance. It uses the whole map in dungeon mode, or the training radius plus 5 tiles in the field. |
| Walk and pickup | `tryPickupNearestBag` walks onto the tile, waits until the character is no longer walking, and can retry the same bag as often as every 200 ms. After 6 s standing on a stuck bag it temporarily skips it for 10 s. It has a 100 ms dungeon pickup timer as well as calls from the dungeon routine. | `game.items.ground.goPick(id)` uses H5's own walk and exact-tile pickup, including its 1 s same-ID guard and ownership wait. Auto MCT tracks one drop at a time, can start the next eligible pickup as soon as the tracked drop disappears, backs off for 1.5 s if it is still present when the attempt ends, and caps sent-but-refused attempts at three. Drop removal alone is not proof of receipt. |
| Combat and money floors | `PhoBan_25` (near 24809) has special cases for `20062` and `20067`: it syncs native Tự Đánh to its configured toggle and enables money pickup if off, writing range 50 in that branch. Its general bag logic still runs; the floor transition waits for the open gate, no visible mobs or wanted bags, and a 2 s quiet period. | Floors 5 and 15 use custom combat too, one kill then its drops, with đồng always picked up. Elsewhere, custom combat and pickup share a loop: one-shot mode uses openings between attacks, while normal mode can start a pickup before selecting an attack. |

**Pickup pacing change:** Removed the extra 300 ms pause after H5 removes the tracked drop. One pickup remains in flight at a time, with H5's same-ID and ownership checks and the existing backoff after a timeout. H5 associates its ownership-denied notice with the last sent drop ID, so avoid pipelining unconfirmed pickups. The faster handoff is fixture-tested; live throughput has not been measured.

### Liên Đấu

The two match maps are Vân Đài (20215, flags) and Thập Tự (20222). Inside a match it can capture flags, pick up Thần Phù, kill a Sóc Báu, or fight the boss at (60, 30), as the player chooses, and it revives in place, never with Về thành. After the result it asks to leave up to 8 times. It waits up to 4 minutes for the team and 15 minutes in the queue. (Static.)

### Ăn cưới

Feasts run at 20:00 on Thursday and Saturday, Vietnam time. It lists the feasts, picks one on the chosen channel, walks to each table, pays the table's minimum lì xì in đồng (capped at 50,000,000), and eats. It stops for the day when EXP hasn't risen after 12 tables in a row, and after 150 tables. (Static.)

### Other activities

- **Gift codes:** walks to the Sứ giả hoạt động, opens the exchange panel, and redeems each saved code once, marking it bad when the server doesn't answer. (Static.)
- **Túi Phúc:** opens Túi Phúc (item 7004) from the bag until a wanted prize comes out. Only accounts on the licence list may use it. (Static.)
- **A new character:** the newbie quests until it has 3 skills, then training at (53, 140) to level 15, then Liên Trảm; main-line quests until a set level; side quests from level 14; and opening level gift bags and chests, learning skill books, and wearing better gear as they arrive. (Static.)
- **Moving property:** trade between accounts (a sender gives a listed set of items and đồng, keeping 100,000 by default, to a named receiver), a stall with prices in đồng or TPoint, selling antiques at NPC 1638, storing items at the Tương Dương warehouse NPC, and deleting listed items. (Static.)

## Side-by-side with our code

| Area | ShibaAutoMKH | Auto MCT |
| --- | --- | --- |
| Client | The old Flash client in Adobe AIR, loaded inside the bot | The game's own H5 client, in Chrome or Electron |
| Acting | Writes game packets through the client's network manager | The client's own functions; no packets of our own |
| Logins | Logs in and picks the character | Leaves login to the game |
| Prompts | Answers by packet, without the client's dialogs | Only the exact prompts in `AGENTS.md`, each pressed once |
| Spending | Repairs, potions, lì xì, trades, stall, antique sales, Túi Phúc | Only the spending `AGENTS.md` allows |
| Breadth | Boss thế giới, Sóc Báu, Phu Tử Trận, spot rotation, repair and potions, gift codes, new characters, and more | Tự Đánh, Nhiệm vụ, Phó bản, Hàng ngày, Vận tiêu, Thích Khách, Liên Đấu, gifts |

## What we take from it

Its game knowledge: the world boss rules and their H5 data, the Sóc Báu window and channel sweep, spot rotation, Phu Tử Trận's kill order, the phó bản maps, and the Liên Đấu objectives. Not its mechanisms: no packets of our own, no login automation, no answering dialogs by packet. Repair, potions, Võ Lâm Lệnh (Tuần), Túi Phúc, and every activity that spends đồng or moves items each need the user's approval and a rule in `AGENTS.md` before they are built.

**What we built:** Phu Tử Trận in the Phó bản queue, and Sửa đồ, Mua thuốc, Đổi chỗ luyện, Săn Boss thế giới, and Săn Sóc Báu as training outings in Tự Đánh, each fixture-tested and awaiting a live check. See the [roadmap](../roadmap.md#training-outings-and-phu-tử-trận).
