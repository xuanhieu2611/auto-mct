# Phó bản findings

Phó bản are private dungeon copies: a party gets its own copy of a map, with a time limit and a daily entry count. This page covers what the [Phó bản routine](../../extension/README.md#clear-a-phó-bản) relies on, and how sure we are of each part.

## Liên Trảm (level 15)

| Evidence | Finding | Status |
| --- | --- | --- |
| User-run **Check map** (2026-12-15), at (29, 100) 14 seconds in, on difficulty Sơ | **Lính Liên Trảm** is `mobType 0` (22 alive, 3 dead, farthest 62 tiles). **Quan Liên Trảm** is `mobType 3`, not 2 (1 alive, 50 tiles away), so the routine finds bosses by name. One boss is already up at the start. The HUD reads `BOSS: 1/8 Đã hạ: 10/1208`, and "Sau khi đánh hết tất cả quái xem như vượt ải thành công", so killing every monster clears the stage. The routine's count read `Quái 8/1200 · Boss 0/8` at about the same moment. | Live, one reading. |
| User screenshot (2026-12-15), during a run | The panel showed `Quái 4/1200` while fighting, far below the game's count. The routine was counting only kills it saw happen. | Live. Led to reading the HUD. |
| User report (2026-12-15), during a run | A killed Quan Liên Trảm stays on the map for about 10 seconds, with a countdown over its head, before it disappears. This fits the server's `Body` packet, which sets how long a corpse stays (`corpseMs`). The routine already skips dead monsters, so it doesn't attack the body. | Live, user-observed. Whether the next boss appears only after the body is gone is unknown. |
| User-run **Check map** (2026-12-15), during the countdown after a boss kill | `Quan Liên Trảm · mobType 3 · HP 0/7609885 · not dead · attackable`, 2 tiles away. The HUD read `BOSS: 3/8 Đã hạ: 1202/1208` and "BOSS thứ 3 sắp xuất hiện", so `Đã hạ` already counted that boss. The user reports that skills still land on it and drop more items. | Live, one reading. The routine now keeps hitting a boss at 0 HP for up to 30 seconds. |
| User screenshot (2026-12-15), the walk out | After the last boss (HUD `BOSS: 8/8 Đã hạ: 1208/1208`), auto-travel reached the gate at (133, 17). The server showed a dialog **Đồng ý rời khỏi bản đồ?** with **Xác nhận** and **Hủy bỏ**, and auto-travel stopped with "Không qua được điểm truyền tống, đã dừng tự tìm đường" (its `timeout` reason). The user approved confirming it. | Live. Confirming it hasn't been run yet. |
| Readable client, build `0d9fd47ae15f`, dialogs | The server's confirm packet carries two ids and the text. The client shows it with its shared alert builder (`pb-alert`), whose Xác nhận button sends the ids back and Hủy bỏ sends nothing. Standing still near a gate, the client sends one portal request, which is what brings the prompt. | Static. The leave page clicks the dialog's own Xác nhận button rather than sending the packet. |
| Readable client, build `0d9fd47ae15f`, combat | The server reports each hit with the target's remaining HP and a fatal flag on the killing hit. On that flag the client sets HP to 0, marks the actor dead, and emits `combat:death`. There is no earlier death signal. `game.canAttack` refuses a dead actor, and the routine also skips a monster below 1 HP. | Static. |
| Readable client, build `0d9fd47ae15f` | The HUD comes from the server's dungeon state packet: `round`, `rounds`, `killed`, and `total`. One line shows `BOSS: round/rounds` (the label is `BOSS` when the dungeon's boss flag is set, otherwise `Tầng` or `Lượt`), then `Đã hạ: killed/total`, separated by spaces. The line appears only once `round` or `total` is above 0. `round` is the current wave, not a kill count. A dead actor's body stays for `corpseMs` from the server, or 3 seconds by default, when it is removed at all. | Static. The routine reads the visible `.pb-hud-line` text. |
| User report (2026-12-15) | One map with 1,208 monsters: 1,200 normal ones, plus 8 bosses (Tinh Anh) at the center. The next boss appears after the previous one dies. Clear the normal monsters, then the bosses, then leave through the exit to get the reward. | Not yet checked with **Check map** or a supervised run. |
| VLCM-Offline client data, commit `c1f3828` | Scene `20032` **Khu Liên Trảm** (`lianzhan`) is 160×120 tiles, marked `isFuben`, and allows jumping, riding, and PvP. Its one gate, at (133, 17), leads to Tương Dương (`20002`). The only reference spawn point is **Quan Liên Trảm** (`monsterId 6001`) at (79, 54), near the center. | Static. |
| Same data, `monster-models.json` | **Lính Liên Trảm** (`7001` and up, HP from 500) are the normal monsters. **Quan Liên Trảm** (`6001` and up, about 440 tiers, HP from 44,100 to 22.7 million) is the boss. The tiers suggest the dungeon scales with level or difficulty. | Static. Which tier live uses is unknown. |
| Same data, item `1207` **Phó Bản Lệnh** | "Phó Bản Liên Trảm có 8 BOSS với vô số kinh nghiệm. Tìm [NPC Phó Bản-Vương Tô Quần] ở Tương Dương để sử dụng. (Chỉ sử dụng cho Phó Bản - Sơ Cấp)". This agrees with the 8 bosses, and names a different entry NPC from the Truyền Tống dungeon list. | Static. The entry menu hasn't been read. |
| Readable client, build `7c1bebf98598` | The dungeon HUD (`.pb-hud`) can show `BOSS: n/N` and `Đã hạ: killed/total`, as well as the goal and time. Every tenth kill in a liên trảm streak can kill any monster instantly ("Liên trảm thứ 10 mỗi đợt có thể tiêu diệt nhanh một quái bất kỳ"). | Static. The routine doesn't use the streak. |
| VLCM-Offline server | It does not implement Liên Trảm, and its other dungeons' level gates, daily counts, and rewards are local inventions. It shows monsters within about 64–95 tiles (32-tile cells, radius 2), which from the middle covers most of a 160×120 map. | Not evidence for live rules or visibility. |
| Readable client, `travel:to` | Given only a `sceneId`, auto-travel walks to that map through its portals and reports the trip with tile `-1`. The world map's gate rows do the same. The routine leaves this way. | Static. Not yet run live from a dungeon. |

## Still to check live

Run **Phó bản → Check map** once inside Liên Trảm, and again while a boss is up. Then record:

1. How many monsters the client shows at once, over a whole run. The first reading saw them out to 62 tiles.
2. Whether the panel's count now follows the HUD's `Đã hạ` through a run, and whether `BOSS` moves to the next wave when a boss dies or when the next one appears.
3. Whether the boss phase keeps hitting a boss at 0 HP until it goes, and whether the boss is ever marked dead or simply removed.
4. Whether confirming the leave prompt lands in Tương Dương, and whether leaving grants the reward.
5. Whether **Nhặt đồ** pickups go through in the dungeon, and how much they slow clearing.
6. Whether one shot kills a Lính Liên Trảm at your level, and how much faster one-shot clearing is than the earlier every-skill run. The user reported the every-skill run as slow.
7. The entry NPC and its menu (free entries and Phó Bản Lệnh), before entering is automated.

The client's built-in **Trợ Chiến** panel has its own **Phó bản** tab ("Tự vượt các phó bản"), in Miễn phí, Premium, and VIP tiers. Whether the live client offers it, and which dungeons it covers, is unknown.
