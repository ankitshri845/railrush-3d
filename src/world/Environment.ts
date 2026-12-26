import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ADJACENT_TRACK_OFFSET,
  curvatureToSpeedLimitKmh,
  HALF_GAUGE,
  STATION_INTERVAL_M,
  TrackSpline,
} from './TrackSpline';
import {
  createBallastTexture,
  createConcreteTexture,
  createKmPostTexture,
  createSparkTexture,
  createSpeedBoardTexture,
  createTerrainTexture,
} from './ProceduralTextures';

export type WeatherMode = 'day' | 'sunset' | 'night' | 'rain';

const CHUNK_LEN = 250;
const RAIN_COUNT = 260;

interface SignalHandle {
  s: number;
  blockIdx: number;
  kind: 'block' | 'approach' | 'starter';
  greenMesh: THREE.Mesh;
  yellowMesh: THREE.Mesh;
  redMesh: THREE.Mesh;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
}

interface CrossingHandle {
  crossS: number;
  rightBoom: THREE.Group;
  leftBoom: THREE.Group;
  angle: number;
}

interface StreamedChunk {
  index: number;
  group: THREE.Group;
  signals: SignalHandle[];
  crossings: CrossingHandle[];
  disposableGeos: THREE.BufferGeometry[];
  disposableMats: THREE.Material[];
  disposableTexs: THREE.Texture[];
}

/**
 * Endless chunk-streamed railway world optimized for 60 FPS on Android:
 * - Supports Daylight, Golden Sunset, Night Mode (stars + emissive signals), and Monsoon Rain (streaks + mist)
 * - Streams 250m track & countryside chunks with organic irregular fields & grassy embankments
 * - Active 3-aspect railway signals, curve speed boards, level crossings, steel truss bridges, and trees
 */
export class Environment {
  public readonly worldGroup = new THREE.Group();
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly sunLight: THREE.DirectionalLight;
  private readonly scene: THREE.Scene;
  private readonly fog: THREE.FogExp2;
  private readonly skyDome: THREE.Mesh;
  private readonly sunSprite: THREE.Sprite;
  private readonly starPoints: THREE.Points;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly sunDir = new THREE.Vector3(0.55, 0.42, 0.72).normalize();

  public weather: WeatherMode = 'day';
  private readonly chunks = new Map<number, StreamedChunk>();
  private readonly spline: TrackSpline;

  // Shared materials & prototype geometries
  private readonly railMat: THREE.MeshStandardMaterial;
  private readonly ballastMat: THREE.MeshStandardMaterial;
  private readonly sleeperMat: THREE.MeshStandardMaterial;
  private readonly clipMat: THREE.MeshStandardMaterial;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly bridgeConcreteMat: THREE.MeshStandardMaterial;
  private readonly bridgeSteelMat: THREE.MeshStandardMaterial;
  private readonly riverMat: THREE.MeshStandardMaterial;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly neemFoliageMat: THREE.MeshStandardMaterial;
  private readonly palmFoliageMat: THREE.MeshStandardMaterial;
  private readonly poleMat: THREE.MeshStandardMaterial;
  private readonly signalPostMat: THREE.MeshStandardMaterial;
  private readonly darkMetalMat: THREE.MeshStandardMaterial;
  private readonly greenLampMat: THREE.MeshBasicMaterial;
  private readonly yellowLampMat: THREE.MeshBasicMaterial;
  private readonly redLampMat: THREE.MeshBasicMaterial;
  private readonly glowTex: THREE.CanvasTexture;
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly barrierYellowMat: THREE.MeshStandardMaterial;
  private readonly houseWallMat: THREE.MeshStandardMaterial;
  private readonly houseRoofMat: THREE.MeshStandardMaterial;

  private readonly sleeperGeo: THREE.BoxGeometry;
  private readonly combinedClipGeo: THREE.BufferGeometry;
  private readonly neemTrunkGeo: THREE.BufferGeometry;
  private readonly neemCrownGeo: THREE.BufferGeometry;
  private readonly palmTrunkGeo: THREE.BufferGeometry;
  private readonly palmCrownGeo: THREE.BufferGeometry;
  private readonly poleGeo: THREE.BoxGeometry;

  constructor(scene: THREE.Scene, spline: TrackSpline) {
    this.scene = scene;
    this.spline = spline;

    this.fog = new THREE.FogExp2(0xdce6ee, 0.0046);
    scene.background = new THREE.Color(0xdce6ee);
    scene.fog = this.fog;

    this.skyDome = this.createSkyDome();
    scene.add(this.skyDome);

    this.sunSprite = this.createSunGlowSprite();
    scene.add(this.sunSprite);

    this.starPoints = this.createStarfield();
    this.starPoints.visible = false;
    scene.add(this.starPoints);

    // Rain streak pool (1 draw call)
    this.rainPositions = new Float32Array(RAIN_COUNT * 6);
    this.rainLines = this.createRainStreaks();
    this.rainLines.visible = false;
    scene.add(this.rainLines);

    this.hemiLight = new THREE.HemisphereLight(0xcbe8ff, 0x628040, 1.35);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5de, 2.95);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 145;
    const d = 44;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    const ballastTex = createBallastTexture();
    const concreteTex = createConcreteTexture();
    const terrainTex = createTerrainTexture();
    terrainTex.repeat.set(2, 3);

    this.glowTex = createSparkTexture();

    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x7b8289,
      metalness: 0.86,
      roughness: 0.25,
    });
    this.ballastMat = new THREE.MeshStandardMaterial({
      map: ballastTex,
      roughness: 0.92,
      metalness: 0.04,
    });
    this.sleeperMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0xc2bdb3,
      roughness: 0.86,
      metalness: 0.05,
    });
    this.clipMat = new THREE.MeshStandardMaterial({
      color: 0x26292d,
      metalness: 0.72,
      roughness: 0.44,
    });
    this.terrainMat = new THREE.MeshStandardMaterial({
      map: terrainTex,
      vertexColors: true,
      roughness: 0.93,
      metalness: 0.02,
    });
    this.bridgeConcreteMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0xa59f94,
      roughness: 0.88,
      metalness: 0.05,
    });
    this.bridgeSteelMat = new THREE.MeshStandardMaterial({
      color: 0x3b4852,
      metalness: 0.72,
      roughness: 0.4,
    });
    this.riverMat = new THREE.MeshStandardMaterial({
      color: 0x2d6d7a,
      roughness: 0.18,
      metalness: 0.62,
    });
    this.trunkMat = new THREE.MeshStandardMaterial({
      color: 0x5c4433,
      roughness: 0.94,
      metalness: 0.02,
    });
    this.neemFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x4b7d32,
      roughness: 0.84,
      metalness: 0.03,
    });
    this.palmFoliageMat = new THREE.MeshStandardMaterial({
      color: 0x5a8c38,
      roughness: 0.8,
      metalness: 0.04,
    });
    this.poleMat = new THREE.MeshStandardMaterial({
      color: 0xc8c3b8,
      roughness: 0.85,
      metalness: 0.05,
    });
    this.signalPostMat = new THREE.MeshStandardMaterial({
      color: 0xd8dce0,
      roughness: 0.65,
      metalness: 0.25,
    });
    this.darkMetalMat = new THREE.MeshStandardMaterial({
      color: 0x1c1f23,
      roughness: 0.5,
      metalness: 0.65,
    });
    this.greenLampMat = new THREE.MeshBasicMaterial({ color: 0x22ff66 });
    this.yellowLampMat = new THREE.MeshBasicMaterial({ color: 0xffd60a });
    this.redLampMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
    this.roadMat = new THREE.MeshStandardMaterial({
      color: 0x424549,
      roughness: 0.9,
      metalness: 0.05,
    });
    this.barrierYellowMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.55,
      metalness: 0.2,
    });
    this.houseWallMat = new THREE.MeshStandardMaterial({
      color: 0xefe3c8,
      roughness: 0.88,
    });
    this.houseRoofMat = new THREE.MeshStandardMaterial({
      color: 0xb85134,
      roughness: 0.8,
    });

    this.sleeperGeo = new THREE.BoxGeometry(2.74, 0.16, 0.24);
    const clipLeft = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipLeft.translate(-HALF_GAUGE, 0.09, 0);
    const clipRight = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipRight.translate(HALF_GAUGE, 0.09, 0);
    this.combinedClipGeo = mergeGeometries([clipLeft, clipRight]);

    const nTrunk = new THREE.CylinderGeometry(0.2, 0.38, 3.2, 6);
    nTrunk.translate(0, 1.6, 0);
    const branchA = new THREE.CylinderGeometry(0.1, 0.16, 1.6, 5);
    branchA.rotateZ(0.55);
    branchA.translate(-0.55, 2.8, 0);
    const branchB = new THREE.CylinderGeometry(0.1, 0.16, 1.5, 5);
    branchB.rotateZ(-0.5);
    branchB.translate(0.5, 2.75, 0.25);
    this.neemTrunkGeo = mergeGeometries([nTrunk, branchA, branchB]);

    const c1 = new THREE.DodecahedronGeometry(2.1, 0);
    c1.scale(1.18, 0.82, 1.1);
    c1.translate(0, 3.9, 0);
    const c2 = new THREE.DodecahedronGeometry(1.5, 0);
    c2.translate(-1.05, 3.4, 0.35);
    const c3 = new THREE.DodecahedronGeometry(1.45, 0);
    c3.translate(1.0, 3.5, -0.35);
    this.neemCrownGeo = mergeGeometries([c1, c2, c3]);

    const pTrunk = new THREE.CylinderGeometry(0.12, 0.22, 7.2, 6);
    pTrunk.translate(0, 3.6, 0);
    this.palmTrunkGeo = pTrunk;

    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const f = new THREE.ConeGeometry(0.42, 2.4, 4);
      f.rotateX(Math.PI * 0.62);
      f.translate(0, 0, 1.0);
      f.rotateY((i * Math.PI) / 3);
      f.translate(0, 7.15, 0);
      fronds.push(f);
    }
    this.palmCrownGeo = mergeGeometries(fronds);
    this.poleGeo = new THREE.BoxGeometry(0.16, 4.4, 0.16);

    scene.add(this.worldGroup);
    this.setWeatherMode('day');
    this.updateStreaming(190);
  }

  private createSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(285, 28, 18);
    const count = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = -10;
    return mesh;
  }

  private paintSkyDome(
    zenithHex: number,
    midHex: number,
    horizonHex: number,
    sunTintHex: number,
    sunGlowStrength: number
  ): void {
    const geo = this.skyDome.geometry;
    const pos = geo.attributes.position;
    const colAttr = geo.attributes.color as THREE.BufferAttribute;

    const zenith = new THREE.Color(zenithHex);
    const midSky = new THREE.Color(midHex);
    const horizon = new THREE.Color(horizonHex);
    const sunCol = new THREE.Color(sunTintHex);
    const tmp = new THREE.Color();
    const dir = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      const yNorm = dir.y;
      if (yNorm >= 0.32) {
        tmp.lerpColors(midSky, zenith, Math.min(1, (yNorm - 0.32) / 0.68));
      } else if (yNorm >= 0) {
        tmp.lerpColors(horizon, midSky, yNorm / 0.32);
      } else {
        tmp.copy(horizon);
      }

      if (sunGlowStrength > 0) {
        const sunDot = Math.max(0, dir.dot(this.sunDir));
        tmp.lerp(sunCol, Math.pow(sunDot, 5) * sunGlowStrength);
      }
      colAttr.setXYZ(i, tmp.r, tmp.g, tmp.b);
    }
    colAttr.needsUpdate = true;
  }

  private createSunGlowSprite(): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 252, 232, 1)');
    grad.addColorStop(0.18, 'rgba(255, 235, 170, 0.95)');
    grad.addColorStop(0.45, 'rgba(255, 200, 110, 0.38)');
    grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(46, 46, 1);
    sprite.renderOrder = -9;
    return sprite;
  }

  private createStarfield(): THREE.Points {
    const count = 340;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.44; // upper hemisphere only
      const r = 272;
      positions[i * 3] = Math.sin(phi) * Math.cos(theta) * r;
      positions[i * 3 + 1] = Math.cos(phi) * r;
      positions[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xe2eeff,
      size: 1.4,
      transparent: true,
      opacity: 0.85,
      fog: false,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    pts.renderOrder = -8;
    return pts;
  }

  private createRainStreaks(): THREE.LineSegments {
    for (let i = 0; i < RAIN_COUNT; i++) {
      const x = (Math.random() - 0.5) * 56;
      const y = Math.random() * 24;
      const z = (Math.random() - 0.5) * 56;
      this.rainPositions[i * 6] = x;
      this.rainPositions[i * 6 + 1] = y;
      this.rainPositions[i * 6 + 2] = z;
      this.rainPositions[i * 6 + 3] = x - 0.14;
      this.rainPositions[i * 6 + 4] = y - 1.25;
      this.rainPositions[i * 6 + 5] = z - 0.14;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0xcbd8e6,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    return lines;
  }

  public setWeatherMode(mode: WeatherMode): void {
    this.weather = mode;

    if (mode === 'day') {
      this.sunDir.set(0.48, 0.58, 0.66).normalize();
      this.paintSkyDome(0x2a76c7, 0x7fbbe6, 0xe0ecf4, 0xfff5db, 0.35);
      (this.scene.background as THREE.Color).setHex(0xdce8f0);
      this.fog.color.setHex(0xdce8f0);
      this.fog.density = 0.0044;
      this.hemiLight.color.setHex(0xd6edff);
      this.hemiLight.groundColor.setHex(0x648040);
      this.hemiLight.intensity = 1.35;
      this.sunLight.color.setHex(0xfff8e6);
      this.sunLight.intensity = 3.0;
      this.sunSprite.visible = true;
      (this.sunSprite.material as THREE.SpriteMaterial).color.setHex(0xfffbe8);
      this.starPoints.visible = false;
      this.rainLines.visible = false;
      this.railMat.roughness = 0.25;
    } else if (mode === 'sunset') {
      this.sunDir.set(0.62, 0.24, 0.74).normalize();
      this.paintSkyDome(0x2e4e8c, 0xc28b78, 0xf2bf86, 0xffd185, 0.72);
      (this.scene.background as THREE.Color).setHex(0xebc294);
      this.fog.color.setHex(0xebc294);
      this.fog.density = 0.0054;
      this.hemiLight.color.setHex(0xffd2a6);
      this.hemiLight.groundColor.setHex(0x5e5838);
      this.hemiLight.intensity = 1.15;
      this.sunLight.color.setHex(0xffbd75);
      this.sunLight.intensity = 2.65;
      this.sunSprite.visible = true;
      (this.sunSprite.material as THREE.SpriteMaterial).color.setHex(0xffcf7a);
      this.starPoints.visible = false;
      this.rainLines.visible = false;
      this.railMat.roughness = 0.26;
    } else if (mode === 'night') {
      this.sunDir.set(-0.4, 0.55, 0.72).normalize();
      this.paintSkyDome(0x040914, 0x0b172c, 0x16243b, 0x4b6a99, 0.12);
      (this.scene.background as THREE.Color).setHex(0x0d1524);
      this.fog.color.setHex(0x0d1524);
      this.fog.density = 0.0068;
      this.hemiLight.color.setHex(0x3a5482);
      this.hemiLight.groundColor.setHex(0x101824);
      this.hemiLight.intensity = 0.52;
      this.sunLight.color.setHex(0x7fa6e0);
      this.sunLight.intensity = 0.58;
      this.sunSprite.visible = false;
      this.starPoints.visible = true;
      this.rainLines.visible = false;
      this.railMat.roughness = 0.22;
    } else {
      // Monsoon Rain
      this.sunDir.set(0.3, 0.65, 0.6).normalize();
      this.paintSkyDome(0x475569, 0x6b7c8f, 0x9aa8b6, 0xcbd5e1, 0.08);
      (this.scene.background as THREE.Color).setHex(0x8e9da9);
      this.fog.color.setHex(0x8e9da9);
      this.fog.density = 0.0105;
      this.hemiLight.color.setHex(0x9fb0c2);
      this.hemiLight.groundColor.setHex(0x475e3c);
      this.hemiLight.intensity = 1.05;
      this.sunLight.color.setHex(0xc8d4e0);
      this.sunLight.intensity = 1.05;
      this.sunSprite.visible = false;
      this.starPoints.visible = false;
      this.rainLines.visible = true;
      // Wet glistening rails in rain!
      this.railMat.roughness = 0.11;
    }
  }

  public reset(anchorS = 190): void {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.updateStreaming(anchorS);
  }

  public updateStreaming(trainS: number): void {
    this.spline.ensureWindow(trainS);

    const minChunk = Math.max(0, Math.floor((trainS - 320) / CHUNK_LEN));
    const maxChunk = Math.floor((trainS + 440) / CHUNK_LEN);

    for (const [idx, chunk] of this.chunks.entries()) {
      if (idx < minChunk || idx > maxChunk) {
        this.disposeChunk(chunk);
        this.chunks.delete(idx);
      }
    }

    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (!this.chunks.has(idx)) {
        const chunk = this.buildChunk(idx);
        this.chunks.set(idx, chunk);
        this.worldGroup.add(chunk.group);
      }
    }
  }

  private disposeChunk(chunk: StreamedChunk): void {
    this.worldGroup.remove(chunk.group);
    for (const g of chunk.disposableGeos) g.dispose();
    for (const m of chunk.disposableMats) m.dispose();
    for (const t of chunk.disposableTexs) t.dispose();
  }

  private buildChunk(chunkIndex: number): StreamedChunk {
    const sStart = chunkIndex * CHUNK_LEN;
    const sEnd = sStart + CHUNK_LEN;
    const group = new THREE.Group();
    const signals: SignalHandle[] = [];
    const crossings: CrossingHandle[] = [];
    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];
    const disposableTexs: THREE.Texture[] = [];

    const bridge = TrackSpline.getBridgeSpanInRange(sStart, sEnd);
    const crossingS = TrackSpline.getLevelCrossingInRange(sStart, sEnd);

    this.buildChunkTrack(sStart, sEnd, group, disposableGeos);
    this.buildChunkTerrain(sStart, sEnd, bridge, group, disposableGeos);

    if (bridge) {
      const bStart = Math.max(sStart, bridge.startS);
      const bEnd = Math.min(sEnd, bridge.endS);
      if (bEnd - bStart > 10) {
        this.buildChunkBridge(bStart, bEnd, group, disposableGeos);
      }
    }

    if (crossingS !== null) {
      this.buildLevelCrossing(crossingS, group, crossings, disposableGeos, disposableMats);
    }

    this.buildChunkProps(
      chunkIndex,
      sStart,
      sEnd,
      bridge,
      crossingS,
      group,
      signals,
      disposableGeos,
      disposableMats,
      disposableTexs
    );

    return {
      index: chunkIndex,
      group,
      signals,
      crossings,
      disposableGeos,
      disposableMats,
      disposableTexs,
    };
  }

  private buildChunkTrack(
    sStart: number,
    sEnd: number,
    group: THREE.Group,
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const step = 2.0;
    const samples = Math.max(2, Math.ceil((sEnd - sStart) / step) + 1);

    const ballastPositions: number[] = [];
    const ballastNormals: number[] = [];
    const ballastUvs: number[] = [];
    const ballastIndices: number[] = [];

    const railPositions: number[] = [];
    const railNormals: number[] = [];
    const railIndices: number[] = [];

    const bProfile = [
      { x: -2.3, y: -0.5 },
      { x: -1.55, y: -0.22 },
      { x: 1.55, y: -0.22 },
      { x: 2.3, y: -0.5 },
    ];

    const rProfile = [
      { x: -0.068, y: -0.15 },
      { x: -0.036, y: -0.035 },
      { x: -0.038, y: 0.0 },
      { x: 0.038, y: 0.0 },
      { x: 0.036, y: -0.035 },
      { x: 0.068, y: -0.15 },
    ];

    const trackOffsets = [0, ADJACENT_TRACK_OFFSET];

    for (let tIdx = 0; tIdx < trackOffsets.length; tIdx++) {
      const trackCenterOx = trackOffsets[tIdx];
      const baseBallastVert = tIdx * samples * 4;
      const baseRailVert = tIdx * samples * 12;

      for (let i = 0; i < samples; i++) {
        const s = Math.min(sEnd, sStart + (i / (samples - 1)) * (sEnd - sStart));
        const f = this.spline.sampleAt(s);

        for (let p = 0; p < bProfile.length; p++) {
          const ox = trackCenterOx + bProfile[p].x;
          const px = f.position.x + f.right.x * ox + f.up.x * bProfile[p].y;
          const py = f.position.y + f.right.y * ox + f.up.y * bProfile[p].y;
          const pz = f.position.z + f.right.z * ox + f.up.z * bProfile[p].y;
          ballastPositions.push(px, py, pz);
          ballastNormals.push(f.up.x, f.up.y, f.up.z);
          ballastUvs.push(p / (bProfile.length - 1), s * 0.28);
        }

        for (const sideOffset of [-HALF_GAUGE, HALF_GAUGE]) {
          for (let p = 0; p < rProfile.length; p++) {
            const ox = trackCenterOx + sideOffset + rProfile[p].x;
            const oy = rProfile[p].y;
            const px = f.position.x + f.right.x * ox + f.up.x * oy;
            const py = f.position.y + f.right.y * ox + f.up.y * oy;
            const pz = f.position.z + f.right.z * ox + f.up.z * oy;
            railPositions.push(px, py, pz);
            const nx = p < 2 ? -f.right.x : p > 3 ? f.right.x : f.up.x;
            const ny = p >= 2 && p <= 3 ? f.up.y : 0.35;
            const nz = p < 2 ? -f.right.z : p > 3 ? f.right.z : f.up.z;
            railNormals.push(nx, ny, nz);
          }
        }
      }

      for (let i = 0; i < samples - 1; i++) {
        const b0 = baseBallastVert + i * 4;
        const b1 = baseBallastVert + (i + 1) * 4;
        for (let q = 0; q < 3; q++) {
          ballastIndices.push(b0 + q, b1 + q, b0 + q + 1);
          ballastIndices.push(b0 + q + 1, b1 + q, b1 + q + 1);
        }

        for (let side = 0; side < 2; side++) {
          const r0 = baseRailVert + i * 12 + side * 6;
          const r1 = baseRailVert + (i + 1) * 12 + side * 6;
          for (let q = 0; q < 5; q++) {
            railIndices.push(r0 + q, r1 + q, r0 + q + 1);
            railIndices.push(r0 + q + 1, r1 + q, r1 + q + 1);
          }
        }
      }
    }

    const ballastGeo = new THREE.BufferGeometry();
    ballastGeo.setAttribute('position', new THREE.Float32BufferAttribute(ballastPositions, 3));
    ballastGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ballastNormals, 3));
    ballastGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ballastUvs, 2));
    ballastGeo.setIndex(ballastIndices);
    ballastGeo.computeBoundingSphere();
    disposableGeos.push(ballastGeo);

    const ballastMesh = new THREE.Mesh(ballastGeo, this.ballastMat);
    ballastMesh.receiveShadow = true;
    group.add(ballastMesh);

    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
    railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNormals, 3));
    railGeo.setIndex(railIndices);
    railGeo.computeVertexNormals();
    railGeo.computeBoundingSphere();
    disposableGeos.push(railGeo);

    group.add(new THREE.Mesh(railGeo, this.railMat));

    const spacing = 0.65;
    const sPositions: number[] = [];
    for (let s = sStart + spacing * 0.5; s < sEnd; s += spacing) {
      sPositions.push(s);
    }

    const totalSleepers = sPositions.length * 2;
    const sleeperInst = new THREE.InstancedMesh(this.sleeperGeo, this.sleeperMat, totalSleepers);
    sleeperInst.receiveShadow = true;
    const clipInst = new THREE.InstancedMesh(this.combinedClipGeo, this.clipMat, totalSleepers);

    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();
    let instIdx = 0;
    for (let i = 0; i < sPositions.length; i++) {
      const f = this.spline.sampleAt(sPositions[i]);
      basis.makeBasis(f.right, f.up, f.tangent);
      for (const trackCenterOx of trackOffsets) {
        dummy.position
          .copy(f.position)
          .addScaledVector(f.right, trackCenterOx)
          .addScaledVector(f.up, -0.23);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.updateMatrix();
        sleeperInst.setMatrixAt(instIdx, dummy.matrix);
        clipInst.setMatrixAt(instIdx, dummy.matrix);
        instIdx++;
      }
    }
    sleeperInst.instanceMatrix.needsUpdate = true;
    clipInst.instanceMatrix.needsUpdate = true;
    sleeperInst.computeBoundingSphere();
    clipInst.computeBoundingSphere();

    group.add(sleeperInst, clipInst);
  }

  private buildChunkTerrain(
    sStart: number,
    sEnd: number,
    bridge: { startS: number; endS: number } | null,
    group: THREE.Group,
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const step = 12.5;
    const samples = Math.floor((sEnd - sStart) / step) + 1;
    // Wide flat roadbed across both tracks (-8.1 .. +2.7) flanked by grassy embankments
    const latOffsets = [
      -125, -78, -42, -18, -11.2, -8.1, -5.4, -2.7, -2.05, 2.05, 2.7, 5.8, 18, 42, 78, 125,
    ];
    const cols = latOffsets.length;

    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const fieldTintA = new THREE.Color(0xdce6cc);
    const fieldTintB = new THREE.Color(0xebe3c8);
    const grassEmbankment = new THREE.Color(0x7ca64e);
    const distantHill = new THREE.Color(0x95b87b);
    const valleyDirt = new THREE.Color(0x9c8260);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < samples; i++) {
      const s = Math.min(sEnd, sStart + i * step);
      const f = this.spline.sampleAt(s);

      let valleyDip = 0;
      if (bridge && s > bridge.startS - 20 && s < bridge.endS + 20) {
        const mid = (bridge.startS + bridge.endS) * 0.5;
        const halfW = (bridge.endS - bridge.startS) * 0.5 + 20;
        const t = Math.max(0, 1 - Math.abs(s - mid) / halfW);
        valleyDip = Math.sin(t * Math.PI * 0.5) * 14.8;
      }

      const nearStation =
        Math.abs((((s - 1800) % 2000) + 2000) % 2000) < 130 ||
        Math.abs(((((s - 1800) % 2000) + 2000) % 2000) - 2000) < 130;

      for (let j = 0; j < cols; j++) {
        const ox = latOffsets[j];
        const px = f.position.x + f.right.x * ox;
        const pz = f.position.z + f.right.z * ox;

        let py = f.position.y - 0.52;
        if (ox >= -8.2 && ox <= 2.75) {
          py = f.position.y - 0.48 - valleyDip;
        } else if (ox >= -11.4 && ox <= 6.0) {
          py = f.position.y - 0.65 - valleyDip;
        } else {
          const hillWave =
            Math.sin(s * 0.012 + ox * 0.04) * 2.8 +
            Math.cos(s * 0.021 - ox * 0.03) * 1.8;
          const outerHill = Math.max(0, (Math.abs(ox) - 36) * 0.18);
          py = f.position.y - 0.78 + hillWave * 0.7 + outerHill - valleyDip;

          if (nearStation && ox > 0 && ox < 26) {
            py = f.position.y - 0.48;
          }
        }

        positions.push(px, py, pz);
        uvs.push((ox + 125) * 0.0085 + Math.sin(s * 0.01) * 0.06, s * 0.0085);

        if (valleyDip > 3.5) {
          tmpCol.copy(valleyDirt);
        } else if (ox >= -11.4 && ox <= 6.0) {
          tmpCol.copy(grassEmbankment);
        } else if (Math.abs(ox) >= 75) {
          tmpCol.copy(distantHill);
        } else {
          const blend = 0.5 + 0.5 * Math.sin(s * 0.015 + ox * 0.07);
          tmpCol.lerpColors(fieldTintA, fieldTintB, blend);
        }
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    for (let i = 0; i < samples - 1; i++) {
      for (let j = 0; j < cols - 1; j++) {
        const a = i * cols + j;
        const b = a + 1;
        const c = (i + 1) * cols + j;
        const d = c + 1;
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    disposableGeos.push(geo);

    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  private buildChunkBridge(
    bStart: number,
    bEnd: number,
    group: THREE.Group,
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const spanStep = 10;
    const bridgeCenterOx = ADJACENT_TRACK_OFFSET * 0.5; // -2.7 m centered over both tracks
    const bridgeWidth = 10.6;
    const deckGeo = new THREE.BoxGeometry(bridgeWidth, 0.72, spanStep + 0.35);
    const sideChordGeo = new THREE.BoxGeometry(0.24, 0.28, spanStep + 0.2);
    const vertPostGeo = new THREE.BoxGeometry(0.22, 4.6, 0.22);
    const diagGeo = new THREE.BoxGeometry(0.18, 6.2, 0.18);
    const topStrutGeo = new THREE.BoxGeometry(bridgeWidth, 0.22, 0.24);
    const pierGeo = new THREE.BoxGeometry(8.8, 16, 1.9);
    disposableGeos.push(deckGeo, sideChordGeo, vertPostGeo, diagGeo, topStrutGeo, pierGeo);

    for (let s = bStart; s < bEnd; s += spanStep) {
      const midS = Math.min(bEnd, s + spanStep * 0.5);
      const f = this.spline.sampleAt(midS);
      const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
      const q = new THREE.Quaternion().setFromRotationMatrix(basis);

      const deck = new THREE.Mesh(deckGeo, this.bridgeConcreteMat);
      deck.position
        .copy(f.position)
        .addScaledVector(f.right, bridgeCenterOx)
        .addScaledVector(f.up, -0.82);
      deck.quaternion.copy(q);
      deck.receiveShadow = true;
      group.add(deck);

      for (const side of [bridgeCenterOx - 5.15, bridgeCenterOx + 5.15]) {
        const topChord = new THREE.Mesh(sideChordGeo, this.bridgeSteelMat);
        topChord.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 4.35);
        topChord.quaternion.copy(q);
        group.add(topChord);

        const post = new THREE.Mesh(vertPostGeo, this.bridgeSteelMat);
        post.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 2.05);
        post.quaternion.copy(q);
        group.add(post);

        const diag = new THREE.Mesh(diagGeo, this.bridgeSteelMat);
        diag.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 2.05);
        diag.quaternion.copy(q);
        diag.rotateX(0.68);
        group.add(diag);
      }

      const topStrut = new THREE.Mesh(topStrutGeo, this.bridgeSteelMat);
      topStrut.position
        .copy(f.position)
        .addScaledVector(f.right, bridgeCenterOx)
        .addScaledVector(f.up, 4.35);
      topStrut.quaternion.copy(q);
      group.add(topStrut);
    }

    for (let s = bStart + 18; s <= bEnd - 15; s += 30) {
      const f = this.spline.sampleAt(s);
      const pier = new THREE.Mesh(pierGeo, this.bridgeConcreteMat);
      pier.position.set(
        f.position.x + f.right.x * bridgeCenterOx,
        f.position.y - 8.6,
        f.position.z + f.right.z * bridgeCenterOx
      );
      pier.rotation.y = Math.atan2(f.tangent.x, f.tangent.z);
      group.add(pier);
    }

    const mid = this.spline.sampleAt((bStart + bEnd) * 0.5);
    const riverGeo = new THREE.PlaneGeometry(240, bEnd - bStart + 50);
    riverGeo.rotateX(-Math.PI / 2);
    disposableGeos.push(riverGeo);
    const river = new THREE.Mesh(riverGeo, this.riverMat);
    river.position.set(mid.position.x, mid.position.y - 12.2, mid.position.z);
    river.rotation.y = Math.atan2(mid.tangent.x, mid.tangent.z);
    group.add(river);
  }

  private buildLevelCrossing(
    crossS: number,
    group: THREE.Group,
    crossings: CrossingHandle[],
    disposableGeos: THREE.BufferGeometry[],
    disposableMats: THREE.Material[]
  ): void {
    const f = this.spline.sampleAt(crossS);
    const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
    const lcGroup = new THREE.Group();
    lcGroup.position.copy(f.position);
    lcGroup.quaternion.setFromRotationMatrix(basis);

    const roadGeo = new THREE.BoxGeometry(66, 0.14, 6.4);
    disposableGeos.push(roadGeo);
    const road = new THREE.Mesh(roadGeo, this.roadMat);
    road.position.set(-2.7, -0.06, 0);
    road.receiveShadow = true;
    lcGroup.add(road);

    const postGeo = new THREE.BoxGeometry(0.24, 1.4, 0.24);
    const boomGeo = new THREE.BoxGeometry(0.12, 5.2, 0.12);
    disposableGeos.push(postGeo, boomGeo);

    const makeBarrier = (bx: number, bz: number): THREE.Group => {
      const post = new THREE.Mesh(postGeo, this.darkMetalMat);
      post.position.set(bx, 0.55, bz);
      lcGroup.add(post);

      const pivot = new THREE.Group();
      pivot.position.set(bx, 1.15, bz);
      const boom = new THREE.Mesh(boomGeo, this.barrierYellowMat);
      boom.position.set(0, 2.55, 0);
      pivot.add(boom);
      pivot.rotation.x = 0.12;
      lcGroup.add(pivot);
      return pivot;
    };

    const rightBoom = makeBarrier(-8.8, -3.4);
    const leftBoom = makeBarrier(3.4, 3.4);

    // Gatekeeper cabin
    const cabinGeo = new THREE.BoxGeometry(2.8, 2.6, 2.8);
    const roofGeo = new THREE.ConeGeometry(2.4, 1.0, 4);
    roofGeo.rotateY(Math.PI / 4);
    disposableGeos.push(cabinGeo, roofGeo);

    const cabin = new THREE.Mesh(cabinGeo, this.houseWallMat);
    cabin.position.set(7.2, 1.0, -5.8);
    cabin.castShadow = true;
    const roof = new THREE.Mesh(roofGeo, this.houseRoofMat);
    roof.position.set(7.2, 2.75, -5.8);
    lcGroup.add(cabin, roof);

    // Waiting Indian Vehicles behind the Phatak barriers!
    const autoYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.45 });
    const autoGreenMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.5 });
    const truckCabMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.45 });
    const truckBedMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.75 });
    const carMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35 });
    disposableMats.push(autoYellowMat, autoGreenMat, truckCabMat, truckBedMat, carMat);

    const autoBodyGeo = new THREE.BoxGeometry(1.9, 0.85, 1.25);
    const autoTopGeo = new THREE.BoxGeometry(1.65, 0.75, 1.2);
    const truckCabGeo = new THREE.BoxGeometry(2.1, 2.1, 2.2);
    const truckCargoGeo = new THREE.BoxGeometry(4.4, 2.3, 2.3);
    const carBodyGeo = new THREE.BoxGeometry(3.8, 0.78, 1.75);
    const carCabinGeo = new THREE.BoxGeometry(2.1, 0.65, 1.6);
    disposableGeos.push(autoBodyGeo, autoTopGeo, truckCabGeo, truckCargoGeo, carBodyGeo, carCabinGeo);

    // Auto-Rickshaw waiting on +X side facing tracks
    const auto = new THREE.Group();
    const aBase = new THREE.Mesh(autoBodyGeo, autoGreenMat);
    aBase.position.y = 0.55;
    const aTop = new THREE.Mesh(autoTopGeo, autoYellowMat);
    aTop.position.set(0.1, 1.32, 0);
    auto.add(aBase, aTop);
    auto.position.set(6.4, 0, 1.4);
    lcGroup.add(auto);

    // Indian Cargo Truck waiting behind Auto-Rickshaw
    const truck = new THREE.Group();
    const tCab = new THREE.Mesh(truckCabGeo, truckCabMat);
    tCab.position.set(-1.1, 1.15, 0);
    const tCargo = new THREE.Mesh(truckCargoGeo, truckBedMat);
    tCargo.position.set(2.2, 1.28, 0);
    truck.add(tCab, tCargo);
    truck.position.set(12.2, 0, 1.5);
    lcGroup.add(truck);

    // Sedan Car waiting on -X side facing tracks
    const car = new THREE.Group();
    const cBody = new THREE.Mesh(carBodyGeo, carMat);
    cBody.position.y = 0.52;
    const cCab = new THREE.Mesh(carCabinGeo, carMat);
    cCab.position.set(-0.2, 1.18, 0);
    car.add(cBody, cCab);
    car.position.set(-12.6, 0, -1.5);
    lcGroup.add(car);

    group.add(lcGroup);
    crossings.push({ crossS, rightBoom, leftBoom, angle: 0.12 });
  }

  private createSignalAt(
    sigS: number,
    kind: 'block' | 'approach' | 'starter',
    group: THREE.Group,
    signals: SignalHandle[],
    disposableGeos: THREE.BufferGeometry[],
    disposableMats: THREE.Material[]
  ): void {
    const f = this.spline.sampleAt(sigS);
    const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
    const sigGroup = new THREE.Group();
    sigGroup.position
      .copy(f.position)
      .addScaledVector(f.right, -2.55)
      .addScaledVector(f.up, -0.2);
    sigGroup.quaternion.setFromRotationMatrix(basis);

    const mastGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.9, 8);
    const headGeo = new THREE.BoxGeometry(0.48, 1.38, 0.34);
    const lensGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.08, 12);
    lensGeo.rotateX(Math.PI / 2);
    disposableGeos.push(mastGeo, headGeo, lensGeo);

    const mast = new THREE.Mesh(mastGeo, this.signalPostMat);
    mast.position.y = 2.45;
    const head = new THREE.Mesh(headGeo, this.darkMetalMat);
    head.position.set(0, 4.4, 0);
    sigGroup.add(mast, head);

    const greenMesh = new THREE.Mesh(lensGeo, this.darkMetalMat);
    greenMesh.position.set(0, 4.82, -0.17);
    const yellowMesh = new THREE.Mesh(lensGeo, this.darkMetalMat);
    yellowMesh.position.set(0, 4.4, -0.17);
    const redMesh = new THREE.Mesh(lensGeo, this.darkMetalMat);
    redMesh.position.set(0, 3.98, -0.17);

    const haloMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0x22ff66,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposableMats.push(haloMat);
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0, 4.82, -0.28);
    halo.scale.set(1.6, 1.6, 1);

    sigGroup.add(greenMesh, yellowMesh, redMesh, halo);
    group.add(sigGroup);

    const blockIdx = Math.floor(sigS / STATION_INTERVAL_M);
    signals.push({
      s: sigS,
      blockIdx,
      kind,
      greenMesh,
      yellowMesh,
      redMesh,
      halo,
      haloMat,
    });
  }

  private buildChunkProps(
    chunkIndex: number,
    sStart: number,
    sEnd: number,
    bridge: { startS: number; endS: number } | null,
    crossingS: number | null,
    group: THREE.Group,
    signals: SignalHandle[],
    disposableGeos: THREE.BufferGeometry[],
    disposableMats: THREE.Material[],
    disposableTexs: THREE.Texture[]
  ): void {
    let seed = (chunkIndex + 1) * 7919;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();

    // 1. Neem/Banyan & Palm Trees
    const neemPlacements: { pos: THREE.Vector3; scale: number; rot: number; tint: number }[] = [];
    const palmPlacements: { pos: THREE.Vector3; scale: number; rot: number }[] = [];

    for (let s = sStart + 8; s < sEnd; s += 10) {
      if (bridge && s > bridge.startS - 24 && s < bridge.endS + 24) continue;
      if (crossingS !== null && Math.abs(s - crossingS) < 18) continue;

      const blockLocal = (((s - 1800) % 2000) + 2000) % 2000;
      const nearStation = blockLocal < 135 || blockLocal > 2000 - 135;

      for (const side of [-1, 1]) {
        if (rand() < 0.25) continue;
        if (nearStation && side > 0) continue;

        const latDist = side < 0 ? 15 + rand() * 42 : 11 + rand() * 44;
        const f = this.spline.sampleAt(s);
        const ox = side * latDist;
        const hillWave =
          Math.sin(s * 0.012 + ox * 0.04) * 2.8 +
          Math.cos(s * 0.021 - ox * 0.03) * 1.8;
        const outerHill = Math.max(0, (Math.abs(ox) - 36) * 0.18);
        const y = f.position.y - 0.78 + hillWave * 0.7 + outerHill;

        const pos = new THREE.Vector3(
          f.position.x + f.right.x * ox,
          y,
          f.position.z + f.right.z * ox
        );

        if (rand() < 0.24) {
          palmPlacements.push({ pos, scale: 0.8 + rand() * 0.5, rot: rand() * Math.PI * 2 });
        } else {
          neemPlacements.push({
            pos,
            scale: 0.78 + rand() * 0.85,
            rot: rand() * Math.PI * 2,
            tint: 0.85 + rand() * 0.35,
          });
        }
      }
    }

    if (neemPlacements.length > 0) {
      const trunks = new THREE.InstancedMesh(this.neemTrunkGeo, this.trunkMat, neemPlacements.length);
      const crowns = new THREE.InstancedMesh(this.neemCrownGeo, this.neemFoliageMat, neemPlacements.length);
      crowns.castShadow = true;
      for (let i = 0; i < neemPlacements.length; i++) {
        const p = neemPlacements[i];
        dummy.position.copy(p.pos);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        crowns.setMatrixAt(i, dummy.matrix);
        colorTmp.setRGB(0.29 * p.tint, 0.52 * p.tint, 0.19 * p.tint);
        crowns.setColorAt(i, colorTmp);
      }
      trunks.instanceMatrix.needsUpdate = true;
      crowns.instanceMatrix.needsUpdate = true;
      if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
      group.add(trunks, crowns);
    }

    if (palmPlacements.length > 0) {
      const pTrunks = new THREE.InstancedMesh(this.palmTrunkGeo, this.trunkMat, palmPlacements.length);
      const pCrowns = new THREE.InstancedMesh(this.palmCrownGeo, this.palmFoliageMat, palmPlacements.length);
      for (let i = 0; i < palmPlacements.length; i++) {
        const p = palmPlacements[i];
        dummy.position.copy(p.pos);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        pTrunks.setMatrixAt(i, dummy.matrix);
        pCrowns.setMatrixAt(i, dummy.matrix);
      }
      pTrunks.instanceMatrix.needsUpdate = true;
      pCrowns.instanceMatrix.needsUpdate = true;
      group.add(pTrunks, pCrowns);
    }

    // 2. Concrete Trackside Poles outside double-track corridor every 50 m
    const poleS: number[] = [];
    for (let s = sStart + 25; s < sEnd; s += 50) {
      if (bridge && s > bridge.startS - 5 && s < bridge.endS + 5) continue;
      poleS.push(s);
    }
    if (poleS.length > 0) {
      const poles = new THREE.InstancedMesh(this.poleGeo, this.poleMat, poleS.length);
      const basis = new THREE.Matrix4();
      for (let i = 0; i < poleS.length; i++) {
        const f = this.spline.sampleAt(poleS[i]);
        basis.makeBasis(f.right, f.up, f.tangent);
        dummy.position.copy(f.position).addScaledVector(f.right, -8.9).addScaledVector(f.up, 1.8);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
      }
      poles.instanceMatrix.needsUpdate = true;
      group.add(poles);
    }

    // 3. Rural Indian Village Cottages
    const houseWallGeo = new THREE.BoxGeometry(5.5, 3.2, 4.4);
    const houseRoofGeo = new THREE.ConeGeometry(4.4, 1.6, 4);
    houseRoofGeo.rotateY(Math.PI / 4);
    disposableGeos.push(houseWallGeo, houseRoofGeo);

    for (let h = 0; h < 2; h++) {
      const hs = sStart + 45 + h * 115 + rand() * 30;
      if (bridge && hs > bridge.startS - 30 && hs < bridge.endS + 30) continue;
      const blockLocal = (((hs - 1800) % 2000) + 2000) % 2000;
      if (blockLocal < 145 || blockLocal > 2000 - 145) continue;

      const f = this.spline.sampleAt(hs);
      const ox = (h % 2 === 0 ? -1 : 1) * (28 + rand() * 20);
      const hy = f.position.y - 0.6;
      const house = new THREE.Mesh(houseWallGeo, this.houseWallMat);
      house.position.set(f.position.x + f.right.x * ox, hy + 1.4, f.position.z + f.right.z * ox);
      house.rotation.y = rand() * Math.PI;
      house.castShadow = true;

      const roof = new THREE.Mesh(houseRoofGeo, this.houseRoofMat);
      roof.position.set(house.position.x, hy + 3.8, house.position.z);
      roof.rotation.y = house.rotation.y + Math.PI / 4;
      group.add(house, roof);
    }

    // 4. Active 3-Aspect Signals (block at +620, approach at +1440, station starter at +1855)
    const blockIdx = Math.floor(sStart / STATION_INTERVAL_M);
    const candidateSignals: Array<{ s: number; kind: 'block' | 'approach' | 'starter' }> = [
      { s: blockIdx * STATION_INTERVAL_M + 620, kind: 'block' },
      { s: blockIdx * STATION_INTERVAL_M + 1440, kind: 'approach' },
      { s: blockIdx * STATION_INTERVAL_M + 1855, kind: 'starter' },
    ];
    for (const cs of candidateSignals) {
      if (cs.s >= sStart && cs.s < sEnd) {
        this.createSignalAt(cs.s, cs.kind, group, signals, disposableGeos, disposableMats);
      }
    }

    // 5. Curve Speed Limit Caution Boards placed before restricted curves
    const checkStep = 65;
    for (let s = sStart + 30; s < sEnd; s += checkStep) {
      const fAhead = this.spline.sampleAt(s + 90);
      const fHere = this.spline.sampleAt(s);
      const limAhead = curvatureToSpeedLimitKmh(Math.abs(fAhead.curvature));
      const limHere = curvatureToSpeedLimitKmh(Math.abs(fHere.curvature));

      if (limAhead < 115 && limHere >= 115) {
        const tex = createSpeedBoardTexture(limAhead);
        const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55 });
        const postGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6);
        const boardGeo = new THREE.BoxGeometry(0.9, 0.9, 0.08);
        disposableTexs.push(tex);
        disposableMats.push(boardMat);
        disposableGeos.push(postGeo, boardGeo);

        const basis = new THREE.Matrix4().makeBasis(fHere.right, fHere.up, fHere.tangent);
        const signGroup = new THREE.Group();
        signGroup.position
          .copy(fHere.position)
          .addScaledVector(fHere.right, -2.65)
          .addScaledVector(fHere.up, -0.2);
        signGroup.quaternion.setFromRotationMatrix(basis);

        const post = new THREE.Mesh(postGeo, this.signalPostMat);
        post.position.y = 1.1;
        const board = new THREE.Mesh(boardGeo, [
          this.poleMat,
          this.poleMat,
          this.poleMat,
          this.poleMat,
          boardMat,
          boardMat,
        ]);
        board.position.y = 2.1;
        signGroup.add(post, board);
        group.add(signGroup);
      }
    }

    // 6. Yellow-and-Black Kilometer Stones every 200 m (outer edge)
    const firstKm = Math.ceil((sStart + 10) / 200) * 200;
    const postGeo = new THREE.BoxGeometry(0.14, 0.85, 0.14);
    const signGeo = new THREE.BoxGeometry(0.44, 0.44, 0.08);
    disposableGeos.push(postGeo, signGeo);

    for (let ks = firstKm; ks < sEnd; ks += 200) {
      if (ks <= 0) continue;
      if (bridge && ks > bridge.startS - 5 && ks < bridge.endS + 5) continue;

      const f = this.spline.sampleAt(ks);
      const kmLabel = (ks / 1000).toFixed(1);
      const tex = createKmPostTexture(kmLabel);
      const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65 });
      disposableTexs.push(tex);
      disposableMats.push(faceMat);

      const postGroup = new THREE.Group();
      const post = new THREE.Mesh(postGeo, this.poleMat);
      post.position.y = 0.2;
      const sign = new THREE.Mesh(signGeo, [
        this.poleMat,
        this.poleMat,
        this.poleMat,
        this.poleMat,
        faceMat,
        faceMat,
      ]);
      sign.position.y = 0.72;
      postGroup.add(post, sign);

      const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
      postGroup.quaternion.setFromRotationMatrix(basis);
      postGroup.position
        .copy(f.position)
        .addScaledVector(f.right, -8.5)
        .addScaledVector(f.up, -0.35);

      group.add(postGroup);
    }
  }

  private updateSignalAspects(
    activeStationIndex: number,
    stationCleared: boolean
  ): void {
    const isNightOrRain = this.weather === 'night' || this.weather === 'rain';
    const haloBaseOpacity = this.weather === 'night' ? 0.92 : isNightOrRain ? 0.65 : 0.35;

    for (const chunk of this.chunks.values()) {
      for (const sig of chunk.signals) {
        let aspect: 'green' | 'yellow' | 'red' = 'green';
        if (sig.kind === 'approach') {
          aspect = sig.blockIdx < activeStationIndex ? 'green' : 'yellow';
        } else if (sig.kind === 'starter') {
          const cleared =
            sig.blockIdx < activeStationIndex ||
            (sig.blockIdx === activeStationIndex && stationCleared);
          aspect = cleared ? 'green' : 'red';
        }

        sig.greenMesh.material = aspect === 'green' ? this.greenLampMat : this.darkMetalMat;
        sig.yellowMesh.material = aspect === 'yellow' ? this.yellowLampMat : this.darkMetalMat;
        sig.redMesh.material = aspect === 'red' ? this.redLampMat : this.darkMetalMat;

        const y = aspect === 'green' ? 4.82 : aspect === 'yellow' ? 4.4 : 3.98;
        sig.halo.position.y = y;
        sig.haloMat.color.setHex(
          aspect === 'green' ? 0x22ff66 : aspect === 'yellow' ? 0xffd60a : 0xff3b30
        );
        sig.haloMat.opacity = haloBaseOpacity;
        sig.halo.scale.setScalar(this.weather === 'night' ? 2.2 : 1.45);
      }
    }
  }

  private updateCrossings(trainS: number, dt: number): void {
    for (const chunk of this.chunks.values()) {
      for (const cr of chunk.crossings) {
        const shouldClose = trainS > cr.crossS - 270 && trainS < cr.crossS + 175;
        const targetAngle = shouldClose ? Math.PI * 0.48 : 0.12;
        cr.angle += (targetAngle - cr.angle) * Math.min(1, dt * 3.8);
        cr.rightBoom.rotation.x = cr.angle;
        cr.leftBoom.rotation.x = -cr.angle;
      }
    }
  }

  private updateRain(cameraPos: THREE.Vector3, dt: number): void {
    if (!this.rainLines.visible) return;

    this.rainLines.position.set(cameraPos.x, cameraPos.y - 8, cameraPos.z);

    const dropY = 26 * dt;
    const windX = 3.2 * dt;
    for (let i = 0; i < RAIN_COUNT; i++) {
      const idx = i * 6;
      this.rainPositions[idx] -= windX;
      this.rainPositions[idx + 1] -= dropY;
      this.rainPositions[idx + 3] -= windX;
      this.rainPositions[idx + 4] -= dropY;

      if (this.rainPositions[idx + 1] < -4) {
        const nx = (Math.random() - 0.5) * 56;
        const ny = 18 + Math.random() * 8;
        const nz = (Math.random() - 0.5) * 56;
        this.rainPositions[idx] = nx;
        this.rainPositions[idx + 1] = ny;
        this.rainPositions[idx + 2] = nz;
        this.rainPositions[idx + 3] = nx - 0.14;
        this.rainPositions[idx + 4] = ny - 1.25;
        this.rainPositions[idx + 5] = nz - 0.14;
      }
    }
    this.rainLines.geometry.attributes.position.needsUpdate = true;
  }

  public update(
    cameraPos: THREE.Vector3,
    trainPos: THREE.Vector3,
    trainS: number,
    activeStationIndex: number,
    stationCleared: boolean,
    dt: number
  ): void {
    this.updateStreaming(trainS);
    this.updateSignalAspects(activeStationIndex, stationCleared);
    this.updateCrossings(trainS, dt);
    this.updateRain(cameraPos, dt);

    this.skyDome.position.copy(cameraPos);
    this.starPoints.position.copy(cameraPos);
    this.sunSprite.position.copy(cameraPos).addScaledVector(this.sunDir, 250);

    this.sunLight.position.set(
      trainPos.x + this.sunDir.x * 55,
      trainPos.y + this.sunDir.y * 75,
      trainPos.z + this.sunDir.z * 55
    );
    this.sunLight.target.position.copy(trainPos);
    this.sunLight.target.updateMatrixWorld();
  }
}
