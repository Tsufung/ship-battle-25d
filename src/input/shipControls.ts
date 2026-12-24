/**
 * ShipBattle — Unified PC (WASD + Mouse Aim/Fire) & Mobile Multi-Touch (Dual Joystick + Fire Button) Controller
 *
 * PC Controls:
 * - W / S (or Up / Down): Sail Throttle / Backing Sails (-0.45 reverse .. +1.0 full canvas)
 * - A / D (or Left / Right): Rudder Turn (-1.0 port .. +1.0 starboard)
 * - Mouse Move on Canvas: Live 3D Ballistic Aim Target on ocean
 * - Mouse Left Click or Spacebar: Fire active broadside / bow cannon battery!
 *
 * Mobile / Touch Controls (True Multi-Touch via independent `pointerId` tracking!):
 * - Left Thumb Joystick: Steer Rudder (X) & Sail Throttle Forward/Reverse (Y)
 * - Right Thumb Joystick: Aim Cannon Reticle Direction & Range smoothly across the sea
 * - Dedicated Fire Button: Fires active cannon battery with circular Reload Cooldown ring
 */

export interface ControlCommandState {
  /** -0.45 (reverse backing sails) .. +1.0 (full forward sails) */
  throttle: number;
  /** -1.0 (hard port / left) .. +1.0 (hard starboard / right) */
  rudder: number;
  /** Whether user is actively steering manually (overrides AI patrol on flagship) */
  manualOverride: boolean;
  /** World-space aim target (x, y) */
  aimWorldX: number;
  aimWorldY: number;
  /** Whether aiming HUD / trajectory should be displayed */
  aimActive: boolean;
  /** Pulse flag set when fire is requested */
  firePressed: boolean;
}

export interface MobileControlsDom {
  root: HTMLElement;
  leftZone: HTMLElement;
  leftKnob: HTMLElement;
  rightZone: HTMLElement;
  rightKnob: HTMLElement;
  fireBtn: HTMLButtonElement;
  reloadLabel: HTMLElement;
}

export class ShipInputController {
  public state: ControlCommandState = {
    throttle: 0.65,
    rudder: 0,
    manualOverride: false,
    aimWorldX: 120,
    aimWorldY: -80,
    aimActive: true,
    firePressed: false,
  };

  private keys = new Set<string>();
  private leftPointerId: number | null = null;
  private leftOrigin = { x: 0, y: 0 };
  private leftVec = { x: 0, y: 0 };

  private rightPointerId: number | null = null;
  private rightOrigin = { x: 0, y: 0 };
  private rightVec = { x: 0, y: 0 };
  /** Relative aim offset maintained by right joystick on mobile */
  private mobileAimOffset = { x: 190, y: -40 };

  private mouseScreen = { x: 0, y: 0, hasMoved: false };
  private dom?: MobileControlsDom;

  public bind(
    canvas: HTMLCanvasElement,
    dom: MobileControlsDom,
    screenToWorld: (sx: number, sy: number) => [number, number],
    onUnlockAudio: () => void
  ): void {
    this.dom = dom;

    // ==================== PC KEYBOARD (WASD / ARROWS / SPACE) ====================
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const code = e.code;
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
        onUnlockAudio();
        this.keys.add(code);
        if (code !== 'Space') {
          this.state.manualOverride = true;
        } else {
          e.preventDefault();
          this.state.firePressed = true;
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    // ==================== PC MOUSE AIM & LEFT-CLICK FIRE ====================
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        const rect = canvas.getBoundingClientRect();
        this.mouseScreen.x = e.clientX - rect.left;
        this.mouseScreen.y = e.clientY - rect.top;
        this.mouseScreen.hasMoved = true;
        this.state.aimActive = true;
        const [wx, wy] = screenToWorld(this.mouseScreen.x, this.mouseScreen.y);
        this.state.aimWorldX = wx;
        this.state.aimWorldY = wy;
      }
    });

    // Short left-click on canvas fires towards mouse reticle! (Drag still pans camera)
    let downPos: { x: number; y: number; time: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0) {
        onUnlockAudio();
        downPos = { x: e.clientX, y: e.clientY, time: performance.now() };
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0 && downPos) {
        const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        const dt = performance.now() - downPos.time;
        if (dist < 7 && dt < 350) {
          const rect = canvas.getBoundingClientRect();
          const [wx, wy] = screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
          this.state.aimWorldX = wx;
          this.state.aimWorldY = wy;
          this.state.firePressed = true;
        }
        downPos = null;
      }
    });

    // ==================== MOBILE MULTI-TOUCH LEFT JOYSTICK (HELM & SAILS) ====================
    const maxRadius = 46;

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
      this.state.manualOverride = true;
      this.updateKnob(e.clientX, e.clientY, this.leftOrigin, this.leftVec, dom.leftKnob, maxRadius);
    });

    dom.leftZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.leftPointerId) return;
      e.stopPropagation();
      this.updateKnob(e.clientX, e.clientY, this.leftOrigin, this.leftVec, dom.leftKnob, maxRadius);
    });

    const releaseLeft = (e: PointerEvent) => {
      if (e.pointerId !== this.leftPointerId) return;
      this.leftPointerId = null;
      this.leftVec.x = 0;
      this.leftVec.y = 0;
      dom.leftKnob.style.transform = 'translate(0px, 0px)';
    };
    dom.leftZone.addEventListener('pointerup', releaseLeft);
    dom.leftZone.addEventListener('pointercancel', releaseLeft);

    // ==================== MOBILE MULTI-TOUCH RIGHT JOYSTICK (AIMING) ====================
    dom.rightZone.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      if (this.rightPointerId !== null) return;
      this.rightPointerId = e.pointerId;
      dom.rightZone.setPointerCapture(e.pointerId);
      const rect = dom.rightZone.getBoundingClientRect();
      this.rightOrigin.x = rect.left + rect.width * 0.5;
      this.rightOrigin.y = rect.top + rect.height * 0.5;
      this.state.aimActive = true;
      this.updateKnob(e.clientX, e.clientY, this.rightOrigin, this.rightVec, dom.rightKnob, maxRadius);
    });

    dom.rightZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.rightPointerId) return;
      e.stopPropagation();
      this.updateKnob(e.clientX, e.clientY, this.rightOrigin, this.rightVec, dom.rightKnob, maxRadius);
    });

    const releaseRight = (e: PointerEvent) => {
      if (e.pointerId !== this.rightPointerId) return;
      this.rightPointerId = null;
      this.rightVec.x = 0;
      this.rightVec.y = 0;
      dom.rightKnob.style.transform = 'translate(0px, 0px)';
    };
    dom.rightZone.addEventListener('pointerup', releaseRight);
    dom.rightZone.addEventListener('pointercancel', releaseRight);

    // ==================== DEDICATED MULTI-TOUCH FIRE BUTTON ====================
    dom.fireBtn.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onUnlockAudio();
      this.state.aimActive = true;
      this.state.firePressed = true;
      dom.fireBtn.classList.add('firing');
    });
    const releaseFire = () => dom.fireBtn.classList.remove('firing');
    dom.fireBtn.addEventListener('pointerup', releaseFire);
    dom.fireBtn.addEventListener('pointercancel', releaseFire);
  }

  private updateKnob(
    clientX: number,
    clientY: number,
    origin: { x: number; y: number },
    outVec: { x: number; y: number },
    knobEl: HTMLElement,
    maxR: number
  ): void {
    let dx = clientX - origin.x;
    let dy = clientY - origin.y;
    const len = Math.hypot(dx, dy);
    if (len > maxR) {
      dx = (dx / len) * maxR;
      dy = (dy / len) * maxR;
    }
    outVec.x = dx / maxR;
    outVec.y = dy / maxR;
    knobEl.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
  }

  public update(
    dt: number,
    shipX: number,
    shipY: number,
    reloadProgress01: number,
    screenToWorld: (sx: number, sy: number) => [number, number]
  ): void {
    // 1. Rudder input (A/D or Left Joystick X)
    let targetRudder = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) targetRudder -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) targetRudder += 1;
    if (this.leftPointerId !== null) {
      targetRudder = this.leftVec.x;
    }
    this.state.rudder += (targetRudder - this.state.rudder) * Math.min(1, dt * 7.5);

    // 2. Sail Throttle / Backing Sails (W/S or Left Joystick Y)
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) {
      this.state.throttle = Math.min(1.0, this.state.throttle + dt * 0.75);
    }
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) {
      this.state.throttle = Math.max(-0.45, this.state.throttle - dt * 0.85);
    }
    if (this.leftPointerId !== null) {
      // Pushing stick UP (-y) sets forward throttle 0..1; pulling DOWN (+y) brakes / backs sails up to -0.45
      const stickY = -this.leftVec.y;
      const desired = stickY >= 0 ? stickY : stickY * 0.48;
      this.state.throttle += (desired - this.state.throttle) * Math.min(1, dt * 5.5);
    }

    // 3. Aim Reticle Update
    if (this.rightPointerId !== null) {
      const mag = Math.hypot(this.rightVec.x, this.rightVec.y);
      if (mag > 0.08) {
        // Direct radial aim positioning + fine range control: stick direction = aim azimuth, stick deflection = 110..480 range!
        const targetRange = 115 + mag * 365;
        const dirX = this.rightVec.x / mag;
        const dirY = this.rightVec.y / mag;
        const desiredOffX = dirX * targetRange;
        const desiredOffY = dirY * targetRange;
        this.mobileAimOffset.x += (desiredOffX - this.mobileAimOffset.x) * Math.min(1, dt * 10);
        this.mobileAimOffset.y += (desiredOffY - this.mobileAimOffset.y) * Math.min(1, dt * 10);
      }
      this.state.aimWorldX = shipX + this.mobileAimOffset.x;
      this.state.aimWorldY = shipY + this.mobileAimOffset.y;
    } else if (this.mouseScreen.hasMoved) {
      // Keep mouse world coordinate synced as camera moves with ship!
      const [wx, wy] = screenToWorld(this.mouseScreen.x, this.mouseScreen.y);
      this.state.aimWorldX = wx;
      this.state.aimWorldY = wy;
    } else {
      this.state.aimWorldX = shipX + this.mobileAimOffset.x;
      this.state.aimWorldY = shipY + this.mobileAimOffset.y;
    }

    // 4. Update Fire Button Reload UI
    if (this.dom) {
      const ready = reloadProgress01 >= 0.999;
      this.dom.fireBtn.classList.toggle('reloading', !ready);
      this.dom.reloadLabel.textContent = ready
        ? 'KHAI HỎA'
        : `${Math.round(reloadProgress01 * 100)}%`;
    }
  }

  public consumeFireTrigger(): boolean {
    if (this.state.firePressed) {
      this.state.firePressed = false;
      return true;
    }
    return false;
  }
}
