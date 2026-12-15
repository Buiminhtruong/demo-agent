# Code

Repo của project, bot Nobita làm việc ở đây.

## Chạy thử (lập trình viên)

```
docker compose up -d db
cd backend
npm install
# tạo .env từ .env.example
npm run seed:locations
npm run seed:demo
npm run start:dev
```

Frontend: `cd frontend && npm install && npm run dev`, mở `http://localhost:5173`.

Test: `npm test` và `npm run build` trong `backend/` và `frontend/`; `npm run test:e2e` trong `backend/`.

## Dữ liệu mẫu

`npm run seed:demo` (trong `backend/`, chạy sau `npm run seed:locations`) tạo tài khoản, phòng
và lịch hẹn mẫu. Chạy lại nhiều lần không tạo trùng; mỗi lần chạy sẽ đưa dữ liệu mẫu về trạng thái
ban đầu (lịch hẹn của phòng mẫu và của người thuê mẫu được tạo lại, giờ hẹn tính lại theo hôm nay).

Đây là **dữ liệu mẫu, không phải mật khẩu thật**. Mọi tài khoản mẫu dùng chung mật khẩu
`DemoPass@123`. Đừng chạy `seed:demo` trên môi trường thật.

| Tài khoản | Vai trò | Ghi chú |
| --- | --- | --- |
| `chutro1@example.com` | Chủ trọ | 5 phòng "[Mẫu] ..." (TP.HCM, Hà Nội), có đủ các loại lịch hẹn |
| `chutro2@example.com` | Chủ trọ | 2 phòng "[Mẫu] ..." ở Hà Nội, chưa có lịch hẹn |
| `nguoithue1@example.com` | Người thuê | có lịch hẹn ở mọi trạng thái |
| `nguoithue2@example.com` | Người thuê | chưa có lịch hẹn nào |

Tạo tài khoản admin thật: `npm run seed:admin -- --email <email> --password <mật khẩu 8-72 ký tự>`.
