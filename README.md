# Mission bot

`daily-mission-auto.js` supports daily and weekly missions in the existing game tab. It runs locally in that tab; closing or reloading the tab stops it. Use the on-screen Stop button to stop it, and inspect the game before using Continue after a pause.

Select the game tab with `chrome-devtools-axi pages` and `selectpage <id>` if needed. With Chrome remote debugging enabled, start the daily bot as before:

```sh
CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "$(< daily-mission-auto.js)"
```

To start the weekly bot instead:

```sh
CHROME_DEVTOOLS_AXI_AUTO_CONNECT=1 npx -y chrome-devtools-axi eval "() => ($(< daily-mission-auto.js))('weekly')"
```

Only one mission bot can run at a time. The weekly tracker was observed as task 3001, with 200 missions and a combat objective. The weekly mission panel has been observed and is accepted at its existing reward level without spending consumables. Weekly NPC flows and other objectives have not been fully verified. The bot stops on unrecognized objectives, confirmations, or unexpected weekly panels. Supervise the first run. Collection purchases are not automated, and weekly item submission requires manual inspection. An absent tracker stops the bot rather than confirming completion.

Check syntax with `node --check daily-mission-auto.js`. Game rules concerning automation have not been verified.
