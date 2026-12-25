# CHECKPOINT & ARCHITECTURE STATE — ShipBattle Three.js + WebGL2 (v0.3.0)

> **Nhánh hiện tại:** `feat/threejs-webgl2` (Bản gốc PixiJS `v0.2.0` được bảo toàn nguyên vẹn tại nhánh `backup/pixijs-v0.2.0` và thư mục `backups/pixijs-v0.2.0-dist/`, `backups/pixijs-v0.2.0-src/`).
> **Trạng thái:** Hoàn tất cả **Phase 1** (Backup, Benchmark baseline, Tách simulation 60 Hz, Chuyển sang Three.js WebGL2, Thân tàu 3D kín đáy, Đại dương 3D Gerstner/Rogue Wave, 3 Camera, Tối ưu FPS) và **Phase 2** (Điều khiển PC/Mobile, Chiến đấu quạt mạn không tâm ngắm, 5 loại đạn + khóa pháo tương thích, AI hải chiến 5 trạng thái, Hư hỏng/Lật/Chìm tàu 3D, VFX Instanced + 31 SFX CC0 chống chồng âm). Đang dừng chờ Người dùng duyệt bản demo.

---

## 1. Tài Nguyên ART LOCK & Âm Thanh CC0 Được Bảo Toàn 100%

- **36 Sprite vẽ tay Carbon (`public/assets/manifest.json`):** Toàn bộ thiết kế tàu, đảo nhiệt đới, làng cảng, cầu gỗ, hải đăng, cây cối và rạn san hô của Carbon được giữ nguyên phong cách mỹ thuật, ánh xạ lên lưới 3D procedural (0 Blender, 0 khối hộp thô, 0 art Sol).
- **31 Bản thu âm SFX thực tế chuẩn CC0 1.0 Universal (`public/assets/sfx/`):** Kiểm định giấy phép tại `LICENSE_AUDIT.md`, bổ sung bộ giới hạn đa âm (polyphony cap) và cân bằng công suất `1/sqrt(1+n)` chống rè/chồng tiếng khi khai hỏa toàn mạn pháo.

---

## 2. Kiến Trúc Tách Rời Simulation & Three.js Renderer (`src/`)

| Module | Vai trò kỹ thuật |
|---|---|
| `src/sim/ammoTypes.ts` | Thông số vật lý, tầm bắn, vận tốc đầu nòng, sát thương bộ phận (Vỏ / Buồm / Cột / Thủy thủ / Cháy) của **5 loại đạn** (`round_shot`, `chain_shot`, `bar_shot`, `grape_shot`, `explosive_shot`) + tập `HEAVY_ORDNANCE_SHIPS` kiểm tra pháo tương thích cho `Explosive Shot`. |
| `src/sim/navalAi.ts` | **AI Hải chiến chiến thuật 5 trạng thái** (`PATROL`, `APPROACH`, `BROADSIDE`, `AVOID_HAZARD`, `RETREAT`): biết quét SDF phía trước để né đảo/đá/tàu khác, mượn chiều gió tiếp cận, xoay mạn đã nạp đạn vào mục tiêu, giữ cự ly pháo và xuôi gió rút lui khi hư hỏng nặng. |
| `src/sim/navalSimulation.ts` | Lõi mô phỏng vật lý **Fixed-Timestep 60 Hz** độc lập hoàn toàn với renderer + nội suy `interpAlpha`: lực nổi 8 điểm trên sóng Gerstner 3D, căng/thu buồm (`sailOpen`), dòng chảy đại dương, quán tính & tải trọng, mắc cạn bãi nông, va chạm SDF + Tàu-với-Tàu không xuyên, tự căn chỉnh nòng pháo cơ học trong quạt mạn, nạp đạn độc lập Trái/Phải. |
| `src/physics/gerstnerWaves.ts` & `collisionWorld.ts` | Phổ sóng Gerstner 4 hướng + Sóng thần 3D (`Rogue Wave`) và bản đồ khoảng cách có dấu **SDF 768×768** chạy bằng Canvas2D thuần (đã gỡ phụ thuộc PixiJS). |
| `src/render3d/textureRegistry3d.ts` | Nạp 36 texture vẽ tay + vẽ procedural ván mạn/đáy tàu 3D, buồm nguyên/rách, cờ, mặt nước `256×256` tuần hoàn và `2×2` VFX Texture Atlas. |
| `src/render3d/ocean3d.ts` | Đại dương **Three.js WebGL2 Vertex-Displaced 3D Gerstner + Rogue Wave** (lưới chi tiết `3200×3200m` bám tâm camera + vành chân trời `10400m`, 0 vòng lặp FBM per-pixel). |
| `src/render3d/hullBuilder3d.ts` | Đóng **5 thân tàu 3D kín nước** trích xuất biên dạng từ alpha PNG của từng tàu: boong cong sheer, mạn uốn tumblehome, đáy chữ V sâu, sống đáy gỗ (keel fin), pháo đồng 3D thò qua ô pháo, cột buồm/cột mũi 3D, lưới buồm vải 3D biến dạng `7×5`, dây thừng `THREE.LineSegments`, nước tràn boong dồn theo độ nghiêng. |
| `src/render3d/archipelago3d.ts` | Đảo nổi khối 3D có chân ngầm chống hở đáy sóng, cầu tàu/cầu vòm gỗ trên cọc gỗ cắm xuống đáy biển, làng ven biển, rạn san hô ngầm, hải đăng xoay luồng sáng 3D ban đêm. |
| `src/render3d/cameraRig3d.ts` | **3 Chế độ Camera dùng chung physics/gameplay:** `chase` (Sau lái kiểu *Rogue Tide Rescue*), `top_down` (2.5D chuẩn Carbon), `cinematic` (Điện ảnh chéo 3/4) — chuyển mượt, zoom, chống xuyên mặt sóng và vách đảo. |
| `src/render3d/vfx3d.ts` | `THREE.InstancedMesh` gộp 320 hạt VFX vào 1 draw call, mảnh gỗ vỡ 3D instanced, 5 hình thái đạn bay 3D (đạn xích xoay, đạn thanh xoay, đạn chùm, đạn nổ lửa), quạt tầm bắn Trái/Phải (đã bỏ tâm ngắm & đường đạn dự kiến). |
| `src/render3d/threeNavalWorld.ts` | Điều phối WebGL2 single-camera render, đo **Real Unclamped FPS & 1% Low FPS** chuẩn xác và điều khiển `AdaptiveDprController`. |

---

## 3. Lệnh Khởi Chạy & Kiểm Thử

- Chạy server demo thực tế (phục vụ song song Three.js `v0.3.0` tại `/` và bản backup PixiJS `v0.2.0` tại `/pixijs-v020/`):
  `node server.mjs` (Cổng `4175` trên cả `localhost` và mạng LAN Wi-Fi).
- Build Production: `npm run build`
- Đo Benchmark thực tế: `node tools/benchmark_runner.mjs dist threejs-v0.3.0 4192`
