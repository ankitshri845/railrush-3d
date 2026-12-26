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
    });
    const stopBorderMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.85,
    });

    const trackGlowGeo = new THREE.PlaneGeometry(2.35, zoneLen);
    trackGlowGeo.rotateX(-Math.PI / 2);
    const trackGlow = new THREE.Mesh(trackGlowGeo, stopGlowMat);
    trackGlow.position.set(0, 0.03, 0);
    group.add(trackGlow);
    disposableGeos.push(trackGlowGeo);

    const framePillarGeo = new THREE.BoxGeometry(0.14, 3.6, 0.14);
    const archGeo = new THREE.BoxGeometry(3.08, 0.14, 0.14);
    const platStripGeo = new THREE.BoxGeometry(0.45, 0.06, zoneLen);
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
    platStrip.position.set(1.94, platformTopY + 0.03, 0);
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
