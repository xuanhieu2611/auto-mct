# Architecture

Auto MCT has two shells over one automation core:

- **The Manifest V3 Chrome extension** runs in the user's Chrome.
- **The [desktop app](#desktop-app)** (in progress) hosts the same game page and panel in Electron.

In both, the original H5 client renders the game and owns the logged-in connection. There is no Auto MCT backend, bundled game client, or separate login. The standalone scripts are references, not dependencies.

## Parts and responsibilities

| Part | Responsibility |
| --- | --- |
| [`extension/manifest.json`](../extension/manifest.json), `background.js` | Permissions, opening the side panel from the toolbar, and registering the cosmetic broadcast filter. They do not run gameplay jobs. |
| [`extension/side-panel/`](../extension/side-panel/) | The panel is in Vietnamese, with a tab per feature (see the [vocabulary](vocabulary.md)). `panel.mjs` mounts the sections and lets only one of training, a phó bản run, a trip, or a manual upgrade control the character. `ui.mjs` runs the tabs and the running bar, `view.mjs` shows the [developer view](development.md#developer-view) in a source checkout, and `access-panel.mjs` asks for Chrome site access until it is granted. `demo-panel.mjs` owns the simulated flow; `skill-panel.mjs` shows a Võ công session's manual and automatic upgrade controls; `dungeon-panel.mjs` shows a Phó bản session; `combat-panel.mjs` and `travel-panel.mjs` show a training session's Tự Đánh and walk-back controls and pass the player's actions to it, and `training-settings.mjs` saves the Tự Đánh options in `chrome.storage.local`; `skill-preview.mjs` renders the learned-skill snapshot; `display-panel.mjs` holds the broadcast-filter switch. Messages from `game/`, `runner/`, and `routines/` that reach the panel are Vietnamese too. |
| [`extension/routines/`](../extension/routines/) | Pure game rules: eligibility, an exact preview, unchanged-cost checks, and result verification. No browser APIs. |
| [`extension/runner/`](../extension/runner/) | Approval and task sequencing. Manual and automatic live runs share the native upgrade controller; the demo has its own fake adapter. `combat-run.mjs` keeps one Tự Đánh session going; `training-session.mjs` owns one account's training, its saved settings, and its walk back after a death, apart from any panel, which renders its snapshot; `return-trip.mjs` chains the walk, NPC price check, approval, and teleport legs of a trip; `skill-session.mjs` owns one account's skill read, manual quote, automatic upgrades with their notice watcher, and any uncertain-result lock; `dungeon-session.mjs` owns one account's phó bản run and map check; `dungeon-run.mjs` chains a phó bản's clearing, boss, and exit sessions, or a floor chain's clearing, gate, and exit legs, with its phase rules in `routines/dungeon.mjs`. |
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
- Read-only probes and the action adapter use Chrome's main-world scripting because the existing H5 client state lives there. The separate action path is pinned on desktop to the inspected build and uses the client's existing sender. It does not open another connection or replay a capture.
- Each account's skill session shares one live action controller between modes and only sends one skill upgrade at a time. Automatic mode is opt-in, shows the initial candidates without upgrading them, and requires zero chân khí. A one-time manual override allows an exact cost under 1,000. Neither route uses Võ Công Đơn.
- An unsupported action route, stale preview, ambiguous skill, unexpected menu or dialog, or an unverified result should block or pause the job. Stop prevents new actions but cannot undo a submitted one. Closing the panel, hiding the game tab, or navigating away ends the watcher session. It doesn't resume on its own.

## Desktop app

The user plays for a couple of hours and leaves accounts training the rest of the day. Chrome works against that:
- **Hidden tabs slow down.** Chrome pauses animation frames there, limits timers to about once a second, and after 5 minutes can cut chained timers to once a minute.
- **Hidden tabs can be unloaded.** Memory Saver can drop a hidden tab, which logs the game out.
- **Accounts share a login.** Accounts on one site share it, so each needs its own Chrome profile.

The app owns the engine, so it can switch all of this off per account.

```text
Electron main process      accounts, settings, metrics, keep-awake
└─ one window, a tab per account
    ├─ game view           h5.mongchiton.vn/choi/, storage partition persist:<account>
    └─ panel view          extension/side-panel/ unchanged, with the app's `api` stand-in
```

- **Shared code runs unchanged.** `game/`, `routines/`, `runner/`, and `side-panel/` only see the injected `api` object. The app's stand-in implements the subset they use:
  - `tabs.query` returns the account's game view.
  - `scripting.executeScript` runs a self-contained function with its arguments in the page's main world, with a new document ID per page load.
  - `scripting.executeScript` with `files` runs extension scripts, such as the skill-notice watcher and the broadcast filter, in their own isolated world of the game page, as Chrome runs content scripts. The game view's preload gives that world the subset those scripts use: `runtime.onConnect` and read-only `storage.local` with `onChanged`. Chromium already defines `chrome` there, so the preload exposes it under another name and main wraps each file to see it as `chrome`. The game's own scripts can't reach it.
  - `tabs.connect` opens a port that main relays to the game page. A new page, a refused connection, or a reloaded panel ends it, as in Chrome.
  - `storage.local` is a file per account, and `storage.session` lives in memory. Changes to `storage.local` reach the game page's `onChanged`.
  - `permissions` are always granted, because the app only loads the game.
  - Main injects the broadcast filter into every game page once it is parsed, in place of the extension's registered content script.
- **Background accounts run at full speed without drawing.** The app starts Chromium with background timer throttling, renderer backgrounding, occluded-window backgrounding, and intensive wake-up throttling turned off. An account you aren't looking at stays hidden to the page, so it draws nothing. Its timers keep full speed, so the game advances on its own timer fallback (see [official automation](findings/official-automation.md)) and Tự Đánh keeps its 80 ms step. You start routines on the visible account, and they keep running after you switch away. The stand-in sets `api.host.hiddenPagesRunFullSpeed`, which isn't part of Chrome. With it, page routines may start or keep going on a hidden account, so a phó bản's next phase or a walk back after a death goes on there. Chrome has no such flag, so in the extension these routines still need a visible game tab.
- **One account, one login.** Each account has its own storage partition, so logins never mix. The user logs in by hand in that account's tab. Removing an account asks first, then closes its views and deletes its partition data and settings file.
- **The computer stays awake** while any routine runs.

**Go/no-go:** run three accounts on a 4 GB machine for two hours, one visible and two hidden. It passes when:
- total memory stays under about 3.5 GB without climbing,
- hidden accounts gain EXP at about the visible account's rate,
- and nothing stalls or unloads.

If memory fails, background accounts can later move to a headless run of the game's own code, and the visible account stays as it is.

**Rejected:**
- **Tauri:** on macOS it uses Safari's engine, which behaves differently and throttles hidden views with no way to turn it off.
- **Our own protocol client:** it would rebuild the game client, break with every build, and open its own connection.

See [client findings](findings/game-client.md) for the version-specific evidence, [official automation](findings/official-automation.md) for the launcher and the game's background mode, and [development](development.md) for the verification workflow.
