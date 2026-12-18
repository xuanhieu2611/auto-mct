# Auto MCT project guidance

## Scope

Auto MCT automates the original browser game at `https://h5.mongchiton.vn/choi/` in two shells that share one automation core:

- **Chrome extension** in `extension/`, for playing in Chrome with help.
- **Desktop app** in `app/` (Electron, Windows and macOS, in progress), for playing by hand and for leaving two or three of the user's own accounts training in the background for hours.

Both run the game's own client and leave its login and connection to the game. The project has no Auto MCT backend, third-party bot dependency, separate login, or custom game client, and never opens its own game connection. The publisher sells its own automation (see [official automation](docs/findings/official-automation.md)), but its rules for third-party tools have not been verified; do not claim approval or immunity from account penalties.

## Engineering rules

- Keep routine decisions separate from game adapters, run coordination, and side-panel rendering. See [architecture](docs/architecture.md).
- Write each routine once for both shells. Game and panel code reach the browser only through the injected `api` object: the extension passes `chrome`, and the app passes a stand-in with the same subset. Keep the app's Electron dependency in `app/package.json` so the root checks stay install-free.
- The app may later log an account back in after a disconnect or maintenance through the game's own saved login (**Lưu mật khẩu**) in that account's separate storage. It must never read, store, or send the password itself. Until the game's login flow is traced and the exact rule is written here, the app doesn't log in on its own; a dropped account shows that it needs login.
- Prioritize speed and throughput. Run independent routines in parallel by default, and don't pause one just to make another routine's bookkeeping easier. Only serialize actions that genuinely compete for the same client control or must wait for a prerequisite. For example, verify an automatic upgrade by its skill level while training and loot continue; don't pause them to measure a net đồng deduction.
- Treat unexpected dialogs, unknown costs or objectives, and ambiguous outcomes as reasons to stop. Never blindly confirm dialogs, sell items, make real-money purchases, or collect credentials. Keep a visible stop control. Stop cannot undo an already submitted action.
- The one dialog the app confirms is the server's leave prompt at a phó bản gate, which the user approved: exactly "Đồng ý rời khỏi bản đồ?" with only Xác nhận and Hủy bỏ, at that dungeon's gate, once the HUD shows every monster dead. Lưỡng Nghi's HUD has no kill count, so there it must show `BOSS: 5/5` with no living Chủ Lưỡng Nghi in sight, as the user approved. It presses Xác nhận once and never retries. With the user's walk-back switch on, Tự Đánh also presses Về thành once per death in the normal field revive prompt when Hoa Hồng won't be used, as the user approved; never in special modes.
- Keep automatic skill upgrades opt-in, driven by training notices or skills already fully trained at start, one at a time, and at zero chân khí. The bounded manual test allowance does not apply to auto-upgrade. Do not fall back to hidden menu clicks or retry an uncertain upgrade.
- To roll out a version, follow [releasing](docs/development.md#releasing). Bump the version, push the tag, and let the workflow build. Don't build release files on the user's Mac.
- Run `npm run check` and `npm test` from the root. Use fixtures and isolated Chrome for automated verification; do not inspect unrelated browser tabs. For browser work, load the Chrome DevTools AXI skill and check current CLI help.
- For client questions, download and decode the live build's public code first. See [reading the live client](docs/development.md#reading-the-live-client). If the live game is really needed, ask the user, then use the Chrome DevTools AXI skill on their logged-in game tab.
- Keep the legacy scripts runnable and separate from the app unless a change explicitly migrates a workflow. Mission spending is scoped to `Thưởng Phạt Lệnh` for daily rewards and the exact requested item quantity from NPC shops, in in-game currency. Pause if the cost or target cannot be verified. See [mission findings](docs/findings/missions.md) for the unverified legacy collection path. Return to spot may spend đồng only on an NPC teleport at the exact cost read from the NPC's menu, and only if that cost is unchanged when re-read just before sending. The user lets Cổ Mộ Mật Thất 1 and 2 go without approval. Every other floor, including 3 to 5 even when listed as free, needs the user's approval for that trip. Never auto-approve a cost or retry an unconfirmed teleport.
- Preserve a clear distinction between static findings, fixture tests, and user-run live evidence. See [client findings](docs/findings/game-client.md) and the [development workflow](docs/development.md).
