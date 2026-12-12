# Task 001: Prove one menu-free skill upgrade from a Chrome side panel

This is the original self-hosted spike plan. Its local action criterion remains unverified. See the [client findings](../findings/game-client.md) for the subsequent live one-shot tests and Chrome fixture evidence.

## Goal

As a Mộng Chí Tôn H5 player, I want to approve one eligible skill upgrade from a Chrome side panel without opening the game's Võ công menu. I should see exactly which skill will change, what it will cost, and whether it worked. This is the first milestone for a companion that lets me switch between manual play and handing off routine jobs.

## Scope

- Build an unpacked Manifest V3 extension under `extension/`. This task targets only the self-hosted VLCM-Offline H5 instance. Scope access to the local test origin and keep the existing scripts unchanged.
- Add side-panel controls for **Dry run**, **Upgrade once**, **Take over**, and **Copy run log**. Normal play remains the default. A training notification can suggest a candidate, but it must never trigger an upgrade by itself.
- Separate the skill eligibility rules, job runner, and game adapter so the rules can be tested without Chrome and reused in future routines.
- Out of scope: live-server activation, automatic upgrade loops, daily/weekly missions, a desktop app, and credential handling.

## Implementation

1. **Verify feasibility first.** Trace the Upgrade button in VLCM-Offline's readable H5 client. On the local instance, establish whether we can read the exact skill ID, current level, requirements, and cost without opening the menu, then use the normal client action once. Let the game client own its connection. Do not replay captured socket bytes or fall back to hidden clicks. If a required read or the action cannot be verified, document the blocker and leave upgrades disabled.
2. **Add an explicit preview and approval.** Display the skill name, current and expected level, and exact đồng cost. Block ambiguous skill matches, unmet or unknown requirements, nonzero or unknown chân khí costs, and any use or uncertain use of Võ Công Đơn. Re-read the state at approval time; if the preview has changed, require a new approval. Dry run performs the same checks without mutating game state.
3. **Send once and verify.** Allow one action in flight for the controlled tab. Confirm success only when the same skill reaches exactly the expected next level. On rejection, timeout, or an ambiguous outcome, show why the job stopped and do not retry automatically. Take over blocks new actions, but cannot undo an action already submitted. Closing or reloading the game tab stops the job; reopening it never resumes the job automatically.
4. **Make failures easy to reproduce.** Show the decision, action, and observed outcome in the panel. Copy a sanitized run log with no credentials, session tokens, or raw network data. Document how to load the extension, prepare a local test character, and repeat the verification.

## Acceptance criteria

- [ ] On a self-hosted test character, approving an eligible upgrade changes only the selected skill by exactly one level, charges the approved đồng cost, and never opens the Võ công menu.
- [ ] Dry run shows the proposed action or the reason it is blocked, with no level or balance changes.
- [ ] Unknown or changed requirements/costs, insufficient funds, ambiguous skill identity, or possible consumable use block the action. Repeated clicks do not submit another action while one is in flight.
- [ ] An unconfirmed upgrade is not shown as successful and is never automatically retried. Take over and tab reload prevent further submissions.
- [ ] Unit tests cover success, blocked and stale previews, dry run, duplicate clicks, cancellation, and an unverified result using fixtures or a fake adapter. Run the full suite with `npm test` from the repo root.
- [ ] Record the self-hosted client build tested and the reproduction steps. If the feasibility check fails, record the blocker separately; that is a valid outcome for the investigation, not a passing upgrade milestone.

## Follow-up

After this milestone passes, create a separate ticket for **Finish this daily combat mission** using the [legacy mission script](../../tools/legacy/daily-mission-auto.js) as the behavior reference. Live use is a separate decision: verify the game's automation rules and compatibility with the live client first. A successful local test proves neither.
