# HRConnect-FE

React 18 + Vite + TypeScript. Gọi backend `HRConnect.Presentation` qua `src/services/apiClient.ts`.

## Chạy ở máy

1. Chạy backend: `dotnet run --project HRConnect/HRConnect.Presentation` (profile `https` mặc định `https://localhost:7289`, profile `http` là `http://localhost:5041`).
2. Chạy frontend:

   ```bash
   cd HRConnect-FE
   npm ci
   npm run dev
   ```

3. Mở `http://localhost:5173`.

Không cần file `.env` khi chạy ở máy: `apiClient` gọi đường dẫn tương đối `/api/v1`, và Vite chuyển tiếp cả `/api` lẫn `/hubs` (`ws: true` cho SignalR) tới `VITE_API_PROXY_TARGET || 'https://localhost:7289'` (`vite.config.ts`). Nếu chạy Backend theo profile `http`, sao chép `.env.example` thành `.env.local` để đặt `VITE_API_PROXY_TARGET=http://localhost:5041`.

## Cấu hình (tùy chọn)

Sao chép `.env.example` thành `.env.local`:

| Biến | Dùng khi |
| --- | --- |
| `VITE_API_PROXY_TARGET` | Đích proxy dev trong `vite.config.ts` (mặc định `https://localhost:7289`; `.env.example` đặt `http://localhost:5041` cho profile HTTP, hoặc `http://localhost:8080` với Docker) |
| `VITE_API_URL` | Build production, khi frontend và backend khác domain (ví dụ `https://api.example.com/api/v1`) |
| `VITE_API_BASE_URL` | Tùy chọn origin backend dự phòng khi không đặt `VITE_API_URL`; code tự nối thêm `/api/v1` |
| `VITE_ENABLE_SIGNALR` | Đặt `false` nếu muốn tắt kết nối realtime SignalR `/hubs/notifications` |

## Gọi API

- Luôn gọi qua `apiClient`. Nó tự gắn JWT, và khi gặp `401` sẽ gọi `/auth/refresh-token` một lần rồi gửi lại request. Làm mới thất bại thì phát sự kiện `hrconnect:unauthorized`, `authStore` sẽ đăng xuất.
- Token chỉ đọc/ghi qua `src/services/authTokenStorage.ts`.
- Hiển thị lỗi bằng `getApiErrorMessage(err)`; thông điệp `message` từ backend luôn được ưu tiên.
