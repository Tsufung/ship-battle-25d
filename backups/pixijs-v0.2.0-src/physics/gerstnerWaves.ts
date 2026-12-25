/**
 * ShipBattle — Unified CPU & GPU Directional Gerstner Wave Field + Rare Rogue Wave
 *
 * Implements:
 * - 4-component directional Gerstner trochoidal wave spectrum
 * - Smooth natural sea-state transitions: Calm -> Light -> Rough -> Storm
 * - Rare towering Rogue Wave ("Song khong lo") with deep preceding trough & curling crest wall
 *   capable of violently pitching or capsizing broadside ships
 * - Exact analytic elevation, surface normal (for 6DOF pitch/roll buoyancy), and orbital water velocity
 */

export type SeaStateId = 'calm' | 'light' | 'rough' | 'storm';

export interface WaveComponent {
  dirX: number;
  dirY: number;
  k: number;          // Wavenumber 2*PI / wavelength
  omega: number;      // Angular frequency sqrt(g * k)
  amp: number;        // Current amplitude in world units
  steepness: number;  // Trochoidal sharpness
}

export interface RogueWaveState {
  active: boolean;
  originX: number;
  originY: number;
  dirX: number;
  dirY: number;
  speed: number;
  travelDist: number;
  maxDist: number;
  height: number;     // Peak crest height (e.g. 28..36 units)
  halfWidth: number;  // Lateral width of wave wall
  wavelength: number; // Longitudinal crest thickness
}

export interface WaveSample {
  /** Vertical water elevation (world Z units) */
  height: number;
  /** Partial derivative dH/dx */
  slopeX: number;
  /** Partial derivative dH/dy */
  slopeY: number;
  /** Horizontal orbital water velocity X */
  velX: number;
  /** Horizontal orbital water velocity Y */
  velY: number;
  /** Breaking crest foam intensity 0..1 (high on Rogue Wave crest & storm peaks) */
  foam: number;
  /** Rogue wave local contribution 0..1 */
  rogueFactor: number;
}

const SEA_STATE_WAVE_LEVELS: Record<SeaStateId, number> = {
  calm: 0.08,
  light: 0.32,
  rough: 0.66,
  storm: 0.96,
};

export const SEA_STATE_LABELS: Record<SeaStateId, string> = {
  calm: 'Biển lặng',
  light: 'Sóng nhẹ',
  rough: 'Sóng lớn',
  storm: 'Bão đại dương',
};

export class GerstnerWaveField {
  public seaState: SeaStateId = 'light';
  public autoSeaTransition = true;
  private seaTransitionTimer = 26;
  private targetWaveIntensity = 0.32;
  public currentWaveIntensity = 0.32;

  public readonly components: WaveComponent[] = [
    { dirX: 0.86, dirY: 0.51, k: (Math.PI * 2) / 360, omega: 1.55, amp: 4.5, steepness: 0.45 },
    { dirX: 0.94, dirY: -0.34, k: (Math.PI * 2) / 225, omega: 1.98, amp: 2.8, steepness: 0.38 },
    { dirX: 0.58, dirY: 0.81, k: (Math.PI * 2) / 145, omega: 2.45, amp: 1.7, steepness: 0.32 },
    { dirX: -0.35, dirY: 0.93, k: (Math.PI * 2) / 92, omega: 3.1, amp: 0.95, steepness: 0.25 },
  ];

  public rogue: RogueWaveState = {
    active: false,
    originX: -1200,
    originY: -600,
    dirX: 0.85,
    dirY: 0.52,
    speed: 138,
    travelDist: 0,
    maxDist: 2800,
    height: 32,
    halfWidth: 620,
    wavelength: 135,
  };

  private rareRogueCooldown = 62;
  public onRogueWaveSpawned?: () => void;

  public setSeaState(state: SeaStateId, manualLock = false): void {
    this.seaState = state;
    this.targetWaveIntensity = SEA_STATE_WAVE_LEVELS[state];
    if (manualLock) {
      this.autoSeaTransition = false;
    }
  }

  public setRawWaveIntensity(val: number): void {
    this.targetWaveIntensity = Math.max(0.02, Math.min(1, val));
    this.currentWaveIntensity = this.targetWaveIntensity;
    if (val < 0.18) this.seaState = 'calm';
    else if (val < 0.48) this.seaState = 'light';
    else if (val < 0.8) this.seaState = 'rough';
    else this.seaState = 'storm';
  }

  /**
   * Spawns a towering Rogue Wave wall traveling across target (tx, ty) along wind direction
   */
  public spawnRogueWave(targetX = 0, targetY = 0, windAngleDeg = 32): void {
    const rad = (windAngleDeg * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    const startBack = 520;

    this.rogue.active = true;
    this.rogue.dirX = dx;
    this.rogue.dirY = dy;
    this.rogue.originX = targetX - dx * startBack;
    this.rogue.originY = targetY - dy * startBack;
    this.rogue.travelDist = 0;
    this.rogue.maxDist = 1850;
    this.rogue.speed = 142 + this.currentWaveIntensity * 34;
    this.rogue.height = 32 + this.currentWaveIntensity * 10;
    this.rogue.halfWidth = 680;
    this.rogue.wavelength = 128;

    this.onRogueWaveSpawned?.();
  }

  public update(
    dt: number,
    windAngleDeg: number,
    windSpeed: number,
    focusX = 0,
    focusY = 0
  ): void {
    // Natural Markov-like progression between Calm -> Light -> Rough -> Storm
    if (this.autoSeaTransition) {
      this.seaTransitionTimer -= dt;
      if (this.seaTransitionTimer <= 0) {
        this.seaTransitionTimer = 24 + Math.random() * 22;
        const order: SeaStateId[] = ['calm', 'light', 'rough', 'storm'];
        const idx = order.indexOf(this.seaState);
        const step = Math.random() < 0.55 ? 1 : -1;
        const nextIdx = Math.max(0, Math.min(order.length - 1, idx + step));
        this.seaState = order[nextIdx];
        this.targetWaveIntensity = SEA_STATE_WAVE_LEVELS[this.seaState];
      }
    }

    // Smoothly blend wave energy (never abrupt!)
    this.currentWaveIntensity += (this.targetWaveIntensity - this.currentWaveIntensity) * Math.min(1, dt * 0.45);

    // Align primary Gerstner wave directions smoothly toward wind direction
    const windRad = (windAngleDeg * Math.PI) / 180;
    const offsets = [0, -0.42, 0.36, 0.92];
    const baseAmps = [10.5, 6.4, 3.8, 2.1];

    const ampScale = 0.12 + Math.pow(this.currentWaveIntensity, 1.22) * (0.82 + windSpeed * 0.35);

    for (let i = 0; i < 4; i++) {
      const a = windRad + offsets[i];
      const tx = Math.cos(a);
      const ty = Math.sin(a);
      const c = this.components[i];
      c.dirX += (tx - c.dirX) * Math.min(1, dt * 0.6);
      c.dirY += (ty - c.dirY) * Math.min(1, dt * 0.6);
      const len = Math.hypot(c.dirX, c.dirY) || 1;
      c.dirX /= len;
      c.dirY /= len;
      c.amp = baseAmps[i] * ampScale;
    }

    // Rare natural Rogue Wave during rough/stormy seas
    if (!this.rogue.active && this.currentWaveIntensity > 0.55) {
      this.rareRogueCooldown -= dt * (0.5 + this.currentWaveIntensity);
      if (this.rareRogueCooldown <= 0) {
        this.rareRogueCooldown = 68 + Math.random() * 45;
        this.spawnRogueWave(focusX, focusY, windAngleDeg);
      }
    }

    if (this.rogue.active) {
      this.rogue.travelDist += this.rogue.speed * dt;
      if (this.rogue.travelDist >= this.rogue.maxDist) {
        this.rogue.active = false;
      }
    }
  }

  /**
   * Evaluates exact water elevation, surface slope, and orbital velocity at world (x, y) & time `t`
   * Harbor shelter factor `shelter` (0 = open ocean, 0.65 = sheltered inner cove) damps wave amplitude smoothly.
   */
  public sample(x: number, y: number, t: number, shelter = 0): WaveSample {
    const damp = 1 - shelter * 0.68;
    let h = 0;
    let sx = 0;
    let sy = 0;
    let vx = 0;
    let vy = 0;

    for (let i = 0; i < 4; i++) {
      const c = this.components[i];
      const A = c.amp * damp;
      const phase = c.k * (c.dirX * x + c.dirY * y) - c.omega * t;
      const s = Math.sin(phase);
      const co = Math.cos(phase);

      // Trochoidal sharpened crest: s + 0.22 * steepness * sin(2*phase)
      const sharp = 0.22 * c.steepness;
      const s2 = Math.sin(2 * phase);
      const co2 = Math.cos(2 * phase);

      h += A * (s + sharp * s2);

      const dHdPhase = A * c.k * (co + 2 * sharp * co2);
      sx += dHdPhase * c.dirX;
      sy += dHdPhase * c.dirY;

      // Orbital horizontal water particle speed at crest/trough
      const orb = A * c.omega * s * 0.55;
      vx += c.dirX * orb;
      vy += c.dirY * orb;
    }

    let rogueFactor = 0;
    let foam = Math.max(0, Math.min(1, (h / 14) * this.currentWaveIntensity));

    // Add Rogue Wave ("Song khong lo") asymmetric wall & preceding deep trough!
    if (this.rogue.active) {
      const r = this.rogue;
      const crestX = r.originX + r.dirX * r.travelDist;
      const crestY = r.originY + r.dirY * r.travelDist;
      const relX = x - crestX;
      const relY = y - crestY;

      // Longitudinal distance ahead (+) or behind (-) the moving crest
      const sLong = relX * r.dirX + relY * r.dirY;
      // Lateral distance along the crest wall
      const sLat = -relX * r.dirY + relY * r.dirX;

      if (Math.abs(sLat) < r.halfWidth * 1.4 && Math.abs(sLong) < r.wavelength * 3.2) {
        // Smooth lifecycle fade-in & fade-out near map edges
        const lifeEnv =
          Math.min(1, r.travelDist / 220) * Math.min(1, (r.maxDist - r.travelDist) / 260);
        const latRatio = sLat / r.halfWidth;
        const latEnv = Math.exp(-latRatio * latRatio * 1.65);

        const u = sLong / r.wavelength;
        // Asymmetric profile: steep wall + deep trough just ahead (u > 0)
        // f(u) = (1 - 0.55*u) * exp(-u^2 * 1.35)
        const expTerm = Math.exp(-u * u * 1.35);
        const profile = (1.0 - 0.58 * u) * expTerm;
        const dProfileDu = (-0.58 - 2.7 * u * (1.0 - 0.58 * u)) * expTerm;

        const ampR = r.height * lifeEnv * latEnv * (1 - shelter * 0.45);
        const hRogue = ampR * profile;
        const dHdLong = (ampR / r.wavelength) * dProfileDu;

        h += hRogue;
        sx += dHdLong * r.dirX;
        sy += dHdLong * r.dirY;

        // Powerful horizontal slamming surge inside the rogue crest!
        const slamSpeed = r.speed * 0.58 * Math.max(0, profile) * lifeEnv * latEnv;
        vx += r.dirX * slamSpeed;
        vy += r.dirY * slamSpeed;

        rogueFactor = Math.max(0, profile) * lifeEnv * latEnv;
        foam = Math.min(1, foam + rogueFactor * 1.15);
      }
    }

    return { height: h, slopeX: sx, slopeY: sy, velX: vx, velY: vy, foam, rogueFactor };
  }
}
