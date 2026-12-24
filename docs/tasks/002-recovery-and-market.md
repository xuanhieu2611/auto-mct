# Task 002: Recovery and market buying

**Status:** Phase 1 is built and fixture-tested, not yet tried in the live game. The page reload isn't built: until live check 4 passes, a stuck routine is stopped and resumed once without one. Phase 2 is built and fixture-tested, not yet tried in the live game. The user chose recovery and market buying on 2026-12-23 and parked selling and deleting. The rules for both are in `AGENTS.md`.

## Goal

Accounts left running for hours should survive a dropped connection or a stuck walk. The player can also have listed items bought from other players' stalls within fixed limits.

**Out of scope:** selling and deleting (parked, see the end), trading between accounts, setting up our own stall, buying from the TPoint mall, and logging in on the player's behalf.

## Evidence

Static only. Nothing here was run against the live game. H5 line numbers are in a decoded copy of live build `7a6506502d9a` (2026-12-23); Vua Auto's are in `TGameLoader.as` (see [its findings](../findings/vlcm-master.md)).

| Question | Finding | Source |
| --- | --- | --- |
| Does H5 reconnect by itself? | Yes. After the socket closes it retries at about 0, 1.5, 3, 6, 10, and 15 s, then every 15 s, then every 30 s, and gives up after 30 minutes. It re-enters with the same token and character. The bus carries `net:relog` with `retry`, `back`, `stop`, or `giveup`, and `self:info` marks being back in. | `chunk-3KV2P53I.js`, `main.js` 81405, 82585 |
| When does it not? | After `kick`, such as the account being used elsewhere or a new client build. It then shows a notice (`.conn-lost`, `.conn-kick`, or `.conn`), and in some cases a reload button. | `main.js` 81380-81450 |
| Is a silent dead link noticed? | Only on a visible page: its 12 s no-data check returns early when the page is hidden, which our background accounts are. | `chunk-3KV2P53I.js`, `tick` |
| Does a page reload return to the game? | The login code has a `resume(token, channel)` path. Whether it runs on this site is unknown. | `chunk-SETC4FBI.js` 3436 |
| How does the shop sell? | `items.store.sell(slot, count)` sends the open shop's NPC, item, count, and slot. The UI first refuses items without the sellable flag and gear holding gems, Chiến Hồn, or Xá Lợi. `shopDone` answers with `op` 2, item, count, and đồng. Bound items sell for half. | `main.js` 7531, `chunk-P753QPJK.js` |
| How does it destroy? | `items.store.destroy(slot)` destroys the whole stack. The UI has the same gear refusals, and refuses a slot moved in the last 2.5 s. | `chunk-LVUWKNZY.js` 589 |
| How do player stalls work? | `game.stall`: search by item name, open a stall, buy one lot. A lot is sold whole and can cost đồng, TPoint, or both. The buy message names the owner, slot, lot, item, both prices, and count, so the server can refuse a changed lot. The client spaces searches 520 ms and stall views 320 ms apart. | `main.js` 46601-46850, `chunk-QTHFQZM5.js` |
| What do others do? | Vua Auto reloads after repeated failed gates, or 30 s still in flight. It sells by color and stars, keeps chosen potions, pauses deleting while a mission needs items, and stops buying when a purchase isn't confirmed. The game's own Trợ Chiến sells low-quality gear when 3 slots are left, with a keep list. | `TGameLoader.as` 177766, 182129, 67100, 164240, 66269; `chunk-NYTZLXAY.js` 95 |

**Main consequence:** our routines stop as soon as the socket closes, although the client is often back within seconds. Waiting for it fixes the common case without any login work.

**Unresolved:** the client's text calls quality 2 Lục and 3 Lam, but some of its color codes and Vua Auto's labels have them the other way round. Quality 1 (white) is the only one all agree on.

## Phase 1: Recovery

1. **Connection state.** A small page watcher reports `online`, `reconnecting`, `needs-login`, or `kicked` with the game's reason. For a hidden page it also reports a socket open but silent for 30 s. It only reads.
2. **Show it.** The tab strip marks **Đang kết nối lại** or **Cần đăng nhập**, and the app sends one desktop notification per incident. The extension shows it in the panel.
3. **Resume.** As the user asked, the account goes back to what it was doing. The session host keeps the running routine, its settings, and its place. Once the same character on the same server is back, and its map, bag, and tasks have loaded, it starts that routine again:
   - Tự Đánh returns to the spot it was training at, then trains.
   - Phó bản continues the current stage if still inside, else its queue from the entry it was on, under the usual entry checks.
   - Hàng ngày continues at the step it was on, reading turns and tasks from the game.
   - Tự PK and Liên Đấu 3vs3 start again with the same settings. Liên Đấu 3vs3 already handles starting in a team, a queue, or a match.
4. **When not to resume.** The player pressed Stop; an action that spends or moves property was unconfirmed at the drop; the character differs; the account was used elsewhere; or three resumes in a row each lasted under a minute.
5. **Blocked walk.** A walk or flight we asked for whose position hasn't changed for 30 s, or that the game ends as unable to continue. Route again right away, at most twice, then notify once and try every 5 minutes.
6. **Stuck.** A routine is running and connected but has made no progress for a full hour. Moving around isn't progress. Reload that account's game page once and resume, app only, also inside a phó bản, never with an unconfirmed action. After another hour without progress, stop and notify. Build the reload only if a supervised test shows that it returns to the character by itself.

| Routine | Progress |
| --- | --- |
| Tự Đánh | A monster killed or EXP gained |
| Phó bản | A monster killed, a new stage, or a dungeon finished |
| Hàng ngày | A step or objective moves forward, including a kill, item, or hand-in |
| Tự PK | A hit on a player, or a kill |
| Liên Đấu 3vs3 | A match starts or ends |

The hour is paused during normal waits (a 3vs3 queue, a boss timer, a question for the player) and while the connection is lost. A clear refusal (level too low, no path, a cost) isn't stuck: the routine stops and says why.

A panel crash still stops everything, as today. Resuming has no switch: it is how every routine behaves, and Stop ends it, including while reconnecting.

## Phase 2: Market buying (**Mua ở gian hàng**)

As built, on its own tab, **Gian hàng**:

- The player lists items by their exact name in the game, each with a currency (đồng or TPoint), a highest price per piece, and a count to have in the bag. The first pass that finds one item under that name remembers its ID, and only that ID is bought. A name with several IDs is shown, not bought.
- **Tự mua** is off by default: a pass then only shows the three cheapest offers per item. With it on, each currency in use needs a daily cap and a balance to keep.
- **Cheapest first**, as the user asked. A pass collects every matching lot of an item, up to 20 pages of 10 stalls, then buys from the lowest price per piece up. A lot is sold whole, so one over the count still wanted or over a limit is passed over for the next. Đồng and TPoint can't be compared, so each item is bought in one currency.
- Left out: gear, since two pieces with one name aren't worth the same; bound, timed, or worked-on items; and lots that ask for both currencies.
- Searching uses the client's own search action. Reading a stall sends the client's own `C.StallView` (2123) without its window, no faster than the client's 320 ms, so nothing flashes on the player's screen. Buying opens the window and presses its own **Mua**, then closes it.
- The purchase rules, its confirmation, and when it stops are in `AGENTS.md`. The day's spending is kept per character, saved before the press, and given back only when the press never happened.
- It runs beside Tự Đánh, Tự PK, and Phó bản, and waits during Nhiệm vụ, Vận tiêu, Thích Khách, Liên Đấu 3vs3, Nhận quà, and trips, which confirm by the same bag and balances. It also waits while the player has a stall window open.
- A pass that fails, such as during a reconnect, is tried again after 30 seconds. A purchase cut off by one ends the run. It doesn't start by itself after the app restarts.

## Where it goes

| Piece | Place |
| --- | --- |
| Connection watcher and stall page code | `extension/game/`: `connection-page.mjs`, `stall-page.mjs` |
| Resume and buy decisions | `extension/routines/`: `recovery.mjs`, `market.mjs` |
| Resume and market sessions | `extension/runner/`: `recovery-session.mjs`, `connection.mjs`, `spend-ledger.mjs`, `walk-retry.mjs`, and `market-session.mjs`, built in `account-sessions.mjs` |
| Tab marks, notifications, reload | `app/` |
| Labels | `docs/vocabulary.md` first |

## Live checks needed

**Postponed by the user on 2026-12-23. None has been run.** Don't release Phase 1 as live-tested, and don't build the page reload, before the recovery checks are done.

Each needs the user, on a character with little to lose. Quit any older copy of the app first: only one runs at a time, and one started before these changes still runs the old code. Wi-Fi off disconnects every account in the app.

Recovery:

1. **Short drop.** Start Tự Đánh at a normal spot, then turn Wi-Fi off for 20 s and on again. Expect a yellow dot (**Đang kết nối lại**), the waiting line with **Dừng** in the panel, then a walk back to the spot and training with the same settings.
2. **Longer drop, hidden.** The same for 3 minutes with another account's tab showing. Expect the hidden account to resume too.
3. **Dừng while waiting.** Drop the connection, press **Dừng** on the waiting line, and reconnect. Expect nothing to start.
4. **Reload.** Stop everything and reload the game page. Note whether it returns to the character or to login. Only if it returns to the character, build the reload and pass it to `createRecoverySession` as `reload`.
5. **Later, when there is a chance:** a drop inside a phó bản, during Hàng ngày, and in a Liên Đấu 3vs3 match.

Market buying:

6. **Look only.** With **Tự mua** off, list one common item and start, once in town and once at a training spot with Tự Đánh running. Expect prices that match the game's own Mua hàng window, and Tự Đánh undisturbed. This shows whether stalls answer away from town.
7. **Buy one.** With **Tự mua** on, list one cheap item in đồng with a count one lot above what the bag has and a small daily cap. Expect one purchase, confirmed. Then the same in TPoint: note whether the locked or unlocked balance falls. The app counts only unlocked TPoint as available until this is known.

## Done when

- Fixture tests cover each stop condition, an unconfirmed result, a changed item or price, Stop, and a reconnect in the middle of a purchase.
- `npm run check` and `npm test` pass.
- The live checks for that phase are recorded in the findings. Each phase ships separately, in order.

## Decisions

Answered by the user on 2026-12-23:

- Resume every routine where it was after a reconnect.
- Buy by itself within the player's limits, cheapest first.
- Both đồng and TPoint are allowed, each with a cap the player must set.
- Blocked walk after 30 s, stuck after an hour without progress, then one page reload, also inside a phó bản, if live check 4 passes.

## Parked: selling and deleting

Not planned for now. Kept so the research isn't repeated.

### Bag rules and selling (**Bán đồ**)

**Shared bag rules.** One pure module, used by selling and deleting, decides whether an item may go. It always protects:

- equipped items, and anything on the player's **Luôn giữ** list
- bound items, timed items, and gear with stars, gems, Chiến Hồn, or Xá Lợi
- anything a current mission needs, and every item our routines use: Hoa Hồng, Thưởng Phạt Lệnh, Thích Khách Mật Lệnh, Đá Mài, Kinh Nghiệm Đơn, Phó Bản Lệnh, and listed potions
- any item with an unknown definition, quality, or field

**Selling.** A training outing, and a step at the end of Hàng ngày. It runs when free slots reach the player's number (default 3), or while already in town for **Sửa đồ** or **Mua thuốc**.

- First version: white, unbound equipment with none of the protected features. Higher qualities and other items come later, by exact name.
- Uses the shop of NPC 1639 in Tương Dương, which Mua thuốc already opens.
- The first run only lists what it would sell, and the player approves that list. Changing the rules asks again.
- One stack at a time. Re-read the slot just before each sale. Confirm by `shopDone`, the slot emptying, and the exact đồng gained. Anything else stops selling, with no retry.

### Deleting (**Hủy đồ**)

- Only items the player added by exact ID to **Danh sách hủy**, picked from the bag. No rule by color or type.
- Only when free slots reach the player's number, and selling hasn't freed enough. An item the shop buys is sold, not destroyed.
- The shared protections win over the list. It pauses while a mission is running.
- One stack at a time, at most 10 per run. Confirm that the slot emptied and that no other item count changed. Never retry.
- Each destroyed item goes to Nhật ký with its name and count.
