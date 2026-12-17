# Official automation findings

The publisher ships its own automation in a Windows launcher, and the live H5 client has a background mode that the launcher appears to drive. Both shaped the [desktop app plan](../architecture.md#desktop-app). Everything here is static evidence unless a row says otherwise. None of it shows what the publisher allows third-party tools to do.

## What we found

| Evidence | Result | Limit |
| --- | --- | --- |
| Static read of `VLCM-Launcher.exe` (8.8 MB, downloaded by the user from the official site, 2026-12-16) | A Go program that shows the game in WebView2, the Chromium engine that ships with Microsoft Edge (`github.com/jchv/go-webview2`). It updates itself from `cdn-mct.tepaylink.vn/launcher/latest.json`, opens one tab per account (`Tài khoản %d`), and has a built-in auto panel, **Bảng Auto** (`autopanel/index.html`). The auto reaches into the game page with WebView2's `ExecuteScript`. It can run an account in the background (`Cho chạy ngầm`, `Đóng cửa sổ: auto chạy tiếp ngầm`), alongside hand play (`Đang chơi tay + Auto`), and log back in after a disconnect, which requires ticking the game's **Lưu mật khẩu** at login. | Strings only. The launcher was not run, so its behaviour, resource use, and how it stores the saved password weren't observed. Windows only; there is no macOS build. |
| Same launcher, the auto panel's tiers | **Free:** `treo đánh quái 3 giờ / ngày, 1 tài khoản`. Training hops to a neighbouring spot after 60 seconds without monsters and heals and loots by the character's in-game **Treo máy** settings. **Premium**, shared with the in-game Trợ Chiến package, adds daily activities (Thu Lộc, Phó bản, Vận tiêu cá nhân, nhiệm vụ vòng ngày / tuần, Săn lùng, Bế Quan), several accounts at once, reconnecting, and no time limit. | From embedded UI text. The user has used Premium and found it too limited for their own play, which is why Auto MCT builds its own routines. |
| Static trace of the main loop, live build `0d9fd47ae15f` (2026-12-16) | The game updates and draws from one `requestAnimationFrame` loop. A 250 ms `setInterval` backs it up: when no frame has run for 300 ms, it advances game logic without drawing. So a hidden page, where Chrome pauses animation frames, keeps playing at timer speed. A background flag (`bg`) caps drawing at 0.5 frames per second, advances logic once a second, and marks the socket as hidden. A `message` listener turns it on and off after an origin check, in code that also reports drops and connection state with launcher-style names (`noiDung`, `ketNoi`, `phamChat`). | Static only. The flag hasn't been triggered or measured, and we haven't checked which origins the listener accepts. |
| User-run hidden-tab check in Chrome (2026-12-16) | Tự Đánh ran with the game tab visible (+13.28% EXP/h over 2:03), hidden behind another tab with the panel open (EXP not captured), and minimized (+8.96% EXP/h over 2:19). | Inconclusive. The runs were shorter than the 5 minutes after which Chrome can slow hidden timers to once a minute, and two-minute EXP rates swing with spawns. |

## How it changed the plan

1. **"Chrome is slow" is mostly the game.** The publisher's own app uses the same Chromium engine. On a weak computer, drawing the scene costs the most, so the lever is drawing less, not a different engine.
2. **The game already expects to run hidden.** Its timer fallback keeps logic going without drawing. What holds it back in Chrome is that Chrome slows hidden timers and can unload hidden tabs. A desktop app that owns the engine can turn both off.
3. **Our edge is our own logic.** The official auto covers common routines with fixed settings. Auto MCT keeps routines the user designs, such as players-only PK, airborne fights, Return to spot, and opt-in skill upgrades, and adds macOS.

## Desktop app go/no-go runs

User-run live evidence from the [go/no-go procedure](../development.md#gono-go-run), one row per run. Isolated fixture runs of the app don't belong here.

| Date | Machine and app commit | Accounts and spots | Duration | Total memory (start, peak, end) | EXP rate, visible vs hidden | Stalls, disconnects, unloads | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |

No runs recorded yet.

Before any go/no-go run, the user reported (2026-12-17) that in the app two accounts logged in separately, trained with Tự Đánh at the same time, and were still logged in after quitting and reopening the app. Memory, duration, and hidden-account EXP rates weren't recorded.
