# Product direction

Auto MCT is a personal companion to the original browser game, not a replacement client. It runs as a Chrome extension and, for the player's own accounts left training or running their day for hours, as a [desktop app](architecture.md#desktop-app). Keep three ways of playing in mind:

- **Play:** Stay in control. Read-only tools can show what is ready.
- **Assist:** Approve a specific action, like one skill upgrade, without navigating the in-game menus.
- **Automate:** Start a bounded routine, see what it is waiting for, and take over without a blind retry.

The first shipped slice is skill upgrades. It is an opt-in watcher for fully trained skills and new training notices. User-run one-shot tests of the same upgrade route succeeded. The watcher passed an isolated Chrome fixture; supervise its first real notice and record the result.

## Missions

The **Nhiệm vụ** tab runs Nhiệm Vụ Ngày and Nhiệm Vụ Tuần from the client's own task store (see [mission findings](findings/missions.md)). Each step was checked live on daily rounds, and a Thu thập round's purchase and Nộp hand-in were driven live by hand on the same game calls the page uses; supervise the first full panel run of a daily and record it. Next, in order:

1. A Thu thập round run by the panel itself, to see the buy step and the Nộp picker on its own pages.
2. A weekly round live, including its reward panel closing at the current level.
3. A milestone hand-in with a full bag: whether the server refuses it or mails the items.
4. A Bắt round live: the catch, the stable count, and the mount picker's Nộp, which have fixture coverage only. The user doesn't want a cost check for catching (2026-12-20).

Legacy PvE training remains a reference until there is a fixture and a clear handoff rule.

## Desktop app

The user plays for a couple of hours a day and leaves two or three accounts training the rest of it, ideally on computers with as little as 4 GB of memory. Chrome slows and can unload hidden tabs, so this needs the [desktop app](architecture.md#desktop-app). Build it in this order:

1. Pass the go/no-go: separate account logins, the existing panel, and Tự Đánh in background accounts, measured on 4 GB.
2. Skill notices and the broadcast filter in the app. Built and passing fixture tests and an isolated Electron fixture; supervise the first real training notice in the app and record the result.
3. Logging back in through the game's saved login, once its flow is traced and the rule is in `AGENTS.md`.

Running 10-20 accounts is now a goal, for players who leave that many training or running their day. It needs low graphics, a measurement of what each account costs, and routines that run unattended for hours. A custom game client remains out of scope.

## Daily chain and new activities

A friend's Windows auto, [Autonhalam](findings/autonhalam.md), drives the same client but covers more of a player's day. We bring over its game knowledge, not its mechanisms: our own Tự Đánh still fights, and routines act only through the client's own functions and confirm only the exact prompts in `AGENTS.md`. The features, in order:

1. **A 15-minute budget per mission round.** A stuck round closes only panels the routine recognises, confirms nothing, and ends the mission run.
2. **Bắt and the mount hand-in in missions,** so those rounds no longer stop.
3. **A phó bản queue:** add dungeons in any order, the same one as often as wanted; one Start runs them in turn, skipping any used up or locked by Truyền Tống's `used/max` count. An entry with **Hết lượt** repeats until that count says no attempt is left.
4. **Mê Cung,** walked floor by floor by learning which gate goes up, with no fighting.
5. **A daily chain:** a new tab and per-account session that runs, each only if enabled, the daily missions, the weekly missions, the phó bản queue, and the activities below, then walks back to the saved training spot and starts Tự Đánh.
6. **Free gift claiming** from the sign-in and activity windows, as a chain step and a one-off button.
7. **Vận tiêu,** personal or guild, with the chosen cart, destination, and reward.
8. **Thích Khách,** with opt-in paid rerolls and extra Thích Khách Mật Lệnh from the bag, off by default.
9. **A coordination channel between app accounts,** so one account can read its teammates' state.
10. **Arena 3v3,** desktop app only, since three accounts must cooperate.
11. **A low-graphics setting,** off by default, measured before it is called a win. **Đồ họa nhẹ** is built and passes fixture tests; it leaves Độ nét hình ảnh alone because changing it saves to the server. The [measurement](development.md#low-graphics-measurement) is still to run with the user.
12. **Saving the 10th Liên trảm kill for the toughest small monster,** an opt-in Tự Đánh switch. **Liên trảm thứ 10** is built from a [static trace](findings/game-client.md#liên-trảm-streak) and passes fixture tests; the live check with the user is still to do.

Liên Đấu 3vs3 now plays its match objectives (flags on Vân Đài, Thần Phù, the boss spot on Thập Tự, and **Thoát thi đấu** after the result), built from a [static trace](findings/arena.md) and awaiting a live match.

Not yet: scheduled runs, Ăn cưới, automatic Xung Mạch, mount training, Đông Quy Vô Tận and event farming, and any login automation.

## Training outings and Phu Tử Trận

From the [ShibaAutoMKH findings](findings/shiba-auto-mkh.md), use the game rules, not the Flash bot's packets. Each is built and passes fixture tests from a static trace of live build `0df63b6751ac`; none has run live yet, and each awaits the user's live check:

1. **Phu Tử Trận** joins the Phó bản queue, using single-target attacks in the order shown by each wave's hint. Built; the entry row's group, the hint's wording, and the exit await a live run.
2. **Sửa đồ** and **Mua thuốc** pause training to repair broken gear or restock potions within the approved spending limits. Built; no live repair or purchase has been run.
3. **Đổi chỗ luyện** moves training to the next saved spot when too few monsters remain in range. Built; awaits a live rotation.
4. **Săn Boss thế giới** hunts selected bosses using the client's round schedule and channel list. Built; the channel list's live labels and a live boss round await checking.
5. **Săn Sóc Báu** visits channels during the timed event in Tương Dương. Built; the monster's H5 name has no live evidence yet.

The Tự Đánh switches are off by default. Each outing travels on foot or by free VIP flight; only the way back to Cổ Mộ Mật Thất 1 or 2 uses Truyền Tống's teleport. From floors 3 to 5, whose teleport needs approval, no outing that must come back starts. Training resumes with the same settings at the original spot, except when rotation chooses a new one. An outing that fails is turned off until the next **Bắt đầu**, and training goes on.

## Sharing with other people

The user shares both shells with other players, who test each release, without paying for anything new (decided 2026-12-17). Releases go out before the go/no-go. See [releasing](development.md#releasing).

- **Extension:** a zip of `extension/`, installed with **Load unpacked**. No Chrome Web Store.
- **App on Windows:** an unsigned installer. Players click past SmartScreen once with **More info**, then **Run anyway**.
- **App on macOS:** not released yet. The user runs it with `npm start` while developing. Once the app is stable, release it signed with the user's existing Developer ID and notarized, the way Shika is released.
- **How:** a GitHub Actions workflow on a version tag builds the zip and the Windows installer and attaches both to a GitHub Release. Nothing is built on the user's Mac.
- **Keep it small:** no extra paid services, and no large build caches or artifacts left on the user's computer.

Every release carries the MIT license and a notice that Auto MCT is unofficial, that the publisher's rules for third-party tools are unverified, and that using it may risk penalties on the player's account.
