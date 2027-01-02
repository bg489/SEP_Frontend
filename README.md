# AutoScenarioX Frontend

## Local sign-in and registration

Keep the two checkouts side by side as `Frontend` and `Backend`. The existing
.NET API needs its database connection and matching Supabase project URL.
From `Frontend`, install dependencies with `npm ci` on first use.

1. Copy `.env.example` to `.env.development.local` if that file does not exist.
   Set `VITE_AUTH_MODE=Supabase`, `VITE_DATA_MODE=api`, leave `VITE_API_BASE_URL=`
   empty and set `ASX_SUPABASE_ANON_KEY` to the project's public anon key.
   Keep the local file out of Git. Never use a service role key here.
2. In a terminal in `Frontend`, run `npm run dev:api`. This starts the existing
   API on port 5080 with the authentication settings for this process only.
   Stop any previous development API on the same port first. If Windows
   reserves 5080, set `ASX_LOCAL_API_PORT=15080` in `.env.development.local`
   before starting the API and Vite. Both services use this override.
3. In a second terminal in `Frontend`, run `npm run dev` and open the URL
   printed by Vite (normally http://localhost:5173).
4. Choose **Create account**, enter a name, email and password, confirm the
   password and select a role. If prompted, follow the email confirmation link,
   return to the app and sign in. An administrator must grant admin access.

## Creating events on the 2D map

Draw the Ego route first. Ego can use intermediate waypoints. For a vehicle
NPC or pedestrian, choose a start and destination. Click again to replace
the destination.

Click an actor to set its speed for the whole route, even after seeking in
the preview. Editing Ego sets its initial and target speeds together.
Traffic lights, braking, lane changes and CARLA controllers can still change
the actual speed.

Scenario Management, Campaign Management and Run Campaign all replay a
single saved Ego stop in older scenarios such as **Demo-Vehicle Freezing**.
The time below the map marks when braking starts. Changing Ego's speed or
redrawing its route replaces this stop. Other edits preserve it. This
preview command has no effect on CARLA runs. Other obsolete speed profiles
and NPC waypoints are ignored and removed on the next draft save.

The 2D preview uses the normal CARLA BehaviorAgent's detection range for
stopped vehicles in the same lane. Ego starts responding once the vehicle
is in range and aims for a three-metre gap between bumpers. If Ego hits
the queue, the Collision check records the impact and the resulting stop
does not start a freezing timer. If Ego stops safely, playback continues
past the TTC warning to the configured Vehicle Freezing threshold.
These times are estimates and can differ from CARLA replay.

Pause the preview at the desired time to add an event.

- Select a vehicle NPC and choose **Vehicle event**. If the NPC has no
  route, click a marked spawn point. For **Lead vehicle brake**, place the
  NPC ahead of Ego and set the deceleration and target speed. For **Vehicle
  cut-in**, choose the lane the NPC approaches from, the gap ahead of Ego
  and the lane-change duration. Set **Trigger time** and click **Add event**.
  To brake after a cut-in, add another event to the same NPC.
- Select Ego and choose **Next light**, or click its next signal on the map.
  Pause on the approach, select a colour and enter a hold time of 1–120 seconds.
  The editor saves `ego_distance_to_location` with the lane's stop line and
  the distance from Ego at that preview position. A slower car triggers the
  command later. At time zero the trigger includes the starting position,
  so a validation warning about firing at the start is expected.
  CARLA still chooses `next_on_route` at that instant. The displayed signal
  ID is an estimate and can change if the actual route differs.
- If an earlier red command has stopped Ego, a later colour change uses
  `after_event` with a delay from that command. If Ego starts stopped at a
  light without a prior command, a delayed change uses the simulation clock.
- In **Map events**, click a time to inspect the action. Edit vehicle actions
  with the pencil. Times marked **≈** are estimates. Choose **Use position**
  on an existing timed light to convert it at the previewed approach.
  To edit a light, jump to its trigger and change the light on the map.
  Remove an action with the × button.

**Save & Validate** saves these actions in the scenario's `events` array.
Publish the edited version and include it in the campaign for real testing.
Trigger times are relative to the end of warm-up. The 2D preview estimates
vehicle motion and signal timing. Older overrides in `extensions.canvasPlayback`
remain preview-only until you set the light again at the same time.

## Flow 3 on Windows

Use the two terminals above and open the Vite site on localhost. Sign in as
**Test Engineer**. The Vite development and preview servers host the local
worker controls. A static web server alone cannot launch CARLA. Keep the
server running during a test. If the API runs elsewhere, set
`TEAM_API_TARGET` to its base URL before starting Vite and leave
`VITE_API_BASE_URL` empty so the UI and worker use the same API.

1. In **Run Campaign**, choose a published campaign. **Preview** uses the
   saved versions and estimates potential violations. It does not start CARLA.
2. **Open Worker** launches `scripts/flow3_client.py` for that campaign.
   This desktop client imports the existing CARLA helpers from the sibling
   Backend checkout and reads the pinned Oracle via the campaign and
   Oracle config APIs. It runs `scripts/flow3_carla.py` in a separate process
   for each scenario. The launcher searches for `CARLA/CARLA_0.9.16` in parent
   directories. Set `CARLA_ROOT` or `ASX_PYTHON` before starting Vite to
   override automatic detection. Ready means the worker has registered
   and supports the selected maps. **Close Worker** releases an idle worker.
3. **Start Real Testing** queues the published order. The worker starts CARLA
   when it claims a run. Keep the CARLA window visible for video capture.
   The live map follows Ego with manual controls locked. When testing ends,
   scroll to zoom at the pointer, drag to pan and select **Follow Ego** to reset.
   Traffic lights use CARLA's recorded states. Grey lights have no recorded
   phase at that instant. If another worker takes a run, the map can show the
   backend's less frequent Ego snapshots. If the worker's access token expires,
   sign in again and reopen the worker on the running campaign.
4. **Test Result** shows completed campaigns under their campaign names,
   using creation dates and current attempts. Review shows the original
   Oracle evaluation, recorded telemetry and uploaded video when available.
   **Information** compares the planned 2D simulation with CARLA on one
   timeline in seconds. A shorter track holds its last frame. Each Oracle
   panel follows the cursor. Rewinding hides later events, and the official
   verdict appears at the last scored tick of the CARLA recording.
   Video can finish uploading after the verdict. Retry if needed.

Scenario previews and the campaign picker load the active Oracle. A campaign
keeps the version assigned at creation for ranking, execution and replay.
If the configuration is unavailable, refresh the preview to retry. New Oracle
versions link TTC to Collision at 1.5 seconds and turn off Speeding and Sync Missed.
The five visible checks use the same labels across the editor and Run Campaign.

**Potential Violation** shows only **Last Run** when the same scenario version
has a previous result. Otherwise it shows the current prediction. **Real
Violation** shows only the first failure. TTC is an advisory warning.

The desktop client stops the current scenario on its first enabled failing check,
then continues the campaign. A continuous stop after warmup outside the goal
radius fails when it exceeds the configured duration. The timer runs while
Ego moves at less than 0.1 m/s, including when another vehicle blocks the
path. A red light controlling Ego, a stationary pedestrian or a static
obstacle blocking the lane resets the timer. The Oracle panel shows
**Counting** and the elapsed stop time until the first tick over the limit.
The car continues through
the Oracle radius until its centre reaches the flag or crosses the finish line
on the final approach within the scenario's goal tolerance. Running out of
time before reaching the finish fails the enabled route check unless Ego
is stopped behind a scripted actor on the last scored tick. In that case,
Route incomplete is a warning and Vehicle freezing can still fail. Both
Ego and the actor must move at less than 0.1 m/s for the route warning.
The actor must be within 15 m ahead in the same lane. Across road boundaries,
the Oracle uses a maximum lateral offset of 1.75 m relative to Ego's heading.
A background actor does not exempt a timeout.
The client checks the front bumper
at the controlled lane and confirms a red-light violation after another 8 m
on red. The desktop client and `Start-ASX-Worker.bat` both use
`Backend/tools/campaign_checks.py` and the campaign's assigned Oracle.
Use matching frontend and backend checkouts. The standalone recorder can
continue capturing video after a violation. Ticks marked `post_stop` are
excluded from scoring. Flow 3 uses the recorded ticks in the table, counts,
and Last Run. **FAIL · Telemetry** identifies a measured failure in Review.
When the official verdict differs, the panel also shows the saved verdict.
A crossing with an unknown subsequent light phase stays
unconfirmed. Reviewing a recording never changes its stored verdict.

The local bridge accepts same-origin loopback requests with a signed-in
account. It passes an access token to the child process and never sends a
refresh token to the worker. Local recordings are kept under
`%TEMP%/AutoScenarioX/recordings/flow3-*`. The original API and database
schema are unchanged.

## Previous setup notes

Current Week 2 branch: `feature/week2-completion-20261119`. The matching backend
is `huylh14/AutoScenarioX`, local checkout
`Project\AutoScenarioX\AutoScenarioX`, active project `backend/AutoScenarioX.Api`
(.NET 8, `/api/v1`).
The old backend paths and acceptance counts below describe previous revisions.
Use [docs/week2-verification.md](docs/week2-verification.md) for the current
configuration, executed tests, task coverage and remaining external acceptance.

React + TypeScript, Redux Toolkit và Redux Saga; giao diện tiếng Việt/tiếng Anh với màu chủ đạo `#FF6363`, `#FCFFA7`.

Frontend này gọi **backend của nhóm** tại:

```text
C:\Users\admin\Desktop\Hoc Bai\SEP\Project\AutoScenarioX\AutoScenarioX\backend
```

Chạy project `AutoScenarioX.Api` trong repo `huylh14/AutoScenarioX` trên nhánh `feature/week2-completion-20261119`.

## Chức năng và nguồn dữ liệu

| Chức năng | Nguồn dữ liệu / hành vi |
| --- | --- |
| Login, refresh token, current user | API `/api/v1/auth`; Supabase Auth qua .NET 8 khi cấu hình Supabase |
| Scenario repository | API thật: tìm kiếm/phân trang, bộ lọc tag, metadata, archive/restore/clone; thay tags và xem lịch sử thay đổi |
| Authoring | Template từ backend; bản đồ spawn tương tác; form theo schema hiện hành cho map, route/transform, ego/NPC, pedestrian/obstacle, weather, event/trigger, parameter và execution; giữ JSON đầy đủ |
| Validate/publish | Báo cáo validation, revision/If-Match; publish phiên bản READY, giữ version bất biến |
| Version/diff/import/export/variant | API thật; JSON/YAML; diff giữa các version; chiến lược sinh biến thể và seed theo backend |
| Scenario coverage | API thật `/api/v1/coverage`; phiên bản READY mới nhất hoặc mọi phiên bản READY, ma trận bản đồ/thời tiết/phân loại/event và truy xuất từng version |
| Campaign | API thật; chọn **scenarioVersionId READY** với search/filter; SUT Behavior Agent hoặc Autopilot |
| Prioritization | API thật, lưu thứ tự các phiên bản vào campaign trước khi bắt đầu chạy. APFD/APFDc ước lượng từ đặc trưng và chỉ số từ lịch sử Oracle có nhãn riêng. Kết quả đo của campaign nằm trong Campaign reports sau khi duyệt báo cáo |
| Execution | API thật, tạo hàng đợi, hủy campaign, chạy lại campaign hoặc từng lượt và theo dõi tiến độ. Xem lịch sử lần thử, đánh giá và vi phạm Oracle. Có thể đánh giá lại bằng phiên bản Oracle khác, tải JSON, đọc telemetry NDJSON và xem hoặc tải video đã được worker tải lên |
| Backend data | API thật: READY mới nhất/lịch sử, execution package, map chi tiết/spawn, template/catalog/schema, coverage, tài khoản và danh sách bảng database còn thiếu |
| Failure insights / Review queue / Campaign reports | API thật theo campaign: group → verify → similar → explainability → generate → review; trả các run chưa giải thích được về Flow 3; đọc APFD/APFDc và các đường cong từ kết quả backend |
| Worker API tools | API thật nâng cao: claim/running/requeue-infra, upload NDJSON và MP4 gốc, đọc kết quả/gói thực thi; không khởi động CARLA |
| Oracle config | API thật: tạo phiên bản bất biến, kích hoạt mặc định và giữ cấu hình campaign cũ |
| Worker, user administration, register/reset password, profile editing | API thật qua Saga; Supabase account/email cần cấu hình provider phía backend |
| Scenario similarity, analytics settings, audit | API thật: Gower/DTW v1 và kết quả so sánh lưu database; cài đặt/audit tải lại từ backend |

Không tự chuyển lỗi HTTP/network của chức năng thật thành mock thành công. Mọi thao tác API từ UI đi qua Redux Saga, gồm download. Loading và khóa thao tác xuất hiện khi request đang chạy.

Kiểm tra contract hiện tại: **88/88 HTTP method + route** trong snapshot. Kết quả live và phạm vi nghiệm thu được ghi riêng tại `docs/week2-evidence.json`.

```powershell
npm run verify:api
npm run build
```

`verify:api` dùng transport và tệp giả lập trong bộ nhớ. Các bài kiểm tra bao phủ 88 operation trong snapshot và các tuyến thực thi bổ sung, gồm hủy campaign, chạy lại một lượt, đọc telemetry NDJSON và đánh giá lại bằng Oracle.

### Test thao tác trình duyệt cho scenario và campaign

```powershell
npm ci
npx playwright install chromium
npm run test:e2e
# Xem thao tác trực tiếp hoặc mở báo cáo sau khi chạy:
npm run test:e2e -- --headed
npx playwright show-report
```

Nếu máy đã có Chrome và không tải được Chromium, có thể dùng `$env:PLAYWRIGHT_CHANNEL = 'chrome'` rồi chạy `npm run test:e2e` trong cùng terminal PowerShell.

Test Playwright nằm trong `tests/e2e`, chạy Chromium và tự mở Vite tại `http://127.0.0.1:4173` (cổng này cần trống). Cấu hình test dùng `api` + xác thực `Dev`; mọi request `/api/**` được chặn bằng fixture riêng cho từng test, không cần backend/CARLA và không ghi database. Không thay đổi `.env.local`.

- Scenario: tìm kiếm/lọc/phân trang, tạo từ template, sửa–lưu–validate–publish READY, chặn JSON lỗi, cảnh báo validation, xung đột revision, archive/restore và tải JSON.
- Campaign: chọn phiên bản READY, lưu thứ tự, cấu hình hoặc xóa seed gốc, giữ kết quả khi hủy, kiểm tra lịch sử chạy lại và đổi lượt trong lúc tải artifact.

Khi test lỗi, `test-results/` giữ screenshot và trace; báo cáo HTML nằm trong `playwright-report/`. Đây là kiểm tra UI với API giả lập; không xác nhận backend hoặc worker chạy mô phỏng thật.

Mọi thao tác ghi dùng cùng transport Redux Saga. Regroup thay phiên phân tích đang có. Return to Flow 3 tạo các lượt chạy mới có liên kết với lần trước và giữ bằng chứng hiện có. Giao diện giải thích tác động và yêu cầu xác nhận. APFD/APFDc thiếu dữ liệu hiển thị `—`.

### Cấu hình lượt chạy của campaign

Form tính tổng lượt dự kiến bằng số phiên bản scenario đã chọn nhân với số lần lặp. Các trường dùng trong POST, PATCH và response campaign mẫu như sau.

~~~json
{ "iterations": 3, "baseSeed": 0 }
~~~

- Số lần lặp là số nguyên từ 1 đến 20, mặc định là 1.
- Seed bắt đầu là số nguyên từ 0. Seed tăng 1 ở mỗi lần lặp và giá trị cuối không vượt 2.147.483.647. Để trống seed sẽ dùng seed của từng scenario. PATCH gửi `baseSeed: null` để xóa seed đã lưu, bỏ qua trường này để giữ nguyên.
- Khi mở lại form, frontend đọc cấu hình từ response campaign. Response cũ thiếu hai trường sẽ hiển thị 1 lần lặp và seed trống. Form cảnh báo khi backend trả về cấu hình khác với yêu cầu.
- Playwright kiểm tra việc lưu cấu hình và hiển thị các lượt chạy với API giả theo hợp đồng `iterations` và `baseSeed`.

## Chạy trên máy

Yêu cầu Node.js tương thích Vite, npm; .NET **8 SDK** và cấu hình database theo repository backend của nhóm.

Terminal backend:

```powershell
cd "C:\Users\admin\Desktop\Hoc Bai\SEP\Project\AutoScenarioX\AutoScenarioX\backend"
dotnet run --project AutoScenarioX.Api --launch-profile http
```

Backend đọc connection string từ .NET user-secrets `autoscenariox-api-dev`, key `ConnectionStrings:Supabase`. Không đưa secret vào frontend/Git. Database của nhóm dùng schema `asx` và SQL migrations trong repository backend; không chạy lại seed/reset trên database dùng chung.

Terminal frontend:

```powershell
cd "C:\Users\admin\Desktop\Hoc Bai\SEP\Project\Frontend"
# Chỉ copy khi chưa có file local.
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm ci
npm run dev
```

Mở URL Vite in trong terminal, thường `http://localhost:5173`. Vite proxy `/api` tới `http://localhost:5080`; Swagger ở `http://localhost:5080/swagger`.

### Xác thực

`.env.example` mặc định `VITE_AUTH_MODE=Supabase`. Backend phải có `Auth:Mode=Supabase`, `Auth:ProjectUrl`, `Auth:AnonKey`. Login/register/recovery gọi API thật; role lấy từ backend. Thiếu provider trả lỗi cấu hình rõ ràng, không tạo tài khoản hoặc thông báo thành công giả.

Backend trên máy hiện cấu hình Dev; `.env.local` hiện ghép tương ứng:

```dotenv
VITE_DATA_MODE=api
VITE_API_BASE_URL=
VITE_AUTH_MODE=Dev
```

Chọn **Open development workspace** để dùng danh tính Dev do backend cấu hình. Dev **không kiểm tra email/mật khẩu**; UI hiện cảnh báo rõ. Chuyển cả frontend và backend sang Supabase khi dùng xác thực thật. Frontend không sửa role lưu trong database; chế độ Supabase luôn lấy role thật từ backend.

### Đổi role trong Dev

- Trước khi vào workspace: chọn **Dev role / Vai trò Dev** trên màn hình đăng nhập, rồi bấm **Open development workspace**.
- Sau khi vào workspace: đổi **Dev role / Vai trò Dev** trên thanh trên cùng. Giao diện trở về Tổng quan, tải lại dữ liệu và menu theo role vừa chọn qua Redux Saga.
- Có đủ `SCENARIO_ENGINEER`, `TEST_ENGINEER`, `TEST_REVIEWER`, `ADMIN`. Lựa chọn được nhớ trong session của tab trình duyệt.

Frontend gửi header `X-Asx-Dev-Role` cho các request Dev, dùng cơ chế đã có của backend. `/auth/me` hiện trả role lưu trong database, nên trong Dev giao diện hiển thị role tạm thời đã chọn để khớp với quyền mà header áp dụng. Việc này không đổi tài khoản hoặc role trong database. Nếu `/me` lỗi, frontend không tạo phiên giả để vào hệ thống.

Bộ chọn và header Dev bị tắt khi `VITE_AUTH_MODE=Supabase`; role trong phiên Supabase không bị ghi đè.

`VITE_DATA_MODE=mock` chỉ xem trước workflow, không bật phiên đăng nhập giả. `.env.local` được Git ignore.

## CARLA với backend hiện có

CARLA cài tại `C:\Users\admin\Downloads\CARLA_0.9.16`; luôn dùng Low quality. Backend hiện **không có API quản lý process worker**, nên màn hình Worker chỉ lưu cấu hình mẫu trên trình duyệt; nó không xác nhận kết nối hoặc mở CARLA.

Để chạy thật, cần khởi động worker hiện có của repository backend theo hướng dẫn của nhóm. Frontend chỉ tạo/start campaign, theo dõi run và hiển thị kết quả backend trả về. Source/launcher của backend không được sửa trong nhánh này; lỗi Python/runtime thuộc backend sẽ được hiển thị, không thay bằng PASS giả.

Luồng dữ liệu hiện có:

```text
UI → Redux Saga → teamClient → .NET API → Supabase PostgreSQL
                                   ↑
                    Python worker ↔ CARLA 0.9.16
```

Scenario phải được lưu, kiểm tra và xuất bản READY trước khi chọn vào campaign. Start tạo hàng đợi để worker nhận lượt, chạy mô phỏng và tải telemetry lên. Chạy lại cả campaign hoặc một lượt đủ điều kiện sẽ tạo lần thử mới có liên kết với lượt trước, giúp người dùng tiếp tục xem kết quả và bằng chứng đã lưu.

Test Engineer và Admin có thể chọn **Hủy campaign** rồi xác nhận. Backend hủy ngay các lượt đang chờ và yêu cầu worker dừng các lượt đã nhận hoặc đang chạy. Giao diện theo dõi các lượt này đến khi worker báo trạng thái cuối cùng. Kết quả và bằng chứng đã ghi vẫn xem được.

Trong kết quả của một lượt có telemetry, Test Engineer và Admin có thể chọn một phiên bản Oracle chưa dùng cho lượt đó để đánh giá lại. Backend chấm dữ liệu đã lưu và thêm kết quả vào lịch sử đánh giá. Verdict chính vẫn lấy từ phiên bản Oracle đã ghim cho campaign. Lượt đã hủy hoặc thiếu tệp telemetry sẽ bị backend từ chối.

Backend nhóm dùng canonical JSON/YAML và Python API worker. Nó không dùng endpoint OpenSCENARIO/ScenarioRunner của backend cũ. Không diễn giải các ghi chú tự do thành route/event có thể thực thi.

Tham khảo chính thức: [Synchrony](https://carla.readthedocs.io/en/0.9.16/adv_synchrony_timestep/), [Traffic Manager](https://carla.readthedocs.io/en/0.9.16/adv_traffic_manager/), [Rendering/Low](https://carla.readthedocs.io/en/0.9.16/adv_rendering_options/). Low vẫn render; no-rendering làm camera/GPU sensor trả dữ liệu rỗng.

## Cấu trúc tích hợp

- `src/services/backendCapabilities.ts`: module thật/mock.
- `src/services/teamClient.ts`: auth token/refresh, ProblemDetails, loading/download.
- `src/services/teamScenarios.ts`: repository, draft, version, handoff.
- `src/services/teamOperations.ts`: campaign/run/Oracle DTO.
- `src/components/TeamScenarioWorkspace.tsx`, `TeamOperationsWorkspace.tsx`: màn hình theo contract backend nhóm.

Để deploy ở origin khác, đặt `VITE_API_BASE_URL` và CORS theo backend. `TEAM_API_TARGET` thay đích proxy của Vite khi phát triển. Không đặt Supabase service-role key, DB password hoặc connection string trong biến `VITE_*`.

## Git

Làm việc trên nhánh tính năng, commit theo chức năng; không push trực tiếp main. Yêu cầu hiện tại chỉ commit, chưa push.

```powershell
git branch --show-current
git status
git log --oneline -8
# Khi đã kiểm tra và muốn push nhánh hiện tại:
git push -u origin HEAD
```

### Giới hạn worker đã đối chiếu trong source backend

Frontend dùng API có sẵn và giữ nguyên các sửa đổi launcher/worker do bạn thực hiện. Start campaign chỉ tạo hàng đợi; quá trình CARLA phải được worker bên ngoài thực thi và upload telemetry. Nút `Claim` trong công cụ nâng cao dành cho xử lý thủ công: nó lấy tác vụ khỏi hàng đợi, nên worker thông thường sẽ không nhận lại tác vụ đó. Không cần thao tác này khi chạy campaign theo luồng worker bình thường.

Recorder hiện thực năm event/trigger theo schema, BehaviorAgent/Autopilot và kiểm tra red-light. Worker dùng Bearer khi có `ASX_ACCESS_TOKEN`, hoặc header Dev khi backend bật Development. Unsupported sync/time_gap_s bị từ chối rõ ràng. Việc API lưu cấu hình chưa chứng minh mô phỏng đã thực thi; bằng chứng thật của nhánh hiện tại được ghi tại `docs/week2-evidence.json`. Không dùng `--simulate` để xác nhận CARLA thật.
