# HANDOFF — ShipBattle Three.js + WebGL2 Migration (v0.3.0)

## Trạng Thái Bàn Giao Hiện Tại
- **Nhánh phát triển:** `feat/threejs-webgl2`
- **Nhánh sao lưu bản cũ:** `backup/pixijs-v0.2.0` (kèm bản build chạy độc lập tại `backups/pixijs-v0.2.0-dist/` và mã nguồn tại `backups/pixijs-v0.2.0-src/`).
- **Hoàn thành đầy đủ Phase 1 & Phase 2:**
  1. Đã chuyển đổi hoàn toàn từ PixiJS 2D sang **Three.js + WebGL2** trong khi giữ khóa mỹ thuật **ART LOCK Carbon** 100%.
  2. Tách rời lõi vật lý/chiến đấu/AI cố định **60 Hz** (`src/sim/`) khỏi tầng hiển thị 3D (`src/render3d/`).
  3. Đóng thân tàu 3D kín đáy (boong + mạn cong + đáy chữ V + sống đáy gỗ), đại dương 3D Gerstner + Sóng thần 3D thực, 3 chế độ Camera (`Sau Lái / Top-Down / Điện Ảnh`).
  4. Cơ chế chiến đấu mới: bỏ hoàn toàn tâm ngắm & đường đạn dự kiến, chỉ hiện quạt tầm/góc bắn hai mạn, pháo tự căn chỉnh cơ học trong giới hạn nòng khi bấm khai hỏa, nạp đạn độc lập Trái/Phải, đủ 5 loại đạn dược và khóa `Explosive Shot` cho pháo nặng.
  5. AI hải chiến 5 trạng thái (`PATROL`, `APPROACH`, `BROADSIDE`, `AVOID_HAZARD`, `RETREAT`) và 31 SFX CC0 Spatial 3D chống rè/chồng âm.
  6. Đo đạc thực tế và lưu bằng chứng tại `PERFORMANCE.md`, `TEST_RESULTS.md`, `benchmarks/pixijs-v0.2.0.json`, `benchmarks/threejs-v0.3.0.json`, `benchmarks/verification_soak_30min.json`.

## Cách Truy Cập Kiểm Tra Ngay
- **Bản mới Three.js + WebGL2 (`v0.3.0`):** `http://localhost:4175/` (hoặc qua IP LAN điện thoại cùng Wi-Fi).
- **Bản cũ PixiJS (`v0.2.0`) để đối chiếu trực tiếp:** `http://localhost:4175/pixijs-v020/`.
- **Lưu ý quan trọng:** Tuyệt đối **không `git push`** hay ghi đè bản PixiJS trên remote khi chưa có lệnh duyệt tường minh từ Người dùng.
