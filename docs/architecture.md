# Architecture

Auto MCT has two shells over one automation core:

- **The Manifest V3 Chrome extension** runs in the user's Chrome.
- **The [desktop app](#desktop-app)** (in progress) hosts the same game page and panel in Electron.

In both, the original H5 client renders the game and owns the logged-in connection. There is no Auto MCT backend, bundled game client, or separate login. The standalone scripts are references, not dependencies.

## Parts and responsibilities

| Part | Responsibility |
| --- | --- |
| [`extension/manifest.json`](../extension/manifest.json), `background.js` | Permissions, opening the side panel from the toolbar, and registering the cosmetic broadcast filter. They do not run gameplay jobs. |
| [`extension/side-panel/`](../extension/side-panel/) | The panel is in Vietnamese, with a tab per feature (see the [vocabulary](vocabulary.md)). `panel.mjs` mounts the sections and lets only one of training, a phó bản run, a mission run, Vận tiêu, Thích Khách, Liên Đấu 3vs3, a Hàng ngày chain, a trip, or a manual upgrade control the character; a running chain holds the other tabs while its steps run. `ui.mjs` runs the tabs and the running bar, `view.mjs` shows the [developer view](development.md#developer-view) in a source checkout, and `access-panel.mjs` asks for Chrome site access until it is granted. `demo-panel.mjs` owns the simulated flow; `skill-panel.mjs` shows a Võ công session's manual and automatic upgrade controls; `dungeon-panel.mjs` shows a Phó bản session; `mission-panel.mjs` shows a Nhiệm vụ session; `daily-panel.mjs` shows a Hàng ngày session; `gift-panel.mjs` shows a Nhận quà session in Khác, which never locks the others since claiming moves nothing; `escort-panel.mjs` shows a Vận tiêu session and its saved choices in Khác; `assassin-panel.mjs` shows a Thích Khách session and its saved paid options in Khác; `arena-panel.mjs` shows a Liên Đấu 3vs3 session and its saved names and switches in Khác, only where the session has teammates (the app); `combat-panel.mjs` and `travel-panel.mjs` show a training session's Tự Đánh and walk-back controls and pass the player's actions to it, and `training-settings.mjs` saves the Tự Đánh options in `chrome.storage.local`; `skill-preview.mjs` renders the learned-skill snapshot; `display-panel.mjs` holds the broadcast-filter switch and shows a Đồ họa nhẹ session's switch, which never locks the others since it changes only how the game window draws. Messages from `game/`, `runner/`, and `routines/` that reach the panel are Vietnamese too. |
| [`extension/routines/`](../extension/routines/) | Pure game rules: eligibility, an exact preview, unchanged-cost checks, and result verification. No browser APIs. |
| [`extension/runner/`](../extension/runner/) | Approval and task sequencing. Manual and automatic live runs share the native upgrade controller; the demo has its own fake adapter. `combat-run.mjs` keeps one Tự Đánh session going; `training-session.mjs` owns one account's training, its saved settings, and its walk back after a death, apart from any panel, which renders its snapshot; `return-trip.mjs` chains the walk, NPC price check, approval, and teleport legs of a trip; `skill-session.mjs` owns one account's skill read, manual quote, automatic upgrades with their notice watcher, and any uncertain-result lock; `dungeon-session.mjs` owns one account's saved phó bản queue, its run, and the map check; `dungeon-run.mjs` runs the queue's entries in turn, each once or, with Hết lượt, pass after pass as `routines/dungeon-queue.mjs` decides from Truyền Tống's attempt count, and chains each pass's clearing, boss, and exit sessions, or a floor chain's clearing, gate, and exit legs, with its phase rules in `routines/dungeon.mjs`; `mission-session.mjs` owns one account's Nhiệm vụ run, and `mission-run.mjs` chains its rounds from one read of the game's task store at a time, with the next-step rules in `routines/mission.mjs`; `daily-session.mjs` owns one account's Hàng ngày chain and its saved choices, and runs each enabled step by calling that routine's own session's `start` and waiting until it is no longer busy, then reads its final snapshot to decide, with the rules in `routines/daily.mjs`, whether the chain moves on or stops. `dailySteps` lists the steps as `{ id, label, start, busy, stop, end }` entries, so a new routine joins the chain with one entry. `gift-session.mjs` owns one account's Nhận quà run, which opens the game's gift windows and claims each gift through `game/gift-page.mjs`, with the gift rules in `routines/gift.mjs`. `escort-session.mjs` owns one account's Vận tiêu run and its saved choices, chaining walks, accepts, leads or follows, and hand-ins through `game/escort-page.mjs` from one read of the game's escort store at a time, with the next-step rules in `routines/escort.mjs`. `assassin-session.mjs` owns one account's Thích Khách run, its saved choices, and today's count of extra Mật Lệnh, chaining claims, accepts, reads of the Mật Lệnh, channel changes, walks, Tự Đánh fights against the one target, rerolls, and hand-ins through `game/assassin-page.mjs` from one read of the game's mission state at a time, with the next-step rules in `routines/assassin.mjs`. `arena-session.mjs` owns one account's Liên Đấu 3vs3 run and its saved choices: the three accounts of a team each run it and coordinate through `teamOf(api)`, the leader forming the game's team and registering, the members joining and agreeing, each fighting its matches with Tự Đánh and reading its Túi Liên Đấu, through `game/arena-page.mjs`, with the role, team, and fight rules in `routines/arena.mjs`. Without teammates (the extension) it is unavailable, and Hàng ngày has no step for it. `graphics-session.mjs` owns one account's Đồ họa nhẹ switch: while it is on, it applies the game's low graphics values through `game/graphics-page.mjs` every few seconds, so a login or reload gets them too, and it restores the originals when switched off. Losing the app's panel leaves it on; closing the account ends it. `account-sessions.mjs` builds them all for one account. |
| [`extension/game/`](../extension/game/) | Supported-origin checks, read-only snapshots, notification transport, fixture adapter, and authorized client actions. This is where build-specific knowledge lives. |

## Skill upgrade flow

```text
Manual preview + approval       New training notification
             |                             |
             |                   Resolve exact skill name
             +-------------+---------------+
                           |
              Read fresh state and check rules
                           |
               Check the same tab and character
                           |
              Submit once through the H5 client
                           |
                 Read back level and balances
```

- The isolated content script watches the DOM with a `MutationObserver`. It baselines existing notices, because the runner queues skills already fully trained at start from the skill snapshot, and reports new notices to the side panel through a port bound to the game document. It doesn't send game actions. There is no idle skill-list polling; a submitted action has a bounded read-back window.
- Read-only probes and the action adapter use Chrome's main-world scripting because the existing H5 client state lives there. The upgrade adapter uses the exposed callback when present, or the existing client sender on H5 desktop. It checks the connection and revalidates the quoted skill state without checking a build hash. It does not open another connection or replay a capture.
- Each account's skill session shares one live action controller between modes and only sends one skill upgrade at a time. Automatic mode is opt-in, shows the initial candidates without upgrading them, and requires zero chân khí. A one-time manual override allows an exact cost under 1,000. Neither route uses Võ Công Đơn.
- An unsupported action route, stale preview, ambiguous skill, unexpected menu or dialog, or an unverified result should block or pause the job. Stop prevents new actions but cannot undo a submitted one. Closing the panel, hiding the game tab, or navigating away ends the watcher session. It doesn't resume on its own.

## Desktop app

The user plays for a couple of hours and leaves accounts training the rest of the day. Chrome works against that:
- **Hidden tabs slow down.** Chrome pauses animation frames there, limits timers to about once a second, and after 5 minutes can cut chained timers to once a minute.
- **Hidden tabs can be unloaded.** Memory Saver can drop a hidden tab, which logs the game out.
- **Accounts share a login.** Accounts on one site share it, so each needs its own Chrome profile.

The app owns the engine, so it can switch all of this off per account. It also owns each account's routines, apart from whichever account is on screen.

```text
Electron main process        accounts, settings, metrics, keep-awake, and the relay below
├─ session host              one utility process: every account's Tự Đánh, walk back, Phó bản, Nhiệm vụ, Vận tiêu, Thích Khách, Liên Đấu 3vs3, Nhận quà, Hàng ngày, and Võ công sessions
└─ one window
    ├─ tab strip             a tab per account
    ├─ game view, per account    h5.mongchiton.vn/choi/, storage partition persist:<account>
    └─ one panel view        extension/side-panel/, showing the selected account's sessions
```

- **Sessions belong to accounts, not to the panel.** The session host builds one set of sessions per account with `runner/account-sessions.mjs`, the same builder the extension's panel uses, on that account's own `api` stand-in. It runs off main's event loop, with no queue or lock shared between accounts. Main does no gameplay work: it relays each script run, port message, and storage call to the account and game document it names, and a call for one account never waits on another's.
- **Shared code runs unchanged.** `game/`, `routines/`, and `runner/` only see the injected `api` object. The session host's stand-in for each account implements the subset they use:
  - `tabs.query` returns the account's game view.
  - `scripting.executeScript` runs a self-contained function with its arguments in the page's main world, with a new document ID per page load or crash. Work aimed at an earlier document is refused, never redirected to the new one.
  - `scripting.executeScript` with `files` runs extension scripts, such as the skill-notice watcher and the broadcast filter, in their own isolated world of the game page, as Chrome runs content scripts. The game view's preload gives that world the subset those scripts use: `runtime.onConnect` and read-only `storage.local` with `onChanged`. Chromium already defines `chrome` there, so the preload exposes it under another name and main wraps each file to see it as `chrome`. The game's own scripts can't reach it.
  - `tabs.connect` opens a port that main relays between the session host and the game page. Port IDs are per account. A new page, a refused connection, or a stopped session host ends it, as a closed tab does in Chrome. Switching the panel to another account doesn't.
  - `storage.local` is a file per account, and `storage.session` lives in memory. Changes to `storage.local` reach the game page's `onChanged`.
  - `permissions` are always granted, because the app only loads the game.
  - Main injects the broadcast filter into every game page once it is parsed, in place of the extension's registered content script.
- **One panel shows the selected account.** The window has one panel view, not one per account. Selecting a tab shows that account's game and points the panel at its sessions: the panel gets their latest snapshots and renders the same controls as the extension, with stand-ins that send each action to the host as a plain command. It never runs game scripts or holds ports, and the panel bridge carries only the account's storage, the app's version, and session commands. Each showing is numbered. Stop, cancel, and saving settings go to the account the control was rendered for, even after a switch; starting, approving, or spending must match the account and showing still on screen, or it is refused. The host sends updates only for the shown account, so a late update from one account can't paint over another. The controls mount once and show each account in place, changing only what differs, and status updates do the same: stats change only their text, and log rows are built only while the log is open. When the panel already has an account's latest snapshots, it shows them at once on a switch; main knows this because the host says once when a hidden account changes. Otherwise the panel stays hidden until the host sends them, so nothing stale or of another account shows. Unsent panel state, such as a half-typed setting, isn't kept across a switch.
- **Switching never touches a game.** It doesn't reload, recreate, park, or slow any game view or routine, and minimizing the window doesn't either.
- **Losing the panel stops everything.** If the panel reloads or its renderer crashes, no account has a Stop control left, so main tells the host and every account's Hàng ngày chain, training, trip, phó bản run, mission run, Vận tiêu, Thích Khách, Liên Đấu 3vs3, Nhận quà, and automatic upgrades stop, and any pending quote is dropped. Nothing starts again on its own. If the session host itself stops, every routine has stopped with it: ports to the game pages end, combat leases run out, and a new host starts with every session off. Game pages and logins are kept.
- **Background accounts run at full speed without drawing.** The app starts Chromium with background timer throttling, renderer backgrounding, occluded-window backgrounding, and intensive wake-up throttling turned off. An account you aren't looking at stays hidden to the page, so it draws nothing. Its timers keep full speed, so the game advances on its own timer fallback (see [official automation](findings/official-automation.md)) and Tự Đánh keeps its 80 ms step. You start routines on the visible account, and they keep running after you switch away. The stand-in sets `api.host.hiddenPagesRunFullSpeed`, which isn't part of Chrome. With it, page routines may start or keep going on a hidden account, so a phó bản's next phase or a walk back after a death goes on there. Chrome has no such flag, so in the extension these routines still need a visible game tab.
- **Accounts can work together without waiting on each other.** Routines that need several accounts, such as Liên Đấu 3vs3 (Arena 3v3), share state through a small channel in the session host (`app/team.mjs`). Each account's stand-in carries its member as `api.host.team`, which isn't part of Chrome. A routine publishes a few plain fields for its account: character name, server, map, party ID, and a phase in its own words. It reads a teammate by character name, subscribes to changes, or waits until a teammate's state passes a test, with a timeout and a stop signal. A teammate no other account names, named by two accounts, on another server, or removed reads as unavailable. Removing an account only makes it unavailable to its teammates; their routines go on. There is no shared queue or lock: publishing and reading touch only the channel's map, and listeners run later, so no account waits on another. Shared code reaches it through `teamOf(api)` in `runner/team.mjs`. The extension runs one account, so it gets a stand-in there where no teammate is ever available, and routines check `teamOf(api).available` before offering anything that needs teammates. Panel commands still go to the account and showing they were rendered for.
- **One account, one login.** Each account has its own storage partition, so logins never mix. The user logs in by hand in that account's tab. Removing an account asks first, then closes its views and deletes its partition data and settings file.
- **The computer stays awake** while any routine runs.

**Go/no-go:** a supervised [before and after run](development.md#gono-go-run) of three accounts on a 4 GB machine for two hours each, with the same spots, settings, and schedule of switching and minimizing. It is the single panel's release gate, and it passes when:
- total memory stays under about 3.5 GB without climbing,
- switching and minimizing cause no reload, disconnect, or stall, and progress and logs are intact,
- and hidden accounts gain EXP at about the visible account's rate, comparable to the before run.

The [desktop benchmark](development.md#desktop-benchmark) measures the single panel's saving on placeholder pages; it doesn't replace this run.

If memory fails, background accounts can later move to a headless run of the game's own code, and the visible account stays as it is.

**Rejected:**
- **Tauri:** on macOS it uses Safari's engine, which behaves differently and throttles hidden views with no way to turn it off.
- **Our own protocol client:** it would rebuild the game client, break with every build, and open its own connection.

See [client findings](findings/game-client.md) for the version-specific evidence, [official automation](findings/official-automation.md) for the launcher and the game's background mode, and [development](development.md) for the verification workflow.
