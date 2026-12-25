/**
 * ShipBattle — Volumetric 3D Gerstner & Rogue Wave Three.js WebGL2 Ocean
 *
 * True 3D Vertex-Displaced Ocean Surface (NOT a flat 2D sprite or fake concentric ring!):
 * - Inner high-density 3D Gerstner mesh follows camera focus seamlessly (snapped to grid cell to avoid swimming!)
 * - Outer deep-ocean horizon skirt extends to 7000m so Third-Person Chase & Cinematic cameras see an endless sea!
 * - Synchronized 1:1 with `GerstnerWaveField` + `RogueWave` on CPU: ships physically climb the 3D wave slopes,
 *   crest the peaks, plunge into troughs, and capsize when broadsided by a 32-meter 3D Rogue Wave wall!
 * - Ultra-fast fragment shader using pre-baked `uWaterDetail` texture (ZERO per-pixel FBM loops -> 60 FPS on Note10+!)
 */

import * as THREE from 'three';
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

const OCEAN_3D_VERT = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uBathymetry;
  uniform vec4 uWave0;
  uniform vec4 uWave1;
  uniform vec4 uWave2;
  uniform vec4 uWave3;
  uniform vec4 uWaveAmps;
  uniform vec4 uRoguePosDir;
  uniform vec4 uRogueShape;

  varying vec2 vWorldXZ;
  varying vec2 vBathUV;
  varying vec3 vNormal3D;
  varying float vWaveHeight;
  varying float vRogueFoam;
  varying float vRogueProf;

  void accumWave(vec4 w, float amp, vec2 pos, float t, float sharp, inout float h, inout vec2 slope, inout vec2 horizDisp) {
    float ph = w.z * dot(w.xy, pos) - w.w * t;
    float s = sin(ph);
    float c = cos(ph);
    float s2 = sin(2.0 * ph);
    float c2 = cos(2.0 * ph);

    h += amp * (s + sharp * s2);
    float dhdph = amp * w.z * (c + 2.0 * sharp * c2);
    slope += w.xy * dhdph;
    // Trochoidal horizontal pinch toward wave crests for authentic sharp 3D wave ridges!
    horizDisp -= w.xy * (amp * sharp * 2.1 * c);
  }

  void main() {
    vec4 worldPos4 = modelMatrix * vec4(position, 1.0);
    vec2 posXZ = worldPos4.xz;

    vec2 bathUV = clamp((posXZ + ${WORLD_HALF.toFixed(1)}) / ${(WORLD_HALF * 2).toFixed(1)}, 0.0, 1.0);
    vec4 bath = texture2D(uBathymetry, bathUV);
    float shelterDamp = 1.0 - bath.r * 0.58;

    float h = 0.0;
    vec2 slope = vec2(0.0);
    vec2 horizDisp = vec2(0.0);

    accumWave(uWave0, uWaveAmps.x * shelterDamp, posXZ, uTime, 0.099, h, slope, horizDisp);
    accumWave(uWave1, uWaveAmps.y * shelterDamp, posXZ, uTime, 0.084, h, slope, horizDisp);
    accumWave(uWave2, uWaveAmps.z * shelterDamp, posXZ, uTime, 0.070, h, slope, horizDisp);
    accumWave(uWave3, uWaveAmps.w * shelterDamp, posXZ, uTime, 0.055, h, slope, horizDisp);

    float rogueFoam = 0.0;
    float rogueProf = 0.0;
    if (uRogueShape.w > 0.5) {
      vec2 rel = posXZ - uRoguePosDir.xy;
      vec2 d = uRoguePosDir.zw;
      float sLong = dot(rel, d);
      float sLat = -rel.x * d.y + rel.y * d.x;
      float hw = uRogueShape.y;
      float wl = uRogueShape.z;
      if (abs(sLat) < hw * 1.5 && abs(sLong) < wl * 3.5) {
        float latR = sLat / hw;
        float latEnv = exp(-latR * latR * 1.65);
        float u = sLong / wl;
        float expT = exp(-u * u * 1.35);
        float prof = (1.0 - 0.58 * u) * expT;
        float dProfDu = (-0.58 - 2.7 * u * (1.0 - 0.58 * u)) * expT;

        float ampR = uRogueShape.x * latEnv * (0.55 + 0.45 * shelterDamp);
        h += ampR * prof;
        slope += d * ((ampR / wl) * dProfDu);
        horizDisp -= d * (ampR * 0.22 * u * expT);

        rogueProf = prof * latEnv;
        float crestZone = exp(-pow((u + 0.10) * 1.85, 2.0)) * latEnv;
        rogueFoam = clamp(crestZone * (uRogueShape.x / 25.0), 0.0, 1.0);
      }
    }

    worldPos4.xz += horizDisp;
    worldPos4.y = h;

    vWorldXZ = worldPos4.xz;
    vBathUV = bathUV;
    vWaveHeight = h;
    vRogueFoam = rogueFoam;
    vRogueProf = rogueProf;
    vNormal3D = normalize(vec3(-slope.x, 1.0, -slope.y));

    gl_Position = projectionMatrix * viewMatrix * worldPos4;
  }
`;

const OCEAN_3D_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uBathymetry;
  uniform sampler2D uWaterDetail;
  uniform float uTime;
  uniform float uWaveIntensity;
  uniform vec2 uWindDir;
  uniform vec3 uSunDir;
  uniform float uDayFactor;
  uniform float uSunsetFactor;
  uniform float uStormFactor;
  uniform float uLightning;

  varying vec2 vWorldXZ;
  varying vec2 vBathUV;
  varying vec3 vNormal3D;
  varying float vWaveHeight;
  varying float vRogueFoam;
  varying float vRogueProf;

  void main() {
    float inBounds = step(0.002, vBathUV.x) * step(vBathUV.x, 0.998) * step(0.002, vBathUV.y) * step(vBathUV.y, 0.998);
    vec4 bath = texture2D(uBathymetry, vBathUV) * inBounds;
    float shallow = bath.r;
    float shoreProx = bath.g;
    float reefMask = bath.b;

    vec2 drift = uWindDir * (uTime * (0.045 + uWaveIntensity * 0.075));
    vec3 detA = texture2D(uWaterDetail, vWorldXZ * 0.0038 + drift).rgb;
    vec3 detB = texture2D(uWaterDetail, vWorldXZ * 0.0092 - drift * 0.72).rgb;

    float swellNoise = detA.r * 0.6 + detB.r * 0.4;
    float foamLace = detA.g * 0.45 + detB.g * 0.55;
    float causVal = detA.b * 0.55 + detB.b * 0.45;

    // Perturb shallow lookup slightly for painterly lagoon shimmer
    float depthMix = clamp(shallow + (swellNoise - 0.5) * 0.06 * inBounds, 0.0, 1.0);

    // ART LOCK Carbon hand-painted tropical emerald-turquoise lagoon color ramp
    vec3 colDeep     = vec3(0.028, 0.195, 0.302);
    vec3 colChannel  = vec3(0.052, 0.398, 0.474);
    vec3 colEmerald  = vec3(0.118, 0.628, 0.582);
    vec3 colSandAqua = vec3(0.548, 0.858, 0.790);

    vec3 waterCol = mix(colDeep, colChannel, smoothstep(0.0, 0.34, depthMix + swellNoise * 0.08));
    waterCol = mix(waterCol, colEmerald, smoothstep(0.26, 0.68, depthMix + reefMask * 0.24));
    waterCol = mix(waterCol, colSandAqua, smoothstep(0.66, 0.96, depthMix));

    // 3D Volumetric Directional Wave Lighting + Subsurface Emerald Scattering through high crests!
    vec3 N = normalize(vNormal3D + vec3((detA.r - 0.5) * 0.22, 0.0, (detB.r - 0.5) * 0.22));
    float ndotl = max(0.18, dot(N, normalize(uSunDir)));
    waterCol *= (0.72 + ndotl * 0.42);

    float sss = clamp(vWaveHeight / 15.0, 0.0, 1.0) * (1.0 - N.y * 0.45);
    waterCol += vec3(0.06, 0.26, 0.24) * sss;

    // Rogue Wave deep trough darkening & translucent jade wave-face glow
    waterCol *= (1.0 - clamp(-vRogueProf * 1.35, 0.0, 0.58) * 0.58);
    waterCol = mix(waterCol, vec3(0.15, 0.74, 0.68), clamp(vRogueProf, 0.0, 1.0) * 0.48);

    // Underwater sun caustics in emerald shallows
    float causVis = smoothstep(0.14, 0.84, depthMix) * (0.25 + 0.75 * uDayFactor) * (1.0 - uStormFactor * 0.68);
    waterCol += vec3(0.32, 0.58, 0.52) * causVal * causVis * 0.55;

    // Shoreline lapping surf & 3D wave-crest whitecaps
    float foamMask = 0.0;
    if (shoreProx > 0.22) {
      float ns = smoothstep(0.22, 0.95, shoreProx);
      float lap = smoothstep(0.74, 0.98, sin(ns * 16.0 - uTime * (1.6 + uWaveIntensity * 1.5) + swellNoise * 3.0)) * ns * (1.0 - smoothstep(0.84, 0.99, ns));
      float wash = smoothstep(0.66, 0.96, ns + (swellNoise - 0.5) * 0.14) * smoothstep(0.32, 0.72, foamLace + 0.22);
      foamMask = max(foamMask, clamp((wash * 0.62 + lap * 0.36) * (0.55 + uWaveIntensity * 0.55), 0.0, 0.84));
    }

    // 3D Gerstner crest whitecaps & towering Rogue Wave breaking foam wall
    float crestCap = smoothstep(3.4, 11.2, vWaveHeight + (swellNoise - 0.5) * 4.0) * smoothstep(0.34, 0.75, foamLace);
    foamMask = max(foamMask, crestCap * (0.16 + uWaveIntensity * 0.52));
    if (vRogueFoam > 0.01) {
      foamMask = max(foamMask, clamp(vRogueFoam * (0.55 + foamLace * 0.55), 0.0, 0.96));
    }

    // Diurnal Sunset / Night / Storm color grading
    vec3 sunsetTint = mix(vec3(0.76, 0.48, 0.44), vec3(1.16, 0.86, 0.62), ndotl);
    waterCol = mix(waterCol, waterCol * sunsetTint, uSunsetFactor * 0.74);

    vec3 stormSlate = vec3(dot(waterCol, vec3(0.299, 0.587, 0.114))) * vec3(0.60, 0.74, 0.82);
    waterCol = mix(waterCol, stormSlate, uStormFactor * 0.60);

    vec3 nightCol = waterCol * vec3(0.24, 0.36, 0.54) + vec3(0.01, 0.03, 0.07);
    waterCol = mix(nightCol, waterCol, clamp(uDayFactor * 0.88 + uSunsetFactor * 0.45, 0.0, 1.0));

    // Blend painted sea foam
    vec3 foamRgb = vec3(0.93, 0.99, 0.98) * mix(
      vec3(0.32, 0.46, 0.64),
      mix(vec3(0.98, 1.0, 0.99), vec3(1.0, 0.84, 0.64), uSunsetFactor),
      clamp(uDayFactor * 0.92 + uSunsetFactor * 0.58, 0.0, 1.0)
    );
    waterCol = mix(waterCol, foamRgb, foamMask);

    // Crisp sun / sunset / moonlight specular diamond glints on 3D wave normals
    vec3 V = normalize(cameraPosition - vec3(vWorldXZ.x, vWaveHeight, vWorldXZ.y));
    vec3 H = normalize(normalize(uSunDir) + V);
    float spec = pow(max(0.0, dot(N, H)), 72.0) * (1.0 - uStormFactor * 0.75);
    vec3 specCol = mix(
      vec3(0.72, 0.88, 1.0),
      mix(vec3(1.0, 0.99, 0.92), vec3(1.0, 0.74, 0.36), uSunsetFactor),
      clamp(uDayFactor + uSunsetFactor, 0.0, 1.0)
    );
    waterCol += specCol * spec * 0.65;

    waterCol += vec3(0.38, 0.48, 0.58) * uLightning;

    // Slight transparency ONLY over ultra-shallow reefs so 3D coral reef meshes beneath shimmer through!
    float waterAlpha = mix(0.98, 0.74, smoothstep(0.22, 0.75, shallow + reefMask * 0.4));
    gl_FragColor = vec4(clamp(waterCol, 0.0, 1.0), waterAlpha);
  }
`;

export class ThreeVolumetricOcean {
  public readonly group = new THREE.Group();
  private innerMesh: THREE.Mesh;
  private outerSkirtMesh: THREE.Mesh;
  public readonly material: THREE.ShaderMaterial;

  private bathymetryCanvas: HTMLCanvasElement;
  private bathymetryTex: THREE.CanvasTexture;

  constructor(waterDetailTex: THREE.CanvasTexture, isMobile: boolean) {
    this.bathymetryCanvas = document.createElement('canvas');
    this.bathymetryCanvas.width = 512;
    this.bathymetryCanvas.height = 512;
    this.bathymetryTex = new THREE.CanvasTexture(this.bathymetryCanvas);
    this.bathymetryTex.wrapS = THREE.ClampToEdgeWrapping;
    this.bathymetryTex.wrapT = THREE.ClampToEdgeWrapping;

    this.material = new THREE.ShaderMaterial({
      vertexShader: OCEAN_3D_VERT,
      fragmentShader: OCEAN_3D_FRAG,
      transparent: true,
      depthWrite: true,
      uniforms: {
        uBathymetry: { value: this.bathymetryTex },
        uWaterDetail: { value: waterDetailTex },
        uTime: { value: 0 },
        uWaveIntensity: { value: 0.32 },
        uWindDir: { value: new THREE.Vector2(0.85, 0.52) },
        uSunDir: { value: new THREE.Vector3(0.45, 0.78, -0.42).normalize() },
        uDayFactor: { value: 1.0 },
        uSunsetFactor: { value: 0.0 },
        uStormFactor: { value: 0.0 },
        uLightning: { value: 0.0 },
        uWave0: { value: new THREE.Vector4(0.86, 0.51, 0.017, 1.55) },
        uWave1: { value: new THREE.Vector4(0.94, -0.34, 0.028, 1.98) },
        uWave2: { value: new THREE.Vector4(0.58, 0.81, 0.043, 2.45) },
        uWave3: { value: new THREE.Vector4(-0.35, 0.93, 0.068, 3.1) },
        uWaveAmps: { value: new THREE.Vector4(4.5, 2.8, 1.7, 0.95) },
        uRoguePosDir: { value: new THREE.Vector4(0, 0, 1, 0) },
        uRogueShape: { value: new THREE.Vector4(0, 650, 130, 0) },
      },
    });

    // High-density inner 3D wave grid covering the 3000x3000m playable archipelago
    const innerSegs = isMobile ? 104 : 148;
    const innerGeom = new THREE.PlaneGeometry(3200, 3200, innerSegs, innerSegs);
    innerGeom.rotateX(-Math.PI / 2);
    this.innerMesh = new THREE.Mesh(innerGeom, this.material);
    this.innerMesh.frustumCulled = false;
    this.innerMesh.renderOrder = 1;

    // Outer deep-sea horizon ring (3200m -> 9600m) for Third-Person Chase & Cinematic views
    const outerGeom = this.buildHorizonRingGeometry(1600, 5200, 36);
    this.outerSkirtMesh = new THREE.Mesh(outerGeom, this.material);
    this.outerSkirtMesh.frustumCulled = false;
    this.outerSkirtMesh.renderOrder = 1;

    this.group.add(this.innerMesh, this.outerSkirtMesh);
  }

  private buildHorizonRingGeometry(innerHalf: number, outerHalf: number, segsPerSide: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const indices: number[] = [];
    // Build 4 hollow ring quads subdivided cleanly so there's zero overdraw inside `innerHalf`!
    const rings = 6;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const rad = innerHalf + (outerHalf - innerHalf) * Math.pow(t, 1.6);
      for (let s = 0; s < segsPerSide * 4; s++) {
        const side = Math.floor(s / segsPerSide);
        const u = (s % segsPerSide) / segsPerSide * 2 - 1;
        let x = 0;
        let z = 0;
        if (side === 0) { x = u * rad; z = -rad; }
        else if (side === 1) { x = rad; z = u * rad; }
        else if (side === 2) { x = -u * rad; z = rad; }
        else { x = -rad; z = -u * rad; }
        positions.push(x, 0, z);
      }
    }
    const stride = segsPerSide * 4;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < stride; s++) {
        const nextS = (s + 1) % stride;
        const a = r * stride + s;
        const b = r * stride + nextS;
        const c = (r + 1) * stride + nextS;
        const d = (r + 1) * stride + s;
        indices.push(a, d, c, a, c, b);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    return g;
  }

  public bakeBathymetry(stamps: BathymetryStamp[]): void {
    const W = this.bathymetryCanvas.width;
    const H = this.bathymetryCanvas.height;
    const ctx = this.bathymetryCanvas.getContext('2d')!;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);

    // Note: WebGL Texture UV v=0 is bottom (canvas Y=H), v=1 is top (canvas Y=0), whereas in vertex shader
    // bathUV = (posXZ + WORLD_HALF) / (2*WORLD_HALF). Setting flipY = false aligns canvas (0,0) directly with (-WORLD_HALF, -WORLD_HALF)!
    this.bathymetryTex.flipY = false;

    const toMapX = (wx: number) => ((wx + WORLD_HALF) / (WORLD_HALF * 2)) * W;
    const toMapY = (wz: number) => ((wz + WORLD_HALF) / (WORLD_HALF * 2)) * H;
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
    this.bathymetryTex.needsUpdate = true;
  }

  public update(
    simTime: number,
    env: EnvironmentState,
    waves: GerstnerWaveField,
    sunDir: THREE.Vector3,
    lightningFlash: number,
    focusX: number,
    focusZ: number
  ): void {
    // Snap inner ocean mesh to 32m grid steps around camera focus so high-res wave vertices always surround the player!
    const snap = 32;
    const gx = Math.round(focusX / snap) * snap;
    const gz = Math.round(focusZ / snap) * snap;
    this.innerMesh.position.set(gx, 0, gz);
    this.outerSkirtMesh.position.set(gx, 0, gz);

    const windRad = (env.windAngleDeg * Math.PI) / 180;
    const h = ((env.timeOfDay % 24) + 24) % 24;
    const sunElev = Math.sin(((h - 6) / 12) * Math.PI);
    const dayFactor = Math.max(0, Math.min(1, (sunElev + 0.12) / 0.72));
    const sunsetFactor = Math.min(
      1,
      Math.exp(-Math.pow((h - 17.8) / 1.35, 2)) + Math.exp(-Math.pow((h - 6.2) / 1.25, 2)) * 0.85
    );
    const stormFactor = Math.min(1, env.rainIntensity * 0.85 + Math.max(0, waves.currentWaveIntensity - 0.5) * 0.5);

    const u = this.material.uniforms;
    u.uTime.value = simTime;
    u.uWaveIntensity.value = waves.currentWaveIntensity;
    (u.uWindDir.value as THREE.Vector2).set(Math.cos(windRad), Math.sin(windRad));
    (u.uSunDir.value as THREE.Vector3).copy(sunDir);
    u.uDayFactor.value = dayFactor;
    u.uSunsetFactor.value = sunsetFactor;
    u.uStormFactor.value = stormFactor;
    u.uLightning.value = lightningFlash;

    const c = waves.components;
    (u.uWave0.value as THREE.Vector4).set(c[0].dirX, c[0].dirY, c[0].k, c[0].omega);
    (u.uWave1.value as THREE.Vector4).set(c[1].dirX, c[1].dirY, c[1].k, c[1].omega);
    (u.uWave2.value as THREE.Vector4).set(c[2].dirX, c[2].dirY, c[2].k, c[2].omega);
    (u.uWave3.value as THREE.Vector4).set(c[3].dirX, c[3].dirY, c[3].k, c[3].omega);
    (u.uWaveAmps.value as THREE.Vector4).set(c[0].amp, c[1].amp, c[2].amp, c[3].amp);

    const r = waves.rogue;
    const rogueLife = r.active
      ? Math.min(1, r.travelDist / 220) * Math.min(1, (r.maxDist - r.travelDist) / 260)
      : 0;
    const crestX = r.originX + r.dirX * r.travelDist;
    const crestY = r.originY + r.dirY * r.travelDist;
    (u.uRoguePosDir.value as THREE.Vector4).set(crestX, crestY, r.dirX, r.dirY);
    (u.uRogueShape.value as THREE.Vector4).set(r.height * rogueLife, r.halfWidth, r.wavelength, r.active ? 1.0 : 0.0);
  }
}
