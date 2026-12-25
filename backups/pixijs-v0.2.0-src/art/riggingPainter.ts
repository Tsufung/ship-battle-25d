/**
 * ShipBattle — Hand-Inked 2.5D Rigging, Sails, Flags & VFX Atlas Generator
 * Generates high-detail sepia-ink & gouache-shaded textures once at boot into GPU textures
 * so runtime animation (billowing sails, tearing canvas, fluttering flags, smoke, splash, fire)
 * runs at a locked 60 FPS on mobile & desktop with zero geometric block placeholders.
 */

import { Texture } from 'pixi.js';
import type { SailTheme } from '../types';

export interface GeneratedRiggingTextures {
  sailsIntact: Record<SailTheme, Texture>;
  sailsTorn: Record<SailTheme, Texture>;
  flags: Record<string, Texture>;
  smokePuff: Texture;
  fireTongue: Texture;
  muzzleFlash: Texture;
  splashPlume: Texture;
  foamRing: Texture;
  wakeRibbon: Texture;
  woodSplinter: Texture;
  cannonball: Texture;
  fogCloud: Texture;
  glowHalo: Texture;
  bubble: Texture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

const THEME_PALETTES: Record<
  SailTheme,
  { base: string; shade: string; highlight: string; stripe?: string; trim?: string; emblem?: 'skull' | 'crown' | 'eagle' }
> = {
  pirate_stripe: {
    base: '#e5d7be',
    shade: '#b9a282',
    highlight: '#f5ebd8',
    stripe: '#8b2626',
  },
  pirate_crimson: {
    base: '#6e2226',
    shade: '#431216',
    highlight: '#923539',
    stripe: '#2b2321',
    emblem: 'skull',
  },
  royal_cream: {
    base: '#efe5cf',
    shade: '#c7b596',
    highlight: '#fbf5e8',
    trim: '#1e3f66',
    emblem: 'crown',
  },
  imperial_gold: {
    base: '#ead8b1',
    shade: '#b89b67',
    highlight: '#f9eed5',
    trim: '#8d5b1e',
    emblem: 'eagle',
  },
  corsair_lateen: {
    base: '#dfcba8',
    shade: '#ad926b',
    highlight: '#f2e3c6',
    stripe: '#9e472a',
  },
};

/**
 * Paints an overhead 2.5D hand-inked wooden yardarm + billowing canvas sail
 * Oriented horizontally (yard along X, sail belly billowing forward toward -Y)
 */
function paintSailTexture(theme: SailTheme, torn: boolean): Texture {
  const W = 256;
  const H = 128;
  const [canvas, ctx] = makeCanvas(W, H);
  const pal = THEME_PALETTES[theme];

  const yardY = 92;
  const leftX = 18;
  const rightX = W - 18;
  const bellyY = torn ? 26 : 18;

  ctx.save();

  // 1. Billowing Canvas Body Path
  ctx.beginPath();
  ctx.moveTo(leftX + 6, yardY - 2);
  ctx.bezierCurveTo(leftX + 26, bellyY + 4, rightX - 26, bellyY + 4, rightX - 6, yardY - 2);

  if (!torn) {
    // Trailing leech curve
    ctx.bezierCurveTo(rightX - 42, yardY - 20, leftX + 42, yardY - 20, leftX + 6, yardY - 2);
  } else {
    // Jagged ripped battle-shredded leech edge!
    const steps = 14;
    for (let i = steps; i >= 0; i--) {
      const t = i / steps;
      const x = leftX + 6 + (rightX - leftX - 12) * t;
      const jagged = (i % 2 === 0 ? -24 : -5) + Math.sin(i * 3.7) * 9;
      ctx.lineTo(x, yardY + jagged);
    }
  }
  ctx.closePath();

  // Gouache gradient fill across sail belly
  const grad = ctx.createLinearGradient(0, bellyY, 0, yardY);
  grad.addColorStop(0, pal.highlight);
  grad.addColorStop(0.55, pal.base);
  grad.addColorStop(1, pal.shade);
  ctx.fillStyle = grad;
  ctx.fill();

  // Clip inside sail canvas to paint stripes, seams, emblems & weathering
  ctx.save();
  ctx.clip();

  // Stripes if present
  if (pal.stripe) {
    ctx.fillStyle = pal.stripe;
    ctx.globalAlpha = 0.82;
    const stripeCount = 7;
    const sw = (rightX - leftX) / stripeCount;
    for (let i = 1; i < stripeCount; i += 2) {
      ctx.fillRect(leftX + i * sw, 0, sw * 0.88, H);
    }
    ctx.globalAlpha = 1;
  }

  // Border trim if naval warship
  if (pal.trim) {
    ctx.strokeStyle = pal.trim;
    ctx.lineWidth = 10;
    ctx.stroke();
  }

  // Hand-drawn vertical panel stitching seams
  ctx.strokeStyle = 'rgba(42, 30, 22, 0.28)';
  ctx.lineWidth = 1.4;
  for (let x = leftX + 24; x < rightX - 16; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, bellyY - 4);
    ctx.quadraticCurveTo(x + (x - W / 2) * 0.08, (bellyY + yardY) * 0.5, x, yardY);
    ctx.stroke();
  }

  // Subtle emblem painted onto the upper canvas curve
  if (pal.emblem === 'skull') {
    ctx.fillStyle = 'rgba(236, 223, 202, 0.78)';
    ctx.beginPath();
    ctx.arc(W / 2, 48, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(W / 2 - 6, 56, 12, 6);
    ctx.fillStyle = '#2b1917';
    ctx.beginPath();
    ctx.arc(W / 2 - 4, 47, 2.6, 0, Math.PI * 2);
    ctx.arc(W / 2 + 4, 47, 2.6, 0, Math.PI * 2);
    ctx.fill();
  } else if (pal.emblem === 'crown' || pal.emblem === 'eagle') {
    ctx.fillStyle = 'rgba(184, 134, 45, 0.72)';
    ctx.beginPath();
    ctx.moveTo(W / 2 - 13, 56);
    ctx.lineTo(W / 2 - 10, 41);
    ctx.lineTo(W / 2 - 3, 49);
    ctx.lineTo(W / 2, 38);
    ctx.lineTo(W / 2 + 3, 49);
    ctx.lineTo(W / 2 + 10, 41);
    ctx.lineTo(W / 2 + 13, 56);
    ctx.closePath();
    ctx.fill();
  }

  // Gouache ambient occlusion shadow near wooden yardarm
  const ao = ctx.createLinearGradient(0, yardY - 22, 0, yardY);
  ao.addColorStop(0, 'rgba(35,22,14,0)');
  ao.addColorStop(1, 'rgba(35,22,14,0.42)');
  ctx.fillStyle = ao;
  ctx.fillRect(0, yardY - 24, W, 28);

  // If torn: burn scorch rings & cannonball holes punched out via destination-out!
  if (torn) {
    const holes = [
      { x: W * 0.34, y: 50, r: 12 },
      { x: W * 0.67, y: 46, r: 15 },
      { x: W * 0.51, y: 63, r: 9 },
    ];
    for (const h of holes) {
      const scorch = ctx.createRadialGradient(h.x, h.y, h.r * 0.4, h.x, h.y, h.r * 1.9);
      scorch.addColorStop(0, 'rgba(24, 15, 10, 0.95)');
      scorch.addColorStop(0.65, 'rgba(48, 28, 16, 0.65)');
      scorch.addColorStop(1, 'rgba(48, 28, 16, 0)');
      ctx.fillStyle = scorch;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.r * 1.9, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'destination-out';
    for (const h of holes) {
      ctx.beginPath();
      for (let a = 0; a < 10; a++) {
        const ang = (a / 10) * Math.PI * 2;
        const rad = h.r * (0.72 + ((a * 7) % 5) * 0.11);
        const px = h.x + Math.cos(ang) * rad;
        const py = h.y + Math.sin(ang) * rad * 0.82;
        if (a === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.restore(); // end sail clip

  // Dark sepia hand-inked outline around sail
  ctx.strokeStyle = '#241a14';
  ctx.lineWidth = 2.6;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // 2. Hand-Painted Tapered Wooden Yardarm Spar + Iron Bands + Rigging Braces
  ctx.beginPath();
  ctx.moveTo(leftX - 8, yardY);
  ctx.quadraticCurveTo(W / 2, yardY - 5, rightX + 8, yardY);
  ctx.quadraticCurveTo(W / 2, yardY + 6, leftX - 8, yardY);
  ctx.closePath();
  const woodGrad = ctx.createLinearGradient(0, yardY - 5, 0, yardY + 6);
  woodGrad.addColorStop(0, '#9a6b43');
  woodGrad.addColorStop(0.5, '#6e4729');
  woodGrad.addColorStop(1, '#3f2615');
  ctx.fillStyle = woodGrad;
  ctx.fill();
  ctx.strokeStyle = '#1f1510';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Rope lashings along yardarm
  ctx.strokeStyle = '#cbb38a';
  ctx.lineWidth = 1.8;
  for (let x = leftX + 12; x <= rightX - 12; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, yardY - 4);
    ctx.lineTo(x + 2, yardY + 4);
    ctx.stroke();
  }

  // Mast cap ring in center
  ctx.fillStyle = '#4e321d';
  ctx.strokeStyle = '#1c120d';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(W / 2, yardY + 3, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
  return Texture.from(canvas);
}

function paintFlagTexture(primary: string, accent: string): Texture {
  const W = 96;
  const H = 28;
  const [c, ctx] = makeCanvas(W, H);

  ctx.beginPath();
  ctx.moveTo(2, 4);
  ctx.lineTo(W - 4, H * 0.42);
  ctx.lineTo(W - 18, H * 0.5);
  ctx.lineTo(W - 4, H * 0.62);
  ctx.lineTo(2, H - 4);
  ctx.closePath();

  ctx.fillStyle = primary;
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(0, H * 0.36, W, H * 0.28);
  ctx.restore();

  ctx.strokeStyle = '#201612';
  ctx.lineWidth = 2;
  ctx.stroke();

  return Texture.from(c);
}

function paintSmokePuff(): Texture {
  const [c, ctx] = makeCanvas(128, 128);
  const blobs = [
    { x: 64, y: 64, r: 38 },
    { x: 46, y: 58, r: 28 },
    { x: 82, y: 60, r: 27 },
    { x: 60, y: 44, r: 25 },
    { x: 68, y: 80, r: 24 },
  ];
  for (const b of blobs) {
    const g = ctx.createRadialGradient(b.x - 5, b.y - 6, b.r * 0.15, b.x, b.y, b.r);
    g.addColorStop(0, 'rgba(245, 240, 232, 0.88)');
    g.addColorStop(0.55, 'rgba(188, 180, 172, 0.58)');
    g.addColorStop(1, 'rgba(110, 106, 104, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

function paintFireTongue(): Texture {
  const [c, ctx] = makeCanvas(96, 96);
  const g = ctx.createRadialGradient(48, 54, 4, 48, 48, 40);
  g.addColorStop(0, 'rgba(255, 252, 210, 1)');
  g.addColorStop(0.32, 'rgba(255, 182, 48, 0.92)');
  g.addColorStop(0.68, 'rgba(228, 68, 18, 0.58)');
  g.addColorStop(1, 'rgba(120, 20, 8, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(48, 10);
  ctx.bezierCurveTo(76, 30, 84, 68, 48, 86);
  ctx.bezierCurveTo(12, 68, 20, 30, 48, 10);
  ctx.fill();
  return Texture.from(c);
}

function paintMuzzleFlash(): Texture {
  const [c, ctx] = makeCanvas(128, 96);
  const g = ctx.createRadialGradient(24, 48, 3, 44, 48, 68);
  g.addColorStop(0, 'rgba(255, 255, 235, 1)');
  g.addColorStop(0.28, 'rgba(255, 198, 70, 0.95)');
  g.addColorStop(0.65, 'rgba(240, 92, 24, 0.5)');
  g.addColorStop(1, 'rgba(180, 40, 10, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(8, 48);
  ctx.lineTo(116, 16);
  ctx.lineTo(92, 48);
  ctx.lineTo(120, 80);
  ctx.closePath();
  ctx.fill();
  return Texture.from(c);
}

function paintSplashPlume(): Texture {
  const [c, ctx] = makeCanvas(128, 128);
  // Hand-painted white & aqua-foam water geyser burst
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2;
    const dist = 16 + (i % 3) * 11;
    const bx = 64 + Math.cos(ang) * dist;
    const by = 64 + Math.sin(ang) * dist;
    const r = 18 + ((i * 5) % 9);
    const g = ctx.createRadialGradient(bx, by, 2, bx, by, r);
    g.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
    g.addColorStop(0.6, 'rgba(205, 248, 245, 0.72)');
    g.addColorStop(1, 'rgba(130, 224, 220, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

function paintFoamRing(): Texture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.strokeStyle = 'rgba(235, 255, 252, 0.85)';
  ctx.lineWidth = 5;
  ctx.setLineDash([16, 7, 9, 6]);
  ctx.beginPath();
  ctx.arc(64, 64, 48, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(175, 242, 236, 0.45)';
  ctx.lineWidth = 9;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(64, 64, 44, 0, Math.PI * 2);
  ctx.stroke();
  return Texture.from(c);
}

function paintWakeRibbon(): Texture {
  const [c, ctx] = makeCanvas(96, 96);
  const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 42);
  g.addColorStop(0, 'rgba(240, 255, 252, 0.65)');
  g.addColorStop(0.5, 'rgba(168, 238, 230, 0.34)');
  g.addColorStop(1, 'rgba(120, 218, 212, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(48, 48, 42, 0, Math.PI * 2);
  ctx.fill();
  return Texture.from(c);
}

function paintWoodSplinter(): Texture {
  const [c, ctx] = makeCanvas(48, 20);
  ctx.fillStyle = '#7d502d';
  ctx.strokeStyle = '#23160e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(3, 10);
  ctx.lineTo(18, 4);
  ctx.lineTo(45, 8);
  ctx.lineTo(38, 13);
  ctx.lineTo(44, 16);
  ctx.lineTo(12, 15);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  return Texture.from(c);
}

function paintCannonball(): Texture {
  const [c, ctx] = makeCanvas(32, 32);
  const g = ctx.createRadialGradient(12, 11, 2, 16, 16, 11);
  g.addColorStop(0, '#6e7278');
  g.addColorStop(0.55, '#2b2e33');
  g.addColorStop(1, '#121316');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(16, 16, 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#090a0c';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  return Texture.from(c);
}

function paintFogCloud(): Texture {
  const [c, ctx] = makeCanvas(256, 160);
  const puffs = [
    { x: 128, y: 82, rx: 95, ry: 52 },
    { x: 82, y: 76, rx: 68, ry: 42 },
    { x: 174, y: 86, rx: 72, ry: 44 },
  ];
  for (const p of puffs) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(1, p.ry / p.rx);
    const g = ctx.createRadialGradient(0, 0, 6, 0, 0, p.rx);
    g.addColorStop(0, 'rgba(236, 246, 248, 0.42)');
    g.addColorStop(0.55, 'rgba(212, 230, 235, 0.22)');
    g.addColorStop(1, 'rgba(195, 218, 226, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, p.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  return Texture.from(c);
}

function paintGlowHalo(): Texture {
  const [c, ctx] = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 60);
  g.addColorStop(0, 'rgba(255, 226, 150, 0.95)');
  g.addColorStop(0.35, 'rgba(255, 166, 62, 0.48)');
  g.addColorStop(1, 'rgba(255, 120, 20, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
  ctx.fill();
  return Texture.from(c);
}

function paintBubble(): Texture {
  const [c, ctx] = makeCanvas(24, 24);
  ctx.strokeStyle = 'rgba(230, 255, 252, 0.85)';
  ctx.fillStyle = 'rgba(190, 248, 244, 0.28)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(12, 12, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(9.5, 9.5, 2, 0, Math.PI * 2);
  ctx.fill();
  return Texture.from(c);
}

export function buildRiggingAndVfxTextures(): GeneratedRiggingTextures {
  const themes: SailTheme[] = ['pirate_stripe', 'pirate_crimson', 'royal_cream', 'imperial_gold', 'corsair_lateen'];
  const sailsIntact = {} as Record<SailTheme, Texture>;
  const sailsTorn = {} as Record<SailTheme, Texture>;

  for (const t of themes) {
    sailsIntact[t] = paintSailTexture(t, false);
    sailsTorn[t] = paintSailTexture(t, true);
  }

  return {
    sailsIntact,
    sailsTorn,
    flags: {
      pirate_black: paintFlagTexture('#1e1a19', '#c93838'),
      pirate_crimson: paintFlagTexture('#8c2327', '#e7cf9b'),
      navy_blue: paintFlagTexture('#1c3f6e', '#f2e6c9'),
      imperial_gold: paintFlagTexture('#9e6b20', '#f7ecd0'),
      corsair_rust: paintFlagTexture('#9e4224', '#ecd7ad'),
    },
    smokePuff: paintSmokePuff(),
    fireTongue: paintFireTongue(),
    muzzleFlash: paintMuzzleFlash(),
    splashPlume: paintSplashPlume(),
    foamRing: paintFoamRing(),
    wakeRibbon: paintWakeRibbon(),
    woodSplinter: paintWoodSplinter(),
    cannonball: paintCannonball(),
    fogCloud: paintFogCloud(),
    glowHalo: paintGlowHalo(),
    bubble: paintBubble(),
  };
}
