# How VLCM Master automates the game, compared with Auto MCT

**Players also call it Vua Auto.** Two builds were analyzed. The [Flash bot section](#flash-bot-training-logic-2026-12-22) covers the newer one and is the only place its training logic was recovered. Everything after "What the analysis covers" describes the older build's H5 dashboard and Windows host.

**Sample:** VLCM Master stable `2026.12.18.053007`, `VLCM_UPDATE.zip` SHA-256 `80e96e776c3c3391e11f65d944f7ca73e0d7fa2154ed4a0cf29a4e6862733c60`. **Auto MCT baseline:** `e4517df`.

VLCM Master has a **per-account dashboard, a Windows host, and a separately versioned H5 automation script**. The recovered dashboard shows how Master configures, starts, pauses, resumes, and monitors jobs. It does not contain the combat decision loop. Auto MCT puts its own decisions in the browser and repo, with the original H5 client still owning login, movement, and the game connection. Master has the broader job-management interface; we have better evidence for the exact decisions made by our training and dungeon routines.

## Flash bot training logic (2026-12-22)

**Sample:** stable `2026.12.22.184725`, `VLCM_UPDATE.zip` SHA-256 `9640661952cca128c954a11148b3311af76b058fa546b3afa24fbfd42a5d119b`, matching the developer's published checksum.

**Source:** `data/cache/VLCMProjectorRoot.swf` (SHA-256 `bd3b1911b054e7140557438f9b516dab1772c7b16ab7437a7b64725b618e869d`). JPEXS FFDec 26.6.0 decompiled it to `TGameLoader.as`, about 298,000 lines. Most function names are hashed and some strings encoded, but the code, setting names, and many log messages are readable.

**Local copy, not in this repo:** `~/Downloads/VLCM_UPDATE-rea/`. Its `README.txt` has the commands to search it and to decompile it again. No vendor code or binaries are committed here.

**Every claim in this section is static.** Nothing was run. It describes the Flash version; the H5 script is not in the ZIP, so the H5 version may differ. `TGame.secure`, `TGameLoader.secure`, and `TGame_cdn_merged.tse` look encrypted and were not read, so what the game client does after a message is sent is inferred. Flash messages and opcodes don't apply to H5.

Lines and functions below are in `TGameLoader.as`.

| Area | What the code does | Where |
| --- | --- | --- |
| Base | Writes its settings into the game's own Tự Đánh (`afkInfo2`), sends `AFK_START`, and restarts it if it stops. Its own logic runs on top. | `_45129a5e8240d8f1` 286329, `_c2e12ea9b0b5308a` 19522 |
| Spots | A 300 ms loop over saved spots (map, tile, radius). It stops Tự Đánh, walks with the game's pathfinder, waits 500 ms for monsters, then fights. | `_e7f05e4c9e0e9741` 21283, `_524b49dc754873cf` 21149 |
| Stuck or drifting | Routes again after 1.5 s without progress on the spot's map, 3 s elsewhere. With no monsters left and outside the radius, returns to the center after 1 s. | 21549, 21614 |
| Changing spot | By default when monsters nearby stay under a threshold (1) for 1 s, though its log text says 3 s. A time limit per spot is optional and off. | 21647-21660, `_eb666567c3b018f0` 21081 |
| Normal target | Nearest living monster in the spot, with a small penalty for distance from the center. Can skip bosses and elites. | `_1d5e3e2541083886` 289342 |
| Fast mode ("super monster") | An outgoing attack marks its target as hit and picks another on the same frame: the nearest unmarked one, preferring those within the range of recently used skills. With all marked, it clears the marks and starts over. If no attack goes out, it can switch after 450 ms, or 2.5 s at most. | `_87da49ec95159f67` 43784, `_c5e07e24227a6aab` 43709, `_d1d48a12093589bf` 43655 |
| Fast mode movement | No patrol pattern was found. It locks the target and sends `HIT_CHAR`; the client seems to do the walking, so the path runs from monster to monster. | `_060a203c56b21bef` 43863 |
| Skills | A 50 ms tick casts one skill at a time, at least 100 ms apart, in list or hotbar order, skipping cooldowns. | `_c1274dc96ce23fd2` 30696, `_ed0fa10d151e7f2e` 31018 |
| Area skills | In fast mode, tried before the rotation whenever any monster is in range. It doesn't count how many would be hit. | `_4c1a7906c9e75ca7` 44159 |
| Liên trảm | With 8 s or less left on the streak, keeping it takes priority. It approaches a monster out of range only with more than 3 s left. | `_5c901dbc4085cc45` 276817, `_8c7dc021581193db` 96329 |

**What we took from it:** **Tới quái gần nhất** in [Cách đi giữa các chiêu](../../extension/README.md#cách-đi-giữa-các-chiêu-experimental) walks from monster to monster. A third choice, **Tới quái chưa đánh**, also remembered the ones it had shot, an idea from fast mode's marks, but only for walking. It got the fewest kills in a [live comparison](training-xp.md#live-walk-test-temporary) and was removed before any release. Our own code, not theirs. A [simulation](training-xp.md#simulated-walking-comparison) compares the two, using our own reimplementation of the fast mode rules above.

**Liên Đấu 3vs3:** this build has no routine for it (see [arena findings](arena.md#evidence)).

**Ideas not built:** protecting a Liên trảm streak that is about to run out, and counting how many monsters an area skill would hit. Putting ready area skills first, as fast mode does, is now the experimental **Tới quái gần nhất, diện rộng trước**. We already have saved spots through **Đổi chỗ luyện**.

## What the analysis covers

REA 7.2.0 unpacked the .NET bundles, extracted the main assembly's embedded UI, and verified managed call sites. I resolved the dashboard's JavaScript string-table references statically and formatted the result for inspection. No Windows sample, embedded script, or game session was run. The references to `ui-readable.js` below are line numbers in the local analysis copy, not in this repository. The evidence and original artifacts are under `~/Downloads/vlcm-rea.zwMihm/` (gone as of 2026-12-22); no vendor code or binaries are committed here.

**Confirmed** below means present in the dashboard or managed call graph. **Advertised** means described by UI text or the release notes but not traced to live execution. Neither proves what the game server accepts.

## How Master is wired

1. **The dashboard calls the Windows host, not the game server.** A request goes over WebView2 as `{id, command, payload}`. The dashboard tracks pending requests by ID, rejects a request when it times out, and separately handles host events such as `daily.status`, `patrol.status`, and `account.status`. Most automation commands carry an account ID. The default dashboard timeout is 20 seconds. This is a UI response deadline, not a retry rule or a successful in-game result. (`ui-readable.js` lines 224–310, 393–453.)
2. **The host runs code in WebView2.** In `VLCM_Master_Suite.dll`, `t.MoveNext` subscribes to navigation, process-failure, and message events, then calls both `ExecuteScriptAsync` and `AddScriptToExecuteOnDocumentCreatedAsync`. `aD.MoveNext` calls the script API, parses a JSON result, removes registered document scripts, and can reload the view. The dashboard logs `h5_script`, `script_swapped`, and `script_swap_failed`; the release identifies an H5 script build separately from the desktop app build. Together these show a script lifecycle separate from the dashboard and explain why updating a game window does not require shipping a new dashboard. They do not identify the code passed at every script call site. (`master-selected-members.json`, method tokens `0x060022fd` and `0x06002323`; `ui-readable.js` lines 18769–18818; `RELEASE_NOTES.txt`.)

   **The app can fetch executable script code, not just settings.** A deeper trace of `d.dT` found an HTTP response body parsed into a versioned envelope with `Code`, `Sha256`, and `Signature` fields. The host verifies it using SHA-256 and ECDSA before caching it. The same loader also checks local and cached sources; the protected cache uses Windows DPAPI. In the WebView host, `0x0600230b` passes a `script` argument to `AddScriptToExecuteOnDocumentCreatedAsync`. This shows a download-and-run-locally path, not proof that every rule is embedded in the EXE or executed on the server. The actual Lưỡng Nghi payload was not obtained. (`master-script-source-members.json`; loader tokens `0x060023f3`, `0x060023fe`, `0x06002400`, `0x06002404`; nested HTTP state machines `0x06002453` and `0x06002455`.)
3. **The bundle also ships a native/Flash stack.** The ZIP includes a launcher bridge, a Flash engine, proxy hooks, and a process-injection helper. Those are distinct from the WebView2 evidence. Their presence does not establish that H5 combat uses them, that they are the default path, or what process the helper runs against. (`zip-evidence.json`, `proxy-inject-imports.json`.)

## What the automation actually does

### Auto Train and patrol

- **Starting training is a config change.** The dashboard refuses the start control until the selected account reports `running`. It serializes settings saves per account, then sends the new `train_enabled` config through `pk.save`. The reply distinguishes settings saved, settings pending, and settings applied to an online client. A start gets a longer dashboard deadline (75 seconds). This queue serializes config writes, not casts. (`ui-readable.js` lines 9992–10060.)
- **Training policy is configurable.** The dashboard exposes train radius, skill mode and timing, area attacks, boss avoidance, buffs, revive and town behavior; it also consumes a distinct `suspended_patrol` state. These are confirmed configuration/status fields. The first target selected, target retention, which ready skill goes first, exact timing, and pickup ordering are not visible in the dashboard. A timing field does not prove the actual tick interval. (`ui-readable.js` lines 7514–7695, 8990–9110.)
- **Patrol is a named route, not just a radius.** The UI defines enabled spots, their order, dwell/orbit controls, an arrival radius, and optional random spot order. It saves and selects routes through the host and shows live position and route status. It describes recovery if stuck, but we did not recover the route planner or its fallback algorithm. (`ui-readable.js` lines 5700–6005, 43515–43570, 45125–45156.)
- **Pause/resume explicitly coordinates jobs.** The dashboard snapshots active training, patrol route, daily automation, and other switches by account. It stops patrol and disables the relevant jobs. Resume restores saved switches and restarts patrol for a running account. This is a user-facing account pause/resume path, not proof of automatic recovery following a crash, reconnect, or restart. (`ui-readable.js` lines 1968–2086.)

### Hàng Ngày, dungeon jobs, and trade

- **The dashboard owns the order editor and status view; the host owns job execution.** It saves a per-account, drag-ordered activity list, can toggle individual activities or all of Hàng Ngày, and ingests `daily.status`. Partial updates merge into the account's existing snapshot; a partial update with no baseline triggers one deduplicated full read. This shows how jobs are configured and observed, not how the scheduler resolves conflicting active jobs, when it preempts, or whether it follows the displayed order under every condition. (`ui-readable.js` lines 35076–35126, 35600–35629, 37210–37222, 42356–42397.)
- **Several activities share combat and resource policy.** The daily settings expose shared auto-attack and loot, per-activity skill/buff controls, consumable toggles, and a daily Hoa Hồng budget. The UI describes using a dungeon-specific revive budget first and displays used versus reserved roses. This is policy exposed by the UI, not proof that the live budget is enforced on every path. (`ui-readable.js` lines 35129–35220.)
- **Giao Dịch Nhận is treated as a job spanning game windows.** The dashboard distinguishes a peer changing maps, already in a dungeon, not responding, having a full bag, or missing items. Release notes advertise retrying a temporarily busy peer and stopping for certain incompatible activities. The trade state machine, retry counters, and transaction confirmation were not recovered. (`ui-readable.js` lines 56820–56871; release notes for H5 script `20261217.222547`.)
- **Activity logging is a feature, not just a data dump.** The dashboard calls `journal.query`, groups events by account and source, and translates failure codes into user guidance. The release notes describe retention and repeat suppression. This is the clearest design worth reusing without copying their runtime. (`ui-readable.js` near 13709, 17943, and 56793; `RELEASE_NOTES.txt`.)

### Dungeon roster

Master lists **eight** entries in the Hàng Ngày dungeon group and recognizes all eight in its used/max turn display. Each has its own settings. The level column is game evidence, not a value read from Master's configuration. The settings show what Master offers, not a successful run or the exact sequence of in-game actions.

| Dungeon | Entry level evidence | Settings visible in Master |
| --- | --- | --- |
| Liên Trảm | 15 ([Auto MCT findings](pho-ban.md#liên-trảm-level-15)) | Clear all, skip bosses, boss-only, or fight bosses after a configured streak or level; optional early exit by level or streak. |
| Thiên Quan | 20 in the [recorded H5 entry menu](pho-ban.md#lưỡng-nghi-level-35) | Stop at a selected stage from 1 to 13, boss-only, or exit based on boss buffs. |
| Doanh Trại | 25 ([Auto MCT findings](pho-ban.md#doanh-trại-level-25)) | Stop at a selected stage from 1 to 20; boss dodge/jump and party options. |
| Phu Tử Trận | 30 in the recorded H5 entry menu | Skip boss, dodge/jump in the boss phase, or enter with the party and wait. |
| Lưỡng Nghi Trận | 35 ([Auto MCT findings](pho-ban.md#lưỡng-nghi-level-35)) | Attack both monster genders or leave the default policy, party roles, and an option to join only for the last boss. |
| Mê Cung Trận | 40 in the recorded H5 entry menu | Farm on a chosen floor from 1 to 14, optionally clear rats on 15, then continue to 16 when the time or combo goal is met, as described by the UI. |
| Vạn Thú Trận | 50 in the recorded H5 entry menu | Buff prerequisites, party roles, enter-only, and idle exit. |
| Tàng Kinh Các | 60, solo and 10 floors, per the public H5 client guide in build `0d9fd47ae15f` | Buff prerequisites, boss jumping, and idle exit. |

Source anchors: `ui-readable.js` lines 30845–31225, 31480–31616, 31695–31737, 33146–33212, 36484–36537, and 41280–41291. **Auto MCT supports Liên Trảm, Thiên Quan, Doanh Trại, and Lưỡng Nghi Trận once the player is inside.** [Thiên Quan](pho-ban.md#thiên-quan-level-20) resumes when the next stage loads, with paid confirmation left to the player. The eight entries are the roster Master exposes, not proof it covers every dungeon, difficulty, or server variant in the game.

### Level 35: Lưỡng Nghi Trận

The recovered dashboard exposes a server-time window and minimum buff count/time; leader/member roles with named invites and configurable party timeouts; and three ways to participate: fight, enter and stand still, or wait and join the final boss. It offers **Đánh cả quái nam lẫn nữ** and explicitly says standing still takes priority if both switches are on. It also offers limited Hoa Hồng revives and an optional return to Tương Dương after three minutes with no new monsters. These are dashboard rules and settings, not an observed Master run. We did not recover how Master identifies each monster's gender, chooses a target, detects the boss phase, or clicks through entry and exit. (`ui-readable.js` lines 31479–31534, 32813–32889, 34062–34110.)

**Follow-up: recovered Windows host logic, not just UI labels.** I decoded the embedded string table and checked which CIL methods use the Lưỡng Nghi entries. The host treats Lưỡng Nghi as daily activity `2017`. Its scheduler avoids switching to another activity when the client reports it is in a supported, enabled dungeon that is still active or has not been skipped. For Lưỡng Nghi it reads an active flag and a detail/status field, showing the client's supplied reason or a generic waiting message. The host registers separate start, stop, and state commands. It maps the gender and participation settings to the script-facing fields; all three switches default to off. An unchecked gender switch does **not** tell us what monsters the H5 script chooses. (Host method tokens `0x06000d83`, `0x060010b6`, `0x06000cda`, and `0x060028e9`.)

The public stable manifest still matches the analyzed ZIP. Neither that ZIP nor the small setup ZIP contains the `data/cache/h5script.local.json` file the host knows how to read. The host also recognizes protected cache files, which are not the same thing as an inspectable script export. An authorized plaintext script/export or a recording of Master's run would answer different questions: the script can reveal decision rules, while a recording only establishes what Master did in that run.

We do know the in-game sequence from [a recorded manual clear](pho-ban.md#lưỡng-nghi-level-35): enter as a party through Truyền Tống in Tương Dương, clear five waves, wait for the HUD to change to **BOSS: 5/5**, kill **Chủ Lưỡng Nghi**, and take the exit gate. Auto MCT already implements the inside-the-dungeon sequence and tests it with fixtures. It attacks both monster genders, leaves entry and party setup to the player, and has not yet been verified end to end live with the routine running.

## Side-by-side with our code

| Area | VLCM Master | Auto MCT |
| --- | --- | --- |
| Host and ownership | Windows host, per-account WebView2 commands/status, separately versioned H5 script, additional native/Flash components | Chrome extension and Electron share the same routines. The original browser game owns login and the existing connection. Electron has separate storage per account. See [architecture](../architecture.md) and [`app/main.mjs`](../../app/main.mjs). |
| Training decisions | Host/script apply the settings; the recovered UI does not establish the attack or loot algorithm | [`combat-page.mjs`](../../extension/game/combat-page.mjs) is explicit and fixture-tested: 80 ms loop, anchored area, ready in-range skills, target retention, buff confirmation and backoff, and opt-in, filtered loot with bounded retries. Manual movement can take over. Comparable settings are not evidence that Master chooses the same actions or is faster. |
| Patrol and return | Named multi-spot routes with order, dwell/orbit and optional randomization; separate route status | Tự Đánh patrols inside a bounded training area. Return to spot remembers one spot for the character and server, and composes client walking, a fresh NPC quote/approval when needed, and confirmed arrival. We do not have Master's named route editor. See the [return runner](../../extension/runner/return-trip.mjs). |
| Dungeons and daily jobs | Per-account activity list, visible order, shared settings and status reporting | [`dungeon-run.mjs`](../../extension/runner/dungeon-run.mjs) handles specific phases (clear, boss, gate, exit) using the HUD and scene to verify transitions. There is no general daily queue in the panel. The [mission prototype](missions.md) is separate, and collection remains unverified for unattended use. |
| Coordination and stop | Dashboard can snapshot and restore multiple job switches per account | Training, dungeon, travel, and the compatibility check gate competing character control in [`panel.mjs`](../../extension/side-panel/panel.mjs). The opt-in automatic skill path is notice-driven with its own serialized submissions and verifies the level while training and loot continue. We do not resume automation merely because a disconnected account reconnects. |
| Background operation | Account groups, bulk controls, reconnect settings, and window diagnostics. No comparable benchmark was run. | Two or three of the user's accounts, manual game login, and background training with measured RAM/CPU. The documented [three-account, two-hour test on 4 GB](../development.md#gono-go-run) remains the benchmark; release-note claims are not a performance comparison. |
| Observability | Searchable per-account activity journal and actionable hints | The training runner logs session events and exposes EXP/đồng stats; Electron has separate process metrics. These are not yet a common job history. See [`combat-run.mjs`](../../extension/runner/combat-run.mjs) and [`app/metrics.mjs`](../../app/metrics.mjs). |

## What we should take from it

1. **Start with a small local activity journal.** Record account, routine, phase, outcome, and a stable reason such as `waiting-for-map`, `blocked-by-dialog`, `stopped-by-user`, or `result-unconfirmed`. Distinguish queued, submitted, and verified. Bound retention and coalesce repeated wait messages. Never record raw game traffic, login data, or tokens. Reuse the events we already have rather than add another polling loop.
2. **Add one supported daily combat objective before building a scheduler.** Use the original client's tracker as evidence, start from the selected objective, and hand off to the existing combat/travel runners only when needed. Unknown objectives and unverified results should stop the job. Keep independent work running; serialize only competing movement/combat or a real prerequisite. Add a queue only after multiple jobs have verified transitions. This matches the [current roadmap](../roadmap.md#next-slice-finish-the-current-daily-combat-mission). Publisher rules for third-party automation are still unverified.
3. **Add saved patrol spots only if the current training-area patrol isn't enough.** Keep route policy in `extension/routines/`, call the existing travel runner for movement, and require arrival before training starts at the next spot. No need to adopt a separate game client, cross-account trading, proxy hooks, or remotely loaded automation code. Keep recovery visible and leave login to the game.

The biggest unanswered question is **Master's in-game target and skill selection**, not whether it has configurable automation. The sample contains the control UI and evidence that the H5 scripts load and can be replaced, but this pass did not recover the script bodies that decide those actions. A follow-up would need an authorized copy of the exact H5 script build to inspect offline; the UI and native imports alone cannot answer it.
