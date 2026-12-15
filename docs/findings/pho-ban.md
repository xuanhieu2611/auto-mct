# Phó bản findings

Phó bản are private dungeon copies: a party gets its own copy of a map, with a time limit and a daily entry count. This page covers what the [Phó bản routine](../../extension/README.md#clear-a-phó-bản) relies on, and how sure we are of each part.

## Liên Trảm (level 15)

| Evidence | Finding | Status |
| --- | --- | --- |
| User report (2026-12-15) | One map with 1,208 monsters: 1,200 normal ones, plus 8 bosses (Tinh Anh) at the center. The next boss appears after the previous one dies. Clear the normal monsters, then the bosses, then leave through the exit to get the reward. | Not yet checked with **Check map** or a supervised run. |
| VLCM-Offline client data, commit `c1f3828` | Scene `20032` **Khu Liên Trảm** (`lianzhan`) is 160×120 tiles, marked `isFuben`, and allows jumping, riding, and PvP. Its one gate, at (133, 17), leads to Tương Dương (`20002`). The only reference spawn point is **Quan Liên Trảm** (`monsterId 6001`) at (79, 54), near the center. | Static. |
| Same data, `monster-models.json` | **Lính Liên Trảm** (`7001` and up, HP from 500) are the normal monsters. **Quan Liên Trảm** (`6001` and up, about 440 tiers, HP from 44,100 to 22.7 million) is the boss. The tiers suggest the dungeon scales with level or difficulty. | Static. Which tier live uses is unknown. |
| Same data, item `1207` **Phó Bản Lệnh** | "Phó Bản Liên Trảm có 8 BOSS với vô số kinh nghiệm. Tìm [NPC Phó Bản-Vương Tô Quần] ở Tương Dương để sử dụng. (Chỉ sử dụng cho Phó Bản - Sơ Cấp)". This agrees with the 8 bosses, and names a different entry NPC from the Truyền Tống dungeon list. | Static. The entry menu hasn't been read. |
| Readable client, build `7c1bebf98598` | The dungeon HUD (`.pb-hud`) can show `BOSS: n/N` and `Đã hạ: killed/total`, as well as the goal and time. Every tenth kill in a liên trảm streak can kill any monster instantly ("Liên trảm thứ 10 mỗi đợt có thể tiêu diệt nhanh một quái bất kỳ"). | Static. The routine doesn't read the HUD or use the streak yet. |
| VLCM-Offline server | It does not implement Liên Trảm, and its other dungeons' level gates, daily counts, and rewards are local inventions. It shows monsters within about 64–95 tiles (32-tile cells, radius 2), which from the middle covers most of a 160×120 map. | Not evidence for live rules or visibility. |
| Readable client, `travel:to` | Given only a `sceneId`, auto-travel walks to that map through its portals and reports the trip with tile `-1`. The world map's gate rows do the same. The routine leaves this way. | Static. Not yet run live from a dungeon. |

## Still to check live

Run **Phó bản → Check map** once inside Liên Trảm, and again while a boss is up. Then record:

1. Whether the client marks Quan Liên Trảm as `mobType 2`. The routine also treats any monster named Quan Liên Trảm as a boss.
2. How many monsters the client shows at once, and how far away. Together, these say whether the sweep is needed at all.
3. Whether killed monsters stay in the client's list long enough, as dead, to be counted. The routine counts a kill only when it sees a monster alive and then dead.
4. The HUD lines, so the routine could read `Đã hạ` and `BOSS` directly instead of counting.
5. Whether walking out through the gate grants the reward, or whether the dungeon closes by itself after the last boss.
6. The entry NPC and its menu (free entries and Phó Bản Lệnh), before entering is automated.

The client's built-in **Trợ Chiến** panel has its own **Phó bản** tab ("Tự vượt các phó bản"), in Miễn phí, Premium, and VIP tiers. Whether the live client offers it, and which dungeons it covers, is unknown.
