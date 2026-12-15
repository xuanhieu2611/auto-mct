# Mộng Chí Tôn Companion: developer preview

The demo runs entirely in the side panel with a fake character. No offline game install, server, or build step is needed. The compatibility check and learned-skill preview are read-only. The separate real upgrade control supports the exposed upgrade callback and, on live desktop build `0d9fd47ae15f`, an experimental route using the game's existing client sender. Manual upgrades require explicit approval. Notification auto-upgrade is a separate, off-by-default session.

## Load and try it

1. Open `chrome://extensions` in Chrome 116 or later and enable **Developer mode**.
2. Click **Load unpacked** and choose this `extension/` directory. Pin **Mộng Chí Tôn Companion** from Chrome's Extensions menu, then click its toolbar icon to open the side panel.
3. Open **Tools & demo** and click **Dry run**. It should show level 4 → 5 for 400 đồng. **Approve demo** verifies the simulated level and charge. **Take over** clears a pending approval. **Reset** returns to the starting state.
4. After editing the source, reload the extension from `chrome://extensions`, then open the panel again. The demo resets when the panel is recreated.

## Check the real game, without changing it

Open an already signed-in character in `https://h5.mongchiton.vn/choi/` and click **Tools & demo → Check game tab** in the side panel. If Chrome has withheld tab access, click **Allow H5 access** and accept the site-only permission to retry. This permission is optional and can be revoked in Chrome's extension settings. On a self-hosted instance at port 3100, click the extension's toolbar icon while on the game tab to grant temporary tab access. Share the yes/no flags if you want help interpreting them. The probe runs only on request and does not read credentials, send a socket message, or call the upgrade function. Its output is not proof that the costs, eligibility rules, or action match the live game. A **No** for the upgrade callback is expected on desktop. Use **Preview upgrade** to check whether the separate desktop route is available.

To compare actual values, click **Read skills** and choose a skill. The snapshot lists its current level, required character level, đồng cost, and chân khí cost without Võ Công Đơn. Missing or inconsistent costs appear as **Unknown**. Open Võ công manually to compare the same skill; choosing a skill in the extension does not select it in the game. Refresh the snapshot after a level or training change.

## Approve one real upgrade on a supported client

On a supported client, pick a learned skill, click **Preview upgrade**, and check the skill name, current and next levels, and exact costs. Click **Approve once** within 30 seconds or cancel it. The extension rechecks the same skill, character, tab, action path, and cost before submitting. It will not use Võ Công Đơn. By default the chân khí cost must be zero. For a single test, select the skill, open **Test options**, and check **Allow up to 999 chân khí once** before opening the preview. You can approve an exact cost of 1 to 999 only if the extension confirms the balance. The option resets as soon as you prepare that preview. If the desktop build is unknown or the connection has closed, it stops without falling back to menu clicks.

Keep the tab visible with Võ công and game dialogs closed. If the new level and charges can't be verified, check them yourself before trying again. For a test that uses chân khí, verification includes that deduction. No retry is sent. User-run live tests reported verified one-shot desktop upgrades. See the [client findings](../docs/findings/game-client.md) for the results and limits. The publisher's rules for extension-assisted actions have not been verified.

## Automatically upgrade trained skills

Reload the extension, open the companion on your active game tab, and turn on the **Auto-upgrade** switch. The initial scan queues skills that are already fully trained, since the game won't repeat their notice until they are upgraded. After that, each new **Độ luyện ... đã đạt tối đa** notice queues the named skill. Each queued skill is re-read and gets a single menu-free upgrade only if it still meets the level and balance checks and costs exactly zero chân khí. The manual test allowance never applies here. The watcher does not poll the skill list, open Võ công, or retry an unverified result. Custom Tự Đánh can keep casting and picking up loot during automatic upgrades. The watcher rechecks the current cost and available đồng before submitting, then verifies that the intended skill gained exactly one level. It does not measure the net đồng deduction because combat and loot can change the balance. Manual approvals still require stopping training and verify the exact deduction.

After starting, you can switch tabs or apps. Keep Chrome running and leave the game tab and side panel open. Chrome may delay or suspend background work. Turn the switch off, or use **Upgrade** in the running bar, to stop new actions. Closing the panel or game tab, navigating away from the game, or reloading ends the session. Manual upgrades still require the active, visible game tab. An already submitted upgrade cannot be undone. Don't run the [standalone skill upgrader](../tools/legacy/README.md#skill-upgrader) at the same time. If the watcher pauses, inspect the status before restarting. The watcher passed a Chrome fixture; live notification-driven operation has not yet been verified. The publisher's rules on unattended upgrades have not been verified.

## Try custom Tự Đánh

1. Turn off the game's built-in **Tự Đánh** and any other automation, then put attack skills on hotbar keys **1–0**. Any of the support skills below on the hotbar are used automatically.
2. Choose **Chỉ đánh quái** (default, only normal monsters) or **Mọi mục tiêu** (any valid target the game allows, including players). The mode is fixed for each session and does not change your in-game PK setting. The game's PK rules still apply to AoE damage in either mode. In **Mọi mục tiêu**, a player who attacks you becomes the target until they fall, leave the training area, or can no longer be attacked under your PK setting. Training then goes back to normal target selection. Attacks are detected from H5's own `combat:swing` and `combat:hit` events, which name the attacker.
3. Optionally check **Nhặt đồ**. Select any of **Đồng**, **Trang bị**, **Nhiệm vụ**, **Thuốc**, **Nguyên liệu**, and **Khác**. Equipment can be filtered by minimum required level, minimum quality, and whether it matches your sect or has no sect requirement. Pickup is off by default and the settings are fixed during a session.

   These options sit behind the line under **Start**, which sums up what is on. Click it to change them. The panel saves them in this Chrome profile and restores them next time. **Mọi mục tiêu** and **Hồi sinh** are highlighted in that line whenever they are on.
4. Click **Start training** on the active game tab. You can then switch tabs or use another app. Keep Chrome running and leave the game tab and side panel open. Chrome can slow or suspend background tabs, so this is not the same as offline training. The trainer keeps its current target whenever it can hit it with a ready, affordable skill. If it can't, it favors the nearest eligible target it can hit immediately. If nothing can be hit now, it keeps the current target if valid or picks the nearest eligible one inside the training area. The area extends **Training range** tiles on each axis from the starting spot: 20 by default, 1 to 100 allowed, like the game's own Tự Đánh setting. Targets and fighting back use this area. The trainer rotates among ready, affordable attacks that can reach the target, so it can fire a ranged skill instead of walking for a shorter-range one. If it needs to approach, it uses a route that stays in the area. It re-checks targets while walking and can cut an approach short for a shot. It skips a target for 3 seconds if its route would leave the area. Only auto-pickup can take you past the training boundary, and only within its 2-tile margin. Otherwise, ending up outside the training area stops training.
5. Click **Stop training**, move, or use an attack to take over. Opening your bag, Nhân vật, or Võ công and typing in chat don't stop training. A pop-up does not stop a running trainer. If the game temporarily blocks actions, training waits and resumes without a restart. Close blocking dialogs before starting a new session or using automatic revival. An already queued cast, ongoing walk, or submitted pickup may finish. There is no session time limit. If no target is in range or MP is too low, training waits and resumes when it can. A route with no progress for 8 seconds is abandoned so the trainer can pick another target. If the walk back from the pickup margin stalls, training stops. Low HP alone does not stop training. A map change, lost connection, closing or navigating away from the game, or closing the side panel still stops it.

Optionally check **Hồi sinh tại chỗ bằng Hoa Hồng** before starting. With it enabled, the trainer uses the game's normal **Hồi sinh** button once per death, which can spend a Hoa Hồng (or revive for free if the game allows it). With it off, the trainer waits for you to choose. Training resumes after a confirmed in-place revive, whether you clicked **Hồi sinh** or the trainer did. Returning to town ends the session. If auto-revive is unavailable or its result is uncertain, training stops and leaves the game's revive choices and countdown alone. It never buys roses or chooses **Về thành**.

The loop follows the [offline server's rotation and range policy](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline/blob/c1f38282bf2d18868fffe0cd448fbe3ee4e3debd/mongchiton-runtime/server/src/gameplay/auto.cjs), and uses the browser client's own route finding, walk, halt, and skill routine. It casts only when the target is in reach, so the client doesn't start its own approach, which would re-path after a moving target. It doesn't wait for damage between casts. The Chrome fixture passed; live performance, slot 1 AoE approach, and all-target selection against real players are still unverified. The trainer supports the inspected H5 build `0d9fd47ae15f` and compatible localhost instances. If Chrome has withheld live site access, use **Read skills** → **Allow H5 access** first.

### One-shot farming

Enable **One-shot farming** before starting if one skill usually kills a monster. When H5 sends a cast, Tự Đánh skips that monster for 1.5 seconds and looks for another ready shot, without waiting for damage or a kill. If it already has another shot, it takes it before walking. Otherwise, it walks inside the fixed training square to attract more monsters. A survivor can be targeted again after the skip expires. In **Mọi mục tiêu**, players aren't skipped after a shot and retaliating against an attacker still takes priority. AoE targeting is unchanged.

A ready shot can interrupt a patrol without waiting for the walk to finish. When the target is safely in range from the current position and the next waypoint, the trainer can queue the shot while walking and let H5 stop and fire. It does not start another walk while that cast is queued, and stops training if H5 tries to chase the target instead. For shots near the edge of skill range, it stops and checks range before casting. Buffs and heals still take priority. If pickup is enabled, the walk after a shot or at the end of a patrol leg goes to a wanted drop instead of the next patrol point. Shots fire exactly as on a patrol, so only the walk's destination changes. To compare training speed, use the same spot and skills with pickup off. See the [live movement pilot](../docs/findings/training-xp.md#one-shot-movement-comparison) for EXP/min and attack casts/min at one farming spot.

### How buffs and heals work

Support skills cast on yourself, ahead of the next attack, and never select a target.

- **Buffs:** Chiến Ý Kích Ngang, Võ Thần Lâm Thể, Phá Huyết Cuồng Sát, and Ngưng Huyết Ly Hồn are recast when their buff is missing or has less than 5 seconds left. The trainer reads the remaining time from the client's own buff list, where each buff shares its skill's ID. If a cast buff doesn't appear within 3 seconds, training stops instead of paying for it again.
- **Heals:** Cách Không Độ Khí and Từ Hàng Phổ Độ are cast only while HP is below 80%, at most once per second so HP can update.

Skills are recognized by ID, not by slot. Other non-attack skills on the hotbar are ignored. A support skill is skipped while it's on cooldown or costs more MP than you have.

### How pickup works

The [VLCM-Offline drop logic](https://github.com/zhaduchanhzz/Vo-lam-chi-mong-Offline/blob/c1f38282bf2d18868fffe0cd448fbe3ee4e3debd/mongchiton-runtime/server/src/gameplay/drops.cjs) checks loot before its next attack. The extension does the same after any queued cast finishes. It uses H5's normal click-to-pick action for the nearest eligible drop within **Training range + 2 tiles** on each axis from the same starting spot. For example, range 6 can pick up scattered drops out to 8 tiles, but only targets enemies within 6. Pickup routes that would leave the wider area are halted. After a pickup attempt outside the training area, the trainer walks back inside the edge before approaching any target. If there's no route back within the pickup margin, training stops.

In both modes, the walk to a drop and the walk back from the margin work like a One-shot patrol leg. A ready shot at a target already in range is queued on the move or fired after a brief stop, ready follow-up shots go first, and the walk then resumes from that tile. One-shot farming starts a loot walk where it would start a patrol leg. Standing still starts it before the next shot, since that mode has no patrol. While wanted drops remain, the trainer stays with them: between pickups it only fires at what is in range, without patrolling, approaching a target, or walking back from the margin, and a ready drop cuts a patrol leg short. Normal training resumes once every wanted drop has been picked up or tried. A loot trip never approaches or chases a target. H5 keeps the drop queued through the shots and picks it up when the character steps onto its tile. A trip is abandoned, and not retried, only after 3 seconds of walking without getting closer to the drop, or if H5 never starts the walk. Time spent standing to fire doesn't count. It skips known protected drops and doesn't repeatedly try a denied or unreachable drop. H5 doesn't expose drop ownership in advance, so an item can still be refused by the server.

Filtered pickup uses the client's item definitions and skips items it can't yet classify. Categories are inferred from H5 item kinds and medicine metadata, not the offline server's private drop tables. With all categories selected and no equipment rules, item metadata isn't needed. The H5 pickup path was traced in the client and tested with fixtures, not yet with a live pickup.

## Walk back to a saved spot

Use this after a death sends you back to Tương Dương. You'll need to revive yourself first.

1. On the spot you want to come back to, click **Return to spot → Remember this spot**. Starting **Tự Đánh** also saves its starting spot. The spot belongs to that character and server. It stays saved after you close the panel, until Chrome restarts.
2. Later, on the same character, click **Go back**. The panel asks the game's own auto-travel (`travel:to`) to walk to that exact tile. This is the same route finder used by the world map's walk and the underlined task links. It crosses maps only through portals, and the game's **Tự tìm đường** banner shows progress. It never uses the paid world-map flight.
3. When the game reports arrival, the panel checks the map and tile. It reports arrival only on the saved map within 2 tiles. Otherwise it says how far away the character stopped.

**Stop trip**, the in-game **Hủy**, moving yourself, dying, a server position correction, a stuck portal, or a stalled walk ends the trip. The trip is not retried. Closing the panel or hiding the game tab also cancels it. A trip that runs over 10 minutes is cancelled too. The start is refused while Tự Đánh, the game's built-in Tự Đánh, another auto-travel, or the standalone scripts are running.

### Cổ Mộ Mật Thất

No portal leads into Cổ Mộ Mật Thất 1–5. Players enter through **Truyền Tống** in Tương Dương: choose **Cổ Mộ Mật Thất**, then the floor. Floors 1 and 2 are free; others may cost đồng. For a spot on one of those floors, **Go back** does the same thing:

1. It walks up to Truyền Tống with the game's auto-travel.
2. It talks to the NPC with the game's normal NPC click. It reads your saved floor's entry from the NPC's menu: name, level range, open state, and exact đồng cost. The in-game dialog stays closed, and nothing is sent yet.
3. Like the in-game Cổ Mộ panel, a free floor goes straight on. For a floor that costs đồng, the panel shows the floor, level range, cost, and your đồng. Click **Approve teleport** within 30 seconds, or **Cancel**. A closed floor, too low a level, or not enough đồng stops the trip first.
4. It reads the menu again. It sends one teleport only if the cost and requirements are unchanged. A free floor must still be free. It uses the client's own sender, the same one the in-game Cổ Mộ Mật Thất panel calls after its cost prompt. It then waits for the new map. A refusal or an unconfirmed teleport stops the trip, and nothing is retried. **Stop trip** can't undo a teleport that was already sent.
5. On the floor, it walks to the saved tile.

If you're already on the saved floor, it just walks. Any other map without a walking route is refused. If the game offers to walk to a teleport NPC instead, that detour is cancelled.

Only live build `0d9fd47ae15f` and compatible localhost instances are supported. A static trace of the live script found the same `travel:to` handler, its `travel:started` and `travel:ended` events, and portal-only stepping. It also found the NPC menu's `npc:menu-open` event and its teleport sender. Node and isolated-Chrome fixtures passed, including the paid teleport. User-run live tests (2026-12-12) reported that walking back and the free Cổ Mộ Mật Thất teleport work. A floor that costs đồng hasn't been tested live.

## Hide player broadcasts

The game shows a stream of yellow lines about other players across the top of the screen, such as **Chúc mừng ' … ' đạt [' Số liên trảm … '], nhận được tpoint khóa và sinh lực.** and **hạ gục liên tiếp N người chơi** kill streaks. The extension hides these by default. Other messages in that feed and the training notices on the right stay visible. Turn it off under **Tools & demo → Hide player broadcasts**. The switch is saved in this Chrome profile and applies right away.

The filter only restyles the game's own lines. Hidden lines keep their place and timing, and the game still removes them. It applies to the open game tab when the panel opens. With **Allow H5 access** granted, it also applies on every H5 page load, even with the panel closed.

## Checks

From the repo root, run `npm run check` and `npm test`. The [extension tests](../tests/extension/) cover skill upgrades, notification watching, and combat rotation and stops. See [development and verification](../docs/development.md) for the workflow and [Task 001](../docs/tasks/001-menu-free-skill-upgrade.md) for the original self-hosted milestone.
