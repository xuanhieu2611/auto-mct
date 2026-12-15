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

## Reading the live client

Static questions about the client, such as which fields an actor has or how a rule is checked, are best answered from the live build's own code. It needs no login or game session:

1. Find the build hash in the game page's `main.js` URL, such as `https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js`.
2. Download `main.js` and every `chunk-*.js` it names from the same folder into a scratch directory outside this repo.
3. Decode the string tables with VLCM-Offline's `server/scripts/deobfuscate-client.cjs`. Copy it out of the checkout, install `acorn@8.19.0` and `prettier@3.10.2` beside it, and run `node deobfuscate-client.cjs --src <downloaded> --out <readable>`. It only replaces string-table calls with their strings and reformats; names stay minified.
4. Search the readable copy for known strings, events, or packet names, such as `"team:state"` or `"[Bang hội]"`, and trace from there.

Prefer this over the VLCM-Offline readable copy, which mirrors an older build. Neither shows how the live server behaves. Record what was traced in the [client findings](findings/game-client.md) as static evidence, and don't commit downloaded or decoded client files.

When a question needs the live game, such as server behavior or what the logged-in character sees, ask the user first. With their approval, use the Chrome DevTools AXI skill on their logged-in game tab. Start with read-only checks, stay on the game tab, and don't capture credentials or session tokens.

If a client update disables the desktop path, confirm the new client's state and normal action behavior before changing the supported build. Do not just update the hash. Tests should never contact a live game account.

## Making a change

Add routine decisions under `extension/routines/`, sequencing under `extension/runner/`, and game-specific reads or actions under `extension/game/`. Keep the side panel responsible for controls and feedback, not game rules. For known actions, preserve preview, exact target and cost checks, bounded verification, and a visible stop control. Treat the [legacy scripts](../tools/legacy/README.md) as behavior references when migrating a routine, not code to inject into the extension by default.
