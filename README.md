# Shisetsu Talk

Ứng dụng trao đổi trong cơ sở (monorepo npm workspaces): `shared` (mã dùng chung), `backend` (NestJS + Prisma + PostgreSQL), `frontend` (Expo Router: web + Android).

## 1. Yêu cầu máy

- Node.js 20.12+ (đã thử trên 24), npm 10+
- Docker Desktop (chạy PostgreSQL và Redis)
- Git
- Tuỳ chọn: Android Studio (emulator) hoặc app Expo Go trên điện thoại

## 2. Cài đặt và chạy lần đầu

1. Cài thư viện (chạy ở thư mục gốc): `npm install` — lệnh này tự build phần dùng chung `shared` (máy chủ và app cần nó). Nếu sau này đổi code trong `shared` mà máy chủ báo không tìm thấy `@shisetsu/shared` hoặc thiếu hàm mới: `npm run build -w shared`
2. Bật cơ sở dữ liệu: `npm run db:up` (PostgreSQL cổng 5433, Redis cổng 6379)
3. Tạo bảng: `npm run db:migrate`
4. Nạp dữ liệu mẫu: `npm run db:seed` (chạy lại nhiều lần vẫn không trùng)
5. Chạy máy chủ: `npm run dev:api` — kiểm tra tại <http://localhost:3000/health> (trả `{"status":"ok","db":"up"}`)
6. Chạy app (cửa sổ terminal khác): `npm run dev:app`, rồi bấm `w` (web, <http://localhost:8081>) hoặc `a` (Android)

Cấu hình mặc định chạy được ngay, không cần file `.env`. Muốn đổi thì sao chép file mẫu: `backend/.env.example` → `backend/.env`, `frontend/.env.example` → `frontend/.env`, `backend/.env.test.example` → `backend/.env.test`. Không commit file `.env`.

## 3. Lệnh thường dùng (chạy ở thư mục gốc)

- `npm test` — test đơn vị của cả 3 phần
- `npm run test:e2e` — test chạy qua API thật với database `shisetsu_test` (cần Docker đang chạy)
- `npm run lint` — kiểm tra ESLint
- `npm run typecheck` — kiểm tra kiểu TypeScript
- `npm run build` — build `shared`, `backend` và xuất bản web của `frontend` (`frontend/dist`)
- `npm run dev:api` / `npm run dev:app` — chạy máy chủ / app
- `npm run db:up`, `npm run db:migrate`, `npm run db:seed` — như mục 2
- `npm run db:studio` — xem dữ liệu trong trình duyệt (Prisma Studio)

## 4. Dữ liệu mẫu

`npm run db:seed` tạo (khoảng 2 giây; chạy lại không trùng). Lưu ý: chạy lại chỉ thêm dòng còn thiếu, không ghi đè dòng đã có — đã sửa tay dữ liệu (vd đổi vai trò `T-FAC-01`) mà muốn về đúng bộ mẫu thì xoá dữ liệu rồi seed lại: trong thư mục `backend` chạy `node scripts/prisma.mjs migrate reset` (hỏi xác nhận, xoá toàn bộ dữ liệu DB dev và tạo lại bảng), rồi `npm run db:seed` ở thư mục gốc. Số đếm in ra là tổng cả bảng.

- 8 khu vực `R-01`..`R-08` (北海道エリア … 九州エリア)
- 239 cơ sở: `HQ-001` 本社 (trụ sở, không thuộc khu vực); 8 văn phòng khu vực `AO-01`..`AO-08`;
  230 cơ sở chăm sóc chia đều 8 khu vực, mã `CB-<khu vực>-<số>` (vd `CB-03-015`), riêng 2 cơ sở đầu của
  `R-01` là `F-TEST-01`, `F-TEST-02`. Mỗi cơ sở chăm sóc có 1 trưởng cơ sở.
- 4.000 nhân viên (tên tiếng Nhật giả, email `<mã nhân viên chữ thường>@example.com`): 5 `hq_admin` ở 本社,
  8 `area_admin` (mỗi văn phòng khu vực 1 người), 230 `facility_manager`, còn lại `staff` chia đều các
  cơ sở chăm sóc (khoảng một nửa có email; có người bán thời gian/hợp đồng, vài người có ngày khoá).
  Mã nhân viên: `H-`, `A-`, `M-`, `S-` + số (quản trị trụ sở, khu vực, trưởng cơ sở, nhân viên).

Mỗi nhân viên thuộc đúng 1 cơ sở và 1 vai trò; vai trò quản trị bắt buộc có email (database cũng chặn).
4 tài khoản test theo vai trò:

- `T-HQ-01` — quản trị trụ sở (`hq_admin`), cơ sở 本社
- `T-AREA-01` — quản lý khu vực (`area_admin`), văn phòng `AO-01`
- `T-FAC-01` — quản lý cơ sở (`facility_manager`), cơ sở `F-TEST-01`
- `T-STAFF-01` — nhân viên (`staff`), cơ sở `F-TEST-01`, không có email

Máy đã có dữ liệu mẫu cũ (khu vực `R-TEST-01`): migration của #22225 xoá dữ liệu mẫu cũ đó, chạy lại
`npm run db:migrate` rồi `npm run db:seed`.

Xem dữ liệu bằng trình duyệt: `npm run db:studio` (mở Prisma Studio, chọn bảng `User`).

Mật khẩu tài khoản test là giá trị `SEED_TEST_PASSWORD` trong `backend/.env`, đặt khi chạy `node scripts/auth0-setup/setup.mjs --users` (xem mục Đăng nhập (Auth0)).

## 5. Phân quyền

- Bảng quyền (9 quyền × 4 vai trò, phạm vi `all` / `region` / `facility` / `none` / `toggle`) nằm ở `shared/src/permissions/permission-matrix.ts` — một nguồn cho máy chủ và màn A-06. Nhãn tiếng Nhật của từng quyền ở `frontend/src/i18n/locales/ja.json` (`permissions.actions.*`, lấy bằng `permissionLabel()`).
- Máy chủ **từ chối mặc định**: guard toàn cục (`backend/src/permissions/`) chặn mọi route không gắn `@Public()` khi chưa xác thực (401 `UNAUTHORIZED`). Route quản trị gắn `@RequirePermission('...')` (thiếu quyền → 403 `FORBIDDEN`). Kiểm theo đối tượng cụ thể (khu vực / cơ sở) thì service của tính năng gọi `PermissionsService.can(user, action, target)`.
- Chỉ `GET /health`, `POST /auth/login`, `POST /auth/mfa/verify` và `POST /auth/mfa/resend` là `@Public()`. Danh tính người gọi chỉ lấy từ phiên đăng nhập (`Authorization: Bearer <token>`), không bao giờ từ header tự khai báo.
- **Phạm vi khu vực / cơ sở** (`ScopeService` trong `backend/src/permissions/`): `facilityWhere(user, action)` trả bộ lọc Prisma theo cơ sở để lọc danh sách ngay trong câu truy vấn (`all` → mọi cơ sở, `region` → cơ sở cùng khu vực, `facility`/`toggle` → cơ sở mình; không có quyền → `null`); `assertCan(user, action, { facilityId })` kiểm một đối tượng (nhân viên, nhóm, bài...). Thiếu khu vực/cơ sở, vai trò lạ → không có quyền.
- Đối tượng ngoài phạm vi → 404 `NOT_FOUND` (không lộ là có tồn tại); không có quyền đó ở đâu cả → 403 `FORBIDDEN`; thao tác không hợp lệ → 400 `VALIDATION`.
- Quản trị nhân viên (`UsersService.listForAdmin` / `getForAdmin` / `setLocked`, chưa có API HTTP — màn A-03/A-04 sẽ gọi): 本社 thấy toàn bộ, quản trị khu vực chỉ khu vực mình (không thấy 本社), trưởng cơ sở chỉ cơ sở mình; danh sách tối đa 50 người/trang. Không tự khóa mình (`SELF_LOCK`), không khóa người có vai trò bằng/cao hơn mình (trừ 本社), không khóa/mở khóa người đã nghỉ (`RETIRED`).
- Công tắc "cho phép nhân viên tạo nhóm" lưu ở bảng `app_settings` (mặc định tắt), chỉ `hq_admin` đổi được (`PUT /admin/settings/staff-group-creation`), có tác dụng ngay. Xem bảng quyền: `GET /admin/permissions`; quyền của mình: `GET /me/permissions`.

## Đăng nhập (Auth0)

App gọi `POST /auth/login` của backend (mã nhân viên + mật khẩu); backend nhờ Auth0 kiểm mật khẩu. Biến môi trường trong `backend/.env` (chỉ ghi tên, giá trị do người cài điền, không commit):

- `AUTH0_DOMAIN`: tên miền tenant Auth0 (vd `xxx.jp.auth0.com`).
- `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`: app đăng nhập (Regular Web hoặc Machine to Machine, có grant password và client_credentials, bật "Trust Token Endpoint IP Header"). Backend cũng dùng app này gọi Management API để đặt mật khẩu (cần quyền `read:users update:users`, kịch bản cài đặt tự cấp).
- `AUTH0_CONNECTION`: tên Database connection (mặc định `shisetsu-users`).
- `AUTH0_MGMT_CLIENT_ID`, `AUTH0_MGMT_CLIENT_SECRET`: app Machine to Machine gọi Management API — chỉ kịch bản cài đặt dùng, backend không cần.
- `SESSION_TTL_DAYS`: số ngày phiên đăng nhập còn hiệu lực (mặc định 30).
- `SEED_TEST_PASSWORD`: mật khẩu chung cho 4 tài khoản test (chỉ môi trường dev, chỉ cần khi chạy `--users`).

Cài đặt tenant (chạy lại nhiều lần không sao; không tạo dữ liệu `trial-*`):

- `node scripts/auth0-setup/setup.mjs`: tạo/cập nhật connection (tên đăng nhập bắt buộc, email không bắt buộc, tắt tự đăng ký, chính sách mật khẩu `good` nếu chưa đặt), bật grant password + client_credentials cho app đăng nhập, cấp cho app đó quyền Management API `read:users update:users` (đã có thì chỉ bổ sung quyền thiếu), đặt Auth0 tự chặn sau 10 lần sai (đếm theo người + IP) — bằng mức cao nhất của `login_max_attempts`, để khóa theo người của backend luôn chạy trước.
- `node scripts/auth0-setup/setup.mjs --users`: làm thêm bước trên và tạo/cập nhật 4 tài khoản test T-HQ-01, T-AREA-01, T-FAC-01, T-STAFF-01 (tên đăng nhập Auth0 = mã viết thường). Tài khoản đã có thì bị đặt lại mật khẩu về `SEED_TEST_PASSWORD`.
- Kịch bản in mỗi bước một dòng `ok` / `updated` / `created`, không in mật khẩu hay token. Thiếu biến thì chỉ in tên biến thiếu.
- Nếu kịch bản báo không đặt được "Trust Token Endpoint IP Header", tự bật trong Auth0 Dashboard: Applications, chọn app, Settings, Advanced.
- Tenant thật của khách dùng đúng kịch bản này; KHÔNG chạy `scripts/auth0-trial/` trên tenant thật.

Thiếu biến Auth0 thì backend vẫn khởi động bình thường, nhưng `/auth/login` trả 503 (`SERVICE_UNAVAILABLE`).

API:

- `POST /auth/login` (`{ employeeCode, password, device? }`) → `{ token, expiresAt, user }`; sai mã/mật khẩu → 401 `INVALID_CREDENTIALS`, tài khoản bị khóa → 403 `ACCOUNT_LOCKED` (sai liên tiếp đủ số lần trong cài đặt `login_max_attempts`, mặc định 5, thì bị khóa, quản trị mở).
- Mã đang bị khóa / đã nghỉ trả 403 còn mã không tồn tại trả 401: chấp nhận theo thiết kế để người bị khóa thấy đúng thông báo khóa.
- Nhật ký đăng nhập sai với mã không tồn tại lưu nguyên mã đã gõ (tối đa 64 ký tự).
- `POST /auth/logout` (gửi kèm `Authorization: Bearer <token>`) → 204, thu hồi phiên hiện tại.
- `POST /users/:id/force-logout` (quản trị trong phạm vi của mình) → 204, mọi máy của người đó nhận 401 ở request kế tiếp.

### Xác thực 2 bước qua email

Auth0 chỉ kiểm mật khẩu; mã 6 số do backend tự tạo và gửi email (hết hạn sau 10 phút, sai 5 lần thì phải đăng nhập lại).

- Ai phải nhập mã: vai trò khác `staff` khi cài đặt `two_factor_admin_required` bật (mặc định bật); người tự bật 2 bước; mọi người khi `two_factor_staff_required` bật (mặc định tắt). Cần mã mà không có email → 403 `MFA_UNAVAILABLE` (nhờ quản trị).
- `POST /auth/login` có thể trả `{ mfaRequired: true, challengeId, maskedEmail, expiresAt, resendAvailableAt }` (chưa có token). Gửi kèm `trustedDeviceToken` của máy đã ghi nhớ thì vào thẳng.
- `POST /auth/mfa/verify` (`{ challengeId, code, rememberDevice?, device? }`) → phiên như đăng nhập; `rememberDevice: true` trả thêm `trustedDeviceToken` (30 ngày, không gia hạn). Sai mã → 401 `MFA_CODE_INVALID`; hết hạn / đã dùng / sai đủ 5 lần → 401 `MFA_CHALLENGE_EXPIRED`.
- `POST /auth/mfa/resend` (`{ challengeId }`) → gửi mã mới (mã cũ hết hiệu lực); chưa đủ 60 giây → 429 `MFA_RESEND_TOO_SOON` (`details.resendAvailableAt`); tối đa 5 lần gửi lại.
- Khóa tài khoản (sai mật khẩu hoặc quản trị khóa) thì quên mọi máy đã ghi nhớ; buộc đăng xuất thì không.
- Gửi email lỗi → 503 `SERVICE_UNAVAILABLE`, phải đăng nhập lại.

Biến email trong `backend/.env` (chỉ ghi tên): `MAIL_SMTP_HOST` (mặc định `localhost`), `MAIL_SMTP_PORT` (mặc định 1025), `MAIL_SMTP_SECURE` (`true` cho cổng 465, mặc định `false`), `MAIL_SMTP_USER` + `MAIL_SMTP_PASS` (điền cả hai hoặc bỏ trống cả hai), `MAIL_FROM` (mặc định `no-reply@shisetsu.local`).

- Máy dev: `docker compose up -d` bật thêm Mailpit; xem mail đã gửi ở <http://localhost:8025> (không cần điền biến nào).
- Môi trường thật: SMTP của Amazon SES (vùng Tokyo, vd host `email-smtp.ap-northeast-1.amazonaws.com`), tài khoản SMTP tạo trong SES, `MAIL_FROM` là địa chỉ/tên miền đã xác minh trong SES.
- Nội dung email (tiếng Nhật, kèm bản tiếng Việt) ở `shared/src/i18n/email-texts.json`, có trong danh sách duyệt câu chữ (`npm run i18n:list`, nhóm "メール / Email").

### Mật khẩu (quên, đổi, mật khẩu tạm)

Mật khẩu chỉ nằm ở Auth0; backend đặt mật khẩu qua Management API (app đăng nhập, quyền `read:users update:users`). Chính sách: 8–128 ký tự, có ít nhất 3 trong 4 loại (chữ thường, chữ hoa, số, ký hiệu) — giống Auth0 `good`. Không đạt, hoặc Auth0 từ chối (đã dùng trước đây, quá phổ biến) → 400 `PASSWORD_TOO_WEAK`.

- `POST /auth/password-reset/request` (`{ employeeCode, device? }`, không cần đăng nhập) → luôn 202 `{ accepted: true }`, không cho biết mã có tồn tại hay có email không. Có email và tài khoản đang hoạt động thì gửi email link `{APP_WEB_URL}/reset-password?token=…` (hết hạn 60 phút, dùng một lần; link mới làm link cũ hết hiệu lực; mỗi người tối đa 1 email / 60 giây). Gửi email lỗi → vẫn 202, link bị hủy, chỉ ghi cảnh báo.
- `POST /auth/password-reset/confirm` (`{ token, newPassword, device? }`) → 204; link sai / đã dùng / hết hạn / tài khoản không hoạt động → 400 `RESET_TOKEN_INVALID`. Xong thì mọi phiên bị thu hồi. Đặt lại mật khẩu KHÔNG mở khóa tài khoản.
- `POST /users/:id/temporary-password` (quản trị trong phạm vi, cùng luật với khóa tài khoản: trưởng cơ sở → nhân viên cơ sở mình) → 200 `{ temporaryPassword, expiresAt }` (header `Cache-Control: no-store`, chỉ hiện một lần, 12 ký tự dễ đọc, hiệu lực 7 ngày). Chính mình → 400 `SELF_TEMP_PASSWORD`, người đã nghỉ → 400 `RETIRED`. Mọi phiên của người nhận bị thu hồi.
- Đăng nhập bằng mật khẩu tạm: response có `passwordChangeRequired: true` (bình thường `false`); mọi API khác trả 403 `PASSWORD_CHANGE_REQUIRED`, trừ đổi mật khẩu và đăng xuất. Quá 7 ngày → 403 `TEMP_PASSWORD_EXPIRED` (nhờ trưởng cơ sở phát lại), không tính là lần sai.
- `POST /auth/password/change` (đăng nhập, `{ currentPassword, newPassword, device? }`) → 204; sai mật khẩu hiện tại → 400 `CURRENT_PASSWORD_INVALID` và tính một lần sai như đăng nhập (đủ số lần thì khóa); trùng mật khẩu hiện tại → 400 `PASSWORD_SAME_AS_CURRENT`. Xong thì các phiên khác bị thu hồi, phiên đang dùng vẫn chạy.
- Nhật ký: `password_reset_requested`, `password_reset_completed`, `temporary_password_issued`, `password_changed` (kèm ip + thiết bị, không bao giờ ghi mật khẩu hay token).

Biến trong `backend/.env`: `APP_WEB_URL` — địa chỉ web app dùng trong link email (mặc định `http://localhost:8081`, không có `/` cuối).

## Kết nối tức thời (Socket.IO + Redis)

App đang đăng nhập giữ một kết nối Socket.IO với backend (cùng địa chỉ và cổng với API, `EXPO_PUBLIC_API_URL`) để nhận sự kiện ngay (tin nhắn mới... — sự kiện của từng tính năng làm ở ticket sau).

- **Cần Redis.** Thiếu Redis thì API vẫn chạy nhưng sự kiện tức thời không gửi được (log ghi cảnh báo). Máy dev: `npm run db:up` đã bật Redis (cổng 6379). Môi trường thật (nhiều máy chủ): mọi máy chủ backend dùng CHUNG một Redis (vd Amazon ElastiCache); Redis vừa chuyển sự kiện giữa các máy chủ, vừa lưu sự kiện gần đây để gửi bù.
- Biến trong `backend/.env`: `REDIS_URL` — mặc định `redis://localhost:6379`; dạng `redis://` hoặc `rediss://` (TLS), có thể kèm user/mật khẩu và số database 0–15 ở cuối (vd `rediss://user:pass@host:6380/0`).
- Test e2e dùng database Redis riêng (mặc định `redis://localhost:6379/15`, đổi bằng `TEST_REDIS_URL` trong shell hoặc `backend/.env.test`) và chỉ xoá khóa `rt:*` của database đó; từ chối chạy nếu số database là 0.
- Bắt tay: app gửi `auth: { token, lastEventId? }` (token phiên như API). Phiên không hợp lệ → `connect_error` với `data.code` = `UNAUTHORIZED`; mật khẩu tạm chưa đổi → `PASSWORD_CHANGE_REQUIRED`. Mỗi kết nối vào phòng `user:{id}` và `session:{id}`.
- Gửi sự kiện từ backend: `RealtimeService.emitToUser(userId, event, data)` (tên sự kiện trong `shared/src/constants/realtime.ts`). Mỗi sự kiện có số thứ tự tăng dần theo người nhận, lưu 7 ngày (tối đa 1000 sự kiện / người). Kết nối lại kèm `lastEventId` thì được gửi bù đúng thứ tự rồi `sync:ready`; quá cũ thì nhận `sync:reset` (app tải lại qua API).
- Thu hồi phiên (đăng xuất, buộc đăng xuất, khóa tài khoản, đổi / đặt lại mật khẩu, mật khẩu tạm): sau khi lưu xong, các kết nối của phiên bị thu hồi nhận `session:revoked { reason }` và bị ngắt ngay, ở mọi máy chủ. Đổi mật khẩu thì phiên đang dùng vẫn giữ kết nối. Ngoài ra mỗi kết nối tự kiểm lại phiên mỗi 60 giây và trước mỗi sự kiện app gửi lên.
- App (`frontend/src/realtime/`): `RealtimeProvider` (nằm trong `AuthProvider`) tự kết nối khi đăng nhập, ngắt khi đăng xuất, tự kết nối lại (chờ 1 giây → tối đa 30 giây), bỏ sự kiện trùng theo số thứ tự. Màn hình nghe sự kiện bằng `useRealtime().subscribe(event, handler)`. Nhận `session:revoked` → đăng xuất trên máy này và về màn đăng nhập kèm thông báo.

## Ngôn ngữ giao diện (i18n)

- Mọi chữ hiển thị nằm trong `frontend/src/i18n/locales/{lang}.json` (`ja` là bản chuẩn và là ngôn ngữ mặc định; `vi` là bản gốc tiếng Việt). Màn hình chỉ gọi `t('nhom.khoa')`, có thể kèm tham số `t('khoa', { name: 'An' })` cho chỗ `{name}`.
- Thêm một ngôn ngữ: tạo `frontend/src/i18n/locales/{lang}.json` (cùng cây khóa với `ja.json`) rồi thêm một dòng vào `frontend/src/i18n/locales/index.ts`. Không cần sửa màn hình.
- Khóa thiếu ở ngôn ngữ đang chọn thì lấy bản `ja`; thiếu cả hai thì hiện chính khóa.
- Danh sách câu chữ cho khách duyệt: sau khi đổi chữ, chạy `npm run i18n:list` để tạo lại `docs/i18n/text-review-list.csv` (mở bằng Excel; mỗi dòng một câu, có bản tiếng Việt, bản tiếng Nhật và 2 cột trống để khách ghi OK/sửa). Lệnh báo lỗi nếu một khóa chỉ có ở `ja` hoặc `vi`.
- Chạy test: `npm test -w frontend`. Test `locales.test.ts` tự kiểm mọi ngôn ngữ đã đăng ký (đủ khóa, không rỗng, cùng `{placeholder}`, `ja` không lẫn chữ tiếng Việt); test `no-hardcoded-text.test.ts` báo `file:dòng` nếu màn hình viết chữ thẳng trong code.

## 6. Đổi cấu trúc bảng (migration)

Sửa `backend/prisma/schema.prisma`, rồi tạo migration từ thư mục gốc:

`npm run db:migrate -w backend -- --name ten_migration`

(Lệnh `npm run db:migrate -- --name x` ở thư mục gốc KHÔNG chuyển `--name` xuống backend, nên dùng dạng có `-w backend`.) Commit cả thư mục migration mới; không sửa migration đã áp dụng.

## 7. Chạy app trên Android

- Emulator Android: đặt `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000` trong `frontend/.env` (10.0.2.2 là địa chỉ máy tính nhìn từ emulator).
- Điện thoại thật: dùng IP mạng LAN của máy tính, ví dụ `http://192.168.1.10:3000`; máy tính và điện thoại cùng Wi-Fi.
- Đổi biến này xong phải khởi động lại Metro: `npx expo start -c` (chạy trong `frontend`).
- Expo Go có giới hạn: thông báo đẩy và chặn chụp màn hình cần bản dev build, sẽ làm ở ticket sau.

## 8. Xử lý sự cố

- Chưa có Prisma Client / lỗi `prisma generate`: npm 11 có thể bỏ qua script cài đặt của prisma/esbuild. Chạy `npm run postinstall -w backend` (hoặc `npm exec -w backend -- prisma generate`).
- `'jest' is not recognized` sau khi cài: chạy `npm rebuild jest`.
- Database `shisetsu_test` không tồn tại (test e2e lỗi): script tạo DB này chỉ chạy khi volume Postgres còn trống. Nếu volume đã có từ trước, chạy `docker compose down -v` rồi `npm run db:up`, `npm run db:migrate`, `npm run db:seed`. **Cảnh báo: lệnh này xoá toàn bộ dữ liệu database trên máy.**
- `npm run test:e2e` từ chối chạy: tên database test phải kết thúc bằng `_test` (kiểm tra `TEST_DATABASE_URL` / `backend/.env.test`).
- Backend báo không kết nối được Redis / test kết nối tức thời lỗi: kiểm tra Redis đang chạy (`docker compose ps`, bật bằng `npm run db:up`) và `REDIS_URL` (`TEST_REDIS_URL` cho e2e).

## 9. Cấu trúc thư mục

- `shared/` — mã dùng chung: danh sách vai trò, mã lỗi API, schema kiểm tra dữ liệu (zod)
- `backend/` — máy chủ NestJS; `prisma/` (schema, migration, seed), `src/`, `test/` (e2e)
- `frontend/` — app Expo Router: `app/` (các màn hình), `src/` (api, auth, realtime — kết nối tức thời, i18n tiếng Nhật), `__tests__/` (test màn hình)
- `docker/` — cấu hình khởi tạo PostgreSQL (tạo DB test); `docker-compose.yml` ở thư mục gốc
