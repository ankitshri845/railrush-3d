import * as THREE from 'three';
import { WDP4D } from '../train/WDP4D';
import { TrackSpline } from '../world/TrackSpline';

export type CameraMode = 'chase' | 'cab' | 'flyby';

const MIN_CHASE_DIST = 7.0;
const MAX_CHASE_DIST = 85.0;

/**
 * 3-mode Camera Controller:
 * - Smooth Chase Cam: full 360° single-finger orbit, two-finger pinch-to-zoom (7–85 m),
 *   mouse wheel zoom, and smooth focus gliding onto LOCO or any coach C1–C24
 * - Driver Cab Cam: inside lead cab looking through protective windshield grille with suspension bob
 * - Scenic Side/Flyby Cam: dynamic trackside camera watching the entire rake thunder past
 */
export class CameraController {
  public mode: CameraMode = 'chase';
  public focusIndex = 0; // 0 = LOCO, 1..24 = C1..C24

  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();
  private initialized = false;

  private orbitYaw = 0.38;
  private orbitPitch = 0.21;
  private orbitDist = 25.0;
  private targetOrbitDist = 25.0;

  // Multi-touch pointer tracking for 1-finger orbit & 2-finger pinch-to-zoom
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;

  // Flyby, showcase & shake state
  private flybyAnchorS = -999;
  private flybySide = 1;
  private readonly flybyCamPos = new THREE.Vector3();
  private shakeStrength = 0;
  private showcaseMode = false;
  private showcaseAngle = Math.PI - 0.58;
  private transitionBlend = 0;
  private derailPullBackApplied = false;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(domElement: HTMLElement) {
    const getPinchDistance = (): number => {
      const pts = Array.from(this.activePointers.values());
      if (pts.length < 2) return 0;
      const dx = pts[0].x - pts[1].x;
      const dy = pts[0].y - pts[1].y;
      return Math.hypot(dx, dy);
    };

    domElement.addEventListener('pointerdown', (e) => {
      // Only handle gestures starting directly on the 3D canvas (never HUD sliders/buttons)
      if (this.showcaseMode || e.target !== domElement) return;
      if (this.activePointers.size >= 2) return;

      this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }

      if (this.activePointers.size === 2) {
        this.lastPinchDist = getPinchDistance();
      }
    });

    domElement.addEventListener('pointermove', (e) => {
      const prev = this.activePointers.get(e.pointerId);
      if (!prev) return;

      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;

      if (this.activePointers.size === 2) {
        if (this.mode === 'chase') {
          const distNow = getPinchDistance();
          if (this.lastPinchDist > 10 && distNow > 10) {
            const scale = this.lastPinchDist / distNow;
            this.targetOrbitDist = Math.max(
              MIN_CHASE_DIST,
              Math.min(MAX_CHASE_DIST, this.targetOrbitDist * scale)
            );
          }
          this.lastPinchDist = distNow;
        }
        return;
      }

      if (this.activePointers.size === 1) {
        if (this.mode === 'chase') {
          this.orbitYaw -= dx * 0.0065;
          this.orbitPitch = Math.max(-0.04, Math.min(0.95, this.orbitPitch + dy * 0.0045));
        } else if (this.mode === 'cab') {
          this.orbitYaw = Math.max(-0.65, Math.min(0.65, this.orbitYaw - dx * 0.003));
          this.orbitPitch = Math.max(-0.25, Math.min(0.25, this.orbitPitch + dy * 0.003));
        }
      }
    });

    const endPointer = (e: PointerEvent) => {
      this.activePointers.delete(e.pointerId);
      if (this.activePointers.size < 2) {
        this.lastPinchDist = 0;
      }
    };
    domElement.addEventListener('pointerup', endPointer);
    domElement.addEventListener('pointercancel', endPointer);
    domElement.addEventListener('lostpointercapture', endPointer);

    // Prevent browser default pinch-zoom on the canvas itself
    domElement.addEventListener(
      'touchstart',
      (e) => {
        if (e.target === domElement && e.touches.length >= 2) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
    domElement.addEventListener(
      'touchmove',
      (e) => {
        if (e.target === domElement && e.touches.length >= 2) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    domElement.addEventListener(
      'wheel',
      (e) => {
        if (this.showcaseMode || this.mode !== 'chase') return;
        e.preventDefault();
        this.targetOrbitDist = Math.max(
          MIN_CHASE_DIST,
          Math.min(MAX_CHASE_DIST, this.targetOrbitDist + e.deltaY * 0.03)
        );
      },
      { passive: false }
    );
  }

  public setFocusIndex(index: number): void {
    this.focusIndex = Math.max(0, Math.min(24, Math.round(index)));
    if (this.mode !== 'chase') {
      this.mode = 'chase';
      this.orbitYaw = 0.42;
      this.orbitPitch = 0.2;
      this.transitionBlend = 0.85;
    } else {
      // Gentle glide toward the newly selected locomotive/coach
      this.transitionBlend = 0.7;
    }
  }

  public setShowcaseMode(enabled: boolean): void {
    if (enabled) {
      this.showcaseMode = true;
      this.showcaseAngle = Math.PI - 0.58;
      this.initialized = false;
      this.transitionBlend = 0;
      this.derailPullBackApplied = false;
      this.activePointers.clear();
      this.lastPinchDist = 0;
    } else if (this.showcaseMode) {
      this.showcaseMode = false;
      this.mode = 'chase';
      this.focusIndex = 0;
      this.orbitYaw = 0.38;
      this.orbitPitch = 0.21;
      this.orbitDist = 25.0;
      this.targetOrbitDist = 25.0;
      this.derailPullBackApplied = false;
      this.transitionBlend = 1.25;
      // Keep current smoothPos/smoothLook so camera glides from showcase into chase
    }
  }

  public triggerShake(amount: number): void {
    this.shakeStrength = Math.max(this.shakeStrength, amount);
  }

  public toggleMode(): CameraMode {
    if (this.mode === 'chase') {
      this.mode = 'cab';
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    } else if (this.mode === 'cab') {
      this.mode = 'flyby';
      this.flybyAnchorS = -999;
    } else {
      this.mode = 'chase';
      this.orbitYaw = 0.38;
      this.orbitPitch = 0.21;
    }
    this.initialized = false;
    return this.mode;
  }

  public resetView(): void {
    this.initialized = false;
    this.flybyAnchorS = -999;
    this.shakeStrength = 0;
    this.transitionBlend = 0;
    this.derailPullBackApplied = false;
    this.focusIndex = 0;
    this.activePointers.clear();
    this.lastPinchDist = 0;
    if (this.mode === 'chase') {
      this.orbitYaw = 0.38;
      this.orbitPitch = 0.21;
      this.orbitDist = 25.0;
      this.targetOrbitDist = 25.0;
    } else if (this.mode === 'cab') {
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    }
  }

  public update(
    camera: THREE.PerspectiveCamera,
    loco: WDP4D,
    spline: TrackSpline,
    trainS: number,
    dt: number,
    isDerailing = false,
    focusTarget?: THREE.Object3D
  ): void {
    if (isDerailing) {
      if (this.mode === 'cab') {
        this.mode = 'chase';
        this.orbitYaw = 0.56;
        this.orbitPitch = 0.28;
      }
      if (!this.derailPullBackApplied) {
        this.derailPullBackApplied = true;
        this.focusIndex = 0;
        this.targetOrbitDist = 35.5;
        this.orbitPitch = 0.28;
      }
    } else {
      this.derailPullBackApplied = false;
    }

    if (this.showcaseMode) {
      this.showcaseAngle += dt * 0.22;
      this.tmpForward.set(0, 0, 1).applyQuaternion(loco.root.quaternion).normalize();
      const baseYaw = Math.atan2(this.tmpForward.x, this.tmpForward.z) + this.showcaseAngle;
      const dist = 19.5;
      const pitch = 0.14;
      const horizDist = dist * Math.cos(pitch);
      const height = 2.5 + dist * Math.sin(pitch);

      this.tmpPos.set(
        loco.root.position.x - Math.sin(baseYaw) * horizDist,
        loco.root.position.y + height,
        loco.root.position.z - Math.cos(baseYaw) * horizDist
      );
      this.tmpLook.set(
        loco.root.position.x + this.tmpForward.x * 1.2,
        loco.root.position.y + 2.35,
        loco.root.position.z + this.tmpForward.z * 1.2
      );

      if (!this.initialized) {
        this.smoothPos.copy(this.tmpPos);
        this.smoothLook.copy(this.tmpLook);
        this.initialized = true;
      } else {
        this.smoothPos.lerp(this.tmpPos, 1 - Math.exp(-6 * dt));
        this.smoothLook.lerp(this.tmpLook, 1 - Math.exp(-6 * dt));
      }

      camera.up.copy(this.tmpUp);
      camera.position.copy(this.smoothPos);
      camera.lookAt(this.smoothLook);
      return;
    }

    if (this.mode === 'cab') {
      this.tmpPos.set(-0.56, 3.24, 9.02);
      loco.bodyGroup.localToWorld(this.tmpPos);

      const lookDist = 28;
      this.tmpLook.set(
        -0.56 + Math.sin(this.orbitYaw) * lookDist,
        1.65 - Math.sin(this.orbitPitch) * 10,
        9.02 + Math.cos(this.orbitYaw) * lookDist
      );
      loco.bodyGroup.localToWorld(this.tmpLook);

      const bodyQuat = new THREE.Quaternion();
      loco.bodyGroup.getWorldQuaternion(bodyQuat);
      const cabUp = new THREE.Vector3(0, 1, 0).applyQuaternion(bodyQuat).normalize();
      camera.up.copy(this.tmpUp).lerp(cabUp, 0.7).normalize();

      camera.position.copy(this.tmpPos);
      camera.lookAt(this.tmpLook);
      this.applyShake(camera, dt);
      return;
    }

    if (this.mode === 'flyby') {
      if (
        this.flybyAnchorS < 0 ||
        trainS > this.flybyAnchorS + 165 ||
        trainS < this.flybyAnchorS - 130
      ) {
        this.flybyAnchorS = trainS + 64;
        this.flybySide *= -1;
        const f = spline.sampleAt(this.flybyAnchorS);
        this.flybyCamPos
          .copy(f.position)
          .addScaledVector(f.right, this.flybySide * 14.5)
          .addScaledVector(f.up, 3.8);
      }

      this.tmpLook.set(
        loco.root.position.x,
        loco.root.position.y + 2.2,
        loco.root.position.z
      );

      if (!this.initialized) {
        this.smoothLook.copy(this.tmpLook);
        this.initialized = true;
      } else {
        this.smoothLook.lerp(this.tmpLook, 1 - Math.exp(-8 * dt));
      }

      camera.up.copy(this.tmpUp);
      camera.position.copy(this.flybyCamPos);
      camera.lookAt(this.smoothLook);
      this.applyShake(camera, dt);
      return;
    }

    // Smooth zoom interpolation (7m close-up .. 65m wide view)
    this.orbitDist += (this.targetOrbitDist - this.orbitDist) * Math.min(1, dt * 11.0);

    const targetObj = isDerailing ? loco.root : (focusTarget ?? loco.root);
    this.tmpForward.set(0, 0, 1).applyQuaternion(targetObj.quaternion).normalize();
    const baseYaw = Math.atan2(this.tmpForward.x, this.tmpForward.z) + this.orbitYaw;
    const dist = this.orbitDist;
    const horizDist = dist * Math.cos(this.orbitPitch);
    const height = 2.25 + dist * Math.sin(this.orbitPitch);

    this.tmpPos.set(
      targetObj.position.x - Math.sin(baseYaw) * horizDist,
      targetObj.position.y + height,
      targetObj.position.z - Math.cos(baseYaw) * horizDist
    );

    const lookBackShift = isDerailing ? 6.5 : this.focusIndex === 0 ? 1.5 : 0.0;
    this.tmpLook.set(
      targetObj.position.x - this.tmpForward.x * lookBackShift,
      targetObj.position.y + 2.15,
      targetObj.position.z - this.tmpForward.z * lookBackShift
    );

    if (!this.initialized) {
      this.smoothPos.copy(this.tmpPos);
      this.smoothLook.copy(this.tmpLook);
      this.initialized = true;
    } else {
      let posRate = 8.5;
      let lookRate = 11.0;
      if (this.transitionBlend > 0) {
        this.transitionBlend = Math.max(0, this.transitionBlend - dt);
        const t = 1 - this.transitionBlend / 1.25;
        posRate = 3.2 + t * 5.3;
        lookRate = 4.0 + t * 7.0;
      }
      this.smoothPos.lerp(this.tmpPos, 1 - Math.exp(-posRate * dt));
      this.smoothLook.lerp(this.tmpLook, 1 - Math.exp(-lookRate * dt));
    }

    const minCamY = targetObj.position.y + 1.0;
    if (this.smoothPos.y < minCamY) {
      this.smoothPos.y = minCamY;
    }

    camera.up.copy(this.tmpUp);
    camera.position.copy(this.smoothPos);
    camera.lookAt(this.smoothLook);
    this.applyShake(camera, dt);
  }

  private applyShake(camera: THREE.PerspectiveCamera, dt: number): void {
    if (this.shakeStrength <= 0.01) {
      this.shakeStrength = 0;
      return;
    }
    camera.position.x += (Math.random() - 0.5) * this.shakeStrength * 0.85;
    camera.position.y += (Math.random() - 0.5) * this.shakeStrength * 0.85;
    this.shakeStrength = Math.max(0, this.shakeStrength - dt * 1.45);
  }
}
