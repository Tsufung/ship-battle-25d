/**
 * ShipBattle — Instant-Response PC (WASD + Q/E/Space) & Mobile Multi-Touch Controls
 *
 * Combat Controls (NO cursor reticle / NO predicted trajectory!):
 * - PC:
 *   - `W / S` (or Up/Down): Unfurl / Reef / Back Sails (`targetSail`: -0.38 .. +1.0)
 *   - `A / D` (or Left/Right): Rudder Port / Starboard (-1 .. +1, instant response, zero slippery drift!)
 *   - `Q`: Fire Port Broadside (`Mạn Trái`)
 *   - `E`: Fire Starboard Broadside (`Mạn Phải`)
 *   - `Space` (or Left Click on Water): Smart Fire (fires broadside with valid target in sector, or loaded side)
 *   - `1..5`: Select Ammo Type (Round, Chain, Bar, Grape, Explosive)
 *   - `V` or `C`: Cycle Camera (`Chase` -> `Top-Down` -> `Cinematic`)
 * - Mobile Multi-Touch (independent `pointerId` tracking!):
 *   - Left Thumb Joystick: Rudder (X) & Sail Reef/Unfurl (Y)
 *   - Right Thumb Cluster: Independent **BẮN MẠN TRÁI (PORT)** & **BẮN MẠN PHẢI (STARBOARD)** Buttons with live independent reload gauges + **CĂNG/THU BUỒM** slider/pill!
 *   - Free Canvas Touch: 1-finger orbit/pan camera, 2-finger pinch zoom — simultaneously while steering with Left Joystick!
 */

import type { AmmoTypeId } from '../sim/ammoTypes';
import { AMMO_ORDER } from '../sim/ammoTypes';

export interface ShipControlState {
  targetSail: number;
  rudder: number;
  manualActive: boolean;
  firePortRequested: boolean;
  fireStarboardRequested: boolean;
  fireSmartRequested: boolean;
  requestedAmmo: AmmoTypeId | null;
  cycleCameraRequested: boolean;
}

export interface NavalTouchDom {
  leftZone: HTMLElement;
  leftKnob: HTMLElement;
  firePortBtn: HTMLButtonElement;
  firePortLbl: HTMLElement;
  fireStarBtn: HTMLButtonElement;
  fireStarLbl: HTMLElement;
  sailStepUpBtn: HTMLButtonElement;
  sailStepDownBtn: HTMLButtonElement;
  sailReadout: HTMLElement;
}

export class ShipInputController {
  public state: ShipControlState = {
    targetSail: 0.65,
    rudder: 0,
    manualActive: true, // Player controls their flagship directly right away!
    firePortRequested: false,
    fireStarboardRequested: false,
    fireSmartRequested: false,
    requestedAmmo: null,
    cycleCameraRequested: false,
  };

  private keys = new Set<string>();
  private leftPointerId: number | null = null;
  private leftOrigin = { x: 0, y: 0 };
  private leftVec = { x: 0, y: 0 };
  private dom?: NavalTouchDom;

  public bind(
    canvas: HTMLCanvasElement,
    dom: NavalTouchDom,
    onUnlockAudio: () => void,
    onCameraDrag: (dx: number, dy: number) => void,
    onCameraZoom: (factor: number) => void
  ): void {
    this.dom = dom;

    // ==================== PC KEYBOARD ====================
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const c = e.code;
      onUnlockAudio();

      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c)) {
        this.keys.add(c);
        this.state.manualActive = true;
      } else if (c === 'KeyQ') {
        this.state.firePortRequested = true;
      } else if (c === 'KeyE') {
        this.state.fireStarboardRequested = true;
      } else if (c === 'Space') {
        e.preventDefault();
        this.state.fireSmartRequested = true;
      } else if (c === 'KeyC' || c === 'KeyV') {
        this.state.cycleCameraRequested = true;
      } else if (c >= 'Digit1' && c <= 'Digit5') {
        const idx = Number(c.replace('Digit', '')) - 1;
        if (AMMO_ORDER[idx]) this.state.requestedAmmo = AMMO_ORDER[idx];
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // ==================== MOBILE MULTI-TOUCH LEFT HELM/SAIL JOYSTICK ====================
    const maxR = 44;
    dom.leftZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      if (this.leftPointerId !== null) return;
      this.leftPointerId = e.pointerId;
      dom.leftZone.setPointerCapture(e.pointerId);
      const rect = dom.leftZone.getBoundingClientRect();
      this.leftOrigin.x = rect.left + rect.width * 0.5;
      this.leftOrigin.y = rect.top + rect.height * 0.5;
      this.state.manualActive = true;
      this.updateStick(e.clientX, e.clientY, maxR);
    });

    dom.leftZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.leftPointerId) return;
      e.stopPropagation();
      this.updateStick(e.clientX, e.clientY, maxR);
    });

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.leftPointerId) return;
      this.leftPointerId = null;
      this.leftVec.x = 0;
      this.leftVec.y = 0;
      dom.leftKnob.style.transform = 'translate(0px, 0px)';
    };
    dom.leftZone.addEventListener('pointerup', endStick);
    dom.leftZone.addEventListener('pointercancel', endStick);

    // ==================== INDEPENDENT PORT & STARBOARD FIRE BUTTONS ====================
    dom.firePortBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      this.state.firePortRequested = true;
    });
    dom.fireStarBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      this.state.fireStarboardRequested = true;
    });

    // Sail Reef / Unfurl Quick Step Buttons
    dom.sailStepUpBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      this.state.manualActive = true;
      this.state.targetSail = Math.min(1.0, Math.round((this.state.targetSail + 0.25) * 4) / 4);
    });
    dom.sailStepDownBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      this.state.manualActive = true;
      this.state.targetSail = Math.max(-0.25, Math.round((this.state.targetSail - 0.25) * 4) / 4);
    });

    // ==================== CANVAS CAMERA ORBIT / PAN / PINCH ZOOM & CLICK-FIRE ====================
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        onCameraZoom(e.deltaY > 0 ? 1.11 : 0.9);
      },
      { passive: false }
    );

    const camPointers = new Map<number, { x: number; y: number }>();
    let pinchDist0 = 0;
    let clickDown: { x: number; y: number; t: number } | null = null;

    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerId === this.leftPointerId) return;
      onUnlockAudio();
      camPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (camPointers.size === 1) {
        clickDown = { x: e.clientX, y: e.clientY, t: performance.now() };
      } else if (camPointers.size === 2) {
        const pts = Array.from(camPointers.values());
        pinchDist0 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        clickDown = null;
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (!camPointers.has(e.pointerId)) return;
      const prev = camPointers.get(e.pointerId)!;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      camPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (camPointers.size === 2) {
        const pts = Array.from(camPointers.values());
        const d1 = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (pinchDist0 > 12 && d1 > 12) {
          onCameraZoom(pinchDist0 / d1);
          pinchDist0 = d1;
        }
      } else if (camPointers.size === 1) {
        if (clickDown && Math.hypot(e.clientX - clickDown.x, e.clientY - clickDown.y) > 8) {
          clickDown = null;
        }
        if (!clickDown) {
          onCameraDrag(dx, dy);
        }
      }
    });

    const endCamPtr = (e: PointerEvent) => {
      if (!camPointers.has(e.pointerId)) return;
      if (
        clickDown &&
        e.pointerType === 'mouse' &&
        e.button === 0 &&
        performance.now() - clickDown.t < 280
      ) {
        this.state.fireSmartRequested = true;
      }
      camPointers.delete(e.pointerId);
      clickDown = null;
    };
    window.addEventListener('pointerup', endCamPtr);
    window.addEventListener('pointercancel', endCamPtr);
  }

  private updateStick(cx: number, cy: number, maxR: number): void {
    let dx = cx - this.leftOrigin.x;
    let dy = cy - this.leftOrigin.y;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    this.leftVec.x = dx / maxR;
    this.leftVec.y = dy / maxR;
    if (this.dom) {
      this.dom.leftKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    }
  }

  public update(
    dt: number,
    portReloadPct: number,
    starReloadPct: number,
    hasValidPort: boolean,
    hasValidStar: boolean,
    actualSailOpen: number
  ): void {
    // 1. Instant responsive rudder (snappy helm return when released -> zero slippery spin!)
    let desiredRudder = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) desiredRudder -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) desiredRudder += 1;
    if (this.leftPointerId !== null) {
      // Small 8% deadzone so pushing straight up for sails doesn't accidentally veer!
      desiredRudder = Math.abs(this.leftVec.x) < 0.08 ? 0 : this.leftVec.x;
    }
    // High responsiveness (rate 14) so helm responds in < 1 frame!
    this.state.rudder += (desiredRudder - this.state.rudder) * Math.min(1, dt * 14.0);
    if (Math.abs(this.state.rudder) < 0.005) this.state.rudder = 0;

    // 2. Sail Reefing / Unfurling (`W/S` or Left Stick Y)
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      this.state.targetSail = Math.min(1.0, this.state.targetSail + dt * 0.85);
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      this.state.targetSail = Math.max(-0.38, this.state.targetSail - dt * 0.95);
    }
    if (this.leftPointerId !== null && Math.abs(this.leftVec.y) > 0.22) {
      const stickUp = -this.leftVec.y;
      const goal = stickUp >= 0 ? stickUp : stickUp * 0.38;
      this.state.targetSail += (goal - this.state.targetSail) * Math.min(1, dt * 4.5);
    }

    // 3. Sync UI Reload & Target Lock Badges on Independent Port & Starboard Fire Buttons
    if (this.dom) {
      const portReady = portReloadPct >= 0.999;
      this.dom.firePortBtn.classList.toggle('reloading', !portReady);
      this.dom.firePortBtn.classList.toggle('target-locked', portReady && hasValidPort);
      this.dom.firePortLbl.textContent = portReady
        ? hasValidPort ? 'MẠN TRÁI 🎯' : 'MẠN TRÁI (Q)'
        : `${Math.round(portReloadPct * 100)}%`;

      const starReady = starReloadPct >= 0.999;
      this.dom.fireStarBtn.classList.toggle('reloading', !starReady);
      this.dom.fireStarBtn.classList.toggle('target-locked', starReady && hasValidStar);
      this.dom.fireStarLbl.textContent = starReady
        ? hasValidStar ? 'MẠN PHẢI 🎯' : 'MẠN PHẢI (E)'
        : `${Math.round(starReloadPct * 100)}%`;

      const sailPct = Math.round(actualSailOpen * 100);
      this.dom.sailReadout.textContent =
        sailPct < -3 ? `Lùi ${Math.abs(sailPct)}%` : `Buồm ${sailPct}%`;
    }
  }
}
