# Mộng Chí Tôn Companion: developer preview

The demo runs entirely in the side panel with a fake character. No offline game install, server, or build step is needed. The compatibility check and learned-skill preview are read-only. The separate real upgrade control supports the exposed upgrade callback and, on live desktop build `0d9fd47ae15f`, an experimental route using the game's existing client sender. Manual upgrades require explicit approval. Notification auto-upgrade is a separate, off-by-default session.

## Load and try it

1. Open `chrome://extensions` in Chrome 116 or later and enable **Developer mode**.
2. Click **Load unpacked** and choose this `extension/` directory. Pin **Mộng Chí Tôn Companion** from Chrome's Extensions menu, then click its toolbar icon to open the side panel.
3. Click **Dry run**. It should show level 4 → 5 for 400 đồng. **Approve demo upgrade** verifies the simulated level and charge. **Take over** clears a pending approval. **Reset demo** returns to the starting state.
4. After editing the source, reload the extension from `chrome://extensions`, then open the panel again. The demo resets when the panel is recreated.

## Check the real game, without changing it

Open an already signed-in character in `https://h5.mongchiton.vn/choi/` and click **Check active game tab** in the side panel. If Chrome has withheld tab access, click **Allow access to H5 site** and accept the site-only permission to retry. This permission is optional and can be revoked in Chrome's extension settings. On a self-hosted instance at port 3100, click the extension's toolbar icon while on the game tab to grant temporary tab access. Share the yes/no flags if you want help interpreting them. The probe runs only on request and does not read credentials, send a socket message, or call the upgrade function. Its output is not proof that the costs, eligibility rules, or action match the live game. A **No** for the upgrade callback is expected on desktop. Use **Preview real upgrade** to check whether the separate desktop route is available.

To compare actual values, click **Read learned skills** and choose a skill. The snapshot lists its current level, required character level, đồng cost, and chân khí cost without Võ Công Đơn. Missing or inconsistent costs appear as **Unknown**. Open Võ công manually to compare the same skill; choosing a skill in the extension does not select it in the game. Refresh the snapshot after a level or training change.

## Approve one real upgrade on a supported client

On a supported client, pick a learned skill, click **Preview real upgrade**, and check the name, current and next levels, and exact đồng cost. The desktop sender path displays **Desktop menu-free** in the preview. Click **Approve real upgrade once** within 30 seconds or cancel it. The extension rechecks the same skill, character, tab, action path, and cost before submitting. It will not use Võ Công Đơn. By default the chân khí cost must be zero. For a single test, select the skill and check **Allow less than 1.000 chân khí for this test only** before opening the preview. You can approve an exact cost of 1 to 999 only if the extension confirms the balance. The option resets as soon as you prepare that preview. If the desktop build is unknown or the connection has closed, it stops without falling back to menu clicks.

Keep the tab visible with Võ công and game dialogs closed. If the new level and charges can't be verified, check them yourself before trying again. For a test that uses chân khí, verification includes that deduction. No retry is sent. This path has been tested with fixtures, not with a real upgrade. The publisher's rules for extension-assisted actions have not been verified.

## Automatically upgrade new training notices

Reload the extension, open the companion on your active game tab, and click **Start auto-upgrade**. The initial scan shows ready candidates without upgrading them. After that, a new **Độ luyện ... đã đạt tối đa** notice can trigger a single menu-free upgrade if the named skill still meets the level and balance checks and costs exactly zero chân khí. The manual test allowance never applies here. The watcher does not poll the skill list, open Võ công, or retry an unverified result.

Keep the side panel and the game tab visible. Use **Stop auto-upgrade** to stop new actions. Closing the panel, hiding or leaving the game tab, or reloading ends the session. An already submitted upgrade cannot be undone. Don't run the standalone `skill-upgrader.js` at the same time. If the watcher pauses, inspect the status before restarting. The publisher's rules on unattended upgrades have not been verified.

## Checks

From the repo root:

```sh
node --test *.test.js
```

`companion.test.js` covers the demo runner and read-only probe. `native-upgrade.test.js` covers one-shot callback and desktop submissions, the build and connection checks, stale or cancelled approvals, and missing verification. `notification-upgrades.test.js` covers the observer, startup scan, zero-cost rules, duplicate notices, and stopping. See [the source trace](../docs/tasks/001-feasibility.md) for the assumptions behind the probe and [Task 001](../docs/tasks/001-menu-free-skill-upgrade.md) for the self-hosted upgrade milestone. Passing the demo does not complete that milestone.
