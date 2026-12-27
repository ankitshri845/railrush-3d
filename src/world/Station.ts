import * as THREE from 'three';
import {
  FIRST_STATION_S,
  STATION_INTERVAL_M,
  StationDef,
  STOP_ZONE_HALF_LEN,
  TrackSpline,
} from './TrackSpline';
import { createConcreteTexture, createStationBoardTexture } from './ProceduralTextures';

interface StationInstance {
  def: StationDef;
  group: THREE.Group;
  stopGlowMat: THREE.MeshBasicMaterial;
  stopBorderMat: THREE.MeshBasicMaterial;
  disposableGeos: THREE.BufferGeometry[];
  disposableMats: THREE.Material[];
  disposableTexs: THREE.Texture[];
}

/**
 * Dynamically spawns and recycles Indian Railways stations every ~2.0 km
 * cycling through ITARSI JN -> HOSHANGABAD -> BHOPAL JN -> VIDISHA -> BINA JN -> JHANSI JN -> GWALIOR JN.
 */
export class StationManager {
  private readonly scene: THREE.Scene;
  private readonly spline: TrackSpline;
  private readonly activeStations = new Map<number, StationInstance>();

  private readonly concreteTex: THREE.CanvasTexture;
  private readonly platformMat: THREE.MeshStandardMaterial;
  private readonly copingMat: THREE.MeshStandardMaterial;
  private readonly steelMat: THREE.MeshStandardMaterial;
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshBasicMaterial;
  private readonly benchMat: THREE.MeshStandardMaterial;
  private readonly boardBackMat: THREE.MeshStandardMaterial;
  private isNightMode = false;

  constructor(scene: THREE.Scene, spline: TrackSpline) {
    this.scene = scene;
    this.spline = spline;

    this.concreteTex = createConcreteTexture();
    this.concreteTex.repeat.set(6, 32);

    this.platformMat = new THREE.MeshStandardMaterial({
      map: this.concreteTex,
      color: 0xb2ada2,
      roughness: 0.88,
      metalness: 0.04,
    });
    this.copingMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.72,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4852,
      metalness: 0.65,
      roughness: 0.42,
    });
    this.roofMat = new THREE.MeshStandardMaterial({
      color: 0x828c94,
      metalness: 0.52,
      roughness: 0.46,
      side: THREE.DoubleSide,
    });
    this.lampMat = new THREE.MeshBasicMaterial({ color: 0xffe4a8 });
    this.benchMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.7 });
    this.boardBackMat = new THREE.MeshStandardMaterial({ color: 0x1e2124, roughness: 0.7 });

    this.update(190, 0);
  }

  public setNightMode(isNight: boolean): void {
    this.isNightMode = isNight;
    this.lampMat.color.setHex(isNight ? 0xfff0c2 : 0xffe4a8);
    for (const st of this.activeStations.values()) {
      for (const m of st.disposableMats) {
        if (m instanceof THREE.MeshStandardMaterial && m.map) {
          m.emissive.setHex(isNight ? 0x554210 : 0x000000);
          m.emissiveIntensity = isNight ? 0.45 : 0;
        }
      }
    }
  }

  public reset(anchorS = 190): void {
    for (const st of this.activeStations.values()) {
      this.disposeStation(st);
    }
    this.activeStations.clear();
    this.update(anchorS, 0);
  }

  private disposeStation(st: StationInstance): void {
    this.scene.remove(st.group);
    st.stopGlowMat.dispose();
    st.stopBorderMat.dispose();
    for (const g of st.disposableGeos) g.dispose();
    for (const m of st.disposableMats) m.dispose();
    for (const t of st.disposableTexs) t.dispose();
  }

  private buildStation(def: StationDef): StationInstance {
    const fCenter = this.spline.sampleAt(def.s);
    const basis = new THREE.Matrix4().makeBasis(fCenter.right, fCenter.up, fCenter.tangent);
    const group = new THREE.Group();
    group.position.copy(fCenter.position);
    group.quaternion.setFromRotationMatrix(basis);

    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];
    const disposableTexs: THREE.Texture[] = [];

    const platformLength = 224;
    const platformWidth = 6.8;
    const platformHeight = 1.25;
    const platformX = 1.72 + platformWidth * 0.5;
    const platformTopY = 0.88;

    const platformGeo = new THREE.BoxGeometry(platformWidth, platformHeight, platformLength);
    const platform = new THREE.Mesh(platformGeo, this.platformMat);
    platform.position.set(platformX, platformTopY - platformHeight * 0.5, 0);
    platform.receiveShadow = true;
    group.add(platform);
    disposableGeos.push(platformGeo);

    const copingGeo = new THREE.BoxGeometry(0.32, 0.05, platformLength);
    const coping = new THREE.Mesh(copingGeo, this.copingMat);
    coping.position.set(1.72 + 0.16, platformTopY + 0.015, 0);
    group.add(coping);
    disposableGeos.push(copingGeo);

    // Station Canopy Shelter
    const shelterLen = 76;
    const shelterW = 5.4;
    const shelterX = 2.15 + shelterW * 0.5;
    const pillarGeo = new THREE.BoxGeometry(0.22, 4.1, 0.22);
    const trussGeo = new THREE.BoxGeometry(shelterW, 0.18, 0.16);
    const halfRoofGeo = new THREE.BoxGeometry(shelterW * 0.54, 0.08, shelterLen);
    const benchGeo = new THREE.BoxGeometry(0.75, 0.45, 2.4);
    const lampGeo = new THREE.BoxGeometry(0.25, 0.08, 1.3);
    disposableGeos.push(pillarGeo, trussGeo, halfRoofGeo, benchGeo, lampGeo);

    for (let z = -33; z <= 33; z += 11) {
      for (const px of [shelterX - 1.9, shelterX + 1.9]) {
        const pillar = new THREE.Mesh(pillarGeo, this.steelMat);
        pillar.position.set(px, platformTopY + 2.05, z);
        pillar.castShadow = true;
        group.add(pillar);
      }
      const truss = new THREE.Mesh(trussGeo, this.steelMat);
      truss.position.set(shelterX, platformTopY + 4.05, z);
      group.add(truss);
    }

    const leftRoof = new THREE.Mesh(halfRoofGeo, this.roofMat);
    leftRoof.position.set(shelterX - shelterW * 0.25, platformTopY + 4.38, 0);
    leftRoof.rotation.z = 0.2;
    leftRoof.castShadow = true;
    const rightRoof = new THREE.Mesh(halfRoofGeo, this.roofMat);
    rightRoof.position.set(shelterX + shelterW * 0.25, platformTopY + 4.38, 0);
    rightRoof.rotation.z = -0.2;
    rightRoof.castShadow = true;
    group.add(leftRoof, rightRoof);

    for (let z = -27.5; z <= 27.5; z += 11) {
      const lamp = new THREE.Mesh(lampGeo, this.lampMat);
      lamp.position.set(shelterX - 1.2, platformTopY + 3.92, z);
      const bench = new THREE.Mesh(benchGeo, this.benchMat);
      bench.position.set(shelterX + 0.5, platformTopY + 0.225, z + 3.5);
      group.add(lamp, bench);
    }

    // Stylized platform lamp posts along open ends of the platform (y ~ 4.4 m)
    const lampPostGeo = getSharedBoxGeo(0.11, 3.55, 0.11);
    const lampArmGeo = getSharedBoxGeo(0.85, 0.08, 0.09);
    const lampHeadGeo = getSharedBoxGeo(0.46, 0.12, 0.22);
    const lampPoleMat = getSharedSteelMat();
    const lampPostZPositions = [-60, -47, 54, 65];
    for (const lz of lampPostZPositions) {
      const post = new THREE.Mesh(lampPostGeo, lampPoleMat);
      post.position.set(3.05, platformTopY + 1.775, lz);
      const arm = new THREE.Mesh(lampArmGeo, lampPoleMat);
      arm.position.set(2.68, platformTopY + 3.52, lz);
      const head = new THREE.Mesh(lampHeadGeo, this.lampMat);
      head.position.set(2.38, platformTopY + 3.46, lz);
      group.add(post, arm, head);
    }

    // Double-track-spanning Overhead Footbridge (FOB) at z = 44 (clears shelter end at +38 & WAP-7 panto at 5.8 m)
    const fobZ = 44;
    const fobDeckY = 6.28;
    const fobSpanMinX = -9.8;
    const fobSpanMaxX = 6.8;
    const fobLen = fobSpanMaxX - fobSpanMinX;
    const fobCenterX = (fobSpanMinX + fobSpanMaxX) * 0.5;
    const fobSteelMat = getSharedFobSteelMat();
    const fobDeckMat = getSharedFobDeckMat();

    const deck = new THREE.Mesh(getSharedBoxGeo(fobLen, 0.24, 3.1), fobDeckMat);
    deck.position.set(fobCenterX, fobDeckY + 0.12, fobZ);
    deck.castShadow = true;
    group.add(deck);

    // Side lattice/parapet walls & top tie beams across the double track
    const sideRailGeo = getSharedBoxGeo(fobLen, 1.05, 0.12);
    const topChordGeo = getSharedBoxGeo(fobLen, 0.12, 0.16);
    for (const zOff of [-1.48, 1.48]) {
      const sideRail = new THREE.Mesh(sideRailGeo, fobSteelMat);
      sideRail.position.set(fobCenterX, fobDeckY + 0.72, fobZ + zOff);
      group.add(sideRail);
      const topChord = new THREE.Mesh(topChordGeo, fobSteelMat);
      topChord.position.set(fobCenterX, fobDeckY + 1.28, fobZ + zOff);
      group.add(topChord);
    }

    // Vertical support columns outside track clearance (far left cess -9.6, platform +6.6)
    const leftCol = new THREE.Mesh(getSharedBoxGeo(0.32, fobDeckY + 0.2, 0.32), fobSteelMat);
    leftCol.position.set(-9.6, (fobDeckY + 0.2) * 0.5, fobZ);
    const rightCol = new THREE.Mesh(getSharedBoxGeo(0.32, fobDeckY - platformTopY + 0.2, 0.32), fobSteelMat);
    rightCol.position.set(6.6, platformTopY + (fobDeckY - platformTopY + 0.2) * 0.5, fobZ);
    group.add(leftCol, rightCol);

    // Staircases descending along +Z from the FOB deck on both sides
    const platStairH = fobDeckY - platformTopY;
    const platStairLen = 7.4;
    const platStairDiag = Math.hypot(platStairH, platStairLen);
    const platStair = new THREE.Mesh(getSharedBoxGeo(1.75, 0.32, platStairDiag), fobSteelMat);
    platStair.position.set(6.6, platformTopY + platStairH * 0.5, fobZ + 1.55 + platStairLen * 0.5);
    platStair.rotation.x = Math.atan2(platStairH, platStairLen);
    const leftStairH = fobDeckY;
    const leftStairLen = 8.4;
    const leftStairDiag = Math.hypot(leftStairH, leftStairLen);
    const leftStair = new THREE.Mesh(getSharedBoxGeo(1.75, 0.32, leftStairDiag), fobSteelMat);
    leftStair.position.set(-9.6, leftStairH * 0.5, fobZ + 1.55 + leftStairLen * 0.5);
    leftStair.rotation.x = Math.atan2(leftStairH, leftStairLen);
    group.add(platStair, leftStair);

    // InstancedMesh waiting passengers along the platform
    const paxCount = 34;
    const legGeo = getSharedBoxGeo(0.28, 0.78, 0.22);
    const torsoGeo = getSharedBoxGeo(0.38, 0.62, 0.26);
    const headGeo = getSharedBoxGeo(0.22, 0.24, 0.22);
    const paxMat = getSharedPassengerMat();
    const legsInst = new THREE.InstancedMesh(legGeo, paxMat, paxCount);
    const torsoInst = new THREE.InstancedMesh(torsoGeo, paxMat, paxCount);
    const headInst = new THREE.InstancedMesh(headGeo, paxMat, paxCount);

    const dummy = new THREE.Object3D();
    const shirtPalette = [
      0xd9483b, 0x2b6cb0, 0x2f855a, 0xd69e2e, 0x805ad5, 0xe8e2d5, 0xc05621, 0x319795,
    ];
    const pantPalette = [0x1e2530, 0x2d3748, 0x3c342e, 0x1a202c, 0x4a5568];
    const skinPalette = [0x8d5524, 0xa5693d, 0xc68642, 0x6f431d];
    const tmpColor = new THREE.Color();

    for (let i = 0; i < paxCount; i++) {
      // Deterministic pseudo-random spread clear of FOB stairs (z 42..55, x > 5.4)
      const h1 = Math.sin((i + 1) * 12.9898) * 43758.5453;
      const r1 = h1 - Math.floor(h1);
      const h2 = Math.sin((i + 1) * 78.233) * 43758.5453;
      const r2 = h2 - Math.floor(h2);
      const pz = -58 + r1 * 116;
      let px = 2.85 + r2 * 3.1;
      if (pz > 41 && pz < 56 && px > 5.2) px = 3.2 + (i % 3) * 0.45;
      const yaw = ((i * 1.7) % (Math.PI * 2)) - Math.PI;
      const hScale = 0.92 + (i % 5) * 0.035;

      dummy.position.set(px, platformTopY + 0.39 * hScale, pz);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, hScale, 1);
      dummy.updateMatrix();
      legsInst.setMatrixAt(i, dummy.matrix);
      legsInst.setColorAt(i, tmpColor.setHex(pantPalette[i % pantPalette.length]));

      dummy.position.set(px, platformTopY + 1.09 * hScale, pz);
      dummy.scale.set(1, hScale, 1);
      dummy.updateMatrix();
      torsoInst.setMatrixAt(i, dummy.matrix);
      torsoInst.setColorAt(i, tmpColor.setHex(shirtPalette[i % shirtPalette.length]));

      dummy.position.set(px, platformTopY + 1.54 * hScale, pz);
      dummy.scale.set(1, hScale, 1);
      dummy.updateMatrix();
      headInst.setMatrixAt(i, dummy.matrix);
      headInst.setColorAt(i, tmpColor.setHex(skinPalette[i % skinPalette.length]));
    }
    legsInst.instanceMatrix.needsUpdate = true;
    if (legsInst.instanceColor) legsInst.instanceColor.needsUpdate = true;
    torsoInst.instanceMatrix.needsUpdate = true;
    if (torsoInst.instanceColor) torsoInst.instanceColor.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    if (headInst.instanceColor) headInst.instanceColor.needsUpdate = true;
    group.add(legsInst, torsoInst, headInst);

    // Yellow-and-Black Station Nameboards
    const boardTex = createStationBoardTexture(def.english, def.hindi, def.subtext);
    const boardFaceMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.45,
      metalness: 0.1,
      emissive: new THREE.Color(this.isNightMode ? 0x554210 : 0x000000),
      emissiveIntensity: this.isNightMode ? 0.45 : 0,
    });
    disposableTexs.push(boardTex);
    disposableMats.push(boardFaceMat);

    const postGeo = new THREE.CylinderGeometry(0.07, 0.07, 3.0, 8);
    const boardGeo = new THREE.BoxGeometry(0.12, 1.55, 4.4);
    const hangGeo = new THREE.BoxGeometry(2.8, 1.0, 0.1);
    disposableGeos.push(postGeo, boardGeo, hangGeo);

    const makeNameboard = (zOffset: number, xOffset: number, yaw: number) => {
      const nb = new THREE.Group();
      const p1 = new THREE.Mesh(postGeo, this.steelMat);
      p1.position.set(0, 1.5, -1.7);
      const p2 = new THREE.Mesh(postGeo, this.steelMat);
      p2.position.set(0, 1.5, 1.7);
      const board = new THREE.Mesh(boardGeo, [
        boardFaceMat,
        boardFaceMat,
        this.boardBackMat,
        this.boardBackMat,
        this.boardBackMat,
        this.boardBackMat,
      ]);
      board.position.set(0, 2.35, 0);
      board.castShadow = true;
      nb.add(p1, p2, board);
      nb.position.set(xOffset, platformTopY, zOffset);
      nb.rotation.y = yaw;
      return nb;
    };

    group.add(makeNameboard(-86, 5.2, 0.22));
    group.add(makeNameboard(86, 5.2, -0.22));

    const hangBoard = new THREE.Mesh(hangGeo, [
      this.boardBackMat,
      this.boardBackMat,
      this.boardBackMat,
      this.boardBackMat,
      boardFaceMat,
      boardFaceMat,
    ]);
    hangBoard.position.set(2.85, platformTopY + 3.25, -24);
    group.add(hangBoard);

    // Glowing Green Stopping Zone
    const zoneLen = STOP_ZONE_HALF_LEN * 2;
    const stopGlowMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const stopBorderMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    const trackGlowGeo = new THREE.PlaneGeometry(2.35, zoneLen);
    trackGlowGeo.rotateX(-Math.PI / 2);
    const trackGlow = new THREE.Mesh(trackGlowGeo, stopGlowMat);
    trackGlow.position.set(0, 0.025, 0);
    group.add(trackGlow);
    disposableGeos.push(trackGlowGeo);

    const framePillarGeo = new THREE.BoxGeometry(0.14, 3.6, 0.14);
    const archGeo = new THREE.BoxGeometry(3.08, 0.14, 0.14);
    const platStripGeo = new THREE.BoxGeometry(0.45, 0.05, zoneLen);
    disposableGeos.push(framePillarGeo, archGeo, platStripGeo);

    for (const zEdge of [-zoneLen * 0.5, zoneLen * 0.5]) {
      for (const xEdge of [-1.46, 1.46]) {
        const marker = new THREE.Mesh(framePillarGeo, stopBorderMat);
        marker.position.set(xEdge, 1.8, zEdge);
        group.add(marker);
      }
      const arch = new THREE.Mesh(archGeo, stopBorderMat);
      arch.position.set(0, 3.6, zEdge);
      group.add(arch);
    }

    const platStrip = new THREE.Mesh(platStripGeo, stopBorderMat);
    platStrip.position.set(1.94, platformTopY + 0.04, 0);
    group.add(platStrip);

    const stopBoardTex = createStationBoardTexture('STOP', 'लोको स्टॉप', 'WDP-4D TARGET');
    const stopSignMat = new THREE.MeshStandardMaterial({
      map: stopBoardTex,
      emissive: 0x16a34a,
      emissiveIntensity: 0.35,
    });
    const stopSignGeo = new THREE.BoxGeometry(1.15, 0.68, 0.08);
    const stopPostGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.65, 8);
    disposableTexs.push(stopBoardTex);
    disposableMats.push(stopSignMat);
    disposableGeos.push(stopSignGeo, stopPostGeo);

    const stopSign = new THREE.Mesh(stopSignGeo, stopSignMat);
    stopSign.position.set(2.35, platformTopY + 1.65, zoneLen * 0.5);
    const stopPost = new THREE.Mesh(stopPostGeo, this.steelMat);
    stopPost.position.set(2.35, platformTopY + 0.82, zoneLen * 0.5);
    group.add(stopSign, stopPost);

    this.scene.add(group);
    return {
      def,
      group,
      stopGlowMat,
      stopBorderMat,
      disposableGeos,
      disposableMats,
      disposableTexs,
    };
  }

  public update(trainS: number, elapsedSec: number): void {
    const minIdx = Math.max(0, Math.floor((trainS - 360 - FIRST_STATION_S) / STATION_INTERVAL_M));
    const maxIdx = Math.max(0, Math.floor((trainS + 580 - FIRST_STATION_S) / STATION_INTERVAL_M));

    for (const [idx, st] of this.activeStations.entries()) {
      if (idx < minIdx || idx > maxIdx) {
        this.disposeStation(st);
        this.activeStations.delete(idx);
      }
    }

    for (let idx = minIdx; idx <= maxIdx; idx++) {
      const def = TrackSpline.getStationByIndex(idx);
      if (def.s >= trainS - 360 && def.s <= trainS + 580 && !this.activeStations.has(idx)) {
        this.activeStations.set(idx, this.buildStation(def));
      }
    }

    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 3.4);
    for (const st of this.activeStations.values()) {
      st.stopGlowMat.opacity = 0.18 + pulse * 0.18;
      st.stopBorderMat.opacity = 0.6 + pulse * 0.35;
    }
  }
}

const sharedBoxGeos = new Map<string, THREE.BoxGeometry>();
function getSharedBoxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  const key = `${w.toFixed(3)}_${h.toFixed(3)}_${d.toFixed(3)}`;
  let geo = sharedBoxGeos.get(key);
  if (!geo) {
    geo = new THREE.BoxGeometry(w, h, d);
    sharedBoxGeos.set(key, geo);
  }
  return geo;
}

let sharedSteelMat: THREE.MeshStandardMaterial | null = null;
function getSharedSteelMat(): THREE.MeshStandardMaterial {
  if (!sharedSteelMat) {
    sharedSteelMat = new THREE.MeshStandardMaterial({
      color: 0x3b444e,
      roughness: 0.45,
      metalness: 0.7,
    });
  }
  return sharedSteelMat;
}

let sharedFobSteelMat: THREE.MeshStandardMaterial | null = null;
function getSharedFobSteelMat(): THREE.MeshStandardMaterial {
  if (!sharedFobSteelMat) {
    sharedFobSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2c4b6e,
      roughness: 0.52,
      metalness: 0.62,
    });
  }
  return sharedFobSteelMat;
}

let sharedFobDeckMat: THREE.MeshStandardMaterial | null = null;
function getSharedFobDeckMat(): THREE.MeshStandardMaterial {
  if (!sharedFobDeckMat) {
    sharedFobDeckMat = new THREE.MeshStandardMaterial({
      color: 0x5c626a,
      roughness: 0.85,
      metalness: 0.1,
    });
  }
  return sharedFobDeckMat;
}

let sharedPassengerMat: THREE.MeshStandardMaterial | null = null;
function getSharedPassengerMat(): THREE.MeshStandardMaterial {
  if (!sharedPassengerMat) {
    sharedPassengerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.05,
    });
  }
  return sharedPassengerMat;
}

