import * as THREE from 'three';
import { HALF_GAUGE, TrackSpline } from '../world/TrackSpline';
import {
  createLHBCoachEmissiveTexture,
  createLHBCoachSideTexture,
  createLHBRearXTexture,
  createSparkTexture,
} from '../world/ProceduralTextures';
import { WDP4D } from './WDP4D';

export const COACH_COUNT = 6;
export const COACH_LENGTH = 23.4;
export const COACH_SPACING = 24.28; // 0.88 m clean coach-to-coach vestibule gap
export const FIRST_COACH_OFFSET = 23.38; // 0.95 m clean loco-to-coach-1 CBC coupling gap
export const COACH_BOGIE_OFFSET = 7.7;
const LHB_WHEEL_RADIUS = 0.458;
const WORLD_UP = new THREE.Vector3(0, 1, 0);

interface LocoCouplerBridge {
  bar: THREE.Mesh;
  head: THREE.Mesh;
  hosesGroup: THREE.Group;
}

interface CoachVestibuleBridge {
  bar: THREE.Mesh;
  head: THREE.Mesh;
  gangwayGroup: THREE.Group;
  tunnel: THREE.Mesh;
  ribs: THREE.Mesh[];
}

/**
 * Indian Railways LHB Express Coach (Crimson Red & Metallic Silver-Grey)
 * with swiveling 2-axle FIAT bogies, warm glowing night windows, centrifugal curve tilt,
 * and iconic yellow "X" / "LV" + blinking red tail lamp on the last coach.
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
  private readonly bogieBasis = new THREE.Matrix4();
  private readonly bogieWorldQuat = new THREE.Quaternion();

  constructor(
    scene: THREE.Scene,
    isFirstCoach: boolean,
    isLastCoach: boolean,
    sharedMats: {
      sideMat: THREE.Material;
      roofMat: THREE.Material;
      crimsonMat: THREE.Material;
      underframeMat: THREE.Material;
      wheelMat: THREE.Material;
      chromeMat: THREE.Material;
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

    // Underframe chassis & central equipment pod
    const chassis = new THREE.Mesh(
      new THREE.BoxGeometry(2.94, 0.22, COACH_LENGTH + 0.04),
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

    // End buffer beams & pockets (NO floating static vestibule boxes!)
    const beamGeo = new THREE.BoxGeometry(2.86, 0.32, 0.16);
    const frontBeam = new THREE.Mesh(beamGeo, sharedMats.underframeMat);
    frontBeam.position.set(0, 0.96, COACH_LENGTH * 0.5);
    const rearBeam = new THREE.Mesh(beamGeo, sharedMats.underframeMat);
    rearBeam.position.set(0, 0.96, -COACH_LENGTH * 0.5);
    this.bodyGroup.add(frontBeam, rearBeam);

    // Coach 1 front end facing WDP-4D: authentic side buffers & vestibule door plate (no black vestibule box!)
    if (isFirstCoach) {
      const stalkGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.32, 8);
      stalkGeo.rotateX(Math.PI / 2);
      const headGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.07, 12);
      headGeo.rotateX(Math.PI / 2);
      for (const bx of [-0.98, 0.98]) {
        const stalk = new THREE.Mesh(stalkGeo, sharedMats.underframeMat);
        stalk.position.set(bx, 1.02, COACH_LENGTH * 0.5 + 0.14);
        const head = new THREE.Mesh(headGeo, sharedMats.chromeMat);
        head.position.set(bx, 1.02, COACH_LENGTH * 0.5 + 0.3);
        this.bodyGroup.add(stalk, head);
      }
      const frontDoorPlate = new THREE.Mesh(
        new THREE.BoxGeometry(1.16, 2.05, 0.06),
        sharedMats.vestibuleMat
      );
      frontDoorPlate.position.set(0, 2.25, COACH_LENGTH * 0.5 + 0.02);
      this.bodyGroup.add(frontDoorPlate);
    } else {
      // Recessed doorway frame on coupled ends (spanned dynamically by flexible gangway bridge)
      const doorFrame = new THREE.Mesh(
        new THREE.BoxGeometry(1.26, 2.12, 0.08),
        sharedMats.vestibuleMat
      );
      doorFrame.position.set(0, 2.26, COACH_LENGTH * 0.5);
      this.bodyGroup.add(doorFrame);
    }

    if (!isLastCoach) {
      const rearFrame = new THREE.Mesh(
        new THREE.BoxGeometry(1.26, 2.12, 0.08),
        sharedMats.vestibuleMat
      );
      rearFrame.position.set(0, 2.26, -COACH_LENGTH * 0.5);
      this.bodyGroup.add(rearFrame);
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
      this.tailHalo.position.set(0, 1.32, -COACH_LENGTH * 0.5 - 0.22);
      this.tailHalo.scale.set(1.15, 1.15, 1);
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
    const chord = this.fPos.distanceTo(this.rPos);
    const halfChord = chord * 0.5;
    this.bodyFwd.subVectors(this.fPos, this.rPos).normalize();
    this.bodyRight.crossVectors(WORLD_UP, this.bodyFwd).normalize();
    this.bodyUp.crossVectors(this.bodyFwd, this.bodyRight).normalize();

    this.bodyBasis.makeBasis(this.bodyRight, this.bodyUp, this.bodyFwd);
    this.root.position.copy(this.bodyMid);
    this.root.quaternion.setFromRotationMatrix(this.bodyBasis);

    // Pin bogies at exact chord endpoints & align 3D orientation so wheels stay 100% flush on rail heads
    this.invRootQuat.copy(this.root.quaternion).invert();

    this.frontBogie.position.set(0, 0, halfChord);
    this.bogieBasis.makeBasis(this.fRight, this.fUp, this.fTan);
    this.bogieWorldQuat.setFromRotationMatrix(this.bogieBasis);
    this.frontBogie.quaternion.copy(this.invRootQuat).multiply(this.bogieWorldQuat);

    this.rearBogie.position.set(0, 0, -halfChord);
    this.bogieBasis.makeBasis(this.rRight, this.rUp, this.rTan);
    this.bogieWorldQuat.setFromRotationMatrix(this.bogieBasis);
    this.rearBogie.quaternion.copy(this.invRootQuat).multiply(this.bogieWorldQuat);

    const avgKappa = (fInfo.curvature + rInfo.curvature) * 0.5;
    const lateralAccel = speedMs * speedMs * avgKappa;
    const rollRad = Math.max(-0.075, Math.min(0.075, -lateralAccel * 0.028));

    this.bodyGroup.position.set(0, bounceOffset, 0);
    this.bodyGroup.rotation.set(0, 0, rollRad);

    this.wheelAngle += (speedMs / LHB_WHEEL_RADIUS) * dt;
    for (let i = 0; i < this.axles.length; i++) {
      this.axles[i].rotation.x = this.wheelAngle;
    }

    if (this.tailLampMat && this.tailHalo) {
      const blinkOn = Math.sin(elapsedSec * 7.5) > -0.15;
      this.tailLampMat.emissiveIntensity = blinkOn ? 3.5 : 0.25;
      this.tailHalo.visible = blinkOn;
    }
  }
}

/**
 * Manages the 6-coach LHB Express rake, dynamic world-space 3D couplers,
 * drooping air-brake hoses, flexible vestibule gangway bridges, night lighting, and derailment.
 */
export class LHBTrainRake {
  public readonly coaches: LHBCoach[] = [];
  private readonly coachS: number[] = [];
  private readonly coachVelOffset: number[] = [];

  private readonly sideMat: THREE.MeshStandardMaterial;
  private readonly locoBridge: LocoCouplerBridge;
  private readonly coachBridges: CoachVestibuleBridge[] = [];

  // Scratch vectors for zero-GC connector alignment
  private readonly pA = new THREE.Vector3();
  private readonly pB = new THREE.Vector3();
  private readonly midP = new THREE.Vector3();

  // Derailment rigid-body states for the 6 coaches
  private readonly derailVel: THREE.Vector3[] = [];
  private readonly derailAngVel: THREE.Vector3[] = [];

  constructor(scene: THREE.Scene) {
    const sideTex = createLHBCoachSideTexture();
    const emissiveTex = createLHBCoachEmissiveTexture();
    const rearXTex = createLHBRearXTexture();

    this.sideMat = new THREE.MeshStandardMaterial({
      map: sideTex,
      emissiveMap: emissiveTex,
      emissive: new THREE.Color(0xffcf7a),
      emissiveIntensity: 0,
      metalness: 0.36,
      roughness: 0.38,
    });

    const sharedMats = {
      sideMat: this.sideMat,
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
      chromeMat: new THREE.MeshStandardMaterial({
        color: 0xd8dde4,
        metalness: 0.88,
        roughness: 0.2,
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
      this.coaches.push(
        new LHBCoach(scene, i === 0, i === COACH_COUNT - 1, sharedMats)
      );
      this.coachS.push(0);
      this.coachVelOffset.push(0);
      this.derailVel.push(new THREE.Vector3());
      this.derailAngVel.push(new THREE.Vector3());
    }

    // Build Dynamic WDP-4D <-> Coach 1 CBC Coupler + Twin Drooping Air-Brake Hoses
    const couplerSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2b3036,
      metalness: 0.72,
      roughness: 0.42,
    });
    const hoseMat = new THREE.MeshStandardMaterial({
      color: 0x141517,
      roughness: 0.9,
      metalness: 0.1,
    });
    const unitBarGeo = new THREE.BoxGeometry(0.18, 0.16, 1.0);
    const couplerHeadGeo = new THREE.BoxGeometry(0.32, 0.28, 0.34);

    const locoBar = new THREE.Mesh(unitBarGeo, couplerSteelMat);
    const locoHead = new THREE.Mesh(couplerHeadGeo, couplerSteelMat);
    const hosesGroup = new THREE.Group();

    const hoseCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(0, 0, -0.5),
      new THREE.Vector3(0, -0.34, 0),
      new THREE.Vector3(0, 0, 0.5)
    );
    const hoseGeo = new THREE.TubeGeometry(hoseCurve, 12, 0.032, 6, false);
    for (const hx of [-0.34, 0.34]) {
      const hose = new THREE.Mesh(hoseGeo, hoseMat);
      hose.position.set(hx, 0, 0);
      hosesGroup.add(hose);
    }

    scene.add(locoBar, locoHead, hosesGroup);
    this.locoBridge = { bar: locoBar, head: locoHead, hosesGroup };

    // Build 5 Dynamic Coach-to-Coach CBC Couplers + Flexible Ribbed Vestibule Gangway Bridges
    const tunnelGeo = new THREE.BoxGeometry(1.22, 2.04, 1.0);
    const ribGeo = new THREE.BoxGeometry(1.3, 2.12, 0.075);
    const ribMat = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.85,
      metalness: 0.15,
    });
    const tunnelMat = new THREE.MeshStandardMaterial({
      color: 0x22252b,
      roughness: 0.9,
    });

    for (let i = 0; i < COACH_COUNT - 1; i++) {
      const bar = new THREE.Mesh(unitBarGeo, couplerSteelMat);
      const head = new THREE.Mesh(couplerHeadGeo, couplerSteelMat);
      const gangwayGroup = new THREE.Group();
      const tunnel = new THREE.Mesh(tunnelGeo, tunnelMat);
      gangwayGroup.add(tunnel);

      const ribs: THREE.Mesh[] = [];
      for (let r = 0; r < 6; r++) {
        const rib = new THREE.Mesh(ribGeo, ribMat);
        gangwayGroup.add(rib);
        ribs.push(rib);
      }

      scene.add(bar, head, gangwayGroup);
      this.coachBridges.push({ bar, head, gangwayGroup, tunnel, ribs });
    }
  }

  public setNightMode(nightIntensity: number): void {
    this.sideMat.emissiveIntensity = nightIntensity * 1.75;
  }

  public reset(locoS: number): void {
    for (let i = 0; i < COACH_COUNT; i++) {
      this.coachS[i] = locoS - FIRST_COACH_OFFSET - i * COACH_SPACING;
      this.coachVelOffset[i] = 0;
      this.derailVel[i].set(0, 0, 0);
      this.derailAngVel[i].set(0, 0, 0);
    }
    this.setConnectorsVisible(true);
  }

  private setConnectorsVisible(vis: boolean): void {
    this.locoBridge.bar.visible = vis;
    this.locoBridge.head.visible = vis;
    this.locoBridge.hosesGroup.visible = vis;
    for (const b of this.coachBridges) {
      b.bar.visible = vis;
      b.head.visible = vis;
      b.gangwayGroup.visible = vis;
    }
  }

  public initDerailment(speedMs: number, lateralSign: number): void {
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();

    for (let i = 0; i < COACH_COUNT; i++) {
      this.coaches[i].root.updateMatrixWorld(true);
      fwd.set(0, 0, 1).applyQuaternion(this.coaches[i].root.quaternion).normalize();
      right.set(1, 0, 0).applyQuaternion(this.coaches[i].root.quaternion).normalize();

      const sideKick = lateralSign * (2.5 + Math.random() * 3.8);
      this.derailVel[i]
        .copy(fwd)
        .multiplyScalar(speedMs * (0.85 - i * 0.04))
        .addScaledVector(right, sideKick);
      this.derailVel[i].y = 1.1 + Math.random() * 1.8;

      this.derailAngVel[i].set(
        (Math.random() - 0.5) * 0.55,
        (Math.random() - 0.5) * 0.85 + lateralSign * 0.25,
        lateralSign * (0.45 + Math.random() * 0.75)
      );
    }
  }

  public stepDerailment(dt: number, groundY: number): void {
    const dq = new THREE.Quaternion();
    const euler = new THREE.Euler();

    for (let i = 0; i < COACH_COUNT; i++) {
      const root = this.coaches[i].root;
      const vel = this.derailVel[i];
      const ang = this.derailAngVel[i];

      vel.y -= 9.81 * dt;
      root.position.addScaledVector(vel, dt);

      const floorY = groundY - 0.15;
      if (root.position.y < floorY) {
        root.position.y = floorY;
        vel.y = Math.abs(vel.y) * 0.22;
        vel.x *= Math.max(0, 1 - 2.6 * dt);
        vel.z *= Math.max(0, 1 - 2.6 * dt);
        ang.multiplyScalar(Math.max(0, 1 - 3.2 * dt));
      }

      euler.set(ang.x * dt, ang.y * dt, ang.z * dt);
      dq.setFromEuler(euler);
      root.quaternion.multiply(dq);
    }
    this.setConnectorsVisible(false);
  }

  public update(
    spline: TrackSpline,
    loco: WDP4D,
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

      const springAccel = slackError * 92 - this.coachVelOffset[i] * 14;
      this.coachVelOffset[i] += springAccel * dt;
      this.coachS[i] += this.coachVelOffset[i] * dt;

      const clampedOffset = Math.max(-0.14, Math.min(0.14, targetS - this.coachS[i]));
      this.coachS[i] = targetS - clampedOffset;

      const bounce =
        Math.sin(this.coachS[i] * 1.45 + i * 0.9) *
        0.014 *
        Math.min(1, speedMs / 24);

      this.coaches[i].update(spline, this.coachS[i], speedMs, dt, elapsedSec, bounce);
    }

    this.updateDynamicConnectors(loco);
  }

  private updateDynamicConnectors(loco: WDP4D): void {
    loco.bodyGroup.updateMatrixWorld(true);
    for (let i = 0; i < COACH_COUNT; i++) {
      this.coaches[i].bodyGroup.updateMatrixWorld(true);
    }

    // 1. WDP-4D Rear Buffer Beam <-> Coach 1 Front Buffer Beam (CBC Coupler + Twin Air Hoses)
    this.pA.set(0, 0.96, -10.74);
    loco.bodyGroup.localToWorld(this.pA);
    this.pB.set(0, 0.96, COACH_LENGTH * 0.5);
    this.coaches[0].bodyGroup.localToWorld(this.pB);

    this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
    const locoGap = Math.max(0.25, this.pA.distanceTo(this.pB));

    this.locoBridge.bar.position.copy(this.midP);
    this.locoBridge.bar.lookAt(this.pB);
    this.locoBridge.bar.scale.set(1, 1, locoGap + 0.16);

    this.locoBridge.head.position.copy(this.midP);
    this.locoBridge.head.lookAt(this.pB);

    // Drooping air-brake hoses anchored slightly lower at y = 0.88
    this.pA.set(0, 0.88, -10.74);
    loco.bodyGroup.localToWorld(this.pA);
    this.pB.set(0, 0.88, COACH_LENGTH * 0.5);
    this.coaches[0].bodyGroup.localToWorld(this.pB);
    this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
    this.locoBridge.hosesGroup.position.copy(this.midP);
    this.locoBridge.hosesGroup.lookAt(this.pB);
    this.locoBridge.hosesGroup.scale.set(1, 1, Math.max(0.3, this.pA.distanceTo(this.pB)));

    // 2. Coach i Rear <-> Coach i+1 Front (CBC Coupler + Flexible Ribbed Vestibule Gangway)
    for (let i = 0; i < COACH_COUNT - 1; i++) {
      const bridge = this.coachBridges[i];
      const frontCoach = this.coaches[i];
      const rearCoach = this.coaches[i + 1];

      // Lower CBC coupler bar + head
      this.pA.set(0, 0.96, -COACH_LENGTH * 0.5);
      frontCoach.bodyGroup.localToWorld(this.pA);
      this.pB.set(0, 0.96, COACH_LENGTH * 0.5);
      rearCoach.bodyGroup.localToWorld(this.pB);

      this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
      const cGap = Math.max(0.25, this.pA.distanceTo(this.pB));

      bridge.bar.position.copy(this.midP);
      bridge.bar.lookAt(this.pB);
      bridge.bar.scale.set(1, 1, cGap + 0.14);

      bridge.head.position.copy(this.midP);
      bridge.head.lookAt(this.pB);

      // Upper flexible dark ribbed vestibule gangway spanning exact doorway gap
      this.pA.set(0, 2.26, -COACH_LENGTH * 0.5);
      frontCoach.bodyGroup.localToWorld(this.pA);
      this.pB.set(0, 2.26, COACH_LENGTH * 0.5);
      rearCoach.bodyGroup.localToWorld(this.pB);

      this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
      const gGap = Math.max(0.25, this.pA.distanceTo(this.pB));

      bridge.gangwayGroup.position.copy(this.midP);
      bridge.gangwayGroup.lookAt(this.pB);
      bridge.tunnel.scale.set(1, 1, gGap + 0.08);

      for (let r = 0; r < bridge.ribs.length; r++) {
        const frac = (r + 0.5) / bridge.ribs.length - 0.5;
        bridge.ribs[r].position.set(0, 0, frac * gGap);
      }
    }
  }
}
