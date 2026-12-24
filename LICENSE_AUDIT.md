# LICENSE & COMMERCIAL COMPLIANCE AUDIT — ShipBattle

Tất cả thư viện, mã nguồn, âm thanh và tài nguyên đồ họa trong dự án **ShipBattle** đã được kiểm tra nghiêm ngặt để đảm bảo **100% hợp lệ cho mục đích thương mại (Commercial Use Allowed)**, không vi phạm bản quyền, không sao chép ảnh mẫu (`Example1.jpg`, `Example2.jpg`), và không phát sinh chi phí bản quyền ẩn.

---

## 1. Thư viện Runtime & Build Tools

| Thành phần | Phiên bản | Giấy phép | Thương mại hóa | Ghi chú |
|---|---|---|---|---|
| `pixi.js` | `^8.6.6` | **MIT License** | ✅ Được phép 100% | WebGL2 / WebGPU 2D/2.5D hardware-accelerated renderer đạt 60 FPS trên Android & HTML5. |
| `vite` | `^6.1.0` | **MIT License** | ✅ Được phép 100% | Chỉ dùng lúc dev/build bundle tĩnh. |
| `typescript` | `^5.7.3` | **Apache-2.0** | ✅ Được phép 100% | Chỉ dùng lúc biên dịch type-check. |
| `playwright-core` | `^1.50.0` | **Apache-2.0** | ✅ Được phép 100% | Chỉ dùng kiểm thử tự động FPS & headless browser. |

## 2. Công cụ xử lý Đồ họa Offline (Dev Pipeline)

| Công cụ | Giấy phép | Thương mại hóa | Vai trò |
|---|---|---|---|
| `Pillow (PIL)` | **MIT-CMU** | ✅ Được phép 100% | Cắt sprite, tối ưu kích thước texture atlas cho mobile GPU. |
| `NumPy` / `SciPy` | **BSD-3-Clause** | ✅ Được phép 100% | Thuật toán tách nền flood-fill alpha matting & khử viền trắng (color unmixing). |
| `OpenCV (headless)` | **Apache-2.0** | ✅ Được phép 100% | Phân tích connected-components & làm mượt biên alpha. |

## 3. Tài nguyên Đồ họa (2.5D Hand-Painted Art)

- **Nguồn tạo:** Toàn bộ sprite đảo nhiệt đới, nhà làng ven biển, cầu gỗ, bến cảng, rạn san hô, 5 lớp thân tàu chiến/cướp biển, mảnh vỡ, hư hỏng và buồm/cờ được tạo mới hoàn toàn (Original Art) thông qua pipeline **Nano Banana AI Image Generator** + **Canvas2D Hand-Inked Procedural Rigging Painter** theo định hướng mỹ thuật 2.5D vẽ tay mực & màu gouache.
- **Đối chiếu ảnh mẫu:** `Example1.jpg` và `Example2.jpg` chỉ được dùng để phân tích bảng màu (ngọc lam nông, xanh biển sâu, gỗ ấm, mái ngói/lá, rạn san hô ngầm, bóng đổ đáy nước và độ sần sùi hư hỏng chiến trận). **Không có bất kỳ pixel nào được cắt hay sao chép từ ảnh mẫu.**
- **Không dùng hình khối thay thế:** 100% đối tượng trong cảnh là tranh vẽ tay 2.5D có nét mực, vân gỗ, rạn san hô và đổ bóng chi tiết.

## 4. Hệ thống Âm thanh (Commercial CC0 Recorded Naval SFX & Spatial 3D Web Audio)

- **Nguồn âm thanh thu âm thực tế (`public/assets/sfx/` — 31 file, 765 KB):**
  - Kho nguồn: [`lavenderdotpet/CC0-Public-Domain-Sounds`](https://github.com/lavenderdotpet/CC0-Public-Domain-Sounds) (bao gồm các gói `25-CC0-bang-sfx`, `100-CC0-wood-metal-SFX`, `40-cc0-water-splash-slime-sfx`, `30-cc0-sfx-loops`, `100-cc0-sfx-2`, `kenney_rpgaudio`, `Micro Pack - Organic Wooshes`, `BB_2HTC Seafoam Waves`).
  - **Giấy phép:** **CC0 1.0 Universal (Public Domain Dedication)** — Đã xác minh trực tiếp file `LICENSE` của kho lưu trữ: **được phép sử dụng thương mại 100%, chỉnh sửa, đóng gói và phân phối tự do không cần trả phí bản quyền**.
  - **Danh mục chi tiết từng file:** Xem đầy đủ nguồn gốc và giấy phép của từng file trong `public/assets/sfx/sfx_manifest.json`.
- **Engine xử lý không gian (`src/audio/navalAudio.ts`):** Mã nguồn gốc 100% (Web Audio API Spatial Panner, Distance Lowpass Attenuation, Dual-Phase Seamless Loop Crossfader & Open-Sea Convolution Reverb).

## 5. Phông chữ giao diện (Typography)

- `Cinzel` (OFL-1.1 — SIL Open Font License, cho phép dùng thương mại 100%)
- `Be Vietnam Pro` (OFL-1.1 — SIL Open Font License, hỗ trợ đầy đủ dấu Tiếng Việt sắc nét, cho phép dùng thương mại 100%)
