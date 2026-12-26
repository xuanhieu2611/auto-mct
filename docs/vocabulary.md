# Vocabulary

One name per idea, so the code, the docs, the panel, and what players say all point at the same thing.

## Language rule

- **Players see Vietnamese.** Every label, hint, status line, log note, and error that a player can see is in Vietnamese, in both shells. Use the labels below exactly.
- **Everything else is English:** code, identifiers, comments, docs, commits, tests' descriptions, and how we talk about the project.
- **Developer view stays English.** Controls only a source checkout shows (see [developer view](development.md#developer-view)) are for us, so they keep English labels and raw values.
- **Game terms stay as the game writes them,** in both languages: đồng, chân khí, EXP, Hoa Hồng, Võ Công Đơn, Thể lực, Khinh công, Tinh Anh, Liên trảm, PK, Trạng thái hòa bình, Về thành, Hồi sinh, Xác nhận, Hủy bỏ, bang hội, tổ đội, môn phái, and map and NPC names such as Tương Dương, Truyền Tống, and Cổ Mộ Mật Thất. English docs write them in Vietnamese too, without translating.
- When a player reports something in their own words, find it in the "Players may say" column, then use the English name with the team and the Vietnamese label in the panel.

## Features

| English name (docs, code talk) | Panel label | Code | Players may say |
| --- | --- | --- | --- |
| Tự Đánh, our custom training | **Tự Đánh** (on the **Luyện** tab) | `combat`, `training` | auto đánh, auto train, treo máy, luyện công |
| Tự PK, our player-fighting mode, apart from training: it fights only players, around the start or over the whole map, and hunts where players were last seen. Liên Đấu 3vs3 and Thích Khách fight with it | **Tự PK** (on the **Luyện** tab) | `pk`, `pk-session`, `pk-panel`, `pkSettings` | auto PK, treo PK, đánh người, chỉ đánh người chơi |
| Recovery: goes on with what was running after the game reconnects, and starts a routine without progress for an hour again once. No switch; Dừng ends it. The account's tab shows **Đang kết nối lại** or **Cần đăng nhập** | **Kết nối lại** (under the running bar) | `recovery`, `recovery-session`, `connection-page` | rớt mạng, mất kết nối, tự vào lại |
| The game's built-in Tự Đánh | **Tự Đánh của game** | `game.auto` | auto của game |
| Phó bản run | **Phó bản** (tab) | `dungeon` | auto phó bản, đi phó bản |
| Level 30 phó bản, available in the queue | **Phu Tử Trận** | `phu-tu` | phó bản 30 |
| Level 50 phó bản in the queue (scene 20195) | **Vạn Thú** | `van-thu` | phó bản 50, Vạn Thú Trận |
| The Phó bản queue: the player's ordered entries to run in one Start, each a phó bản added by clicking its card or dragging it into place, the same one as often as wanted and in any order, reordered by dragging, each with its own one-shot and Hết lượt choices; progress shows as **Phó bản 3/4: Liên Trảm** and ends with **Đã chạy hết hàng chờ**. While it runs, each entry is marked **Đang chạy**, **Xong**, **Bỏ qua**, or **Đã dừng** | **Thêm vào hàng chờ** (a card per phó bản, named **Thêm … (cấp …) vào hàng chờ** for screen readers), **Hàng chờ**, **Xóa hết**, button **Bỏ … khỏi hàng chờ** | `dungeonQueue` (saved; the older `dungeonList` is migrated once), `dungeonSettings` (saved `bossSpacing` and `revive`), `list`, `saveList`, `startQueue`, `queue`, `results` | chạy nhiều phó bản, đi liền nhiều phó bản, xếp hàng phó bản, đi xen kẽ |
| Until used up: a queue entry that runs its phó bản again and again until Truyền Tống's list says no attempt is left; progress shows the pass and the attempts the list showed before it entered, as **Liên Trảm lần 2 (còn 1 lượt)** | **Hết lượt** | `untilUsedUp`, `pass`, `count` | chạy hết lượt, đi tới hết lượt, cày hết lượt |
| Mission run: Nhiệm Vụ Ngày or Nhiệm Vụ Tuần, round after round | **Nhiệm vụ ngày**, **Nhiệm vụ tuần** (rows in **Hàng ngày**), choices in **Cài đặt › Nhiệm vụ** | `mission`, `missionSettings` (saved `raise` and `skip`; seeded once from the older `dailySettings`) | auto nhiệm vụ, nv ngày, nv tuần, nhiệm vụ vòng |
| Hàng ngày, the daily chain: the steps the player turned on, run one after another; progress shows as **Bước 2/4: Phó bản** and ends with **Đã chạy hết Hàng ngày** | **Hàng ngày** (tab), one row per step, in the list **Các việc** | `daily`, `daily-session`, `dailySteps`, `dailySettings` | auto hằng ngày, làm hết việc trong ngày, treo cả ngày |
| Hàng ngày's last step: walk back to the saved training spot and start Tự Đánh with the saved settings | **Về chỗ luyện rồi Tự Đánh**, its row's line "Chỗ luyện: …", or "Chưa có. Bắt đầu Tự Đánh ở chỗ luyện một lần." | `train`, `trainAtSpot`, `trainingSpot` | về bãi rồi treo |
| Market buying: looks the player's listed items up in other players' stalls and, with **Tự mua** on, buys the cheapest lots per piece first within the player's limits. Runs beside Tự Đánh, Tự PK, and Phó bản | **Mua ở gian hàng** (tab **Gian hàng**); per item **Tên món**, **Mua bằng**, **Giá cao nhất mỗi cái**, **Số lượng muốn có**; **Tự mua** (off: only shows prices), **Chi tối đa mỗi ngày**, **Luôn giữ lại**, **Xem lại sau** | `market`, `market-session`, `stall-page`, `marketSettings` (`items`, `buy`, `cap`, `floor`, `everyMinutes`), `marketSpent` | mua gian hàng, mua sạp, săn đồ rẻ, dò giá |
| Claim free gifts: open the game's Điểm danh and Hoạt động windows and press every free gift button that is enabled, once from its own row or as a Hàng ngày step | **Nhận quà** (row in **Hàng ngày**) | `gift`, `gift-session`, `gift-page`, `gifts` | nhận quà, điểm danh, nhận thưởng online, nhận rương năng động |
| Vận tiêu, escort: a personal escort taken at Hàn Nã Sơn and led to its destination, or a guild escort joined from the bang chủ's invitation and followed, then handed in for the chosen reward, from its own row or as a Hàng ngày step | **Vận tiêu** (row in **Hàng ngày**, choices in **Cài đặt › Vận tiêu**) | `escort`, `escort-session`, `escort-page`, `escortSettings` | đi tiêu, áp tiêu, chạy tiêu, vận tiêu bang |
| Vận tiêu's choices: personal or guild, the cart, the destination, the reward picked at the hand-in, and going only with Trạng thái hòa bình for more than 15 minutes | **Loại**: **Cá nhân**, **Bang hội**; **Tiêu Xa**; **Điểm đến**; **Phần thưởng**; **Chỉ đi khi hòa bình** | `mode`: `personal`, `guild`; `cart`, `destination`, `reward`, `peaceOnly` | chọn xe tiêu, chọn quà tiêu, chỉ đi lúc hòa bình |
| Thích Khách, assassin missions: take a Thích Khách Mật Lệnh at Lục Tiểu Phụng, find the player it names on that player's channel and map, defeat them with our Tự Đánh, hand the mission in and claim the reward, turn after turn while the game still gives free turns today, from its own row or as a Hàng ngày step | **Thích Khách** (row in **Hàng ngày**, choices in **Cài đặt › Thích Khách**) | `assassin`, `assassin-session`, `assassin-page`, `assassinSettings`, `assassinExtras` | đi thích khách, ám sát, mật lệnh, nv thích khách |
| Thích Khách's paid options, all off by default: a new target for 5 TPoint when the target's map can't be reached or after more than 3 deaths on one target, and more turns from Thích Khách Mật Lệnh already in the bag, up to a count per day | **Đổi mục tiêu khi không vào được map (5 TPoint)**, **Đổi mục tiêu khi chết quá 3 lần (5 TPoint)**, **Dùng thêm Thích Khách Mật Lệnh**, **Số mật lệnh mỗi ngày** | `rerollMap`, `rerollDeaths`, `extras`, `extraCount` | đổi mục tiêu, tạo mới mục tiêu, dùng mật lệnh, mua thêm lượt |
| Liên Đấu 3vs3, Arena 3v3: the three of the player's accounts running it in the desktop app at the same time tell each other their character names through the app, form the game's team (one leads, two join), and play the cross-server 3v3 arena with our Tự Đánh, match after match, from its own row or as a Hàng ngày step; the extension hides it | **Liên Đấu 3vs3** (row in **Hàng ngày**, choices in **Cài đặt › Liên Đấu 3vs3**) | `arena`, `arena-session`, `arena-page`, `arenaSettings` | đánh 3vs3, đấu trường, liên đấu, treo 3v3 |
| Lead the team: Liên Đấu 3vs3's switch, saved per account and off by default, on for exactly one of the three accounts. That account forms the game's team, invites the other two by the names the app reports, and registers; the other two accept its invite and registration | **Làm đội trưởng** | `lead` | làm trưởng nhóm, chọn đội trưởng, acc chính |
| The game's two matching boxes, which the leader sets before registering: only teams with at least 90% of our lực chiến, and only teams in the same 10-level bracket (both on by default) | **Bắt cặp theo lực chiến**, **Bắt cặp theo cấp** | `matchPower`, `matchLevel` | ghép theo lực chiến, ghép theo cấp |
| Liên Đấu 3vs3's other choices: a boss before players in a match; picking up Thần Phù in a match (on by default); picking up items on the ground in a match, such as a boss's drops (on by default); claiming the Túi Liên Đấu's rewards at the start and after each match (on by default); taking the Túi Liên Đấu's items, except potions, into the bag after each match; sorting the bag after each match (on by default); and ending at the day's danh vọng limit | **Ưu tiên đánh Boss**, **Nhặt Thần Phù**, **Nhặt đồ trong trận**, **Nhận lợi ích sau trận** (**Nhận lợi ích** in summaries), **Lấy vật phẩm Túi Liên Đấu**, **Sắp xếp hành lý**, **Dừng khi đủ danh vọng hôm nay** | `preferBoss` (`bossFirst` in Tự Đánh), `charms`, `drops` (`loot` and `lootAside` in Tự Đánh), `claim`, `loot`, `sort`, `stopAtLimit` | nhặt túi liên đấu, dọn túi, đủ danh vọng thì nghỉ |
| Raise a daily's reward level with Thưởng Phạt Lệnh: never, on the 10th and 20th rounds until Chân Long Đồng Nhân is offered, or every round to 10 | **Tăng phần thưởng**: **Không tăng**, **Lần 10, 20: tới khi có Chân Long Đồng Nhân**, **Mọi lần: lên mức 10** | `raise`: `off`, `prize`, `top` | tăng thưởng, up thưởng, up tới khi ra Chân Long |
| Abandon a daily's rounds other than the 10th and 20th right after accepting them, through the game's task window, so the run goes straight to the milestone rounds | **Chỉ làm lần 10, 20** (switch in **Cài đặt › Nhiệm vụ**), status **Đang hủy** | `skip`, `skipsRound`, `abandon` | bỏ qua nhiệm vụ, hủy nv, skip nv, chỉ làm lần 10 20 |
| Check map (developer only) | Check map | `dungeon-probe` | |
| Walk back after a death, and the approval of a paid teleport on the way | **Quay lại chỗ luyện**, **Dừng chuyến đi**; the approval box **Dịch chuyển · cần bạn duyệt** with **Phí dịch chuyển**, **Đồng hiện có**, **Còn lại**, and buttons **Trả … đồng** and **Hủy** | `walkBack`, `townOnDeath`, `walk-back`, `return-trip` | chết tự chạy về, tự về bãi |
| Training outing: Tự Đánh pauses for one enabled activity, then resumes with the same settings | **Chuyến phụ** (the Cài đặt section, and the status, e.g. **Đang đi sửa đồ…**) | `outing` | chạy việc phụ lúc treo |
| Repair broken worn gear as a training outing | **Sửa đồ** | `repair` | tự sửa đồ, sửa trang bị |
| Restock listed potions when one runs out as a training outing | **Mua thuốc** | `potions` | tự mua thuốc, hết thuốc |
| Hunt selected world bosses as a training outing | **Săn Boss thế giới** | `bossHunt` | săn boss, boss thế giới |
| Hunt Sóc Báu as a training outing | **Săn Sóc Báu** | `socBau` | săn sóc, đánh sóc |
| Move to the next saved spot when too few monsters remain in range | **Đổi chỗ luyện** | `spotRotation` | đổi bãi, xoay bãi |
| Auto-upgrade | **Tự nâng võ công** (switch on **Luyện**) | `auto-upgrade`, `notification-upgrades` | auto nâng skill, tự up skill |
| Hide top announcements | **Ẩn thông báo đầu màn hình** | `hideBroadcasts`, `broadcast-filter` | tắt chữ vàng, tắt thông báo chạy |
| Low graphics: the game's own lighter settings (30 frames per second, no skill effects, other players and all names hidden, no screen shake) for this game window only, off by default, kept on across reloads and put back when switched off | **Đồ họa nhẹ** (switch in **Cài đặt › Hiển thị**) | `lowGraphics`, `graphics-session`, `graphics-page` | giảm đồ họa, đồ họa thấp, chế độ máy yếu, giảm lag |
| Activity log | **Nhật ký**, button **Sao chép nhật ký**, a red number for how many notes it has | `events`, `training-log` | log |
| Running bar: one stop per running routine, which also marks that routine's tab; while a teleport waits for approval, a button to show it | **Đang chạy**, "N đang chạy", stops **Tự Đánh**, **Tự PK**, **Phó bản**, **Nhiệm vụ ngày**, **Nhiệm vụ tuần**, **Hàng ngày**, **Vận tiêu**, **Thích Khách**, **Liên Đấu 3vs3**, **Nhận quà**, **Gian hàng**, **Nâng võ công**, **Chuyến đi**; **Cần duyệt**, **Xem giá** | `running-bar`, `data-proxy`, `data-tab` | |
| Site access (extension only) | **Quyền truy cập trang game**, button **Cho phép truy cập** | H5 access, `optional_host_permissions` | |
| Developer view: the badge in the tab bar, the Cài đặt section, and the map probe on Phó bản | Developer, **Preview the user view**, **Check game tab**, **Check map** | `developer`, `RELEASE`, `set-dev` | |
| Desktop app | **ứng dụng Auto MCT** | `app/` | app, bản máy tính |
| Hide or show the desktop app's side panel, so the game takes the whole width; every routine keeps running. A tab strip button and the View menu's switch, shortcut Cmd+B on macOS and Ctrl+B on Windows | **Ẩn bảng**, **Hiện bảng** (tab strip), **Hiện bảng Auto MCT** (menu) | `panelOpen`, `setPanelOpen`, `tabs:panel` | ẩn bảng, thu gọn, đóng bảng, mở rộng game |
| The tab strip's mark on an account that runs a routine, and the Stop that stands in for the panel's while it is hidden, which stops every routine of the selected account | dot **Đang chạy**, button **Dừng** | `running`, `tabs:stop`, host message `stop` | đang treo, dừng hết |
| The desktop app's shortcut menu, for the selected account: press the panel tab's start button, stop every routine, and go to the next or previous account | **Tài khoản** (menu), **Bắt đầu**, **Dừng**, **Tài khoản kế tiếp**, **Tài khoản trước**; **Cài đặt…** (app menu on macOS, File on Windows) | `shortcuts`, `runShortcut` | phím tắt, chuyển tab |
| The tab strip's keyboard button: a card that lists every shortcut with its keys spelled out (Cmd or Ctrl, Shift, Enter, Tab) and says what it does | **Phím tắt** | `openShortcuts`, `tabs:shortcuts`, `app/ui/shortcuts.html` | phím nóng, xem phím tắt |
| Close an account's game but keep its tab, login, and settings, after a question; a click on the dimmed tab opens it again. Shortcut Cmd+W on macOS and Ctrl+W on Windows | **Đóng tab** (File menu and question), "đã đóng, bấm để mở lại" | `closeTab`, `closedAccounts`, `close-tab` | tắt tab, đóng acc |
| Remove an account with its login and settings, after a question | **Xóa** (the tab's ×) | `tabs:remove` | xóa acc |
| The question before the app quits or its window closes while a game is open | **Thoát Auto MCT?**, **Thoát**, **Hủy** | `confirmQuit`, `guardQuit` | tắt app |
| The rest of the tab strip: add an account, the app's total memory, and keeping the computer from sleeping | **Thêm tài khoản**, **Bộ nhớ …**, **Không cho máy ngủ** | `tabs:add`, `memoryMB`, `keepAwake` | thêm acc, RAM, treo máy không ngủ |
| Chrome extension | **tiện ích Chrome** | `extension/` | extension, tiện ích |

## Panel layout

The side panel has three tabs that start things and one that holds every option. The top bar and the dock stay in place; only the content between them scrolls.

| English name | Panel label | Code | Players may say |
| --- | --- | --- | --- |
| The training tab, for Tự Đánh and Tự PK, with a two-way switch between them | **Luyện** (tab), switch **Tự Đánh** \| **Tự PK**, named **Cách luyện** for screen readers | `train`, `.seg` | tab luyện, tab treo |
| The settings tab: every option, in sections that open in place, in three groups | **Cài đặt** (tab), groups **Luyện**, **Việc hàng ngày**, **Chung** | `settings`, `settings-list` | cài đặt, tùy chỉnh |
| A Cài đặt section: a card with a brush-character icon (green when something inside is on), its name, a one-line description, and what is on. It opens right under its header, one at a time. Docs write one as **Cài đặt › Khi chết** | **Luyện**: **Cách đánh** 武, **Nhặt đồ** 拾, **Khi chết** 生, **Dùng đồ trong túi** 用, **Chuyến phụ** 行; **Việc hàng ngày**: **Phó bản** 副, **Nhiệm vụ** 任, **Vận tiêu** 鏢, **Thích Khách** 刺, **Liên Đấu 3vs3** 鬥 (desktop app only); **Chung**: **Hiển thị** 顯, **Giới thiệu** 夢, and Developer (developer view only) | `.acc`, `set-<id>` with `set-<id>-head`, `-body`, `-sum`, `-ico` | |
| A Cài đặt section's one-line state, when nothing in it is on or it is as it came | **Tắt**, **Mặc định** | | |
| A Cài đặt section's one-line description under its name | Cách đánh "Đánh quái nào trước, đổi quái ra sao", Nhặt đồ "Tự nhặt đồ rơi theo loại bạn chọn", Khi chết "Hồi sinh, hoặc về thành rồi quay lại", Dùng đồ trong túi "Chỉ dùng đồ có sẵn, không mua thêm", Chuyến phụ "Tạm dừng đi việc khác, xong quay lại luyện", Phó bản "Cách đánh trong phó bản", Nhiệm vụ "Nhiệm vụ ngày và tuần", Vận tiêu "Loại, xe, điểm đến, phần thưởng", Thích Khách "Lựa chọn tốn TPoint hoặc mật lệnh", Liên Đấu 3vs3 "Đội trưởng, boss, Thần Phù, túi", Hiển thị "Thông báo, đồ họa", Giới thiệu "Phiên bản, về Auto MCT" | `.sec-desc` | |
| What a Cài đặt section has on, in short, beside its name. Tự Đánh's own sections use the short labels in [Tự Đánh settings](#tự-đánh-settings) | Khi chết **Hồi sinh**, **Hồi sinh khi luyện**, **Hồi sinh trong phó bản**, **Quay lại**; Phó bản **Giữ khoảng cách**; Nhiệm vụ **Chỉ làm lần 10, 20**, **Tăng tới Chân Long**, **Tăng lên mức 10**; Vận tiêu **Cá nhân** or **Bang hội** with the cart and destination; Thích Khách **Đổi mục tiêu (5 TPoint)**, **Thêm N mật lệnh**; Liên Đấu 3vs3 **Đội trưởng** or **Thành viên**, then the switches that are on, **Dừng khi đủ danh vọng** for the last; Hiển thị **Ẩn thông báo**, **Đồ họa nhẹ**; Giới thiệu the version | `.sec-sum`, `deathSummary` and the other `*Summary` functions | |
| Cài đặt › Nhiệm vụ's reward choice, which only a daily has | **Tăng phần thưởng (Nhiệm vụ ngày)** | `mission-raise` | |
| Cài đặt search | placeholder "Tìm cài đặt, ví dụ: hồi sinh, đồ họa", named **Tìm cài đặt** for screen readers, result "… trong Khi chết", none "Không có cài đặt nào khớp." | `searchSettings` | tìm cài đặt |
| A Luyện section of Cài đặt while Tự Đánh runs | "Khóa trong lúc Tự Đánh chạy. Dừng Tự Đánh để đổi." | | |
| Cài đặt › Nhiệm vụ's note that one copy of its choices serves both ways to run | "Dùng cho cả khi chạy riêng lẫn trong Hàng ngày." | `missionSettings` | |
| What else is on, on a start tab, one line per Cài đặt section; a line opens its section. While Tự Đánh runs and hides its quick choices, Luyện's also shows Mục tiêu, Phạm vi, and Người chơi (only when something in it is on), as lines that open nothing. Luyện's is folded until Tự Đánh runs | **Đang áp dụng**; on Phó bản also "Bấm một dòng để đổi", "Khóa khi đang chạy" | `.line`, `.line-static` | |
| Phó bản's Đang áp dụng line for boss spacing | **Với boss**: "Giữ khoảng cách", "Không giữ khoảng cách" | `bossSpacing` | |
| The player options on Luyện, for the selected mode | **Người chơi** | `.pl` | |
| A setting's explanation: on **Luyện** the setting's own label, underlined with dots, shows it when tapped, so no small text or **?** sits beside it; elsewhere a **?** button does | the setting's label; **?** | `.tip`, `.q`, `.hint` | |
| The dock: the tab's one main button, always in the same place | **Bắt đầu Tự Đánh**, **Bắt đầu Tự PK**, **Dừng Tự Đánh**, **Dừng Tự PK**, **Bắt đầu N phó bản**, **Hàng chờ trống**, **Bắt đầu N việc**, **Dừng**. While another routine holds the character, a note under it, "Chờ X dừng". Tự PK's buttons show **Tab** while the key works them | `.dock`, `data-dock` | nút bắt đầu |
| Waiting on another routine that holds the character | "Chờ X dừng" | `runningElsewhere`, `showHolder` | |
| A Hàng ngày row: run only that task now, ticked or not, and stop it | **Chạy**, **Dừng** | `.job-run` | chạy riêng, chạy một việc |
| Hàng ngày row summaries | "Tới hết lượt hôm nay", "Tới hết lượt tuần này", "Lượt miễn phí, không tốn TPoint", "Điểm danh, Hoạt động, rương Năng động", "Chỗ luyện: …", "Chỉ làm lần 10, 20 · Tăng tới Chân Long" | `.job-sum` | |
| Phó bản queue drag help, the empty queue, and a row's grip | "Kéo vào hàng chờ ở chỗ bạn muốn, hoặc bấm để thêm vào cuối. Kéo ⋮⋮ để đổi thứ tự.", "Kéo phó bản vào đây, hoặc bấm một phó bản bên dưới.", grip "Kéo để đổi thứ tự …, hoặc dùng phím mũi tên" | `queue-drag`, `.grip` | kéo thả |
| Our own scrollbar: a thin bar over the right edge while there is more to scroll, and a fade at the bottom while more sits below | (no label) | `scroll-area`, `.thumb` | thanh cuộn |

## Tự Đánh settings

| English name | Panel label | Code | Players may say |
| --- | --- | --- | --- |
| Tự Đánh's Cài đặt sections, the **Luyện** group. Luyện's **Đang áp dụng** and the copied log name each by its short label | **Cách đánh**, **Nhặt đồ**, **Khi chết**, **Dùng đồ trong túi** (short **Dùng đồ**), **Chuyến phụ** | `set-fight`, `set-loot`, `set-death`, `set-items`, `set-outings`, `summaryGroups` | |
| Target mode | **Mục tiêu** | `targetMode` | |
| Monsters only | **Chỉ đánh quái** | `monsters` | |
| Any target | **Mọi mục tiêu** | `all` | |
| Players first | **Ưu tiên người chơi** | `players` | giữ bãi, đuổi người |
| Intercept named characters | **Chặn**; full name **Chặn nhân vật theo tên** for screen readers | `interceptName` | ưu tiên người cụ thể |
| Spare players | **Chừa**, on both modes | `spare` | |
| Spare guildmates | **Bang hội** in the Chừa row; **Chừa bang hội** elsewhere | `spare.guild` | |
| Spare party members | **Tổ đội** in the Chừa row; **Chừa tổ đội** elsewhere | `spare.party` | |
| Spare spouse | **Phu thê** in the Chừa row; **Chừa phu thê** elsewhere | `spare.spouse` | |
| Spare named characters | **+ Tên** in the Chừa row; **Chừa theo tên** elsewhere | `spare.names` | |
| Friends | **Hảo hữu** (game term, option deferred) | `game.isFriend` | bạn bè |
| Whole map | **Toàn bản đồ** | `wholeMap` | cả map, full map |
| Training range | **Phạm vi** | `range` | tầm, bán kính |
| Player range | **Phạm vi người chơi** | `playerRange` | |
| Tiles | **ô** | tiles | |
| Elites | **Đánh Tinh Anh** | `elites` | đánh boss tên |
| One-shot farming, on by default. The panel defines it as **vừa di chuyển vừa đánh** | **Một chiêu một quái** | `oneShot` | đánh lướt, vừa di chuyển vừa đánh |
| Where one-shot farming walks between shots in a training area. **Đi vòng quanh** (`loop`, default) follows the fixed loop. **Tới quái gần nhất** (`nearest`), experimental, goes to the nearest monster not just shot and waits beside it, and casts a ready area skill (**chiêu diện rộng**) before the others. The summary names it | **Cách đi giữa các chiêu** (thử nghiệm) | `oneShotWalk` | đuổi quái, săn quái |
| Save the 10th kill of each Liên trảm streak for the normal monster in reach with the most HP; summary **Liên trảm 10** | **Liên trảm thứ 10** | `tenthKill` | dồn chiêu thứ 10, chém thứ 10 |
| Dungeon boss spacing | **Giữ khoảng cách với boss** | `bossSpacing` | thả diều |
| Keep jumping in fights with players while training, and how: one choice, off by default. Tự PK has its own with the same label | **Nhảy khi PK**: **Tắt**, **Quanh mục tiêu**, **Lùi giữ tầm** | `jumpToPlayers`, `pkJumpStyle` | khinh công đuổi, nhảy né, kiểu nhảy |
| Jump around the target, the default style | **Quanh mục tiêu** | `around` | |
| Jump away from the target while staying in skill reach | **Lùi giữ tầm** | `retreat` | |
| Revive in place, in Tự Đánh and Phó bản, each with its own switch in **Cài đặt › Khi chết** | **Hồi sinh tại chỗ** (short), **Hồi sinh tại chỗ khi luyện** (Tự Đánh), **Hồi sinh tại chỗ trong phó bản** (Phó bản) | `revive`, `training-revive`, `dungeon-revive` | hồi sinh bằng hoa hồng |
| Loot | **Nhặt đồ** (section), switch **Tự nhặt đồ rơi** | `loot` | auto nhặt |
| Loot categories | **Loại vật phẩm**: Đồng, Trang bị, Nhiệm vụ, Thuốc, Nguyên liệu, Khác | `money`, `equip`, `task`, `drug`, `material`, `other` | |
| Equipment filter | **Lọc trang bị**: Cấp tối thiểu, Phẩm chất, Cùng môn phái hoặc không giới hạn | `minLevel`, `minQuality`, `ownSect` | |
| Training spot, saved where the player last started Tự Đánh | **chỗ luyện** | `anchor`, `home`, `spot`, `trainingSpot` | bãi |
| Repair outing switch | **Sửa đồ** | `repair` | tự sửa đồ |
| Potion outing switch, potion list with a target count per potion, and spending cap in đồng per trip | **Mua thuốc**: **Thuốc**, **Số lượng**, **Tối đa mỗi chuyến** | `potions`: `enabled`, `items` (`name`, `count`), `cap` | mua thuốc, giới hạn tiền thuốc |
| Use a bagged x2 EXP pill while training (off by default) | **Tự dùng Kinh Nghiệm Đơn x2**. Hint: "Dùng một Kinh Nghiệm Đơn x2 có sẵn trong túi khi chưa có hiệu ứng của Kinh Nghiệm Đơn." | | tự cắn x2, dùng đơn x2 |
| Use a bagged Đá Mài when worn gear breaks (off by default) | **Tự dùng Đá Mài**. Hint: "Dùng một Đá Mài có sẵn trong túi khi độ bền của trang bị đang mặc về 0." | | tự dùng đá, mài đồ |
| World boss outing switch and boss checklist | **Săn Boss thế giới**, **Boss**, **Làm mới** | `bossHunt`: `enabled`, `names` | chọn boss |
| Sóc Báu outing switch | **Săn Sóc Báu** | `socBau` | săn sóc |
| Spot rotation switch, add-current-spot button, and saved spot list | **Đổi chỗ luyện**, **Thêm chỗ này**, **Các chỗ luyện**, **Bỏ** (remove a spot) | `spotRotation`, `spots` | thêm bãi, danh sách bãi |
| Current training outing status, not a switch | **Chuyến phụ** (e.g. **Đang đi sửa đồ…**) | `outing` | đang đi sửa đồ |
| Session metrics | **Thời gian**, **Đồng**, **EXP**, rate **/giờ** | `stats` | |

## Tự PK settings

Tự PK reuses Tự Đánh's labels where the idea is the same. Its choices are saved apart from Tự Đánh's.

| English name | Panel label | Code | Players may say |
| --- | --- | --- | --- |
| Area: tiles around the start, or the whole map (on by default) | **Phạm vi** (ô), **Toàn bản đồ** | `range`, `wholeMap` | cả map |
| Mouse-controlled movement: the player steers, with the game's own **Tự động nhảy (F4)** turned on for the run, and Tự PK only picks players in skill reach and casts. Off by default. Not "Tự di chuyển", which would read as moving automatically | **Di chuyển bằng chuột** | `mouseMove` | lái chuột, nhảy theo chuột |
| Tab key: with it on, pressing Tab in the game starts Tự PK with the saved settings, or stops it. Off by default, since a stray Tab would start a fight. | **Bật tắt bằng phím Tab** | `tabKey`, `pk-key` | phím tắt PK, bật nhanh |
| Next target, with **Di chuyển bằng chuột**: a right-click on the map moves to the next player in skill reach and stays on them. Log note **Đổi mục tiêu sang …**; "(đã chọn)" or "đã chọn …" on the on-screen status | **chuột phải để đổi người** | `nextTarget`, `chosen` | đổi mục tiêu tay, chuyển người |
| On-screen status: a small line over the game while Tự PK runs, with the same text as the panel's status line | **Tự PK · …** | `showStatus` | |
| Mouse-controlled movement with nobody in reach, status line | **Đang chờ người chơi vào tầm chiêu…** | `steered` | |
| Mouse-controlled movement when the game's F4 can't be turned on, log note | **Không bật được Tự động nhảy (F4) của game. Hãy tự nhảy bằng Shift + chuột trái.** | `startAssist` | |
| Keep jumping in fights; also applies to Liên Đấu 3vs3 and Thích Khách, not to **Di chuyển bằng chuột** | **Nhảy khi PK**: **Tắt**, **Quanh mục tiêu**, **Lùi giữ tầm** | `jumpToPlayers`, `pkJumpStyle` | khinh công đuổi, nhảy né |
| Enemies: players fought before anyone else, by exact character name or exact guild name. **Chừa** wins over it, and Liên Đấu 3vs3 and Thích Khách don't use it. Not Tự Đánh's **Chặn nhân vật theo tên** (`interceptName`), which guards a training spot: names only, one player at a time, waits for them to revive, then goes back to the spot. Also **Kẻ thù** in the copied log | **Kẻ thù**, with **+ Tên** and **+ Bang hội**; **Kẻ thù theo tên**, **Kẻ thù theo bang hội** for screen readers | `enemies.names`, `enemies.guilds` | đánh kẻ thù, ưu tiên bang địch |
| Fighting a listed enemy, status line; **Đánh trả …** wins when they hit first | **Đang đánh kẻ thù …** | `isEnemy` | |
| Switching targets: each attack goes to a different player in reach, in rounds. Off by default. **Đổi mục tiêu** in the copied log. Liên Đấu 3vs3 and Thích Khách don't use it. Not **Một chiêu một quái**, which is for monsters | **Đổi mục tiêu liên tục** | `switchTargets` | đánh lan, xoay mục tiêu |
| Spare players, as in Tự Đánh (Chừa tổ đội on by default) | **Chừa**: **Bang hội**, **Tổ đội**, **Phu thê**, **+ Tên** | `spare` | |
| Hunting with no player in sight, status lines | **Đang tới chỗ vừa thấy người chơi…**, **Đang ra giữa bản đồ tìm người chơi…**, **Đang quét bản đồ tìm người chơi…** | `hunt` | đi tìm người |
| A refusal in a Liên Đấu 3vs3 match, log note | **… đang ở Trạng thái hòa bình. Đánh người khác hoặc chờ 5 giây.** | `peaceSkips` | |
| In a match, with no one else to fight, waiting on the spot for a shield to end, status line | **Đang chờ … hết Trạng thái hòa bình…** | `pkWaitFor` | đứng chờ hết bảo vệ |

## Words for things

| English | Panel | Notes |
| --- | --- | --- |
| character | nhân vật | |
| monster | quái | |
| boss | boss | |
| player | người chơi | |
| protected or invincible player | bảo vệ, vô địch; **… đang được bảo vệ hoặc vô địch. Bỏ qua người này.** | The game's wording, from its Trợ Chiến option "Không PK người có bảo vệ, vô địch". Tự Đánh skips such a player before attacking and notes it once per shield. |
| skill (to upgrade) | võ công | The game's skill window is Võ công. |
| cast, shot | chiêu | "Mỗi chiêu", "bắn chiêu". |
| map | bản đồ | |
| channel | kênh | The game's channel picker lists the server's channels. |
| World boss information | Thông tin BOSS | The game's tab within Hoạt động. |
| An outing or bag item turned off after it failed | **Đã tắt … tới lần Bắt đầu sau.** | Names the switch, after the reason. |
| A spot rotation can't reach | **Bỏ qua chỗ này tới lần Bắt đầu sau.** | After the reason. |
| World boss outing progress | **Boss thế giới: … ở … (kênh n)** | Shows the current boss, map, and channel. |
| gate | cổng | |
| floor (Doanh Trại, Mê Cung) | tầng | |
| Doanh Trại money floors | tầng 5 và 15 | Our Tự Đánh, one kill at a time with single-target skills when the bar has one, its drops picked up before the next. Đồng is always picked up, plus the player's loot choices. |
| Mê Cung's gates | **cổng 1**, **cổng 2** | Each floor's two gates besides the one to Tương Dương. The game labels neither, so cổng 1 is the left one. One leads up; the run learns which. |
| Mê Cung's secret room | Mê Cung Thần Bí | The game's name. A gate can lead there; its own gate leads back to a floor. |
| Mê Cung floor-16 reward | phần thưởng tầng 16 | The run checks for an XP or level gain before leaving. The success status **Đã ghi nhận kinh nghiệm ở tầng 16** reports the gain without attributing it to the NPC. |
| Dungeon entry phase | **Đang vào phó bản** | NPC walk and entry |
| step (Hàng ngày) | bước | One routine of the chain, such as Nhiệm vụ ngày or Phó bản. It ends done (xong), skipped (bỏ qua), or stopped, and only a stop ends the chain. |
| skip a phó bản of the queue | bỏ qua, **Bỏ qua** | One with no attempt left (hết lượt), below its level, not in the game's list of those the character can enter, or unreadable. |
| attempt (dungeon entry) | lượt | Truyền Tống's list counts them as `used/max lần`. |
| stage (Thiên Quan) | ải | |
| daily mission | Nhiệm Vụ Ngày, **Nhiệm vụ ngày** | The game's own name, task 3002, 20 a day. |
| weekly mission | Nhiệm Vụ Tuần, **Nhiệm vụ tuần** | Task 3001, 200 a week. |
| mission round | lần | The game's dialog and tracker count rounds as `(n/20)` and `Lần [n/20]`. |
| reward level | mức thưởng | The game's panel calls it Mức độ, 1 to 10, raised by its Tăng phần thưởng button. |
| milestone round | lần 10, lần 20 | A daily's 10th and 20th rounds, which also offer items, rerolled with each Tăng phần thưởng press. |
| accept, hand in | nhận, trả | The NPC dialog marks them `(nhận)` and `(giao)`. |
| abandon a mission round | hủy, **Hủy** | The game's task window (Bảng nhiệm vụ) button, which asks "Xác định bỏ nhiệm vụ?" before sending. |
| collect objective, buying it | Thu thập, **Đang mua** | A Thu thập item is bought at the shop (Giao dịch) of the NPC at the objective's spot. |
| hand in an item | nộp, **Nộp** | The game's picker at a hand-in that takes an item, titled "Trả nhiệm vụ". |
| mount | thú cưỡi | The game's word. Players also say ngựa. |
| stable | chuồng ngựa | The mounts a character keeps, up to the game's slot count. Full is **Chuồng ngựa đã đầy**. |
| catch objective, catching | Bắt, **Đang bắt** | A Bắt objective catches wild mounts (thú cưỡi hoang) of its name around its spot; the game's cast bar reads "Đang bắt...". Players say bắt ngựa. |
| hand in a mount | nộp thú cưỡi, **Nộp** | The game's picker at a hand-in that takes a mount, titled "Trả nhiệm vụ thú", with Nộp, Xem tin, and Hủy. Players say nộp ngựa. |
| sign-in window | Mỗi ngày tích lũy, Điểm danh | The game's monthly sign-in calendar, opened by the HUD's Điểm danh button. |
| sign in for today | **Tích lũy hôm nay** | The window's Tích lũy button, once a day. |
| sign-in milestone gift | **Quà tích lũy … ngày** | One per tab (`N ngày`) under the calendar, claimable once the month's sign-ins reach N. |
| activity window | Hoạt động | The HUD's Hoạt động window, with the tabs Năng động and Phần thưởng đăng nhập và online. |
| daily roll call | **Báo danh Năng động** | Năng động's top Nhận button, once a day ("Mỗi ngày báo danh, nhận được Tpoint khóa!"). |
| activity chest | **Rương Năng động …** | Năng động's four chests, each claimable once the day's Năng động reaches its need. |
| weekly login gift | **Quà đăng nhập … ngày** | Phần thưởng đăng nhập và online's rows "Tuần này đăng nhập N ngày". Online-time tiers go into the bag by themselves. |
| online gift box | **Hộp quà online** | The game's timed gift box on the online tab, claimable when its countdown (`… phút … giây`) reaches 0. |
| dungeon reward | phần thưởng phó bản | The server's "Phần thưởng phó bản đã gửi vào thư" means the run is finished. |
| round (Lưỡng Nghi, Phu Tử Trận) | lượt | The HUD says Lượt. |
| Ordered dungeon hint and target progress | **gợi ý lượt này**, **Đang đánh: … (2/5)** | Phu Tử Trận gives one target order per wave. |
| Ordered dungeon equipment blocker | **Hãy cất thú chiến, tắt ám khí và cung trước khi vào Phu Tử Trận.** | Stop if the fighting mount or either weapon cannot be confirmed off. |
| flag (Liên Đấu 3vs3) | cờ | The arena's flags on Vân Đài. The side holding more when time runs out wins. |
| arena pickup | Thần Phù | The game's name for a pickup on the arena maps. |
| arena maps | Vân Đài, Thập Tự | Vân Đài (scene 20215) is the flags map; Thập Tự (scene 20222) is the players map. |
| match result exit | **Thoát thi đấu** | The result window's only button; it leaves the arena. |
| Match objective status | **Đang chiếm cờ…**, **Đang nhặt Thần Phù…**, **Đang tới chỗ boss…**, **Đã bấm Thoát thi đấu. Đang chờ game đưa về…** | Capturing a flag, picking up a Thần Phù, walking toward the boss's spot on Thập Tự, and waiting after the exit press. |
| teleport | dịch chuyển | |
| free VIP teleport | dịch chuyển miễn phí | World-map travel with an active Võ Lâm Lệnh. |
| game tab | tab game | |
| server | máy chủ | |
| connection | kết nối | |
| settings | cài đặt | |

## Buttons and states

| English | Panel |
| --- | --- |
| Start | Bắt đầu |
| Stop | Dừng |
| Starting | Đang khởi động |
| On, running | Đang chạy |
| Stopping | Đang dừng |
| Done | Xong |
| Skipped | Bỏ qua |
| Stopped | Đã dừng |
| Off | Tắt |
| Paused | Tạm dừng |
| Resumed | Tiếp tục |
| Settings | Cài đặt |
| Copy | Sao chép |
| Approve | Đồng ý |
| Cancel | Hủy |
| Needs approval | Cần duyệt |
| Review cost | Xem giá |

## Writing Vietnamese for the panel

- Address the player as **bạn**, and the character as **nhân vật**.
- Sentence case, short sentences, and a full stop at the end of a status line.
- Name a button in quotes the way it reads, for example `Bấm “Cho phép truy cập”`.
- Numbers use the `vi-VN` format, such as 1.000 đồng. Times use seconds as `30 giây`, or `3 s` in a dense log line.
- No em dash. Use a plain dash, a comma, or a new sentence.
