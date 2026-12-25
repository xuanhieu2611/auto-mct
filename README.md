# Auto MCT

Auto MCT is an independent, player-built companion for [Mộng Chí Tôn H5](https://h5.mongchiton.vn/choi/), not affiliated with the game's publisher. Play in the original game tab, then hand off specific repetitive actions from the side panel. The extension uses the active game session; it does not collect credentials or run a separate game client.

## What works today

- **Inspect:** Read learned skills, upgrade costs, and client compatibility without changing the game.
- **Assist:** Preview and approve one menu-free skill upgrade on a supported client. User-run tests verified both a normal upgrade and a test upgrade that used chân khí.
- **Automate:** Start a notification watcher that only upgrades a skill when a new training notice arrives and its verified chân khí cost is zero. It verifies each result and stops on uncertainty. This flow has browser fixture coverage; a live notification-driven run has not been recorded.

- **Tự Đánh:** Rotate hotbar attacks, recast known buffs as they run out, and heal below 80% HP. Target only monsters by default, or opt in to any target the game allows. In any-target mode, players who attack you are fought back first. A players-first mode hunts any attackable player within a separate, larger player range before monsters, then walks back to the training spot. An opt-in Whole map setting makes the current map the area in any mode and sweeps it for targets when none is in sight. An opt-in jump closes in on a player target with Khinh công instead of walking, then keeps jumping on the spot while fighting them. Optional auto-pickup has item-category and equipment filters. Tested in a Chrome fixture.
- **Tự PK:** Beside Tự Đánh on the Luyện tab, it fights only players your PK setting allows, around the start or over the whole map, sparing guildmates, party members, a spouse, or names you choose. With nobody in sight it goes where a player was last seen, then to the map's middle, then sweeps the map. Its jump settings also apply to Liên Đấu 3vs3 and Thích Khách. Fixture-tested only.
- **Phó bản:** Once you're inside Liên Trảm, clear every monster on the map, then the bosses one by one, then walk out to Tương Dương. Doanh Trại clears floor by floor, Lưỡng Nghi clears its 5 rounds before fighting its boss, and Phu Tử Trận kills each wave in the order its hint shows, with single-target skills. A read-only **Check map** lists what the game shows first. Fixture-tested only; it hasn't run live yet.
- **Walk back after a death:** Opt in under Cài đặt › Khi chết to return to where training started and resume training, firing at attackers and targets in reach on the last stretch. It uses the game's own auto-travel and can use a free VIP flight on supported maps. For Cổ Mộ Mật Thất, it walks to Truyền Tống and teleports to the floor, then walks to the tile. Floors 1 and 2 go straight in; floors 3 to 5 wait for you to approve the exact cost. Walking back and the free floors were confirmed in user-run live tests; firing on the way and a priced floor have only fixture coverage.
- **Training outings:** Opt-in Tự Đánh switches step away from training and come back to it with the same settings: **Sửa đồ** repairs broken gear with Sửa đặc biệt at an NPC in Tương Dương, up to 500,000 đồng, **Mua thuốc** restocks listed potions within a đồng cap per trip, **Đổi chỗ luyện** moves to the next saved spot when monsters run out, **Săn Boss thế giới** hunts ticked world bosses channel by channel, and **Săn Sóc Báu** sweeps every channel during the event. Outings travel on foot or by free VIP flight, and return to Cổ Mộ Mật Thất 1 or 2 through Truyền Tống. They don't leave floors 3 to 5, where the teleport back needs your approval. Fixture-tested only; none has run live yet.

- **Nhiệm vụ:** Run Nhiệm Vụ Ngày or Nhiệm Vụ Tuần round after round from the game's own task data: accept at Trưởng Lão, optionally raise a daily's reward with Thưởng Phạt Lệnh, every round to 10 or on the 10th and 20th until Chân Long Đồng Nhân is offered, hunt only the objective's monster, and hand in. It buys a Thu thập item from the NPC shop at the objective's spot and hands it in through the game's Nộp picker. It stops on objectives that need catching or another kind of buying, and on anything it can't confirm. Its steps were run live on daily rounds; the panel run as a whole has only fixture coverage.

## Install a release

Download the latest [release](https://github.com/xuanhieu2611/auto-mct/releases/latest). It has the Chrome extension as a zip and the Windows app as an unsigned installer, with install steps. The macOS app isn't released yet.

## Get started from source

1. In Chrome, open `chrome://extensions` and enable **Developer mode**.
2. Choose **Load unpacked** and select [`extension/`](extension/). There is no build or install step.
3. Open the game and sign in normally. Click **Mộng Chí Tôn Companion** in the toolbar. If the panel asks for site access, click **Cho phép truy cập**. The panel is in Vietnamese, with three tabs that start things (**Luyện**, **Phó bản**, **Hàng ngày**) and **Cài đặt** for every option. A source checkout also shows the developer tools, such as a simulated upgrade under **Cài đặt › Developer**.

See the [extension guide](extension/README.md) for upgrades, permissions, the [Tự Đánh](extension/README.md#try-custom-tự-đánh), [Tự PK](extension/README.md#tự-pk), [Nhiệm vụ](extension/README.md#nhiệm-vụ), and [walking back after a death](extension/README.md#walk-back-after-a-death).

## Repository layout

| Path | Purpose |
| --- | --- |
| [`extension/`](extension/) | Manifest V3 app, side panel, game adapters, and runnable routines |
| [`app/`](app/) | Electron desktop app that runs the game and the same side panel per account |
| [`tests/`](tests/) | Node tests for the extension and standalone tools |
| [`tools/legacy/`](tools/legacy/) | Original DevTools scripts and launch instructions |
| [`docs/`](docs/) | Architecture, findings, development workflow, roadmap, and the [vocabulary](docs/vocabulary.md) of feature names |

For contributors, use Node.js 22+ and run `npm run check` and `npm test`. Neither command needs the live game or a dependency install.

**Start here:** [Architecture](docs/architecture.md) · [Development](docs/development.md) · [VLCM-Offline and live client findings](docs/findings/game-client.md) · [Phó bản findings](docs/findings/pho-ban.md) · [Gift findings](docs/findings/gifts.md) · [Escort findings](docs/findings/escort.md) · [Thích Khách findings](docs/findings/assassin.md) · [Liên Đấu 3vs3 findings](docs/findings/arena.md) · [Official automation findings](docs/findings/official-automation.md) · [Autonhalam findings](docs/findings/autonhalam.md) · [Roadmap](docs/roadmap.md)
