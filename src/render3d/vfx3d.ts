/**
 * ShipBattle — Zero-GC GPU-Instanced 3D VFX, 5-Ammo 3D Projectiles, Broadside Arcs & Weather Renderer
 *
 * Performance Architecture (eliminates PixiJS GC spikes & draw-call overhead!):
 * - ALL 320 Smoke, Fire, Splash, Wake & Bubble particles render in ONE `THREE.InstancedMesh` using the 2x2 VFX Atlas!
 * - ALL Flying Wood Splinters render in ONE `THREE.InstancedMesh`!
 * - Distinct 3D Projectile Pool for the 5 Historical Ammo Types:
 *   1. Round Shot: Solid iron sphere
 *   2. Chain Shot: Two iron balls joined by spinning steel link bar
 *   3. Bar Shot: Heavy tumbling iron dumb-bell bar
 *   4. Grape Shot: Compact dark iron canister shot
 *   5. Explosive Shot: Glowing fused mortar shell with trailing ember sparks!
 * - Broadside Firing Sector Fans (ONLY Port & Starboard range/angle arcs — NO cursor reticle, NO predicted trajectory, NO landing ring!)
 * - Storm Rain (`THREE.LineSegments` updated in-place, zero `.clear()` triangulation!) + 3D Forked Lightning Bolt
 */

import * as THREE from 'three';
import { AMMO_SPECS, type AmmoTypeId } from '../sim/ammoTypes';
import { BROADSIDE_HALF_ARC, type Pose6DOF, type SimDebris, type SimProjectile, type SimShipState } from '../sim/navalSimulation';
import type { EnvironmentState } from '../types';
import type { ThreeArtRegistry } from './textureRegistry3d';

type AtlasTile = 'smoke' | 'fire' | 'splash' | 'wake';

interface PooledVfxParticle {
  active: boolean;
  isFlatOnWater: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  rot: number;
  rotSpeed: number;
  windFactor: number;
  r: number;
  g: number;
  b: number;
  uvX: number;
  uvY: number;
}

interface PooledSplinter {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  age: number;
  life: number;
  scale: number;
}

const MAX_VFX_INSTANCES = 320;
const MAX_SPLINTERS = 96;
const MAX_RAIN_STREAKS = 220;

const VFX_INSTANCED_VERT = /* glsl */ `
  attribute vec2 aUvOffset;
  attribute float aAlpha;
  attribute vec3 aTint;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;

  void main() {
    vUv = uv * 0.5 + aUvOffset;
    vAlpha = aAlpha;
    vTint = aTint;
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const VFX_INSTANCED_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uAtlas;
  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vTint;

  void main() {
    vec4 tex = texture2D(uAtlas, vUv);
    float a = tex.a * vAlpha;
    if (a < 0.015) discard;
    gl_FragColor = vec4(tex.rgb * vTint, a);
  }
`;

export class ThreeNavalVfxRenderer {
  public readonly root = new THREE.Group();

  private vfxMesh: THREE.InstancedMesh;
  private attrUvOffset: THREE.InstancedBufferAttribute;
  private attrAlpha: THREE.InstancedBufferAttribute;
  private attrTint: THREE.InstancedBufferAttribute;
  private particles: PooledVfxParticle[] = [];

  private splinterMesh: THREE.InstancedMesh;
  private splinters: PooledSplinter[] = [];

  private projectileNodes: THREE.Group[] = [];
  private debrisMeshes: THREE.Mesh[] = [];

  // Broadside Range & Angle Sector Fans (Port & Starboard ONLY — NO reticle, NO predicted trajectory!)
  private sectorGroup = new THREE.Group();
  private portSectorMesh: THREE.Mesh;
  private starSectorMesh: THREE.Mesh;
  private currentArcRange = -1;

  // Sea Fog, Rain & Lightning
  private fogSprites: Array<{ sprite: THREE.Sprite; vxFactor: number }> = [];
  private rainLines: THREE.LineSegments;
  private rainPositions: Float32Array;
  private rainSeeds: Float32Array;
  private lightningLines: THREE.LineSegments;
  private lightningPos = new Float32Array(24 * 6);

  public lightningFlash = 0;
  private lightningTimer = 0;
  private autoLightningCooldown = 7.0;
  public cameraShake = 0;

  // Scratch math objects (ZERO runtime allocations!)
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpScale = new THREE.Vector3();
  private readonly flatQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  constructor(art: ThreeArtRegistry) {
    // 1. Single-Draw-Call Instanced VFX Quad Pool
    const quadG = new THREE.PlaneGeometry(1, 1);
    this.attrUvOffset = new THREE.InstancedBufferAttribute(new Float32Array(MAX_VFX_INSTANCES * 2), 2);
    this.attrAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_VFX_INSTANCES), 1);
    this.attrTint = new THREE.InstancedBufferAttribute(new Float32Array(MAX_VFX_INSTANCES * 3), 3);

    quadG.setAttribute('aUvOffset', this.attrUvOffset);
    quadG.setAttribute('aAlpha', this.attrAlpha);
    quadG.setAttribute('aTint', this.attrTint);

    const vfxMat = new THREE.ShaderMaterial({
      vertexShader: VFX_INSTANCED_VERT,
      fragmentShader: VFX_INSTANCED_FRAG,
      uniforms: { uAtlas: { value: art.vfxAtlasTex } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.vfxMesh = new THREE.InstancedMesh(quadG, vfxMat, MAX_VFX_INSTANCES);
    this.vfxMesh.frustumCulled = false;
    this.vfxMesh.renderOrder = 6;
    this.root.add(this.vfxMesh);

    for (let i = 0; i < MAX_VFX_INSTANCES; i++) {
      this.particles.push({
        active: false,
        isFlatOnWater: false,
        x: 0, y: -9999, z: 0,
        vx: 0, vy: 0, vz: 0,
        age: 0, life: 1,
        startScale: 1, endScale: 1,
        startAlpha: 0,
        rot: 0, rotSpeed: 0,
        windFactor: 0,
        r: 1, g: 1, b: 1,
        uvX: 0, uvY: 0.5,
      });
      this.tmpMat.makeScale(0, 0, 0);
      this.vfxMesh.setMatrixAt(i, this.tmpMat);
    }

    // 2. Single-Draw-Call Instanced 3D Oak Wood Splinters
    const plankG = new THREE.BoxGeometry(4.5, 0.8, 1.3);
    const plankMat = new THREE.MeshLambertMaterial({ color: 0x7d502d });
    this.splinterMesh = new THREE.InstancedMesh(plankG, plankMat, MAX_SPLINTERS);
    this.splinterMesh.frustumCulled = false;
    this.root.add(this.splinterMesh);
    for (let i = 0; i < MAX_SPLINTERS; i++) {
      this.splinters.push({
        active: false,
        x: 0, y: -9999, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        age: 0, life: 1, scale: 1,
      });
      this.tmpMat.makeScale(0, 0, 0);
      this.splinterMesh.setMatrixAt(i, this.tmpMat);
    }

    // 3. Pre-allocated 3D Projectile Visual Pool (realistic naval caliber — never giant orange balls!)
    const ironMat = new THREE.MeshLambertMaterial({ color: 0x1f2328 });
    const fuseSparkMat = new THREE.MeshBasicMaterial({ color: 0xffaa3b });
    const ballG = new THREE.SphereGeometry(1.18, 8, 6);
    const linkBarG = new THREE.CylinderGeometry(0.32, 0.32, 5.2, 6);
    linkBarG.rotateZ(Math.PI / 2);

    for (let i = 0; i < 64; i++) {
      const g = new THREE.Group();
      // Child 0: Standard Iron Sphere (Round / Grape)
      const singleBall = new THREE.Mesh(ballG, ironMat);
      // Child 1: Dual Linked Balls / Dumb-bell (Chain / Bar Shot)
      const dualGroup = new THREE.Group();
      const bLeft = new THREE.Mesh(ballG, ironMat);
      bLeft.position.x = -2.5;
      bLeft.scale.setScalar(0.85);
      const bRight = new THREE.Mesh(ballG, ironMat);
      bRight.position.x = 2.5;
      bRight.scale.setScalar(0.85);
      const bar = new THREE.Mesh(linkBarG, ironMat);
      dualGroup.add(bLeft, bRight, bar);
      // Child 2: Dark Cast-Iron Explosive Mortar Shell + tiny burning fuse spark tip
      const expGroup = new THREE.Group();
      const expBody = new THREE.Mesh(ballG, ironMat);
      expBody.scale.setScalar(1.25);
      const fuseTip = new THREE.Mesh(ballG, fuseSparkMat);
      fuseTip.scale.setScalar(0.45);
      fuseTip.position.set(0, 1.35, 0);
      expGroup.add(expBody, fuseTip);

      g.add(singleBall, dualGroup, expGroup);
      g.visible = false;
      this.root.add(g);
      this.projectileNodes.push(g);
    }

    // 4. Pre-allocated Floating 3D Shipwreck Debris Pool (36 slots matching `sim.debrisPool`)
    const debrisKeys = [
      'fx_debris_planks',
      'fx_debris_barrels',
      'fx_debris_crate_wheel',
      'fx_torn_sail_cream',
      'fx_torn_sail_pirate',
    ];
    for (let i = 0; i < 36; i++) {
      const asset = art.sprites[debrisKeys[i % debrisKeys.length]];
      const dg = new THREE.PlaneGeometry(asset.w * 0.17, asset.h * 0.17);
      dg.rotateX(-Math.PI / 2);
      const dm = new THREE.MeshLambertMaterial({
        map: asset.texture,
        alphaTest: 0.2,
        side: THREE.DoubleSide,
      });
      const m = new THREE.Mesh(dg, dm);
      m.visible = false;
      m.renderOrder = 3;
      this.root.add(m);
      this.debrisMeshes.push(m);
    }

    // 5. Broadside Port & Starboard Firing Range & Angle Sector Fans (NO reticle, NO trajectory!)
    this.portSectorMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xe6ba67,
        transparent: true,
        opacity: 0.11,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.starSectorMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color: 0xe6ba67,
        transparent: true,
        opacity: 0.11,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.rebuildBroadsideArcGeometries(540, 65);
    this.sectorGroup.add(this.portSectorMesh, this.starSectorMesh);
    this.sectorGroup.renderOrder = 2;
    this.root.add(this.sectorGroup);

    // 6. Sea Fog Sprites
    for (let i = 0; i < 14; i++) {
      const sm = new THREE.SpriteMaterial({
        map: art.vfxAtlasTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        color: 0xdbe9ee,
      });
      // Restrict sprite UV to top-left Smoke/Cloud puff quadrant? SpriteMaterial uses map offset/repeat!
      // Instead, clone lightweight texture view once for fog:
      const sp = new THREE.Sprite(sm);
      sp.scale.set(420 + (i % 3) * 140, 190 + (i % 3) * 60, 1);
      sp.position.set(-1100 + (i % 5) * 540, 38 + (i % 3) * 18, -750 + Math.floor(i / 5) * 620);
      sp.visible = false;
      this.root.add(sp);
      this.fogSprites.push({ sprite: sp, vxFactor: 0.6 + (i % 4) * 0.18 });
    }
    // Configure shared fog texture view to top-left quadrant (0, 0.5) size (0.5, 0.5)
    const fogTex = art.vfxAtlasTex.clone();
    fogTex.repeat.set(0.5, 0.5);
    fogTex.offset.set(0, 0.5);
    fogTex.needsUpdate = true;
    for (const f of this.fogSprites) {
      f.sprite.material.map = fogTex;
    }

    // 7. Zero-GC 3D Storm Rain Streaks around active camera
    this.rainPositions = new Float32Array(MAX_RAIN_STREAKS * 6);
    this.rainSeeds = new Float32Array(MAX_RAIN_STREAKS * 3);
    for (let i = 0; i < MAX_RAIN_STREAKS; i++) {
      this.rainSeeds[i * 3] = (Math.random() - 0.5) * 720;
      this.rainSeeds[i * 3 + 1] = Math.random() * 260;
      this.rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * 720;
    }
    const rainGeom = new THREE.BufferGeometry();
    rainGeom.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({ color: 0xcbe8f8, transparent: true, opacity: 0.36 });
    this.rainLines = new THREE.LineSegments(rainGeom, rainMat);
    this.rainLines.frustumCulled = false;
    this.rainLines.visible = false;
    this.root.add(this.rainLines);

    // 8. 3D Forked Sky-to-Sea Lightning Bolt
    const lgGeom = new THREE.BufferGeometry();
    lgGeom.setAttribute('position', new THREE.BufferAttribute(this.lightningPos, 3));
    const lgMat = new THREE.LineBasicMaterial({ color: 0xeef8ff, transparent: true, opacity: 0.96 });
    this.lightningLines = new THREE.LineSegments(lgGeom, lgMat);
    this.lightningLines.frustumCulled = false;
    this.lightningLines.visible = false;
    this.root.add(this.lightningLines);
  }

  private rebuildBroadsideArcGeometries(maxR: number, minR: number): void {
    if (Math.abs(this.currentArcRange - maxR) < 1) return;
    this.currentArcRange = maxR;

    // In Three.js local ship frame (heading=0 faces -Z, Starboard is +X, Port is -X):
    // Starboard beam azimuth is 0 (+X), Port beam azimuth is PI (-X)
    const buildFan = (centerAngle: number): THREE.BufferGeometry => {
      const segs = 22;
      const pos: number[] = [];
      const idx: number[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = centerAngle - BROADSIDE_HALF_ARC + (i / segs) * (BROADSIDE_HALF_ARC * 2);
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        pos.push(ca * minR, 1.4, sa * minR);
        pos.push(ca * maxR, 1.4, sa * maxR);
      }
      for (let i = 0; i < segs; i++) {
        const b = i * 2;
        idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      return g;
    };

    this.starSectorMesh.geometry.dispose();
    this.portSectorMesh.geometry.dispose();
    this.starSectorMesh.geometry = buildFan(0);
    this.portSectorMesh.geometry = buildFan(Math.PI);
  }

  private allocParticle(tile: AtlasTile, flatOnWater = false): PooledVfxParticle | null {
    for (let i = 0; i < MAX_VFX_INSTANCES; i++) {
      const p = this.particles[i];
      if (!p.active) {
        p.active = true;
        p.age = 0;
        p.isFlatOnWater = flatOnWater;
        p.r = 1; p.g = 1; p.b = 1;
        // Three.js flipY=true UV quadrants:
        // Top-Left (0, 0.5) = smoke, Top-Right (0.5, 0.5) = fire, Bottom-Left (0, 0) = splash, Bottom-Right (0.5, 0) = wake
        if (tile === 'smoke') { p.uvX = 0; p.uvY = 0.5; }
        else if (tile === 'fire') { p.uvX = 0.5; p.uvY = 0.5; }
        else if (tile === 'splash') { p.uvX = 0; p.uvY = 0; }
        else { p.uvX = 0.5; p.uvY = 0; }
        return p;
      }
    }
    return null;
  }

  public emitWake(x: number, z: number, waveY: number, scale: number, isBow: boolean): void {
    const p = this.allocParticle('wake', true);
    if (!p) return;
    p.x = x;
    p.y = waveY + 0.65;
    p.z = z;
    p.vx = 0;
    p.vy = 0;
    p.vz = 0;
    p.life = isBow ? 1.2 : 2.3;
    p.startScale = (isBow ? 20 : 24) * scale;
    p.endScale = (isBow ? 58 : 76) * scale;
    p.startAlpha = isBow ? 0.52 : 0.44;
    p.rot = Math.random() * 6.28;
    p.rotSpeed = 0.25;
    p.windFactor = 0.04;
  }

  public emitCannonMuzzle(x: number, y: number, z: number, dirX: number, dirZ: number, ammo: AmmoTypeId): void {
    const fl = this.allocParticle('fire', false);
    if (fl) {
      fl.x = x + dirX * 3;
      fl.y = y;
      fl.z = z + dirZ * 3;
      fl.vx = dirX * 26;
      fl.vy = 4;
      fl.vz = dirZ * 26;
      fl.life = 0.14;
      fl.startScale = ammo === 'explosive_shot' ? 24 : 18;
      fl.endScale = 34;
      fl.startAlpha = 1.0;
      fl.rot = 0;
      fl.rotSpeed = 2;
      fl.windFactor = 0;
    }

    for (let i = 0; i < 3; i++) {
      const sm = this.allocParticle('smoke', false);
      if (!sm) break;
      const spd = 22 + i * 12;
      sm.x = x + dirX * (4 + i * 4);
      sm.y = y + 1;
      sm.z = z + dirZ * (4 + i * 4);
      sm.vx = dirX * spd + (Math.random() - 0.5) * 12;
      sm.vy = 6 + i * 3;
      sm.vz = dirZ * spd + (Math.random() - 0.5) * 12;
      sm.life = 1.5 + i * 0.35;
      sm.startScale = 16 + i * 5;
      sm.endScale = 58 + i * 14;
      sm.startAlpha = 0.72;
      sm.rot = Math.random() * 6.28;
      sm.rotSpeed = (i % 2 === 0 ? 1 : -1) * 0.6;
      sm.windFactor = 0.8;
    }
  }

  public emitWaterSplash(x: number, waveY: number, z: number, scale = 1.0): void {
    const ring = this.allocParticle('wake', true);
    if (ring) {
      ring.x = x;
      ring.y = waveY + 0.7;
      ring.z = z;
      ring.vx = 0; ring.vy = 0; ring.vz = 0;
      ring.life = 1.4;
      ring.startScale = 14 * scale;
      ring.endScale = 84 * scale;
      ring.startAlpha = 0.85;
      ring.rot = 0;
      ring.rotSpeed = 0.3;
      ring.windFactor = 0.04;
    }

    for (let i = 0; i < 3; i++) {
      const sp = this.allocParticle('splash', false);
      if (!sp) break;
      sp.x = x + (i - 1) * 3;
      sp.y = waveY + 4 + i * 5;
      sp.z = z;
      sp.vx = (i - 1) * 12;
      sp.vy = (28 + i * 14) * scale;
      sp.vz = (Math.random() - 0.5) * 14;
      sp.life = 0.62 + i * 0.1;
      sp.startScale = 18 * scale;
      sp.endScale = 52 * scale;
      sp.startAlpha = 0.92;
      sp.rot = Math.random() * 6.28;
      sp.rotSpeed = 0.9;
      sp.windFactor = 0.22;
    }
  }

  public emitExplosionAndSplinters(x: number, y: number, z: number, intensity = 1.0): void {
    this.cameraShake = Math.min(11, this.cameraShake + 4.8 * intensity);

    for (let i = 0; i < 3; i++) {
      const fb = this.allocParticle('fire', false);
      if (!fb) break;
      fb.x = x + (Math.random() - 0.5) * 8;
      fb.y = y + i * 3;
      fb.z = z + (Math.random() - 0.5) * 8;
      fb.vx = (Math.random() - 0.5) * 24;
      fb.vy = 14 + i * 8;
      fb.vz = (Math.random() - 0.5) * 24;
      fb.life = 0.36 + i * 0.08;
      fb.startScale = 22 * intensity;
      fb.endScale = 56 * intensity;
      fb.startAlpha = 1.0;
      fb.rot = Math.random() * 6.28;
      fb.rotSpeed = 2.0;
      fb.windFactor = 0.2;
    }

    for (let i = 0; i < 2; i++) {
      const sm = this.allocParticle('smoke', false);
      if (!sm) break;
      sm.x = x;
      sm.y = y + 4;
      sm.z = z;
      sm.vx = (Math.random() - 0.5) * 18;
      sm.vy = 16 + i * 6;
      sm.vz = (Math.random() - 0.5) * 18;
      sm.life = 1.5;
      sm.startScale = 20 * intensity;
      sm.endScale = 68 * intensity;
      sm.startAlpha = 0.78;
      sm.r = 0.32; sm.g = 0.29; sm.b = 0.27;
      sm.rot = 0;
      sm.rotSpeed = 0.8;
      sm.windFactor = 0.85;
    }

    this.emitSplinters(x, y, z, Math.round(7 * intensity));
  }

  public emitSplinters(x: number, y: number, z: number, count = 6): void {
    let spawned = 0;
    for (let i = 0; i < MAX_SPLINTERS && spawned < count; i++) {
      const s = this.splinters[i];
      if (!s.active) {
        const ang = (spawned / count) * Math.PI * 2 + Math.random() * 0.5;
        const spd = 36 + Math.random() * 64;
        s.active = true;
        s.x = x; s.y = y; s.z = z;
        s.vx = Math.cos(ang) * spd;
        s.vy = 28 + Math.random() * 44;
        s.vz = Math.sin(ang) * spd;
        s.rx = Math.random() * 6;
        s.ry = Math.random() * 6;
        s.rz = Math.random() * 6;
        s.age = 0;
        s.life = 0.75 + Math.random() * 0.3;
        s.scale = 0.8 + Math.random() * 0.6;
        spawned++;
      }
    }
  }

  public emitDeckFirePuff(x: number, y: number, z: number, severity: number): void {
    const f = this.allocParticle('fire', false);
    if (f) {
      f.x = x + (Math.random() - 0.5) * 8;
      f.y = y + 3;
      f.z = z + (Math.random() - 0.5) * 14;
      f.vx = (Math.random() - 0.5) * 6;
      f.vy = 16 + severity * 12;
      f.vz = (Math.random() - 0.5) * 6;
      f.life = 0.42;
      f.startScale = 14 + severity * 12;
      f.endScale = 6;
      f.startAlpha = 0.9;
      f.rot = 0; f.rotSpeed = 2; f.windFactor = 0.4;
    }
    const sm = this.allocParticle('smoke', false);
    if (sm) {
      sm.x = x; sm.y = y + 8; sm.z = z;
      sm.vx = 0; sm.vy = 18; sm.vz = 0;
      sm.life = 1.6;
      sm.startScale = 14;
      sm.endScale = 52;
      sm.startAlpha = 0.55;
      sm.r = 0.26; sm.g = 0.23; sm.b = 0.22;
      sm.rot = 0; sm.rotSpeed = 0.7; sm.windFactor = 0.9;
    }
  }

  public triggerLightning3D(focusX: number, focusZ: number): void {
    this.lightningFlash = 1.0;
    this.lightningTimer = 0.22;
    this.cameraShake = Math.max(this.cameraShake, 6.0);

    let cx = focusX + (Math.random() - 0.5) * 520;
    let cz = focusZ - 180 + (Math.random() - 0.5) * 320;
    let cy = 480;
    const segs = 12;
    const stepY = 480 / segs;

    let ptr = 0;
    for (let i = 0; i < segs; i++) {
      const nx = cx + (Math.random() - 0.5) * 48;
      const nz = cz + (Math.random() - 0.5) * 36;
      const ny = cy - stepY;
      this.lightningPos[ptr++] = cx;
      this.lightningPos[ptr++] = cy;
      this.lightningPos[ptr++] = cz;
      this.lightningPos[ptr++] = nx;
      this.lightningPos[ptr++] = ny;
      this.lightningPos[ptr++] = nz;
      cx = nx; cy = ny; cz = nz;
    }
    while (ptr < this.lightningPos.length) this.lightningPos[ptr++] = 0;
    (this.lightningLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    this.lightningLines.visible = true;
  }

  public get activeParticleCount(): number {
    let c = 0;
    for (let i = 0; i < MAX_VFX_INSTANCES; i++) {
      if (this.particles[i].active) c++;
    }
    return c;
  }

  public update(
    dt: number,
    interpAlpha: number,
    env: EnvironmentState,
    camera: THREE.PerspectiveCamera,
    playerShip: SimShipState,
    playerPose: Pose6DOF,
    showBroadsideArcs: boolean,
    projectiles: SimProjectile[],
    debrisPool: SimDebris[],
    onAutoLightning?: () => void
  ): void {
    const windRad = (env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * env.windSpeed * 42;
    const windVz = Math.sin(windRad) * env.windSpeed * 42;

    if (this.cameraShake > 0) this.cameraShake = Math.max(0, this.cameraShake - dt * 22);

    // 1. Update Instanced Billboard & Water-Surface VFX Particles (ZERO allocations!)
    const camQuat = camera.quaternion;
    for (let i = 0; i < MAX_VFX_INSTANCES; i++) {
      const p = this.particles[i];
      if (!p.active) {
        this.attrAlpha.setX(i, 0);
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        this.attrAlpha.setX(i, 0);
        this.tmpMat.makeScale(0, 0, 0);
        this.vfxMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }

      const t = p.age / p.life;
      if (!p.isFlatOnWater) {
        p.vx *= 1 - Math.min(0.9, dt * 1.5);
        p.vz *= 1 - Math.min(0.9, dt * 1.5);
        // Splash droplets fall back under gravity; smoke/fire rise
        if (p.uvX === 0 && p.uvY === 0) p.vy -= 85 * dt;
      }
      p.x += (p.vx + windVx * p.windFactor) * dt;
      p.y += p.vy * dt;
      p.z += (p.vz + windVz * p.windFactor) * dt;
      p.rot += p.rotSpeed * dt;

      const sc = p.startScale + (p.endScale - p.startScale) * t;
      this.tmpPos.set(p.x, p.y, p.z);
      this.tmpScale.set(sc, sc, sc);

      if (p.isFlatOnWater) {
        this.tmpEuler.set(-Math.PI / 2, p.rot, 0, 'YXZ');
        this.tmpQuat.setFromEuler(this.tmpEuler);
      } else {
        this.tmpQuat.copy(camQuat);
      }

      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.vfxMesh.setMatrixAt(i, this.tmpMat);
      this.attrUvOffset.setXY(i, p.uvX, p.uvY);
      this.attrAlpha.setX(i, p.startAlpha * (1 - Math.pow(t, 0.85)));
      this.attrTint.setXYZ(i, p.r, p.g, p.b);
    }
    this.vfxMesh.instanceMatrix.needsUpdate = true;
    this.attrUvOffset.needsUpdate = true;
    this.attrAlpha.needsUpdate = true;
    this.attrTint.needsUpdate = true;

    // 2. Update Instanced 3D Wood Splinters
    for (let i = 0; i < MAX_SPLINTERS; i++) {
      const s = this.splinters[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life || s.y < -4) {
        s.active = false;
        this.tmpMat.makeScale(0, 0, 0);
        this.splinterMesh.setMatrixAt(i, this.tmpMat);
        continue;
      }
      s.vy -= 140 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rx += dt * 9;
      s.ry += dt * 11;

      this.tmpPos.set(s.x, s.y, s.z);
      this.tmpEuler.set(s.rx, s.ry, s.rz);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.setScalar(s.scale);
      this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
      this.splinterMesh.setMatrixAt(i, this.tmpMat);
    }
    this.splinterMesh.instanceMatrix.needsUpdate = true;

    // 3. Sync 5-Ammo 3D Projectiles with Render Interpolation!
    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      const node = this.projectileNodes[i];
      if (!pr.active) {
        node.visible = false;
        continue;
      }
      node.visible = true;
      const ix = pr.prevX + (pr.x - pr.prevX) * interpAlpha;
      const iz = pr.prevY + (pr.y - pr.prevY) * interpAlpha;
      const iy = pr.prevZ + (pr.z - pr.prevZ) * interpAlpha;
      node.position.set(ix, iy, iz);

      const kind = AMMO_SPECS[pr.ammo].visualKind;
      node.children[0].visible = kind === 'iron_ball' || kind === 'grape_cluster';
      node.children[1].visible = kind === 'spinning_chain' || kind === 'tumbling_bar';
      node.children[2].visible = kind === 'explosive_shell';

      if (kind === 'grape_cluster') {
        node.scale.setScalar(0.62);
      } else {
        node.scale.setScalar(1.0);
      }
      if (kind === 'spinning_chain') {
        node.rotation.set(0, pr.spinAngle, 0);
      } else if (kind === 'tumbling_bar') {
        node.rotation.set(pr.spinAngle * 0.8, pr.spinAngle, pr.spinAngle * 0.5);
      } else if (kind === 'explosive_shell' && Math.random() < 0.4) {
        // Trailing fuse smoke puff!
        const tr = this.allocParticle('smoke', false);
        if (tr) {
          tr.x = ix; tr.y = iy; tr.z = iz;
          tr.vx = 0; tr.vy = 2; tr.vz = 0;
          tr.life = 0.35; tr.startScale = 5; tr.endScale = 14; tr.startAlpha = 0.45;
          tr.rot = 0; tr.rotSpeed = 0; tr.windFactor = 0.2;
        }
      }
    }

    // 4. Sync Floating 3D Shipwreck Debris
    for (let i = 0; i < debrisPool.length; i++) {
      const d = debrisPool[i];
      const m = this.debrisMeshes[i];
      if (!d.active) {
        m.visible = false;
        continue;
      }
      m.visible = true;
      m.position.set(d.x, d.z + 0.45, d.y);
      m.rotation.set(d.pitch, -d.rot, -d.roll, 'YXZ');
      m.scale.setScalar(d.scale);
    }

    // 5. Update Broadside Range & Angle Sector Fans around Player Ship (NO reticle / NO predicted trajectory!)
    if (showBroadsideArcs && !playerShip.isSinking && !playerShip.isCapsized) {
      this.sectorGroup.visible = true;
      const ammoSpec = AMMO_SPECS[playerShip.loadedAmmo];
      this.rebuildBroadsideArcGeometries(ammoSpec.maxRange, ammoSpec.minRange);

      this.sectorGroup.position.set(playerPose.x, Math.max(0.5, playerPose.z * 0.3), playerPose.y);
      this.sectorGroup.rotation.y = -playerPose.heading;

      const updateSideMat = (mesh: THREE.Mesh, reloadRem: number, hasValidTarget: boolean) => {
        const mat = mesh.material as THREE.MeshBasicMaterial;
        if (reloadRem > 0.02) {
          mat.color.setHex(0x88929a);
          mat.opacity = 0.06;
        } else if (hasValidTarget) {
          mat.color.setHex(0x38f2cf); // Bright emerald-gold highlight when target is in mechanical firing sector!
          mat.opacity = 0.20;
        } else {
          mat.color.setHex(ammoSpec.arcColorHex);
          mat.opacity = 0.10;
        }
      };

      updateSideMat(this.portSectorMesh, playerShip.reloadPort, playerShip.validTargetPortId !== null);
      updateSideMat(this.starSectorMesh, playerShip.reloadStarboard, playerShip.validTargetStarboardId !== null);
    } else {
      this.sectorGroup.visible = false;
    }

    // 6. Sea Fog
    const showFog = env.fogDensity > 0.02;
    for (let i = 0; i < this.fogSprites.length; i++) {
      const f = this.fogSprites[i];
      f.sprite.visible = showFog;
      if (showFog) {
        f.sprite.material.opacity = env.fogDensity * 0.42;
        f.sprite.position.x += (10 + windVx * 0.5) * f.vxFactor * dt;
        f.sprite.position.z += windVz * 0.4 * f.vxFactor * dt;
        if (f.sprite.position.x > 1600) f.sprite.position.x = -1600;
        if (f.sprite.position.x < -1600) f.sprite.position.x = 1600;
        if (f.sprite.position.z > 1200) f.sprite.position.z = -1200;
        if (f.sprite.position.z < -1200) f.sprite.position.z = 1200;
      }
    }

    // 7. 3D Storm Rain around active camera focus
    this.rainLines.visible = env.rainIntensity > 0.03;
    if (this.rainLines.visible) {
      (this.rainLines.material as THREE.LineBasicMaterial).opacity = 0.16 + env.rainIntensity * 0.34;
      const activeCount = Math.floor(MAX_RAIN_STREAKS * env.rainIntensity);
      const cx = playerPose.x;
      const cz = playerPose.y;
      const slantX = -18 - env.windSpeed * 22;
      const slantZ = -8;

      for (let i = 0; i < MAX_RAIN_STREAKS; i++) {
        const b = i * 6;
        if (i >= activeCount) {
          this.rainPositions[b] = 0; this.rainPositions[b + 1] = -999; this.rainPositions[b + 2] = 0;
          this.rainPositions[b + 3] = 0; this.rainPositions[b + 4] = -999; this.rainPositions[b + 5] = 0;
          continue;
        }
        let ry = this.rainSeeds[i * 3 + 1] - 460 * dt;
        if (ry < 0) ry += 260;
        this.rainSeeds[i * 3 + 1] = ry;

        const rx = cx + this.rainSeeds[i * 3];
        const rz = cz + this.rainSeeds[i * 3 + 2];
        this.rainPositions[b] = rx;
        this.rainPositions[b + 1] = ry + 22;
        this.rainPositions[b + 2] = rz;
        this.rainPositions[b + 3] = rx + slantX * 0.45;
        this.rainPositions[b + 4] = ry;
        this.rainPositions[b + 5] = rz + slantZ * 0.45;
      }
      (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // 8. Lightning decay & automatic storm strikes
    if (this.lightningFlash > 0) this.lightningFlash = Math.max(0, this.lightningFlash - dt * 2.8);
    if (this.lightningTimer > 0) {
      this.lightningTimer -= dt;
      if (this.lightningTimer <= 0) this.lightningLines.visible = false;
    }
    if (env.rainIntensity > 0.62) {
      this.autoLightningCooldown -= dt;
      if (this.autoLightningCooldown <= 0) {
        this.autoLightningCooldown = 6.0 + Math.random() * 7.0;
        this.triggerLightning3D(playerPose.x, playerPose.y);
        onAutoLightning?.();
      }
    }
  }
}
