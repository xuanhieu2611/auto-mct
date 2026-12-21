# How Autonhalam automates the game, compared with Auto MCT

**Sample:** a friend's Windows build in a folder named `vlccmmm`, holding `Autonhalam.exe`, `Autonhalam.dll` (SHA-256 `ace81cf520c2205caa56c07185b9b4c4d6b549080403d45f87da5f6cc867b511`), its WebView2 libraries, and an `accounts.cfg`. It is a .NET 10 WinForms app (`net10.0` with `Microsoft.WindowsDesktop.App`) that hosts the game in WebView2. **Auto MCT baseline:** `1631a83`.

Autonhalam drives the same in-page client as Auto MCT, but covers more of a player's day: daily and weekly missions with Bắt and mount hand-ins, a list of phó bản including Mê Cung, gift claiming, Vận tiêu, Thích Khách, Arena 3v3, a low-graphics setting, and several activities we are skipping. Its combat is slower than ours: it turns on the game's own Tự Đánh (Z) and waits. We bring over its game knowledge and breadth, not its mechanisms. The plan is in the [roadmap](../roadmap.md#daily-chain-and-new-activities).

## What the analysis covers

REA's `inspect-managed-artifact` and `inspect-managed-members` read `Autonhalam.dll` statically: the assembly's metadata, members, and string literals. Nothing was run: not the app, not its scripts, and not a game session. The DLL was not decompiled to C#. `accounts.cfg` was not opened.

The extracted copy lives outside the repo at `~/Downloads/vlccmmm-rea/`: `js/` holds the 92 JavaScript snippets the C# host runs in the game page, one per file, and `js/INDEX.txt` lists them by size with the C# routine that runs each one. `small_by_method.txt` lists the short strings each C# method uses (log text, DevTools calls, settings), `literals.txt` is every string, and `members.json` is REA's full member dump. Script numbers below (`001`, `018`, and so on) are file prefixes in that `js/` folder. No vendor code or binaries are committed here.

**Every claim on this page is static:** present in the extracted strings or members. None proves what the app does at run time, what the game server accepts, or that a path is reached.

## How Autonhalam is wired

- **It injects JavaScript into the game page and calls `window.vlcm.game`, like us.** The C# host runs snippets with WebView2's `ExecuteScriptAsync` (48 references) and `AddScriptToExecuteOnDocumentCreatedAsync` (3), and 56 of the 92 snippets read `window.vlcm`. Each snippet returns a short status string the host logs and acts on. (Static.)
- **It also reaches past the page through the DevTools protocol.** The host calls `CallDevToolsProtocolMethodAsync` (25 references) for `Input.dispatchKeyEvent`, `Input.dispatchMouseEvent`, `Runtime.evaluate`, and `Runtime.queryObjects`. Mouse events come from routines named `ClickViaCdpAsync`, `ClickCdpPixelAsync`, `DispatchGroundMouseClickAsync`, and `SendHardwareClickAsync`. (Static.)
- **It casts with `setTarget` and `skillBar.cast`, like us.** Scripts pick a target with `game.setTarget` and cast with `game.skillBar.cast` on the known skill (`007`, `020`, `038`); Arena 3v3 also calls `game.hitChar` (`004`). (Static.)
- **It fights with the game's Z.** `FarmMonsterTask::PressKeyZAsync`, `EventController::SetZAsync`, `DailyQuestController::TickAsync`, and `InGameTaskExecutor::PressKeyCdpAsync` send `keyDown` and `keyUp` for `KeyZ` through `Input.dispatchKeyEvent`, which toggles the game's built-in Tự Đánh. Scripts also call `game.auto.start` and `game.auto.stop` directly (`023`), or just `stop` (`018`). (Static.)
- **It rewrites the player's saved Tự Đánh settings.** Liên Trảm sets `game.auto.state.cfg.afkRangeCount` to 99 and `isAfkOverComeback` to 0, then saves with `auto.saveQuiet(cfg)` (`022`, `023`); `066` saves the config again on restore, and `079`, `083`, and `090` read or push range tiles into the same config. (Static.)
- **It walks with `moveTo` to gate coordinates.** Scripts read gates from `game.scene.info.trans` (`x`, `y`, `target`, `targetName`, `closed`) and walk with `game.moveTo(x, y)`, for example the Tương Dương gate (`target` 20002, `id` 806) out of Liên Trảm (`023`) and every Mê Cung gate (`018`). (Static.)
- **It travels by clicking the world map, falling back to `tasks.goTo`.** To change map it opens `.wm-open-btn`, picks the **Thế giới** tab (`.wm-tab`), clicks the destination row (`.wm-place-row`, `.wm-row`, `.wm-row-name`), then answers the portal box (`.iu-portal-body`). If the map button isn't available it calls `game.tasks.goTo({sceneId, x, y})` or `goTo({npcId, ...})` (`001`, `002`, `004`). (Static.)
- **It teleports for pay when the Võ Lâm Lệnh buff appears.** In the portal box it presses the paid teleport button `.iu-portal-pay` when the tip (`.iu-portal-tip`) reads "có Võ Lâm Lệnh đến ngay không tốn tpoint", and otherwise presses `.iu-portal-walk` (`001`, `002`, `004`). Thích Khách (`003`) accepts a looser match: any tip saying teleport costs no TPoint or vàng, a button labelled "0 TPoint" or "miễn phí", or the buff (id 80000, icon 5337) being present. It trusts the tip's wording; nothing reads the TPoint balance before or after. (Static.)
- **It never writes the game socket, with one exception.** No script calls `socket.sendGate` or `socket.ws.send` to act. Automatic Xung Mạch finds the client's meridian controller with `Runtime.queryObjects`, by matching an object whose prototype has `confirm`, `setState`, and `onResult` and that carries `cx.send.meridian`, then calls `cx.send.meridian(1, id, luck)` itself (`012`, `061`). The debug windows `IdSpyForm` and `ActionSpyForm` wrap `socket.sendGate`, `socket.ws.send`, `bus.emit`, and every `game` function to log them (`027`, `029`); those wrappers pass calls through and are not part of a routine. (Static.)
- **It stores logins with base64, not encryption.** `Form1::SaveAllAccounts` writes `C:\AutoVLCM_Data\accounts.cfg`, one account per line with `|`-separated fields, and `Form1::Encode64` and `Decode64` use `Convert.ToBase64String` and `FromBase64String`. The login routine (`040`, `054`) fills the saved account name and password into the game's login form. Anyone who can read that file can read the passwords. No password from it is reproduced here. (Static.)

## What the automation does

### Liên Trảm

`023` (and its twin `022`) runs only on map 20032. It **replaces `game.canAttack` and `game.setTarget`** with wrappers that refuse players (`kind` 1) and, among monsters (`kind` 3), allow only the small monster `cfgId` 7053 in the small phase and the boss `cfgId` 6057 in the boss phase; `066` puts the originals back. It reads the HUD (`.pb-hud .pb-hud-line`) as `BOSS: x/8` and `Đã hạ: x/1208`, and moves on to the bosses after 1,200 small kills or when `game.combo.count` reaches a configured streak goal. It turns Z off while it changes phases and on to fight. At the end it walks to the Tương Dương gate and clicks Xác nhận on "Đồng ý rời khỏi bản đồ?" every 800 ms while that prompt shows; before the run is complete it presses Hủy bỏ instead. (Static.)

### Mê Cung

`018` walks the maze without fighting; it stops Z if it is on and clears the target before each walk. (Static.)

- **Floor from the map name.** It normalizes the map name and reads the floor (1 to 16) from "Mê Cung ... N"; "Mê Cung Thần Bí" is the secret room. It waits until `scene.info.id` matches `game.sceneId`, then 500 ms after the key `map:floor:loadSeq` changes, before reading.
- **Gate learning.** Each normal floor must show exactly two open gates in `scene.info.trans` other than the Tương Dương exit. It numbers them 1 and 2 by a "cổng 1/2" label in the gate's name if the game gives one, else left to right by `x`, then `y`. It takes the remembered good gate for the floor, else the preferred one, else the other, skipping gates marked bad. When the next map loads, a higher floor marks that gate good and preferred; a lower or equal floor marks it bad and prefers the other. Both gates bad stops with a message. A walk that hasn't changed the map after 12 s (30 s while still moving) is retried once, then it stops.
- **Secret room.** It leaves by the gate whose `targetName` is a normal Mê Cung floor (1 to 16), at most twice, and doesn't judge the incoming gate until a normal floor loads.
- **Floor 16.** It walks to the gate with `target` 20002 and clicks Xác nhận on "Đồng ý rời khỏi bản đồ?" every 1.5 s while that prompt shows.
- **Death.** It waits for revival ("Chờ hồi sinh") rather than stopping.

### Phó bản entry

`076` (with `049`) clicks the dungeon's row in Truyền Tống's `.pb-list`, presses Vào (`.pb-enter-btn`) if enabled, then **250 ms later clicks any visible button labelled Đồng ý, Xác nhận, Vào ngay, or Tạo đội**, without reading the prompt it belongs to. `016` and `057` read the list and each row's `used/max` count. (Static.)

## From the decoded live client

These come from live build `0df63b6751ac` (the page's `data-build` on 2026-12-20), downloaded and decoded as in [reading the live client](../development.md#reading-the-live-client). They explain things Autonhalam handles or relies on. (Static.)

- **`.jg-panel` is a fixed warning image, not a prompt.** The `jinggao` plugin builds a `.jg-panel` from the `JingGaoJieMie` skin (a background and a `.jg-btn` button) on the first `scene:enter` after the page loads, and only on desktop (it skips pages whose root has `vl-touch`). It shows once per page load. The button's only handler removes the panel; it sends nothing to the server. A routine may close it without it counting as confirming a dialog.
- **`S.PveCombo` drives the Liên trảm streak.** The `pvemore` plugin names packet `Dd.Combo` `S.PveCombo` and reads `count` (u32), `level` (u8), `window` (u32), `remain` (u32), `batch` (u8), and a list of `victims` (u32 IDs). Each packet sets `game.combo` to `{count, level}` (it starts at `{count: 0, level: 0}`), shows `count`, `window`, and `remain` in the streak HUD, and emits `self:combo`. Each victim gets its streak number `count - batch + 1 + i`; every 10th shakes the screen and plays a special effect, the rest float "Liên trảm +1". `window` and `remain` are not kept in `game.combo`.
- **The streak hint is mistranslated.** The original hint "每十连斩中的第十斩可以秒杀任意一只小怪" says the 10th kill of each ten can instantly kill any *small* monster (小怪). The client shows "Liên trảm thứ 10 mỗi đợt có thể tiêu diệt nhanh một quái bất kỳ.", which drops "small" ("quái bất kỳ", any monster). The second line, "（善用本规则，可快速清理变异怪物，获得高倍经验回报）", says to use the rule to clear mutated monsters quickly for high EXP; the client's "(Lợi dụng đặc điểm này để diệt quái biến dị và quái tinh anh)" adds Tinh Anh, which the original doesn't name. What counts as 小怪 on the server is not traced.

## Side-by-side with our code

| Area | Autonhalam | Auto MCT |
| --- | --- | --- |
| Host | .NET 10 WinForms with WebView2; scripts run in the page, plus DevTools key presses, mouse clicks, and heap scans | Chrome extension and Electron share the same routines, injected through the `api` object; no faked input. See [architecture](../architecture.md). |
| Combat | The game's Z, with the player's saved `auto.state.cfg` rewritten; Liên Trảm filters targets by replacing `canAttack` and `setTarget` | Our own 80 ms targeting loop in [`combat-page.mjs`](../../extension/game/combat-page.mjs) chooses targets and casts with `setTarget` and `skillBar.cast`; the game's settings are untouched. |
| Prompts | Re-clicks the leave prompt every 0.8 to 1.5 s; clicks any Đồng ý, Xác nhận, Vào ngay, or Tạo đội after Vào | Only the exact prompts listed in `AGENTS.md`, each pressed once and never retried. |
| Travel | World map clicks, `tasks.goTo` fallback, teleport on the Võ Lâm Lệnh tip | Client walking and NPC teleports at a re-read, approved cost. See the [return runner](../../extension/runner/return-trip.mjs). |
| Disconnects | Searches on-screen text (`025`) | Checks `client.socket.open`. |
| Logins | Saves and fills passwords | Leaves login to the game; never reads or stores a password. |
| Breadth | Missions with Bắt and Nộp ngựa, a phó bản list with Mê Cung, gifts, Vận tiêu, Thích Khách, Arena 3v3, low graphics, Xung Mạch, Ăn cưới, mount training, Đông Quy Vô Tận, events | Missions without Bắt, one phó bản at a time, no daily chain. |

## What we take from it

Its game knowledge: selectors, IDs, rules, and the order of steps for Bắt and Nộp ngựa, the 15-minute round budget, the phó bản list, Mê Cung's gate learning, gift claiming, Vận tiêu, Thích Khách, Arena 3v3, and low graphics. Not its mechanisms: no Z combat, no rewritten game settings, no DevTools input, no replaced `canAttack` or `setTarget`, no heap scans, no blind confirms, no saved passwords. Ăn cưới, automatic Xung Mạch, mount training, and Đông Quy Vô Tận are skipped for now. See the [roadmap](../roadmap.md#daily-chain-and-new-activities).
