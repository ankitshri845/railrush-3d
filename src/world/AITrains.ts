import * as THREE from 'three';
import {
  ADJACENT_TRACK_OFFSET,
  TrackSpline,
} from './TrackSpline';
import {
  createLHBCoachEmissiveTexture,
  createLHBCoachSideTexture,
  createSparkTexture,
} from './ProceduralTextures';
import type { WeatherMode } from './Environment';

export type AITrainKind = 'express' | 'freight';

export interface AITrainCallbacks {
  onApproachHorn?: () => void;
  onPassPlayer?: (relativeSpeedMs: number) => void;
}

interface AIVehicle {
  group: THREE.Group;
  offsetFromHead: number;
  halfBogieSpan: number;
}

interface AIPooledTrain {
  kind: AITrainKind;
  root: THREE.Group;
  vehicles: AIVehicle[];
  totalLen: number;
  headlightGlowMat: THREE.MeshBasicMaterial;
  headlightLensMat: THREE.MeshStandardMaterial;
  headlightBeamMat: THREE.MeshBasicMaterial;
  coachWindowMat?: THREE.MeshStandardMaterial;
}

const RAIL_TOP_Y = 0.24;

export class AITrainManager {
  private readonly expressPool: AIPooledTrain;
  private readonly freightPool: AIPooledTrain;

  private activeTrain: AIPooledTrain | null = null;
  private aiHeadS = 0;
  private aiSpeedMs = 24;
  private hornFired = false;
  private passFired = false;
  private spawnTimerSec = 14;
  private nextTrainCounter = 0;

  // Scratch vectors reused every frame (zero GC churn)
  private readonly pFront = new THREE.Vector3();
  private readonly pRear = new THREE.Vector3();
  private readonly tanTmp = new THREE.Vector3();
  private readonly rightTmp = new THREE.Vector3();
  private readonly upTmp = new THREE.Vector3();
  private readonly fwdDir = new THREE.Vector3();
  private readonly rightDir = new THREE.Vector3();
  private readonly trueUp = new THREE.Vector3();
  private readonly mat4Tmp = new THREE.Matrix4();

  constructor(private readonly scene: THREE.Scene) {
    this.expressPool = this.buildExpressTrain();
    this.freightPool = this.buildFreightTrain();
    this.expressPool.root.visible = false;
    this.freightPool.root.visible = false;
    this.scene.add(this.expressPool.root, this.freightPool.root);
  }

  public reset(): void {
    if (this.activeTrain) {
      this.activeTrain.root.visible = false;
      this.activeTrain = null;
    }
    this.hornFired = false;
    this.passFired = false;
    // First oncoming train arrives relatively early (~12-16s) to liven up the route
    this.spawnTimerSec = 12 + Math.random() * 4;
  }

  public setWeatherMode(mode: WeatherMode): void {
    const isNight = mode === 'night';
    const isDark = mode === 'night' || mode === 'sunset' || mode === 'rain';

    const applyToPool = (pool: AIPooledTrain) => {
      pool.headlightLensMat.emissiveIntensity = isNight ? 4.2 : isDark ? 3.2 : 2.2;
      pool.headlightGlowMat.opacity = isNight ? 0.92 : isDark ? 0.72 : 0.48;
      pool.headlightBeamMat.opacity = isNight ? 0.24 : isDark ? 0.11 : 0.03;
      if (pool.coachWindowMat) {
        pool.coachWindowMat.emissiveIntensity = isNight ? 0.95 : mode === 'sunset' ? 0.35 : 0;
      }
    };

    applyToPool(this.expressPool);
    applyToPool(this.freightPool);
  }

  public update(
    spline: TrackSpline,
    playerS: number,
    playerSpeedMs: number,
    dt: number,
    callbacks: AITrainCallbacks,
  ): void {
    if (!this.activeTrain) {
      this.spawnTimerSec -= dt;
      if (this.spawnTimerSec <= 0) {
        this.spawnNextTrain(playerS);
      }
      return;
    }

    // AI train advances along decreasing s toward the player
    this.aiHeadS -= this.aiSpeedMs * dt;

    // Trigger AI horn slightly before crossing
    const gapToPlayer = this.aiHeadS - playerS;
    if (!this.hornFired && gapToPlayer < 195 && gapToPlayer > 25) {
      this.hornFired = true;
      callbacks.onApproachHorn?.();
    }

    // Trigger passing Doppler whoosh & camera shake right as noses meet
    if (!this.passFired && this.aiHeadS <= playerS + 4.5) {
      this.passFired = true;
      callbacks.onPassPlayer?.(playerSpeedMs + this.aiSpeedMs);
    }

    // Recycle once tail clears well behind the player's coaches & chase cam
    const aiTailS = this.aiHeadS + this.activeTrain.totalLen;
    if (aiTailS < playerS - 230) {
      this.activeTrain.root.visible = false;
      this.activeTrain = null;
      this.spawnTimerSec = 35 + Math.random() * 20;
      return;
    }

    // Place every vehicle along ADJACENT_TRACK_OFFSET oriented facing -tangent
    for (const v of this.activeTrain.vehicles) {
      const centerS = this.aiHeadS + v.offsetFromHead;
      const frontBogieS = centerS - v.halfBogieSpan;
      const rearBogieS = centerS + v.halfBogieSpan;

      spline.sampleInto(frontBogieS, this.pFront, this.tanTmp, this.rightTmp, this.upTmp);
      this.pFront.addScaledVector(this.rightTmp, ADJACENT_TRACK_OFFSET);

      spline.sampleInto(rearBogieS, this.pRear, this.tanTmp, this.rightTmp, this.upTmp);
      this.pRear.addScaledVector(this.rightTmp, ADJACENT_TRACK_OFFSET);

      // Re-sample center up vector cleanly
      spline.sampleInto(centerS, this.rightDir, this.tanTmp, this.rightTmp, this.upTmp);

      v.group.position.addVectors(this.pFront, this.pRear).multiplyScalar(0.5);
      this.fwdDir.subVectors(this.pFront, this.pRear).normalize();
      this.rightDir.crossVectors(this.upTmp, this.fwdDir).normalize();
      this.trueUp.crossVectors(this.fwdDir, this.rightDir).normalize();

      this.mat4Tmp.makeBasis(this.rightDir, this.trueUp, this.fwdDir);
      v.group.quaternion.setFromRotationMatrix(this.mat4Tmp);
    }
  }

  private spawnNextTrain(playerS: number): void {
    this.nextTrainCounter++;
    const useFreight = this.nextTrainCounter % 2 === 0;
    this.activeTrain = useFreight ? this.freightPool : this.expressPool;
    this.activeTrain.root.visible = true;

    this.aiHeadS = playerS + 440;
    this.aiSpeedMs = useFreight ? 17 + Math.random() * 4 : 25 + Math.random() * 5;
    this.hornFired = false;
    this.passFired = false;
  }

  private buildBogieMeshes(
    wheelRadius: number,
    axles: number,
    axleSpan: number,
    frameMat: THREE.Material,
    wheelMat: THREE.Material,
  ): THREE.Group {
    const bogie = new THREE.Group();
    const frameLen = axleSpan + 1.1;
    const frameGeo = new THREE.BoxGeometry(2.05, 0.34, frameLen);
    const frame = new THREE.Mesh(frameGeo, frameMat);
    frame.position.y = RAIL_TOP_Y + wheelRadius + 0.08;
    bogie.add(frame);

    const wheelGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.14, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const axleGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.72, 8);
    axleGeo.rotateZ(Math.PI / 2);

    for (let i = 0; i < axles; i++) {
      const z = axles === 1 ? 0 : -axleSpan * 0.5 + (axleSpan * i) / (axles - 1);
      const axle = new THREE.Mesh(axleGeo, wheelMat);
      axle.position.set(0, RAIL_TOP_Y + wheelRadius, z);
      const wl = new THREE.Mesh(wheelGeo, wheelMat);
      wl.position.set(-0.84, RAIL_TOP_Y + wheelRadius, z);
      const wr = new THREE.Mesh(wheelGeo, wheelMat);
      wr.position.set(0.84, RAIL_TOP_Y + wheelRadius, z);
      bogie.add(axle, wl, wr);
    }
    return bogie;
  }

  private attachHeadlights(
    parent: THREE.Group,
    zFront: number,
    headlightLensMat: THREE.MeshStandardMaterial,
    headlightGlowMat: THREE.MeshBasicMaterial,
    headlightBeamMat: THREE.MeshBasicMaterial,
  ): void {
    const lensGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.08, 12);
    lensGeo.rotateX(Math.PI / 2);
    const glowGeo = new THREE.PlaneGeometry(1.15, 1.15);
    const beamGeo = new THREE.ConeGeometry(4.2, 42, 16, 1, true);
    beamGeo.translate(0, -21, 0);
    beamGeo.rotateX(-Math.PI / 2);

    for (const xOff of [-0.42, 0.42]) {
      const lens = new THREE.Mesh(lensGeo, headlightLensMat);
      lens.position.set(xOff, 2.35, zFront + 0.05);
      const glow = new THREE.Mesh(glowGeo, headlightGlowMat);
      glow.position.set(xOff, 2.35, zFront + 0.12);
      parent.add(lens, glow);
    }

    // Upper central twin cab headlight
    const topLens = new THREE.Mesh(lensGeo, headlightLensMat);
    topLens.position.set(0, 3.85, zFront + 0.04);
    const topGlow = new THREE.Mesh(glowGeo, headlightGlowMat);
    topGlow.position.set(0, 3.85, zFront + 0.1);
    const beam = new THREE.Mesh(beamGeo, headlightBeamMat);
    beam.position.set(0, 2.3, zFront + 0.25);
    parent.add(topLens, topGlow, beam);
  }

  private buildExpressTrain(): AIPooledTrain {
    const root = new THREE.Group();
    const vehicles: AIVehicle[] = [];

    const darkBogieMat = new THREE.MeshStandardMaterial({
      color: 0x1e2228,
      roughness: 0.72,
      metalness: 0.48,
    });
    const wheelSteelMat = new THREE.MeshStandardMaterial({
      color: 0x454d58,
      roughness: 0.42,
      metalness: 0.82,
    });
    const whiteBodyMat = new THREE.MeshStandardMaterial({
      color: 0xf1f3f5,
      roughness: 0.36,
      metalness: 0.25,
    });
    const redStripeMat = new THREE.MeshStandardMaterial({
      color: 0xc9252c,
      roughness: 0.38,
      metalness: 0.22,
    });
    const roofGreyMat = new THREE.MeshStandardMaterial({
      color: 0x464d56,
      roughness: 0.52,
      metalness: 0.55,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x111a26,
      roughness: 0.12,
      metalness: 0.88,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xd96b27,
      roughness: 0.42,
      metalness: 0.75,
    });

    const headlightLensMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffefc0,
      emissiveIntensity: 2.2,
    });
    const sparkTex = createSparkTexture();
    const headlightGlowMat = new THREE.MeshBasicMaterial({
      map: sparkTex,
      color: 0xfff2c2,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const headlightBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfff5d4,
      transparent: true,
      opacity: 0.03,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // 1. AI WAP-7 Electric Locomotive (20.4m long)
    const locoGroup = new THREE.Group();
    const locoBody = new THREE.Mesh(new THREE.BoxGeometry(3.04, 2.82, 19.6), whiteBodyMat);
    locoBody.position.y = 2.55;
    locoBody.castShadow = true;
    const locoBand = new THREE.Mesh(new THREE.BoxGeometry(3.07, 0.54, 19.64), redStripeMat);
    locoBand.position.y = 2.15;
    const locoUnderframe = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.42, 20.1), darkBogieMat);
    locoUnderframe.position.y = 1.15;
    const locoRoof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.24, 18.8), roofGreyMat);
    locoRoof.position.y = 4.08;

    // Front & rear sloped cab windshields
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.78, 0.1), glassMat);
    windshield.position.set(0, 3.22, 9.81);
    const rearGlass = windshield.clone();
    rearGlass.position.z = -9.81;

    // Cowcatcher & buffers
    const cowcatcher = new THREE.Mesh(new THREE.BoxGeometry(2.78, 0.58, 0.65), redStripeMat);
    cowcatcher.position.set(0, 0.72, 10.15);

    // Raised Pantograph (clears 6.28 m FOB!)
    const pantoArm1 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), copperMat);
    pantoArm1.position.set(0, 4.62, 5.2);
    pantoArm1.rotation.x = 0.55;
    const pantoArm2 = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), copperMat);
    pantoArm2.position.set(0, 5.3, 5.15);
    pantoArm2.rotation.x = -0.62;
    const pantoPan = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.07, 0.34), copperMat);
    pantoPan.position.set(0, 5.76, 5.55);

    const b1 = this.buildBogieMeshes(0.49, 3, 3.7, darkBogieMat, wheelSteelMat);
    b1.position.z = 5.8;
    const b2 = this.buildBogieMeshes(0.49, 3, 3.7, darkBogieMat, wheelSteelMat);
    b2.position.z = -5.8;

    locoGroup.add(
      locoBody,
      locoBand,
      locoUnderframe,
      locoRoof,
      windshield,
      rearGlass,
      cowcatcher,
      pantoArm1,
      pantoArm2,
      pantoPan,
      b1,
      b2,
    );
    this.attachHeadlights(locoGroup, 9.82, headlightLensMat, headlightGlowMat, headlightBeamMat);
    root.add(locoGroup);
    vehicles.push({ group: locoGroup, offsetFromHead: 0, halfBogieSpan: 5.8 });

    // 2. Five LHB Crimson/Silver Coaches
    const coachSideTex = createLHBCoachSideTexture();
    const coachEmissiveTex = createLHBCoachEmissiveTexture();
    const coachWindowMat = new THREE.MeshStandardMaterial({
      map: coachSideTex,
      emissiveMap: coachEmissiveTex,
      emissive: new THREE.Color(0xffdfa0),
      emissiveIntensity: 0,
      roughness: 0.38,
      metalness: 0.28,
    });
    const coachCrimsonMat = new THREE.MeshStandardMaterial({
      color: 0xa61c24,
      roughness: 0.42,
      metalness: 0.24,
    });
    const coachRoofGeo = new THREE.BoxGeometry(2.96, 0.32, 22.8);
    const coachBodyGeo = new THREE.BoxGeometry(3.12, 2.74, 22.8);
    const coachChassisGeo = new THREE.BoxGeometry(2.9, 0.34, 23.0);
    const coachSideMatList = [
      coachWindowMat,
      coachWindowMat,
      roofGreyMat,
      darkBogieMat,
      coachCrimsonMat,
      coachCrimsonMat,
    ];

    const firstCoachOffset = 22.6;
    const coachSpacing = 23.8;
    const coachCount = 5;
    for (let i = 0; i < coachCount; i++) {
      const cGroup = new THREE.Group();
      const body = new THREE.Mesh(coachBodyGeo, coachSideMatList);
      body.position.y = 2.66;
      body.castShadow = true;
      const roof = new THREE.Mesh(coachRoofGeo, roofGreyMat);
      roof.position.y = 4.18;
      const chassis = new THREE.Mesh(coachChassisGeo, darkBogieMat);
      chassis.position.y = 1.15;

      const cb1 = this.buildBogieMeshes(0.45, 2, 2.4, darkBogieMat, wheelSteelMat);
      cb1.position.z = 7.45;
      const cb2 = this.buildBogieMeshes(0.45, 2, 2.4, darkBogieMat, wheelSteelMat);
      cb2.position.z = -7.45;

      cGroup.add(body, roof, chassis, cb1, cb2);
      root.add(cGroup);
      vehicles.push({
        group: cGroup,
        offsetFromHead: firstCoachOffset + i * coachSpacing,
        halfBogieSpan: 7.45,
      });
    }

    const totalLen = firstCoachOffset + (coachCount - 1) * coachSpacing + 12;
    return {
      kind: 'express',
      root,
      vehicles,
      totalLen,
      headlightGlowMat,
      headlightLensMat,
      headlightBeamMat,
      coachWindowMat,
    };
  }

  private buildFreightTrain(): AIPooledTrain {
    const root = new THREE.Group();
    const vehicles: AIVehicle[] = [];

    const darkBogieMat = new THREE.MeshStandardMaterial({
      color: 0x1d2025,
      roughness: 0.78,
      metalness: 0.44,
    });
    const wheelSteelMat = new THREE.MeshStandardMaterial({
      color: 0x454d58,
      roughness: 0.42,
      metalness: 0.82,
    });
    // WAG-9 Dark Emerald Green + Yellow Freight Livery
    const wagGreenMat = new THREE.MeshStandardMaterial({
      color: 0x1e5c3b,
      roughness: 0.42,
      metalness: 0.3,
    });
    const wagYellowMat = new THREE.MeshStandardMaterial({
      color: 0xf4a823,
      roughness: 0.45,
      metalness: 0.2,
    });
    const roofGreyMat = new THREE.MeshStandardMaterial({
      color: 0x3b4046,
      roughness: 0.56,
      metalness: 0.5,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x101822,
      roughness: 0.14,
      metalness: 0.85,
    });

    const headlightLensMat = new THREE.MeshStandardMaterial({
      color: 0xfff8dc,
      emissive: 0xffefc0,
      emissiveIntensity: 2.2,
    });
    const sparkTex = createSparkTexture();
    const headlightGlowMat = new THREE.MeshBasicMaterial({
      map: sparkTex,
      color: 0xfff2c2,
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const headlightBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfff5d4,
      transparent: true,
      opacity: 0.03,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // 1. WAG-9 Freight Locomotive
    const locoGroup = new THREE.Group();
    const locoBody = new THREE.Mesh(new THREE.BoxGeometry(3.04, 2.75, 19.2), wagGreenMat);
    locoBody.position.y = 2.52;
    locoBody.castShadow = true;
    const band = new THREE.Mesh(new THREE.BoxGeometry(3.07, 0.42, 19.24), wagYellowMat);
    band.position.y = 2.02;
    const underframe = new THREE.Mesh(new THREE.BoxGeometry(2.94, 0.42, 19.8), darkBogieMat);
    underframe.position.y = 1.12;
    const roof = new THREE.Mesh(new THREE.BoxGeometry(2.76, 0.22, 18.2), roofGreyMat);
    roof.position.y = 4.02;
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.72, 0.1), glassMat);
    windshield.position.set(0, 3.16, 9.61);

    const b1 = this.buildBogieMeshes(0.49, 3, 3.7, darkBogieMat, wheelSteelMat);
    b1.position.z = 5.6;
    const b2 = this.buildBogieMeshes(0.49, 3, 3.7, darkBogieMat, wheelSteelMat);
    b2.position.z = -5.6;

    locoGroup.add(locoBody, band, underframe, roof, windshield, b1, b2);
    this.attachHeadlights(locoGroup, 9.62, headlightLensMat, headlightGlowMat, headlightBeamMat);
    root.add(locoGroup);
    vehicles.push({ group: locoGroup, offsetFromHead: 0, halfBogieSpan: 5.6 });

    // 2. Seven BOXN Freight Goods Wagons
    const oxideMat = new THREE.MeshStandardMaterial({
      color: 0x7a3424,
      roughness: 0.72,
      metalness: 0.3,
    });
    const steelBlueMat = new THREE.MeshStandardMaterial({
      color: 0x2c4b68,
      roughness: 0.68,
      metalness: 0.32,
    });
    const coalMat = new THREE.MeshStandardMaterial({
      color: 0x1d1f23,
      roughness: 0.94,
      metalness: 0.05,
    });

    const wagonBodyGeo = new THREE.BoxGeometry(3.04, 1.92, 10.2);
    const wagonCoalGeo = new THREE.BoxGeometry(2.76, 0.35, 9.7);
    const wagonRibGeo = new THREE.BoxGeometry(3.12, 1.88, 0.14);
    const wagonChassisGeo = new THREE.BoxGeometry(2.86, 0.3, 10.6);

    const firstWagonOffset = 16.2;
    const wagonSpacing = 11.4;
    const wagonCount = 7;
    for (let i = 0; i < wagonCount; i++) {
      const wGroup = new THREE.Group();
      const bodyMat = i % 3 === 1 ? steelBlueMat : oxideMat;
      const body = new THREE.Mesh(wagonBodyGeo, bodyMat);
      body.position.y = 2.15;
      body.castShadow = true;
      const coal = new THREE.Mesh(wagonCoalGeo, coalMat);
      coal.position.y = 3.16;
      const chassis = new THREE.Mesh(wagonChassisGeo, darkBogieMat);
      chassis.position.y = 1.08;

      for (const rz of [-3.6, -1.2, 1.2, 3.6]) {
        const rib = new THREE.Mesh(wagonRibGeo, bodyMat);
        rib.position.set(0, 2.16, rz);
        wGroup.add(rib);
      }

      const wb1 = this.buildBogieMeshes(0.44, 2, 1.9, darkBogieMat, wheelSteelMat);
      wb1.position.z = 3.2;
      const wb2 = this.buildBogieMeshes(0.44, 2, 1.9, darkBogieMat, wheelSteelMat);
      wb2.position.z = -3.2;

      wGroup.add(body, coal, chassis, wb1, wb2);
      root.add(wGroup);
      vehicles.push({
        group: wGroup,
        offsetFromHead: firstWagonOffset + i * wagonSpacing,
        halfBogieSpan: 3.2,
      });
    }

    const totalLen = firstWagonOffset + (wagonCount - 1) * wagonSpacing + 6;
    return {
      kind: 'freight',
      root,
      vehicles,
      totalLen,
      headlightGlowMat,
      headlightLensMat,
      headlightBeamMat,
    };
  }
}
