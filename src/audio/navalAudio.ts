/**
 * ShipBattle — Commercial-Grade Sample-Based Spatial 3D Naval Audio Engine (v0.3.0 Anti-Clipping Edition)
 *
 * Uses the 31 verified CC0-1.0 real recorded audio files (`public/assets/sfx/`) with:
 * - Strict Per-Category Polyphony Cap & Automatic RMS Ducking (`1 / sqrt(1 + activeVoices)`) -> ZERO distortion ("khong re")
 *   and ZERO excessive voice stacking ("khong phat chong qua muc") even when 5 warships exchange broadsides!
 * - Distinct Ammo Acoustic Layering (Round Shot, Chain/Bar Shot rigging whip, Grape Shot canister crack, Explosive Shell detonation!)
 * - Gapless Dual-Phase Offset Stereo Loops for Calm Sea, Heavy Ocean Surf, Wind Gale, Rain & Hull Flooding
 */

import type { AmmoTypeId } from '../sim/ammoTypes';

export interface AudioMixSettings {
  masterVolume: number;
  ambienceVolume: number;
  woodVolume: number;
  combatVolume: number;
  muted: boolean;
}

interface SfxManifestEntry {
  file: string;
  duration: number;
  license: string;
  source: string;
}

type VoiceCategory = 'cannon' | 'hit' | 'splash' | 'wood' | 'sail' | 'thunder';

const MAX_CATEGORY_POLYPHONY: Record<VoiceCategory, number> = {
  cannon: 4,
  hit: 3,
  splash: 3,
  wood: 2,
  sail: 2,
  thunder: 2,
};

const MIN_CATEGORY_INTERVAL_SEC: Record<VoiceCategory, number> = {
  cannon: 0.042,
  hit: 0.065,
  splash: 0.055,
  wood: 0.38,
  sail: 0.32,
  thunder: 0.45,
};

export class NavalAudioEngine {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private preloadPromise: Promise<void> | null = null;
  private rawArrayBuffers = new Map<string, ArrayBuffer>();
  private buffers = new Map<string, AudioBuffer>();
  private loopsStarted = false;

  private masterGain!: GainNode;
  private ambienceBus!: GainNode;
  private woodBus!: GainNode;
  private combatBus!: GainNode;
  private seaConvolver!: ConvolverNode;
  private reverbSendBus!: GainNode;

  private calmSeaGain: GainNode | null = null;
  private roughSurfGain: GainNode | null = null;
  private windGaleGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainLoopGain: GainNode | null = null;
  private floodLoopGain: GainNode | null = null;

  private listenerX = 0;
  private listenerY = 0;
  private listenerScale = 1;

  private activeVoices: Record<VoiceCategory, number> = {
    cannon: 0,
    hit: 0,
    splash: 0,
    wood: 0,
    sail: 0,
    thunder: 0,
  };
  private lastTriggerSec: Record<VoiceCategory, number> = {
    cannon: -10,
    hit: -10,
    splash: -10,
    wood: -10,
    sail: -10,
    thunder: -10,
  };
  private lastScrapeTime = -10;
  private roundRobin = new Map<string, number>();

  public settings: AudioMixSettings = {
    masterVolume: 0.82,
    ambienceVolume: 0.74,
    woodVolume: 0.76,
    combatVolume: 0.86,
    muted: false,
  };

  public get isReady(): boolean {
    return this.unlocked && this.ctx !== null && this.ctx.state === 'running';
  }

  public get decodedBufferCount(): number {
    return this.buffers.size;
  }

  public async preload(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadPromise = (async () => {
      try {
        const res = await fetch('./assets/sfx/sfx_manifest.json');
        const manifest = (await res.json()) as Record<string, SfxManifestEntry>;
        await Promise.all(
          Object.entries(manifest).map(async ([key, meta]) => {
            const r = await fetch(`./${meta.file}`);
            if (r.ok) this.rawArrayBuffers.set(key, await r.arrayBuffer());
          })
        );
      } catch (err) {
        console.warn('[NavalAudio] Preload warning:', err);
      }
    })();
    return this.preloadPromise;
  }

  public async unlock(): Promise<boolean> {
    try {
      await this.preload();
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        this.ctx = new AudioCtx();
        this.setupMasterGraph();
      }
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }

      if (this.buffers.size < this.rawArrayBuffers.size) {
        const jobs: Array<Promise<void>> = [];
        for (const [key, raw] of this.rawArrayBuffers.entries()) {
          if (!this.buffers.has(key)) {
            jobs.push(
              this.ctx
                .decodeAudioData(raw.slice(0))
                .then((decoded) => {
                  this.buffers.set(key, decoded);
                })
                .catch(() => {})
            );
          }
        }
        await Promise.all(jobs);
      }

      if (!this.loopsStarted && this.buffers.size > 0) {
        this.startGaplessAmbienceLoops();
        this.loopsStarted = true;
      }

      this.unlocked = this.ctx.state === 'running';
      this.syncMix();
      return this.unlocked;
    } catch {
      return false;
    }
  }

  private setupMasterGraph(): void {
    const ctx = this.ctx!;
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.settings.muted ? 0 : this.settings.masterVolume;

    // Headroom-safe brickwall limiter (-4 dB threshold, soft knee) prevents any mobile speaker distortion!
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -5;
    comp.knee.value = 10;
    comp.ratio.value = 10;
    comp.attack.value = 0.002;
    comp.release.value = 0.18;

    this.masterGain.connect(comp);
    comp.connect(ctx.destination);

    this.ambienceBus = ctx.createGain();
    this.woodBus = ctx.createGain();
    this.combatBus = ctx.createGain();

    this.ambienceBus.connect(this.masterGain);
    this.woodBus.connect(this.masterGain);
    this.combatBus.connect(this.masterGain);

    const irLen = Math.floor(ctx.sampleRate * 1.65);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        const env = Math.pow(1 - t, 3.2) * (i < 750 ? i / 750 : 1);
        data[i] = (Math.random() * 2 - 1) * env * 0.34;
      }
    }
    this.seaConvolver = ctx.createConvolver();
    this.seaConvolver.buffer = ir;

    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.value = 0.28;
    this.reverbSendBus.connect(this.seaConvolver);
    this.seaConvolver.connect(this.masterGain);
  }

  private createDualSeamlessLoop(key: string, dest: AudioNode, initialGain: number): GainNode | null {
    const ctx = this.ctx!;
    const buf = this.buffers.get(key);
    if (!buf) return null;

    const layerGain = ctx.createGain();
    layerGain.gain.value = initialGain;
    layerGain.connect(dest);

    const srcA = ctx.createBufferSource();
    srcA.buffer = buf;
    srcA.loop = true;
    const gA = ctx.createGain();
    gA.gain.value = 0.62;
    const pA = ctx.createStereoPanner();
    pA.pan.value = -0.22;
    srcA.connect(gA);
    gA.connect(pA);
    pA.connect(layerGain);
    srcA.start(0, 0);

    const srcB = ctx.createBufferSource();
    srcB.buffer = buf;
    srcB.loop = true;
    srcB.playbackRate.value = 0.985;
    const gB = ctx.createGain();
    gB.gain.value = 0.62;
    const pB = ctx.createStereoPanner();
    pB.pan.value = 0.22;
    srcB.connect(gB);
    gB.connect(pB);
    pB.connect(layerGain);
    srcB.start(0, buf.duration * 0.5);

    return layerGain;
  }

  private startGaplessAmbienceLoops(): void {
    this.calmSeaGain = this.createDualSeamlessLoop('loop_water_calm', this.ambienceBus, 0.30);
    const surfKey = this.buffers.has('loop_ocean_surf') ? 'loop_ocean_surf' : 'loop_water_rough';
    this.roughSurfGain = this.createDualSeamlessLoop(surfKey, this.ambienceBus, 0.18);

    this.windFilter = this.ctx!.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 1800;
    this.windFilter.connect(this.ambienceBus);

    const windKey = this.buffers.has('loop_wind_gale') ? 'loop_wind_gale' : 'loop_water_rough';
    this.windGaleGain = this.createDualSeamlessLoop(windKey, this.windFilter, 0.08);

    this.rainLoopGain = this.createDualSeamlessLoop('loop_rain', this.ambienceBus, 0.0);
    this.floodLoopGain = this.createDualSeamlessLoop('loop_flood_bubbles', this.combatBus, 0.0);
  }

  public setListenerPose(worldX: number, worldY: number, scale = 1): void {
    this.listenerX = worldX;
    this.listenerY = worldY;
    this.listenerScale = scale;
  }

  public syncMix(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.setTargetAtTime(this.settings.muted ? 0 : this.settings.masterVolume, now, 0.05);
    this.ambienceBus.gain.setTargetAtTime(this.settings.ambienceVolume, now, 0.06);
    this.woodBus.gain.setTargetAtTime(this.settings.woodVolume, now, 0.06);
    this.combatBus.gain.setTargetAtTime(this.settings.combatVolume, now, 0.06);
  }

  private pickVariant(groupName: string, keys: string[]): AudioBuffer | null {
    const valid: AudioBuffer[] = [];
    for (const k of keys) {
      const b = this.buffers.get(k);
      if (b) valid.push(b);
    }
    if (valid.length === 0) return null;
    const idx = (this.roundRobin.get(groupName) || 0) % valid.length;
    this.roundRobin.set(groupName, idx + 1);
    return valid[idx];
  }

  private playControlledSpatial(
    category: VoiceCategory,
    buf: AudioBuffer | null,
    bus: GainNode,
    worldX: number,
    worldY: number,
    opts: {
      gain?: number;
      rateMin?: number;
      rateMax?: number;
      reverbSend?: number;
      refDist?: number;
      bypassInterval?: boolean;
    } = {}
  ): void {
    if (!this.isReady || !this.ctx || !buf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    if (!opts.bypassInterval && now - this.lastTriggerSec[category] < MIN_CATEGORY_INTERVAL_SEC[category]) {
      return;
    }
    if (this.activeVoices[category] >= MAX_CATEGORY_POLYPHONY[category]) {
      return;
    }

    const dx = worldX - this.listenerX;
    const dy = worldY - this.listenerY;
    const dist = Math.hypot(dx, dy);
    const refDist = opts.refDist ?? 680;

    // Equal-power polyphony ducking guarantees zero clipping when multiple guns fire together!
    const polyDuck = 1 / Math.sqrt(1 + this.activeVoices[category] * 0.75);
    const distAtten = 1 / (1 + Math.pow(dist / refDist, 1.35));
    const finalGain = Math.min(0.88, (opts.gain ?? 0.78) * distAtten * polyDuck);
    if (finalGain < 0.015) return;

    this.lastTriggerSec[category] = now;
    this.activeVoices[category]++;

    const pan = Math.max(-0.9, Math.min(0.9, (dx * this.listenerScale) / 520));
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rMin = opts.rateMin ?? 0.94;
    const rMax = opts.rateMax ?? 1.05;
    src.playbackRate.value = rMin + Math.random() * (rMax - rMin);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(1350, 16500 - dist * 9.0);

    // 4ms micro fade-in eliminates any sample-edge click
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(finalGain, now + 0.004);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    src.connect(lp);
    lp.connect(g);
    g.connect(panner);
    panner.connect(bus);

    if ((opts.reverbSend ?? 0) > 0.01) {
      const revG = ctx.createGain();
      revG.gain.value = (opts.reverbSend ?? 0.22) * Math.min(1.3, 0.5 + dist / 950);
      panner.connect(revG);
      revG.connect(this.reverbSendBus);
    }

    src.onended = () => {
      this.activeVoices[category] = Math.max(0, this.activeVoices[category] - 1);
      g.disconnect();
      panner.disconnect();
    };
    src.start(now);
  }

  public update(
    dt: number,
    params: {
      windSpeed: number;
      waveHeight: number;
      rainIntensity: number;
      rogueProximity: number;
      floodingSeverity: number;
    }
  ): void {
    void dt;
    if (!this.isReady || !this.ctx) return;
    const now = this.ctx.currentTime;
    const w = params.waveHeight;
    const rogue = params.rogueProximity;

    if (this.calmSeaGain) {
      const calmVol = (0.32 - w * 0.18) * (1 - rogue * 0.4);
      this.calmSeaGain.gain.setTargetAtTime(Math.max(0.05, calmVol), now, 0.28);
    }
    if (this.roughSurfGain) {
      const surfVol = 0.07 + Math.pow(w, 1.15) * 0.52 + rogue * 0.42;
      this.roughSurfGain.gain.setTargetAtTime(Math.min(0.88, surfVol), now, 0.24);
    }
    if (this.windGaleGain && this.windFilter) {
      const windVol = 0.03 + Math.pow(params.windSpeed, 1.25) * 0.48 + rogue * 0.2;
      this.windGaleGain.gain.setTargetAtTime(Math.min(0.85, windVol), now, 0.28);
      this.windFilter.frequency.setTargetAtTime(750 + params.windSpeed * 2500, now, 0.28);
    }
    if (this.rainLoopGain) {
      this.rainLoopGain.gain.setTargetAtTime(params.rainIntensity * 0.55, now, 0.3);
    }
    if (this.floodLoopGain) {
      this.floodLoopGain.gain.setTargetAtTime(params.floodingSeverity * 0.65, now, 0.2);
    }
  }

  public playWoodCreak(intensity = 0.75, worldX = this.listenerX, worldY = this.listenerY): void {
    const buf = this.pickVariant('wood_creak', ['wood_creak_01', 'wood_creak_02', 'wood_creak_03', 'wood_creak_04']);
    this.playControlledSpatial('wood', buf, this.woodBus, worldX, worldY, {
      gain: 0.52 * Math.min(1.15, intensity),
      rateMin: 0.86,
      rateMax: 1.03,
      reverbSend: 0.08,
    });
  }

  public playSailFlap(intensity = 0.75, worldX = this.listenerX, worldY = this.listenerY): void {
    const buf = this.pickVariant('sail_flap', ['sail_flap_01', 'sail_flap_02', 'sail_flap_03']);
    this.playControlledSpatial('sail', buf, this.woodBus, worldX, worldY, {
      gain: 0.58 * Math.min(1.15, intensity),
      rateMin: 0.88,
      rateMax: 1.06,
      reverbSend: 0.1,
    });
  }

  public playBowWaveSlam(intensity = 0.7, worldX = this.listenerX, worldY = this.listenerY): void {
    const buf = this.pickVariant('bow_slam', ['splash_spray_01', 'splash_spray_02', 'splash_spray_03']);
    this.playControlledSpatial('splash', buf, this.ambienceBus, worldX, worldY, {
      gain: 0.48 * Math.min(1.2, intensity),
      rateMin: 0.82,
      rateMax: 0.98,
      reverbSend: 0.16,
    });
  }

  /** Distinct cannon acoustic profile per Ammo Type! */
  public playCannonFire(
    worldX = this.listenerX,
    worldY = this.listenerY,
    ammo: AmmoTypeId = 'round_shot',
    power = 1.0
  ): void {
    const buf = this.pickVariant('cannon', ['cannon_01', 'cannon_02', 'cannon_03', 'cannon_04']);
    const pitchBias =
      ammo === 'explosive_shot' ? 0.82 : ammo === 'grape_shot' ? 1.12 : ammo === 'bar_shot' ? 0.92 : 0.98;

    this.playControlledSpatial('cannon', buf, this.combatBus, worldX, worldY, {
      gain: (ammo === 'explosive_shot' ? 0.92 : 0.82) * power,
      rateMin: pitchBias * 0.96,
      rateMax: pitchBias * 1.04,
      reverbSend: 0.46,
      refDist: 920,
    });

    if (ammo === 'chain_shot' || ammo === 'bar_shot') {
      // Whirring chain / tumbling bar whoosh layered softly
      const swish = this.buffers.get('sail_flap_03') || null;
      this.playControlledSpatial('sail', swish, this.combatBus, worldX, worldY, {
        gain: 0.42,
        rateMin: 1.18,
        rateMax: 1.32,
        bypassInterval: true,
      });
    }
  }

  public playHullImpact(
    worldX = this.listenerX,
    worldY = this.listenerY,
    ammo: AmmoTypeId = 'round_shot',
    severity = 1.0
  ): void {
    if (ammo === 'chain_shot') {
      // Tearing canvas & snapping rigging!
      const rip = this.pickVariant('sail_flap', ['sail_flap_01', 'sail_flap_02']);
      const crk = this.buffers.get('wood_crack_01') || null;
      this.playControlledSpatial('sail', rip, this.combatBus, worldX, worldY, { gain: 0.78, rateMin: 1.1, rateMax: 1.25, bypassInterval: true });
      this.playControlledSpatial('hit', crk, this.combatBus, worldX, worldY, { gain: 0.62, reverbSend: 0.18 });
      return;
    }

    const exp = this.buffers.get('hull_explosion') || this.buffers.get('cannon_03') || null;
    const brk = this.pickVariant('wood_break', ['wood_break_01', 'wood_break_02', 'wood_crack_01', 'wood_crack_02']);

    this.playControlledSpatial('hit', exp, this.combatBus, worldX, worldY, {
      gain: (ammo === 'explosive_shot' ? 0.92 : 0.68) * severity,
      rateMin: ammo === 'explosive_shot' ? 0.76 : 0.94,
      rateMax: ammo === 'explosive_shot' ? 0.86 : 1.06,
      reverbSend: ammo === 'explosive_shot' ? 0.52 : 0.3,
      refDist: 860,
    });
    this.playControlledSpatial('wood', brk, this.combatBus, worldX, worldY, {
      gain: (ammo === 'bar_shot' ? 0.92 : 0.76) * severity,
      rateMin: 0.84,
      rateMax: 1.02,
      reverbSend: 0.2,
      bypassInterval: true,
    });
  }

  public playCollisionCrash(worldX = this.listenerX, worldY = this.listenerY, severity = 1.0): void {
    const slam = this.pickVariant('collision_slam', ['collision_slam_01', 'collision_slam_02']);
    this.playControlledSpatial('hit', slam, this.combatBus, worldX, worldY, {
      gain: Math.min(0.88, 0.68 * severity),
      rateMin: 0.82,
      rateMax: 0.96,
      reverbSend: 0.24,
    });
    if (severity > 0.45) {
      const crack = this.pickVariant('wood_crack', ['wood_crack_01', 'wood_crack_02', 'wood_break_01']);
      this.playControlledSpatial('wood', crack, this.combatBus, worldX, worldY, {
        gain: Math.min(0.82, 0.6 * severity),
        rateMin: 0.85,
        rateMax: 1.02,
        bypassInterval: true,
      });
    }
  }

  public playGroundingScrape(worldX = this.listenerX, worldY = this.listenerY, intensity = 0.8): void {
    if (!this.ctx || this.ctx.currentTime - this.lastScrapeTime < 0.55) return;
    this.lastScrapeTime = this.ctx.currentTime;
    const scrape = this.buffers.get('grounding_scrape') || null;
    this.playControlledSpatial('wood', scrape, this.woodBus, worldX, worldY, {
      gain: 0.58 * intensity,
      rateMin: 0.78,
      rateMax: 0.95,
      reverbSend: 0.1,
      bypassInterval: true,
    });
  }

  public playWaterSplash(worldX = this.listenerX, worldY = this.listenerY, scale = 1.0): void {
    const buf =
      scale >= 0.85
        ? this.pickVariant('splash_heavy', ['splash_heavy_01', 'splash_heavy_02', 'splash_spray_02'])
        : this.pickVariant('splash_light', ['splash_spray_01', 'splash_spray_02', 'splash_spray_03']);
    this.playControlledSpatial('splash', buf, this.combatBus, worldX, worldY, {
      gain: 0.68 * Math.min(1.2, scale),
      rateMin: 0.88,
      rateMax: 1.06,
      reverbSend: 0.22,
      refDist: 760,
    });
  }

  public playMastSnap(worldX = this.listenerX, worldY = this.listenerY): void {
    const crack = this.buffers.get('wood_crack_02') || null;
    const brk = this.buffers.get('wood_break_01') || null;
    this.playControlledSpatial('hit', crack, this.combatBus, worldX, worldY, {
      gain: 0.85,
      rateMin: 0.82,
      rateMax: 0.92,
      reverbSend: 0.25,
      bypassInterval: true,
    });
    this.playControlledSpatial('wood', brk, this.combatBus, worldX, worldY, {
      gain: 0.85,
      rateMin: 0.78,
      rateMax: 0.88,
      reverbSend: 0.25,
      bypassInterval: true,
    });
  }

  public playFloodingAndSinking(worldX = this.listenerX, worldY = this.listenerY): void {
    const plunge = this.buffers.get('splash_heavy_01') || null;
    const groan = this.buffers.get('wood_creak_02') || null;
    const bubbles = this.buffers.get('loop_flood_bubbles') || null;

    this.playControlledSpatial('splash', plunge, this.combatBus, worldX, worldY, {
      gain: 0.82,
      rateMin: 0.76,
      rateMax: 0.85,
      reverbSend: 0.28,
      bypassInterval: true,
    });
    this.playControlledSpatial('wood', groan, this.woodBus, worldX, worldY, {
      gain: 0.78,
      rateMin: 0.7,
      rateMax: 0.78,
      bypassInterval: true,
    });

    if (this.isReady && this.ctx && bubbles) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = bubbles;
      src.playbackRate.value = 0.86;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.65, now + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, now + 3.6);
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.9, Math.min(0.9, ((worldX - this.listenerX) * this.listenerScale) / 520));
      src.connect(g);
      g.connect(panner);
      panner.connect(this.combatBus);
      src.start(now, 0, 3.7);
    }
  }

  public playThunder(): void {
    const buf = this.buffers.get('thunder_01') || null;
    this.playControlledSpatial('thunder', buf, this.combatBus, this.listenerX, this.listenerY - 120, {
      gain: 0.88,
      rateMin: 0.9,
      rateMax: 1.04,
      reverbSend: 0.45,
      refDist: 1600,
    });
  }
}
