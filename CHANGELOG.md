# CHANGELOG — ShipBattle

## [0.2.0] - 2026-12-24
### Added
- **Gerstner Waves & Rogue Wave (`src/physics/gerstnerWaves.ts`):** Sóng Gerstner 4 hướng chuyển tiếp tự nhiên (*Biển lặng → Sóng nhẹ → Sóng lớn → Bão*) và **Sóng khổng lồ (Rogue Wave)** đồng bộ 1:1 giữa CPU vật lý và GLSL Ocean Shader.
- **Vật lý tàu 6DOF & Lưới biến dạng 2.5D (`src/world/shipEntity.ts`):** Lực nổi 8 điểm, nâng/chúi mũi tàu đập bọt sóng, nghiêng ngang, trọng tâm & tải trọng, bán kính quay đầu theo dòng nước qua bánh lái, mắc cạn bãi cát nông, vượt góc ổn định gây **lật tàu**; thân tàu dùng lưới 45 đỉnh (5×9) chiếu phối cảnh 3D→2.5D đồng bộ dây thừng chằng, cột buồm, buồm, cờ và nước tràn boong dồn theo độ nghiêng.
- **Va chạm cứng không xuyên (`src/physics/collisionWorld.ts` & `navalWorld.ts`):** Bản đồ SDF 768×768 từ mặt nạ pixel thật của đảo/đá/cầu gỗ/cầu tàu + bộ giải thân rắn đa cầu Tàu-với-Tàu có truyền xung lượng và gây vỡ gỗ thủng thân.
- **Điều khiển PC & Mobile Multi-Touch (`src/input/shipControls.ts`):** PC dùng `WASD` lái/lùi buồm + Chuột ngắm/bắn; Mobile dùng Joystick trái lái tàu + Joystick phải ngắm pháo + Nút Khai Hỏa/Nạp đạn hỗ trợ đa điểm chạm đồng thời.
- **Đạn đạo Newton 3D tất định (`src/physics/ballistics.ts`):** Quạt tầm pháo, đường đạn parabol, vòng điểm rơi dự kiến dao động theo góc nghiêng sóng thực tế, ngắm đón đầu tàu di chuyển, độ giật thân tàu và thời gian nạp đạn (0% RNG).
- **Âm thanh thu âm thực tế CC0 Spatial 3D (`src/audio/navalAudio.ts` & `public/assets/sfx/`):** Thay toàn bộ âm tổng hợp cũ bằng 31 bản thu âm thực tế chuẩn CC0-1.0, hỗ trợ vòng lặp kép không ngắt quãng, âm thanh không gian 3D và đồng bộ trực tiếp với hoạt ảnh/va chạm.

## [0.1.0] - 2026-12-24
### Added
- Khởi tạo module độc lập `ShipBattle` (HTML5 + PixiJS v8 WebGL + TypeScript + Vite).
- Sinh mới hoàn toàn 5 bảng tranh vẽ tay 2.5D gốc và trích xuất 36 sprite RGBA tách nền khử viền trắng (5 lớp thân tàu, 4 đảo nhiệt đới, làng cảng ven biển, cầu gỗ vòm, cầu tàu, hải đăng, thuyền nan, 3 cụm rạn san hô, cây cối nhiệt đới, vết thủng thân tàu, cột buồm gãy và mảnh vỡ tàu đắm).
- Xây dựng GLSL 2.5D Ocean & Lagoon Shader 2 lớp (độ sâu ngọc bích, caustics đáy nước, bọt sóng vỗ bờ, phản chiếu ánh sáng mặt trời/trăng, sóng bạc đầu mưa bão).
- Xây dựng thực thể tàu đa lớp `ShipEntity` với hoạt ảnh nhấp nhô, xoay hướng, vệt nước, buồm căng/rách và cờ vải bay theo gió, bắn pháo, thủng gỗ, gãy cột, nước tràn nghiêng tàu và chìm dần để lại mảnh vỡ nổi.
- Xây dựng hiệu ứng thời tiết Ngày / Hoàng hôn / Đêm trăng đèn lồng / Mưa bão / Sấm sét / Sương mù.
- Xây dựng `NavalAudioEngine` tổng hợp âm thanh vật lý chân thực (sóng, gió, gỗ kẽo kẹt, buồm, pháo nổ, vỡ gỗ, nước bắn, nước tràn tàu chìm, sấm sét).
- Xây dựng bảng điều khiển Director HUD tối ưu cảm ứng Android 60 FPS kèm bàn thử từng hiệu ứng và âm thanh.
- Kèm bộ kiểm thử tự động `tools/verify_demo.mjs` và hồ sơ `CHECKPOINT.md`, `LICENSE_AUDIT.md`.
