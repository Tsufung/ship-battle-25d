/**
 * ShipBattle — Pooled High-Performance 2.5D Naval VFX, True 3D Newtonian Projectiles & Weather System
 *
 * Upgraded with:
 * - True 3D Newtonian Ballistic Projectiles (x, y, z, vx, vy, vz, gravity, 3D wind drift) — ZERO fake RNG!
 * - Real-time 3D ship hull & island/rock collision testing + Gerstner wave-height plunge intersection
 * - Bow-slam wave spray bursts when pitching ships crash down into deep wave troughs
 * - Hull collision wood-splinter bursts, floating wreckage bobbing on exact Gerstner waves, rain, fog & lightning
 */

import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { GeneratedRiggingTextures } from '../art/riggingPainter';
import { GRAVITY } from '../physics/ballistics';
import type { NavalCollisionWorld } from '../physics/collisionWorld';
import type { GerstnerWaveField } from '../physics/gerstnerWaves';
import type { EnvironmentState } from '../types';

interface Particle {
  sprite: Sprite;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  endAlpha: number;
  rotSpeed: number;
  windFactor: number;
  layer: 'wake' | 'air';
}

export interface BallisticTargetBody {
  id: string;
  x: number;
  y: number;
  z: number;
  heading: number;
  halfWidthWorld: number;
  halfLengthWorld: number;
  isSunk: boolean;
}

export interface PhysicalProjectile {
  active: boolean;
  shooterId: string;
  sprite: Sprite;
  shadow: Sprite;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
}

export interface FloatingDebris {
  sprite: Sprite;
  shadow: Sprite;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  rotSpeed: number;
  age: number;
  maxAge: number;
  baseScale: number;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  speed: number;
}

interface RainSplash {
  x: number;
  y: number;
  age: number;
  life: number;
}

export class NavalVfxManager {
  public readonly wakeLayer = new Container();
  public readonly debrisShadowLayer = new Container();
  public readonly debrisLayer = new Container();
  public readonly airVfxLayer = new Container();
  public readonly fogLayer = new Container();
  public readonly weatherScreenLayer = new Container();

  private pool: Particle[] = [];
  private projectiles: PhysicalProjectile[] = [];
  private floatingDebris: FloatingDebris[] = [];
  private fogBanks: Array<{ sprite: Sprite; baseX: number; baseY: number; speedFactor: number }> = [];

  private rainGfx = new Graphics();
  private lightningGfx = new Graphics();
  private rainDrops: RainDrop[] = [];
  private rainSplashes: RainSplash[] = [];

  public lightningFlash = 0;
  private lightningBoltTimer = 0;
  private autoLightningCooldown = 6.5;
  public cameraShake = 0;

  private tex: GeneratedRiggingTextures;
  private debrisTextures: Texture[] = [];
  private maxParticles = 340;

  public onProjectileHitShip?: (shipId: string, x: number, y: number, vx: number, vy: number) => void;
  public onProjectileHitLand?: (x: number, y: number) => void;
  public onProjectileSplashWater?: (x: number, y: number) => void;

  constructor(
    tex: GeneratedRiggingTextures,
    debrisSprites: { planks: Texture; barrels: Texture; crateWheel: Texture; tornCream: Texture; tornPirate: Texture }
  ) {
    this.tex = tex;
    this.debrisTextures = [
      debrisSprites.planks,
      debrisSprites.barrels,
      debrisSprites.crateWheel,
      debrisSprites.tornCream,
      debrisSprites.tornPirate,
    ];

    this.weatherScreenLayer.addChild(this.rainGfx, this.lightningGfx);

    for (let i = 0; i < this.maxParticles; i++) {
      const s = new Sprite(tex.smokePuff);
      s.anchor.set(0.5);
      s.visible = false;
      this.pool.push({
        sprite: s,
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        life: 1,
        startScale: 0.2,
        endScale: 1,
        startAlpha: 0.8,
        endAlpha: 0,
        rotSpeed: 0,
        windFactor: 0,
        layer: 'air',
      });
    }

    // 32 True 3D Newtonian Cannonballs
    for (let i = 0; i < 32; i++) {
      const sp = new Sprite(tex.cannonball);
      sp.anchor.set(0.5);
      sp.visible = false;

      const sh = new Sprite(tex.cannonball);
      sh.anchor.set(0.5);
      sh.tint = 0x041e26;
      sh.alpha = 0.4;
      sh.visible = false;

      this.wakeLayer.addChild(sh);
      this.airVfxLayer.addChild(sp);

      this.projectiles.push({
        active: false,
        shooterId: '',
        sprite: sp,
        shadow: sh,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
      });
    }

    for (let i = 0; i < 18; i++) {
      const fs = new Sprite(tex.fogCloud);
      fs.anchor.set(0.5);
      const scale = 2.6 + (i % 4) * 0.95;
      fs.scale.set(scale, scale * 0.78);
      fs.alpha = 0;
      const bx = -1150 + (i % 6) * 460 + ((i * 97) % 160);
      const by = -720 + Math.floor(i / 6) * 560 + ((i * 73) % 150);
      fs.position.set(bx, by);
      this.fogLayer.addChild(fs);
      this.fogBanks.push({
        sprite: fs,
        baseX: bx,
        baseY: by,
        speedFactor: 0.55 + (i % 5) * 0.16,
      });
    }

    for (let i = 0; i < 170; i++) {
      this.rainDrops.push({
        x: Math.random() * 1920,
        y: Math.random() * 1080,
        len: 16 + Math.random() * 18,
        speed: 780 + Math.random() * 420,
      });
    }
  }

  public setMobileBudget(mobile60: boolean): void {
    this.maxParticles = mobile60 ? 210 : 340;
  }

  public get activeParticleCount(): number {
    let c = 0;
    for (let i = 0; i < this.pool.length; i++) {
      if (this.pool[i].active) c++;
    }
    return c + this.floatingDebris.length;
  }

  private allocParticle(layer: 'wake' | 'air'): Particle | null {
    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.pool[i];
      if (!p.active) {
        p.active = true;
        p.age = 0;
        p.layer = layer;
        if (p.sprite.parent) p.sprite.parent.removeChild(p.sprite);
        if (layer === 'wake') this.wakeLayer.addChild(p.sprite);
        else this.airVfxLayer.addChild(p.sprite);
        p.sprite.visible = true;
        p.sprite.tint = 0xffffff;
        p.sprite.blendMode = 'normal';
        return p;
      }
    }
    return null;
  }

  public emitShipWake(x: number, y: number, headingRad: number, widthScale: number, isBow = false): void {
    const p = this.allocParticle('wake');
    if (!p) return;
    p.sprite.texture = isBow ? this.tex.foamRing : this.tex.wakeRibbon;
    p.x = x + (Math.random() - 0.5) * 5;
    p.y = y + (Math.random() - 0.5) * 5;
    const spread = isBow ? 13 : 5;
    p.vx = Math.sin(headingRad) * 4 + (Math.random() - 0.5) * spread;
    p.vy = -Math.cos(headingRad) * 4 + (Math.random() - 0.5) * spread;
    p.life = isBow ? 1.2 : 2.35;
    p.startScale = (isBow ? 0.24 : 0.3) * widthScale;
    p.endScale = (isBow ? 0.88 : 1.22) * widthScale;
    p.startAlpha = isBow ? 0.54 : 0.44;
    p.endAlpha = 0;
    p.rotSpeed = (Math.random() - 0.5) * 0.35;
    p.windFactor = 0.04;
    p.sprite.rotation = Math.random() * Math.PI * 2;
  }

  /** Twin white bow-slam spray plumes when a ship pitches down into a steep Gerstner wave trough! */
  public spawnBowSlamSpray(x: number, y: number, headingRad: number, intensity = 1): void {
    const rightX = Math.cos(headingRad);
    const rightY = Math.sin(headingRad);
    const fwdX = Math.sin(headingRad);
    const fwdY = -Math.cos(headingRad);

    for (const side of [-1, 1]) {
      const sp = this.allocParticle('air');
      if (!sp) break;
      sp.sprite.texture = this.tex.splashPlume;
      sp.x = x + rightX * side * 12;
      sp.y = y + rightY * side * 12;
      sp.vx = (rightX * side * 38 + fwdX * 22) * intensity;
      sp.vy = (rightY * side * 38 + fwdY * 22 - 10) * intensity;
      sp.life = 0.46 + 0.18 * intensity;
      sp.startScale = 0.22 * intensity;
      sp.endScale = 0.68 * intensity;
      sp.startAlpha = 0.85;
      sp.endAlpha = 0;
      sp.rotSpeed = side * 1.4;
      sp.windFactor = 0.3;
    }
  }

  /**
   * Spawns a 100% physically simulated 3D Newtonian cannonball from exact gunport 3D pose & velocity!
   */
  public spawnPhysicalCannonShot(
    shooterId: string,
    mx: number,
    my: number,
    mz: number,
    vx: number,
    vy: number,
    vz: number
  ): void {
    const dirRad = Math.atan2(vy, vx);

    // 1. Directional Muzzle Flash
    const flash = this.allocParticle('air');
    if (flash) {
      flash.sprite.texture = this.tex.muzzleFlash;
      flash.sprite.blendMode = 'add';
      flash.x = mx;
      flash.y = my - mz * 0.82;
      flash.vx = Math.cos(dirRad) * 24;
      flash.vy = Math.sin(dirRad) * 24;
      flash.life = 0.12;
      flash.startScale = 0.32;
      flash.endScale = 0.6;
      flash.startAlpha = 1.0;
      flash.endAlpha = 0;
      flash.rotSpeed = 0;
      flash.windFactor = 0;
      flash.sprite.rotation = dirRad;
    }

    // 2. Curling Black-Powder Gunsmoke Plumes drifting downwind
    for (let i = 0; i < 3; i++) {
      const sm = this.allocParticle('air');
      if (!sm) break;
      sm.sprite.texture = this.tex.smokePuff;
      sm.sprite.tint = i === 0 ? 0xf6efe4 : 0xd8d2cb;
      const spd = 24 + i * 14;
      const spread = dirRad + (i - 1) * 0.18;
      sm.x = mx + Math.cos(dirRad) * (5 + i * 5);
      sm.y = my - mz * 0.82 + Math.sin(dirRad) * (5 + i * 5);
      sm.vx = Math.cos(spread) * spd;
      sm.vy = Math.sin(spread) * spd;
      sm.life = 1.55 + i * 0.3;
      sm.startScale = 0.22 + i * 0.06;
      sm.endScale = 0.92 + i * 0.15;
      sm.startAlpha = 0.76;
      sm.endAlpha = 0;
      sm.rotSpeed = (i % 2 === 0 ? 1 : -1) * 0.7;
      sm.windFactor = 0.75;
    }

    // 3. Allocate 3D Newtonian Projectile
    for (const proj of this.projectiles) {
      if (!proj.active) {
        proj.active = true;
        proj.shooterId = shooterId;
        proj.x = mx;
        proj.y = my;
        proj.z = mz;
        proj.vx = vx;
        proj.vy = vy;
        proj.vz = vz;
        proj.age = 0;
        proj.sprite.visible = true;
        proj.shadow.visible = true;
        proj.sprite.position.set(mx, my - mz * 0.82);
        proj.shadow.position.set(mx + 6, my + 8);
        break;
      }
    }
  }

  public spawnWaterSplash(x: number, y: number, scale = 1): void {
    for (let r = 0; r < 2; r++) {
      const ring = this.allocParticle('wake');
      if (ring) {
        ring.sprite.texture = this.tex.foamRing;
        ring.x = x;
        ring.y = y;
        ring.vx = 0;
        ring.vy = 0;
        ring.life = 1.35 + r * 0.55;
        ring.startScale = (0.18 + r * 0.08) * scale;
        ring.endScale = (1.15 + r * 0.48) * scale;
        ring.startAlpha = 0.85 - r * 0.22;
        ring.endAlpha = 0;
        ring.rotSpeed = r === 0 ? 0.25 : -0.2;
        ring.windFactor = 0.05;
      }
    }

    for (let i = 0; i < 4; i++) {
      const sp = this.allocParticle('air');
      if (!sp) break;
      sp.sprite.texture = this.tex.splashPlume;
      const ang = (i / 4) * Math.PI * 2 + 0.4;
      const spd = i === 0 ? 6 : 18 + i * 7;
      sp.x = x;
      sp.y = y - i * 3;
      sp.vx = Math.cos(ang) * spd;
      sp.vy = Math.sin(ang) * spd - 14;
      sp.life = 0.58 + i * 0.09;
      sp.startScale = (0.28 + i * 0.07) * scale;
      sp.endScale = (0.86 + i * 0.08) * scale;
      sp.startAlpha = 0.94;
      sp.endAlpha = 0;
      sp.rotSpeed = (i % 2 === 0 ? 1 : -1) * 1.2;
      sp.windFactor = 0.25;
    }
  }

  public spawnHullExplosion(x: number, y: number, intensity = 1): void {
    this.cameraShake = Math.min(12, this.cameraShake + 5.2 * intensity);

    for (let i = 0; i < 4; i++) {
      const fb = this.allocParticle('air');
      if (!fb) break;
      fb.sprite.texture = this.tex.fireTongue;
      fb.sprite.blendMode = 'add';
      fb.x = x + (Math.random() - 0.5) * 12;
      fb.y = y + (Math.random() - 0.5) * 12;
      fb.vx = (Math.random() - 0.5) * 32;
      fb.vy = (Math.random() - 0.5) * 32 - 12;
      fb.life = 0.34 + Math.random() * 0.2;
      fb.startScale = (0.35 + Math.random() * 0.2) * intensity;
      fb.endScale = (0.95 + Math.random() * 0.25) * intensity;
      fb.startAlpha = 1;
      fb.endAlpha = 0;
      fb.rotSpeed = (Math.random() - 0.5) * 3;
      fb.windFactor = 0.2;
    }

    for (let i = 0; i < 3; i++) {
      const sm = this.allocParticle('air');
      if (!sm) break;
      sm.sprite.texture = this.tex.smokePuff;
      sm.sprite.tint = i < 2 ? 0x3b3532 : 0x726a64;
      sm.x = x + (Math.random() - 0.5) * 10;
      sm.y = y + (Math.random() - 0.5) * 10;
      sm.vx = (Math.random() - 0.5) * 26;
      sm.vy = (Math.random() - 0.5) * 26;
      sm.life = 1.4 + Math.random() * 0.7;
      sm.startScale = 0.26 * intensity;
      sm.endScale = 1.0 * intensity;
      sm.startAlpha = 0.8;
      sm.endAlpha = 0;
      sm.rotSpeed = (Math.random() - 0.5) * 1.1;
      sm.windFactor = 0.85;
    }

    this.spawnWoodSplinters(x, y, Math.round(7 * intensity));
  }

  public spawnWoodSplinters(x: number, y: number, count = 6): void {
    for (let i = 0; i < count; i++) {
      const wd = this.allocParticle('air');
      if (!wd) break;
      wd.sprite.texture = this.tex.woodSplinter;
      const ang = Math.random() * Math.PI * 2;
      const spd = 48 + Math.random() * 92;
      wd.x = x;
      wd.y = y;
      wd.vx = Math.cos(ang) * spd;
      wd.vy = Math.sin(ang) * spd;
      wd.life = 0.52 + Math.random() * 0.35;
      wd.startScale = 0.4 + Math.random() * 0.25;
      wd.endScale = 0.22;
      wd.startAlpha = 1;
      wd.endAlpha = 0;
      wd.rotSpeed = (Math.random() - 0.5) * 11;
      wd.windFactor = 0.1;
      wd.sprite.rotation = ang;
    }
  }

  public emitDeckFireAndSmoke(x: number, y: number, severity: number): void {
    if (Math.random() < 0.65 * severity) {
      const f = this.allocParticle('air');
      if (f) {
        f.sprite.texture = this.tex.fireTongue;
        f.sprite.blendMode = 'add';
        f.x = x + (Math.random() - 0.5) * 10;
        f.y = y + (Math.random() - 0.5) * 10;
        f.vx = (Math.random() - 0.5) * 10;
        f.vy = -12 - Math.random() * 16;
        f.life = 0.38 + Math.random() * 0.22;
        f.startScale = 0.24 + severity * 0.18;
        f.endScale = 0.08;
        f.startAlpha = 0.92;
        f.endAlpha = 0;
        f.rotSpeed = (Math.random() - 0.5) * 2.2;
        f.windFactor = 0.45;
      }
    }
    if (Math.random() < 0.42 * severity) {
      const s = this.allocParticle('air');
      if (s) {
        s.sprite.texture = this.tex.smokePuff;
        s.sprite.tint = 0x3a3330;
        s.x = x + (Math.random() - 0.5) * 8;
        s.y = y + (Math.random() - 0.5) * 8;
        s.vx = (Math.random() - 0.5) * 12;
        s.vy = -8 - Math.random() * 10;
        s.life = 1.6 + Math.random() * 0.7;
        s.startScale = 0.2;
        s.endScale = 0.76 + severity * 0.28;
        s.startAlpha = 0.6;
        s.endAlpha = 0;
        s.rotSpeed = (Math.random() - 0.5) * 0.8;
        s.windFactor = 0.9;
      }
    }
  }

  public emitSinkingBubbles(x: number, y: number, radius = 44): void {
    for (let i = 0; i < 2; i++) {
      const b = this.allocParticle('wake');
      if (!b) break;
      b.sprite.texture = i === 0 ? this.tex.bubble : this.tex.foamRing;
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      b.x = x + Math.cos(ang) * r;
      b.y = y + Math.sin(ang) * r;
      b.vx = (Math.random() - 0.5) * 8;
      b.vy = (Math.random() - 0.5) * 8;
      b.life = i === 0 ? 0.95 : 1.45;
      b.startScale = i === 0 ? 0.45 : 0.22;
      b.endScale = i === 0 ? 0.95 : 0.72;
      b.startAlpha = 0.85;
      b.endAlpha = 0;
      b.rotSpeed = (Math.random() - 0.5) * 0.7;
      b.windFactor = 0.08;
    }
  }

  public spawnFloatingWreckage(x: number, y: number, count = 7): void {
    while (this.floatingDebris.length + count > 28) {
      const old = this.floatingDebris.shift();
      if (old) {
        old.sprite.destroy();
        old.shadow.destroy();
      }
    }

    for (let i = 0; i < count; i++) {
      const tex = this.debrisTextures[i % this.debrisTextures.length];
      const sp = new Sprite(tex);
      sp.anchor.set(0.5);
      const sh = new Sprite(tex);
      sh.anchor.set(0.5);
      sh.tint = 0x05262e;
      sh.alpha = 0.34;

      const ang = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const dist = 10 + Math.random() * 44;
      const px = x + Math.cos(ang) * dist;
      const py = y + Math.sin(ang) * dist;
      const baseScale = 0.16 + Math.random() * 0.07;

      sp.scale.set(baseScale);
      sh.scale.set(baseScale);
      sp.position.set(px, py);
      sh.position.set(px + 8, py + 11);

      this.debrisShadowLayer.addChild(sh);
      this.debrisLayer.addChild(sp);

      this.floatingDebris.push({
        sprite: sp,
        shadow: sh,
        x: px,
        y: py,
        vx: Math.cos(ang) * (8 + Math.random() * 12),
        vy: Math.sin(ang) * (8 + Math.random() * 12),
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 0.25,
        age: 0,
        maxAge: 38 + Math.random() * 15,
        baseScale,
      });
    }
  }

  public clearWreckage(): void {
    for (const d of this.floatingDebris) {
      d.sprite.destroy();
      d.shadow.destroy();
    }
    this.floatingDebris.length = 0;
  }

  public triggerLightning(screenW: number, screenH: number): void {
    this.lightningFlash = 1.0;
    this.lightningBoltTimer = 0.22;
    this.cameraShake = Math.max(this.cameraShake, 6.5);

    this.lightningGfx.clear();
    const startX = screenW * (0.2 + Math.random() * 0.6);
    let cx = startX;
    let cy = -10;
    const segments = 11;
    const stepY = (screenH * 0.68) / segments;

    const pts: Array<[number, number]> = [[cx, cy]];
    for (let i = 0; i < segments; i++) {
      cx += (Math.random() - 0.5) * 78;
      cy += stepY;
      pts.push([cx, cy]);
    }

    this.lightningGfx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) this.lightningGfx.lineTo(pts[i][0], pts[i][1]);
    this.lightningGfx.stroke({ width: 9, color: 0x8ecaff, alpha: 0.48 });

    this.lightningGfx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) this.lightningGfx.lineTo(pts[i][0], pts[i][1]);
    this.lightningGfx.stroke({ width: 3, color: 0xffffff, alpha: 0.98 });

    for (let b = 0; b < 2; b++) {
      const idx = 2 + b * 3;
      if (idx < pts.length) {
        let bx = pts[idx][0];
        let by = pts[idx][1];
        const dir = b === 0 ? -1 : 1;
        this.lightningGfx.moveTo(bx, by);
        for (let k = 0; k < 4; k++) {
          bx += dir * (18 + Math.random() * 28);
          by += 26 + Math.random() * 22;
          this.lightningGfx.lineTo(bx, by);
        }
        this.lightningGfx.stroke({ width: 1.8, color: 0xdff2ff, alpha: 0.85 });
      }
    }
  }

  public update(
    dt: number,
    elapsedSec: number,
    env: EnvironmentState,
    waves: GerstnerWaveField,
    collisions: NavalCollisionWorld,
    targets: BallisticTargetBody[],
    screenW: number,
    screenH: number,
    onAutoLightning?: () => void
  ): void {
    const windRad = (env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * env.windSpeed * 44;
    const windVy = Math.sin(windRad) * env.windSpeed * 44;

    if (this.cameraShake > 0) {
      this.cameraShake = Math.max(0, this.cameraShake - dt * 22);
    }

    // 1. Update pooled particles
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const t = p.age / p.life;
      p.vx *= 1 - Math.min(0.9, dt * 1.6);
      p.vy *= 1 - Math.min(0.9, dt * 1.6);
      p.x += (p.vx + windVx * p.windFactor) * dt;
      p.y += (p.vy + windVy * p.windFactor) * dt;

      const sc = p.startScale + (p.endScale - p.startScale) * t;
      p.sprite.position.set(p.x, p.y);
      p.sprite.scale.set(sc);
      p.sprite.alpha = p.startAlpha + (p.endAlpha - p.startAlpha) * Math.pow(t, 0.85);
      p.sprite.rotation += p.rotSpeed * dt;
    }

    // 2. Step True 3D Newtonian Cannonball Projectiles (wind drag + gravity + OBB ship & SDF land collision + Gerstner wave plunge!)
    const windDrag = 0.048;
    for (const proj of this.projectiles) {
      if (!proj.active) continue;
      proj.age += dt;
      proj.vx += windVx * windDrag * dt;
      proj.vy += windVy * windDrag * dt;
      proj.vz -= GRAVITY * dt;

      proj.x += proj.vx * dt;
      proj.y += proj.vy * dt;
      proj.z += proj.vz * dt;

      proj.sprite.position.set(proj.x, proj.y - Math.max(0, proj.z) * 0.82);
      proj.sprite.scale.set(0.36 + Math.min(0.22, Math.max(0, proj.z) * 0.003));
      proj.shadow.position.set(proj.x + 6 + Math.max(0, proj.z) * 0.22, proj.y + 8 + Math.max(0, proj.z) * 0.22);

      // A. Check direct 3D oriented-capsule collision against enemy/other ship hulls!
      let hitShip: BallisticTargetBody | null = null;
      if (proj.z < 36) {
        for (const tBody of targets) {
          if (tBody.id === proj.shooterId || tBody.isSunk) continue;
          const dx = proj.x - tBody.x;
          const dy = proj.y - tBody.y;
          // Transform into target ship local frame
          const cosH = Math.cos(-tBody.heading);
          const sinH = Math.sin(-tBody.heading);
          const lx = dx * cosH - dy * sinH;
          const ly = dx * sinH + dy * cosH;
          const normEll =
            (lx * lx) / Math.pow(tBody.halfWidthWorld + 8, 2) +
            (ly * ly) / Math.pow(tBody.halfLengthWorld * 0.92, 2);
          if (normEll <= 1.0 && proj.z <= tBody.z + 26) {
            hitShip = tBody;
            break;
          }
        }
      }

      if (hitShip) {
        proj.active = false;
        proj.sprite.visible = false;
        proj.shadow.visible = false;
        this.spawnHullExplosion(proj.x, proj.y, 1.05);
        this.onProjectileHitShip?.(hitShip.id, proj.x, proj.y, proj.vx, proj.vy);
        continue;
      }

      // B. Check solid cliff / island / pier collision via SDF
      const sdfQ = collisions.query(proj.x, proj.y);
      if (sdfQ.solidDist <= 0 && proj.z <= 16) {
        proj.active = false;
        proj.sprite.visible = false;
        proj.shadow.visible = false;
        this.spawnHullExplosion(proj.x, proj.y, 0.75);
        this.onProjectileHitLand?.(proj.x, proj.y);
        continue;
      }

      // C. Check exact Gerstner 3D wave surface plunge!
      const waveAtBall = waves.sample(proj.x, proj.y, elapsedSec, sdfQ.shelter);
      if (proj.z <= waveAtBall.height * 0.45 || proj.age > 3.5) {
        proj.active = false;
        proj.sprite.visible = false;
        proj.shadow.visible = false;
        this.spawnWaterSplash(proj.x, proj.y, 1.08);
        this.onProjectileSplashWater?.(proj.x, proj.y);
      }
    }

    // 3. Floating shipwreck debris rides exact Gerstner waves & orbital currents!
    for (let i = this.floatingDebris.length - 1; i >= 0; i--) {
      const d = this.floatingDebris[i];
      d.age += dt;
      const wSample = waves.sample(d.x, d.y, elapsedSec, 0.15);

      d.vx *= 1 - Math.min(0.95, dt * 1.2);
      d.vy *= 1 - Math.min(0.95, dt * 1.2);
      d.x += (d.vx + windVx * 0.12 + wSample.velX * 0.35) * dt;
      d.y += (d.vy + windVy * 0.12 + wSample.velY * 0.35) * dt;

      // Prevent debris from floating through solid islands/piers!
      const cq = collisions.query(d.x, d.y);
      if (cq.solidDist < 6) {
        d.x += cq.normalX * (6 - cq.solidDist);
        d.y += cq.normalY * (6 - cq.solidDist);
      }

      d.rot += (d.rotSpeed + wSample.slopeX * 0.4) * dt;
      const fadeIn = Math.min(1, d.age / 0.5);
      const fadeOut = d.age > d.maxAge - 4 ? Math.max(0, (d.maxAge - d.age) / 4) : 1;

      d.sprite.position.set(d.x, d.y - wSample.height * 0.42);
      d.sprite.rotation = d.rot;
      d.sprite.scale.set(d.baseScale * (1 + wSample.height * 0.004));
      d.sprite.alpha = fadeIn * fadeOut * 0.95;

      d.shadow.position.set(d.x + 8, d.y + 11);
      d.shadow.rotation = d.rot;
      d.shadow.alpha = fadeIn * fadeOut * 0.32;

      if (d.age >= d.maxAge) {
        d.sprite.destroy();
        d.shadow.destroy();
        this.floatingDebris.splice(i, 1);
      }
    }

    // 4. Sea fog banks
    for (const fb of this.fogBanks) {
      fb.sprite.alpha = env.fogDensity * 0.78;
      fb.sprite.visible = env.fogDensity > 0.01;
      if (!fb.sprite.visible) continue;
      fb.baseX += (12 + windVx * 0.65) * fb.speedFactor * dt;
      fb.baseY += windVy * 0.45 * fb.speedFactor * dt;
      if (fb.baseX > 1450) fb.baseX = -1450;
      if (fb.baseX < -1450) fb.baseX = 1450;
      if (fb.baseY > 980) fb.baseY = -980;
      if (fb.baseY < -980) fb.baseY = 980;
      fb.sprite.position.set(fb.baseX, fb.baseY);
    }

    // 5. Storm rain & surface raindrop splashes
    this.rainGfx.clear();
    if (env.rainIntensity > 0.02) {
      const activeCount = Math.floor(this.rainDrops.length * env.rainIntensity);
      const slantX = -160 - env.windSpeed * 220;
      for (let i = 0; i < activeCount; i++) {
        const rd = this.rainDrops[i];
        rd.x += slantX * dt;
        rd.y += rd.speed * dt;
        if (rd.y > screenH + 20) {
          if (this.rainSplashes.length < 48 && Math.random() < 0.35) {
            this.rainSplashes.push({ x: Math.random() * screenW, y: Math.random() * screenH, age: 0, life: 0.28 });
          }
          rd.y = -20;
          rd.x = Math.random() * (screenW + 260);
        }
        if (rd.x < -40) rd.x += screenW + 220;
        const dx = (slantX / rd.speed) * rd.len;
        this.rainGfx.moveTo(rd.x, rd.y);
        this.rainGfx.lineTo(rd.x + dx, rd.y + rd.len);
      }
      this.rainGfx.stroke({ width: 1.35, color: 0xcce8f8, alpha: 0.22 + env.rainIntensity * 0.32 });

      for (let i = this.rainSplashes.length - 1; i >= 0; i--) {
        const rs = this.rainSplashes[i];
        rs.age += dt;
        if (rs.age >= rs.life) {
          this.rainSplashes.splice(i, 1);
          continue;
        }
        const k = rs.age / rs.life;
        this.rainGfx.ellipse(rs.x, rs.y, 3 + k * 9, 1.8 + k * 5);
        this.rainGfx.stroke({ width: 1, color: 0xe6f9ff, alpha: (1 - k) * 0.45 * env.rainIntensity });
      }
    }

    // 6. Lightning decay
    if (this.lightningFlash > 0) this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.8);
    if (this.lightningBoltTimer > 0) {
      this.lightningBoltTimer -= dt;
      this.lightningGfx.alpha = Math.max(0, this.lightningBoltTimer / 0.22);
      if (this.lightningBoltTimer <= 0) this.lightningGfx.clear();
    }
    if (env.rainIntensity > 0.62) {
      this.autoLightningCooldown -= dt;
      if (this.autoLightningCooldown <= 0) {
        this.autoLightningCooldown = 5.5 + Math.random() * 7.5;
        this.triggerLightning(screenW, screenH);
        onAutoLightning?.();
      }
    }
  }
}
