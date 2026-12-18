# Product direction

Auto MCT is a personal companion to the original browser game, not a replacement client or a fleet manager. It runs as a Chrome extension and, for a few of the user's own accounts left training for hours, as a [desktop app](architecture.md#desktop-app). Keep three ways of playing in mind:

- **Play:** Stay in control. Read-only tools can show what is ready.
- **Assist:** Approve a specific action, like one skill upgrade, without navigating the in-game menus.
- **Automate:** Start a bounded routine, see what it is waiting for, and take over without a blind retry.

The first shipped slice is skill upgrades. It includes explicit previews, a manual test allowance, and an opt-in watcher for fully trained skills and new training notices. User-run one-shot tests succeeded. The watcher passed an isolated Chrome fixture; supervise its first real notice and record the result.

## Next slice: finish the current daily combat mission

Use the [legacy mission script](../tools/legacy/daily-mission-auto.js) and the [mission notes](findings/missions.md) as behavior references. Start with one known combat objective, not an entire unattended daily run:

1. Read the scoped tracker and identify the exact objective.
2. Verify arrival, fight progress, and the actual turn-in separately.
3. Stop on an unfamiliar objective, NPC state, dialog, or changed cost.
4. Test decisions against fixtures before running one supervised flow. Only then expand to repeated dailies or verified weekly branches.

Collection purchases and item submission have more unknowns and should be separate work. Legacy PvE training remains a reference until there is a fixture and a clear handoff rule.

## Desktop app

The user plays for a couple of hours a day and leaves two or three accounts training the rest of it, ideally on computers with as little as 4 GB of memory. Chrome slows and can unload hidden tabs, so this needs the [desktop app](architecture.md#desktop-app). Build it in this order:

1. Pass the go/no-go: separate account logins, the existing panel, and Tự Đánh in background accounts, measured on 4 GB.
2. Skill notices and the broadcast filter in the app. Built and passing fixture tests and an isolated Electron fixture; supervise the first real training notice in the app and record the result.
3. Logging back in through the game's saved login, once its flow is traced and the rule is in `AGENTS.md`.

A custom game client and managing many accounts remain out of scope.

## Sharing with other people

The user shares both shells with other players, who test each release, without paying for anything new (decided 2026-12-17). Releases go out before the go/no-go. See [releasing](development.md#releasing).

- **Extension:** a zip of `extension/`, installed with **Load unpacked**. No Chrome Web Store.
- **App on Windows:** an unsigned installer. Players click past SmartScreen once with **More info**, then **Run anyway**.
- **App on macOS:** not released yet. The user runs it with `npm start` while developing. Once the app is stable, release it signed with the user's existing Developer ID and notarized, the way Shika is released.
- **How:** a GitHub Actions workflow on a version tag builds the zip and the Windows installer and attaches both to a GitHub Release. Nothing is built on the user's Mac.
- **Keep it small:** no extra paid services, and no large build caches or artifacts left on the user's computer.

Every release carries the MIT license and a notice that Auto MCT is unofficial, that the publisher's rules for third-party tools are unverified, and that using it may risk penalties on the player's account.
