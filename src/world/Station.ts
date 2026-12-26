import * as THREE from 'three';
import {
  STATION_CENTER_S,
  STOP_ZONE_CENTER_S,
  STOP_ZONE_END_S,
  STOP_ZONE_START_S,
  TrackSpline,
} from './TrackSpline';
import { createConcreteTexture, createStationBoardTexture } from './ProceduralTextures';

/**
 * Builds ITARSI JN station at the 1.8 km mark:
 * - Concrete raised platform with yellow safety coping edge
 * - Corrugated steel canopy shelter with steel H-pillars & benches
 * - Iconic yellow-and-black "ITARSI JN" station nameboards
 * - Animated glowing green stopping zone (1778 m – 1822 m)
 */
export class Station {
  public readonly group = new THREE.Group();
  private readonly stopGlowMat: THREE.MeshBasicMaterial;
  private readonly stopBorderMat: THREE.MeshBasicMaterial;

  constructor(scene: THREE.Scene, spline: TrackSpline) {
    const fCenter = spline.sampleAt(STATION_CENTER_S);
    const basis = new THREE.Matrix4().makeBasis(fCenter.right, fCenter.up, fCenter.tangent);
    this.group.position.copy(fCenter.position);
    this.group.quaternion.setFromRotationMatrix(basis);

    const concreteTex = createConcreteTexture();
    concreteTex.repeat.set(6, 32);

    const platformMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0xa8a399,
      roughness: 0.88,
      metalness: 0.04,
    });

    const copingMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      roughness: 0.72,
      metalness: 0.05,
    });

    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4852,
      metalness: 0.65,
      roughness: 0.42,
    });

    const roofMat = new THREE.MeshStandardMaterial({
      color: 0x7b858d,
      metalness: 0.52,
      roughness: 0.48,
      side: THREE.DoubleSide,
    });

    // Platform sits on the right side of the track (+X in local station frame)
    // Broad gauge track clearance edge at x = +1.72 m; platform width = 6.8 m
    const platformLength = 220;
    const platformWidth = 6.8;
    const platformHeight = 1.25;
    const platformX = 1.72 + platformWidth * 0.5;
    const platformTopY = 0.88;

    const platformGeo = new THREE.BoxGeometry(platformWidth, platformHeight, platformLength);
    const platform = new THREE.Mesh(platformGeo, platformMat);
    platform.position.set(platformX, platformTopY - platformHeight * 0.5, 0);
    platform.receiveShadow = true;
    this.group.add(platform);

    // Yellow safety tactile strip along platform edge
    const copingGeo = new THREE.BoxGeometry(0.32, 0.05, platformLength);
    const coping = new THREE.Mesh(copingGeo, copingMat);
    coping.position.set(1.72 + 0.16, platformTopY + 0.015, 0);
    this.group.add(coping);

    // Station canopy shelter (74 m long centered on platform)
    const shelterLen = 74;
    const shelterW = 5.4;
    const shelterX = 2.15 + shelterW * 0.5;
    const pillarGeo = new THREE.BoxGeometry(0.22, 4.1, 0.22);

    for (let z = -33; z <= 33; z += 11) {
      for (const px of [shelterX - 1.9, shelterX + 1.9]) {
        const pillar = new THREE.Mesh(pillarGeo, steelMat);
        pillar.position.set(px, platformTopY + 2.05, z);
        pillar.castShadow = true;
        this.group.add(pillar);
      }

      // Cross truss beam
      const trussGeo = new THREE.BoxGeometry(shelterW, 0.18, 0.16);
      const truss = new THREE.Mesh(trussGeo, steelMat);
      truss.position.set(shelterX, platformTopY + 4.05, z);
      this.group.add(truss);
    }

    // Pitched corrugated steel shelter roof (2 sloped panels)
    const halfRoofGeo = new THREE.BoxGeometry(shelterW * 0.54, 0.08, shelterLen);
    const leftRoof = new THREE.Mesh(halfRoofGeo, roofMat);
    leftRoof.position.set(shelterX - shelterW * 0.25, platformTopY + 4.38, 0);
    leftRoof.rotation.z = 0.2;
    leftRoof.castShadow = true;
    this.group.add(leftRoof);

    const rightRoof = new THREE.Mesh(halfRoofGeo, roofMat);
    rightRoof.position.set(shelterX + shelterW * 0.25, platformTopY + 4.38, 0);
    rightRoof.rotation.z = -0.2;
    rightRoof.castShadow = true;
    this.group.add(rightRoof);

    // Warm station ceiling lights + benches
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe4a8 });
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.7 });
    const benchGeo = new THREE.BoxGeometry(0.75, 0.45, 2.4);
    const lampGeo = new THREE.BoxGeometry(0.25, 0.08, 1.3);

    for (let z = -27.5; z <= 27.5; z += 11) {
      const lamp = new THREE.Mesh(lampGeo, lampMat);
      lamp.position.set(shelterX - 1.2, platformTopY + 3.92, z);
      this.group.add(lamp);

      const bench = new THREE.Mesh(benchGeo, benchMat);
      bench.position.set(shelterX + 0.5, platformTopY + 0.225, z + 3.5);
      this.group.add(bench);
    }

    // Iconic Yellow-and-Black "ITARSI JN" Station Nameboards
    const boardTex = createStationBoardTexture(
      'ITARSI JN',
      'इटारसी जं.',
      'ELEV 328m  ·  WEST CENTRAL RAILWAY'
    );
    const boardFaceMat = new THREE.MeshStandardMaterial({
      map: boardTex,
      roughness: 0.45,
      metalness: 0.1,
    });
    const boardBackMat = new THREE.MeshStandardMaterial({ color: 0x1e2124, roughness: 0.7 });

    const makeNameboard = (zOffset: number, xOffset: number, yaw = 0) => {
      const nb = new THREE.Group();
      const postGeo = new THREE.CylinderGeometry(0.07, 0.07, 3.0, 8);
      const p1 = new THREE.Mesh(postGeo, steelMat);
      p1.position.set(0, 1.5, -1.7);
      const p2 = new THREE.Mesh(postGeo, steelMat);
      p2.position.set(0, 1.5, 1.7);

      const boardGeo = new THREE.BoxGeometry(0.12, 1.55, 4.2);
      const board = new THREE.Mesh(boardGeo, [
        boardFaceMat, // +X facing away
        boardFaceMat, // -X facing track!
        boardBackMat,
        boardBackMat,
        boardBackMat,
        boardBackMat,
      ]);
      board.position.set(0, 2.35, 0);
      board.castShadow = true;

      nb.add(p1, p2, board);
      nb.position.set(xOffset, platformTopY, zOffset);
      nb.rotation.y = yaw;
      return nb;
    };

    // Place prominent boards near both ends of the platform & near stop zone
    this.group.add(makeNameboard(-84, 5.2, 0.25));
    this.group.add(makeNameboard(84, 5.2, -0.25));

    // Hanging overhead board facing oncoming trains inside the shelter
    const hangGeo = new THREE.BoxGeometry(2.6, 0.96, 0.1);
    const hangBoard = new THREE.Mesh(hangGeo, [
      boardBackMat,
      boardBackMat,
      boardBackMat,
      boardBackMat,
      boardFaceMat,
      boardFaceMat,
    ]);
    hangBoard.position.set(2.85, platformTopY + 3.25, -24);
    this.group.add(hangBoard);

    // Glowing Green Stopping Zone (s = 1778 m to 1822 m relative to STATION_CENTER_S = 1800)
    const zoneLen = STOP_ZONE_END_S - STOP_ZONE_START_S;
    const zoneLocalZ = STOP_ZONE_CENTER_S - STATION_CENTER_S;

    this.stopGlowMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.stopBorderMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.85,
    });

    // Translucent glowing floor strip over the track bed
    const trackGlowGeo = new THREE.PlaneGeometry(2.3, zoneLen);
    trackGlowGeo.rotateX(-Math.PI / 2);
    const trackGlow = new THREE.Mesh(trackGlowGeo, this.stopGlowMat);
    trackGlow.position.set(0, 0.03, zoneLocalZ);
    this.group.add(trackGlow);

    // Glowing vertical marker pillars framing the stopping zone
    const framePillarGeo = new THREE.BoxGeometry(0.14, 3.4, 0.14);
    for (const zEdge of [zoneLocalZ - zoneLen * 0.5, zoneLocalZ + zoneLen * 0.5]) {
      for (const xEdge of [-1.45, 1.45]) {
        const marker = new THREE.Mesh(framePillarGeo, this.stopBorderMat);
        marker.position.set(xEdge, 1.7, zEdge);
        this.group.add(marker);
      }
      // Top glowing arch bar
      const archGeo = new THREE.BoxGeometry(3.04, 0.14, 0.14);
      const arch = new THREE.Mesh(archGeo, this.stopBorderMat);
      arch.position.set(0, 3.4, zEdge);
      this.group.add(arch);
    }

    // Platform green target strip aligned with stopping zone
    const platStripGeo = new THREE.BoxGeometry(0.45, 0.06, zoneLen);
    const platStrip = new THREE.Mesh(platStripGeo, this.stopBorderMat);
    platStrip.position.set(1.94, platformTopY + 0.03, zoneLocalZ);
    this.group.add(platStrip);

    // "LOCO STOP" board at the center/front of the stopping zone
    const stopBoardTex = createStationBoardTexture('STOP', 'लोको स्टॉप', 'WDP-4D TARGET');
    const stopSignGeo = new THREE.BoxGeometry(1.1, 0.65, 0.08);
    const stopSignMat = new THREE.MeshStandardMaterial({
      map: stopBoardTex,
      emissive: 0x16a34a,
      emissiveIntensity: 0.35,
    });
    const stopSign = new THREE.Mesh(stopSignGeo, stopSignMat);
    stopSign.position.set(2.35, platformTopY + 1.65, zoneLocalZ + zoneLen * 0.5);
    this.group.add(stopSign);

    const stopPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 1.65, 8),
      steelMat
    );
    stopPost.position.set(2.35, platformTopY + 0.82, zoneLocalZ + zoneLen * 0.5);
    this.group.add(stopPost);

    scene.add(this.group);
  }

  public update(elapsedSec: number): void {
    const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 3.4);
    this.stopGlowMat.opacity = 0.18 + pulse * 0.18;
    this.stopBorderMat.opacity = 0.6 + pulse * 0.35;
  }
}
