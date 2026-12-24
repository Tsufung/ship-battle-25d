/**
 * ShipBattle — Complete 2.5D Hand-Painted Naval Physics, Gerstner Waves, Ballistics & Spatial Audio World
 */

import { Application, Assets, Container, FederatedPointerEvent, Graphics, Sprite, Texture } from 'pixi.js';
import { buildRiggingAndVfxTextures, type GeneratedRiggingTextures } from '../art/riggingPainter';
import { NavalAudioEngine } from '../audio/navalAudio';
import { ShipInputController, type MobileControlsDom } from '../input/shipControls';
import {
  BROADSIDE_HALF_ARC_RAD,
  BOW_CHASER_HALF_ARC_RAD,
  MAX_CANNON_RANGE,
  MIN_CANNON_RANGE,
  computeBallisticSolution,
  type BallisticPrediction,
  type MovingTargetState,
} from '../physics/ballistics';
import { NavalCollisionWorld, type ColliderStamp } from '../physics/collisionWorld';
import { GerstnerWaveField, type SeaStateId } from '../physics/gerstnerWaves';
import { OceanShaderRenderer, type BathymetryStamp } from '../shaders/oceanRenderer';
import type {
  EnvironmentState,
  PerformanceStats,
  QualityMode,
  ShipClassId,
  WeatherPresetId,
} from '../types';
import { NavalVfxManager, type BallisticTargetBody } from '../vfx/vfxManager';
import { ShipEntity } from './shipEntity';
import { SHIP_CLASS_ORDER, SHIP_SPECS } from './shipSpecs';

interface SwayingFoliage {
  sprite: Sprite;
  baseRot: number;
  phase: number;
  amp: number;
}

interface MooredBoat {
  sprite: Sprite;
  shadow: Sprite;
  baseX: number;
  baseY: number;
  baseRot: number;
}

interface FishSchool {
  gfx: Graphics;
  cx: number;
  cy: number;
  radius: number;
  angle: number;
  speed: number;
}

interface VillageLantern {
  sprite: Sprite;
  phase: number;
  baseAlpha: number;
}

export class NavalBattleWorld {
  public app!: Application;
  public readonly audio = new NavalAudioEngine();
  public readonly waves = new GerstnerWaveField();
  public readonly collisions = new NavalCollisionWorld();
  public readonly controls = new ShipInputController();

  public env: EnvironmentState = {
    timeOfDay: 11.2,
    autoTimeCycle: false,
    windSpeed: 0.48,
    windAngleDeg: 32,
    waveHeight: 0.32,
    rainIntensity: 0.0,
    fogDensity: 0.06,
    seaState: 'light',
    autoSeaState: true,
  };

  public qualityMode: QualityMode = 'auto';
  private resolvedQuality: 'high' | 'mobile60' = 'high';

  private worldRoot = new Container();
  private underwaterLayer = new Container();
  private islandShadowLayer = new Container();
  private islandTerrainLayer = new Container();
  private bridgeAndPierLayer = new Container();
  private ballisticUnderlayGfx = new Graphics();
  private fleetLayer = new Container();
  private villageAndFoliageLayer = new Container();
  private ballisticOverlayGfx = new Graphics();
  private nightLightingLayer = new Container();

  private ocean!: OceanShaderRenderer;
  public vfx!: NavalVfxManager;
  private rigTex!: GeneratedRiggingTextures;

  public ships: ShipEntity[] = [];
  public selectedShipId: ShipClassId = 'pirate_galleon';
  public cameraFollow = true;
  public fleetPatrol = true;
  public showAimHud = true;
  public lastPrediction: BallisticPrediction | null = null;

  private swayingFoliage: SwayingFoliage[] = [];
  private mooredBoats: MooredBoat[] = [];
  private coralSprites: Array<{ sprite: Sprite; baseScale: number; phase: number }> = [];
  private fishSchools: FishSchool[] = [];
  private villageLanterns: VillageLantern[] = [];
  private lighthouseBeam = new Graphics();

  private camX = -95;
  private camY = 30;
  private camZoom = 0.9;
  private targetZoom = 0.9;
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private camStartX = 0;
  private camStartY = 0;
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;
  private shipPairCrashCooldown = new Map<string, number>();

  private elapsedSec = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  public stats: PerformanceStats = {
    fps: 60,
    frameTimeMs: 16.6,
    activeParticles: 0,
    qualityResolved: 'high',
  };

  public onStateChange?: () => void;
  public onBannerAlert?: (msg: string) => void;

  public async init(
    host: HTMLElement,
    mobileDom: MobileControlsDom,
    onProgress?: (pct: number, label: string) => void
  ): Promise<void> {
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 820;
    this.resolvedQuality = isMobile ? 'mobile60' : 'high';
    const maxDpr = isMobile ? Math.min(window.devicePixelRatio || 1, 1.65) : Math.min(window.devicePixelRatio || 1, 2);

    this.app = new Application();
    await this.app.init({
      resizeTo: host,
      antialias: !isMobile,
      resolution: maxDpr,
      autoDensity: true,
      backgroundColor: 0x07354d,
      powerPreference: 'high-performance',
    });
    host.appendChild(this.app.canvas);

    this.targetZoom = isMobile ? 0.66 : 0.88;
    this.camZoom = this.targetZoom;

    onProgress?.(12, 'Đang tải 36 tranh vẽ tay 2.5D & 31 bản thu âm CC0 thực tế...');
    const [textures] = await Promise.all([
      this.loadAllSprites(onProgress),
      this.audio.preload(),
    ]);

    onProgress?.(78, 'Đang khởi tạo sóng Gerstner, trường va chạm SDF & lưới thân tàu 6DOF...');
    this.rigTex = buildRiggingAndVfxTextures();
    this.ocean = new OceanShaderRenderer();

    this.vfx = new NavalVfxManager(this.rigTex, {
      planks: textures.fx_debris_planks,
      barrels: textures.fx_debris_barrels,
      crateWheel: textures.fx_debris_crate_wheel,
      tornCream: textures.fx_torn_sail_cream,
      tornPirate: textures.fx_torn_sail_pirate,
    });
    this.vfx.setMobileBudget(this.resolvedQuality === 'mobile60');

    // Hook physical projectile impact callbacks -> deterministic damage, recoil impulse & spatial audio!
    this.vfx.onProjectileHitShip = (shipId, ix, iy, bvx, bvy) => {
      this.audio.playHullImpact(ix, iy, 1.0);
      const victim = this.ships.find((s) => s.id === shipId);
      if (victim && victim.sinkProgress < 0.8) {
        // Apply real momentum transfer & roll torque from striking cannonball!
        const invM = 28 / Math.max(85, victim.spec.massTons);
        victim.vx += bvx * 0.035 * invM;
        victim.vy += bvy * 0.035 * invM;
        const rightX = Math.cos(victim.heading);
        const rightY = Math.sin(victim.heading);
        const hitSide = (ix - victim.x) * rightX + (iy - victim.y) * rightY;
        victim.omegaRoll += (hitSide >= 0 ? -1 : 1) * 0.24 * invM;
        victim.setDamage(Math.min(1, victim.damage + 0.13), this.vfx, this.audio);
        this.onStateChange?.();
      }
    };
    this.vfx.onProjectileHitLand = (ix, iy) => {
      this.audio.playHullImpact(ix, iy, 0.72);
    };
    this.vfx.onProjectileSplashWater = (ix, iy) => {
      this.audio.playWaterSplash(ix, iy, 1.0);
    };

    this.waves.onRogueWaveSpawned = () => {
      this.onBannerAlert?.('⚠️ CẢNH BÁO: SÓNG KHỔNG LỒ (ROGUE WAVE) ĐANG ẬP TỚI — HÃY XOAY MŨI TÀU ĐỐI ĐẦU SÓNG ĐỂ TRÁNH LẬT!');
    };

    this.worldRoot.addChild(
      this.ocean.baseMesh,
      this.underwaterLayer,
      this.ocean.surfaceOverlayMesh,
      this.vfx.wakeLayer,
      this.vfx.debrisShadowLayer,
      this.islandShadowLayer,
      this.islandTerrainLayer,
      this.bridgeAndPierLayer,
      this.vfx.debrisLayer,
      this.ballisticUnderlayGfx,
      this.fleetLayer,
      this.villageAndFoliageLayer,
      this.vfx.airVfxLayer,
      this.ballisticOverlayGfx,
      this.vfx.fogLayer,
      this.nightLightingLayer
    );

    this.app.stage.addChild(this.worldRoot, this.vfx.weatherScreenLayer);

    onProgress?.(90, 'Đang tính toán bản đồ va chạm SDF đảo/đá/cầu cảng & hạ thủy 5 chiến hạm...');
    this.buildArchipelagoAndColliders(textures);
    this.buildFiveShipFleet(textures);
    this.selectShip('pirate_galleon');

    this.controls.bind(
      this.app.canvas,
      mobileDom,
      (sx, sy) => this.screenToWorld(sx, sy),
      () => void this.audio.unlock()
    );
    this.setupCameraPointerControls();

    onProgress?.(100, 'Hoàn tất!');

    this.app.ticker.maxFPS = 60;
    this.app.ticker.add((ticker) => {
      const dt = Math.min(0.04, ticker.deltaMS / 1000);
      this.step(dt, ticker.deltaMS);
    });
  }

  public screenToWorld(sx: number, sy: number): [number, number] {
    const wx = (sx - this.app.screen.width * 0.5) / this.camZoom + this.camX;
    const wy = (sy - this.app.screen.height * 0.5) / this.camZoom + this.camY;
    return [wx, wy];
  }

  private async loadAllSprites(onProgress?: (pct: number, label: string) => void): Promise<Record<string, Texture>> {
    const resp = await fetch('./assets/manifest.json');
    const manifest = (await resp.json()) as Record<string, { file: string; w: number; h: number }>;
    const keys = Object.keys(manifest);
    const loaded: Record<string, Texture> = {};

    let done = 0;
    await Promise.all(
      keys.map(async (k) => {
        loaded[k] = await Assets.load<Texture>(`./${manifest[k].file}`);
        done++;
        if (onProgress && done % 6 === 0) {
          onProgress(15 + Math.round((done / keys.length) * 58), `Đang nạp đồ họa 2.5D (${done}/${keys.length})...`);
        }
      })
    );
    return loaded;
  }

  private buildArchipelagoAndColliders(tex: Record<string, Texture>): void {
    const bathStamps: BathymetryStamp[] = [];
    const colliderStamps: ColliderStamp[] = [];

    const addCoralReef = (key: string, x: number, y: number, scale: number, rot: number) => {
      const sp = new Sprite(tex[key]);
      sp.anchor.set(0.5);
      sp.position.set(x, y);
      sp.scale.set(scale);
      sp.rotation = rot;
      sp.tint = 0x9ef0e8;
      sp.alpha = 0.72;
      this.underwaterLayer.addChild(sp);
      this.coralSprites.push({ sprite: sp, baseScale: scale, phase: Math.random() * Math.PI * 2 });
      bathStamps.push({ x, y, rx: 120 * scale * 1.4, ry: 105 * scale * 1.4, kind: 'reef' });
    };

    addCoralReef('env_coral_staghorn', -245, -75, 0.52, 0.2);
    addCoralReef('env_coral_brain_fan', -335, 95, 0.48, -0.35);
    addCoralReef('env_coral_anemone_rock', -185, 290, 0.46, 0.6);
    addCoralReef('env_coral_staghorn', 310, 210, 0.56, -0.5);
    addCoralReef('env_coral_brain_fan', 395, 385, 0.54, 0.4);
    addCoralReef('env_coral_anemone_rock', 655, 205, 0.5, 1.1);
    addCoralReef('env_coral_staghorn', 295, -180, 0.46, -0.8);
    addCoralReef('env_coral_brain_fan', -65, -365, 0.5, 0.15);
    addCoralReef('env_coral_anemone_rock', 85, 420, 0.48, -0.25);
    addCoralReef('env_coral_staghorn', -690, 35, 0.52, 0.9);

    const schoolCenters: Array<[number, number, number]> = [
      [-230, 15, 72],
      [270, 175, 85],
      [-70, -240, 68],
      [180, -90, 95],
    ];
    for (const [cx, cy, rad] of schoolCenters) {
      const fg = new Graphics();
      for (let f = 0; f < 7; f++) {
        const fx = (f - 3) * 9 + (Math.random() - 0.5) * 8;
        const fy = ((f % 3) - 1) * 8 + (Math.random() - 0.5) * 6;
        fg.ellipse(fx, fy, 5.5, 2.1);
        fg.moveTo(fx - 5, fy);
        fg.lineTo(fx - 9, fy - 3);
        fg.lineTo(fx - 9, fy + 3);
        fg.closePath();
      }
      fg.fill({ color: 0x053842, alpha: 0.42 });
      this.underwaterLayer.addChild(fg);
      this.fishSchools.push({
        gfx: fg,
        cx,
        cy,
        radius: rad,
        angle: Math.random() * Math.PI * 2,
        speed: 0.28 + Math.random() * 0.18,
      });
    }

    const addIsland = (key: string, x: number, y: number, scale: number, rot = 0) => {
      const sh = new Sprite(tex[key]);
      sh.anchor.set(0.5);
      sh.position.set(x + 16, y + 20);
      sh.scale.set(scale * 1.01);
      sh.rotation = rot;
      sh.tint = 0x063842;
      sh.alpha = 0.34;
      this.islandShadowLayer.addChild(sh);

      const sp = new Sprite(tex[key]);
      sp.anchor.set(0.5);
      sp.position.set(x, y);
      sp.scale.set(scale);
      sp.rotation = rot;
      this.islandTerrainLayer.addChild(sp);

      bathStamps.push({ x, y, rx: sp.width * 0.52, ry: sp.height * 0.52, rotation: rot, kind: 'island' });
      colliderStamps.push({ sprite: sp, kind: 'island' });
    };

    addIsland('env_island_crescent_bay', -540, -275, 1.38, 0.04);
    addIsland('env_island_village_peninsula', -575, 345, 1.36, -0.05);
    addIsland('env_island_rocky_headland', 590, -295, 1.32, 0.06);
    addIsland('env_island_atoll_sandbank', 565, 345, 1.26, -0.08);
    addIsland('env_beach_cove_small', 845, 25, 0.85, 0.3);

    const addPierOrBridge = (key: string, x: number, y: number, scale: number, rot = 0) => {
      const sh = new Sprite(tex[key]);
      sh.anchor.set(0.5);
      sh.position.set(x + 14, y + 18);
      sh.scale.set(scale);
      sh.rotation = rot;
      sh.tint = 0x04262f;
      sh.alpha = 0.38;
      this.underwaterLayer.addChild(sh);

      const sp = new Sprite(tex[key]);
      sp.anchor.set(0.5);
      sp.position.set(x, y);
      sp.scale.set(scale);
      sp.rotation = rot;
      this.bridgeAndPierLayer.addChild(sp);

      bathStamps.push({ x, y, rx: 68 * scale, ry: 68 * scale, kind: 'pier' });
      colliderStamps.push({ sprite: sp, kind: 'pier' });
    };

    addPierOrBridge('env_wooden_tdock', -390, -205, 0.62, 1.52);
    addPierOrBridge('env_wooden_pier', -365, 260, 0.58, 1.35);
    addPierOrBridge('env_wooden_pier', 445, 285, 0.52, -1.25);
    addPierOrBridge('env_wooden_bridge', -560, 38, 0.82, 1.55);

    const addMooredSampan = (x: number, y: number, scale: number, rot: number) => {
      const sh = new Sprite(tex.env_harbor_sampan);
      sh.anchor.set(0.5);
      sh.scale.set(scale);
      sh.tint = 0x04242c;
      sh.alpha = 0.35;
      this.underwaterLayer.addChild(sh);

      const sp = new Sprite(tex.env_harbor_sampan);
      sp.anchor.set(0.5);
      sp.scale.set(scale);
      sp.position.set(x, y);
      sp.rotation = rot;
      this.bridgeAndPierLayer.addChild(sp);
      this.mooredBoats.push({ sprite: sp, shadow: sh, baseX: x, baseY: y, baseRot: rot });
      colliderStamps.push({ sprite: sp, kind: 'pier' });
    };

    addMooredSampan(-325, -155, 0.36, 0.25);
    addMooredSampan(-315, 215, 0.34, -0.38);
    addMooredSampan(395, 245, 0.33, 0.62);

    const addLantern = (x: number, y: number, scale = 1.05, baseAlpha = 0.85) => {
      const l = new Sprite(this.rigTex.glowHalo);
      l.anchor.set(0.5);
      l.blendMode = 'add';
      l.position.set(x, y);
      l.scale.set(scale);
      l.alpha = 0;
      this.nightLightingLayer.addChild(l);
      this.villageLanterns.push({ sprite: l, phase: Math.random() * Math.PI * 2, baseAlpha });
    };

    const propsToSort: Array<{ ySort: number; sprite: Sprite }> = [];
    const addBuildingOrProp = (
      key: string,
      x: number,
      y: number,
      scale: number,
      isHardRock = false,
      lanternOffset?: [number, number]
    ) => {
      const sh = new Sprite(tex[key]);
      sh.anchor.set(0.5, 0.82);
      sh.position.set(x + 10, y + 8);
      sh.scale.set(scale, scale * 0.88);
      sh.tint = 0x16120e;
      sh.alpha = 0.26;
      this.islandTerrainLayer.addChild(sh);

      const sp = new Sprite(tex[key]);
      sp.anchor.set(0.5, 0.82);
      sp.position.set(x, y);
      sp.scale.set(scale);
      propsToSort.push({ ySort: y, sprite: sp });

      if (isHardRock) {
        colliderStamps.push({ sprite: sp, kind: 'rock' });
      }
      if (lanternOffset) {
        addLantern(x + lanternOffset[0], y + lanternOffset[1], 1.15, 0.9);
      }
    };

    addBuildingOrProp('env_tavern_terracotta', -560, -330, 0.52, false, [8, -28]);
    addBuildingOrProp('env_warehouse_timber', -455, -355, 0.48, false, [-12, -22]);
    addBuildingOrProp('env_house_thatch', -675, -245, 0.46, false, [18, -32]);
    addBuildingOrProp('env_cargo_barrels', -445, -235, 0.36);
    addBuildingOrProp('env_cliff_boulder', -720, -365, 0.56, true);

    addBuildingOrProp('env_house_thatch', -525, 255, 0.48, false, [16, -30]);
    addBuildingOrProp('env_tavern_terracotta', -635, 365, 0.5, false, [0, -26]);
    addBuildingOrProp('env_house_thatch', -485, 445, 0.45, false, [15, -28]);
    addBuildingOrProp('env_cargo_barrels', -435, 285, 0.35);
    addBuildingOrProp('env_cliff_boulder', -735, 440, 0.54, true);
    addBuildingOrProp('env_sea_rocks', -390, 485, 0.48, true);

    addBuildingOrProp('env_lighthouse_tower', 635, -335, 0.64, true, [0, -148]);
    addBuildingOrProp('env_warehouse_timber', 525, -275, 0.44, false, [0, -22]);
    addBuildingOrProp('env_cliff_boulder', 735, -245, 0.58, true);
    addBuildingOrProp('env_sea_rocks', 425, -165, 0.46, true);

    addBuildingOrProp('env_house_thatch', 585, 330, 0.44, false, [14, -28]);
    addBuildingOrProp('env_cargo_barrels', 510, 315, 0.36);
    addBuildingOrProp('env_sea_rocks', 695, 425, 0.5, true);

    addLantern(-350, -205, 0.85, 0.8);
    addLantern(-560, 38, 0.92, 0.82);
    addLantern(-330, 255, 0.82, 0.78);

    const addFoliage = (key: string, x: number, y: number, scale: number, amp = 0.045) => {
      const sp = new Sprite(tex[key]);
      sp.anchor.set(0.5, 0.88);
      sp.position.set(x, y);
      sp.scale.set(scale);
      propsToSort.push({ ySort: y + 2, sprite: sp });
      this.swayingFoliage.push({
        sprite: sp,
        baseRot: (Math.random() - 0.5) * 0.08,
        phase: Math.random() * Math.PI * 2,
        amp,
      });
    };

    addFoliage('env_palms_triple', -650, -370, 0.58);
    addFoliage('env_palm_single', -400, -395, 0.52);
    addFoliage('env_jungle_bush', -610, -185, 0.46, 0.025);
    addFoliage('env_palms_triple', -695, 275, 0.58);
    addFoliage('env_palm_single', -560, 485, 0.54);
    addFoliage('env_jungle_bush', -615, 235, 0.44, 0.025);
    addFoliage('env_palms_triple', 530, -395, 0.56);
    addFoliage('env_palm_single', 725, -340, 0.5);
    addFoliage('env_jungle_bush', 625, -215, 0.45, 0.025);
    addFoliage('env_palms_triple', 635, 275, 0.55);
    addFoliage('env_palm_single', 515, 425, 0.5);
    addFoliage('env_palm_single', 845, 18, 0.46);

    propsToSort.sort((a, b) => a.ySort - b.ySort);
    for (const item of propsToSort) {
      this.villageAndFoliageLayer.addChild(item.sprite);
    }

    this.lighthouseBeam.blendMode = 'add';
    this.lighthouseBeam.position.set(635, -483);
    this.lighthouseBeam.moveTo(0, 0);
    this.lighthouseBeam.lineTo(680, -110);
    this.lighthouseBeam.lineTo(680, 110);
    this.lighthouseBeam.closePath();
    this.lighthouseBeam.fill({ color: 0xffe49c, alpha: 0.16 });
    this.lighthouseBeam.visible = false;
    this.nightLightingLayer.addChild(this.lighthouseBeam);

    this.ocean.bakeBathymetry(bathStamps);
    // Build pixel-accurate Signed Distance Field from all solid islands, rocks, piers & bridge!
    this.collisions.buildFromSprites(this.app.renderer, colliderStamps);
  }

  private buildFiveShipFleet(tex: Record<string, Texture>): void {
    const dmgAssets = {
      breachHole: tex.fx_breach_hole,
      floodedCrater: tex.fx_flooded_crater,
      scorchedPlanks: tex.fx_scorched_planks,
      snappedMast: tex.fx_snapped_mast,
      tornSailCream: tex.fx_torn_sail_cream,
      tornSailPirate: tex.fx_torn_sail_pirate,
    };

    const fleetSetup: Array<{
      id: ShipClassId;
      x: number;
      y: number;
      heading: number;
      waypoints: Array<[number, number]>;
    }> = [
      {
        id: 'pirate_galleon',
        x: -115,
        y: 55,
        heading: 0.25,
        waypoints: [
          [-55, -230],
          [175, -135],
          [155, 165],
          [-95, 225],
          [-185, -10],
        ],
      },
      {
        id: 'royal_frigate',
        x: 165,
        y: -65,
        heading: -2.4,
        waypoints: [
          [200, 195],
          [-35, 315],
          [-175, 85],
          [25, -275],
          [245, -120],
        ],
      },
      {
        id: 'man_o_war',
        x: -15,
        y: 410,
        heading: 1.15,
        waypoints: [
          [245, 510],
          [305, 45],
          [95, -475],
          [-265, -480],
          [-225, 210],
        ],
      },
      {
        id: 'pirate_brigantine',
        x: -215,
        y: -215,
        heading: 0.75,
        waypoints: [
          [-65, -420],
          [285, -420],
          [315, -55],
          [40, 135],
          [-225, -45],
        ],
      },
      {
        id: 'corsair_schooner',
        x: 275,
        y: 125,
        heading: -0.45,
        waypoints: [
          [225, -250],
          [-105, -155],
          [-75, 175],
          [205, 305],
          [345, 60],
        ],
      },
    ];

    for (const cfg of fleetSetup) {
      const spec = SHIP_SPECS[cfg.id];
      const ship = new ShipEntity(
        cfg.id,
        spec,
        tex[spec.spriteKey],
        this.rigTex,
        dmgAssets,
        cfg.x,
        cfg.y,
        cfg.heading
      );
      ship.waypoints = cfg.waypoints;

      ship.root.eventMode = 'static';
      ship.root.cursor = 'pointer';
      ship.root.on('pointertap', (e: FederatedPointerEvent) => {
        e.stopPropagation();
        this.selectShip(cfg.id);
      });

      this.underwaterLayer.addChild(ship.seabedShadow);
      this.fleetLayer.addChild(ship.root);
      this.nightLightingLayer.addChild(ship.lanternLayer);
      this.ships.push(ship);
    }
  }

  private setupCameraPointerControls(): void {
    const canvas = this.app.canvas;

    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.9 : 1.11;
        this.targetZoom = Math.max(0.42, Math.min(1.85, this.targetZoom * factor));
      },
      { passive: false }
    );

    canvas.addEventListener('pointerdown', (e) => {
      void this.audio.unlock();
      // Right-click or middle-click drag on PC, or 2-finger pinch / 1-finger canvas drag outside joysticks
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 1) {
        this.isDragging = true;
        this.dragStartX = e.clientX;
        this.dragStartY = e.clientY;
        this.camStartX = this.camX;
        this.camStartY = this.camY;
      } else if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        this.pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.pinchStartZoom = this.targetZoom;
        this.isDragging = false;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.activePointers.has(e.pointerId)) return;
      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.activePointers.size === 2) {
        const pts = Array.from(this.activePointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.pinchStartDist > 12) {
          this.targetZoom = Math.max(0.42, Math.min(1.85, this.pinchStartZoom * (dist / this.pinchStartDist)));
        }
        return;
      }

      if (this.isDragging && this.activePointers.size === 1) {
        const dx = e.clientX - this.dragStartX;
        const dy = e.clientY - this.dragStartY;
        if (Math.hypot(dx, dy) > 9) {
          this.cameraFollow = false;
          this.camX = Math.max(-1450, Math.min(1450, this.camStartX - dx / this.camZoom));
          this.camY = Math.max(-1050, Math.min(1050, this.camStartY - dy / this.camZoom));
          this.onStateChange?.();
        }
      }
    });

    const endPointer = (e: PointerEvent) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size === 0) this.isDragging = false;
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);
  }

  public getSelectedShip(): ShipEntity {
    return this.ships.find((s) => s.spec.id === this.selectedShipId) || this.ships[0];
  }

  public selectShip(id: ShipClassId): void {
    this.selectedShipId = id;
    for (const s of this.ships) {
      s.isPlayerControlled = s.spec.id === id;
    }
    const sel = this.getSelectedShip();
    this.controls.state.throttle = sel.throttle;
    this.controls.state.manualOverride = false;
    this.cameraFollow = true;
    this.onStateChange?.();
  }

  public setFleetPatrol(enabled: boolean): void {
    this.fleetPatrol = enabled;
    for (const s of this.ships) {
      s.patrolEnabled = enabled;
    }
    if (enabled) {
      this.controls.state.manualOverride = false;
    }
    this.onStateChange?.();
  }

  public setSeaState(state: SeaStateId, manualLock = true): void {
    this.waves.setSeaState(state, manualLock);
    this.env.seaState = state;
    this.env.autoSeaState = this.waves.autoSeaTransition;
    this.onStateChange?.();
  }

  public summonRogueWave(): void {
    void this.audio.unlock();
    const sel = this.getSelectedShip();
    // Aim Rogue Wave perpendicular to the selected flagship's beam by default so user can witness violent broadside roll/capsize or steer bow-in!
    const beamAngleDeg = ((sel.heading * 180) / Math.PI) % 360;
    this.waves.spawnRogueWave(sel.x, sel.y, beamAngleDeg);
  }

  public applyWeatherPreset(preset: WeatherPresetId): void {
    switch (preset) {
      case 'tropical_noon':
        this.env.timeOfDay = 11.4;
        this.env.windSpeed = 0.46;
        this.waves.setSeaState('light', false);
        this.env.rainIntensity = 0.0;
        this.env.fogDensity = 0.04;
        break;
      case 'golden_sunset':
        this.env.timeOfDay = 17.85;
        this.env.windSpeed = 0.42;
        this.waves.setSeaState('light', false);
        this.env.rainIntensity = 0.0;
        this.env.fogDensity = 0.14;
        break;
      case 'moonlit_harbor':
        this.env.timeOfDay = 22.4;
        this.env.windSpeed = 0.30;
        this.waves.setSeaState('calm', false);
        this.env.rainIntensity = 0.0;
        this.env.fogDensity = 0.18;
        break;
      case 'heavy_storm':
        this.env.timeOfDay = 19.6;
        this.env.windSpeed = 0.95;
        this.waves.setSeaState('storm', false);
        this.env.rainIntensity = 0.95;
        this.env.fogDensity = 0.36;
        this.triggerLightningNow();
        break;
      case 'dense_fog':
        this.env.timeOfDay = 7.1;
        this.env.windSpeed = 0.22;
        this.waves.setSeaState('calm', false);
        this.env.rainIntensity = 0.0;
        this.env.fogDensity = 0.88;
        break;
    }
    this.env.seaState = this.waves.seaState;
    this.onStateChange?.();
  }

  public triggerLightningNow(): void {
    void this.audio.unlock();
    this.vfx.triggerLightning(this.app.screen.width, this.app.screen.height);
    this.audio.playThunder();
  }

  public fireSelectedShip(mode: 'single' | 'broadside', ignoreCooldown = false): void {
    void this.audio.unlock();
    const attacker = this.getSelectedShip();
    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * this.env.windSpeed * 44;
    const windVy = Math.sin(windRad) * this.env.windSpeed * 44;

    let aimX = this.controls.state.aimWorldX;
    let aimY = this.controls.state.aimWorldY;

    // If explicitly triggered from Director HUD button, aim toward current reticle or nearest ship
    if (ignoreCooldown) {
      let nearest: ShipEntity | null = null;
      let bestD = Infinity;
      for (const s of this.ships) {
        if (s === attacker || s.sinkProgress > 0.7) continue;
        const d = Math.hypot(s.x - attacker.x, s.y - attacker.y);
        if (d < bestD) { bestD = d; nearest = s; }
      }
      if (nearest && bestD < MAX_CANNON_RANGE) {
        aimX = nearest.x + nearest.vx * 0.55;
        aimY = nearest.y + nearest.vy * 0.55;
      }
    }

    attacker.firePhysicalSalvo(mode, aimX, aimY, windVx, windVy, this.vfx, this.audio, ignoreCooldown);
  }

  public hitSelectedShip(): void {
    void this.audio.unlock();
    const target = this.getSelectedShip();
    if (target.isSinking && target.sinkProgress >= 0.95) target.repairFull();

    const ang = Math.random() * Math.PI * 2;
    const dist = 240;
    const sx = target.x + Math.cos(ang) * dist;
    const sy = target.y + Math.sin(ang) * dist;
    const sz = 14;

    const flightT = dist / 390;
    const tx = target.x + target.vx * flightT;
    const ty = target.y + target.vy * flightT;
    const bvx = (tx - sx) / flightT;
    const bvy = (ty - sy) / flightT;
    const bvz = 0.5 * 380 * flightT - 10;

    this.audio.playCannonFire(sx, sy, 0.85);
    this.vfx.spawnPhysicalCannonShot('__enemy_battery__', sx, sy, sz, bvx, bvy, bvz);
  }

  public demoWaterSplash(): void {
    void this.audio.unlock();
    const ship = this.getSelectedShip();
    const rightX = Math.cos(ship.heading);
    const rightY = Math.sin(ship.heading);
    const tx = ship.x + rightX * 195;
    const ty = ship.y + rightY * 195;
    this.vfx.spawnWaterSplash(tx, ty, 1.25);
    this.audio.playWaterSplash(tx, ty, 1.15);
  }

  public setQualityMode(mode: QualityMode): void {
    this.qualityMode = mode;
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || window.innerWidth < 820;
    this.resolvedQuality = mode === 'auto' ? (isMobile ? 'mobile60' : 'high') : mode;
    this.vfx.setMobileBudget(this.resolvedQuality === 'mobile60');
    const maxDpr =
      this.resolvedQuality === 'mobile60'
        ? Math.min(window.devicePixelRatio || 1, 1.5)
        : Math.min(window.devicePixelRatio || 1, 2);
    this.app.renderer.resolution = maxDpr;
  }

  public zoomBy(factor: number): void {
    this.targetZoom = Math.max(0.42, Math.min(1.85, this.targetZoom * factor));
  }

  /**
   * 100% Hard Non-Penetrating Ship-to-Ship Multi-Sphere Capsule Rigid-Body Solver
   */
  private resolveShipToShipRigidCollisions(dt: number): void {
    void dt;
    const offsets = [-0.58, 0, 0.58];

    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < this.ships.length; i++) {
        const A = this.ships[i];
        if (!A.root.visible || A.sinkProgress > 0.8) continue;
        const rA = A.spec.hullHalfWidth * A.spec.worldScale * 0.88;
        const lA = A.spec.hullHalfLength * A.spec.worldScale;
        const fwdAx = Math.sin(A.heading);
        const fwdAy = -Math.cos(A.heading);

        for (let j = i + 1; j < this.ships.length; j++) {
          const B = this.ships[j];
          if (!B.root.visible || B.sinkProgress > 0.8) continue;
          const rB = B.spec.hullHalfWidth * B.spec.worldScale * 0.88;
          const lB = B.spec.hullHalfLength * B.spec.worldScale;
          const fwdBx = Math.sin(B.heading);
          const fwdBy = -Math.cos(B.heading);

          // Broadphase check
          if (Math.hypot(B.x - A.x, B.y - A.y) > lA + lB + rA + rB) continue;

          const totalMass = A.spec.massTons + B.spec.massTons;
          const wA = B.spec.massTons / totalMass;
          const wB = A.spec.massTons / totalMass;

          for (const oa of offsets) {
            const radA = rA * (1 - Math.abs(oa) * 0.22);
            const pax = A.x + fwdAx * (oa * lA);
            const pay = A.y + fwdAy * (oa * lA);

            for (const ob of offsets) {
              const radB = rB * (1 - Math.abs(ob) * 0.22);
              const pbx = B.x + fwdBx * (ob * lB);
              const pby = B.y + fwdBy * (ob * lB);

              const dx = pbx - pax;
              const dy = pby - pay;
              const dist = Math.hypot(dx, dy);
              const minD = radA + radB;

              if (dist > 0.001 && dist < minD) {
                const overlap = minD - dist;
                const nx = dx / dist;
                const ny = dy / dist;

                // Hard mass-weighted positional separation -> ZERO ship overlap!
                A.x -= nx * overlap * wA;
                A.y -= ny * overlap * wA;
                B.x += nx * overlap * wB;
                B.y += ny * overlap * wB;

                if (iter === 0) {
                  const rvx = B.vx - A.vx;
                  const rvy = B.vy - A.vy;
                  const vn = rvx * nx + rvy * ny;
                  if (vn < 0) {
                    const e = 0.28;
                    const jImp = -(1 + e) * vn;
                    A.vx -= nx * jImp * wA;
                    A.vy -= ny * jImp * wA;
                    B.vx += nx * jImp * wB;
                    B.vy += ny * jImp * wB;

                    // Angular yaw & heeling roll impulse from ramming contact!
                    const armAx = pax - A.x;
                    const armAy = pay - A.y;
                    const armBx = pbx - B.x;
                    const armBy = pby - B.y;
                    A.omegaYaw -= ((armAx * ny - armAy * nx) * jImp * wA) / (lA * lA * 0.9);
                    B.omegaYaw += ((armBx * ny - armBy * nx) * jImp * wB) / (lB * lB * 0.9);
                    A.omegaRoll -= 0.16 * wA * (jImp / 25);
                    B.omegaRoll += 0.16 * wB * (jImp / 25);

                    const pairKey = `${A.id}_${B.id}`;
                    const lastT = this.shipPairCrashCooldown.get(pairKey) || -10;
                    const closingSpd = Math.abs(vn);
                    if (closingSpd > 12 && this.elapsedSec - lastT > 0.65) {
                      this.shipPairCrashCooldown.set(pairKey, this.elapsedSec);
                      const cx = (pax + pbx) * 0.5;
                      const cy = (pay + pby) * 0.5;
                      const sev = Math.min(1.4, closingSpd / 36);
                      this.vfx.spawnWoodSplinters(cx, cy, Math.max(4, Math.round(7 * sev)));
                      this.vfx.cameraShake = Math.max(this.vfx.cameraShake, 4.5 * sev);
                      this.audio.playCollisionCrash(cx, cy, sev);
                      A.setDamage(Math.min(1, A.damage + 0.11 * sev * wA * 1.6), this.vfx, this.audio);
                      B.setDamage(Math.min(1, B.damage + 0.11 * sev * wB * 1.6), this.vfx, this.audio);
                      this.onStateChange?.();
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  /**
   * Renders Physical Ballistic Firing Sectors, Live Wave-Tilted Parabolic Arc,
   * Predicted Impact Splash Ring, and Moving Target Lead Indicator ("Ngam don dau")
   */
  private drawBallisticAimHud(flagship: ShipEntity): void {
    this.ballisticUnderlayGfx.clear();
    this.ballisticOverlayGfx.clear();

    if (!this.showAimHud || !flagship.root.visible || flagship.isCapsized || flagship.sinkProgress > 0.5) {
      this.lastPrediction = null;
      return;
    }

    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windVx = Math.cos(windRad) * this.env.windSpeed * 44;
    const windVy = Math.sin(windRad) * this.env.windSpeed * 44;

    const movingTargets: MovingTargetState[] = [];
    for (const s of this.ships) {
      if (s === flagship || s.sinkProgress > 0.7) continue;
      movingTargets.push({
        id: s.id,
        x: s.x,
        y: s.y,
        vx: s.vx,
        vy: s.vy,
        radius: s.spec.hullHalfLength * s.spec.worldScale * 0.6,
      });
    }

    const pred = computeBallisticSolution(
      flagship.getBallisticPose(),
      this.controls.state.aimWorldX,
      this.controls.state.aimWorldY,
      windVx,
      windVy,
      movingTargets
    );
    this.lastPrediction = pred;

    const reloadPct = flagship.getReloadProgress(pred.sector);
    const ready = reloadPct >= 0.999 && pred.inRangeAndArc;

    // 1. Draw Broadside Firing Cones on sea surface (`Pham vi phao`)
    const drawSectorCone = (centerAngleWorld: number, halfArc: number, isActive: boolean) => {
      const a0 = centerAngleWorld - halfArc;
      const a1 = centerAngleWorld + halfArc;
      const col = isActive ? (ready ? 0x36e2c6 : 0xe8a647) : 0x8bb8c4;
      const fillAlpha = isActive ? 0.08 : 0.025;
      const strokeAlpha = isActive ? 0.34 : 0.12;

      this.ballisticUnderlayGfx.moveTo(
        flagship.x + Math.cos(a0) * MIN_CANNON_RANGE,
        flagship.y + Math.sin(a0) * MIN_CANNON_RANGE
      );
      this.ballisticUnderlayGfx.arc(flagship.x, flagship.y, MAX_CANNON_RANGE, a0, a1, false);
      this.ballisticUnderlayGfx.arc(flagship.x, flagship.y, MIN_CANNON_RANGE, a1, a0, true);
      this.ballisticUnderlayGfx.closePath();
      this.ballisticUnderlayGfx.fill({ color: col, alpha: fillAlpha });
      this.ballisticUnderlayGfx.stroke({ width: 1.3, color: col, alpha: strokeAlpha });
    };

    // Ship heading 0 = -Y (-PI/2 in standard atan2): Starboard beam = heading + 0, Port beam = heading + PI, Bow = heading - PI/2
    drawSectorCone(flagship.heading, BROADSIDE_HALF_ARC_RAD, pred.sector === 'starboard');
    drawSectorCone(flagship.heading + Math.PI, BROADSIDE_HALF_ARC_RAD, pred.sector === 'port');
    if (flagship.spec.hasBowChaser) {
      drawSectorCone(flagship.heading - Math.PI * 0.5, BOW_CHASER_HALF_ARC_RAD, pred.sector === 'bow');
    }

    // 2. Draw 3D Parabolic Trajectory Curve (`Quy dao du kien`)
    const arcCol = ready ? 0x6dfce4 : 0xf4b961;
    if (pred.arcPoints.length > 1) {
      for (let i = 1; i < pred.arcPoints.length; i++) {
        if (i % 2 === 1) {
          this.ballisticOverlayGfx.moveTo(pred.arcPoints[i - 1][0], pred.arcPoints[i - 1][1]);
          this.ballisticOverlayGfx.lineTo(pred.arcPoints[i][0], pred.arcPoints[i][1]);
        }
      }
      this.ballisticOverlayGfx.stroke({ width: 2.1, color: arcCol, alpha: pred.inRangeAndArc ? 0.78 : 0.35 });
    }

    // 3. Draw Wave-Tilted Predicted Impact Splash Ellipse (`Diem roi du kien` — moves physically with ship roll!)
    this.ballisticUnderlayGfx.ellipse(pred.impactX, pred.impactY, 22, 16);
    this.ballisticUnderlayGfx.fill({ color: arcCol, alpha: 0.14 });
    this.ballisticUnderlayGfx.stroke({ width: 2.2, color: arcCol, alpha: 0.85 });
    this.ballisticUnderlayGfx.circle(pred.impactX, pred.impactY, 4);
    this.ballisticUnderlayGfx.fill({ color: 0xffffff, alpha: 0.9 });

    // 4. Draw Cursor Aim Reticle (`Tam ngam`) + Reload Progress Ring
    const ax = this.controls.state.aimWorldX;
    const ay = this.controls.state.aimWorldY;
    this.ballisticOverlayGfx.circle(ax, ay, 14);
    this.ballisticOverlayGfx.stroke({ width: 1.4, color: 0xf5d487, alpha: 0.65 });
    if (reloadPct < 0.999) {
      this.ballisticOverlayGfx.arc(ax, ay, 17, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * reloadPct);
      this.ballisticOverlayGfx.stroke({ width: 2.6, color: 0xffa447, alpha: 0.9 });
    }
    this.ballisticOverlayGfx.moveTo(ax - 19, ay);
    this.ballisticOverlayGfx.lineTo(ax - 8, ay);
    this.ballisticOverlayGfx.moveTo(ax + 8, ay);
    this.ballisticOverlayGfx.lineTo(ax + 19, ay);
    this.ballisticOverlayGfx.moveTo(ax, ay - 19);
    this.ballisticOverlayGfx.lineTo(ax, ay - 8);
    this.ballisticOverlayGfx.moveTo(ax, ay + 8);
    this.ballisticOverlayGfx.lineTo(ax, ay + 19);
    this.ballisticOverlayGfx.stroke({ width: 1.5, color: 0xf5d487, alpha: 0.8 });

    // 5. Draw Predictive Target Lead Indicator (`Ngam don dau`) for Moving Target Ship!
    if (pred.leadTarget) {
      const lt = pred.leadTarget;
      this.ballisticOverlayGfx.moveTo(lt.currentX, lt.currentY);
      this.ballisticOverlayGfx.lineTo(lt.leadX, lt.leadY);
      this.ballisticOverlayGfx.stroke({ width: 1.5, color: 0x7be9ff, alpha: 0.55 });

      // Diamond Lead Marker where player should align their predicted impact ring
      const d = 12;
      this.ballisticOverlayGfx.moveTo(lt.leadX, lt.leadY - d);
      this.ballisticOverlayGfx.lineTo(lt.leadX + d, lt.leadY);
      this.ballisticOverlayGfx.lineTo(lt.leadX, lt.leadY + d);
      this.ballisticOverlayGfx.lineTo(lt.leadX - d, lt.leadY);
      this.ballisticOverlayGfx.closePath();
      this.ballisticOverlayGfx.stroke({ width: 2.2, color: 0x7be9ff, alpha: 0.92 });
      this.ballisticOverlayGfx.circle(lt.leadX, lt.leadY, 3);
      this.ballisticOverlayGfx.fill({ color: 0xffffff, alpha: 0.95 });
    }
  }

  private step(dt: number, deltaMS: number): void {
    this.elapsedSec += dt;

    if (this.env.autoTimeCycle) {
      this.env.timeOfDay = (this.env.timeOfDay + dt * 0.45) % 24;
    }

    const flagship = this.getSelectedShip();

    // 1. Update Unified Gerstner Wave Spectrum & Rare Rogue Wave
    this.waves.autoSeaTransition = this.env.autoSeaState;
    this.waves.update(dt, this.env.windAngleDeg, this.env.windSpeed, flagship.x, flagship.y);
    this.env.waveHeight = this.waves.currentWaveIntensity;
    this.env.seaState = this.waves.seaState;

    // 2. Sync Ocean GLSL Shaders with Exact Gerstner + Rogue Wave Parameters
    this.ocean.update(this.elapsedSec, this.env, this.waves, this.vfx.lightningFlash);

    // 3. Update PC (WASD + Mouse) & Mobile Multi-Touch (Dual Joysticks + Fire) Controller
    const activeSector = this.lastPrediction?.sector ?? 'starboard';
    const reloadPct = flagship.getReloadProgress(activeSector);
    this.controls.update(dt, flagship.x, flagship.y, reloadPct, (sx, sy) => this.screenToWorld(sx, sy));

    if (this.controls.state.manualOverride) {
      flagship.isPlayerControlled = true;
      flagship.throttle = this.controls.state.throttle;
      flagship.rudderAngle = this.controls.state.rudder;
    } else {
      // Allow AI patrol until player touches WASD or Left Joystick
      flagship.isPlayerControlled = false;
    }

    if (this.controls.consumeFireTrigger()) {
      this.fireSelectedShip('broadside', false);
    }

    // 4. Underwater Coral Shimmer, Fish Schools, Moored Boats (riding Gerstner waves!) & Palms
    for (const c of this.coralSprites) {
      const pulse = 1 + Math.sin(this.elapsedSec * 1.6 + c.phase) * (0.015 + this.env.waveHeight * 0.02);
      c.sprite.scale.set(c.baseScale * pulse, c.baseScale / pulse);
    }
    for (const fs of this.fishSchools) {
      fs.angle += fs.speed * dt;
      fs.gfx.position.set(fs.cx + Math.cos(fs.angle) * fs.radius, fs.cy + Math.sin(fs.angle * 0.85) * (fs.radius * 0.65));
      fs.gfx.rotation = fs.angle + Math.PI * 0.5;
    }

    const windRad = (this.env.windAngleDeg * Math.PI) / 180;
    const windPush = Math.cos(windRad) * this.env.windSpeed * 0.08;

    for (const mb of this.mooredBoats) {
      const ws = this.waves.sample(mb.baseX, mb.baseY, this.elapsedSec, 0.55);
      mb.sprite.position.set(mb.baseX + ws.slopeX * 6, mb.baseY - ws.height * 0.45);
      mb.sprite.rotation = mb.baseRot + ws.slopeX * 0.25;
      mb.shadow.position.set(mb.sprite.x + 9, mb.sprite.y + 12 + ws.height * 0.4);
      mb.shadow.rotation = mb.sprite.rotation;
    }

    for (const pf of this.swayingFoliage) {
      const sway = Math.sin(this.elapsedSec * (1.9 + this.env.windSpeed * 3.4) + pf.phase) * pf.amp * (0.4 + this.env.windSpeed * 1.6);
      pf.sprite.rotation = pf.baseRot + windPush + sway;
    }

    // 5. Step 6DOF Buoyancy, Propulsion & Hard Land/Rock/Pier SDF Collision on All 5 Ships
    for (const ship of this.ships) {
      ship.update(dt, this.elapsedSec, this.env, this.waves, this.collisions, this.vfx, this.audio);
    }

    // 6. Step Hard Non-Penetrating Ship-to-Ship Capsule Rigid-Body Collisions!
    this.resolveShipToShipRigidCollisions(dt);

    // 7. Draw Ballistic Firing Sectors, Parabolic Trajectory, Wave-Tilted Impact Ring & Target Lead!
    this.drawBallisticAimHud(flagship);

    // 8. Step 3D Newtonian Projectiles, Splashes, Wreckage, Rain, Fog & Lightning
    const targetBodies: BallisticTargetBody[] = this.ships.map((s) => ({
      id: s.id,
      x: s.x,
      y: s.y,
      z: s.z,
      heading: s.heading,
      halfWidthWorld: s.spec.hullHalfWidth * s.spec.worldScale,
      halfLengthWorld: s.spec.hullHalfLength * s.spec.worldScale,
      isSunk: !s.root.visible || s.sinkProgress > 0.78,
    }));

    this.vfx.update(
      dt,
      this.elapsedSec,
      this.env,
      this.waves,
      this.collisions,
      targetBodies,
      this.app.screen.width,
      this.app.screen.height,
      () => this.audio.playThunder()
    );

    // 9. Atmospheric Diurnal / Storm Color Grading & Night Lanterns
    this.applyAtmosphericLighting();

    // 10. Camera Follow & Listener Spatial Audio Pose
    this.camZoom += (this.targetZoom - this.camZoom) * Math.min(1, dt * 8.5);
    if (this.cameraFollow && flagship) {
      this.camX += (flagship.x - this.camX) * Math.min(1, dt * 4.2);
      this.camY += (flagship.y - this.camY) * Math.min(1, dt * 4.2);
    }

    const shakeX = (Math.random() - 0.5) * this.vfx.cameraShake * 1.4;
    const shakeY = (Math.random() - 0.5) * this.vfx.cameraShake * 1.4;

    this.worldRoot.scale.set(this.camZoom);
    this.worldRoot.position.set(
      this.app.screen.width * 0.5 - this.camX * this.camZoom + shakeX,
      this.app.screen.height * 0.5 - this.camY * this.camZoom + shakeY
    );

    this.audio.setListenerPose(this.camX, this.camY, this.camZoom);
    const wAtListener = this.waves.sample(this.camX, this.camY, this.elapsedSec, 0);
    this.audio.update(dt, {
      windSpeed: this.env.windSpeed,
      waveHeight: this.waves.currentWaveIntensity,
      rainIntensity: this.env.rainIntensity,
      rogueProximity: wAtListener.rogueFactor,
      floodingSeverity: flagship.isSinking ? 1 - flagship.sinkProgress * 0.5 : flagship.floodWater,
    });

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.45) {
      this.stats.fps = Math.min(60, Math.round(this.fpsFrames / this.fpsAccum));
      this.stats.frameTimeMs = Number(deltaMS.toFixed(1));
      this.stats.activeParticles = this.vfx.activeParticleCount;
      this.stats.qualityResolved = this.resolvedQuality;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }

  private applyAtmosphericLighting(): void {
    const h = ((this.env.timeOfDay % 24) + 24) % 24;
    const sunElev = Math.sin(((h - 6) / 12) * Math.PI);
    const day = Math.max(0, Math.min(1, (sunElev + 0.12) / 0.72));
    const sunset = Math.min(
      1,
      Math.exp(-Math.pow((h - 17.8) / 1.35, 2)) + Math.exp(-Math.pow((h - 6.2) / 1.25, 2)) * 0.85
    );
    const storm = this.env.rainIntensity * 0.65;
    const flash = this.vfx.lightningFlash;

    let r = 0.34 + day * 0.66;
    let g = 0.45 + day * 0.55;
    let b = 0.68 + day * 0.32;

    r = r * (1 - sunset * 0.35) + 1.04 * sunset * 0.55;
    g = g * (1 - sunset * 0.35) + 0.78 * sunset * 0.55;
    b = b * (1 - sunset * 0.45) + 0.56 * sunset * 0.45;

    r *= 1 - storm * 0.32;
    g *= 1 - storm * 0.28;
    b *= 1 - storm * 0.22;

    r = Math.min(1, r + flash * 0.65);
    g = Math.min(1, g + flash * 0.7);
    b = Math.min(1, b + flash * 0.8);

    const ri = Math.max(0, Math.min(255, Math.round(r * 255)));
    const gi = Math.max(0, Math.min(255, Math.round(g * 255)));
    const bi = Math.max(0, Math.min(255, Math.round(b * 255)));
    const worldTint = (ri << 16) | (gi << 8) | bi;

    this.islandTerrainLayer.tint = worldTint;
    this.bridgeAndPierLayer.tint = worldTint;
    this.villageAndFoliageLayer.tint = worldTint;
    this.fleetLayer.tint = worldTint;

    const lanternGlow = Math.max(1 - day * 1.15, sunset * 0.75, this.env.rainIntensity * 0.58);
    for (const vl of this.villageLanterns) {
      const flick = 0.92 + Math.sin(this.elapsedSec * 7.8 + vl.phase) * 0.08;
      vl.sprite.alpha = Math.max(0, Math.min(1, lanternGlow * vl.baseAlpha * flick));
      vl.sprite.visible = vl.sprite.alpha > 0.02;
    }

    this.lighthouseBeam.visible = lanternGlow > 0.15;
    if (this.lighthouseBeam.visible) {
      this.lighthouseBeam.rotation = this.elapsedSec * 0.48;
      this.lighthouseBeam.alpha = lanternGlow * 0.85;
    }
  }
}

export { SHIP_CLASS_ORDER, SHIP_SPECS };
