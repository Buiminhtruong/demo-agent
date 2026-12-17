# #22224 Thử nghiệm Auth0 — kết luận

Ngày thử: 17/12/2026, trên tenant Auth0 miễn phí vùng Nhật (`*.jp.auth0.com`) do người dùng tạo để thử
(câu 1 = A). Kết quả máy ghi: `docs/auth0-trial/result.json`. Kịch bản: `scripts/auth0-trial/` (chạy lại:
`node scripts/auth0-trial/run.mjs`, dọn: `node scripts/auth0-trial/cleanup.mjs`).

## Chốt cách đăng nhập: dùng thẳng Auth0 (không cần phương án dự phòng)

Cả 6 điểm đều làm được như UI. App tự vẽ màn đăng nhập (S-01/S-02), gửi mã NV + mật khẩu thẳng tới
Auth0 (grant `password-realm`); 2 bước qua email do Auth0 gửi, bật theo từng người bằng một Action.

Lý do:
- Đủ 6 điểm, giữ đúng giao diện UI (không phải dùng trang đăng nhập của Auth0 — dự phòng b).
- Không phải tự gửi mã email, tự đếm lần sai (dự phòng a) → ít code, ít chỗ sai về bảo mật.
- Khóa, nhật ký, mở khóa đều có API để màn quản trị (A-03, A-04, A-08, A-09) gọi.

## Kết quả từng điểm

1. **Mã 2 bước qua email — OK.** Bật factor email + Action post-login: người có
   `app_metadata.mfa_required` thì đăng nhập ra `mfa_required`, Auth0 gửi mã 6 số tới email, nhập đúng mã
   thì nhận token (đã thử bằng hộp thư thật). Người không bật thì nhận token thẳng.
   - Action mới gắn cần vài giây mới có hiệu lực (lần chạy đầu ngay sau khi gắn: chưa hỏi mã).
   - **"Nhớ thiết bị 30 ngày" không có sẵn** với cách đăng nhập này → phải tự làm (cách làm chốt ở ticket
     đăng nhập #22228).
2. **Đăng nhập bằng mã NV trong màn tự vẽ — OK.** Mã NV + mật khẩu ra `access_token`, `id_token`,
   `refresh_token`; sai mật khẩu ra `invalid_grant`; gõ chữ hoa/thường đều đăng nhập được (Auth0 không phân
   biệt hoa thường ở tên đăng nhập).
3. **Tài khoản không email — OK, nhưng cần kiểu "chỉ tên đăng nhập".** Kiểu Database thường (bắt buộc
   username) vẫn đòi email ("Missing properties: email"). Kiểu chỉ có tên đăng nhập (flexible identifiers)
   tạo được người không email và đăng nhập được. Người không email thì không dùng được 2 bước qua email —
   khớp quy tắc đã có: vai trò quản trị bắt buộc có email (#22225).
4. **Đăng nhập sai vào nhật ký — OK.** Auth0 ghi sự kiện `fp` (sai mật khẩu) kèm tên đăng nhập, user id,
   IP, giờ, app; đọc được qua API logs (có độ trễ vài giây). Có Log Streams (webhook) để đẩy thẳng về
   `audit_logs`.
5. **Đổi số lần sai bị khóa — OK.** Đổi `max_attempts` 10 → 3 qua API, đọc lại đúng; sai 3 lần thì lần
   đúng sau đó bị chặn (`too_many_attempts`); mở khóa qua API xong đăng nhập lại được. ⚠️ Auth0 đếm theo
   **người + IP** (`count_per_identifier_and_ip`), không phải chỉ theo người.
6. **Tạo hàng loạt ~4.000 tài khoản — OK.** Import 4.000/4.000, 0 lỗi, mất ~13 phút 23 giây (gửi nhiều file
   nhỏ dưới 500 KB). Tạo từng người: ~0,37 giây/người. Tenant miễn phí có bị giới hạn tốc độ (429) vài lần,
   kịch bản tự chờ rồi chạy tiếp.

## Lưu ý cho các ticket đăng nhập (#22228 và sau)
- Hướng dùng **một** connection kiểu tên đăng nhập + email không bắt buộc cho mọi nhân viên. Trên kiểu
  connection này mới thử "tạo người không email + đăng nhập" (biến thể chỉ có tên đăng nhập, không có trường
  email); 2 bước, khóa, nhật ký sai, import 4.000 mới chạy trên connection thường. → Đầu #22228: chạy lại đủ 6
  điểm trên connection sẽ dùng, thử biến thể "tên đăng nhập + email không bắt buộc" trước. Không được thì dùng
  2 connection (có email cho quản trị / chỉ tên đăng nhập cho nhân viên) — vẫn là "dùng thẳng Auth0".
- App gọi Auth0 thẳng từ máy người dùng thì IP là IP của máy → khóa theo người + IP đúng ý. Nếu sau này cho
  máy chủ đứng giữa gọi Auth0 thì phải gửi kèm IP thật của người dùng, không thì mọi người chung IP máy chủ.
- Spec ghi "khóa sau 5 lần sai": đặt `max_attempts = 5`. Kiểu đếm người + IP: người khác IP vẫn thử tiếp
  được — cần báo khách (hoặc tìm cách đếm theo người) khi làm A-09.
- Import hàng loạt không kèm mật khẩu → nhân viên mới cần bước đặt mật khẩu lần đầu (đã có trong A-05).
- Tenant thật của khách: vùng Nhật, gói trả phí; **không chạy kịch bản thử này trên tenant thật** (nó tạo
  ~4.000 user `trial-*`, một app thử, tạm hạ số lần sai xuống 3 cho mọi người, bật factor email). Tenant thật
  có kịch bản cài đặt riêng, làm ở #22228.

## Dọn tenant thử
Còn trên tenant thử: ~4.070 user `trial-*`, app `shisetsu-trial-app`, 2 connection `shisetsu-trial-*`,
Action 2 bước. Dọn bằng `node scripts/auth0-trial/cleanup.mjs` khi không cần thử thêm.
