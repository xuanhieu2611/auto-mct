# Auto MCT

Auto MCT is an unofficial Chrome companion for [Mộng Chí Tôn H5](https://h5.mongchiton.vn/choi/). Play in the original game tab, then hand off specific repetitive actions from the side panel. The extension uses the active game session; it does not collect credentials or run a separate game client.

## What works today

- **Inspect:** Read learned skills, upgrade costs, and client compatibility without changing the game.
- **Assist:** Preview and approve one menu-free skill upgrade on a supported client. User-run tests verified both a normal upgrade and a test upgrade that used chân khí.
- **Automate:** Start a notification watcher that only upgrades a skill when a new training notice arrives and its verified chân khí cost is zero. It verifies each result and stops on uncertainty. This flow has browser fixture coverage; a live notification-driven run has not been recorded.

- **Tự Đánh:** Rotate hotbar attacks, recast known buffs as they run out, and heal below 80% HP. Target only monsters by default, or opt in to any target the game allows. In any-target mode, players who attack you are fought back first. A players-first mode hunts any attackable player within a separate, larger player range before monsters, then walks back to the training spot. An opt-in Whole map setting makes the current map the area in any mode and sweeps it for targets when none is in sight. An opt-in jump closes in on a player target with Khinh công instead of walking, then keeps jumping on the spot while fighting them. Optional auto-pickup has item-category and equipment filters. Tested in a Chrome fixture.
- **Phó bản:** Once you're inside Liên Trảm, clear every monster on the map, then the bosses one by one, then walk out to Tương Dương. Doanh Trại clears floor by floor, and Lưỡng Nghi clears its 5 rounds before fighting its boss. A read-only **Check map** lists what the game shows first. Fixture-tested only; it hasn't run live yet.
- **Return to spot:** Save a spot, or let Tự Đánh save its starting spot. After a death sends you to Tương Dương, walk back there with the game's own portal-only auto-travel. For Cổ Mộ Mật Thất, it walks to Truyền Tống and teleports to the floor, then walks to the tile. Floors 1 and 2 go straight in; floors 3 to 5 wait for you to approve the exact cost. Walking back and the free floors were confirmed in user-run live tests; a priced floor has only fixture coverage.

Mission tools are still standalone scripts. The publisher's automation rules have not been verified.

Auto MCT is unofficial and not made or approved by the game's publisher. The publisher's rules for third-party tools haven't been checked, so using it may risk penalties on your game account.

## Install a release

Download the latest [release](https://github.com/xuanhieu2611/auto-mct/releases/latest). It has the Chrome extension as a zip and the Windows app as an unsigned installer, with install steps. The macOS app isn't released yet.

## Get started from source

1. In Chrome, open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select [`extension/`](extension/). There is no build or install step.
3. Open the game and sign in normally. Click **Mộng Chí Tôn Companion** in the toolbar. If the panel asks for site access, click **Cho phép truy cập**. The panel is in Vietnamese, with a tab per feature. A source checkout also shows the developer tools, such as a simulated upgrade under **Khác**.

See the [extension guide](extension/README.md) for upgrades, permissions, the [Tự Đánh](extension/README.md#try-custom-tự-đánh), and [walking back to a saved spot](extension/README.md#walk-back-to-a-saved-spot).

## Repository layout

| Path | Purpose |
| --- | --- |
| [`extension/`](extension/) | Manifest V3 app, side panel, game adapters, and runnable routines |
| [`app/`](app/) | Electron desktop app that runs the game and the same side panel per account |
| [`tests/`](tests/) | Node tests for the extension and standalone tools |
| [`tools/legacy/`](tools/legacy/) | Original DevTools scripts and launch instructions |
| [`docs/`](docs/) | Architecture, findings, development workflow, roadmap, and the [vocabulary](docs/vocabulary.md) of feature names |

For contributors, use Node.js 22+ and run `npm run check` and `npm test`. Neither command needs the live game or a dependency install.

**Start here:** [Architecture](docs/architecture.md) · [Development](docs/development.md) · [VLCM-Offline and live client findings](docs/findings/game-client.md) · [Phó bản findings](docs/findings/pho-ban.md) · [Official automation findings](docs/findings/official-automation.md) · [Roadmap](docs/roadmap.md)
