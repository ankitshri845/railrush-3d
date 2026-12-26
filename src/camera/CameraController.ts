import * as THREE from 'three';
import { WDP4D } from '../train/WDP4D';

export type CameraMode = 'chase' | 'cab';

/**
 * Dual-mode camera controller:
 * - Smooth Chase Cam: damped behind/above locomotive with touch-drag orbit support
 * - Driver Cab Cam: inside lead cab looking through protective windshield grille with suspension bob
 */
export class CameraController {
  public mode: CameraMode = 'chase';

  private readonly smoothPos = new THREE.Vector3();
  private readonly smoothLook = new THREE.Vector3();
  private initialized = false;

  // Touch/mouse orbit offset for Chase Cam (and subtle head-turn in Cab Cam)
  private orbitYaw = 0.24;
  private orbitPitch = 0.14;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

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
        this.orbitPitch = Math.max(-0.08, Math.min(0.62, this.orbitPitch + dy * 0.004));
      } else {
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
    this.mode = this.mode === 'chase' ? 'cab' : 'chase';
    if (this.mode === 'cab') {
      this.orbitYaw = 0;
      this.orbitPitch = 0;
    } else {
      this.orbitYaw = 0.24;
      this.orbitPitch = 0.14;
    }
    this.initialized = false;
    return this.mode;
  }

  public resetView(): void {
    this.initialized = false;
    this.orbitYaw = this.mode === 'chase' ? 0.24 : 0;
    this.orbitPitch = this.mode === 'chase' ? 0.14 : 0;
  }

  public update(camera: THREE.PerspectiveCamera, loco: WDP4D, dt: number): void {
    if (this.mode === 'cab') {
      // Driver Cab Cam mounted inside Cab 1 behind twin slanted windshields
      // Inherits bodyGroup's suspension bob, lateral sway, pitch, and curve roll!
      this.tmpPos.set(-0.62, 3.04, 9.52);
      loco.bodyGroup.localToWorld(this.tmpPos);

      const lookDist = 28;
      this.tmpLook.set(
        -0.62 + Math.sin(this.orbitYaw) * lookDist,
        2.58 - Math.sin(this.orbitPitch) * 10,
        9.52 + Math.cos(this.orbitYaw) * lookDist
      );
      loco.bodyGroup.localToWorld(this.tmpLook);

      // Derive upright + subtle roll from locomotive bodyGroup without Euler gimbal flip
      const bodyQuat = new THREE.Quaternion();
      loco.bodyGroup.getWorldQuaternion(bodyQuat);
      const cabUp = new THREE.Vector3(0, 1, 0).applyQuaternion(bodyQuat).normalize();
      camera.up.copy(this.tmpUp).lerp(cabUp, 0.7).normalize();

      camera.position.copy(this.tmpPos);
      camera.lookAt(this.tmpLook);
      return;
    }

    // Smooth Chase Cam
    this.tmpForward.set(0, 0, 1).applyQuaternion(loco.root.quaternion).normalize();
    const baseYaw = Math.atan2(this.tmpForward.x, this.tmpForward.z) + this.orbitYaw;
    const dist = 17.8;
    const horizDist = dist * Math.cos(this.orbitPitch);
    const height = 2.6 + dist * Math.sin(this.orbitPitch);

    this.tmpPos.set(
      loco.root.position.x - Math.sin(baseYaw) * horizDist,
      loco.root.position.y + height,
      loco.root.position.z - Math.cos(baseYaw) * horizDist
    );

    this.tmpLook.set(
      loco.root.position.x + this.tmpForward.x * 4.5,
      loco.root.position.y + 2.35,
      loco.root.position.z + this.tmpForward.z * 4.5
    );

    if (!this.initialized) {
      this.smoothPos.copy(this.tmpPos);
      this.smoothLook.copy(this.tmpLook);
      this.initialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-7.5 * dt);
      const lookAlpha = 1 - Math.exp(-10.5 * dt);
      this.smoothPos.lerp(this.tmpPos, posAlpha);
      this.smoothLook.lerp(this.tmpLook, lookAlpha);
    }

    // Prevent camera from clipping under terrain
    const minCamY = loco.root.position.y + 1.25;
    if (this.smoothPos.y < minCamY) {
      this.smoothPos.y = minCamY;
    }

    camera.up.copy(this.tmpUp);
    camera.position.copy(this.smoothPos);
    camera.lookAt(this.smoothLook);
  }
}
