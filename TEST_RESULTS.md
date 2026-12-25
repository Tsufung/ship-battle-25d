# TEST RESULTS & VERIFICATION EVIDENCE — ShipBattle Three.js WebGL2 (v0.3.0)

Nguồn dữ liệu kiểm chứng tự động:
- `benchmarks/verification_soak_30min.json` (Chạy bởi `tools/verify_threejs_all.mjs`)
- `benchmarks/pixijs-v0.2.0.json` & `benchmarks/threejs-v0.3.0.json` (Chạy bởi `tools/benchmark_runner.mjs`)
- Ảnh chụp thực tế từ trình duyệt WebGL2: `screenshots/10-threejs-chase-camera.png` .. `screenshots/14-threejs-note10plus-chase.png`

---

## 1. Kết Quả Kiểm Thử Chức Năng & Vật Lý Tự Động (`verification_soak_30min.json`)

| Hạng mục yêu cầu | Kết quả đo thực tế | Trạng thái |
|---|---|---|
| **Renderer Three.js + WebGL2** | `isWebGL2: true`, `console/page errors: 0` | **ĐẠT (VERIFIED)** |
| **ART LOCK (Carbon Hand-Painted)** | Tái sử dụng nguyên vẹn 36 sprite vẽ tay của Carbon + procedural 3D hull/island meshes; 0 khối hộp placeholder thô, 0 Blender, 0 art Sol | **ĐẠT (VERIFIED)** |
| **Thân tàu 3D kín đáy (Không mỏng dính khi lật)** | Lật nghiêng tàu `140°` (`screenshots/13-threejs-3d-hull-keel-capsize.png`): hiển thị đầy đủ boong có độ võng sheer, mạn cong tumblehome, đáy chữ V và sống đáy gỗ (keel fin) dày | **ĐẠT (VERIFIED)** |
| **Đại dương 3D Gerstner & Rogue Wave** | Sóng Gerstner 4 hướng + tường sóng thần 3D thực (`ocean3d.ts` vertex displacement đồng bộ 1:1 với `gerstnerWaves.ts` 8 điểm lực nổi); đã bỏ hoàn toàn vòng tròn/dải nước 2D giả lập | **ĐẠT (VERIFIED)** |
| **3 Góc nhìn Camera thống nhất + Chống Clipping** | `chase` (Sau lái kiểu *Rogue Tide Rescue*), `top_down` (2.5D chuẩn Carbon), `cinematic` (Điện ảnh 3/4); kiểm tra xuyên suốt 108.000 tick bão: **`camClippedCount: 0`** | **ĐẠT (VERIFIED)** |
| **Chiến đấu (Bỏ tâm ngắm / đường đạn dự kiến)** | Đã xóa hoàn toàn tâm ngắm chuột, đường parabol dự kiến và vòng điểm rơi; chỉ hiển thị tầm bắn & quạt góc khai hỏa từng mạn; bấm bắn thủ công để pháo tự căn chỉnh cơ học trong giới hạn nòng | **ĐẠT (VERIFIED)** |
| **Nạp đạn độc lập từng mạn (Port vs Starboard)** | Khai hỏa mạn trái → `reloadPort > 2.0s` trong khi `reloadStarboard === 0` (`independentReloadVerified: true`) | **ĐẠT (VERIFIED)** |
| **5 Loại đạn dược & Giới hạn pháo tương thích** | Đầy đủ `round_shot`, `chain_shot`, `bar_shot`, `grape_shot`, `explosive_shot` (tất cả `ammoFired: true`); `explosive_shot` dùng được trên `pirate_galleon` (`galleonExplosiveOk: true`) và **bị khóa chính xác** trên tàu pháo nhẹ `corsair_schooner` (`schoonerExplosiveRejected: true`) | **ĐẠT (VERIFIED)** |
| **AI Hải chiến chiến thuật 5 trạng thái** | Quan sát thực tế đủ 5 trạng thái trong hải chiến: `PATROL`, `APPROACH`, `BROADSIDE`, `AVOID_HAZARD`, `RETREAT` | **ĐẠT (VERIFIED)** |
| **Va chạm cứng SDF & Tàu-với-Tàu không xuyên** | Trải qua `108,000` tick (`30 phút` mô phỏng liên tục ở `60 Hz` trong bão lớn + sóng thần + 5 tàu giao chiến): **`solidPenetrationCount: 0`**, **`nanDetected: false`** | **ĐẠT (VERIFIED)** |
| **Kiểm định 31 SFX CC0 không rè / không chồng âm** | Giải mã thành công đủ **`decodedCc0Buffers: 31/31`** file thu âm CC0-1.0; giới hạn polyphony theo nhóm + ducking `1/sqrt(1+n)` + dual-phase crossfade loop | **ĐẠT (VERIFIED)** |
| **Độ ổn định bộ nhớ qua 108.000 tick mô phỏng** | Tốc độ xử lý mô phỏng `6,563 ticks/sec` (`16.46s` cho `108,000` tick); JS Heap `22.3 MB → 24.5 MB` (`+2.24 MB`, không rò rỉ bộ nhớ) | **ĐẠT (VERIFIED)** |

---

## 2. Bảo Toàn Bản PixiJS `v0.2.0`

- Nhánh Git gốc `backup/pixijs-v0.2.0` giữ nguyên vẹn commit `e60421b`.
- Bản build tĩnh `backups/pixijs-v0.2.0-dist/` và mã nguồn `backups/pixijs-v0.2.0-src/` được lưu trữ nguyên trạng và có thể mở đối chiếu trực tiếp tại đường dẫn `/pixijs-v020/` trên cùng server cục bộ.
- Chưa thực hiện bất kỳ lệnh `git push` hay tự động publish nào lên GitHub Pages / itch.io.
