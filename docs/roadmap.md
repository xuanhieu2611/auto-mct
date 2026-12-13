# Product direction

Auto MCT is a personal companion to the original browser game, not a replacement client or a fleet manager. Keep three ways of playing in mind:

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

Collection purchases and item submission have more unknowns and should be separate work. Legacy PvE training remains a reference until there is a fixture and a clear handoff rule. A desktop wrapper, custom game client, and multi-account orchestration are not needed for the current product.
