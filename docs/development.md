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

A source checkout shows the panel's developer view: Check map under **Phó bản**, the chân khí test option under **Võ công**, and the compatibility check and simulated skill demo under **Khác**. These controls have a dashed border and English labels, since they are for us. A **Developer** badge sits in the header, and **Khác → Preview the user view** hides them to show what players get. The switch is saved per profile or account.

[`extension/build.mjs`](../extension/build.mjs) decides it: `RELEASE` is `false` in the repository, so loading `extension/` unpacked or running the app with `npm start` gives the developer view. The [release workflow](#releasing) runs [`scripts/stamp-release.mjs`](../scripts/stamp-release.mjs) before it zips the extension and before it packages the app, so both shipped files show only the user view.

Everything else is the user view, in Vietnamese, in both builds. Tự Đánh's **Nhật ký** stays in the user view, and its **Sao chép nhật ký** copies the version, settings, metrics, status, and every note as plain text, so a player can paste it into a bug report.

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

If a client update disables the desktop path, confirm the new client's state and normal action behavior before changing the supported build. Do not just update the hash. Tests should never contact a live game account.

## Desktop app

The [desktop app](architecture.md#desktop-app) lives in [`app/`](../app/). It is the only part with an install step, and the root checks don't need it:

```sh
cd app
npm install
npm start
```

Electron downloads its binary on the first start. Add an account with **Add account**, then log in to the game by hand in its tab. Double-click a tab to rename it. Its **×** removes the account after a confirmation. That stops its routines and deletes the account's login and panel settings from the app. The game account itself isn't affected.

The app keeps its files in Electron's user data folder, `~/Library/Application Support/Auto MCT` on macOS and `%APPDATA%\Auto MCT` on Windows:
- `accounts.json` holds the account list.
- `storage/<accountId>.json` holds each account's panel settings.
- `metrics/<start-time>.csv` holds a new file per run. Every 30 seconds it gets a row per process with `time,name,pid,memoryMB,cpuPercent`, then a `Total` row. Each account's game process is named `<accountId> game` and the window's one side panel `panel`; the others by Electron's process type, such as `Browser`, `GPU`, or `Utility`. Memory is the working set, so the `Total` row is a sum of working sets: pages that processes share count in each one, and it isn't unique physical RAM, the OS memory footprint, or a sign of swapping. CPU is the average share of the whole computer, all cores together, since the previous sample, so it reads 0 in the first.

The tab strip shows the latest total memory. **Keep awake**, on at every start, stops the computer from going to sleep while the app runs; the screen can still turn off. Untick it to let the computer sleep.

### Desktop benchmark

A repeatable, opt-in fixture benchmark of the app's own overhead. It never contacts the live game: each run starts a fresh app process with a disposable profile, and every account's game view gets a local placeholder page served in place of the game URL, while any other request from a game view fails. The real side panel loads. No login runs, and the only routine is Tự Đánh on a stand-in client in the continuity fixture, so it measures panel and process overhead, not live capacity. Don't use it as a capacity claim or record it with live evidence.

```sh
cd app
npm install
npm run benchmark
```

Options: `--accounts 1,10,40` for the capacity runs, `--continuity 3` for the continuity fixture, `--settle 30` seconds before the settled reading, `--switches 20` tab selections per capacity run, and `--out <dir>`, by default `app/benchmark-results/`, which git ignores. It writes `benchmark-<time>.json` and a `.md` report. The window opens on screen while it runs; leave it uncovered, because a covered window on macOS doesn't draw and selection latency would time out. The benchmark only runs in a development build started with `--mct-benchmark=<config>`, which `npm run benchmark` passes. Without it, and always in a packaged app, startup is unchanged.

The report records:
- **Environment:** commit and whether the tree had changes, OS, hardware model, CPU and core count, RAM, app, Electron, and Chromium versions, and the load average before each run.
- **Capacity**, per account count: game and panel documents loaded and their distinct renderer PIDs; startup time from main process start until every document loaded and every placeholder opened its test connection; memory at startup and after the settle time; CPU over the settle window; and selection-to-correct-panel latency, from selecting an account until the panel shows that account's data and has drawn a frame, with only that account's game visible.
- **Memory, kept apart:** the working-set sum, the same figure as the metrics CSV `Total`; the OS memory footprint, macOS `footprint` phys_footprint per app process added up, or Windows private bytes; and system free memory, swap used, and pressure level on macOS. Only the footprint is comparable to Activity Monitor's Memory column, and none of them is a live RAM requirement.
- **Continuity:** a smaller fixture where each placeholder page counts an 80 ms heartbeat, holds a WebSocket test connection to a local server in the app, and has a stand-in game client with an empty map. Every account starts Tự Đánh there through the session host. It holds steady, switches tabs every 500 ms, minimizes, then restores. Per phase it reports each account's heartbeat ticks against the expected count and the Tự Đánh status checks its session sent; over the whole fixture whether any game document, page, or test connection was replaced, how many panel documents loaded, and whether Tự Đánh still runs everywhere. Last, it crashes the panel's renderer and reports whether that stopped Tự Đánh on every account.

Compare before and after runs only on the same machine with the same options, and repeat a run to see run-to-run variation.

#### Baseline before the single panel

Commit 4d25106 plus the benchmark on an Apple M4 Pro Mac16,8, 12 cores, 24 GB, macOS 26 (Darwin 25.3.0), app 0.6.0, Electron 45.6.0, Chromium 156; `npm run benchmark -- --settle 10`, load average about 5 before each run (other apps open). One run, so no run-to-run variation is known yet.

| Accounts | Game, panel documents (PIDs) | Startup s | Settled working-set sum MB | Settled OS footprint MB (game, panel, other) | Settled CPU % of one core | Selection latency ms (median, p95, max) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1, 1 (1, 1) | 0.4 | 628 | 196 (17, 40, 139) | 0.4 | n/a |
| 10 | 10, 10 (10, 10) | 0.6 | 2,503 | 729 (168, 378, 184) | 1.1 | 5, 12, 13 |
| 40 | 40, 40 (40, 40) | 1.8 | 7,952 | 2,521 (675, 1,543, 303) | 4.9 | 10, 16, 16 |

Memory pressure stayed normal with no swap. In the 3-account continuity fixture every account kept its 80 ms heartbeat (ratio 1.0) while steady, switching every 500 ms, minimized, and restored, and no game document, page, test connection, or panel document was replaced.

### Go/no-go run

This answers whether three accounts can train for two hours on a 4 GB computer. Only a user-run live session counts; the isolated fixture runs used to build the app don't.

1. Use a computer with 4 GB of memory, or a virtual machine given 4 GB. Note the OS, CPU, and the app's commit.
2. Close other apps. Start the app with three accounts, log in to each, and start Tự Đánh on each at a training spot. Note each account's EXP percent.
3. Select one account and leave the other two in the background for two hours. Keep **Keep awake** on, and keep the window uncovered with the screen on: on macOS a fully covered window reports even the selected view as hidden, so the visible account would stop drawing.
4. At the end, note each account's Tự Đánh session time and EXP percent, and anything that stalled, disconnected, or reloaded. Keep that run's CSV.

It passes when:
- total memory stays under about 3.5 GB without climbing: compare the `Total` rows of the first and last half hour,
- the hidden accounts gain EXP at about the visible account's rate,
- and nothing stalls or unloads.

Record the run under [desktop app go/no-go runs](findings/official-automation.md#desktop-app-gono-go-runs) as user-run live evidence, apart from the static findings there and from fixture results.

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
