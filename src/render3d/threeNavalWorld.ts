/**
 * ShipBattle — Complete Three.js + WebGL2 Naval Battle Engine (v0.3.0)
 *
 * Architecture:
 * - Decoupled Fixed-Timestep 60 Hz `NavalSimulationCore` + Render Interpolation (`interpAlpha`)
 * - Honest Unclamped Wall-Clock Telemetry (`performance.now()` raw deltas -> Real FPS, 1% Low FPS, Frame Time ms, Draw Calls, Heap MB)
 * - Adaptive Resolution Controller (`AdaptiveDprController`): automatically tunes WebGL2 pixel ratio (0.85..1.65 on Mobile,
 *   1.0..2.0 on Desktop) to keep Samsung Note10+ & Desktop smooth without EVER reducing 60 Hz gameplay physics accuracy!
 * - Only renders the single active `PerspectiveCamera` (`Chase`, `Top-Down`, or `Cinematic`)
 */

import * as THREE from 'three';
import { NavalAudioEngine } from '../audio/navalAudio';
import { ShipInputController, type NavalTouchDom } from '../input/shipControls';
import type { RawColliderStamp } from '../physics/collisionWorld';
import type { SeaStateId } from '../physics/gerstnerWaves';
import { type AmmoTypeId } from '../sim/ammoTypes';
import { NavalSimulationCore, type Pose6DOF } from '../sim/navalSimulation';
import type { QualityMode, ShipClassId, WeatherPresetId } from '../types';
import { ThreeArchipelagoBuilder } from './archipelago3d';
import { NavalCameraRig3D, type CameraViewMode } from './cameraRig3d';
import { ThreeShipModel } from './hullBuilder3d';
import { ThreeVolumetricOcean, type BathymetryStamp } from './ocean3d';
import { loadThreeArtRegistry, type ThreeArtRegistry } from './textureRegistry3d';
import { ThreeNavalVfxRenderer } from './vfx3d';

export interface RealTelemetryStats {
  realFps: number;
  onePercentLowFps: number;
  frameTimeMs: number;
  drawCalls: number;
  triangles: number;
  activeParticles: number;
  currentDpr: number;
  heapMB: number;
  qualityResolved: 'high' | 'mobile60';
}

export class ThreeNavalBattleWorld {
  public renderer!: THREE.WebGLRenderer;
  public scene!: THREE.Scene;
  public cameraRig!: NavalCameraRig3D;

  public readonly sim = new NavalSimulationCore();
  public readonly audio = new NavalAudioEngine();
  public readonly controls = new ShipInputController();

  private ocean!: ThreeVolumetricOcean;
  private archipelago!: ThreeArchipelagoBuilder;
  public vfx!: ThreeNavalVfxRenderer;
  private shipModels = new Map<string, ThreeShipModel>();

  private ambientLight!: THREE.HemisphereLight;
  private sunLight!: THREE.DirectionalLight;
  private readonly sunDir = new THREE.Vector3(0.45, 0.78, -0.42).normalize();
  private readonly skyColor = new THREE.Color(0x8fd8e8);

  public qualityMode: QualityMode = 'auto';
  private isMobileDevice = false;
  private currentDpr = 1.0;
  private minDpr = 0.8;
  private maxDpr = 2.0;
  private dprCheckAccum = 0;

  public showBroadsideArcs = true;

  // Honest unclamped wall-clock FPS & 1% Low ring buffer (120 frames, skipping initial 4 WebGL2 shader-compile warmup frames)
  private lastRafNow = 0;
  private warmupFrames = 0;
  private rawFrameRing = new Float32Array(120);
  private ringWriteIdx = 0;
  private ringFilled = 0;
  private telemetryTimer = 0;
  private running = false;

  public stats: RealTelemetryStats = {
    realFps: 60,
    onePercentLowFps: 60,
    frameTimeMs: 16.6,
    drawCalls: 0,
    triangles: 0,
    activeParticles: 0,
    currentDpr: 1,
    heapMB: 0,
    qualityResolved: 'high',
  };

  // Pre-allocated scratch pose objects (0 GC in render loop!)
  private readonly playerInterpPose: Pose6DOF = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0 };
  private readonly scratchPose: Pose6DOF = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, roll: 0 };

  public onStateChange?: () => void;
  public onBannerAlert?: (msg: string) => void;

  public async init(
    host: HTMLElement,
    touchDom: NavalTouchDom,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    this.isMobileDevice =
      /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 860;

    const nativeDpr = window.devicePixelRatio || 1;
    this.minDpr = this.isMobileDevice ? 0.78 : 0.95;
    this.maxDpr = this.isMobileDevice ? Math.min(nativeDpr, 1.5) : Math.min(nativeDpr, 1.85);
    this.currentDpr = this.isMobileDevice ? Math.min(nativeDpr, 1.15) : Math.min(nativeDpr, 1.5);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isMobileDevice,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
      depth: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(this.currentDpr);
    this.renderer.setSize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);
    host.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = this.skyColor;
    this.scene.fog = new THREE.FogExp2(0x8fd8e8, 0.00018);

    this.cameraRig = new NavalCameraRig3D(
      (host.clientWidth || window.innerWidth) / Math.max(1, host.clientHeight || window.innerHeight)
    );
    // Default to Third-Person Chase behind ship (or switchable instant to Top-Down / Cinematic!)
    this.cameraRig.setMode('chase');
    this.cameraRig.resize(host.clientWidth || window.innerWidth, host.clientHeight || window.innerHeight);

    // Warm tropical hemisphere + directional sun/moon lighting
    this.ambientLight = new THREE.HemisphereLight(0xfff6e5, 0x195e63, 1.18);
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 1.28);
    this.sunLight.position.set(450, 780, -420);
    this.scene.add(this.ambientLight, this.sunLight);

    onProgress?.(12, 'Đang tải 36 tranh vẽ tay ART LOCK & 31 SFX thu âm CC0...');
    const [art] = await Promise.all([
      loadThreeArtRegistry(this.renderer.capabilities.getMaxAnisotropy(), onProgress),
      this.audio.preload(),
    ]);

    onProgress?.(78, 'Đang dựng đại dương 3D Gerstner, quần đảo nổi khối & SDF va chạm...');
    this.ocean = new ThreeVolumetricOcean(art.waterDetailTex, this.isMobileDevice);
    this.scene.add(this.ocean.group);

    const bathStamps: BathymetryStamp[] = [];
    const colliderStamps: RawColliderStamp[] = [];
    this.archipelago = new ThreeArchipelagoBuilder(art, bathStamps, colliderStamps);
    this.scene.add(this.archipelago.root);

    this.ocean.bakeBathymetry(bathStamps);
    this.sim.collisions.buildFromImageStamps(colliderStamps);

    onProgress?.(90, 'Đang đóng 5 thân tàu 3D đầy đủ boong, mạn cong, sống đáy & pháo đồng...');
    this.sim.initFleet();
    this.build3DShipModels(art);

    this.vfx = new ThreeNavalVfxRenderer(art);
    this.scene.add(this.vfx.root);

    this.controls.bind(
      this.renderer.domElement,
      touchDom,
      () => void this.audio.unlock(),
      (dx, dy) => this.cameraRig.addDragDelta(dx, dy),
      (factor) => this.cameraRig.zoomBy(factor)
    );

    window.addEventListener('resize', () => {
      const w = host.clientWidth || window.innerWidth;
      const h = host.clientHeight || window.innerHeight;
      this.renderer.setSize(w, h);
      this.cameraRig.resize(w, h);
    });

    onProgress?.(100, 'Sẵn sàng ra khơi!');

    this.running = true;
    this.lastRafNow = performance.now();
    requestAnimationFrame((now) => this.frameLoop(now));
  }

  private build3DShipModels(art: ThreeArtRegistry): void {
    for (const s of this.sim.ships) {
      const model = new ThreeShipModel(s.spec, art);
      this.scene.add(model.root);
      this.shipModels.set(s.id, model);
    }
  }

  private frameLoop(nowMs: number): void {
    if (!this.running) return;
    requestAnimationFrame((t) => this.frameLoop(t));

    // 1. Measure TRUE Unclamped Wall-Clock Frame Delta (Fixes the old clamped-dt FPS bug!)
    const rawDeltaMs = Math.max(0.1, nowMs - this.lastRafNow);
    this.lastRafNow = nowMs;
    const rawDtSec = rawDeltaMs / 1000;

    if (this.warmupFrames < 14) {
      this.warmupFrames++;
    } else if (rawDeltaMs < 1000) {
      this.rawFrameRing[this.ringWriteIdx] = rawDeltaMs;
      this.ringWriteIdx = (this.ringWriteIdx + 1) % this.rawFrameRing.length;
      if (this.ringFilled < this.rawFrameRing.length) this.ringFilled++;
    }

    // 2. Apply Player Input Commands directly before advancing simulation
    const player = this.sim.getPlayerShip();
    this.processPlayerInput(player, Math.min(0.05, rawDtSec));

    // 3. Advance Fixed-Timestep 60 Hz Physics, Combat & AI Simulation + Drain Events!
    this.sim.advanceFrame(rawDtSec);
    this.drainSimulationEvents();

    // 4. Interpolate 6DOF Poses (`interpAlpha`) & Sync 3D Ship Models
    const visualDt = Math.min(0.05, rawDtSec);
    const lanternIntensity = this.updateDiurnalAtmosphere();

    this.sim.getInterpolatedPose(player, this.playerInterpPose);

    for (let i = 0; i < this.sim.ships.length; i++) {
      const s = this.sim.ships[i];
      const model = this.shipModels.get(s.id);
      if (!model) continue;
      const pose = s.isPlayer ? this.playerInterpPose : this.sim.getInterpolatedPose(s, this.scratchPose);
      model.syncFromSim(
        s,
        pose,
        this.sim.simTime,
        this.sim.env.windSpeed,
        this.sim.env.windAngleDeg,
        lanternIntensity
      );
    }

    // 5. Update 3D Volumetric Ocean, Archipelago, VFX & Active Camera ONLY
    this.ocean.update(
      this.sim.simTime,
      this.sim.env,
      this.sim.waves,
      this.sunDir,
      this.vfx.lightningFlash,
      this.playerInterpPose.x,
      this.playerInterpPose.y
    );

    this.archipelago.update(
      this.sim.simTime,
      this.sim.env.windSpeed,
      this.sim.env.windAngleDeg,
      this.sim.waves,
      lanternIntensity
    );

    this.vfx.update(
      visualDt,
      this.sim.interpAlpha,
      this.sim.env,
      this.cameraRig.camera,
      player,
      this.playerInterpPose,
      this.showBroadsideArcs,
      this.sim.projectiles,
      this.sim.debrisPool,
      () => this.audio.playThunder()
    );

    this.cameraRig.update(
      visualDt,
      this.playerInterpPose,
      this.sim.simTime,
      this.sim.waves,
      this.sim.collisions,
      this.vfx.cameraShake
    );

    // 6. Render ONLY the Single Active Camera
    this.renderer.render(this.scene, this.cameraRig.camera);

    // 7. Update Spatial 3D Audio Listener & Adaptive Resolution
    this.audio.setListenerPose(this.playerInterpPose.x, this.playerInterpPose.y, 1 / this.cameraRig.zoomScale);
    const waveAtPlayer = this.sim.waves.sample(this.playerInterpPose.x, this.playerInterpPose.y, this.sim.simTime, 0);
    this.audio.update(visualDt, {
      windSpeed: this.sim.env.windSpeed,
      waveHeight: this.sim.waves.currentWaveIntensity,
      rainIntensity: this.sim.env.rainIntensity,
      rogueProximity: waveAtPlayer.rogueFactor,
      floodingSeverity: player.isSinking ? 1 - player.sinkProgress * 0.5 : player.floodWater,
    });

    this.updateTelemetryAndAdaptiveDpr(rawDeltaMs);
  }

  private processPlayerInput(player: ReturnType<NavalSimulationCore['getPlayerShip']>, dt: number): void {
    const portPct = 1 - Math.min(1, player.reloadPort / Math.max(0.1, player.reloadDurationPort));
    const starPct = 1 - Math.min(1, player.reloadStarboard / Math.max(0.1, player.reloadDurationStarboard));

    this.controls.update(
      dt,
      portPct,
      starPct,
      player.validTargetPortId !== null,
      player.validTargetStarboardId !== null,
      player.sailOpen
    );

    const st = this.controls.state;
    if (st.manualActive) {
      player.targetSail = st.targetSail;
      player.rudder = st.rudder;
    }

    if (st.requestedAmmo) {
      const wanted = st.requestedAmmo;
      st.requestedAmmo = null;
      this.sim.selectPlayerAmmo(wanted);
      this.onStateChange?.();
    }

    if (st.cycleCameraRequested) {
      st.cycleCameraRequested = false;
      this.cameraRig.cycleMode();
      this.onStateChange?.();
    }

    if (st.firePortRequested) {
      st.firePortRequested = false;
      this.sim.triggerBroadside(player, 'port');
    }
    if (st.fireStarboardRequested) {
      st.fireStarboardRequested = false;
      this.sim.triggerBroadside(player, 'starboard');
    }
    if (st.fireSmartRequested) {
      st.fireSmartRequested = false;
      this.sim.triggerSmartPlayerFire();
    }
  }

  private drainSimulationEvents(): void {
    const evs = this.sim.events;
    if (evs.length === 0) return;

    for (let i = 0; i < evs.length; i++) {
      const ev = evs[i];
      switch (ev.type) {
        case 'cannon_fire':
          this.vfx.emitCannonMuzzle(ev.x, ev.z, ev.y, ev.dirX, ev.dirY, ev.ammo);
          this.audio.playCannonFire(ev.x, ev.y, ev.ammo, 1.0);
          break;
        case 'hull_hit':
          this.vfx.emitExplosionAndSplinters(ev.x, ev.z, ev.y, ev.explosive ? 1.55 : 1.0);
          this.audio.playHullImpact(ev.x, ev.y, ev.ammo, ev.explosive ? 1.35 : 1.0);
          this.onStateChange?.();
          break;
        case 'land_hit':
          this.vfx.emitExplosionAndSplinters(ev.x, ev.z, ev.y, ev.explosive ? 1.25 : 0.75);
          this.audio.playHullImpact(ev.x, ev.y, ev.explosive ? 'explosive_shot' : 'round_shot', 0.75);
          break;
        case 'water_splash': {
          const wy = this.sim.waves.sample(ev.x, ev.y, this.sim.simTime, 0).height;
          this.vfx.emitWaterSplash(ev.x, wy, ev.y, ev.scale);
          this.audio.playWaterSplash(ev.x, ev.y, ev.scale);
          break;
        }
        case 'bow_slam': {
          const wy = this.sim.waves.sample(ev.x, ev.y, this.sim.simTime, 0).height;
          this.vfx.emitWaterSplash(ev.x, wy, ev.y, 0.75 * ev.intensity);
          this.audio.playBowWaveSlam(ev.intensity, ev.x, ev.y);
          break;
        }
        case 'wood_creak':
          this.audio.playWoodCreak(ev.intensity, ev.x, ev.y);
          break;
        case 'sail_flap':
          this.audio.playSailFlap(ev.intensity, ev.x, ev.y);
          break;
        case 'collision_crash':
          this.vfx.emitSplinters(ev.x, 10, ev.y, Math.max(4, Math.round(7 * ev.severity)));
          this.vfx.cameraShake = Math.max(this.vfx.cameraShake, 4.5 * ev.severity);
          this.audio.playCollisionCrash(ev.x, ev.y, ev.severity);
          this.onStateChange?.();
          break;
        case 'grounding_scrape':
          this.audio.playGroundingScrape(ev.x, ev.y, ev.intensity);
          break;
        case 'mast_snap':
          this.vfx.emitSplinters(ev.x, 22, ev.y, 10);
          this.audio.playMastSnap(ev.x, ev.y);
          this.onStateChange?.();
          break;
        case 'capsize': {
          const wy = this.sim.waves.sample(ev.x, ev.y, this.sim.simTime, 0).height;
          this.vfx.emitWaterSplash(ev.x, wy, ev.y, 1.45);
          this.audio.playWaterSplash(ev.x, ev.y, 1.3);
          if (ev.shipId === this.sim.playerShipId) {
            this.onBannerAlert?.('🔄 TÀU ĐÃ LẬT NGHIÊNG DO SÓNG LỚN & TRỌNG TÂM NGẬP NƯỚC!');
          }
          this.onStateChange?.();
          break;
        }
        case 'sinking_start':
          this.audio.playFloodingAndSinking(ev.x, ev.y);
          this.onStateChange?.();
          break;
        case 'ship_wake': {
          const wy = this.sim.waves.sample(ev.x, ev.y, this.sim.simTime, 0.2).height;
          this.vfx.emitWake(ev.x, ev.y, wy, ev.scale, ev.isBow);
          break;
        }
        case 'deck_fire_puff':
          this.vfx.emitDeckFirePuff(ev.x, ev.z, ev.y, ev.severity);
          break;
        case 'sinking_bubble': {
          const wy = this.sim.waves.sample(ev.x, ev.y, this.sim.simTime, 0).height;
          this.vfx.emitWake(
            ev.x + (Math.random() - 0.5) * ev.radius,
            ev.y + (Math.random() - 0.5) * ev.radius,
            wy,
            0.55,
            true
          );
          break;
        }
        case 'rogue_wave_alert':
          this.onBannerAlert?.(
            '⚠️ SÓNG KHỔNG LỒ (ROGUE WAVE) ĐANG ẬP TỚI — XOAY MŨI TÀU ĐỐI ĐẦU SƯỜN SÓNG ĐỂ TRÁNH LẬT!'
          );
          break;
        case 'ammo_incompatible':
          this.onBannerAlert?.(
            `⚠️ ${ev.shipName} dùng pháo nhẹ, KHÔNG tương thích Đạn Nổ (Explosive Shot — chỉ dùng trên Galleon, Frigate, Man-o'-War)!`
          );
          break;
      }
    }
    evs.length = 0;
  }

  private updateDiurnalAtmosphere(): number {
    const env = this.sim.env;
    const h = ((env.timeOfDay % 24) + 24) % 24;
    const sunAngle = ((h - 6) / 12) * Math.PI;
    const sunElev = Math.sin(sunAngle);
    const day = Math.max(0, Math.min(1, (sunElev + 0.12) / 0.72));
    const sunset = Math.min(
      1,
      Math.exp(-Math.pow((h - 17.8) / 1.35, 2)) + Math.exp(-Math.pow((h - 6.2) / 1.25, 2)) * 0.85
    );
    const storm = env.rainIntensity * 0.72;
    const flash = this.vfx.lightningFlash;

    this.sunDir.set(Math.cos(sunAngle) * 0.75, Math.max(0.18, Math.abs(sunElev) * 0.92), -0.45).normalize();
    this.sunLight.position.copy(this.sunDir).multiplyScalar(900);

    // Sky & atmospheric fog color
    let sr = 0.05 + day * 0.50 + sunset * 0.42;
    let sg = 0.11 + day * 0.68 + sunset * 0.14;
    let sb = 0.22 + day * 0.68 - sunset * 0.12;

    sr = sr * (1 - storm * 0.48) + 0.26 * storm * 0.48 + flash * 0.55;
    sg = sg * (1 - storm * 0.46) + 0.32 * storm * 0.46 + flash * 0.6;
    sb = sb * (1 - storm * 0.42) + 0.38 * storm * 0.42 + flash * 0.7;

    this.skyColor.setRGB(Math.min(1, sr), Math.min(1, sg), Math.min(1, sb));
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.skyColor);
    fog.density = 0.00014 + env.fogDensity * 0.0013 + env.rainIntensity * 0.00035;

    this.ambientLight.intensity = 0.36 + day * 0.84 + flash * 0.8 - storm * 0.22;
    this.sunLight.intensity = 0.28 + day * 1.05 + sunset * 0.35 + flash * 1.2 - storm * 0.38;
    if (sunset > 0.25) {
      this.sunLight.color.setRGB(1.0, 0.76, 0.52);
    } else if (day < 0.25) {
      this.sunLight.color.setRGB(0.58, 0.74, 1.0);
    } else {
      this.sunLight.color.setRGB(1.0, 0.96, 0.88);
    }

    return Math.max(1 - day * 1.15, sunset * 0.75, env.rainIntensity * 0.58);
  }

  private updateTelemetryAndAdaptiveDpr(rawDeltaMs: number): void {
    this.telemetryTimer += rawDeltaMs;
    this.dprCheckAccum += rawDeltaMs;

    if (this.telemetryTimer >= 400 && this.ringFilled > 5) {
      this.telemetryTimer = 0;
      let sum = 0;
      let worst = 0;
      for (let i = 0; i < this.ringFilled; i++) {
        const v = this.rawFrameRing[i];
        sum += v;
        if (v > worst) worst = v;
      }
      const avgMs = sum / this.ringFilled;
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;

      this.stats.frameTimeMs = Number(avgMs.toFixed(1));
      this.stats.realFps = Number((1000 / Math.max(1, avgMs)).toFixed(1));
      this.stats.onePercentLowFps = Number((1000 / Math.max(1, worst)).toFixed(1));
      this.stats.drawCalls = this.renderer.info.render.calls;
      this.stats.triangles = this.renderer.info.render.triangles;
      this.stats.activeParticles = this.vfx.activeParticleCount;
      this.stats.currentDpr = Number(this.currentDpr.toFixed(2));
      this.stats.heapMB = mem ? Number((mem.usedJSHeapSize / (1024 * 1024)).toFixed(1)) : 0;
      this.stats.qualityResolved = this.isMobileDevice || this.qualityMode === 'mobile60' ? 'mobile60' : 'high';
    }

    // Adaptive Resolution Scaling (every 1.4s in 'auto' mode): keeps FPS smooth without touching physics!
    if (this.qualityMode === 'auto' && this.dprCheckAccum >= 1400 && this.ringFilled >= 30) {
      this.dprCheckAccum = 0;
      if (this.stats.frameTimeMs > 23.0 && this.currentDpr > this.minDpr + 0.05) {
        this.currentDpr = Math.max(this.minDpr, this.currentDpr - 0.15);
        this.renderer.setPixelRatio(this.currentDpr);
      } else if (this.stats.frameTimeMs < 14.5 && this.currentDpr < this.maxDpr - 0.05) {
        this.currentDpr = Math.min(this.maxDpr, this.currentDpr + 0.1);
        this.renderer.setPixelRatio(this.currentDpr);
      }
    }
  }

  // ==================== PUBLIC DEVELOPER & GAMEPLAY API ====================

  public get env() {
    return this.sim.env;
  }

  public get waves() {
    return this.sim.waves;
  }

  public get ships() {
    return this.sim.ships;
  }

  public getSelectedShip() {
    return this.sim.getPlayerShip();
  }

  public selectShip(id: ShipClassId): void {
    this.sim.selectPlayerShip(id);
    this.controls.state.targetSail = this.sim.getPlayerShip().targetSail;
    this.cameraRig.recenterOnShip();
    this.onStateChange?.();
  }

  public setCameraMode(mode: CameraViewMode): void {
    this.cameraRig.setMode(mode);
    this.onStateChange?.();
  }

  public setSeaState(state: SeaStateId, manualLock = true): void {
    this.sim.waves.setSeaState(state, manualLock);
    this.sim.env.seaState = state;
    this.sim.env.autoSeaState = this.sim.waves.autoSeaTransition;
    this.onStateChange?.();
  }

  public summonRogueWave(): void {
    void this.audio.unlock();
    const p = this.sim.getPlayerShip();
    const beamDeg = ((p.curr.heading * 180) / Math.PI) % 360;
    this.sim.waves.spawnRogueWave(p.curr.x, p.curr.y, beamDeg);
  }

  public applyWeatherPreset(preset: WeatherPresetId): void {
    const env = this.sim.env;
    switch (preset) {
      case 'tropical_noon':
        env.timeOfDay = 11.2;
        env.windSpeed = 0.50;
        this.sim.waves.setSeaState('light', false);
        env.rainIntensity = 0.0;
        env.fogDensity = 0.04;
        break;
      case 'golden_sunset':
        env.timeOfDay = 17.85;
        env.windSpeed = 0.44;
        this.sim.waves.setSeaState('light', false);
        env.rainIntensity = 0.0;
        env.fogDensity = 0.14;
        break;
      case 'moonlit_harbor':
        env.timeOfDay = 22.4;
        env.windSpeed = 0.32;
        this.sim.waves.setSeaState('calm', false);
        env.rainIntensity = 0.0;
        env.fogDensity = 0.16;
        break;
      case 'heavy_storm':
        env.timeOfDay = 19.6;
        env.windSpeed = 0.95;
        this.sim.waves.setSeaState('storm', false);
        env.rainIntensity = 0.95;
        env.fogDensity = 0.34;
        this.triggerLightningNow();
        break;
      case 'dense_fog':
        env.timeOfDay = 7.1;
        env.windSpeed = 0.25;
        this.sim.waves.setSeaState('calm', false);
        env.rainIntensity = 0.0;
        env.fogDensity = 0.85;
        break;
    }
    env.seaState = this.sim.waves.seaState as SeaStateId;
    this.onStateChange?.();
  }

  public triggerLightningNow(): void {
    void this.audio.unlock();
    const p = this.sim.getPlayerShip();
    this.vfx.triggerLightning3D(p.curr.x, p.curr.y);
    this.audio.playThunder();
  }

  public fireSelectedShip(mode: 'single' | 'broadside', ignoreCooldown = false): void {
    void this.audio.unlock();
    const p = this.sim.getPlayerShip();
    const side: 'port' | 'starboard' =
      p.validTargetPortId && !p.validTargetStarboardId ? 'port' : 'starboard';
    this.sim.triggerBroadside(p, side, ignoreCooldown, mode === 'single');
  }

  public hitSelectedShip(): void {
    void this.audio.unlock();
    const p = this.sim.getPlayerShip();
    if (p.isSinking && p.sinkProgress >= 0.95) this.sim.repairShipFull(p);
    this.sim.applyShipDamage(p, 0.18, 0.12, 0.15, 0.15, 0.22);
    this.vfx.emitExplosionAndSplinters(p.curr.x, p.curr.z + 12, p.curr.y, 1.15);
    this.audio.playHullImpact(p.curr.x, p.curr.y, p.loadedAmmo, 1.1);
    this.onStateChange?.();
  }

  public demoWaterSplash(): void {
    void this.audio.unlock();
    const p = this.sim.getPlayerShip();
    const rx = p.curr.x + Math.cos(p.curr.heading) * 145;
    const ry = p.curr.y + Math.sin(p.curr.heading) * 145;
    const wy = this.sim.waves.sample(rx, ry, this.sim.simTime, 0).height;
    this.vfx.emitWaterSplash(rx, wy, ry, 1.25);
    this.audio.playWaterSplash(rx, ry, 1.15);
  }

  public setQualityMode(mode: QualityMode): void {
    this.qualityMode = mode;
    const native = window.devicePixelRatio || 1;
    if (mode === 'mobile60') {
      this.currentDpr = Math.min(native, 1.15);
    } else if (mode === 'high') {
      this.currentDpr = Math.min(native, 1.85);
    } else {
      this.currentDpr = this.isMobileDevice ? Math.min(native, 1.25) : Math.min(native, 1.65);
    }
    this.renderer.setPixelRatio(this.currentDpr);
  }
}
