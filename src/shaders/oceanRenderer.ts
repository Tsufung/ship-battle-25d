/**
 * ShipBattle — Two-Pass 2.5D Hand-Painted Emerald Lagoon & Gerstner / Rogue-Wave Ocean GLSL Shader
 *
 * Synchronized 1:1 with `GerstnerWaveField` on CPU:
 * - Evaluates exact 4-component directional Gerstner wave elevation + towering Rogue Wave wall ("Song khong lo")
 * - Renders deep dark preceding trough, emerald subsurface wave-face glow, and roaring curling white crest foam
 *   so ships physically lift, pitch, roll, and capsize on the exact visible 3D waves!
 */

import { GlProgram, Mesh, MeshGeometry, Shader, Texture } from 'pixi.js';
import type { GerstnerWaveField } from '../physics/gerstnerWaves';
import type { EnvironmentState } from '../types';

export interface BathymetryStamp {
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotation?: number;
  kind: 'island' | 'reef' | 'pier';
}

const WORLD_HALF = 2200;

const OCEAN_VERTEX = `
  in vec2 aPosition;
  in vec2 aUV;

  out vec2 vUV;
  out vec2 vWorld;

  uniform mat3 uProjectionMatrix;
  uniform mat3 uWorldTransformMatrix;
  uniform mat3 uTransformMatrix;

  void main() {
    vUV = aUV;
    vWorld = aPosition;
    mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
    gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  }
`;

const GERSTNER_COMMON_GLSL = `
  // 4 Gerstner components packed into vec4s:
  // uWaveA_0..3 = vec4(dirX, dirY, k, omega), uWaveB = vec4(amp0, amp1, amp2, amp3)
  uniform vec4 uWave0;
  uniform vec4 uWave1;
  uniform vec4 uWave2;
  uniform vec4 uWave3;
  uniform vec4 uWaveAmps;

  // Rogue Wave ("Song khong lo"):
  // uRoguePosDir = vec4(crestX, crestY, dirX, dirY)
  // uRogueShape  = vec4(effectiveAmp, halfWidth, wavelength, activeFlag)
  uniform vec4 uRoguePosDir;
  uniform vec4 uRogueShape;

  float evalSingleWave(vec4 w, float amp, vec2 pos, float t, float sharp) {
    float ph = w.z * dot(w.xy, pos) - w.w * t;
    return amp * (sin(ph) + sharp * sin(2.0 * ph));
  }

  // Returns vec3(totalHeight, rogueProfile, rogueCrestFoam)
  vec3 evalOceanField(vec2 pos, float t, float shelterDamp) {
    float h = 0.0;
    h += evalSingleWave(uWave0, uWaveAmps.x * shelterDamp, pos, t, 0.099);
    h += evalSingleWave(uWave1, uWaveAmps.y * shelterDamp, pos, t, 0.084);
    h += evalSingleWave(uWave2, uWaveAmps.z * shelterDamp, pos, t, 0.070);
    h += evalSingleWave(uWave3, uWaveAmps.w * shelterDamp, pos, t, 0.055);

    float rogueProf = 0.0;
    float rogueFoam = 0.0;
    if (uRogueShape.w > 0.5) {
      vec2 rel = pos - uRoguePosDir.xy;
      vec2 d = uRoguePosDir.zw;
      float sLong = dot(rel, d);
      float sLat = -rel.x * d.y + rel.y * d.x;
      float hw = uRogueShape.y;
      float wl = uRogueShape.z;
      if (abs(sLat) < hw * 1.45 && abs(sLong) < wl * 3.4) {
        float latR = sLat / hw;
        float latEnv = exp(-latR * latR * 1.65);
        float u = sLong / wl;
        float expT = exp(-u * u * 1.35);
        float prof = (1.0 - 0.58 * u) * expT;
        rogueProf = prof * latEnv;
        h += uRogueShape.x * rogueProf * (0.55 + 0.45 * shelterDamp);
        // Breaking white foam concentrated at and slightly trailing the towering crest!
        float crestZone = exp(-pow((u + 0.12) * 1.85, 2.0)) * latEnv;
        rogueFoam = clamp(crestZone * (uRogueShape.x / 26.0), 0.0, 1.0);
      }
    }
    return vec3(h, rogueProf, rogueFoam);
  }
`;

const OCEAN_BASE_FRAGMENT = `
  precision highp float;

  in vec2 vUV;
  in vec2 vWorld;
  out vec4 finalColor;

  uniform sampler2D uBathymetry;
  uniform float uTime;
  uniform float uWaveHeight;
  uniform vec2 uWindDir;
  uniform float uDayFactor;
  uniform float uSunsetFactor;
  uniform float uStormFactor;
  uniform float uLightning;

  ${GERSTNER_COMMON_GLSL}

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 3; i++) {
      v += a * noise(p);
      p = rot * p * 2.04;
      a *= 0.5;
    }
    return v;
  }

  float caustics(vec2 p, float t) {
    vec2 uv1 = p * 0.014 + vec2(t * 0.035, -t * 0.025);
    vec2 uv2 = p * 0.018 + vec2(-t * 0.028, t * 0.032);
    float w1 = sin(uv1.x * 6.283 + sin(uv1.y * 5.1 + t * 0.7)) * cos(uv1.y * 6.283 + cos(uv1.x * 4.7 - t * 0.6));
    float w2 = sin(uv2.x * 5.8 - cos(uv2.y * 6.1 - t * 0.5)) * cos(uv2.y * 5.4 + sin(uv2.x * 5.3 + t * 0.8));
    float c = 1.0 - abs(w1 + w2) * 0.55;
    return pow(clamp(c, 0.0, 1.0), 4.5);
  }

  void main() {
    vec4 bath = texture(uBathymetry, vUV);
    float shallow = bath.r;
    float reefMask = bath.b;
    float shelterDamp = 1.0 - shallow * 0.55;

    // Evaluate physical Gerstner + Rogue Wave field!
    vec3 gField = evalOceanField(vWorld, uTime, shelterDamp);
    float waveElev = gField.x;     // -18..+35
    float rogueProf = gField.y;    // negative in deep trough, positive on monster wall

    float waveSpd = 0.45 + uWaveHeight * 0.95;
    vec2 drift = uWindDir * (uTime * 17.0 * waveSpd);
    float n1 = fbm((vWorld + drift) * 0.0045);
    float n2 = fbm((vWorld * 1.35 - drift * 0.65) * 0.0098);

    vec2 refractUV = vUV + (vec2(n1, n2) - 0.5) * (0.004 + uWaveHeight * 0.007) + uWindDir * (waveElev * 0.00025);
    float refrShallow = texture(uBathymetry, clamp(refractUV, 0.001, 0.999)).r;
    float depthMix = clamp(mix(shallow, refrShallow, 0.65), 0.0, 1.0);

    vec3 colDeep     = vec3(0.028, 0.198, 0.305);
    vec3 colChannel  = vec3(0.052, 0.398, 0.474);
    vec3 colEmerald  = vec3(0.118, 0.624, 0.580);
    vec3 colSandAqua = vec3(0.545, 0.855, 0.788);

    vec3 waterCol = mix(colDeep, colChannel, smoothstep(0.0, 0.34, depthMix + n1 * 0.06));
    waterCol = mix(waterCol, colEmerald, smoothstep(0.26, 0.68, depthMix + reefMask * 0.22));
    waterCol = mix(waterCol, colSandAqua, smoothstep(0.66, 0.96, depthMix));

    // Gerstner 3D wave elevation shading: crests glow warmer jade-aqua, troughs darken deeply!
    float normElev = clamp(waveElev / 16.0, -1.2, 1.6);
    waterCol += vec3(0.05, 0.15, 0.14) * max(0.0, normElev);
    waterCol *= 1.0 + min(0.0, normElev) * 0.28;

    // Rogue Wave dramatic visual wall: deep dark preceding abyssal trough + subsurface emerald crest glow!
    if (uRogueShape.w > 0.5) {
      float troughDark = clamp(-rogueProf * 1.4, 0.0, 0.65);
      waterCol *= (1.0 - troughDark * 0.62);
      float wallGlow = clamp(rogueProf, 0.0, 1.0);
      waterCol = mix(waterCol, vec3(0.14, 0.72, 0.68), wallGlow * 0.52);
    }

    // Underwater sun caustics (clearest in calm/light tropical seas)
    float caus = caustics(vWorld + vec2(n1 * 24.0, n2 * 24.0), uTime * (0.65 + uWaveHeight * 0.5));
    float causVis = smoothstep(0.15, 0.82, depthMix) * (0.25 + 0.75 * uDayFactor) * (1.0 - uStormFactor * 0.68);
    waterCol += vec3(0.30, 0.56, 0.50) * caus * causVis * 0.44;

    // Diurnal & Storm grading
    float crest = smoothstep(-0.2, 0.65, normElev + (n1 - 0.5) * 0.5);
    vec3 sunsetTint = mix(vec3(0.75, 0.48, 0.44), vec3(1.14, 0.86, 0.64), crest);
    waterCol = mix(waterCol, waterCol * sunsetTint, uSunsetFactor * 0.72);

    vec3 stormSlate = vec3(dot(waterCol, vec3(0.299, 0.587, 0.114))) * vec3(0.60, 0.74, 0.82);
    waterCol = mix(waterCol, stormSlate, uStormFactor * 0.60);

    vec3 nightCol = waterCol * vec3(0.24, 0.36, 0.54) + vec3(0.01, 0.03, 0.07);
    waterCol = mix(nightCol, waterCol, clamp(uDayFactor * 0.88 + uSunsetFactor * 0.45, 0.0, 1.0));

    waterCol += vec3(0.38, 0.48, 0.58) * uLightning;

    finalColor = vec4(clamp(waterCol, 0.0, 1.0), 1.0);
  }
`;

const OCEAN_SURFACE_FRAGMENT = `
  precision highp float;

  in vec2 vUV;
  in vec2 vWorld;
  out vec4 finalColor;

  uniform sampler2D uBathymetry;
  uniform float uTime;
  uniform float uWaveHeight;
  uniform vec2 uWindDir;
  uniform float uDayFactor;
  uniform float uSunsetFactor;
  uniform float uStormFactor;
  uniform float uLightning;

  ${GERSTNER_COMMON_GLSL}

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec4 bath = texture(uBathymetry, vUV);
    float shallow = bath.r;
    float shoreProx = bath.g;

    vec3 gField = evalOceanField(vWorld, uTime, 1.0 - shallow * 0.55);
    float waveElev = gField.x;
    float rogueFoam = gField.z;

    float spd = 0.5 + uWaveHeight * 1.05;
    vec2 drift = uWindDir * (uTime * 20.0 * spd);

    float nA = noise((vWorld + drift) * 0.022);
    float nB = noise((vWorld * 1.45 - drift * 0.75) * 0.041);
    float nC = noise((vWorld + drift * 0.45) * 0.095);

    float alpha = 0.0;
    vec3 surfCol = vec3(0.93, 0.99, 0.98);

    // 1. Tight shoreline lapping surf & sea foam right along beaches & piers (calmer when uWaveHeight is low)
    if (shoreProx > 0.24) {
      float normShore = smoothstep(0.24, 0.95, shoreProx);
      float wavePhase = normShore * 16.0 - uTime * (1.5 + uWaveHeight * 1.6) + nA * 2.4;
      float lapCrest = smoothstep(0.76, 0.98, sin(wavePhase)) * normShore * (1.0 - smoothstep(0.82, 0.99, normShore));
      float beachWash = smoothstep(0.66, 0.96, normShore + (nB - 0.5) * 0.14);
      float lace = smoothstep(0.36, 0.72, nC + beachWash * 0.28);
      float shoreActivity = 0.55 + uWaveHeight * 0.55;
      float foam = clamp((beachWash * lace * 0.58 + lapCrest * 0.34) * shoreActivity, 0.0, 0.78);
      alpha = max(alpha, foam);
    }

    // 2. Gerstner 3D Wave Crest Ribbon Highlights & Storm Whitecaps
    float gerstnerCrest = smoothstep(3.2, 11.5, waveElev + (nA - 0.5) * 4.0);
    alpha = max(alpha, gerstnerCrest * (0.14 + uWaveHeight * 0.42) * smoothstep(0.32, 0.75, nC + 0.15));

    // 3. Towering Rogue Wave Roaring Curling Foam Wall!
    if (rogueFoam > 0.01) {
      float sprayStreaks = smoothstep(0.22, 0.78, nB * 0.5 + nC * 0.6 + rogueFoam * 0.45);
      alpha = max(alpha, clamp(rogueFoam * (0.55 + sprayStreaks * 0.45), 0.0, 0.94));
    }

    // 4. Fine diamond Sun / Sunset / Moonlight Specular Sparkles
    float s1 = noise((vWorld + drift * 1.35) * 0.19);
    float s2 = noise((vWorld - drift * 1.1) * 0.23);
    float sparkleMask = smoothstep(0.71, 0.83, s1 * s2 + max(0.0, waveElev * 0.012));
    float lightVis = (0.16 + 0.84 * clamp(uDayFactor + uSunsetFactor * 0.9, 0.0, 1.0)) * (1.0 - uStormFactor * 0.78);
    float glint = sparkleMask * lightVis * 0.66;

    vec3 glintColor = mix(
      vec3(0.72, 0.88, 1.0),
      mix(vec3(1.0, 0.99, 0.92), vec3(1.0, 0.76, 0.38), uSunsetFactor),
      clamp(uDayFactor + uSunsetFactor, 0.0, 1.0)
    );

    vec3 litFoam = surfCol * mix(
      vec3(0.30, 0.44, 0.62),
      mix(vec3(0.96, 1.0, 0.99), vec3(1.0, 0.82, 0.62), uSunsetFactor),
      clamp(uDayFactor * 0.92 + uSunsetFactor * 0.58, 0.0, 1.0)
    );
    litFoam += vec3(0.42, 0.52, 0.66) * uLightning;

    vec3 outRgb = mix(litFoam, glintColor, clamp(glint * 1.8, 0.0, 1.0));
    float outAlpha = clamp(alpha + glint, 0.0, 0.94);

    finalColor = vec4(outRgb * outAlpha, outAlpha);
  }
`;

function createUniformPack() {
  return {
    uTime: { value: 0, type: 'f32' as const },
    uWaveHeight: { value: 0.32, type: 'f32' as const },
    uWindDir: { value: new Float32Array([0.85, 0.52]), type: 'vec2<f32>' as const },
    uDayFactor: { value: 1.0, type: 'f32' as const },
    uSunsetFactor: { value: 0.0, type: 'f32' as const },
    uStormFactor: { value: 0.0, type: 'f32' as const },
    uLightning: { value: 0.0, type: 'f32' as const },
    uWave0: { value: new Float32Array([0.86, 0.51, 0.017, 1.55]), type: 'vec4<f32>' as const },
    uWave1: { value: new Float32Array([0.94, -0.34, 0.028, 1.98]), type: 'vec4<f32>' as const },
    uWave2: { value: new Float32Array([0.58, 0.81, 0.043, 2.45]), type: 'vec4<f32>' as const },
    uWave3: { value: new Float32Array([-0.35, 0.93, 0.068, 3.1]), type: 'vec4<f32>' as const },
    uWaveAmps: { value: new Float32Array([4.5, 2.8, 1.7, 0.95]), type: 'vec4<f32>' as const },
    uRoguePosDir: { value: new Float32Array([0, 0, 1, 0]), type: 'vec4<f32>' as const },
    uRogueShape: { value: new Float32Array([0, 650, 130, 0]), type: 'vec4<f32>' as const },
  };
}

export class OceanShaderRenderer {
  public readonly baseMesh: Mesh<MeshGeometry, Shader>;
  public readonly surfaceOverlayMesh: Mesh<MeshGeometry, Shader>;

  private baseShader: Shader;
  private surfaceShader: Shader;
  private bathymetryCanvas: HTMLCanvasElement;
  private bathymetryTexture: Texture;

  constructor() {
    this.bathymetryCanvas = document.createElement('canvas');
    this.bathymetryCanvas.width = 512;
    this.bathymetryCanvas.height = 512;
    this.bathymetryTexture = Texture.from(this.bathymetryCanvas);

    const geom = new MeshGeometry({
      positions: new Float32Array([
        -WORLD_HALF, -WORLD_HALF,
         WORLD_HALF, -WORLD_HALF,
         WORLD_HALF,  WORLD_HALF,
        -WORLD_HALF,  WORLD_HALF,
      ]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });

    this.baseShader = new Shader({
      glProgram: GlProgram.from({ vertex: OCEAN_VERTEX, fragment: OCEAN_BASE_FRAGMENT }),
      resources: {
        uBathymetry: this.bathymetryTexture.source,
        oceanUniforms: createUniformPack(),
      },
    });

    this.surfaceShader = new Shader({
      glProgram: GlProgram.from({ vertex: OCEAN_VERTEX, fragment: OCEAN_SURFACE_FRAGMENT }),
      resources: {
        uBathymetry: this.bathymetryTexture.source,
        oceanUniforms: createUniformPack(),
      },
    });

    this.baseMesh = new Mesh({ geometry: geom, shader: this.baseShader });
    this.surfaceOverlayMesh = new Mesh({ geometry: geom, shader: this.surfaceShader });
  }

  public bakeBathymetry(stamps: BathymetryStamp[]): void {
    const W = this.bathymetryCanvas.width;
    const H = this.bathymetryCanvas.height;
    const ctx = this.bathymetryCanvas.getContext('2d')!;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    const toMapX = (wx: number) => ((wx + WORLD_HALF) / (WORLD_HALF * 2)) * W;
    const toMapY = (wy: number) => ((wy + WORLD_HALF) / (WORLD_HALF * 2)) * H;
    const scaleR = (wr: number) => (wr / (WORLD_HALF * 2)) * W;

    ctx.globalCompositeOperation = 'lighter';

    const lagoonG = ctx.createRadialGradient(toMapX(-40), toMapY(20), 10, toMapX(-40), toMapY(20), scaleR(980));
    lagoonG.addColorStop(0, 'rgba(105, 0, 70, 1)');
    lagoonG.addColorStop(0.65, 'rgba(65, 0, 40, 1)');
    lagoonG.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = lagoonG;
    ctx.fillRect(0, 0, W, H);

    for (const s of stamps) {
      const cx = toMapX(s.x);
      const cy = toMapY(s.y);
      const rx = Math.max(4, scaleR(s.rx));
      const ry = Math.max(4, scaleR(s.ry));

      ctx.save();
      ctx.translate(cx, cy);
      if (s.rotation) ctx.rotate(s.rotation);
      ctx.scale(1, ry / rx);

      if (s.kind === 'island') {
        const g = ctx.createRadialGradient(0, 0, rx * 0.32, 0, 0, rx * 1.48);
        g.addColorStop(0, 'rgba(245, 255, 40, 1)');
        g.addColorStop(0.56, 'rgba(195, 210, 60, 1)');
        g.addColorStop(0.78, 'rgba(115, 75, 40, 1)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.48, 0, Math.PI * 2);
        ctx.fill();
      } else if (s.kind === 'reef') {
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx * 1.35);
        g.addColorStop(0, 'rgba(120, 30, 220, 1)');
        g.addColorStop(0.6, 'rgba(75, 12, 130, 1)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.35, 0, Math.PI * 2);
        ctx.fill();
      } else if (s.kind === 'pier') {
        const g = ctx.createRadialGradient(0, 0, 2, 0, 0, rx * 1.25);
        g.addColorStop(0, 'rgba(65, 195, 0, 1)');
        g.addColorStop(0.65, 'rgba(35, 95, 0, 1)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, rx * 1.25, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }

    ctx.globalCompositeOperation = 'source-over';
    this.bathymetryTexture.source.update();
  }

  public update(elapsedSec: number, env: EnvironmentState, waves: GerstnerWaveField, lightningFlash: number): void {
    const windRad = (env.windAngleDeg * Math.PI) / 180;
    const wx = Math.cos(windRad);
    const wy = Math.sin(windRad);

    const h = ((env.timeOfDay % 24) + 24) % 24;
    const sunElev = Math.sin(((h - 6) / 12) * Math.PI);
    const dayFactor = Math.max(0, Math.min(1, (sunElev + 0.12) / 0.72));
    const sunsetEvening = Math.exp(-Math.pow((h - 17.8) / 1.35, 2));
    const sunriseMorning = Math.exp(-Math.pow((h - 6.2) / 1.25, 2)) * 0.85;
    const sunsetFactor = Math.min(1, sunsetEvening + sunriseMorning);
    const stormFactor = Math.min(1, env.rainIntensity * 0.85 + Math.max(0, waves.currentWaveIntensity - 0.5) * 0.5);

    const c = waves.components;
    const r = waves.rogue;
    const rogueLife = r.active
      ? Math.min(1, r.travelDist / 220) * Math.min(1, (r.maxDist - r.travelDist) / 260)
      : 0;
    const crestX = r.originX + r.dirX * r.travelDist;
    const crestY = r.originY + r.dirY * r.travelDist;

    for (const sh of [this.baseShader, this.surfaceShader]) {
      const u = sh.resources.oceanUniforms.uniforms;
      u.uTime = elapsedSec;
      u.uWaveHeight = waves.currentWaveIntensity;
      u.uWindDir[0] = wx;
      u.uWindDir[1] = wy;
      u.uDayFactor = dayFactor;
      u.uSunsetFactor = sunsetFactor;
      u.uStormFactor = stormFactor;
      u.uLightning = lightningFlash;

      u.uWave0[0] = c[0].dirX; u.uWave0[1] = c[0].dirY; u.uWave0[2] = c[0].k; u.uWave0[3] = c[0].omega;
      u.uWave1[0] = c[1].dirX; u.uWave1[1] = c[1].dirY; u.uWave1[2] = c[1].k; u.uWave1[3] = c[1].omega;
      u.uWave2[0] = c[2].dirX; u.uWave2[1] = c[2].dirY; u.uWave2[2] = c[2].k; u.uWave2[3] = c[2].omega;
      u.uWave3[0] = c[3].dirX; u.uWave3[1] = c[3].dirY; u.uWave3[2] = c[3].k; u.uWave3[3] = c[3].omega;

      u.uWaveAmps[0] = c[0].amp;
      u.uWaveAmps[1] = c[1].amp;
      u.uWaveAmps[2] = c[2].amp;
      u.uWaveAmps[3] = c[3].amp;

      u.uRoguePosDir[0] = crestX;
      u.uRoguePosDir[1] = crestY;
      u.uRoguePosDir[2] = r.dirX;
      u.uRoguePosDir[3] = r.dirY;

      u.uRogueShape[0] = r.height * rogueLife;
      u.uRogueShape[1] = r.halfWidth;
      u.uRogueShape[2] = r.wavelength;
      u.uRogueShape[3] = r.active ? 1.0 : 0.0;
    }
  }
}
