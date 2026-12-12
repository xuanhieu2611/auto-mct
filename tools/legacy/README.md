# Legacy browser scripts

These standalone prototypes are not part of the [Chrome extension](../../extension/README.md). From the repo root, run `cd tools/legacy` before using the commands below. The commands use Bash or Zsh. Pick the intended game tab only and do not run competing automation at the same time.

## Mission bot

`daily-mission-auto.js` supports daily and weekly missions in the existing game tab. It runs locally in that tab; closing or reloading the tab stops it. Use the on-screen Stop button to stop it, and inspect the game before using Continue after a pause.

Select the game tab with `chrome-devtools-axi pages` and `selectpage <id>` if needed. With Chrome remote debugging enabled, start the daily bot as before:

```sh
CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "$(< daily-mission-auto.js)"
```

To start the weekly bot instead:

```sh
CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "() => ($(< daily-mission-auto.js))('weekly')"
```

Only one mission bot can run at a time. The weekly tracker was observed as task 3001, with 200 missions and a combat objective. The weekly mission panel has been observed and is accepted at its existing reward level without spending consumables. Weekly NPC flows and other objectives have not been fully verified. The bot stops on unrecognized objectives, confirmations, or unexpected weekly panels. Supervise the first run. The experimental collection path can interact with a merchant and confirm a matching purchase prompt without verifying the cost; stop the script and handle collection manually. Weekly item submission requires manual inspection. An absent tracker stops the bot rather than confirming completion.

Check syntax with `node --check daily-mission-auto.js`. See the [mission findings](../../docs/findings/missions.md) for the observed flows and limitations. Game rules concerning automation have not been verified.

## Skill upgrader

`skill-upgrader.js` is a separate watcher for the notification `Độ luyện ... đã đạt tối đa, hãy thăng cấp!`. It searches Phái, Giang Hồ, and Kỹ năng khác for the exact skill name, then upgrades once only if the displayed chân khí cost is zero. It permits the displayed đồng cost, but stops for unknown requirements, a selected Võ Công Đơn option, or an unverified level change. It never sends a direct server request. The watcher waits while other recognized game windows are open and until 15 seconds after your last input. If you interact during a search, it waits for 15 seconds of inactivity and retries up to three times. It can reuse the skill panel it opened, but waits for other game windows to close; if you interacted with its skill panel, it leaves that panel open after upgrading. Unexpected dialogs are never confirmed. If an upgrade was already sent when an interruption occurs, it stops instead of retrying an uncertain transaction. It may not recognize every game window, skill layout, or cost format.

With the game tab selected, start it with:

```sh
CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "$(< skill-upgrader.js)"
```

Use the on-screen **Stop skill upgrader** control to stop it. Closing or reloading the tab also stops it. Supervise the first upgrade; this flow has not yet been tested on an eligible skill. Avoid running it alongside other automation that operates game menus.

Check syntax with `node --check skill-upgrader.js` and retry behavior with `node --test ../../tests/legacy/skill-upgrader.test.js`.

## PvE auto-trainer

`auto-train.js` trains around the starting spot using the game's client-side monster positions, HP, and skill cooldowns. It sends normal canvas clicks and skill hotkeys. It does not use screenshots, `Tự Đánh`, or direct game-server requests.

Stand near normal monsters, leave Peace mode on, turn `Tự Đánh` off, and equip **Phong Lôi Thiểm Kích** on `2` and **Thiên Âm Chấn Hồn** on `3`. The trainer keeps attacking one live monster until it dies or can no longer be targeted. It casts one skill at a time as cooldowns allow, preferring `3` for groups close by and `2` for individual targets at range. AoE can damage nearby monsters without changing the primary target. It can select the next monster while skills recharge and queue a normal skill input to let the game walk into range. It does not issue jumps or plan its own routes. Do not run it alongside the mission bot.

With the game tab selected in Chrome DevTools AXI, open the persistent comparison panel and start **Custom**:

```sh
CHROME_DEVTOOLS_AXI_SESSION=game-inspect CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 \
  npx -y chrome-devtools-axi eval "() => ($(< training-panel.js))($(< auto-train.js), {start:'custom'})"
```

Click **Custom** or **Tự Đánh** to switch modes, **Stop both** to end a run without closing the panel, or **Close** to stop and remove it. The panel shows elapsed time, XP gained, and XP/min for each mode's latest run. A custom run from the panel has no timer or cast cap, but the normal safety stops still apply. The panel does not change the built-in mode's range, pickup, or skill settings. Reloading removes the panel and custom trainer; verify the built-in mode in the game's HUD if needed.

To start a standalone 30-second trial instead:

```sh
CHROME_DEVTOOLS_AXI_SESSION=game-inspect CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 \
  npx -y chrome-devtools-axi eval "() => ($(< auto-train.js))({radius: 20, durationMs: 30000, maxCasts: 15})"
```

`radius` bounds both the character and monster selection relative to the starting spot. Skill range is checked from the character's current position and used to prefer immediate casts, not to restrict target selection. **Stop training**, manual gameplay input, or leaving the tab stops new trainer inputs. A cast already queued by the game can still finish. It also stops on low health or MP, map changes, dialogs, stalled movement, or repeated unconfirmed attacks. Supervise new training spots. Run `node --test ../../tests/legacy/auto-train.test.js ../../tests/legacy/training-panel.test.js` to check combat and mode switching.
