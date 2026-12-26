# Development and verification

## Local loop

Use Node.js 22+ and Chrome 116+. From the repository root:

```sh
npm run check
npm test
node --test tests/extension/native-upgrade.test.js
```

`npm run check` verifies the browser manifest entry points and JavaScript syntax. `npm test` discovers both test suites under [`tests/`](../tests/). The GitHub workflow runs the same checks on Node 24. There are no npm dependencies, bundler, or install step.

Load [`extension/`](../extension/) unpacked in Chrome. After a change, reload the extension under `chrome://extensions`, then reopen the panel. Use the built-in demo for UI iteration without a game server. See the [extension guide](../extension/README.md) for live read-only checks.

## Developer view

A source checkout shows the panel's developer view: **Check map** at the bottom of the **Phó bản** tab, and the **Developer** section at the end of **Cài đặt**, with **Preview the user view**, the compatibility check (**Check game tab**), and the simulated skill demo. These controls have a dashed border and English labels, since they are for us. A **Developer** badge sits in the tab bar, and **Preview the user view** hides them to show what players get. The switch is saved per profile or account.

[`extension/build.mjs`](../extension/build.mjs) decides it: `RELEASE` is `false` in the repository, so loading `extension/` unpacked or running the app with `npm start` gives the developer view. The [release workflow](#releasing) runs [`scripts/stamp-release.mjs`](../scripts/stamp-release.mjs) before it zips the extension and before it packages the app, so both shipped files show only the user view.

Everything else is the user view, in Vietnamese, in both builds. Tự Đánh's and Tự PK's **Nhật ký** stay in the user view, and each **Sao chép nhật ký** copies the version, settings, Tự Đánh's metrics, the status, and every note as plain text, so a player can paste it into a bug report.

## Verify behavior in layers

1. **Fixtures:** Test workflow decisions, stale or invalid state, cancellation, duplicate notifications, and outcomes that must not be retried. Prefer sanitized snapshots or a fake adapter over real game traffic in automated tests.
2. **Chrome integration:** Use a separate profile or a localhost fixture to exercise the panel, notification observer, and tab lifecycle. A successful Chrome fixture is not evidence that the publisher's live server accepted the action.
3. **Optional self-hosted testing:** [VLCM-Offline](findings/game-client.md#vlcm-offline) is a separate project. Keep its checkout and test characters outside this repo. The extension can inspect a local instance at `localhost:3100` or `127.0.0.1:3100` with tab access. Its offline gameplay rules and client build differ from live. Don't add its assets to this repository.
4. **Supervised live checks:** Check the publisher's rules and current client build separately. Start with compatibility and state reads before testing any state-changing action. Record the action, expected outcome, observed outcome, and whether the test used live, offline, or fake data. Do not capture credentials, session tokens, or raw account traffic in logs or fixtures.

## Reading the live client

Static questions about the client, such as which fields an actor has or how a rule is checked, are best answered from the live build's own code. It needs no login or game session:

1. Find the build hash in the game page's `main.js` URL, such as `https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js`.
2. Download `main.js` and every `chunk-*.js` it names from the same folder into a scratch directory outside this repo.
3. Decode the string tables with VLCM-Offline's `server/scripts/deobfuscate-client.cjs`. Copy it out of the checkout, install `acorn@8.19.0` and `prettier@3.10.2` beside it, and run `node deobfuscate-client.cjs --src <downloaded> --out <readable>`. It only replaces string-table calls with their strings and reformats; names stay minified.
4. Search the readable copy for known strings, events, or packet names, such as `"team:state"` or `"[Bang hội]"`, and trace from there.

Prefer this over the VLCM-Offline readable copy, which mirrors an older build. Neither shows how the live server behaves. Record what was traced in the [client findings](findings/game-client.md) as static evidence, and don't commit downloaded or decoded client files.

When a question needs the live game, such as server behavior or what the logged-in character sees, ask the user first. With their approval, use the Chrome DevTools AXI skill on their logged-in game tab. Start with read-only checks, stay on the game tab, and don't capture credentials or session tokens.

If a client update breaks an adapter, confirm the new client's state and normal action behavior before changing it. The adapters don't require a build hash. Tests should never contact a live game account.

## Desktop app

The [desktop app](architecture.md#desktop-app) lives in [`app/`](../app/). It is the only part with an install step, and the root checks don't need it:

```sh
cd app
npm install
npm start
```

Electron downloads its binary on the first start. Add an account with **Thêm tài khoản**, then log in to the game by hand in its tab. Double-click a tab to rename it. Its **×** removes the account after a confirmation. That stops its routines and deletes the account's login and panel settings from the app. The game account itself isn't affected.

Cmd+W (Ctrl+W on Windows) closes the selected tab's game after a confirmation, which stops its routines. The tab stays in the strip, dimmed, with its login and settings; a click opens it again, and every start opens every tab. Quitting the app or closing its window also asks first while any game is open. In each of these questions Enter and Escape cancel. A computer shutdown or logout isn't held up.

The app keeps its files in Electron's user data folder, `~/Library/Application Support/Auto MCT` on macOS and `%APPDATA%\Auto MCT` on Windows:
- `accounts.json` holds the account list.
- `storage/<accountId>.json` holds each account's panel settings.
- `metrics/<start-time>.csv` holds a new file per run. At each start the app keeps the 30 newest runs' files and deletes older ones; it deletes nothing else in the folder, and never the current run's file. Every 30 seconds it gets a row per process with `time,name,pid,memoryMB,cpuPercent,privateMB,jsHeapMB,domNodes`, then a `Total` row. Each account's game process is named `<accountId> game` and the window's one side panel `panel`; the others by Electron's process type, such as `Browser`, `GPU`, or `Utility`. Memory is the working set, so the `Total` row is a sum of working sets: pages that processes share count in each one, and it isn't unique physical RAM, the OS memory footprint, or a sign of swapping. CPU is the average share of the whole computer, all cores together, since the previous sample, so it reads 0 in the first. `privateMB` is the process's private bytes, which only Windows reports; private bytes aren't shared, so the `Total` row's sum of them doesn't count a page twice. A game row also has its page's JS heap (`jsHeapMB`) and number of DOM elements (`domNodes`), read from the page's extension world each sample, or blank if the page didn't answer within 5 s. Together they tell where a growing game process grows: the JS heap, the DOM, or neither, which leaves native memory such as textures. Old files have only the first five columns.

**Ẩn bảng** in the tab strip, or Cmd+B (Ctrl+B on Windows), hides the side panel so the game gets the whole width; **Hiện bảng** brings it back. Routines keep running either way. A green dot marks each tab whose account runs a routine, and while the panel is hidden, **Dừng** in the tab strip stops every routine of the selected account. The panel is shown again at every start.

Keyboard shortcuts work while the app is focused, wherever the focus is in its window:

| macOS | Windows | Action | From |
|---|---|---|---|
| Cmd+1 to Cmd+8 | Ctrl+1 to Ctrl+8 | Go to that account's tab | Chrome |
| Cmd+9 | Ctrl+9 | Go to the last tab | Chrome |
| Ctrl+Tab, Ctrl+Shift+Tab | Ctrl+Tab, Ctrl+Shift+Tab | Next or previous open tab, wrapping around | Chrome |
| Cmd+W | Ctrl+W | Close the selected tab, after a confirmation. It never closes the window | Chrome |
| Cmd+, | Ctrl+, | Open **Cài đặt** | Chrome on macOS. Chrome has none on Windows, so there it follows other apps |
| Cmd+Enter | Ctrl+Enter | Press the start button of the panel tab on screen. It never stops anything | Ours |
| Cmd+. | Ctrl+. | Stop every routine of the selected account | The macOS key for cancel |

The keyboard button in the tab strip opens **Phím tắt**, a card that lists and explains them all (`app/ui/shortcuts.html`; keep it in step with `app/shortcuts.mjs`). Escape, a click outside it, or any shortcut closes it. It is its own view, made when it opens and gone when it closes.

The card also lists Tab, which starts and stops Tự PK with **Bật tắt bằng phím Tab** on. It isn't one of the app's shortcuts: a script in the game page hears it (`extension/game/pk-key.js`), so it knows when the player is typing, and works in Chrome too.

Main takes the keys in the table before the page does, so the game, whose attack keys are 1 to 9, never sees them (`app/shortcuts.mjs`).

The tab strip shows the latest total memory. **Không cho máy ngủ**, on at every start, stops the computer from going to sleep while the app runs; the screen can still turn off. Untick it to let the computer sleep.

### Desktop benchmark

A repeatable, opt-in fixture benchmark of the app's own overhead. It never contacts the live game: each run starts a fresh app process with a disposable profile, and every account's game view gets a local placeholder page served in place of the game URL, while any other request from a game view fails. The real side panel loads. No login runs, and the only routine is Tự Đánh on a stand-in client in the continuity fixture, so it measures panel and process overhead, not live capacity. Don't use it as a capacity claim or record it with live evidence.

```sh
cd app
npm install
npm run benchmark
```

Options: `--accounts 1,10,40` for the capacity runs, `--continuity 3` for the continuity fixture, `--combat <accounts>` for the combat fixture, off by default, with `--targets monsters,players` and `--phase 10` seconds per phase, `--settle 30` seconds before the settled reading, `--switches 20` tab selections per round and `--rounds 1` rounds per capacity run, `--repeat 1` times to go round every run, alternating, and `--out <dir>`, by default `app/benchmark-results/`, which git ignores. It writes `benchmark-<time>.json` and a `.md` report. The window opens on screen while it runs; leave it uncovered, because a covered window on macOS doesn't draw and selection latency would time out. The benchmark only runs in a development build started with `--mct-benchmark=<config>`, which `npm run benchmark` passes. Without it, and always in a packaged app, startup is unchanged.

The report records:
- **Environment:** commit and whether the tree had changes, OS, hardware model, CPU and core count, RAM, app, Electron, and Chromium versions, and the load average before each run.
- **Capacity**, per account count: game and panel documents loaded and their distinct renderer PIDs; startup time from main process start until every document loaded and every placeholder opened its test connection; memory at startup and after the settle time; CPU over the settle window; and selection-to-correct-panel latency, from selecting an account until the panel shows that account's data and has drawn a frame, with only that account's game visible. The probe notices the data as soon as it is on the page, then waits for the panel's next frame, and the report gives the part until the data was shown too. Before the in-place panel, the probe checked once per frame, so data that arrived between frames counted a frame late.
- **Repeated switching**, per account count: game and panel documents and memory after the settle time and again after each round of selections. Documents or memory that keep growing from round to round would mean switching accumulates; run more rounds, such as `--rounds 5 --switches 100`, to check.
- **Memory, kept apart:** the working-set sum, the same figure as the metrics CSV `Total`; the OS memory footprint, macOS `footprint` phys_footprint per app process added up, or Windows private bytes; and system free memory, swap used, and pressure level on macOS. Only the footprint is comparable to Activity Monitor's Memory column, and none of them is a live RAM requirement.
- **Continuity:** a smaller fixture where each placeholder page counts an 80 ms heartbeat, holds a WebSocket test connection to a local server in the app, and has a stand-in game client with an empty map. Every account starts Tự Đánh there through the session host. It holds steady, switches tabs every 500 ms, minimizes, then restores. Per phase it reports each account's heartbeat ticks against the expected count and the Tự Đánh status checks its session sent; over the whole fixture whether any game document, page, or test connection was replaced, how many panel documents loaded, and whether Tự Đánh still runs everywhere. Last, it crashes the panel's renderer and reports whether that stopped Tự Đánh on every account.
- **Combat load:** every account runs Tự Đánh against the same deterministic sequence on a stand-in client: whenever no target is alive, one appears next to the character every 1,537 ms and falls to three casts of one skill with a 440 ms cooldown. With `players`, the target is a player who opens with an attack on the character, as in PK; with `monsters`, a normal monster. The first account is shown and the others hidden, then the benchmark switches tabs every 500 ms, then minimizes the window. Per phase it reports CPU by process role (game, session host, main, GPU, panel); the Tự Đánh status checks per second, each check's size as the session host sent it, the reply's size, and the round trip from main to the page and back; the OS footprint at the end of the phase; and in each page, for the first account and for the others, the casts, the time from a cast becoming possible (the later of the target appearing and the skill being ready by Tự Đánh's own test) to the cast call, and missed 80 ms steps with the longest gap.

Compare before and after runs only on the same machine with the same options, and repeat a run to see run-to-run variation.

#### Baseline before the single panel

Commit 4d25106 plus the benchmark on an Apple M4 Pro Mac16,8, 12 cores, 24 GB, macOS 26 (Darwin 25.3.0), app 0.6.0, Electron 45.6.0, Chromium 156; `npm run benchmark -- --settle 10`, load average about 5 before each run (other apps open). One run, so no run-to-run variation is known yet.

| Accounts | Game, panel documents (PIDs) | Startup s | Settled working-set sum MB | Settled OS footprint MB (game, panel, other) | Settled CPU % of one core | Selection latency ms (median, p95, max) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1, 1 (1, 1) | 0.4 | 628 | 196 (17, 40, 139) | 0.4 | n/a |
| 10 | 10, 10 (10, 10) | 0.6 | 2,503 | 729 (168, 378, 184) | 1.1 | 5, 12, 13 |
| 40 | 40, 40 (40, 40) | 1.8 | 7,952 | 2,521 (675, 1,543, 303) | 4.9 | 10, 16, 16 |

Memory pressure stayed normal with no swap. In the 3-account continuity fixture every account kept its 80 ms heartbeat (ratio 1.0) while steady, switching every 500 ms, minimized, and restored, and no game document, page, test connection, or panel document was replaced.

#### After the single panel

A matched before and after on the same Mac as the baseline: before is commit 4d4ca2e, the baseline's per-account panels, run from a separate worktree; after is commit 9dcf433, the single panel, plus the `--rounds` option. Both ran `npm run benchmark -- --accounts 10,40 --settle 10`, twice each, alternating before, after, before, after. Load average was 6 to 11 before each run, higher than for the baseline, with other apps open, including another Electron app. Settled readings are taken before any selection, as in the baseline.

| Accounts | Build | Game, panel documents (PIDs) | Startup s | Settled working-set sum MB | Settled OS footprint MB (game, panel, other) | Settled CPU % of one core | Selection latency ms (median, p95, max) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 10 | before, run 1 | 10, 10 (10, 10) | 0.6 | 2,552 | 761 (168, 406, 188) | 1.2 | 1,003, 1,010, 1,010 (window not drawing) |
| 10 | before, run 2 | 10, 10 (10, 10) | 0.6 | 2,544 | 751 (168, 394, 190) | 1.1 | 5, 10, 11 |
| 10 | after, run 1 | 10, 1 (10, 1) | 0.5 | 1,505 | 393 (167, 41, 185) | 1.1 | 15, 21, 23 |
| 10 | after, run 2 | 10, 1 (10, 1) | 0.4 | 1,509 | 394 (168, 42, 185) | 1.2 | 16, 17, 21 |
| 40 | before, run 1 | 40, 40 (40, 40) | 1.8 | 7,874 | 2,479 (671, 1,505, 304) | 3.3 | 1,010, 1,014, 1,015 (window not drawing) |
| 40 | before, run 2 | 40, 40 (40, 40) | 1.7 | 7,730 | 2,502 (675, 1,521, 307) | 4.1 | 8, 13, 15 |
| 40 | after, run 1 | 40, 1 (40, 1) | 1.0 | 4,171 | 973 (669, 42, 262) | 2.8 | 16, 17, 18 |
| 40 | after, run 2 | 40, 1 (40, 1) | 1.0 | 4,167 | 967 (669, 42, 256) | 3.0 | 16, 21, 24 |

- **Memory:** the settled OS footprint fell by about 360 MB (48%) at 10 accounts and about 1,520 MB (61%) at 40, all of it the panels': one panel takes about 42 MB where each per-account panel took 38 to 40 MB. Game processes are unchanged, and the other processes, which now include the session host, are no larger. The two runs of each build differ by 1 to 2%, so the saving is far outside run-to-run variation. Memory pressure stayed normal with no swap in every run.
- **CPU and startup:** settled CPU is within run-to-run variation at 10 accounts and lower at 40 (2.8 to 3.0% of one core against 3.3 to 4.1%). Startup at 40 accounts fell from 1.7 to 1.0 s.
- **Selection latency rose.** The before build's first run timed every selection at about 1 s because its window wasn't drawing (see the uncovered-window note above), so only its second run and the continuity fixture count: medians of 4 to 8 ms before and 15 to 16 ms after, with the after runs within 1 ms of each other. The p95 and max are within a few ms of the before figures. The before panel was already drawn and only had to be shown; the shared panel waits for the account's snapshots from the session host and mounts its controls again, so the account's data appears about one display frame later. That is a measurable regression beyond run-to-run variation, though still well under what a person notices.
- **Background cadence:** in the 3-account continuity fixture every account kept its 80 ms heartbeat (ratio 1.0) while steady, switching every 500 ms, minimized, and restored, in all four runs. No game document, page, test connection, or panel document was replaced. In the after runs, Tự Đánh kept sending status checks on every account in every phase, still ran everywhere at the end, and stopped on every account within about 110 ms of the panel's renderer being crashed. Its continuity CPU isn't comparable, since the before build ran no routine there.
- **No accumulation:** one after run, `--accounts 10,40 --continuity "" --settle 10 --switches 100 --rounds 5`, made 500 selections at each count. Documents stayed at 10 or 40 game and 1 panel throughout. The footprint rose after the first 100 selections, as the panel and host warmed up, then held: at 10 accounts 396 MB settled, then 570, 522, 535, 533, and 533 MB; at 40 accounts 974 MB settled, then 1,208, 1,094, 1,096, 1,104, and 1,106 MB. Selection latency over the 500 stayed at a median of 15 ms, with no time-outs or wrong panels.

These are fixture results on placeholder pages and don't pass the live [go/no-go run](#gono-go-run).

#### Switching the panel in place

The single panel first mounted every control again from the page's template on each switch and always waited for the session host to send the account's snapshots. Now the controls mount once and show each account in place, and the panel shows an account at once from the snapshots it already has when main knows they are still the latest; otherwise it stays hidden until the host sends them. Measured on the same Mac as above with `npm run benchmark -- --accounts 10,40 --settle 10`, twice each, alternating after, before, after, before. Before is commit fa41167, the single panel as Task 6 measured it, run from a separate worktree. Both builds used the new probe, which notices the panel showing the account at once rather than at the next frame; with the old probe the in-place panel's data usually arrived just after it checked, so it counted two frames. Load average was 7.8 to 11.1 before each run, with other apps open.

| Accounts | Build | Settled OS footprint MB (game, panel, other) | Selection latency ms (median, p95, max) | Data shown ms (median, p95, max) |
| --- | --- | --- | --- | --- |
| 10 | before, run 1 | 398 (166, 42, 190) | 14.1, 20.4, 20.4 | 5.4, 7.2, 7.7 |
| 10 | before, run 2 | 394 (167, 43, 185) | 15.1, 20.4, 22.1 | 6.1, 8.6, 9.0 |
| 10 | after, run 1 | 392 (167, 41, 184) | 15.4, 18.3, 19.7 | 5.3, 9.5, 10.1 |
| 10 | after, run 2 | 396 (168, 41, 188) | 14.9, 18.9, 27.2 | 6.1, 10.0, 10.3 |
| 40 | before, run 1 | 969 (670, 42, 258) | 15.2, 17.6, 17.8 | 7.5, 12.3, 14.2 |
| 40 | before, run 2 | 970 (670, 42, 259) | 15.6, 17.7, 24.9 | 6.3, 8.1, 10.3 |
| 40 | after, run 1 | 968 (670, 41, 257) | 15.2, 17.4, 19.0 | 8.5, 9.9, 10.5 |
| 40 | after, run 2 | 975 (669, 44, 263) | 15.0, 18.9, 19.6 | 7.8, 10.0, 10.6 |

- **Selection latency didn't return to 4 to 8 ms.** Both builds draw the selected account about 15 ms after the selection, one display frame at 60 Hz. The data is on the page 5 to 9 ms after the selection, including main's own work and the messages between processes; the rest is the wait for the panel's next frame. The benchmark waits 250 ms between selections, exactly 15 frames, so every selection starts just after a frame and waits most of one. In one exploratory run with a random 0 to 17 ms added to that wait, the in-place panel's median fell to 10.7 ms at 10 accounts, but 18.4 ms at 40, so that run settles nothing. The per-account panels measured 4 to 8 ms because a view that was hidden draws its first frame as soon as it is shown; the one panel is always shown, so it draws on the display's frame. The continuity fixture, where every account trains and the panel always waits for the host, gave 14.4 and 15.3 ms after against 15.0 and 16.8 ms before.
- **What the panel itself does got cheaper.** Instrumented runs, not kept in the benchmark, timed the in-place showing at 0.4 to 2 ms after the snapshots arrived. Keeping the hidden panel's layout, rather than taking it out of the page, cut the frame's own style, layout, and paint after a showing from up to 7 ms to 1 to 4 ms.
- **Memory, documents, and continuity are unchanged:** 1 panel document; the continuity fixture's heartbeats kept a ratio of 1.0 while steady, switching, minimized, and restored; no game document, page, test connection, or panel document was replaced; and crashing the panel's renderer stopped Tự Đánh on every account within 103 to 116 ms.

These are fixture results on placeholder pages and don't pass the live [go/no-go run](#gono-go-run).

#### Status checks under combat load

Measured on commit 790043b, the single panel, plus the combat fixture, on the same Mac as above, before [page calls kept their source](#page-calls-keep-their-source) changed what the app sends. What the app sent: every 500 ms after the last reply, each account's Tự Đánh runner in the session host calls `combatAdapter.command(target, runId, 'status')`. The Chrome stand-in (`app/host/chrome-api.mjs`) turns that into `(${combatPage})(...[args])`, the whole routine's source, about 82,000 characters or 83.8 KB as UTF-8, since it contains Vietnamese text. The host posts it to main, main runs it in the account's game view with `executeJavaScript`, and the reply, about 0.2 KB, goes back the same way. In plain Node on this Mac, building that string and serializing it as a message takes about 9 microseconds.

Status path `full` was what the app sent; `small` was a benchmark-only stand-in, since removed, where main swapped each status check the host sent for a short call to the running routine with the same reply. Runs: `npm run benchmark -- --accounts "" --continuity "" --combat 4 --repeat 2 --settle 5`, 10 s phases, which made two runs of each target and status path, alternating; then `--targets monsters --phase 60` once per status path, to see whether memory keeps growing. Load average was 5.6 to 9.0 before the runs, with other apps open, including another Electron app. Memory pressure stayed normal with no swap. Ranges below are over the four 10 s runs of each status path, both targets together; all figures are for 4 accounts.

| Phase | Status path | CPU % of one core: total (game, host, main) | Status round trip from main, ms (median, p95) | Game processes' OS footprint MB at the end, 10 s phases (60 s phases) |
| --- | --- | --- | --- | --- |
| Steady, first account shown | full | 25.8 to 27.5 (1.3 to 1.4, 0.2, 0.4 to 0.5) | 0.5 to 0.7, 1.7 to 2.4 | 92 to 93 (101) |
| Steady, first account shown | small | 26.8 to 28.1 (1.0 to 1.3, 0.2, 0.4) | 0.4 to 0.5, 0.9 to 2.1 | 76 (78) |
| Switching every 500 ms | full | 34.7 to 35.8 (1.7 to 1.8, 0.2, 1.6 to 1.9) | 0.4 to 0.8, 1.1 to 2.4 | 115 to 117 (93) |
| Switching every 500 ms | small | 34.8 to 36.0 (1.5 to 1.7, 0.2 to 0.4, 1.7 to 1.8) | 0.3 to 0.4, 1.4 to 2.2 | 79 to 80 (76) |
| Minimized | full | 3.6 to 3.8 (1.2 to 1.3, 0.3 to 0.5, 0.5 to 0.6) | 0.5 to 0.7, 1.7 to 2.3 | 132 to 134 (106) |
| Minimized | small | 3.3 to 3.6 (1.0 to 1.2, 0.2 to 0.4, 0.5) | 0.3 to 0.5, 1.3 to 1.5 | 82 to 83 (78) |

- **CPU:** status checks are a small part of the app's CPU either way. Four accounts sent 7.6 to 8.2 checks a second in total, and the session host used 0.2 to 0.5% of one core on both paths. The small request used about 0.1 to 0.3% of one core less in the game processes and up to 0.1% less in main, which is about the run-to-run variation of those figures; minimized, the whole app used 3.3 to 3.6% against 3.6 to 3.8%. With the window shown, the GPU process took about 21% of one core while steady and 24% while switching, against about 1% minimized, and the panel 4 to 7%, on both paths, far more than the status path. The panel's running indicators have endless CSS animations, which may keep the compositor drawing; that was not checked.
- **Round trip:** the small request halves main's round trip to the page, from a median of 0.4 to 0.8 ms to 0.3 to 0.5 ms, next to a 500 ms schedule.
- **Memory:** the one repeatable difference. With the full request, the four game processes' footprint was 17 MB higher after the first 10 s phase and 50 MB higher after the third, about 4 to 12 MB per account. In the 60 s phases it stayed between 93 and 106 MB against 76 to 78 MB, so over 3 minutes it went up and down rather than kept growing, at about 4 to 7 MB per account. Two hours were not measured.
- **Combat timing:** the same on both paths, in every phase, shown, hidden, switching, and minimized. No 80 ms step was missed in about 30,000 steps, and the longest gap was 84.8 ms. From a cast becoming possible to the cast call took a median of 40 ms (35 to 38 ms with players) and at most 81.8 ms, under one step, on both paths. A player's opening attack was answered within 0.1 ms, through Tự Đánh's own immediate step on an attack, and a skill coming ready while a target stood there was used about 40 ms later, which is where its 440 ms cooldown falls between steps.

**Is a smaller status request worth pursuing?** Not for CPU or combat timing: the measured CPU difference is about the size of run-to-run variation, the round trip was already under a millisecond, and combat timing doesn't change. The only measured gain is a few MB of game-process memory per account, about 4 to 7 MB in the 60 s phases, which is small next to a live game page and wasn't measured over hours. That is worth a change only if those MB matter on a 4 GB computer. The small path here was the benchmark's stand-in from main onward, so the host still built and sent the full request; a real change would also save the host's 9 microseconds and the 83.8 KB host-to-main message per check, which the host and main CPU figures above already include. These are fixture results on placeholder pages, not live evidence.

#### Page calls keep their source

A game renderer keeps the source of every distinct script it is given through `executeJavaScript` until its process ends. Measured in Electron 45.6.0 on a blank page, after forced major GCs:
- Each distinct source of `combatPage` (about 122,000 characters) stayed at about 157 KB of JS heap and 0.28 MB of working set. Ten more major GCs, 30 s idle, and reloading the page freed none of it, and it grew in a straight line to 480 MB.
- An identical source run 3,000 times kept nothing, and neither did the same source run through `eval` inside the page.

Sending each call as `(${func})(...args)` made a source distinct whenever its arguments were. A status check repeated its run's arguments, but each Tự Đánh run, walk, outing, and phó bản step started with a new run ID, so every run kept its start, status, and stop sources, about 0.5 MB, in that account's game process for as long as the app ran. Since then, `app/host/chrome-api.mjs` installs each page function once per document under a key from its name, source length, and source hash, and a call sends only `page(...args)` by that key, a few hundred bytes. If the document doesn't have the function, the call answers so, and the stand-in installs it and calls again in that same document.

Simulating 300 Tự Đánh runs through the stand-in, each a start, ten status checks, and a stop with a new run ID: the old calls kept 482 KB of JS heap per run and grew the renderer's working set by 284 MB; the new ones kept 4 KB per run and 15 MB, and the 3,600 calls took 0.21 s instead of 4.9 s. In the combat fixture a status check went from 83.8 KB to 0.3 KB. These are fixture results, not live evidence; an overnight run's metrics show the effect on a live game page.

### Go/no-go run

This is the release gate for the single panel, and it answers whether three accounts can train for two hours on a 4 GB computer. Only a supervised, user-run live session counts. The [desktop benchmark](#desktop-benchmark) shows the app's own overhead on placeholder pages and can't pass this gate, however good its numbers. Until both runs below are recorded, the live gate is pending.

It is a matched pair: a before run on the last build with a panel per account, commit 4d4ca2e, and an after run on the single-panel build, on the same computer with everything else the same.

1. **Computer.** Use a computer with 4 GB of memory, or a virtual machine given 4 GB. Note the OS, CPU, and each build's commit. Start both builds the same way: both packaged from the [release workflow](#releasing) run by hand, or both from source with `npm start`.
2. **Match the runs.** Use the same three accounts, the same training spot and map for each, the same Tự Đánh settings, and the same time of day, ideally back to back. Close other apps. Keep **Không cho máy ngủ** on, and keep the window uncovered with the screen on: on macOS a fully covered window reports even the selected view as hidden, so the visible account would stop drawing.
3. **Start.** Log in to each account, start Tự Đánh on each at its spot, and note each account's level and EXP percent, đồng, and the time.
4. **Follow the same schedule in both runs:**
   - 0:00 to 0:30: account 1 selected, the other two in the background.
   - 0:30 to 0:40: switch tabs about every 10 seconds, through all three, and open each account's log and stats once.
   - 0:40 to 1:00: minimize the window.
   - 1:00 to 2:00: restore it with account 1 selected.
   Note anything that felt slow: a tab or panel that took noticeably long to show, the game stuttering, or a click that did nothing.
5. **End.** At 2:00 note each account's Tự Đánh session time, EXP percent and level, and đồng; copy each account's log; and keep that run's metrics CSV. On macOS, also note free memory, swap used, and memory pressure from Activity Monitor at the start, at each schedule change, and at the end; on Windows, available memory from Task Manager.
6. **Sort every interruption.** For any stall, disconnect, login screen, or reload, note the time and which accounts it hit. An ordinary network outage or server maintenance hits every account, in both builds' runs alike, and the game says it lost its connection. Count as app-caused anything that hits one account right when you switch or minimize, a game page that reloads, a routine that stops while its account is hidden, or a log that loses entries.

It passes when, in the after run:
- total memory, the CSV's `Total` rows, stays under about 3.5 GB without climbing: compare the first and last half hour. It should also be lower than in the before run; if not, note it.
- there is no swapping that slows the game, and pressure stays out of critical,
- no app-caused reload, disconnect, or stall happens when switching or minimizing, every routine keeps running, and each account's progress and log are intact after switching back to it,
- hidden accounts gain EXP at about the visible account's rate, and each account's EXP per hour is comparable to the same account in the before run. A different map, monster spawns, or deaths change EXP rates on their own, so look at Tự Đánh's logs before calling a gap a slowdown, and repeat the pair if it isn't clear,
- and switching tabs and the panel feel at least as responsive as in the before run.

Record both runs under [desktop app go/no-go runs](findings/official-automation.md#desktop-app-gono-go-runs) as user-run live evidence, apart from the static findings there and from fixture results.

### Low graphics measurement

Whether **Đồ họa nhẹ** saves anything is unmeasured; the [findings](findings/game-client.md#low-graphics) give only the expected effect. The [desktop benchmark](#desktop-benchmark) can't measure it, because its placeholder pages have no game client or settings. It needs a user-run live session in the app:

1. **Set up.** Use one computer and note its OS, CPU, memory, and the app's commit. Close other apps. Keep **Không cho máy ngủ** on and the window uncovered. Log in to three accounts, put each on a training spot that stays the same for every half below, and start Tự Đánh on each with the same settings.
2. **Off.** With Đồ họa nhẹ off on every account, select account 1 so it's the visible one and the other two are hidden. Wait 2 minutes, then for 5 minutes note CPU and memory once a minute: on macOS from Activity Monitor (the app's GPU process and each game renderer, plus memory pressure), on Windows from Task Manager. The app's [metrics CSV](#desktop-app) records each game process (`<accountId> game`) and the GPU process every 30 seconds; note when each half starts and ends so its rows can be matched.
3. **On.** Turn Đồ họa nhẹ on for all three accounts, check that its status line on each says it is on, and repeat step 2 on the same spot with account 1 still selected.
4. **Compare.** Compare the visible account's game renderer and the GPU process with the hidden accounts' renderers, and the totals, between the two halves. Repeat the pair once in the other order (on first, then off) to see how much the numbers vary on their own.

Record the result in the [findings](findings/game-client.md#low-graphics) as user-run live evidence, with the conditions above, apart from the static trace.

## Releasing

A release is a GitHub Release with the extension as `auto-mct-extension-<version>.zip` and the Windows app as an unsigned `Auto-MCT-Setup-<version>.exe`. The [release workflow](../.github/workflows/release.yml) builds both on GitHub when a `v<version>` tag is pushed, so nothing is built on the Mac. Both builds mark `extension/build.mjs` as a release first, so they show the [user view](#developer-view). The release text comes from [`.github/release-notes.md`](../.github/release-notes.md): the unofficial-tool notice and install steps, followed by GitHub's generated notes. The macOS app isn't released yet; see the [roadmap](roadmap.md#sharing-with-other-people).

To roll out a version, for example 0.5.0:

1. Set the same version in `extension/manifest.json` and, from `app/`, with `npm version 0.5.0 --no-git-tag-version`, which also updates the lockfile. `npm run check` fails when the two differ.
2. Run `npm run check` and `npm test`, then commit as `Release 0.5.0`.
3. Push the commit, then tag and push the tag: `git tag v0.5.0 && git push origin v0.5.0`.
4. Watch the run with `gh run watch`. The workflow checks that the tag matches the version, runs the root checks, builds, and publishes. Then open the release and confirm both files are attached.

To build both files without publishing, run the workflow by hand from the Actions tab or with `gh workflow run release.yml`. The files are kept as the run's artifacts.

The installer is per user and needs no admin rights. Windows shows a SmartScreen warning once because it's unsigned. It carries `extension/` in its resources folder, and the app serves the panel from there when packaged. It has the default Electron icon and no auto-update: players install the new version over the old one, and their accounts stay in `%APPDATA%\Auto MCT`.

## Making a change

Add routine decisions under `extension/routines/`, sequencing under `extension/runner/`, and game-specific reads or actions under `extension/game/`. Keep the side panel responsible for controls and feedback, not game rules. For known actions, preserve preview, exact target and cost checks, bounded verification, and a visible stop control. Treat the [legacy scripts](../tools/legacy/README.md) as behavior references when migrating a routine, not code to inject into the extension by default.
