/**
 * ShipBattle — ART LOCK Three.js Hand-Painted Texture Atlas & Procedural Gouache Painter
 *
 * Preserves 100% of Carbon's 36 hand-painted 2.5D PNG assets + paints matching hand-inked
 * sepia & gouache textures for 3D hull sides, copper/tarred keel bottoms, intact/tattered 3D sails,
 * flags, and a fast tileable water caustic-ripple texture (eliminating expensive per-pixel FBM loops!).
 */

import * as THREE from 'three';
import type { SailTheme, ShipClassId } from '../types';

export interface LoadedImageAsset {
  key: string;
  image: HTMLImageElement;
  texture: THREE.Texture;
  w: number;
  h: number;
}

export interface ThreeArtRegistry {
  sprites: Record<string, LoadedImageAsset>;
  hullSides: Record<ShipClassId, THREE.CanvasTexture>;
  sailsIntact: Record<SailTheme, THREE.CanvasTexture>;
  sailsTorn: Record<SailTheme, THREE.CanvasTexture>;
  flags: Record<string, THREE.CanvasTexture>;
  waterDetailTex: THREE.CanvasTexture;
  vfxAtlasTex: THREE.CanvasTexture;
  glowTex: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function toSrgbTex(canvas: HTMLCanvasElement, repeat = false): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
  } else {
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
  }
  t.needsUpdate = true;
  return t;
}

/**
 * Paints hand-inked sepia & gouache 3D ship hull side + bottom planking texture:
 * Top 45% (V: 1.0 -> 0.55): Upper bulwark timber planks, trim stripe, dark-inked gunport frames & iron bolts
 * Mid 20% (V: 0.55 -> 0.35): Weathered oak hull strakes & damp mossy waterline
 * Bottom 35% (V: 0.35 -> 0.0): Tarred / weathered copper-sheathed lower bottom & dark oak keel timber!
 * Ensures when a ship rolls or capsizes 180°, its 3D sides & bottom look 100% hand-painted!
 */
function paintHullSideAndBottomTexture(shipId: ShipClassId): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const [c, ctx] = makeCanvas(W, H);

  const schemes: Record<ShipClassId, { upper: string; mid: string; trim: string; bottom: string }> = {
    pirate_brigantine: { upper: '#5f4028', mid: '#4b311e', trim: '#7e2422', bottom: '#2b211c' },
    pirate_galleon: { upper: '#68442a', mid: '#4e321e', trim: '#962929', bottom: '#2d201a' },
    royal_frigate: { upper: '#8b633b', mid: '#6d4b2b', trim: '#1f426e', bottom: '#3a4a44' },
    man_o_war: { upper: '#744f2f', mid: '#583b22', trim: '#b4822e', bottom: '#4d3a2c' },
    corsair_schooner: { upper: '#66462d', mid: '#4c3421', trim: '#8f3f25', bottom: '#2b231e' },
  };
  const pal = schemes[shipId];

  // Base vertical gouache bands (V=1 top gunwale -> y=0 in canvas, V=0 keel -> y=H)
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0.0, pal.upper);
  g.addColorStop(0.45, pal.mid);
  g.addColorStop(0.62, '#2d3a34'); // Damp sea-moss waterline stain
  g.addColorStop(0.68, pal.bottom);
  g.addColorStop(1.0, '#1a1310'); // Deep keel spine
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Decorative faction gunwale trim band
  ctx.fillStyle = pal.trim;
  ctx.fillRect(0, 14, W, 24);
  ctx.strokeStyle = '#1f1510';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(0, 14); ctx.lineTo(W, 14);
  ctx.moveTo(0, 38); ctx.lineTo(W, 38);
  ctx.stroke();

  // Horizontal hand-inked plank strakes & wood grain across entire hull & bottom
  for (let y = 8; y < H; y += 16) {
    ctx.strokeStyle = 'rgba(26, 17, 12, 0.72)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();

    // Subtle gouache highlight along top of each plank
    ctx.strokeStyle = 'rgba(235, 205, 165, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y + 2);
    ctx.lineTo(W, y + 2);
    ctx.stroke();

    // Plank butt joints & treenail rivets
    const offset = (y * 37) % 96;
    ctx.strokeStyle = 'rgba(26, 17, 12, 0.55)';
    for (let x = offset; x < W; x += 96) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y + 16);
      ctx.stroke();
      ctx.fillStyle = '#1d140f';
      ctx.fillRect(x + 4, y + 4, 2.5, 2.5);
      ctx.fillRect(x + 4, y + 10, 2.5, 2.5);
    }
  }

  // Hand-inked gunport recesses along the gun deck band
  const portCount = shipId === 'man_o_war' ? 8 : shipId === 'royal_frigate' ? 6 : 5;
  const stepX = (W * 0.76) / portCount;
  for (let i = 0; i < portCount; i++) {
    const px = W * 0.14 + i * stepX;
    ctx.fillStyle = '#17100c';
    ctx.fillRect(px, 50, 22, 18);
    ctx.strokeStyle = pal.trim;
    ctx.lineWidth = 2.4;
    ctx.strokeRect(px, 50, 22, 18);
    ctx.strokeStyle = '#140d09';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(px - 1, 49, 24, 20);
  }

  // Copper plates / barnacle weathering on underwater lower hull (y > 164)
  ctx.strokeStyle = 'rgba(120, 165, 148, 0.18)';
  ctx.lineWidth = 1.2;
  for (let y = 168; y < H - 16; y += 14) {
    for (let x = (y % 28); x < W; x += 36) {
      ctx.strokeRect(x, y, 34, 12);
    }
  }

  // Bold dark sepia ink rim at top gunwale
  ctx.fillStyle = '#20150f';
  ctx.fillRect(0, 0, W, 5);

  return toSrgbTex(c, false);
}

const SAIL_PALETTES: Record<
  SailTheme,
  { base: string; shade: string; highlight: string; stripe?: string; trim?: string; emblem?: 'skull' | 'crown' | 'eagle' }
> = {
  pirate_stripe: { base: '#e5d7be', shade: '#b9a282', highlight: '#f5ebd8', stripe: '#8b2626' },
  pirate_crimson: { base: '#6e2226', shade: '#431216', highlight: '#923539', stripe: '#2b2321', emblem: 'skull' },
  royal_cream: { base: '#efe5cf', shade: '#c7b596', highlight: '#fbf5e8', trim: '#1e3f66', emblem: 'crown' },
  imperial_gold: { base: '#ead8b1', shade: '#b89b67', highlight: '#f9eed5', trim: '#8d5b1e', emblem: 'eagle' },
  corsair_lateen: { base: '#dfcba8', shade: '#ad926b', highlight: '#f2e3c6', stripe: '#9e472a' },
};

/**
 * Paints Carbon's hand-inked 3D Square/Lateen Sail Canvas Texture (256x256)
 * Mapped cleanly onto a 3D curved billowing cloth grid mesh hanging below each 3D wooden yardarm!
 */
function paint3DSailCanvas(theme: SailTheme, torn: boolean): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const [c, ctx] = makeCanvas(W, H);
  const pal = SAIL_PALETTES[theme];

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(10, 8);
  ctx.lineTo(W - 10, 8);
  // Slightly tapered side leeches
  ctx.quadraticCurveTo(W - 4, H * 0.5, W - 16, H - 18);

  if (!torn) {
    ctx.quadraticCurveTo(W * 0.5, H - 36, 16, H - 18);
  } else {
    const steps = 16;
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      const x = 16 + (W - 32) * t;
      const rip = (i % 2 === 0 ? -42 : -6) + Math.sin(i * 3.7) * 14;
      ctx.lineTo(x, H - 10 + rip);
    }
  }
  ctx.quadraticCurveTo(4, H * 0.5, 10, 8);
  ctx.closePath();

  const grad = ctx.createLinearGradient(0, 8, 0, H - 16);
  grad.addColorStop(0, pal.shade);
  grad.addColorStop(0.35, pal.highlight);
  grad.addColorStop(0.75, pal.base);
  grad.addColorStop(1, pal.shade);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.save();
  ctx.clip();

  if (pal.stripe) {
    ctx.fillStyle = pal.stripe;
    ctx.globalAlpha = 0.84;
    const count = 7;
    const sw = (W - 20) / count;
    for (let i = 1; i < count; i += 2) {
      ctx.fillRect(10 + i * sw, 0, sw * 0.9, H);
    }
    ctx.globalAlpha = 1;
  }

  if (pal.trim) {
    ctx.strokeStyle = pal.trim;
    ctx.lineWidth = 14;
    ctx.stroke();
  }

  // Hand-inked vertical cloth panel seams & horizontal reefing bands
  ctx.strokeStyle = 'rgba(40, 28, 20, 0.30)';
  ctx.lineWidth = 1.6;
  for (let x = 34; x < W - 24; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, 8);
    ctx.lineTo(x, H - 12);
    ctx.stroke();
  }
  for (const ry of [74, 142]) {
    ctx.beginPath();
    ctx.moveTo(10, ry);
    ctx.lineTo(W - 10, ry);
    ctx.stroke();
  }

  if (pal.emblem === 'skull') {
    ctx.fillStyle = 'rgba(238, 226, 204, 0.85)';
    ctx.beginPath();
    ctx.arc(W / 2, 108, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(W / 2 - 14, 128, 28, 15);
    ctx.fillStyle = '#261513';
    ctx.beginPath();
    ctx.arc(W / 2 - 9, 106, 6, 0, Math.PI * 2);
    ctx.arc(W / 2 + 9, 106, 6, 0, Math.PI * 2);
    ctx.fill();
  } else if (pal.emblem === 'crown' || pal.emblem === 'eagle') {
    ctx.fillStyle = 'rgba(186, 136, 44, 0.78)';
    ctx.beginPath();
    ctx.moveTo(W / 2 - 30, 128);
    ctx.lineTo(W / 2 - 22, 90);
    ctx.lineTo(W / 2 - 8, 110);
    ctx.lineTo(W / 2, 82);
    ctx.lineTo(W / 2 + 8, 110);
    ctx.lineTo(W / 2 + 22, 90);
    ctx.lineTo(W / 2 + 30, 128);
    ctx.closePath();
    ctx.fill();
  }

  if (torn) {
    const holes = [
      { x: W * 0.32, y: 96, r: 22 },
      { x: W * 0.68, y: 118, r: 27 },
      { x: W * 0.48, y: 156, r: 18 },
    ];
    for (const h of holes) {
      const sc = ctx.createRadialGradient(h.x, h.y, h.r * 0.4, h.x, h.y, h.r * 1.85);
      sc.addColorStop(0, 'rgba(24, 15, 10, 0.95)');
      sc.addColorStop(0.65, 'rgba(48, 28, 16, 0.65)');
      sc.addColorStop(1, 'rgba(48, 28, 16, 0)');
      ctx.fillStyle = sc;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r * 1.85, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'destination-out';
    for (const h of holes) {
      ctx.beginPath();
      for (let a = 0; a < 10; a++) {
        const ang = (a / 10) * Math.PI * 2;
        const rad = h.r * (0.72 + ((a * 7) % 5) * 0.11);
        const px = h.x + Math.cos(ang) * rad;
        const py = h.y + Math.sin(ang) * rad;
        if (a === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.restore();
  ctx.strokeStyle = '#231913';
  ctx.lineWidth = 4.0;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  return toSrgbTex(c, false);
}

function paintFlagTex(primary: string, accent: string): THREE.CanvasTexture {
  const W = 128;
  const H = 36;
  const [c, ctx] = makeCanvas(W, H);
  ctx.beginPath();
  ctx.moveTo(2, 4);
  ctx.lineTo(W - 4, H * 0.4);
  ctx.lineTo(W - 22, H * 0.5);
  ctx.lineTo(W - 4, H * 0.62);
  ctx.lineTo(2, H - 4);
  ctx.closePath();
  ctx.fillStyle = primary;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(0, H * 0.35, W, H * 0.3);
  ctx.restore();
  ctx.strokeStyle = '#1f1511';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  return toSrgbTex(c, false);
}

/**
 * Pre-bakes a seamless tileable 256x256 water caustic + ripple noise texture:
 * R = smooth painterly swell noise, G = lacy sea-foam cellular mask, B = crisp underwater caustic web!
 * Replaces 15-ALU per-pixel FBM loops in the ocean fragment shader with 2 ultra-fast hardware texture fetches!
 */
function paintSeamlessWaterDetailTex(): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const TAU = Math.PI * 2;

  for (let y = 0; y < S; y++) {
    const ny = y / S;
    for (let x = 0; x < S; x++) {
      const nx = x / S;

      // Perfectly periodic multi-harmonic painterly noise (R)
      const n1 =
        Math.sin(nx * TAU * 2 + Math.cos(ny * TAU * 2)) * 0.45 +
        Math.cos(ny * TAU * 3 - Math.sin(nx * TAU * 3)) * 0.35 +
        Math.sin((nx + ny) * TAU * 5) * 0.2;
      const rVal = Math.max(0, Math.min(255, Math.round((n1 * 0.5 + 0.5) * 255)));

      // Periodic lacy foam bubble mask (G)
      const f1 =
        Math.sin(nx * TAU * 7 + Math.sin(ny * TAU * 6) * 1.3) *
        Math.cos(ny * TAU * 8 - Math.cos(nx * TAU * 7) * 1.3);
      const f2 = Math.sin((nx - ny) * TAU * 11) * 0.35;
      const gVal = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, 0.55 + f1 * 0.5 + f2), 1.6) * 255)));

      // Periodic Voronoi-like underwater sun caustics (B)
      const w1 = Math.sin(nx * TAU * 3 + Math.sin(ny * TAU * 3)) * Math.cos(ny * TAU * 3 + Math.cos(nx * TAU * 3));
      const w2 = Math.sin(nx * TAU * 5 - Math.cos(ny * TAU * 4)) * Math.cos(ny * TAU * 5 + Math.sin(nx * TAU * 4));
      const caus = Math.pow(Math.max(0, 1 - Math.abs(w1 + w2) * 0.62), 4.2);
      const bVal = Math.max(0, Math.min(255, Math.round(caus * 255)));

      const idx = (y * S + x) * 4;
      d[idx] = rVal;
      d[idx + 1] = gVal;
      d[idx + 2] = bVal;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 2x2 VFX Texture Atlas (single bind for all instanced smoke, fire, water splash, and foam rings!)
 * Quadrant (0,0) Top-Left: Smoke Puff | (1,0) Top-Right: Fireball/Flash
 * Quadrant (0,1) Bottom-Left: Water Splash Plume | (1,1) Bottom-Right: Foam Wake Ring
 */
function paintVfx2x2Atlas(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(256, 256);

  // (0,0) Top-Left: Volumetric Gunsmoke Puff
  const blobs = [
    [64, 64, 42],
    [46, 58, 30],
    [82, 60, 29],
    [60, 44, 27],
    [68, 82, 26],
  ];
  for (const [bx, by, br] of blobs) {
    const g = ctx.createRadialGradient(bx - 4, by - 5, br * 0.15, bx, by, br);
    g.addColorStop(0, 'rgba(248, 244, 236, 0.92)');
    g.addColorStop(0.58, 'rgba(192, 186, 178, 0.58)');
    g.addColorStop(1, 'rgba(120, 116, 114, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  // (1,0) Top-Right: Fiery Muzzle/Explosion Flame
  const fg = ctx.createRadialGradient(192, 68, 5, 192, 64, 52);
  fg.addColorStop(0, 'rgba(255, 254, 224, 1)');
  fg.addColorStop(0.34, 'rgba(255, 186, 52, 0.95)');
  fg.addColorStop(0.7, 'rgba(232, 72, 20, 0.58)');
  fg.addColorStop(1, 'rgba(120, 20, 8, 0)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.arc(192, 64, 52, 0, Math.PI * 2);
  ctx.fill();

  // (0,1) Bottom-Left: White Water Geyser Splash Plume
  for (let i = 0; i < 11; i++) {
    const ang = (i / 11) * Math.PI * 2;
    const dist = 14 + (i % 3) * 10;
    const bx = 64 + Math.cos(ang) * dist;
    const by = 192 + Math.sin(ang) * dist;
    const r = 18 + ((i * 5) % 8);
    const sg = ctx.createRadialGradient(bx, by, 2, bx, by, r);
    sg.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    sg.addColorStop(0.62, 'rgba(210, 250, 246, 0.72)');
    sg.addColorStop(1, 'rgba(135, 226, 222, 0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // (1,1) Bottom-Right: Expanding Turquoise Foam Ring / Wake
  const wg = ctx.createRadialGradient(192, 192, 14, 192, 192, 54);
  wg.addColorStop(0, 'rgba(220, 252, 248, 0.35)');
  wg.addColorStop(0.65, 'rgba(242, 255, 252, 0.85)');
  wg.addColorStop(0.86, 'rgba(165, 238, 232, 0.45)');
  wg.addColorStop(1, 'rgba(120, 218, 212, 0)');
  ctx.fillStyle = wg;
  ctx.beginPath();
  ctx.arc(192, 192, 54, 0, Math.PI * 2);
  ctx.fill();

  return toSrgbTex(c, false);
}

function paintGlowHalo(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  g.addColorStop(0, 'rgba(255, 230, 162, 0.95)');
  g.addColorStop(0.38, 'rgba(255, 170, 66, 0.48)');
  g.addColorStop(1, 'rgba(255, 120, 20, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
  ctx.fill();
  return toSrgbTex(c, false);
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = url;
  });
}

export async function loadThreeArtRegistry(
  maxAnisotropy: number,
  onProgress?: (pct: number, label: string) => void
): Promise<ThreeArtRegistry> {
  const resp = await fetch('./assets/manifest.json');
  const manifest = (await resp.json()) as Record<string, { file: string; w: number; h: number }>;
  const keys = Object.keys(manifest);
  const sprites: Record<string, LoadedImageAsset> = {};

  let done = 0;
  await Promise.all(
    keys.map(async (k) => {
      const meta = manifest[k];
      const img = await loadImageElement(`./${meta.file}`);
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(4, maxAnisotropy);
      tex.needsUpdate = true;
      sprites[k] = { key: k, image: img, texture: tex, w: meta.w, h: meta.h };
      done++;
      if (onProgress && done % 6 === 0) {
        onProgress(15 + Math.round((done / keys.length) * 55), `Đang nạp tranh vẽ tay 2.5D (${done}/${keys.length})...`);
      }
    })
  );

  const shipIds: ShipClassId[] = [
    'pirate_brigantine',
    'pirate_galleon',
    'royal_frigate',
    'man_o_war',
    'corsair_schooner',
  ];
  const hullSides = {} as Record<ShipClassId, THREE.CanvasTexture>;
  for (const id of shipIds) {
    hullSides[id] = paintHullSideAndBottomTexture(id);
  }

  const themes: SailTheme[] = ['pirate_stripe', 'pirate_crimson', 'royal_cream', 'imperial_gold', 'corsair_lateen'];
  const sailsIntact = {} as Record<SailTheme, THREE.CanvasTexture>;
  const sailsTorn = {} as Record<SailTheme, THREE.CanvasTexture>;
  for (const t of themes) {
    sailsIntact[t] = paint3DSailCanvas(t, false);
    sailsTorn[t] = paint3DSailCanvas(t, true);
  }

  return {
    sprites,
    hullSides,
    sailsIntact,
    sailsTorn,
    flags: {
      pirate_black: paintFlagTex('#1e1a19', '#c93838'),
      pirate_crimson: paintFlagTex('#8c2327', '#e7cf9b'),
      navy_blue: paintFlagTex('#1c3f6e', '#f2e6c9'),
      imperial_gold: paintFlagTex('#9e6b20', '#f7ecd0'),
      corsair_rust: paintFlagTex('#9e4224', '#ecd7ad'),
    },
    waterDetailTex: paintSeamlessWaterDetailTex(),
    vfxAtlasTex: paintVfx2x2Atlas(),
    glowTex: paintGlowHalo(),
  };
}
