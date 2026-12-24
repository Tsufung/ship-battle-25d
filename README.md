# ShipBattle 2.5D (v0.2.0) — Demo Đồ Họa Vẽ Tay, Sóng Gerstner, Vật Lý 6DOF, Đạn Đạo & Âm Thanh Không Gian CC0

Bản demo kỹ thuật & mỹ thuật tranh vẽ tay 2.5D cho game hải chiến **ShipBattle** (chưa làm gameplay chiến dịch — tập trung tối đa vào sóng biển Gerstner, hoạt ảnh lưới biến dạng 6DOF, vật lý nổi/va chạm/mắc cạn/lật tàu, điều khiển đa nền tảng, đạn đạo vật lý và âm thanh thu âm thực tế đạt **60 FPS trên HTML5 & Android**).

## Tính năng cốt lõi trong bản `v0.2.0`

- **Sóng Biển Gerstner Đa Trạng Thái & Sóng Khổng Lồ (Rogue Wave):**
  - Phổ sóng Gerstner 4 hướng chuyển tiếp tự nhiên giữa *Biển lặng → Sóng nhẹ → Sóng lớn → Bão đại dương*, đồng bộ 1:1 giữa CPU vật lý và GLSL Ocean Shader 2 lớp (nhìn xuyên nước nông ngọc bích thấy san hô, đàn cá và bóng đổ đáy biển).
  - Hiếm khi (hoặc bấm nút **Sóng Thần**) xuất hiện **Sóng Khổng Lồ** có rãnh nước sâu đi trước và bức tường sóng bọt trắng có thể đánh **lật tàu** nếu tàu để ngang mạn.
- **Animation Lưới 2.5D 6DOF & Dây Thừng Đồng Bộ (Không xoay sprite phẳng):**
  - Thân tàu dùng **lưới 45 đỉnh (5×9)** chiếu phối cảnh 3D→2.5D: nâng mũi, chúi mũi đập bọt sóng (`bow slam spray`), nghiêng ngang, nhấp nhô theo sóng.
  - Cột buồm gỗ 3D, **hệ dây thừng chằng (`shrouds, stays, yard braces`)**, buồm căng/rách theo gió, cờ vải `MeshRope` và nước tràn boong dồn theo góc nghiêng chuyển động đồng bộ.
- **Vật Lý 6DOF & Va Chạm Cứng Không Xuyên Vật Thể:**
  - Lực nổi 8 điểm, trọng tâm & mô-men phục hồi `GM`, quán tính, lực cản nước bất đẳng hướng, tải trọng hàng/đạn (`cargoLoad`) và bán kính quay đầu phụ thuộc tốc độ dòng nước qua bánh lái.
  - Trường khoảng cách có dấu **SDF 768×768** trích xuất từ pixel thật của đảo, đá, cầu tàu, cầu gỗ + bộ giải thân rắn đa cầu Tàu-với-Tàu: **tuyệt đối không xuyên đất liền, đá, công trình hoặc tàu khác**; va chạm mạnh gây vỡ gỗ thủng thân, bãi cát nông gây **mắc cạn** (cần lùi buồm `S` để thoát), vượt góc ổn định gây **lật và chìm tàu**.
- **Điều Khiển PC & Mobile Multi-Touch + Đạn Đạo Tất Định (0% RNG):**
  - **PC:** `WASD` (hoặc phím mũi tên) lái tàu & căng/lùi buồm, di chuột ngắm, Click trái hoặc `Space` khai hỏa.
  - **Mobile:** Joystick trái lái tàu, Joystick phải ngắm tầm/hướng pháo, Nút **Khai Hỏa / Nạp đạn** riêng biệt, hỗ trợ chạm đa điểm (`pointerId` độc lập).
  - **Đạn đạo vật lý Newton 3D:** Hiển thị quạt tầm pháo, đường đạn parabol, vòng điểm rơi dự kiến dao động trực tiếp theo góc nghiêng sóng của tàu, điểm **ngắm đón đầu** tàu di chuyển, độ giật thân tàu và thời gian nạp đạn — hoàn toàn không dùng RNG giả lập.
- **Âm Thanh Thu Âm Thực Tế Thương Mại CC0 Spatial 3D:**
  - 31 bản thu âm thực tế chuẩn **CC0 1.0 Universal** (`public/assets/sfx/`): sóng êm, sóng bão, gió lớn, mưa, gỗ kẽo kẹt khi tàu nghiêng, vải buồm đập gió, đại bác nổ vang mặt biển, đạn phá gỗ, va chạm/mắc cạn, nước bắn, nước tràn khoang và tàu chìm sủi bọt.
  - Vòng lặp kép chồng pha không ngắt quãng + định vị không gian 3D theo camera + Convolution Reverb mặt biển.

## Cách chạy & Kiểm thử

```bash
cd ShipBattle
npm install

# Chạy dev server (mở cho cả mạng LAN điện thoại qua 0.0.0.0:4175)
npm run dev

# Build bản tối ưu production & chạy static server
npm run build
node server.mjs

# Chạy kiểm thử tự động Desktop + Android Mobile bằng Playwright
npm run test:verify
```

## Tài liệu kèm theo

- [CHECKPOINT.md](./CHECKPOINT.md) — Hồ sơ kiến trúc kỹ thuật, trạng thái tiến độ và kho tài nguyên gốc.
- [LICENSE_AUDIT.md](./LICENSE_AUDIT.md) — Báo cáo kiểm toán giấy phép thương mại 100% hợp lệ (MIT / OFL-1.1 / CC0-1.0 / Original Art).
- [CHANGELOG.md](./CHANGELOG.md) — Lịch sử thay đổi từng phiên bản.
