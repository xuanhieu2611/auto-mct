# Development and verification

## Local loop

Use Node.js 22+ and Chrome 116+. From the repository root:

```sh
npm run check
npm test
node --test tests/extension/native-upgrade.test.js
```

`npm run check` verifies the browser manifest entry points and JavaScript syntax. `npm test` discovers both test suites under [`tests/`](../tests/). The GitHub workflow runs the same checks on Node 24. There are no npm dependencies, bundler, or install step.

Load [`extension/`](../extension/) unpacked in Chrome. After a change, reload the extension under `chrome://extensions`, then reopen the panel. Use the built-in demo for UI iteration without a game server. See the [extension guide](../extension/README.md) for live read-only checks.

## Verify behavior in layers

1. **Fixtures:** Test workflow decisions, stale or invalid state, cancellation, duplicate notifications, and outcomes that must not be retried. Prefer sanitized snapshots or a fake adapter over real game traffic in automated tests.
2. **Chrome integration:** Use a separate profile or a localhost fixture to exercise the panel, notification observer, and tab lifecycle. A successful Chrome fixture is not evidence that the publisher's live server accepted the action.
3. **Optional self-hosted testing:** [VLCM-Offline](findings/game-client.md#vlcm-offline) is a separate project. Keep its checkout and test characters outside this repo. The extension can inspect a local instance at `localhost:3100` or `127.0.0.1:3100` with tab access. Its offline gameplay rules and client build differ from live. Don't add its assets to this repository.
4. **Supervised live checks:** Check the publisher's rules and current client build separately. Start with compatibility and state reads before testing any state-changing action. Record the action, expected outcome, observed outcome, and whether the test used live, offline, or fake data. Do not capture credentials, session tokens, or raw account traffic in logs or fixtures.

If a client update disables the desktop path, confirm the new client's state and normal action behavior before changing the supported build. Do not just update the hash. Tests should never contact a live game account.

## Making a change

Add routine decisions under `extension/routines/`, sequencing under `extension/runner/`, and game-specific reads or actions under `extension/game/`. Keep the side panel responsible for controls and feedback, not game rules. For known actions, preserve preview, exact target and cost checks, bounded verification, and a visible stop control. Treat the [legacy scripts](../tools/legacy/README.md) as behavior references when migrating a routine, not code to inject into the extension by default.
