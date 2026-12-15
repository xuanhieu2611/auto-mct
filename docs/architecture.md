# Architecture

Auto MCT is a Manifest V3 Chrome extension. The original H5 client still renders the game and owns the logged-in connection. There is no Auto MCT backend, bundled game client, or separate login. Keep the extension as the main product; the standalone scripts are references, not dependencies.

## Parts and responsibilities

| Part | Responsibility |
| --- | --- |
| [`extension/manifest.json`](../extension/manifest.json), `background.js` | Permissions, opening the side panel from the toolbar, and registering the cosmetic broadcast filter. They do not run gameplay jobs. |
| [`extension/side-panel/`](../extension/side-panel/) | `panel.mjs` mounts the sections and lets only one of training, a phó bản run, a trip, or a manual upgrade control the character. `demo-panel.mjs` owns the simulated flow; `skill-panel.mjs` coordinates the real upgrade controls and their shared runner; `combat-panel.mjs`, `dungeon-panel.mjs`, and `travel-panel.mjs` drive Tự Đánh, Phó bản, and Return to spot, and `training-settings.mjs` saves the Tự Đánh options in `chrome.storage.local`; `skill-preview.mjs` renders the learned-skill snapshot; `display-panel.mjs` holds the broadcast-filter switch. |
| [`extension/routines/`](../extension/routines/) | Pure game rules: eligibility, an exact preview, unchanged-cost checks, and result verification. No browser APIs. |
| [`extension/runner/`](../extension/runner/) | Approval and task sequencing. Manual and automatic live runs share the native upgrade controller; the demo has its own fake adapter. `combat-run.mjs` keeps one Tự Đánh session tied to the open panel; `return-trip.mjs` chains the walk, NPC price check, approval, and teleport legs of a trip; `dungeon-run.mjs` chains a phó bản's clearing, boss, and exit sessions, with its phase rules in `routines/dungeon.mjs`. |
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
- The side panel shares a live action controller between modes and only sends one skill upgrade at a time. Automatic mode is opt-in, shows the initial candidates without upgrading them, and requires zero chân khí. A one-time manual override allows an exact cost under 1,000. Neither route uses Võ Công Đơn.
- An unsupported action route, stale preview, ambiguous skill, unexpected menu or dialog, or an unverified result should block or pause the job. Stop prevents new actions but cannot undo a submitted one. Closing the panel, hiding the game tab, or navigating away ends the watcher session. It doesn't resume on its own.

See [client findings](findings/game-client.md) for the version-specific evidence and [development](development.md) for the verification workflow.
