import * as THREE from 'three';
import { WDP4D } from '../train/WDP4D';
import { TrackSpline } from '../world/TrackSpline';

export type CameraMode = 'chase' | 'cab' | 'flyby';

/**
 * 3-mode Camera Controller:
 * - Smooth Chase Cam: full 360-degree touch-drag orbit (multi-touch safe), mouse wheel zoom, framing WDP-4D + LHB coaches
 * - Driver Cab Cam: inside lead cab looking through protective windshield grille with suspension bob
 * - Scenic Side/Flyby Cam: dynamic trackside camera watching the entire rake thunder past
 */
export class CameraController {
  public mode: CameraMode = 'chase';

  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();
  private initialized = false;

  private orbitYaw = 0.38;
  private orbitPitch = 0.21;
  private orbitDist = 25.0;
  private activePointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Flyby, showcase & shake state
  private flybyAnchorS = -999;
  private flybySide = 1;
  private readonly flybyCamPos = new THREE.Vector3();
  private shakeStrength = 0;
  private showcaseMode = false;
  private showcaseAngle = Math.PI - 0.58;
  private transitionBlend = 0;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(domElement: HTMLElement) {
    domElement.addEventListener('pointerdown', (e) => {
      if (this.showcaseMode || e.target !== domElement || this.activePointerId !== null) return;
      this.activePointerId = e.pointerId;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      try {
        domElement.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unsupported
      }
    });

    domElement.addEventListener('pointermove', (e) => {
      if (this.activePointerId !== e.pointerId) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.mode === 'chase') {
        // Full 360° touch-drag orbit (front 3/4, side, rear)
        this.orbitYaw -= dx * 0.0065;
        this.orbitPitch = Math.max(-0.02, Math.min(0.85, this.orbitPitch + dy * 0.0045));
      } else if (this.mode === 'cab') {
        this.orbitYaw = Math.max(-0.65, Math.min(0.65, this.orbitYaw - dx * 0.003));
        this.orbitPitch = Math.max(-0.25, Math.min(0.25, this.orbitPitch + dy * 0.003));
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (this.activePointerId === e.pointerId) {
        this.activePointerId = null;
      }
    };
    domElement.addEventListener('pointerup', endDrag);
    domElement.addEventListener('pointercancel', endDrag);
    domElement.addEventListener('lostpointercapture', endDrag);

    domElement.addEventListener(
      'wheel',
      (e) => {
        if (this.showcaseMode || this.mode !== 'chase') return;
        e.preventDefault();
        this.orbitDist = Math.max(14, Math.min(40, this.orbitDist + e.deltaY * 0.02));
      },
      { passive: false }
    );
  }

  public setShowcaseMode(enabled: boolean): void {
    if (enabled) {
      this.showcaseMode = true;
      this.showcaseAngle = Math.PI - 0.58;
      this.initialized = false;
      this.transitionBlend = 0;
    } else if (this.showcaseMode) {
      this.showcaseMode = false;
      this.mode = 'chase';
      this.orbitYaw = 0.38;
      this.orbitPitch = 0.21;
      this.orbitDist = 25.0;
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
    if (this.mode === 'chase') {
      this.orbitYaw = 0.38;
      this.orbitPitch = 0.21;
      this.orbitDist = 25.0;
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
    dt: number
  ): void {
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
      // Slight right screen bias so loco stands cleanly alongside Main Menu card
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
      // Positioned cleanly inside Cab 1 framing windshield wipers, digital gauge screen & levers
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

    // Smooth 360-Orbit Chase Cam
    this.tmpForward.set(0, 0, 1).applyQuaternion(loco.root.quaternion).normalize();
    const baseYaw = Math.atan2(this.tmpForward.x, this.tmpForward.z) + this.orbitYaw;
    const dist = this.orbitDist;
    const horizDist = dist * Math.cos(this.orbitPitch);
    const height = 2.6 + dist * Math.sin(this.orbitPitch);

    this.tmpPos.set(
      loco.root.position.x - Math.sin(baseYaw) * horizDist,
      loco.root.position.y + height,
      loco.root.position.z - Math.cos(baseYaw) * horizDist
    );

    this.tmpLook.set(
      loco.root.position.x - this.tmpForward.x * 2.5,
      loco.root.position.y + 2.2,
      loco.root.position.z - this.tmpForward.z * 2.5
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
        posRate = 2.6 + t * 5.9;
        lookRate = 3.2 + t * 7.8;
      }
      this.smoothPos.lerp(this.tmpPos, 1 - Math.exp(-posRate * dt));
      this.smoothLook.lerp(this.tmpLook, 1 - Math.exp(-lookRate * dt));
    }

    const minCamY = loco.root.position.y + 1.2;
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
