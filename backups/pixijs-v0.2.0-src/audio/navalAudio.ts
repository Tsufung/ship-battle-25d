/**
 * ShipBattle — Commercial-Grade Sample-Based Spatial 3D Naval Audio Engine
 *
 * 100% Real Recorded CC0-1.0 Audio Assets (ZERO oscillator "tut-tut" synth bloops!).
 * Features:
 * - Decodes all 31 mastered CC0 field/foley recordings into Web Audio RAM buffers at startup
 * - Gapless Dual-Phase Overlapping Continuous Loops for Calm Sea, Heavy Ocean Surf, Wind Gale, Rain & Hull Flooding
 * - True 2.5D/3D Spatial Positioning relative to Camera Listener:
 *     Stereo panning + inverse-distance attenuation + distance air-absorption lowpass + open-sea convolution reverb
 * - Multi-variant round-robin playback with subtle natural micro-pitch (+/- 5%) so consecutive cannon shots,
 *   wave slams, timber creaks, and splashes never sound robotic or repetitive
 * - Frame-accurate triggers synchronized directly with 6DOF hull roll strain, bow wave slams, sail trim,
 *   cannon recoil, hull collisions, keel sandbar grounding, flooding, and capsizing/sinking
 */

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

  // Continuous seamless loop gains
  private calmSeaGain: GainNode | null = null;
  private roughSurfGain: GainNode | null = null;
  private windGaleGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private rainLoopGain: GainNode | null = null;
  private floodLoopGain: GainNode | null = null;

  // Listener (camera center in world coordinates)
  private listenerX = 0;
  private listenerY = 0;
  private listenerZoom = 1;

  // Cooldowns to prevent sample stacking spam while keeping rich physical responsiveness
  private lastCreakTime = 0;
  private lastSailTime = 0;
  private lastBowSlamTime = 0;
  private lastScrapeTime = 0;
  private roundRobin = new Map<string, number>();

  public settings: AudioMixSettings = {
    masterVolume: 0.85,
    ambienceVolume: 0.78,
    woodVolume: 0.80,
    combatVolume: 0.90,
    muted: false,
  };

  public get isReady(): boolean {
    return this.unlocked && this.ctx !== null && this.ctx.state === 'running';
  }

  /** Pre-fetches raw MP3 bytes during boot screen before user even taps to unlock AudioContext */
  public async preload(): Promise<void> {
    if (this.preloadPromise) return this.preloadPromise;
    this.preloadPromise = (async () => {
      try {
        const res = await fetch('./assets/sfx/sfx_manifest.json');
        const manifest = (await res.json()) as Record<string, SfxManifestEntry>;
        const entries = Object.entries(manifest);
        await Promise.all(
          entries.map(async ([key, meta]) => {
            const r = await fetch(`./${meta.file}`);
            if (r.ok) {
              this.rawArrayBuffers.set(key, await r.arrayBuffer());
            }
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

      // Decode any raw MP3 buffers not yet decoded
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

    // Transparent mastering limiter for multi-cannon broadsides
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6;
    comp.knee.value = 8;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.16;

    this.masterGain.connect(comp);
    comp.connect(ctx.destination);

    this.ambienceBus = ctx.createGain();
    this.woodBus = ctx.createGain();
    this.combatBus = ctx.createGain();

    this.ambienceBus.connect(this.masterGain);
    this.woodBus.connect(this.masterGain);
    this.combatBus.connect(this.masterGain);

    // Open-water & coastal cliff stereo acoustic impulse response (1.75s natural decay)
    const irLen = Math.floor(ctx.sampleRate * 1.75);
    const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        const t = i / irLen;
        const env = Math.pow(1 - t, 3.1) * (i < 600 ? i / 600 : 1);
        data[i] = (Math.random() * 2 - 1) * env * 0.38;
      }
    }
    this.seaConvolver = ctx.createConvolver();
    this.seaConvolver.buffer = ir;

    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.value = 0.32;
    this.reverbSendBus.connect(this.seaConvolver);
    this.seaConvolver.connect(this.masterGain);
  }

  /**
   * Starts dual staggered overlapping loop voices per environmental layer so ambience is 100% continuous & seam-free
   */
  private createDualSeamlessLoop(key: string, dest: AudioNode, initialGain: number): GainNode | null {
    const ctx = this.ctx!;
    const buf = this.buffers.get(key);
    if (!buf) return null;

    const layerGain = ctx.createGain();
    layerGain.gain.value = initialGain;
    layerGain.connect(dest);

    // Voice A starts at 0, Voice B starts at half-buffer offset at slightly detuned rate (0.995) for rich stereo width & zero seam!
    const srcA = ctx.createBufferSource();
    srcA.buffer = buf;
    srcA.loop = true;
    const gA = ctx.createGain();
    gA.gain.value = 0.68;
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
    gB.gain.value = 0.68;
    const pB = ctx.createStereoPanner();
    pB.pan.value = 0.22;
    srcB.connect(gB);
    gB.connect(pB);
    pB.connect(layerGain);
    srcB.start(0, buf.duration * 0.5);

    return layerGain;
  }

  private startGaplessAmbienceLoops(): void {
    const ctx = this.ctx!;

    this.calmSeaGain = this.createDualSeamlessLoop('loop_water_calm', this.ambienceBus, 0.35);
    const surfKey = this.buffers.has('loop_ocean_surf') ? 'loop_ocean_surf' : 'loop_water_rough';
    this.roughSurfGain = this.createDualSeamlessLoop(surfKey, this.ambienceBus, 0.22);

    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 1800;
    this.windFilter.connect(this.ambienceBus);

    const windKey = this.buffers.has('loop_wind_gale') ? 'loop_wind_gale' : 'loop_water_rough';
    this.windGaleGain = this.createDualSeamlessLoop(windKey, this.windFilter, 0.08);

    this.rainLoopGain = this.createDualSeamlessLoop('loop_rain', this.ambienceBus, 0.0);
    this.floodLoopGain = this.createDualSeamlessLoop('loop_flood_bubbles', this.combatBus, 0.0);
  }

  public setListenerPose(worldX: number, worldY: number, zoom: number): void {
    this.listenerX = worldX;
    this.listenerY = worldY;
    this.listenerZoom = zoom;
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
    const valid = keys.map((k) => this.buffers.get(k)).filter((b): b is AudioBuffer => Boolean(b));
    if (valid.length === 0) return null;
    const idx = (this.roundRobin.get(groupName) || 0) % valid.length;
    this.roundRobin.set(groupName, idx + 1);
    return valid[idx];
  }

  /**
   * Core Spatial 2.5D Sample Player:
   * Positions any real recorded CC0 buffer in world space with stereo pan, distance attenuation,
   * atmospheric high-frequency rolloff, and open-sea reverb tail!
   */
  private playSpatialBuffer(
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
    } = {}
  ): void {
    if (!this.isReady || !this.ctx || !buf) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const dx = worldX - this.listenerX;
    const dy = worldY - this.listenerY;
    const dist = Math.hypot(dx, dy);
    const refDist = opts.refDist ?? 680;

    // Spatial distance attenuation & stereo pan scaled by camera zoom
    const distAtten = 1 / (1 + Math.pow(dist / refDist, 1.35));
    const zoomBoost = Math.max(0.65, Math.min(1.2, this.listenerZoom));
    const finalGain = (opts.gain ?? 0.85) * distAtten * zoomBoost;
    if (finalGain < 0.012) return;

    const pan = Math.max(-0.92, Math.min(0.92, (dx * this.listenerZoom) / 520));

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rMin = opts.rateMin ?? 0.95;
    const rMax = opts.rateMax ?? 1.05;
    src.playbackRate.value = rMin + Math.random() * (rMax - rMin);

    // Distance air-absorption lowpass filter
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(1350, 16500 - dist * 9.5);

    const g = ctx.createGain();
    g.gain.setValueAtTime(finalGain, now);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    src.connect(lp);
    lp.connect(g);
    g.connect(panner);
    panner.connect(bus);

    if ((opts.reverbSend ?? 0) > 0.01) {
      const revG = ctx.createGain();
      // Distant cannon blasts have proportionally richer sea-echo tail
      revG.gain.value = (opts.reverbSend ?? 0.25) * Math.min(1.4, 0.5 + dist / 900);
      panner.connect(revG);
      revG.connect(this.reverbSendBus);
    }

    src.start(now);
  }

  /**
   * Frame update: Smoothly crossfades continuous real ocean, surf, wind, rain & flooding loops
   */
  public update(
    dt: number,
    params: {
      windSpeed: number;
      waveHeight: number;
      rainIntensity: number;
      rogueProximity: number; // 0..1 when giant rogue wave approaches listener
      floodingSeverity: number; // 0..1 when active ship is flooding / sinking
    }
  ): void {
    void dt;
    if (!this.isReady || !this.ctx) return;
    const now = this.ctx.currentTime;

    const w = params.waveHeight;
    const rogue = params.rogueProximity;

    // Crossfade between gentle harbor lapping (`calmSeaGain`) and roaring surf (`roughSurfGain`)
    if (this.calmSeaGain) {
      const calmVol = (0.36 - w * 0.2) * (1 - rogue * 0.4);
      this.calmSeaGain.gain.setTargetAtTime(Math.max(0.06, calmVol), now, 0.25);
    }
    if (this.roughSurfGain) {
      const surfVol = 0.08 + Math.pow(w, 1.15) * 0.58 + rogue * 0.48;
      this.roughSurfGain.gain.setTargetAtTime(Math.min(1.0, surfVol), now, 0.22);
    }
    if (this.windGaleGain && this.windFilter) {
      const windVol = 0.03 + Math.pow(params.windSpeed, 1.25) * 0.56 + rogue * 0.22;
      this.windGaleGain.gain.setTargetAtTime(Math.min(0.95, windVol), now, 0.25);
      this.windFilter.frequency.setTargetAtTime(750 + params.windSpeed * 2600, now, 0.25);
    }
    if (this.rainLoopGain) {
      this.rainLoopGain.gain.setTargetAtTime(params.rainIntensity * 0.62, now, 0.28);
    }
    if (this.floodLoopGain) {
      this.floodLoopGain.gain.setTargetAtTime(params.floodingSeverity * 0.72, now, 0.18);
    }
  }

  // ==================== ANIMATION-SYNCHRONIZED SPATIAL FOLEY TRIGGERS ====================

  /** Triggered when ship roll angular acceleration or rudder torque strains the oak hull */
  public playWoodCreak(intensity = 0.75, worldX = this.listenerX, worldY = this.listenerY): void {
    if (!this.ctx) return;
    if (this.ctx.currentTime - this.lastCreakTime < 0.42) return;
    this.lastCreakTime = this.ctx.currentTime;

    const buf = this.pickVariant('wood_creak', [
      'wood_creak_01',
      'wood_creak_02',
      'wood_creak_03',
      'wood_creak_04',
    ]);
    this.playSpatialBuffer(buf, this.woodBus, worldX, worldY, {
      gain: 0.55 * Math.min(1.2, intensity),
      rateMin: 0.86,
      rateMax: 1.04,
      reverbSend: 0.08,
    });
  }

  /** Triggered when sails trim across wind, luff, or catch a strong gust */
  public playSailFlap(intensity = 0.75, worldX = this.listenerX, worldY = this.listenerY): void {
    if (!this.ctx) return;
    if (this.ctx.currentTime - this.lastSailTime < 0.35) return;
    this.lastSailTime = this.ctx.currentTime;

    const buf = this.pickVariant('sail_flap', ['sail_flap_01', 'sail_flap_02', 'sail_flap_03']);
    this.playSpatialBuffer(buf, this.woodBus, worldX, worldY, {
      gain: 0.62 * Math.min(1.2, intensity),
      rateMin: 0.88,
      rateMax: 1.06,
      reverbSend: 0.1,
    });
  }

  /** Triggered when ship bow pitches down and slams into a Gerstner / Rogue wave trough */
  public playBowWaveSlam(intensity = 0.7, worldX = this.listenerX, worldY = this.listenerY): void {
    if (!this.ctx) return;
    if (this.ctx.currentTime - this.lastBowSlamTime < 0.45) return;
    this.lastBowSlamTime = this.ctx.currentTime;

    const buf = this.pickVariant('bow_slam', ['splash_spray_01', 'splash_spray_02', 'splash_spray_03']);
    this.playSpatialBuffer(buf, this.ambienceBus, worldX, worldY, {
      gain: 0.52 * Math.min(1.25, intensity),
      rateMin: 0.82,
      rateMax: 0.98,
      reverbSend: 0.18,
    });
  }

  /** Heavy Black-Powder Naval Cannon Blast (4 real CC0 cannon recordings!) */
  public playCannonFire(worldX = this.listenerX, worldY = this.listenerY, power = 1.0): void {
    const buf = this.pickVariant('cannon', ['cannon_01', 'cannon_02', 'cannon_03', 'cannon_04']);
    this.playSpatialBuffer(buf, this.combatBus, worldX, worldY, {
      gain: 0.92 * power,
      rateMin: 0.9,
      rateMax: 1.04,
      reverbSend: 0.52,
      refDist: 920,
    });
  }

  /** Cannonball Hull Impact: Real Explosion + Shattering Oak Planks */
  public playHullImpact(worldX = this.listenerX, worldY = this.listenerY, severity = 1.0): void {
    const exp = this.buffers.get('hull_explosion') || this.buffers.get('cannon_03') || null;
    const brk = this.pickVariant('wood_break', ['wood_break_01', 'wood_break_02', 'wood_crack_01', 'wood_crack_02']);

    this.playSpatialBuffer(exp, this.combatBus, worldX, worldY, {
      gain: 0.78 * severity,
      rateMin: 0.92,
      rateMax: 1.05,
      reverbSend: 0.36,
      refDist: 820,
    });
    this.playSpatialBuffer(brk, this.combatBus, worldX, worldY, {
      gain: 0.88 * severity,
      rateMin: 0.88,
      rateMax: 1.04,
      reverbSend: 0.22,
      refDist: 750,
    });
  }

  /** Ship-to-Ship or Ship-to-Rock/Pier Hard Rigid-Body Collision */
  public playCollisionCrash(worldX = this.listenerX, worldY = this.listenerY, severity = 1.0): void {
    const slam = this.pickVariant('collision_slam', ['collision_slam_01', 'collision_slam_02']);
    const crack = this.pickVariant('wood_crack', ['wood_crack_01', 'wood_crack_02', 'wood_break_01']);

    this.playSpatialBuffer(slam, this.combatBus, worldX, worldY, {
      gain: Math.min(1.0, 0.72 * severity),
      rateMin: 0.82,
      rateMax: 0.96,
      reverbSend: 0.25,
    });
    if (severity > 0.45) {
      this.playSpatialBuffer(crack, this.combatBus, worldX, worldY, {
        gain: Math.min(0.95, 0.65 * severity),
        rateMin: 0.85,
        rateMax: 1.02,
        reverbSend: 0.18,
      });
    }
  }

  /** Keel Grounding / Scraping on Shallow Sandbar or Coral Shoal ("Mac can") */
  public playGroundingScrape(worldX = this.listenerX, worldY = this.listenerY, intensity = 0.8): void {
    if (!this.ctx) return;
    if (this.ctx.currentTime - this.lastScrapeTime < 0.52) return;
    this.lastScrapeTime = this.ctx.currentTime;

    const scrape = this.buffers.get('grounding_scrape') || null;
    this.playSpatialBuffer(scrape, this.woodBus, worldX, worldY, {
      gain: 0.65 * intensity,
      rateMin: 0.78,
      rateMax: 0.95,
      reverbSend: 0.1,
    });
    this.playWoodCreak(intensity * 0.8, worldX, worldY);
  }

  /** Cannonball Water Plunge & High Geyser Splash */
  public playWaterSplash(worldX = this.listenerX, worldY = this.listenerY, scale = 1.0): void {
    const buf =
      scale >= 0.85
        ? this.pickVariant('splash_heavy', ['splash_heavy_01', 'splash_heavy_02', 'splash_spray_02'])
        : this.pickVariant('splash_light', ['splash_spray_01', 'splash_spray_02', 'splash_spray_03']);
    this.playSpatialBuffer(buf, this.combatBus, worldX, worldY, {
      gain: 0.76 * Math.min(1.25, scale),
      rateMin: 0.86,
      rateMax: 1.06,
      reverbSend: 0.24,
      refDist: 760,
    });
  }

  /** Heavy Wooden Mast Snapping & Crashing into the Sea */
  public playMastSnap(worldX = this.listenerX, worldY = this.listenerY): void {
    const crack = this.buffers.get('wood_crack_02') || null;
    const brk = this.buffers.get('wood_break_01') || null;
    this.playSpatialBuffer(crack, this.combatBus, worldX, worldY, {
      gain: 0.92,
      rateMin: 0.82,
      rateMax: 0.92,
      reverbSend: 0.25,
    });
    setTimeout(() => {
      this.playSpatialBuffer(brk, this.combatBus, worldX, worldY, {
        gain: 0.95,
        rateMin: 0.78,
        rateMax: 0.88,
        reverbSend: 0.28,
      });
    }, 95);
    setTimeout(() => {
      this.playWaterSplash(worldX + 18, worldY + 12, 0.9);
    }, 340);
  }

  /** Hull Flooding Rush, Capsizing Plunge & Submerged Bubble Vortex */
  public playFloodingAndSinking(worldX = this.listenerX, worldY = this.listenerY): void {
    const plunge = this.buffers.get('splash_heavy_01') || null;
    const bubbles = this.buffers.get('loop_flood_bubbles') || null;
    const groan = this.buffers.get('wood_creak_02') || null;

    this.playSpatialBuffer(plunge, this.combatBus, worldX, worldY, {
      gain: 0.88,
      rateMin: 0.74,
      rateMax: 0.84,
      reverbSend: 0.3,
    });
    this.playSpatialBuffer(groan, this.woodBus, worldX, worldY, {
      gain: 0.85,
      rateMin: 0.68,
      rateMax: 0.76,
      reverbSend: 0.2,
    });

    // Play a dedicated 3.6s fading underwater bubble gush at the sinking coordinates
    if (this.isReady && this.ctx && bubbles) {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = bubbles;
      src.playbackRate.value = 0.86;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(0.75, now + 0.25);
      g.gain.exponentialRampToValueAtTime(0.001, now + 3.8);
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.9, Math.min(0.9, ((worldX - this.listenerX) * this.listenerZoom) / 520));
      src.connect(g);
      g.connect(panner);
      panner.connect(this.combatBus);
      src.start(now, 0, 3.9);
    }
  }

  /** Real Recorded Thunder Crack & Deep Rolling Rumble */
  public playThunder(): void {
    const buf = this.buffers.get('thunder_01') || null;
    this.playSpatialBuffer(buf, this.combatBus, this.listenerX + (Math.random() - 0.5) * 320, this.listenerY - 120, {
      gain: 0.96,
      rateMin: 0.88,
      rateMax: 1.05,
      reverbSend: 0.48,
      refDist: 1600,
    });
  }
}
