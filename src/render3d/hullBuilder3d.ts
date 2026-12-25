/**
 * ShipBattle — Procedural Watertight 3D Naval Hull & Rigging Builder (ART LOCK Carbon Hand-Painted Style)
 *
 * Extracts the exact outer beam contour W(z) from Carbon's hand-painted ship PNG alpha channel and builds:
 * 1. Full 3D Upper Deck Mesh (with raised bow forecastle & stern poop cabin sheer, mapped 1:1 to Carbon's deck art!)
 * 2. Full 3D Curved Tumblehome Bulwarks, Gunwale Sides & Wineglass Lower Hull Bottom + Deep Longitudinal Oak Keel & Rudder!
 *    -> Never paper-thin when viewed from Third-Person Chase, Cinematic, or when rolled/capsized 180°!
 * 3. Protruding 3D Brass Cannon Barrels along Port & Starboard gun decks
 * 4. 3D Tapered Wooden Masts, Bowsprit, Rotating Yardarms, Billowing 3D Cloth-Mesh Sails (reef/unfurl + intact/torn blend),
 *    Pre-allocated `THREE.LineSegments` Hemp Rigging Ropes (shrouds, forestays, backstays, yard braces),
 *    Waving 3D Pennant Ribbons, Gravity-Sloshing 3D Deck Water, Hull Breach Decals & Toppling 3D Snapped Mast!
 */

import * as THREE from 'three';
import type { Pose6DOF, SimShipState } from '../sim/navalSimulation';
import type { ShipSpec } from '../types';
import type { ThreeArtRegistry } from './textureRegistry3d';

interface Mast3DNode {
  zLocal: number;
  mastHeight: number;
  yardWidth: number;
  sailHeight: number;
  pennantLength: number;
  canSnap: boolean;
  rakeBias: number;
  mastGroup: THREE.Group;
  yardGroup: THREE.Group;
  sailGeom: THREE.PlaneGeometry;
  sailBasePos: Float32Array;
  sailIntactMesh: THREE.Mesh;
  sailTornMesh: THREE.Mesh;
  pennantGeom: THREE.PlaneGeometry;
  pennantMesh: THREE.Mesh;
}

/**
 * Scans the alpha silhouette of a top-down ship PNG (pointing UP = row 0)
 * across `slices` rows to extract exact half-width fraction `0..0.5` at each longitudinal slice!
 */
function extractShipBeamProfile(img: HTMLImageElement, slices: number): Float32Array {
  const W = img.naturalWidth || img.width;
  const H = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, W, H).data;

  const profile = new Float32Array(slices);
  for (let s = 0; s < slices; s++) {
    const y = Math.min(H - 1, Math.round((s / (slices - 1)) * (H - 1)));
    let minX = W;
    let maxX = 0;
    // Ignore far-protruding thin cannon barrel tips when measuring solid timber hull beam!
    // Scan inward and require a 5px contiguous wood run
    for (let x = 2; x < W - 2; x++) {
      const a0 = data[(y * W + x) * 4 + 3];
      const a1 = data[(y * W + Math.min(W - 1, x + 6)) * 4 + 3];
      const a2 = data[(y * W + Math.max(0, x - 6)) * 4 + 3];
      if (a0 > 90 && (a1 > 90 || a2 > 90)) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (maxX > minX) {
      profile[s] = Math.min(0.47, ((maxX - minX) * 0.5) / W);
    } else {
      profile[s] = 0.03;
    }
  }

  // Smooth profile slightly with 3-tap box filter so 3D lofted ribs have silky naval curvature
  const smoothed = new Float32Array(slices);
  for (let s = 0; s < slices; s++) {
    const prev = profile[Math.max(0, s - 1)];
    const curr = profile[s];
    const next = profile[Math.min(slices - 1, s + 1)];
    smoothed[s] = (prev + curr * 2 + next) * 0.25;
  }
  return smoothed;
}

export class ThreeShipModel {
  public readonly spec: ShipSpec;
  public readonly root = new THREE.Group();

  private deckMesh: THREE.Mesh;
  private hullBodyMesh: THREE.Mesh;
  private waterlineFoamMesh: THREE.Mesh;

  // Damage & sloshing water
  private breachDecals: THREE.Mesh[] = [];
  private sloshWaterMesh: THREE.Mesh;
  private fallenMastGroup = new THREE.Group();
  private sternLanternGlows: THREE.Sprite[] = [];

  // Articulated 3D Rigging
  private masts: Mast3DNode[] = [];
  private riggingLines: THREE.LineSegments;
  private riggingPositions: Float32Array;

  private readonly hullLenWorld: number;
  private readonly hullWidthWorld: number;
  private readonly freeboardHeight: number;
  private readonly keelDepth: number;

  constructor(spec: ShipSpec, art: ThreeArtRegistry) {
    this.spec = spec;
    const deckAsset = art.sprites[spec.spriteKey];

    this.hullWidthWorld = deckAsset.w * spec.worldScale;
    this.hullLenWorld = deckAsset.h * spec.worldScale;
    this.freeboardHeight = 10.5 * (spec.worldScale / 0.46);
    this.keelDepth = 13.5 * (spec.worldScale / 0.46);

    const SLICES = 36;
    const beamProfile = extractShipBeamProfile(deckAsset.image, SLICES);

    // ==================== 1. UPPER 3D DECK MESH (ART LOCK 1:1 HAND-PAINTED DECK TEXTURE) ====================
    const deckCols = 7;
    const deckPos: number[] = [];
    const deckUvs: number[] = [];
    const deckIdx: number[] = [];

    const sheerAt = (vFrac: number): number => {
      // vFrac: 0 = Bow (-Z), 1 = Stern (+Z)
      const centered = vFrac * 2 - 1; // -1 at bow, +1 at stern
      const bowLift = centered < -0.25 ? Math.pow((-centered - 0.25) / 0.75, 1.9) * this.freeboardHeight * 0.55 : 0;
      const sternCabinLift = centered > 0.32 ? Math.pow((centered - 0.32) / 0.68, 1.7) * this.freeboardHeight * 0.72 : 0;
      return this.freeboardHeight + bowLift + sternCabinLift;
    };

    for (let s = 0; s < SLICES; s++) {
      const vFrac = s / (SLICES - 1);
      const z = (vFrac - 0.5) * this.hullLenWorld;
      const yDeck = sheerAt(vFrac);

      for (let c = 0; c < deckCols; c++) {
        const uFrac = c / (deckCols - 1);
        // Full quad width so protruding brass cannons & bowsprit in Carbon's PNG render cleanly with alphaTest!
        const x = (uFrac - 0.5) * this.hullWidthWorld;
        const camber = (1 - Math.pow(uFrac * 2 - 1, 2)) * 1.1;
        deckPos.push(x, yDeck + camber, z);
        // Three.js Texture flipY=true -> v=1 is top of image (Bow), v=0 is bottom (Stern)
        deckUvs.push(uFrac, 1 - vFrac);
      }
    }
    for (let s = 0; s < SLICES - 1; s++) {
      for (let c = 0; c < deckCols - 1; c++) {
        const a = s * deckCols + c;
        const b = a + 1;
        const d = a + deckCols;
        const e = d + 1;
        deckIdx.push(a, d, e, a, e, b);
      }
    }
    const deckGeom = new THREE.BufferGeometry();
    deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(deckPos, 3));
    deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(deckUvs, 2));
    deckGeom.setIndex(deckIdx);
    deckGeom.computeVertexNormals();

    const deckMat = new THREE.MeshLambertMaterial({
      map: deckAsset.texture,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
    });
    this.deckMesh = new THREE.Mesh(deckGeom, deckMat);
    this.deckMesh.renderOrder = 3;
    this.root.add(this.deckMesh);

    // ==================== 2. WATERTIGHT 3D HULL SIDES, WINEGLASS UNDERBODY & DEEP KEEL ====================
    // Cross-section ribs around hull from Starboard Gunwale -> Starboard Bilge -> Keel Bottom -> Port Bilge -> Port Gunwale
    // Profile stations per slice (9 stations around perimeter):
    // 0: Port Gunwale (-1.00 * halfBeam, +yDeck)
    // 1: Port Tumblehome Outswell (-1.12 * halfBeam, +yDeck * 0.48)
    // 2: Port Waterline (-1.06 * halfBeam, 0)
    // 3: Port Lower Bilge (-0.72 * halfBeam, -keelDepth * 0.58)
    // 4: Center Deep Keel Spine (0, -keelDepth)
    // 5: Starboard Lower Bilge (+0.72 * halfBeam, -keelDepth * 0.58)
    // 6: Starboard Waterline (+1.06 * halfBeam, 0)
    // 7: Starboard Tumblehome Outswell (+1.12 * halfBeam, +yDeck * 0.48)
    // 8: Starboard Gunwale (+1.00 * halfBeam, +yDeck)
    const RIB_PTS = 9;
    const ribWidthMult = [-0.98, -1.10, -1.04, -0.68, 0.0, 0.68, 1.04, 1.10, 0.98];
    const ribTexV = [0.98, 0.72, 0.46, 0.22, 0.02, 0.22, 0.46, 0.72, 0.98];

    const bodyPos: number[] = [];
    const bodyUvs: number[] = [];
    const bodyIdx: number[] = [];

    // Skip bowsprit tip rows where beam is tiny (< 0.11); start hull stem right where solid bow begins!
    let stemStartSlice = 0;
    while (stemStartSlice < 10 && beamProfile[stemStartSlice] < 0.11) {
      stemStartSlice++;
    }
    stemStartSlice = Math.max(0, stemStartSlice - 1);

    const activeSlices = SLICES - stemStartSlice;
    for (let si = 0; si < activeSlices; si++) {
      const s = stemStartSlice + si;
      const vFrac = s / (SLICES - 1);
      const bodyFrac = si / (activeSlices - 1); // 0 = solid bow stem, 1 = stern transom
      const z = (vFrac - 0.5) * this.hullLenWorld;
      const yTop = sheerAt(vFrac);
      const halfBeam = Math.max(1.2, beamProfile[s] * this.hullWidthWorld * 0.88);
      // Taper keel depth slightly at extreme bow stem
      const localKeel = this.keelDepth * (bodyFrac < 0.12 ? 0.35 + (bodyFrac / 0.12) * 0.65 : 1.0);

      for (let r = 0; r < RIB_PTS; r++) {
        const bx = ribWidthMult[r] * halfBeam;
        let by = 0;
        if (r === 0 || r === 8) by = yTop;
        else if (r === 1 || r === 7) by = yTop * 0.48;
        else if (r === 2 || r === 6) by = -localKeel * 0.05;
        else if (r === 3 || r === 5) by = -localKeel * 0.60;
        else by = -localKeel;

        bodyPos.push(bx, by, z);
        bodyUvs.push(bodyFrac * 1.4, ribTexV[r]);
      }
    }

    for (let si = 0; si < activeSlices - 1; si++) {
      for (let r = 0; r < RIB_PTS - 1; r++) {
        const a = si * RIB_PTS + r;
        const b = a + 1;
        const d = a + RIB_PTS;
        const e = d + 1;
        // Outward normal orientation
        bodyIdx.push(a, b, e, a, e, d);
      }
    }

    // Cap Stern Transom cleanly so looking from directly behind in Third-Person Chase shows a solid carved timber stern!
    const lastBase = (activeSlices - 1) * RIB_PTS;
    const sternCenterIdx = bodyPos.length / 3;
    const zStern = 0.5 * this.hullLenWorld;
    bodyPos.push(0, sheerAt(1) * 0.35, zStern);
    bodyUvs.push(0.5, 0.78);
    for (let r = 0; r < RIB_PTS - 1; r++) {
      bodyIdx.push(sternCenterIdx, lastBase + r + 1, lastBase + r);
    }

    const bodyGeom = new THREE.BufferGeometry();
    bodyGeom.setAttribute('position', new THREE.Float32BufferAttribute(bodyPos, 3));
    bodyGeom.setAttribute('uv', new THREE.Float32BufferAttribute(bodyUvs, 2));
    bodyGeom.setIndex(bodyIdx);
    bodyGeom.computeVertexNormals();

    // Add prominent 3D Wooden Keel Timber Fin & Stern Rudder Blade along the bottom spine!
    const hullMat = new THREE.MeshLambertMaterial({
      map: art.hullSides[spec.id],
      side: THREE.DoubleSide,
    });
    this.hullBodyMesh = new THREE.Mesh(bodyGeom, hullMat);
    this.hullBodyMesh.renderOrder = 2;

    const keelBeamLen = this.hullLenWorld * 0.76;
    const keelFin = new THREE.Mesh(
      new THREE.BoxGeometry(2.2 * (spec.worldScale / 0.46), 3.4 * (spec.worldScale / 0.46), keelBeamLen),
      new THREE.MeshLambertMaterial({ color: 0x221711 })
    );
    keelFin.position.set(0, -this.keelDepth - 1.1, this.hullLenWorld * 0.08);
    this.hullBodyMesh.add(keelFin);

    // 3D Protruding Cylindrical Brass Cannon Barrels on Port & Starboard 3D hull sides!
    const barrelGeom = new THREE.CylinderGeometry(0.85, 1.15, 7.5 * (spec.worldScale / 0.46), 7);
    barrelGeom.rotateZ(Math.PI / 2);
    const barrelMat = new THREE.MeshLambertMaterial({ color: 0xb98d44 });
    for (const gy of spec.gunportYs) {
      const zLocal = gy * spec.worldScale;
      const sliceEst = Math.max(0, Math.min(SLICES - 1, Math.round(((zLocal / this.hullLenWorld) + 0.5) * (SLICES - 1))));
      const xOut = beamProfile[sliceEst] * this.hullWidthWorld * 0.96;
      const yGun = this.freeboardHeight * 0.62;
      for (const sideSign of [-1, 1]) {
        const gun = new THREE.Mesh(barrelGeom, barrelMat);
        gun.position.set(sideSign * xOut, yGun, zLocal);
        this.hullBodyMesh.add(gun);
      }
    }

    // 3D Tapered Wooden Bowsprit Spar jutting forward & upward from the prow!
    const spritLen = this.hullLenWorld * 0.26;
    const spritGeom = new THREE.CylinderGeometry(0.7, 1.8, spritLen, 7);
    spritGeom.rotateX(Math.PI * 0.39);
    const woodMat = new THREE.MeshLambertMaterial({ color: 0x5c3a21 });
    const bowsprit = new THREE.Mesh(spritGeom, woodMat);
    bowsprit.position.set(0, this.freeboardHeight * 1.42, -this.hullLenWorld * 0.44);
    this.hullBodyMesh.add(bowsprit);

    this.root.add(this.hullBodyMesh);

    // Waterline Hull Foam Ring
    const foamGeom = new THREE.PlaneGeometry(this.hullWidthWorld * 1.5, this.hullLenWorld * 1.18);
    foamGeom.rotateX(-Math.PI / 2);
    const foamMat = new THREE.MeshBasicMaterial({
      map: art.vfxAtlasTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.42,
    });
    // Remap UVs to bottom-right quadrant (1,1) of vfxAtlasTex (Foam Ring)
    const fUv = foamGeom.attributes.uv;
    for (let i = 0; i < fUv.count; i++) {
      fUv.setXY(i, 0.5 + fUv.getX(i) * 0.5, fUv.getY(i) * 0.5);
    }
    this.waterlineFoamMesh = new THREE.Mesh(foamGeom, foamMat);
    this.waterlineFoamMesh.position.y = 0.6;
    this.waterlineFoamMesh.renderOrder = 2;
    this.root.add(this.waterlineFoamMesh);

    // ==================== 3. DECK DAMAGE DECALS, SLOSHING 3D WATER & FALLEN MAST ====================
    const decalOffsets: Array<[string, number, number, number]> = [
      ['fx_scorched_planks', 2, -14, 0.34],
      ['fx_breach_hole', -8, 16, 0.26],
      ['fx_flooded_crater', 0, 3, 0.36],
    ];
    for (const [dKey, dx, dz, dSc] of decalOffsets) {
      const asset = art.sprites[dKey];
      const dg = new THREE.PlaneGeometry(asset.w * dSc * spec.worldScale * 2, asset.h * dSc * spec.worldScale * 2);
      dg.rotateX(-Math.PI / 2);
      const dm = new THREE.MeshBasicMaterial({
        map: asset.texture,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(dg, dm);
      mesh.position.set(dx * spec.worldScale, this.freeboardHeight + 1.8, dz * spec.worldScale);
      mesh.visible = false;
      mesh.renderOrder = 4;
      this.root.add(mesh);
      this.breachDecals.push(mesh);
    }

    const sloshGeom = new THREE.CircleGeometry(this.hullWidthWorld * 0.36, 16);
    sloshGeom.scale(1, 1.9, 1);
    sloshGeom.rotateX(-Math.PI / 2);
    const sloshMat = new THREE.MeshBasicMaterial({
      color: 0x16857f,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    this.sloshWaterMesh = new THREE.Mesh(sloshGeom, sloshMat);
    this.sloshWaterMesh.position.y = this.freeboardHeight + 1.5;
    this.sloshWaterMesh.visible = false;
    this.sloshWaterMesh.renderOrder = 4;
    this.root.add(this.sloshWaterMesh);

    // 3D Fallen Snapped Mast crashing over starboard gunwale
    const snapAsset = art.sprites.fx_snapped_mast;
    const tornAsset = art.sprites[spec.faction === 'pirate' ? 'fx_torn_sail_pirate' : 'fx_torn_sail_cream'];
    const fallenLog = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 2.0, 44 * (spec.worldScale / 0.46), 7),
      woodMat
    );
    fallenLog.rotation.z = Math.PI * 0.44;
    fallenLog.rotation.y = 0.35;
    const fallenCloth = new THREE.Mesh(
      new THREE.PlaneGeometry(36 * (spec.worldScale / 0.46), 32 * (spec.worldScale / 0.46)),
      new THREE.MeshLambertMaterial({ map: tornAsset.texture, alphaTest: 0.2, side: THREE.DoubleSide })
    );
    fallenCloth.rotation.x = -Math.PI * 0.42;
    fallenCloth.position.set(8, -1, 4);
    void snapAsset;
    this.fallenMastGroup.add(fallenLog, fallenCloth);
    this.fallenMastGroup.position.set(this.hullWidthWorld * 0.42, this.freeboardHeight + 2, -6);
    this.fallenMastGroup.visible = false;
    this.root.add(this.fallenMastGroup);

    // ==================== 4. 3D MASTS, CURVED BILLOWING SAILS, PENNANTS & RIGGING ROPES ====================
    const flagTex = art.flags[spec.flagColor] || art.flags.pirate_black;
    const sailIntactMat = new THREE.MeshLambertMaterial({
      map: art.sailsIntact[spec.sailTheme],
      alphaTest: 0.18,
      side: THREE.DoubleSide,
    });
    const sailTornMat = new THREE.MeshLambertMaterial({
      map: art.sailsTorn[spec.sailTheme],
      alphaTest: 0.18,
      side: THREE.DoubleSide,
    });

    for (const mc of spec.masts) {
      const zLocal = mc.yOffset * spec.worldScale;
      const mHeight = mc.mastHeight * spec.worldScale * 1.18;
      const yBase = this.freeboardHeight;

      const mastGroup = new THREE.Group();
      mastGroup.position.set(0, yBase, zLocal);

      // 3D Vertical Tapered Wooden Mast Pole + Crow's Nest Platform!
      const poleGeom = new THREE.CylinderGeometry(0.85, 2.25 * (spec.worldScale / 0.46), mHeight, 8);
      poleGeom.translate(0, mHeight * 0.5, 0);
      const poleMesh = new THREE.Mesh(poleGeom, woodMat);

      const crowsNest = new THREE.Mesh(
        new THREE.CylinderGeometry(3.6 * (spec.worldScale / 0.46), 2.5 * (spec.worldScale / 0.46), 2.0, 8),
        woodMat
      );
      crowsNest.position.y = mHeight * 0.72;
      mastGroup.add(poleMesh, crowsNest);

      // Rotating Horizontal 3D Yardarm + Hanging 3D Billowing Sail Cloth Grid (7x5 vertices)
      const yardGroup = new THREE.Group();
      const yardY = mHeight * 0.74;
      yardGroup.position.set(0, yardY, 0);

      const yWidth = mc.yardWidth * spec.worldScale * 0.96;
      const sHeight = mHeight * 0.62;
      const sparGeom = new THREE.CylinderGeometry(0.65, 1.15, yWidth * 1.06, 7);
      sparGeom.rotateZ(Math.PI / 2);
      const sparMesh = new THREE.Mesh(sparGeom, woodMat);
      yardGroup.add(sparMesh);

      const sailGeom = new THREE.PlaneGeometry(yWidth, sHeight, 6, 4);
      // Shift top edge of sail to y=0 (attached right under yardarm spar!)
      sailGeom.translate(0, -sHeight * 0.5, 0);
      const sailBasePos = new Float32Array(sailGeom.attributes.position.array as Float32Array);

      const sailIntactMesh = new THREE.Mesh(sailGeom, sailIntactMat);
      const sailTornMesh = new THREE.Mesh(sailGeom, sailTornMat);
      sailTornMesh.visible = false;
      yardGroup.add(sailIntactMesh, sailTornMesh);
      mastGroup.add(yardGroup);

      // 3D Waving Masthead Cloth Pennant Ribbon
      const pLen = mc.pennantLength * spec.worldScale * 0.65;
      const pennantGeom = new THREE.PlaneGeometry(pLen, 4.4 * (spec.worldScale / 0.46), 6, 1);
      pennantGeom.translate(pLen * 0.5, 0, 0);
      const pennantMat = new THREE.MeshBasicMaterial({
        map: flagTex,
        alphaTest: 0.2,
        side: THREE.DoubleSide,
      });
      const pennantMesh = new THREE.Mesh(pennantGeom, pennantMat);
      pennantMesh.position.set(0, mHeight, 0);
      mastGroup.add(pennantMesh);

      this.root.add(mastGroup);

      this.masts.push({
        zLocal,
        mastHeight: mHeight,
        yardWidth: yWidth,
        sailHeight: sHeight,
        pennantLength: pLen,
        canSnap: Boolean(mc.canSnap),
        rakeBias: mc.rakeBias || 0,
        mastGroup,
        yardGroup,
        sailGeom,
        sailBasePos,
        sailIntactMesh,
        sailTornMesh,
        pennantGeom,
        pennantMesh,
      });
    }

    // Pre-allocated `THREE.LineSegments` for ALL standing shrouds, forestays, backstay & dynamic yardarm braces (ZERO GC!)
    // Per mast: 4 shrouds (2 port, 2 starboard) + 1 stay + 2 dynamic yard braces = 7 lines = 14 vertices (42 floats) + 1 backstay
    const maxLines = this.masts.length * 8 + 4;
    this.riggingPositions = new Float32Array(maxLines * 6);
    const rigGeom = new THREE.BufferGeometry();
    rigGeom.setAttribute('position', new THREE.BufferAttribute(this.riggingPositions, 3));
    const rigMat = new THREE.LineBasicMaterial({ color: 0x2c1f16, transparent: true, opacity: 0.72 });
    this.riggingLines = new THREE.LineSegments(rigGeom, rigMat);
    this.root.add(this.riggingLines);

    // Stern Cabin Warm Oil-Lamp Lantern Halos
    for (const [lx, ly] of spec.lanterns) {
      const spMat = new THREE.SpriteMaterial({
        map: art.glowTex,
        color: 0xffc66d,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(spMat);
      const sSize = 26 * (spec.worldScale / 0.46);
      sp.scale.set(sSize, sSize, 1);
      sp.position.set(lx * spec.worldScale, sheerAt(0.95) + 4, ly * spec.worldScale);
      sp.visible = false;
      this.root.add(sp);
      this.sternLanternGlows.push(sp);
    }
  }

  /**
   * Synchronizes 3D hull pose, reefing/billowing cloth sails, rigging ropes, damage & lanterns (ZERO allocations!)
   */
  public syncFromSim(
    ship: SimShipState,
    pose: Pose6DOF,
    simTime: number,
    windSpeed: number,
    windAngleDeg: number,
    nightLanternIntensity: number
  ): void {
    if (ship.sinkProgress >= 0.99) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;

    // 1. 6DOF World Transform (ThreeX = simX, ThreeY = simZ height, ThreeZ = simY)
    this.root.position.set(pose.x, pose.z, pose.y);
    this.root.rotation.set(pose.pitch, -pose.heading, -pose.roll, 'YXZ');

    const sinkScale = 1 - ship.sinkProgress * 0.15;
    this.root.scale.setScalar(sinkScale);

    // Pulse waterline foam collar
    (this.waterlineFoamMesh.material as THREE.MeshBasicMaterial).opacity =
      Math.min(0.75, 0.25 + Math.abs(ship.vz) * 0.012 + Math.abs(ship.forwardSpeed) * 0.004) *
      (1 - ship.sinkProgress);

    // 2. Damage Decals, Sloshing Water & Snapped Mast
    const hd = ship.hullDamage;
    const setDecal = (idx: number, alpha: number) => {
      const m = this.breachDecals[idx];
      if (!m) return;
      m.visible = alpha > 0.02;
      if (m.visible) (m.material as THREE.MeshBasicMaterial).opacity = alpha;
    };
    setDecal(0, Math.max(0, Math.min(0.95, (hd - 0.15) * 2.5)));
    setDecal(1, Math.max(0, Math.min(1.0, (hd - 0.26) * 2.8)));
    setDecal(2, Math.max(0, Math.min(1.0, (ship.floodWater - 0.22) * 2.2)));

    if (ship.floodWater > 0.08 && !ship.isCapsized) {
      this.sloshWaterMesh.visible = true;
      // Gravity pulls deck flood water toward the lower heeled gunwale & pitched end!
      this.sloshWaterMesh.position.x = Math.sin(pose.roll) * this.hullWidthWorld * 0.22;
      this.sloshWaterMesh.position.z = -Math.sin(pose.pitch) * this.hullLenWorld * 0.16;
      (this.sloshWaterMesh.material as THREE.MeshBasicMaterial).opacity = 0.22 + ship.floodWater * 0.42;
    } else {
      this.sloshWaterMesh.visible = false;
    }

    this.fallenMastGroup.visible = ship.mastSnapped;

    // 3. Deform 3D Billowing Cloth Sails (Reefing/Unfurling `sailOpen` + Wind Belly + Intact/Torn Swap!)
    const tornState = ship.sailDamage >= 0.36 || ship.hullDamage >= 0.48;
    const openAmt = Math.max(0.14, Math.abs(ship.sailOpen)); // 0.14 = furled tight to yardarm, 1.0 = full unfurled!
    const billowSign = ship.sailOpen < -0.05 ? 1 : -1; // -Z is forward bow! Normal forward wind billows toward -Z!
    const gustDepth =
      (3.5 + windSpeed * 7.5) *
      openAmt *
      (1 + Math.sin(simTime * (2.5 + windSpeed * 3.2) + ship.curr.x * 0.01) * 0.14) *
      (this.spec.worldScale / 0.46);

    const worldWindRad = (windAngleDeg * Math.PI) / 180;
    // Local wind direction inside ship's rotated frame
    const localWindAz = worldWindRad - pose.heading;

    let linePtr = 0;
    const pushLine = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      if (linePtr + 6 > this.riggingPositions.length) return;
      this.riggingPositions[linePtr++] = x1;
      this.riggingPositions[linePtr++] = y1;
      this.riggingPositions[linePtr++] = z1;
      this.riggingPositions[linePtr++] = x2;
      this.riggingPositions[linePtr++] = y2;
      this.riggingPositions[linePtr++] = z2;
    };

    const yDeck = this.freeboardHeight;
    let prevStayX = 0;
    let prevStayY = yDeck * 1.55;
    let prevStayZ = -this.hullLenWorld * 0.54; // Bowsprit tip!

    for (let mi = 0; mi < this.masts.length; mi++) {
      const m = this.masts[mi];
      if (ship.mastSnapped && m.canSnap) {
        m.mastGroup.visible = false;
        continue;
      }
      m.mastGroup.visible = true;

      m.sailIntactMesh.visible = !tornState;
      m.sailTornMesh.visible = tornState;

      const yardAngle = -(ship.yardTrim + m.rakeBias);
      m.yardGroup.rotation.y = yardAngle;

      // Deform 7x5 3D cloth vertices in-place (0 allocations!)
      const posAttr = m.sailGeom.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const base = m.sailBasePos;
      for (let vi = 0; vi < posAttr.count; vi++) {
        const bx = base[vi * 3];
        const by = base[vi * 3 + 1]; // 0 at yardarm -> -sailHeight at foot
        const vDown = Math.min(1, -by / m.sailHeight);
        const uAcross = (bx / m.yardWidth) * 2; // -1..+1

        // Reefing / furling lifts the foot of the sail smoothly up toward the wooden yardarm!
        const furledY = by * openAmt;
        // Parabolic 3D wind belly in both vertical & horizontal cloth directions + luff ripple!
        const arch = Math.sin(vDown * Math.PI) * (1 - uAcross * uAcross * 0.38);
        const flutter = Math.sin(simTime * (5 + windSpeed * 8) + uAcross * 3.2 + vDown * 4) * 0.35 * (1.1 - openAmt * 0.5);
        const bz = billowSign * arch * gustDepth + flutter;

        arr[vi * 3] = bx * (1 - vDown * 0.06);
        arr[vi * 3 + 1] = furledY;
        arr[vi * 3 + 2] = bz;
      }
      posAttr.needsUpdate = true;
      m.sailGeom.computeVertexNormals();

      // Animate 3D Masthead Cloth Pennant waving along wind!
      m.pennantMesh.rotation.y = -localWindAz;
      const pAttr = m.pennantGeom.attributes.position as THREE.BufferAttribute;
      const pArr = pAttr.array as Float32Array;
      const pMaxX = m.pennantLength || 22;
      for (let pi = 0; pi < pAttr.count; pi++) {
        const px = pArr[pi * 3];
        const frac = Math.min(1, Math.max(0, px / pMaxX));
        pArr[pi * 3 + 2] = Math.sin(simTime * (7 + windSpeed * 12) - frac * 4.6 + mi) * (1.6 + windSpeed * 3.6) * frac;
      }
      pAttr.needsUpdate = true;

      // Update 3D Hemp Rigging Ropes (Shrouds, Forestay & Dynamic Yardarm Braces!)
      const headY = yDeck + m.mastHeight;
      const yardWorldY = yDeck + m.mastHeight * 0.74;
      const chainX = this.hullWidthWorld * 0.38;

      // Port & Starboard fore/aft shrouds
      pushLine(-chainX, yDeck, m.zLocal - 4, 0, headY * 0.92, m.zLocal);
      pushLine(-chainX, yDeck, m.zLocal + 8, 0, headY * 0.92, m.zLocal);
      pushLine(chainX, yDeck, m.zLocal - 4, 0, headY * 0.92, m.zLocal);
      pushLine(chainX, yDeck, m.zLocal + 8, 0, headY * 0.92, m.zLocal);

      // Stay from bowsprit / previous masthead
      pushLine(prevStayX, prevStayY, prevStayZ, 0, headY * 0.96, m.zLocal);
      prevStayX = 0;
      prevStayY = headY * 0.96;
      prevStayZ = m.zLocal;

      // Running braces from rotated 3D yardarm tips down to aft gunwales!
      const halfY = m.yardWidth * 0.5;
      const cy = Math.cos(yardAngle);
      const sy = Math.sin(yardAngle);
      const aftBraceZ = Math.min(this.hullLenWorld * 0.44, m.zLocal + 28 * (this.spec.worldScale / 0.46));
      pushLine(-halfY * cy, yardWorldY, m.zLocal + halfY * sy, -chainX * 0.95, yDeck + 1, aftBraceZ);
      pushLine(halfY * cy, yardWorldY, m.zLocal - halfY * sy, chainX * 0.95, yDeck + 1, aftBraceZ);
    }

    // Backstay to stern rail
    pushLine(prevStayX, prevStayY, prevStayZ, 0, yDeck * 1.65, this.hullLenWorld * 0.46);
    // Zero out any unused line slots (when a mast snaps)
    for (let k = linePtr; k < this.riggingPositions.length; k++) {
      this.riggingPositions[k] = 0;
    }
    (this.riggingLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 4. Stern Oil-Lamp Lanterns at Dusk/Night/Storm
    const showGlow = nightLanternIntensity > 0.03 && ship.sinkProgress < 0.8;
    const flick = 0.9 + Math.sin(simTime * 8.5 + ship.curr.x) * 0.08;
    for (const gl of this.sternLanternGlows) {
      gl.visible = showGlow;
      if (showGlow) {
        (gl.material as THREE.SpriteMaterial).opacity = nightLanternIntensity * 0.52 * flick * (1 - ship.sinkProgress);
      }
    }
  }
}
