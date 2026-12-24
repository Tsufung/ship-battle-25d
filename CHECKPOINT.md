# CHECKPOINT & ARCHITECTURE STATE — ShipBattle 2.5D (v0.2.0)

> **Trạng thái:** Hoàn tất nâng cấp **Sóng Gerstner + Sóng khổng lồ, Animation lưới 2.5D 6DOF + Dây thừng, Vật lý nổi/va chạm SDF/mắc cạn/lật tàu, Điều khiển WASD + Chuột / Mobile Dual-Joystick Multi-Touch, Đạn đạo vật lý không RNG và 31 SFX thu âm thực tế CC0 Spatial 3D**. Chờ Người dùng duyệt trước khi phát triển Gameplay chiến dịch.

---

## 1. Tài nguyên gốc được bảo toàn 100% (Không sinh lại)

- **36 Sprite vẽ tay 2.5D RGBA:** `public/assets/ships/`, `public/assets/env/`, `public/assets/fx/` (`public/assets/manifest.json`) + tranh gốc `raw_art/`.
- **31 Bản thu âm SFX thực tế chuẩn CC0 1.0 Universal (`765 KB`):** `public/assets/sfx/` (`sfx_manifest.json`) + nguồn `raw_sfx/`, build bằng `python tools/build_sfx_pack.py`.

---

## 2. Kiến trúc Module hiện tại (`ShipBattle/src/`)

| File | Chức năng cốt lõi |
|---|---|
| `src/physics/gerstnerWaves.ts` | Phổ sóng Gerstner 4 hướng + tự động chuyển tiếp mượt *Biển lặng → Sóng nhẹ → Sóng lớn → Bão* + **Sóng khổng lồ (Rogue Wave)** hiếm gặp có hõm sâu và tường sóng cuộn bọt làm lật tàu. |
| `src/physics/collisionWorld.ts` | Trường khoảng cách có dấu **SDF 768×768** trích xuất trực tiếp từ mặt nạ alpha của toàn bộ đảo, ghềnh đá, hải đăng, cầu tàu, cầu vòm gỗ. Tách biệt lõi rắn không thể xuyên (`solidDist <= 0`) và bãi cát nông gây **mắc cạn (`waterDepth < draft`)**. |
| `src/physics/ballistics.ts` | **Đạn đạo Newton 3D hoàn toàn tất định (0% RNG)**: góc nâng nòng pháo cộng trực tiếp góc nghiêng mạn (`roll`) & góc chúi mũi (`pitch`) của tàu trên sóng tại thời điểm bắn + vận tốc quán tính tàu + lực cản gió 3D; tính đường bay parabol, vòng điểm rơi dự kiến và **điểm ngắm đón đầu (`leadTarget`)**. |
| `src/input/shipControls.ts` | Điều khiển hợp nhất: **PC (`WASD` lái/lùi buồm + Chuột ngắm & Click/Space bắn)** và **Mobile Multi-Touch (Joystick trái lái tàu + Joystick phải ngắm pháo + Nút Khai Hỏa/Nạp đạn độc lập theo `pointerId`)**. |
| `src/world/shipEntity.ts` | Vật lý 6DOF (lực nổi 8 điểm, trọng tâm, tải trọng `cargoLoad`, ngập nước `floodWater`, mô-men phục hồi & góc lật tàu `~78°`, bán kính quay đầu theo dòng chảy qua bánh lái) + **Lưới thân tàu 2.5D 45 đỉnh (5×9) biến dạng 3D** đồng bộ cột buồm, **dây thừng chằng (`shrouds, stays, yard braces`)**, buồm căng/rách, cờ vải và nước tràn boong dồn theo trọng lực. |
| `src/shaders/oceanRenderer.ts` | GLSL Ocean Shader 2 lớp đồng bộ 1:1 tham số sóng Gerstner & tường bọt Sóng khổng lồ với CPU. |
| `src/vfx/vfxManager.ts` | Tích hợp viên đạn 3D thực (`x, y, z, vx, vy, vz`), va chạm hình học vào thân tàu / vách đá / mặt sóng Gerstner, bọt nước đập mũi tàu (`bow slam spray`), mảnh gỗ vỡ, mảnh vỡ tàu đắm trôi theo dòng chảy sóng. |
| `src/audio/navalAudio.ts` | **Spatial 3D Sample-Based Web Audio Engine** dùng 31 file CC0 thu âm thật: dual-loop chồng pha không ngắt quãng, panner không gian theo vị trí camera, suy hao khoảng cách, lọc hấp thụ không khí và Convolution Reverb mặt biển. |
| `src/world/navalWorld.ts` | Điều phối thế giới, bộ giải va chạm thân rắn đa cầu **Tàu-với-Tàu không xuyên** có truyền xung lượng/mô-men xoắn & hư hại húc tàu, vẽ HUD quạt tầm pháo & quỹ đạo đón đầu. |

---

## 3. Lệnh vận hành nhanh

- Dev / Mobile LAN: `npm run dev` hoặc chạy bản build tĩnh `node server.mjs` (cổng `4175`).
- Build Production: `npm run build`
- Kiểm thử tự động toàn diện: `npm run test:verify`
