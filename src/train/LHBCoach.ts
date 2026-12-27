import * as THREE from 'three';
import { HALF_GAUGE, TrackSpline } from '../world/TrackSpline';
import {
  createCoachPBRMaps,
  createLHBCoachEmissiveTexture,
  createLHBCoachSideTexture,
  createLHBRearXTexture,
  createSparkTexture,
} from '../world/ProceduralTextures';
import { CarType, MAX_CONSIST_CARS } from '../physics/TrainPhysics';
import {
  attachCoachBogieSuspension,
  BogieSuspensionRig,
  updateBogieSuspensionRig,
} from './BogieSuspension';
import { WDP4D } from './WDP4D';

function createFreightSideTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#5a3a2c';
  ctx.fillRect(0, 0, 512, 128);

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.02)');
  grad.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = '#3b241a';
  for (let x = 16; x < 512; x += 28) {
    ctx.fillRect(x, 6, 6, 114);
  }
  ctx.fillStyle = '#d97706';
  ctx.fillRect(8, 8, 12, 112);
  ctx.fillRect(492, 8, 12, 112);

  ctx.fillStyle = '#e5e7eb';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('SER  BOXN-HS', 44, 54);
  ctx.font = 'bold 14px monospace';
  ctx.fillStyle = '#cbd5e1';
  ctx.fillText('TARE 22.4t   GROSS 80t   LOADED', 44, 82);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const COACH_COUNT = 24;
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

interface CoachSharedGeos {
  bodyGeo: THREE.BoxGeometry;
  roofGeo: THREE.ExtrudeGeometry;
  roofRibGeo: THREE.BoxGeometry;
  acPodGeo: THREE.BoxGeometry;
  chassisGeo: THREE.BoxGeometry;
  underPodGeo: THREE.BoxGeometry;
  beamGeo: THREE.BoxGeometry;
  stalkGeo: THREE.CylinderGeometry;
  bufHeadGeo: THREE.CylinderGeometry;
  doorFrameGeo: THREE.BoxGeometry;
  frontPlateGeo: THREE.BoxGeometry;
  lampGeo: THREE.CylinderGeometry;
  bogieSideGeo: THREE.BoxGeometry;
  bolsterGeo: THREE.BoxGeometry;
  shaftGeo: THREE.CylinderGeometry;
  treadGeo: THREE.CylinderGeometry;
  flangeGeo: THREE.CylinderGeometry;
}

let cachedCoachGeos: CoachSharedGeos | null = null;

function getSharedCoachGeos(): CoachSharedGeos {
  if (cachedCoachGeos) return cachedCoachGeos;

  const shape = new THREE.Shape();
  shape.moveTo(-1.53, 3.86);
  shape.quadraticCurveTo(-0.85, 4.24, 0, 4.27);
  shape.quadraticCurveTo(0.85, 4.24, 1.53, 3.86);
  shape.lineTo(1.53, 3.78);
  shape.lineTo(-1.53, 3.78);
  shape.closePath();

  const roofGeo = new THREE.ExtrudeGeometry(shape, {
    depth: COACH_LENGTH - 0.24,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 10,
  });
  roofGeo.translate(0, 0, -(COACH_LENGTH - 0.24) * 0.5);

  const stalkGeo = new THREE.CylinderGeometry(0.1, 0.12, 0.32, 8);
  stalkGeo.rotateX(Math.PI / 2);
  const bufHeadGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.07, 12);
  bufHeadGeo.rotateX(Math.PI / 2);
  const lampGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.12, 12);
  lampGeo.rotateX(Math.PI / 2);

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

  cachedCoachGeos = {
    bodyGeo: new THREE.BoxGeometry(3.06, 2.86, COACH_LENGTH),
    roofGeo,
    roofRibGeo: new THREE.BoxGeometry(0.06, 0.04, COACH_LENGTH - 0.5),
    acPodGeo: new THREE.BoxGeometry(1.78, 0.14, 2.0),
    chassisGeo: new THREE.BoxGeometry(2.94, 0.22, COACH_LENGTH + 0.04),
    underPodGeo: new THREE.BoxGeometry(2.15, 0.48, 5.2),
    beamGeo: new THREE.BoxGeometry(2.86, 0.32, 0.16),
    stalkGeo,
    bufHeadGeo,
    doorFrameGeo: new THREE.BoxGeometry(1.26, 2.12, 0.08),
    frontPlateGeo: new THREE.BoxGeometry(1.16, 2.05, 0.06),
    lampGeo,
    bogieSideGeo: new THREE.BoxGeometry(0.22, 0.36, 3.4),
    bolsterGeo: new THREE.BoxGeometry(2.05, 0.28, 0.85),
    shaftGeo,
    treadGeo,
    flangeGeo,
  };
  return cachedCoachGeos;
}

export interface CoachSharedMats {
  sideMat: THREE.Material;
  roofMat: THREE.Material;
  crimsonMat: THREE.Material;
  underframeMat: THREE.Material;
  wheelMat: THREE.Material;
  chromeMat: THREE.Material;
  vestibuleMat: THREE.Material;
  rearLVMat: THREE.Material;
}

/**
 * Indian Railways LHB Coach / BOXN Freight Wagon with 3D helical primary/secondary
 * bogie suspension springs, vertical hydraulic dampers, live load sag & dynamic LV tail board.
 */
export class LHBCoach {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly frontBogie = new THREE.Group();
  public readonly rearBogie = new THREE.Group();

  private readonly axles: THREE.Group[] = [];
  private readonly suspensionRig: BogieSuspensionRig = { springs: [], dampers: [] };
  private readonly bodyMesh: THREE.Mesh;
  private readonly rearDoorFrame: THREE.Mesh;
  private readonly tailLampMesh: THREE.Mesh;
  private readonly tailLampMat: THREE.MeshStandardMaterial;
  private readonly tailHalo: THREE.Sprite;
  private readonly sharedMats: CoachSharedMats;
  private isTail = false;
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
    allowShadow: boolean,
    sharedMats: CoachSharedMats
  ) {
    this.sharedMats = sharedMats;
    const geos = getSharedCoachGeos();
    this.root.add(this.bodyGroup);

    const bodyMaterials: THREE.Material[] = [
      sharedMats.sideMat,
      sharedMats.sideMat,
      sharedMats.roofMat,
      sharedMats.underframeMat,
      sharedMats.crimsonMat,
      sharedMats.crimsonMat, // Rear dynamically swaps with rearLVMat on actual tail car
    ];
    this.bodyMesh = new THREE.Mesh(geos.bodyGeo, bodyMaterials);
    this.bodyMesh.position.set(0, 2.48, 0);
    this.bodyMesh.castShadow = allowShadow;
    this.bodyMesh.receiveShadow = true;
    this.bodyGroup.add(this.bodyMesh);

    const curvedRoof = new THREE.Mesh(geos.roofGeo, sharedMats.roofMat);
    curvedRoof.castShadow = allowShadow;
    this.bodyGroup.add(curvedRoof);

    for (const [rx, ry] of [
      [-0.85, 4.18],
      [-0.36, 4.26],
      [0.36, 4.26],
      [0.85, 4.18],
    ]) {
      const rib = new THREE.Mesh(geos.roofRibGeo, sharedMats.chromeMat);
      rib.position.set(rx, ry, 0);
      this.bodyGroup.add(rib);
    }

    for (const az of [-6.8, 6.8]) {
      const pod = new THREE.Mesh(geos.acPodGeo, sharedMats.roofMat);
      pod.position.set(0, 4.3, az);
      this.bodyGroup.add(pod);
    }

    const chassis = new THREE.Mesh(geos.chassisGeo, sharedMats.underframeMat);
    chassis.position.set(0, 0.98, 0);
    this.bodyGroup.add(chassis);

    const underPod = new THREE.Mesh(geos.underPodGeo, sharedMats.underframeMat);
    underPod.position.set(0, 0.68, 0);
    this.bodyGroup.add(underPod);

    const frontBeam = new THREE.Mesh(geos.beamGeo, sharedMats.underframeMat);
    frontBeam.position.set(0, 0.96, COACH_LENGTH * 0.5);
    const rearBeam = new THREE.Mesh(geos.beamGeo, sharedMats.underframeMat);
    rearBeam.position.set(0, 0.96, -COACH_LENGTH * 0.5);
    this.bodyGroup.add(frontBeam, rearBeam);

    if (isFirstCoach) {
      for (const bx of [-0.98, 0.98]) {
        const stalk = new THREE.Mesh(geos.stalkGeo, sharedMats.underframeMat);
        stalk.position.set(bx, 1.02, COACH_LENGTH * 0.5 + 0.14);
        const head = new THREE.Mesh(geos.bufHeadGeo, sharedMats.chromeMat);
        head.position.set(bx, 1.02, COACH_LENGTH * 0.5 + 0.3);
        this.bodyGroup.add(stalk, head);
      }
      const frontDoorPlate = new THREE.Mesh(geos.frontPlateGeo, sharedMats.vestibuleMat);
      frontDoorPlate.position.set(0, 2.25, COACH_LENGTH * 0.5 + 0.03);
      this.bodyGroup.add(frontDoorPlate);
    } else {
      const doorFrame = new THREE.Mesh(geos.doorFrameGeo, sharedMats.vestibuleMat);
      doorFrame.position.set(0, 2.26, COACH_LENGTH * 0.5 + 0.02);
      this.bodyGroup.add(doorFrame);
    }

    this.rearDoorFrame = new THREE.Mesh(geos.doorFrameGeo, sharedMats.vestibuleMat);
    this.rearDoorFrame.position.set(0, 2.26, -COACH_LENGTH * 0.5 - 0.02);
    this.bodyGroup.add(this.rearDoorFrame);

    this.tailLampMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 3.0,
    });
    this.tailLampMesh = new THREE.Mesh(geos.lampGeo, this.tailLampMat);
    this.tailLampMesh.position.set(0, 1.32, -COACH_LENGTH * 0.5 - 0.08);
    this.tailLampMesh.visible = false;
    this.bodyGroup.add(this.tailLampMesh);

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
    this.tailHalo.visible = false;
    this.bodyGroup.add(this.tailHalo);

    this.buildFiatBogie(this.frontBogie, 1, sharedMats.underframeMat, sharedMats.wheelMat, sharedMats.chromeMat);
    this.buildFiatBogie(this.rearBogie, -1, sharedMats.underframeMat, sharedMats.wheelMat, sharedMats.chromeMat);
    this.frontBogie.position.set(0, 0, COACH_BOGIE_OFFSET);
    this.rearBogie.position.set(0, 0, -COACH_BOGIE_OFFSET);
    this.root.add(this.frontBogie, this.rearBogie);

    scene.add(this.root);
  }

  public setTailCar(isTail: boolean): void {
    this.isTail = isTail;
    const mats = this.bodyMesh.material as THREE.Material[];
    mats[5] = isTail ? this.sharedMats.rearLVMat : this.sharedMats.crimsonMat;
    this.rearDoorFrame.visible = !isTail;
    this.tailLampMesh.visible = isTail;
    if (!isTail) {
      this.tailHalo.visible = false;
    }
  }

  private buildFiatBogie(
    bogie: THREE.Group,
    bogieZSign: number,
    frameMat: THREE.Material,
    wheelMat: THREE.Material,
    chromeMat: THREE.Material
  ): void {
    const geos = getSharedCoachGeos();

    for (const sx of [-1.05, 1.05]) {
      const side = new THREE.Mesh(geos.bogieSideGeo, frameMat);
      side.position.set(sx, 0.54, 0);
      bogie.add(side);
    }

    const bolster = new THREE.Mesh(geos.bolsterGeo, frameMat);
    bolster.position.set(0, 0.68, 0);
    bogie.add(bolster);

    for (const az of [-1.28, 1.28]) {
      const axle = new THREE.Group();
      axle.position.set(0, LHB_WHEEL_RADIUS, az);
      axle.add(new THREE.Mesh(geos.shaftGeo, frameMat));

      for (const wx of [-HALF_GAUGE, HALF_GAUGE]) {
        const w = new THREE.Mesh(geos.treadGeo, wheelMat);
        w.position.set(wx, 0, 0);
        const f = new THREE.Mesh(geos.flangeGeo, wheelMat);
        f.position.set(wx + (wx > 0 ? -0.06 : 0.06), 0, 0);
        axle.add(w, f);
      }
      bogie.add(axle);
      this.axles.push(axle);
    }

    attachCoachBogieSuspension(
      bogie,
      bogieZSign,
      LHB_WHEEL_RADIUS,
      frameMat,
      chromeMat,
      this.suspensionRig
    );
  }

  public update(
    spline: TrackSpline,
    coachS: number,
    speedMs: number,
    dt: number,
    elapsedSec: number,
    bounceOffset: number,
    latOffset = 0,
    dropY = 0,
    yawOffset = 0,
    rollOffset = 0,
    pitchRad = 0,
    staticLoadFrac = 0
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

    if (latOffset !== 0 || yawOffset !== 0 || dropY !== 0) {
      const sinYaw = Math.sin(yawOffset);
      const frontLat = latOffset + sinYaw * COACH_BOGIE_OFFSET;
      const rearLat = latOffset - sinYaw * COACH_BOGIE_OFFSET;
      this.fPos.addScaledVector(this.fRight, frontLat).addScaledVector(this.fUp, dropY);
      this.rPos.addScaledVector(this.rRight, rearLat).addScaledVector(this.rUp, dropY);
    }

    this.bodyMid.addVectors(this.fPos, this.rPos).multiplyScalar(0.5);
    const chord = this.fPos.distanceTo(this.rPos);
    const halfChord = chord * 0.5;
    this.bodyFwd.subVectors(this.fPos, this.rPos).normalize();
    this.bodyRight.crossVectors(WORLD_UP, this.bodyFwd).normalize();
    this.bodyUp.crossVectors(this.bodyFwd, this.bodyRight).normalize();

    this.bodyBasis.makeBasis(this.bodyRight, this.bodyUp, this.bodyFwd);
    this.root.position.copy(this.bodyMid);
    this.root.quaternion.setFromRotationMatrix(this.bodyBasis);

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
    const rollRad = Math.max(-0.08, Math.min(0.08, -lateralAccel * 0.03));

    const loadSag = Math.max(0, Math.min(1, staticLoadFrac)) * 0.028;
    const bodyPitch = pitchRad * 0.55;
    const bodyRoll = rollRad + rollOffset;
    this.bodyGroup.position.set(0, bounceOffset - loadSag, 0);
    this.bodyGroup.rotation.set(bodyPitch, 0, bodyRoll);

    updateBogieSuspensionRig(
      this.suspensionRig,
      bounceOffset,
      bodyPitch,
      bodyRoll,
      staticLoadFrac
    );

    this.wheelAngle += (speedMs / LHB_WHEEL_RADIUS) * dt;
    for (let i = 0; i < this.axles.length; i++) {
      this.axles[i].rotation.x = this.wheelAngle;
    }

    if (this.isTail) {
      const blinkOn = Math.sin(elapsedSec * 7.5) > -0.15;
      this.tailLampMat.emissiveIntensity = blinkOn ? 3.5 : 0.25;
      this.tailHalo.visible = blinkOn;
    }
  }
}

/**
 * Dynamic 0–24 Car Consist Manager (LHB Express Coaches & Loaded BOXN Freight Wagons)
 * with real-time dynamic car spawning/despawning, 3D bogie coil springs, world-space
 * couplers & vestibule gangways, tail LV marking on car N-1, and staggered derailment.
 */
export class LHBTrainRake {
  public readonly coaches: LHBCoach[] = [];
  private readonly scene: THREE.Scene;
  private readonly coachS: number[] = [];
  private readonly coachVelOffset: number[] = [];

  private activeCount = 6;
  private carType: CarType = 'passenger';
  private nightIntensity = 0;

  private readonly expressSideTex: THREE.CanvasTexture;
  private readonly freightSideTex: THREE.CanvasTexture;
  private readonly sideMat: THREE.MeshStandardMaterial;
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly crimsonMat: THREE.MeshStandardMaterial;
  private readonly sharedMats: CoachSharedMats;

  private readonly couplerSteelMat: THREE.MeshStandardMaterial;
  private readonly ribMat: THREE.MeshStandardMaterial;
  private readonly tunnelMat: THREE.MeshStandardMaterial;
  private readonly unitBarGeo = new THREE.BoxGeometry(0.18, 0.16, 1.0);
  private readonly couplerHeadGeo = new THREE.BoxGeometry(0.32, 0.28, 0.34);
  private readonly tunnelGeo = new THREE.BoxGeometry(1.22, 2.04, 1.0);
  private readonly ribGeo = new THREE.BoxGeometry(1.3, 2.12, 0.075);

  private readonly locoBridge: LocoCouplerBridge;
  private readonly coachBridges: CoachVestibuleBridge[] = [];

  private readonly pA = new THREE.Vector3();
  private readonly pB = new THREE.Vector3();
  private readonly midP = new THREE.Vector3();

  private readonly coachLatOffset: number[] = [];
  private readonly coachDropY: number[] = [];
  private readonly coachYawOffset: number[] = [];
  private readonly coachRollOffset: number[] = [];

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.expressSideTex = createLHBCoachSideTexture();
    this.freightSideTex = createFreightSideTexture();
    const coachPbr = createCoachPBRMaps();
    const emissiveTex = createLHBCoachEmissiveTexture();
    const rearXTex = createLHBRearXTexture();

    this.sideMat = new THREE.MeshStandardMaterial({
      map: this.expressSideTex,
      bumpMap: coachPbr.bumpMap,
      bumpScale: 0.015,
      roughnessMap: coachPbr.roughnessMap,
      emissiveMap: emissiveTex,
      emissive: new THREE.Color(0xffcf7a),
      emissiveIntensity: 0,
      metalness: 0.38,
      roughness: 0.92,
      envMapIntensity: 1.25,
    });

    this.roofMat = new THREE.MeshStandardMaterial({
      color: 0xc9d0d8,
      metalness: 0.65,
      roughness: 0.3,
      envMapIntensity: 1.3,
    });
    this.crimsonMat = new THREE.MeshStandardMaterial({
      color: 0xb91c22,
      metalness: 0.32,
      roughness: 0.38,
      envMapIntensity: 1.15,
    });

    this.sharedMats = {
      sideMat: this.sideMat,
      roofMat: this.roofMat,
      crimsonMat: this.crimsonMat,
      underframeMat: new THREE.MeshStandardMaterial({
        color: 0x22262b,
        metalness: 0.58,
        roughness: 0.52,
      }),
      wheelMat: new THREE.MeshStandardMaterial({
        color: 0x626870,
        metalness: 0.85,
        roughness: 0.28,
        envMapIntensity: 1.25,
      }),
      chromeMat: new THREE.MeshStandardMaterial({
        color: 0xd8dde4,
        metalness: 0.9,
        roughness: 0.18,
        envMapIntensity: 1.4,
      }),
      vestibuleMat: new THREE.MeshStandardMaterial({
        color: 0x1a1c1f,
        roughness: 0.88,
      }),
      rearLVMat: new THREE.MeshStandardMaterial({
        map: rearXTex,
        metalness: 0.28,
        roughness: 0.4,
        envMapIntensity: 1.1,
      }),
    };

    this.couplerSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2b3036,
      metalness: 0.72,
      roughness: 0.42,
    });
    const hoseMat = new THREE.MeshStandardMaterial({
      color: 0x141517,
      roughness: 0.9,
      metalness: 0.1,
    });
    this.ribMat = new THREE.MeshStandardMaterial({
      color: 0x16181c,
      roughness: 0.85,
      metalness: 0.15,
    });
    this.tunnelMat = new THREE.MeshStandardMaterial({
      color: 0x22252b,
      roughness: 0.9,
    });

    const locoBar = new THREE.Mesh(this.unitBarGeo, this.couplerSteelMat);
    const locoHead = new THREE.Mesh(this.couplerHeadGeo, this.couplerSteelMat);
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

    this.ensurePoolSize(6);
    this.setConsist(6, 'passenger');
  }

  private ensurePoolSize(targetCount: number): void {
    while (this.coaches.length < targetCount) {
      const i = this.coaches.length;
      const allowShadow = i < 6;
      const coach = new LHBCoach(this.scene, i === 0, allowShadow, this.sharedMats);
      this.coaches.push(coach);
      this.coachS.push(0);
      this.coachVelOffset.push(0);
      this.coachLatOffset.push(0);
      this.coachDropY.push(0);
      this.coachYawOffset.push(0);
      this.coachRollOffset.push(0);

      if (i > 0) {
        const bar = new THREE.Mesh(this.unitBarGeo, this.couplerSteelMat);
        const head = new THREE.Mesh(this.couplerHeadGeo, this.couplerSteelMat);
        const gangwayGroup = new THREE.Group();
        const tunnel = new THREE.Mesh(this.tunnelGeo, this.tunnelMat);
        gangwayGroup.add(tunnel);

        const ribs: THREE.Mesh[] = [];
        for (let r = 0; r < 6; r++) {
          const rib = new THREE.Mesh(this.ribGeo, this.ribMat);
          gangwayGroup.add(rib);
          ribs.push(rib);
        }
        this.scene.add(bar, head, gangwayGroup);
        this.coachBridges.push({ bar, head, gangwayGroup, tunnel, ribs });
      }
    }
  }

  public setNightMode(nightIntensity: number): void {
    this.nightIntensity = nightIntensity;
    this.sideMat.emissiveIntensity =
      this.carType === 'passenger' ? nightIntensity * 1.75 : 0;
  }

  public setConsist(carCount: number, carType: CarType): void {
    const clamped = Math.max(0, Math.min(MAX_CONSIST_CARS, Math.round(carCount)));
    this.ensurePoolSize(clamped);

    const prevCount = this.activeCount;
    this.activeCount = clamped;
    this.carType = carType;

    if (carType === 'freight') {
      this.sideMat.map = this.freightSideTex;
      this.sideMat.emissiveIntensity = 0;
      this.crimsonMat.color.setHex(0x4b3529);
      this.roofMat.color.setHex(0x42474e);
    } else {
      this.sideMat.map = this.expressSideTex;
      this.sideMat.emissiveIntensity = this.nightIntensity * 1.75;
      this.crimsonMat.color.setHex(0xb91c22);
      this.roofMat.color.setHex(0xc9d0d8);
    }
    this.sideMat.needsUpdate = true;

    for (let i = 0; i < this.coaches.length; i++) {
      const active = i < this.activeCount;
      this.coaches[i].root.visible = active;
      if (active) {
        this.coaches[i].setTailCar(i === this.activeCount - 1);
      }
    }

    // If new cars were spawned while stationary or on track, anchor them smoothly behind previous tail
    if (this.activeCount > prevCount && this.coachS[0] > 0) {
      const anchorLocoS = this.coachS[0] + FIRST_COACH_OFFSET;
      for (let i = prevCount; i < this.activeCount; i++) {
        this.coachS[i] = anchorLocoS - FIRST_COACH_OFFSET - i * COACH_SPACING;
        this.coachVelOffset[i] = 0;
        this.coachLatOffset[i] = 0;
        this.coachDropY[i] = 0;
        this.coachYawOffset[i] = 0;
        this.coachRollOffset[i] = 0;
      }
    }

    this.syncConnectorVisibility();
  }

  private syncConnectorVisibility(): void {
    this.locoBridge.bar.visible = this.activeCount >= 1;
    this.locoBridge.head.visible = this.activeCount >= 1;
    this.locoBridge.hosesGroup.visible = this.activeCount >= 1;

    for (let i = 0; i < this.coachBridges.length; i++) {
      const active = i < this.activeCount - 1;
      const b = this.coachBridges[i];
      b.bar.visible = active;
      b.head.visible = active;
      b.gangwayGroup.visible = active && this.carType === 'passenger';
    }
  }

  public reset(locoS: number): void {
    for (let i = 0; i < this.coaches.length; i++) {
      this.coachS[i] = locoS - FIRST_COACH_OFFSET - i * COACH_SPACING;
      this.coachVelOffset[i] = 0;
      this.coachLatOffset[i] = 0;
      this.coachDropY[i] = 0;
      this.coachYawOffset[i] = 0;
      this.coachRollOffset[i] = 0;
      this.coaches[i].root.position.set(0, 0, 0);
      this.coaches[i].root.rotation.set(0, 0, 0);
      this.coaches[i].bodyGroup.position.set(0, 0, 0);
      this.coaches[i].bodyGroup.rotation.set(0, 0, 0);
      this.coaches[i].frontBogie.rotation.set(0, 0, 0);
      this.coaches[i].rearBogie.rotation.set(0, 0, 0);
    }
    this.setConsist(this.activeCount, this.carType);
  }

  public stepProgressiveDerailment(
    spline: TrackSpline,
    loco: WDP4D,
    locoS: number,
    stageTime: number,
    speedMs: number,
    lateralSign: number,
    dt: number,
    elapsedSec: number
  ): void {
    if (this.activeCount === 0) {
      this.syncConnectorVisibility();
      return;
    }
    if (this.coachS[0] === 0 && locoS > 50) {
      this.reset(locoS);
    }

    const baseLat = [2.55, -1.45, 0.95, 0.25, -0.14];
    const baseYaw = [0.21, -0.25, 0.15, 0.04, -0.02];
    const baseRoll = [0.44, -0.22, 0.13, 0.04, 0];
    const baseDrop = [-0.28, -0.22, -0.16, -0.06, 0];

    for (let i = 0; i < this.activeCount; i++) {
      const localT = Math.max(0, stageTime - Math.min(2.2, i * 0.35));
      const frac = Math.min(1, localT / 2.1);
      const eased = 1 - Math.pow(1 - frac, 2.3);

      const latMag = i < baseLat.length ? lateralSign * baseLat[i] : 0;
      const yawMag = i < baseYaw.length ? lateralSign * baseYaw[i] : 0;
      const rollMag = i < baseRoll.length ? lateralSign * baseRoll[i] : 0;
      const dropMag = i < baseDrop.length ? baseDrop[i] : 0;

      this.coachLatOffset[i] = latMag * eased;
      this.coachYawOffset[i] = yawMag * eased;
      this.coachRollOffset[i] = rollMag * eased;
      this.coachDropY[i] = dropMag * eased;

      const compress = i < 3 ? eased * 0.22 : eased * 0.08;
      const targetS =
        i === 0
          ? locoS - (FIRST_COACH_OFFSET - compress)
          : this.coachS[i - 1] - (COACH_SPACING - compress);
      const slackError = targetS - this.coachS[i];
      this.coachS[i] += slackError * Math.min(1, dt * 16);

      const thudBounce =
        speedMs > 0.6 && localT > 0 && i < 6
          ? Math.sin(this.coachS[i] * 7.8 + i * 1.4) * 0.04 * Math.min(1, speedMs / 16)
          : 0;

      this.coaches[i].update(
        spline,
        this.coachS[i],
        speedMs,
        dt,
        elapsedSec,
        thudBounce,
        this.coachLatOffset[i],
        this.coachDropY[i],
        this.coachYawOffset[i],
        this.coachRollOffset[i],
        0,
        this.carType === 'freight' ? 0.85 : 0.35
      );
    }

    this.updateDynamicConnectors(loco);
  }

  public update(
    spline: TrackSpline,
    loco: WDP4D,
    locoS: number,
    speedMs: number,
    dt: number,
    elapsedSec: number,
    pitchRad = 0,
    staticLoadFrac = 0
  ): void {
    if (this.activeCount === 0) {
      this.syncConnectorVisibility();
      return;
    }
    if (this.coachS[0] === 0 && locoS > 50) {
      this.reset(locoS);
    }

    const springStiffness = this.carType === 'freight' ? 62 : 92;
    const maxSlack = this.carType === 'freight' ? 0.22 : 0.14;
    const carLoad = this.carType === 'freight' ? Math.max(0.55, staticLoadFrac) : staticLoadFrac * 0.5;

    for (let i = 0; i < this.activeCount; i++) {
      const targetS =
        i === 0 ? locoS - FIRST_COACH_OFFSET : this.coachS[i - 1] - COACH_SPACING;
      const slackError = targetS - this.coachS[i];

      const springAccel = slackError * springStiffness - this.coachVelOffset[i] * 14;
      this.coachVelOffset[i] += springAccel * dt;
      this.coachS[i] += this.coachVelOffset[i] * dt;

      const clampedOffset = Math.max(-maxSlack, Math.min(maxSlack, targetS - this.coachS[i]));
      this.coachS[i] = targetS - clampedOffset;

      const bounce =
        Math.sin(this.coachS[i] * 1.45 + i * 0.9) *
        0.015 *
        Math.min(1, speedMs / 22);

      this.coaches[i].update(
        spline,
        this.coachS[i],
        speedMs,
        dt,
        elapsedSec,
        bounce,
        0,
        0,
        0,
        0,
        pitchRad,
        carLoad
      );
    }

    this.updateDynamicConnectors(loco);
  }

  private updateDynamicConnectors(loco: WDP4D): void {
    if (this.activeCount === 0) {
      this.syncConnectorVisibility();
      return;
    }

    loco.bodyGroup.updateMatrixWorld(true);
    for (let i = 0; i < this.activeCount; i++) {
      this.coaches[i].bodyGroup.updateMatrixWorld(true);
    }

    // 1. Loco Rear Buffer Beam <-> Car 1 Front Buffer Beam
    this.pA.set(0, 0.96, -10.74);
    loco.bodyGroup.localToWorld(this.pA);
    this.pB.set(0, 0.96, COACH_LENGTH * 0.5);
    this.coaches[0].bodyGroup.localToWorld(this.pB);

    this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
    const rawLocoGap = this.pA.distanceTo(this.pB);
    const locoBridgeVis = rawLocoGap < 2.25 && Math.abs(this.coachLatOffset[0]) < 0.9;
    this.locoBridge.bar.visible = locoBridgeVis;
    this.locoBridge.head.visible = locoBridgeVis;
    this.locoBridge.hosesGroup.visible = locoBridgeVis;

    if (locoBridgeVis) {
      const locoGap = Math.max(0.25, rawLocoGap);
      this.locoBridge.bar.position.copy(this.midP);
      this.locoBridge.bar.lookAt(this.pB);
      this.locoBridge.bar.scale.set(1, 1, locoGap + 0.16);

      this.locoBridge.head.position.copy(this.midP);
      this.locoBridge.head.lookAt(this.pB);

      this.pA.set(0, 0.88, -10.74);
      loco.bodyGroup.localToWorld(this.pA);
      this.pB.set(0, 0.88, COACH_LENGTH * 0.5);
      this.coaches[0].bodyGroup.localToWorld(this.pB);
      this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
      this.locoBridge.hosesGroup.position.copy(this.midP);
      this.locoBridge.hosesGroup.lookAt(this.pB);
      this.locoBridge.hosesGroup.scale.set(1, 1, Math.max(0.3, this.pA.distanceTo(this.pB)));
    }

    // 2. Car i Rear <-> Car i+1 Front (CBC Coupler + Passenger Vestibule Gangway)
    for (let i = 0; i < this.coachBridges.length; i++) {
      const bridge = this.coachBridges[i];
      if (i >= this.activeCount - 1) {
        bridge.bar.visible = false;
        bridge.head.visible = false;
        bridge.gangwayGroup.visible = false;
        continue;
      }

      const frontCoach = this.coaches[i];
      const rearCoach = this.coaches[i + 1];

      this.pA.set(0, 0.96, -COACH_LENGTH * 0.5);
      frontCoach.bodyGroup.localToWorld(this.pA);
      this.pB.set(0, 0.96, COACH_LENGTH * 0.5);
      rearCoach.bodyGroup.localToWorld(this.pB);

      this.midP.addVectors(this.pA, this.pB).multiplyScalar(0.5);
      const rawCGap = this.pA.distanceTo(this.pB);
      const bridgeVis =
        rawCGap < 2.1 && Math.abs(this.coachLatOffset[i] - this.coachLatOffset[i + 1]) < 0.95;

      bridge.bar.visible = bridgeVis;
      bridge.head.visible = bridgeVis;
      bridge.gangwayGroup.visible = bridgeVis && this.carType === 'passenger';
      if (!bridgeVis) continue;

      const cGap = Math.max(0.25, rawCGap);
      bridge.bar.position.copy(this.midP);
      bridge.bar.lookAt(this.pB);
      bridge.bar.scale.set(1, 1, cGap + 0.14);

      bridge.head.position.copy(this.midP);
      bridge.head.lookAt(this.pB);

      if (bridge.gangwayGroup.visible) {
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
}
