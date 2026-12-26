import * as THREE from 'three';
import { WDP4D } from '../train/WDP4D';
import { TrackSpline } from '../world/TrackSpline';

export type CameraMode = 'chase' | 'cab' | 'flyby';

/**
 * 3-mode Camera Controller:
 * - Smooth Chase Cam: elevated & pulled back to frame WDP-4D + curving LHB coaches clearly
 * - Driver Cab Cam: inside lead cab looking through protective windshield grille with suspension bob
 * - Scenic Side/Flyby Cam: dynamic trackside camera watching the entire rake thunder past
 */
export class CameraController {
  public mode: CameraMode = 'chase';

  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();
  private initialized = false;

  private orbitYaw = 0.36;
  private orbitPitch = 0.21;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Flyby state
  private flybyAnchorS = -999;
  private flybySide = 1;
  private readonly flybyCamPos = new THREE.Vector3();

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpLook = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(domElement: HTMLElement) {
    domElement.addEventListener('pointerdown', (e) => {
      if (e.target !== domElement) return;
      this.dragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;

      if (this.mode === 'chase') {
        this.orbitYaw -= dx * 0.0055;
        this.orbitPitch = Math.max(-0.04, Math.min(0.65, this.orbitPitch + dy * 0.004));
      } else if (this.mode === 'cab') {
        this.orbitYaw = Math.max(-0.65, Math.min(0.65, this.orbitYaw - dx * 0.003));
        this.orbitPitch = Math.max(-0.25, Math.min(0.25, this.orbitPitch + dy * 0.003));
      }
    });

    const endDrag = () => {
      this.dragging = false;
    };
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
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
      this.orbitYaw = 0.36;
      this.orbitPitch = 0.21;
    }
    this.initialized = false;
    return this.mode;
  }

  public resetView(): void {
    this.initialized = false;
    this.flybyAnchorS = -999;
    if (this.mode === 'chase') {
      this.orbitYaw = 0.36;
      this.orbitPitch = 0.21;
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
    if (this.mode === 'cab') {
      this.tmpPos.set(-0.62, 3.04, 9.52);
      loco.bodyGroup.localToWorld(this.tmpPos);

      const lookDist = 28;
      this.tmpLook.set(
        -0.62 + Math.sin(this.orbitYaw) * lookDist,
        2.58 - Math.sin(this.orbitPitch) * 10,
        9.52 + Math.cos(this.orbitYaw) * lookDist
      );
      loco.bodyGroup.localToWorld(this.tmpLook);

      const bodyQuat = new THREE.Quaternion();
      loco.bodyGroup.getWorldQuaternion(bodyQuat);
      const cabUp = new THREE.Vector3(0, 1, 0).applyQuaternion(bodyQuat).normalize();
      camera.up.copy(this.tmpUp).lerp(cabUp, 0.7).normalize();

      camera.position.copy(this.tmpPos);
      camera.lookAt(this.tmpLook);
      return;
    }

    if (this.mode === 'flyby') {
      // Re-anchor scenic side camera ahead whenever train's 6-coach rake has passed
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
          .addScaledVector(f.right, this.flybySide * 13.5)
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
      return;
    }

    // Elevated & pulled-back Smooth Chase Cam framing WDP-4D + curving LHB coaches cleanly
    this.tmpForward.set(0, 0, 1).applyQuaternion(loco.root.quaternion).normalize();
    const baseYaw = Math.atan2(this.tmpForward.x, this.tmpForward.z) + this.orbitYaw;
    const dist = 24.5;
    const horizDist = dist * Math.cos(this.orbitPitch);
    const height = 3.1 + dist * Math.sin(this.orbitPitch);

    this.tmpPos.set(
      loco.root.position.x - Math.sin(baseYaw) * horizDist,
      loco.root.position.y + height,
      loco.root.position.z - Math.cos(baseYaw) * horizDist
    );

    // Look slightly toward the center-rear of the locomotive so curving coaches fill the frame cleanly
    this.tmpLook.set(
      loco.root.position.x - this.tmpForward.x * 3.5,
      loco.root.position.y + 2.2,
      loco.root.position.z - this.tmpForward.z * 3.5
    );

    if (!this.initialized) {
      this.smoothPos.copy(this.tmpPos);
      this.smoothLook.copy(this.tmpLook);
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-7.2 * dt);
      const lookAlpha = 1 - Math.exp(-10.0 * dt);
      this.smoothPos.lerp(this.tmpPos, posAlpha);
      this.smoothLook.lerp(this.tmpLook, lookAlpha);
    }

    const minCamY = loco.root.position.y + 1.4;
    if (this.smoothPos.y < minCamY) {
      this.smoothPos.y = minCamY;
    }

    camera.up.copy(this.tmpUp);
    camera.position.copy(this.smoothPos);
    camera.lookAt(this.smoothLook);
  }
}
