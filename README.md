# ShipBattle 3D WebGL2 (`v0.3.0`) — Hải Chiến Tranh Vẽ Tay ART LOCK, Đại Dương Gerstner 3D, Thân Tàu 3D Kín Đáy, 5 Đạn Dược & AI Chiến Thuật

Bản nâng cấp kiến trúc **Three.js + WebGL2 (`v0.3.0`)** của dự án **ShipBattle**, giữ trọn vẹn phong cách tranh vẽ tay **ART LOCK Carbon** kết hợp thân tàu 3D kín đáy, đại dương 3D Gerstner & Sóng thần thể tích thực, 3 chế độ Camera thống nhất, hệ thống chiến đấu 5 loại đạn dược, AI hải chiến 5 trạng thái và 31 SFX thu âm thực tế CC0 Spatial 3D.

> **Bảo toàn bản cũ:** Bản PixiJS `v0.2.0` được lưu nguyên trạng tại nhánh `backup/pixijs-v0.2.0` và thư mục `backups/pixijs-v0.2.0-dist/` (truy cập trực tiếp tại `/pixijs-v020/` khi chạy `node server.mjs`).

## Điểm nổi bật của bản `v0.3.0` (Three.js + WebGL2)

- **ART LOCK & Thân Tàu 3D Kín Nước:** Tái sử dụng toàn bộ 36 tài nguyên vẽ tay gốc của Carbon để đóng 5 lớp thân tàu 3D có đầy đủ boong cong sheer, mạn uốn tumblehome, đáy chữ V sâu và sống đáy gỗ (keel fin) — tuyệt đối không mỏng dính khi tàu bị sóng đánh lật nghiêng.
- **Đại Dương 3D Gerstner & Rogue Wave Thực:** Sóng biển 3D có độ cao và thể tích thực (*Biển lặng, Sóng nhẹ, Sóng lớn, Bão, Sóng khổng lồ Rogue Wave*). Tàu vật lý leo sườn sóng, vượt đỉnh, chúi mũi đập bọt nước, nghiêng mạn và có thể lật theo hướng sóng, tải trọng, ngập nước và lực nổi 8 điểm.
- **3 Góc Nhìn Camera Dùng Chung Gameplay & Physics:**
  1. **Sau Lái (`Chase`):** Góc nhìn thứ 3 bám đuôi tàu kiểu *Rogue Tide Rescue*.
  2. **Top-Down (`2.5D`):** Góc nhìn chiến thuật từ trên xuống chuẩn tranh vẽ tay Carbon.
  3. **Điện Ảnh (`Cinematic`):** Góc chéo 3/4 phô diễn mạn pháo và sống sóng 3D.
- **Điều Khiển & Chiến Đấu Cơ Học 5 Loại Đạn:**
  - **PC:** `W/S` căng/thu buồm, `A/D` bẻ bánh lái, `Q` bắn mạn trái, `E` bắn mạn phải, `Space` khai hỏa mạn hợp lệ, `1..5` đổi đạn, `C` đổi góc camera.
  - **Mobile:** Multi-touch Joystick bánh lái + nút `▲ Căng / ▼ Thu` buồm + 2 nút khai hỏa/nạp đạn độc lập **Mạn Trái** & **Mạn Phải**.
  - Đã bỏ hoàn toàn tâm ngắm, đường đạn dự kiến và vòng điểm rơi; chỉ hiển thị quạt tầm bắn & góc khai hỏa từng mạn. Đủ 5 loại đạn (`Đạn Cầu`, `Đạn Xích`, `Đạn Thanh`, `Đạn Chùm`, `Đạn Nổ` — trong đó `Đạn Nổ` chỉ mở cho tàu trang bị pháo hạng nặng).
- **AI Hải Chiến & Hiệu Năng Thực Tế:**
  - Tàu AI tự tuần tra, mượn hướng gió tiếp cận, né đảo/đá/tàu khác bằng SDF `768×768`, xoay mạn khai hỏa, giữ cự ly và rút lui khi hư hỏng nặng.
  - Tách rời mô phỏng cố định `60 Hz` + nội suy `interpAlpha`, `THREE.InstancedMesh`, `AdaptiveDprController`, đo FPS bằng wall-clock thực chưa clamp.

## Cách chạy & Kiểm thử

```bash
cd ShipBattle
npm install

# Build production & khởi chạy server phục vụ cả Three.js v0.3.0 (/) và PixiJS v0.2.0 (/pixijs-v020/)
npm run build
node server.mjs

# Đo benchmark thực tế (Desktop + Samsung Note10+)
node tools/benchmark_runner.mjs dist threejs-v0.3.0 4192
```

## Hồ sơ kỹ thuật & Bằng chứng kiểm thử

- [CHECKPOINT.md](./CHECKPOINT.md) — Kiến trúc module `v0.3.0` và trạng thái checkpoint.
- [PERFORMANCE.md](./PERFORMANCE.md) — Báo cáo so sánh FPS thực, 1% Low, Frame Time, Draw Calls, Heap RAM giữa PixiJS `v0.2.0` và Three.js `v0.3.0`.
- [TEST_RESULTS.md](./TEST_RESULTS.md) — Kết quả kiểm chứng tự động WebGL2, 3D Hull, 5 loại đạn, AI, chống xuyên SDF và 31 SFX CC0.
- [HANDOFF.md](./HANDOFF.md) & [NEXT_TASK.md](./NEXT_TASK.md) — Hướng dẫn bàn giao và bước tiếp theo.
- [LICENSE_AUDIT.md](./LICENSE_AUDIT.md) — Kiểm toán bản quyền thương mại 100% hợp lệ.
