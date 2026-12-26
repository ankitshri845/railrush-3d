import * as THREE from 'three';
import { HALF_GAUGE, TrackSpline } from '../world/TrackSpline';
import {
  createLHBCoachSideTexture,
  createLHBRearXTexture,
  createSparkTexture,
} from '../world/ProceduralTextures';

export const COACH_COUNT = 6;
export const COACH_LENGTH = 23.4;
export const COACH_SPACING = 24.4;
export const FIRST_COACH_OFFSET = 23.6;
export const COACH_BOGIE_OFFSET = 7.7;
const LHB_WHEEL_RADIUS = 0.458;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * Indian Railways LHB Express Coach (Crimson Red & Metallic Silver-Grey)
 * with swiveling 2-axle FIAT bogies, vestibule connection, centrifugal curve tilt,
 * coupler slack spring dynamics, and iconic yellow "X" / "LV" + blinking red tail lamp on the last coach.
 */
export class LHBCoach {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly frontBogie = new THREE.Group();
  public readonly rearBogie = new THREE.Group();

  private readonly axles: THREE.Group[] = [];
  private readonly tailLampMat: THREE.MeshStandardMaterial | null = null;
  private readonly tailHalo: THREE.Sprite | null = null;
  private wheelAngle = 0;

  // Pre-allocated spline sampling scratchpads
  private readonly fPos = new THREE.Vector3();
  private readonly fTan = new THREE.Vector3();
  private readonly fRight = new THREE.Vector3();
  private readonly fUp = new THREE.Vector3();
  private readonly rPos = new THREE.Vector3();
  private readonly rTan = new THREE.Vector3();
  private readonly rRight = new THREE.Vector3();
  private readonly rUp = new THREE.Vector3();
  private readonly bodyMid = new THREE.Vector3();
  private readonly bodyFwd = new THREE.Vector3();
  private readonly bodyRight = new THREE.Vector3();
  private readonly bodyUp = new THREE.Vector3();
  private readonly bodyBasis = new THREE.Matrix4();
  private readonly invRootQuat = new THREE.Quaternion();
  private readonly localTan = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    isLastCoach: boolean,
    sharedMats: {
      sideMat: THREE.Material;
      roofMat: THREE.Material;
      crimsonMat: THREE.Material;
      underframeMat: THREE.Material;
      wheelMat: THREE.Material;
      vestibuleMat: THREE.Material;
      rearLVMat: THREE.Material;
    }
  ) {
    this.root.add(this.bodyGroup);

    // Main LHB coach shell (width 3.06 m, height 2.86 m, length 23.4 m)
    const bodyGeo = new THREE.BoxGeometry(3.06, 2.86, COACH_LENGTH);
    const backFaceMat = isLastCoach ? sharedMats.rearLVMat : sharedMats.crimsonMat;
    const body = new THREE.Mesh(bodyGeo, [
      sharedMats.sideMat, // +X
      sharedMats.sideMat, // -X
      sharedMats.roofMat, // +Y
      sharedMats.underframeMat, // -Y
      sharedMats.crimsonMat, // +Z front
      backFaceMat, // -Z rear (LV yellow X on last coach!)
    ]);
    body.position.set(0, 2.48, 0);
    body.castShadow = true;
    body.receiveShadow = true;
    this.bodyGroup.add(body);

    // Corrugated silver-grey LHB arched roof cap + twin AC roof units
    const roofCapGeo = new THREE.BoxGeometry(2.74, 0.28, COACH_LENGTH - 0.3);
    const roofCap = new THREE.Mesh(roofCapGeo, sharedMats.roofMat);
    roofCap.position.set(0, 4.02, 0);
    roofCap.castShadow = true;
    this.bodyGroup.add(roofCap);

    const acPodGeo = new THREE.BoxGeometry(1.9, 0.16, 2.1);
    for (const az of [-6.8, 6.8]) {
      const pod = new THREE.Mesh(acPodGeo, sharedMats.roofMat);
      pod.position.set(0, 4.2, az);
      this.bodyGroup.add(pod);
    }

    // Underframe chassis & central air/water/battery modules
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(2.94, 0.22, COACH_LENGTH + 0.1),
      sharedMats.underframeMat
    );
    chassis.position.set(0, 0.98, 0);
    this.bodyGroup.add(chassis);

    const underPod = new THREE.Mesh(
      new THREE.BoxGeometry(2.15, 0.48, 5.2),
      sharedMats.underframeMat
    );
    underPod.position.set(0, 0.68, 0);
    this.bodyGroup.add(underPod);

    // Front & rear rubber vestibule bellows + coupler drawbar
    const vestGeo = new THREE.BoxGeometry(1.22, 2.15, 0.62);
    const frontVest = new THREE.Mesh(vestGeo, sharedMats.vestibuleMat);
    frontVest.position.set(0, 2.25, COACH_LENGTH * 0.5 + 0.24);
    this.bodyGroup.add(frontVest);

    if (!isLastCoach) {
      const rearVest = new THREE.Mesh(vestGeo, sharedMats.vestibuleMat);
      rearVest.position.set(0, 2.25, -COACH_LENGTH * 0.5 - 0.24);
      this.bodyGroup.add(rearVest);
    } else {
      // Last coach blinking red tail lamp
      this.tailLampMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 3.0,
      });
      const lamp = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12),
        this.tailLampMat
      );
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(0, 1.32, -COACH_LENGTH * 0.5 - 0.08);
      this.bodyGroup.add(lamp);

      const haloMat = new THREE.SpriteMaterial({
        map: createSparkTexture(),
        color: 0xff2a2a,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.tailHalo = new THREE.Sprite(haloMat);
      this.tailHalo.position.set(0, 1.32, -COACH_LENGTH * 0.5 - 0.2);
      this.tailHalo.scale.set(1.1, 1.1, 1);
      this.bodyGroup.add(this.tailHalo);
    }

    // Two swiveling 2-axle FIAT LHB bogies
    this.buildFiatBogie(this.frontBogie, sharedMats.underframeMat, sharedMats.wheelMat);
    this.buildFiatBogie(this.rearBogie, sharedMats.underframeMat, sharedMats.wheelMat);
    this.frontBogie.position.set(0, 0, COACH_BOGIE_OFFSET);
    this.rearBogie.position.set(0, 0, -COACH_BOGIE_OFFSET);
    this.root.add(this.frontBogie, this.rearBogie);

    scene.add(this.root);
  }

  private buildFiatBogie(
    bogie: THREE.Group,
    frameMat: THREE.Material,
    wheelMat: THREE.Material
  ): void {
    const frameGeo = new THREE.BoxGeometry(0.22, 0.36, 3.4);
    for (const sx of [-1.05, 1.05]) {
      const side = new THREE.Mesh(frameGeo, frameMat);
      side.position.set(sx, 0.54, 0);
      bogie.add(side);
    }

    const bolster = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.28, 0.85), frameMat);
    bolster.position.set(0, 0.68, 0);
    bogie.add(bolster);

    const shaftGeo = new THREE.CylinderGeometry(0.075, 0.075, 1.82, 8);
    shaftGeo.rotateZ(Math.PI / 2);
    const treadGeo = new THREE.CylinderGeometry(LHB_WHEEL_RADIUS, LHB_WHEEL_RADIUS, 0.13, 14);
    treadGeo.rotateZ(Math.PI / 2);
    const flangeGeo = new THREE.CylinderGeometry(
      LHB_WHEEL_RADIUS + 0.028,
      LHB_WHEEL_RADIUS + 0.028,
      0.025,
      14
    );
    flangeGeo.rotateZ(Math.PI / 2);

    for (const az of [-1.28, 1.28]) {
      const axle = new THREE.Group();
      axle.position.set(0, LHB_WHEEL_RADIUS, az);
      axle.add(new THREE.Mesh(shaftGeo, frameMat));

      for (const wx of [-HALF_GAUGE, HALF_GAUGE]) {
        const w = new THREE.Mesh(treadGeo, wheelMat);
        w.position.set(wx, 0, 0);
        const f = new THREE.Mesh(flangeGeo, wheelMat);
        f.position.set(wx + (wx > 0 ? -0.06 : 0.06), 0, 0);
        axle.add(w, f);
      }
      bogie.add(axle);
      this.axles.push(axle);
    }
  }

  public update(
    spline: TrackSpline,
    coachS: number,
    speedMs: number,
    dt: number,
    elapsedSec: number,
    bounceOffset: number
  ): void {
    const fInfo = spline.sampleInto(
      coachS + COACH_BOGIE_OFFSET,
      this.fPos,
      this.fTan,
      this.fRight,
      this.fUp
    );
    const rInfo = spline.sampleInto(
      coachS - COACH_BOGIE_OFFSET,
      this.rPos,
      this.rTan,
      this.rRight,
      this.rUp
    );

    this.bodyMid.addVectors(this.fPos, this.rPos).multiplyScalar(0.5);
    this.bodyFwd.subVectors(this.fPos, this.rPos).normalize();
    this.bodyRight.crossVectors(WORLD_UP, this.bodyFwd).normalize();
    this.bodyUp.crossVectors(this.bodyFwd, this.bodyRight).normalize();

    this.bodyBasis.makeBasis(this.bodyRight, this.bodyUp, this.bodyFwd);
    this.root.position.copy(this.bodyMid);
    this.root.quaternion.setFromRotationMatrix(this.bodyBasis);

    // Swivel FIAT bogies independently to track curves
    this.invRootQuat.copy(this.root.quaternion).invert();
    this.localTan.copy(this.fTan).applyQuaternion(this.invRootQuat);
    this.frontBogie.rotation.y = Math.atan2(this.localTan.x, this.localTan.z);

    this.localTan.copy(this.rTan).applyQuaternion(this.invRootQuat);
    this.rearBogie.rotation.y = Math.atan2(this.localTan.x, this.localTan.z);

    // Centrifugal curve roll + subtle suspension bounce
    const avgKappa = (fInfo.curvature + rInfo.curvature) * 0.5;
    const lateralAccel = speedMs * speedMs * avgKappa;
    const rollRad = Math.max(-0.075, Math.min(0.075, -lateralAccel * 0.028));

    this.bodyGroup.position.set(0, bounceOffset, 0);
    this.bodyGroup.rotation.set(0, 0, rollRad);

    // Spin wheels
    this.wheelAngle += (speedMs / LHB_WHEEL_RADIUS) * dt;
    for (let i = 0; i < this.axles.length; i++) {
      this.axles[i].rotation.x = this.wheelAngle;
    }

    // Blinking red LV tail light
    if (this.tailLampMat && this.tailHalo) {
      const blinkOn = Math.sin(elapsedSec * 7.5) > -0.15;
      this.tailLampMat.emissiveIntensity = blinkOn ? 3.5 : 0.25;
      this.tailHalo.visible = blinkOn;
    }
  }
}

/**
 * Manages the 6-coach LHB Express rake with spring-damper coupler slack waves.
 */
export class LHBTrainRake {
  public readonly coaches: LHBCoach[] = [];
  private readonly coachS: number[] = [];
  private readonly coachVelOffset: number[] = [];

  constructor(scene: THREE.Scene) {
    const sideTex = createLHBCoachSideTexture();
    const rearXTex = createLHBRearXTexture();

    const sharedMats = {
      sideMat: new THREE.MeshStandardMaterial({
        map: sideTex,
        metalness: 0.36,
        roughness: 0.38,
      }),
      roofMat: new THREE.MeshStandardMaterial({
        color: 0xc9d0d8,
        metalness: 0.58,
        roughness: 0.34,
      }),
      crimsonMat: new THREE.MeshStandardMaterial({
        color: 0xb91c22,
        metalness: 0.28,
        roughness: 0.42,
      }),
      underframeMat: new THREE.MeshStandardMaterial({
        color: 0x22262b,
        metalness: 0.58,
        roughness: 0.52,
      }),
      wheelMat: new THREE.MeshStandardMaterial({
        color: 0x626870,
        metalness: 0.85,
        roughness: 0.28,
      }),
      vestibuleMat: new THREE.MeshStandardMaterial({
        color: 0x1a1c1f,
        roughness: 0.88,
      }),
      rearLVMat: new THREE.MeshStandardMaterial({
        map: rearXTex,
        metalness: 0.24,
        roughness: 0.44,
      }),
    };

    for (let i = 0; i < COACH_COUNT; i++) {
      this.coaches.push(new LHBCoach(scene, i === COACH_COUNT - 1, sharedMats));
      this.coachS.push(0);
      this.coachVelOffset.push(0);
    }
  }

  public reset(locoS: number): void {
    for (let i = 0; i < COACH_COUNT; i++) {
      this.coachS[i] = locoS - FIRST_COACH_OFFSET - i * COACH_SPACING;
      this.coachVelOffset[i] = 0;
    }
  }

  public update(
    spline: TrackSpline,
    locoS: number,
    speedMs: number,
    dt: number,
    elapsedSec: number
  ): void {
    if (this.coachS[0] === 0 && locoS > 50) {
      this.reset(locoS);
    }

    for (let i = 0; i < COACH_COUNT; i++) {
      const targetS =
        i === 0 ? locoS - FIRST_COACH_OFFSET : this.coachS[i - 1] - COACH_SPACING;
      const slackError = targetS - this.coachS[i];

      // Spring-damper coupler slack (+/- 0.14 m realistic buff/draft longitudinal play)
      const springAccel = slackError * 92 - this.coachVelOffset[i] * 14;
      this.coachVelOffset[i] += springAccel * dt;
      this.coachS[i] += this.coachVelOffset[i] * dt;

      // Clamp hard coupler stop so coaches never collide or detach
      const clampedOffset = Math.max(-0.16, Math.min(0.16, targetS - this.coachS[i]));
      this.coachS[i] = targetS - clampedOffset;

      const bounce =
        Math.sin(this.coachS[i] * 1.45 + i * 0.9) *
        0.014 *
        Math.min(1, speedMs / 24);

      this.coaches[i].update(spline, this.coachS[i], speedMs, dt, elapsedSec, bounce);
    }
  }
}
