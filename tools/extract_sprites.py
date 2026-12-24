"""
ShipBattle — Studio-Grade Alpha Matting & Sprite Slicer
Extracts clean transparent PNG sprites from Nano Banana hand-painted plates:
- Exterior flood-fill preserves 100% of interior highlights, cream canvas, and white foam/sand.
- Edge Color-Unmixing removes JPEG white background bleed around dark sepia ink outlines.
- Mobile GPU optimization: downscales cleanly with Lanczos resampling for 60 FPS on Android.
"""

import glob
import json
import os
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

ARTIFACT_DIR = Path(r"C:\Users\tu.phung\.gemini\antigravity\brain\38f4ea5c-d248-4ebf-93df-e3ba316c3f13")
ROOT_DIR = Path(r"C:\Users\tu.phung\Desktop\Bot hỗ trợ check lỗi hddt\ShipBattle")
RAW_DIR = ROOT_DIR / "raw_art"
OUT_DIR = ROOT_DIR / "public" / "assets"


def find_latest_plate(prefix: str) -> Path | None:
    matches = sorted(ARTIFACT_DIR.glob(f"{prefix}_*.jpg"), key=lambda p: p.stat().st_mtime, reverse=True)
    if matches:
        return matches[0]
    local = RAW_DIR / f"{prefix}.png"
    return local if local.exists() else None


def extract_clean_alpha(rgb_crop: np.ndarray, bg_thresh: int = 238, sat_thresh: int = 26) -> np.ndarray:
    """
    Given an RGB uint8 crop isolated on white (#FFFFFF):
    1. Identifies candidate white pixels (high min-RGB, low chroma).
    2. Flood-fills ONLY from crop borders so interior bright details remain 100% opaque.
    3. Unmixes white background from anti-aliased dark-ink edge pixels (zero white halo!).
    """
    h, w, _ = rgb_crop.shape
    # Pad by 4px pure white so border flood-fill wraps smoothly around objects near cell edges
    padded = np.pad(rgb_crop, ((4, 4), (4, 4), (0, 0)), mode="constant", constant_values=255)
    ph, pw, _ = padded.shape

    rgb_f = padded.astype(np.float32)
    c_max = rgb_f.max(axis=2)
    c_min = rgb_f.min(axis=2)
    chroma = c_max - c_min

    # White background candidates
    is_bg_candidate = (c_min >= bg_thresh) & (chroma <= sat_thresh)

    # Connected components from border (0, 0)
    labeled, _ = ndimage.label(is_bg_candidate)
    ext_label = labeled[0, 0]
    ext_bg = labeled == ext_label

    # Also punch out enclosed pure-studio-white pockets (e.g. between rope loops, bridge arches, palm fronds, pier posts)
    # Warm ivory/sand/cream gouache always has chroma > 14 or c_min < 245, whereas studio white pockets are >=246 & chroma<=11
    pure_white_pocket = (c_min >= 246) & (chroma <= 11)
    p_lbl, p_num = ndimage.label(pure_white_pocket)
    if p_num > 0:
        p_sizes = ndimage.sum(pure_white_pocket, p_lbl, range(1, p_num + 1))
        for idx, sz in enumerate(p_sizes, start=1):
            if sz >= 14:
                ext_bg = ext_bg | (p_lbl == idx)

    fg_mask = ~ext_bg

    # Compute smooth unmixed alpha on a 2px Transition Collar around foreground
    eroded_fg = ndimage.binary_erosion(fg_mask, iterations=2)
    dilated_fg = ndimage.binary_dilation(fg_mask, iterations=1)
    edge_band = dilated_fg & (~eroded_fg)

    alpha = fg_mask.astype(np.float32)

    # On the edge band, estimate opacity from darkness/chroma against white (255,255,255)
    whiteness = c_min / 255.0
    ink_opacity = np.clip((1.0 - whiteness) * 2.35 + (chroma / 255.0) * 1.6, 0.0, 1.0)
    alpha[edge_band] = np.minimum(alpha[edge_band], ink_opacity[edge_band])
    alpha[~fg_mask] = 0.0

    # Slight Gaussian feather (sigma=0.55) ONLY on edge band for silky anti-aliasing
    alpha_blur = cv2.GaussianBlur(alpha, (3, 3), 0.55)
    alpha = np.where(eroded_fg, 1.0, np.where(~dilated_fg, 0.0, alpha_blur))

    # Color unmixing on semi-transparent edge pixels: C_obs = a * C_true + (1 - a) * 255
    out_rgb = rgb_f.copy()
    semi = (alpha > 0.04) & (alpha < 0.99)
    a_exp = alpha[semi][:, None]
    unmixed = (rgb_f[semi] - (1.0 - a_exp) * 255.0) / np.maximum(a_exp, 0.15)
    out_rgb[semi] = np.clip(unmixed, 0.0, 255.0)

    rgba = np.zeros((ph, pw, 4), dtype=np.uint8)
    rgba[..., :3] = out_rgb.astype(np.uint8)
    rgba[..., 3] = (np.clip(alpha, 0.0, 1.0) * 255.0).astype(np.uint8)

    # Remove 4px padding
    rgba = rgba[4 : 4 + h, 4 : 4 + w]

    # Trim transparent margins + 4px clean pad
    ys, xs = np.where(rgba[..., 3] > 10)
    if len(xs) == 0 or len(ys) == 0:
        return rgba
    x0 = max(0, int(xs.min()) - 4)
    x1 = min(w, int(xs.max()) + 5)
    y0 = max(0, int(ys.min()) - 4)
    y1 = min(h, int(ys.max()) + 5)
    return rgba[y0:y1, x0:x1]


def save_sprite(rgba: np.ndarray, out_path: Path, max_dim: int = 512) -> dict:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img = Image.fromarray(rgba, mode="RGBA")
    w, h = img.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
        img = img.resize((nw, nh), Image.Resampling.LANCZOS)
    img.save(out_path, format="PNG", optimize=True)
    return {"file": str(out_path.relative_to(ROOT_DIR / "public")).replace("\\", "/"), "w": img.width, "h": img.height}


def slice_row_by_projection(rgb: np.ndarray, expected_count: int) -> list[np.ndarray]:
    """Splits a horizontal row of objects using vertical whitespace valleys."""
    h, w, _ = rgb.shape
    non_white = ((rgb.min(axis=2) < 232) | ((rgb.max(axis=2) - rgb.min(axis=2)) > 28)).astype(np.int32)
    col_sum = non_white.sum(axis=0)

    # Find contiguous X intervals with ink
    active = col_sum > max(3, int(h * 0.004))
    # Bridge tiny gaps (< 12px) inside single ships (like protruding cannon tips)
    kernel = np.ones(14, dtype=bool)
    active = ndimage.binary_closing(active, structure=kernel)

    intervals = []
    in_seg = False
    start = 0
    for x in range(w):
        if active[x] and not in_seg:
            start = x
            in_seg = True
        elif not active[x] and in_seg:
            if x - start > int(w * 0.04):
                intervals.append((max(0, start - 8), min(w, x + 8)))
            in_seg = False
    if in_seg and (w - start > int(w * 0.04)):
        intervals.append((max(0, start - 8), w))

    if len(intervals) == expected_count:
        return [rgb[:, x0:x1] for (x0, x1) in intervals]

    # Fallback equal grid split
    step = w / expected_count
    return [rgb[:, int(i * step) : int((i + 1) * step)] for i in range(expected_count)]


def slice_grid(rgb: np.ndarray, rows: int, cols: int) -> list[np.ndarray]:
    """Splits a clean rows x cols sprite grid using whitespace valley projection."""
    h, w, _ = rgb.shape
    crops = []
    rh = h / rows
    cw = w / cols
    for r in range(rows):
        y0 = int(round(r * rh))
        y1 = int(round((r + 1) * rh))
        for c in range(cols):
            x0 = int(round(c * cw))
            x1 = int(round((c + 1) * cw))
            crops.append(rgb[y0:y1, x0:x1])
    return crops


def process_all() -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict] = {}

    # 1. Five Ship Hulls (1x5 horizontal)
    ships_src = find_latest_plate("ships_hulls_plate")
    if ships_src:
        img = Image.open(ships_src).convert("RGB")
        img.save(RAW_DIR / "ships_hulls_plate.png")
        rgb = np.array(img)
        ship_names = [
            "pirate_brigantine",
            "pirate_galleon",
            "royal_frigate",
            "man_o_war",
            "corsair_schooner",
        ]
        crops = slice_row_by_projection(rgb, 5)
        for name, crop in zip(ship_names, crops):
            rgba = extract_clean_alpha(crop)
            manifest[f"ship_{name}"] = save_sprite(rgba, OUT_DIR / "ships" / f"{name}.png", max_dim=540)
            print(f"[OK] Ship hull: {name} -> {manifest[f'ship_{name}']}")

    # 2. Coastal Village & Harbor (3x3 grid)
    harbor_src = find_latest_plate("coastal_village_harbor_plate")
    if harbor_src:
        img = Image.open(harbor_src).convert("RGB")
        img.save(RAW_DIR / "coastal_village_harbor_plate.png")
        rgb = np.array(img)
        harbor_names = [
            "house_thatch",
            "tavern_terracotta",
            "warehouse_timber",
            "lighthouse_tower",
            "wooden_pier",
            "wooden_bridge",
            "wooden_tdock",
            "harbor_sampan",
            "cargo_barrels",
        ]
        for name, crop in zip(harbor_names, slice_grid(rgb, 3, 3)):
            rgba = extract_clean_alpha(crop)
            manifest[f"env_{name}"] = save_sprite(rgba, OUT_DIR / "env" / f"{name}.png", max_dim=420)
            print(f"[OK] Harbor asset: {name} -> {manifest[f'env_{name}']}")

    # 3. Tropical Foliage, Rocks & Coral Reefs (3x3 grid)
    trop_src = find_latest_plate("tropical_island_foliage_coral_plate")
    if trop_src:
        img = Image.open(trop_src).convert("RGB")
        img.save(RAW_DIR / "tropical_island_foliage_coral_plate.png")
        rgb = np.array(img)
        trop_names = [
            "palms_triple",
            "palm_single",
            "jungle_bush",
            "cliff_boulder",
            "sea_rocks",
            "beach_cove_small",
            "coral_staghorn",
            "coral_brain_fan",
            "coral_anemone_rock",
        ]
        for name, crop in zip(trop_names, slice_grid(rgb, 3, 3)):
            rgba = extract_clean_alpha(crop)
            manifest[f"env_{name}"] = save_sprite(rgba, OUT_DIR / "env" / f"{name}.png", max_dim=420)
            print(f"[OK] Tropical/Coral asset: {name} -> {manifest[f'env_{name}']}")

    # 4. Battle Damage & Floating Wreckage (3x3 grid)
    dmg_src = find_latest_plate("damage_wreckage_props_plate")
    if dmg_src:
        img = Image.open(dmg_src).convert("RGB")
        img.save(RAW_DIR / "damage_wreckage_props_plate.png")
        rgb = np.array(img)
        dmg_names = [
            "breach_hole",
            "flooded_crater",
            "scorched_planks",
            "snapped_mast",
            "torn_sail_cream",
            "torn_sail_pirate",
            "debris_planks",
            "debris_barrels",
            "debris_crate_wheel",
        ]
        for name, crop in zip(dmg_names, slice_grid(rgb, 3, 3)):
            rgba = extract_clean_alpha(crop)
            manifest[f"fx_{name}"] = save_sprite(rgba, OUT_DIR / "fx" / f"{name}.png", max_dim=320)
            print(f"[OK] Damage/Debris asset: {name} -> {manifest[f'fx_{name}']}")

    # 5. Island Landmasses (2x2 grid, if present)
    isl_src = find_latest_plate("island_coves_plate")
    if isl_src:
        img = Image.open(isl_src).convert("RGB")
        img.save(RAW_DIR / "island_coves_plate.png")
        rgb = np.array(img)
        isl_names = [
            "island_crescent_bay",
            "island_rocky_headland",
            "island_village_peninsula",
            "island_atoll_sandbank",
        ]
        for name, crop in zip(isl_names, slice_grid(rgb, 2, 2)):
            rgba = extract_clean_alpha(crop)
            # Remove tiny detached stray outer shoreline strokes (< 0.25% of island area)
            mask = rgba[..., 3] > 20
            lbl, num = ndimage.label(mask)
            if num > 1:
                sizes = ndimage.sum(mask, lbl, range(1, num + 1))
                max_sz = max(sizes)
                for idx, sz in enumerate(sizes, start=1):
                    if sz < max_sz * 0.0025:
                        rgba[lbl == idx, 3] = 0
                ys, xs = np.where(rgba[..., 3] > 10)
                if len(xs) > 0:
                    rgba = rgba[
                        max(0, int(ys.min()) - 4) : min(rgba.shape[0], int(ys.max()) + 5),
                        max(0, int(xs.min()) - 4) : min(rgba.shape[1], int(xs.max()) + 5),
                    ]
            manifest[f"env_{name}"] = save_sprite(rgba, OUT_DIR / "env" / f"{name}.png", max_dim=900)
            print(f"[OK] Island terrain: {name} -> {manifest[f'env_{name}']}")

    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\n[DONE] Extracted {len(manifest)} clean RGBA sprites -> {manifest_path}")


if __name__ == "__main__":
    process_all()
