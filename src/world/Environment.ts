import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HALF_GAUGE, TrackSpline } from './TrackSpline';
import {
  createBallastTexture,
  createConcreteTexture,
  createKmPostTexture,
  createTerrainTexture,
} from './ProceduralTextures';

const CHUNK_LEN = 250;

interface StreamedChunk {
  index: number;
  group: THREE.Group;
  disposableGeos: THREE.BufferGeometry[];
  disposableMats: THREE.Material[];
  disposableTexs: THREE.Texture[];
}

/**
 * Endless chunk-streamed railway world optimized for 60 FPS on Android:
 * - Warm golden-hour/daylight sky dome with visible glowing sun & horizon FogExp2
 * - Streams 250m track & countryside chunks ahead and disposes old chunks behind
 * - Vibrant Indian countryside patchwork fields, rolling hills, banyan/neem & palm trees
 * - Steel-truss river bridges, 3-aspect Indian railway signals, level crossings (phatak),
 *   concrete poles, village cottages, and yellow/black kilometer stones
 */
export class Environment {
  public readonly worldGroup = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private readonly sunSprite: THREE.Sprite;
  private readonly sunDir = new THREE.Vector3(0.55, 0.42, 0.72).normalize();

  private readonly chunks = new Map<number, StreamedChunk>();
  private readonly spline: TrackSpline;

  // Shared materials & prototype geometries reused across all streamed chunks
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
    this.spline = spline;

    // Warm golden-hour atmospheric horizon matched to FogExp2 & camera.far = 300
    const fogColor = new THREE.Color(0xe8d4b4);
    scene.background = fogColor;
    scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0056);

    this.skyDome = this.createSkyDome();
    scene.add(this.skyDome);

    this.sunSprite = this.createSunGlowSprite();
    scene.add(this.sunSprite);

    // Brighter daylight/golden-hour lighting so colors pop cleanly
    const hemi = new THREE.HemisphereLight(0xbbe2ff, 0x6c8744, 1.25);
    scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xffe9c2, 2.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 140;
    const d = 42;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Shared procedural textures & materials
    const ballastTex = createBallastTexture();
    const concreteTex = createConcreteTexture();
    const terrainTex = createTerrainTexture();
    terrainTex.repeat.set(3, 5);

    this.railMat = new THREE.MeshStandardMaterial({
      color: 0x767c82,
      metalness: 0.86,
      roughness: 0.26,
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
      roughness: 0.92,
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
    this.greenLampMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    this.yellowLampMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    this.redLampMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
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

    // Prototype geometries
    this.sleeperGeo = new THREE.BoxGeometry(2.74, 0.16, 0.24);
    const clipLeft = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipLeft.translate(-HALF_GAUGE, 0.09, 0);
    const clipRight = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipRight.translate(HALF_GAUGE, 0.09, 0);
    this.combinedClipGeo = mergeGeometries([clipLeft, clipRight]);

    // Multi-clustered Banyan/Neem tree prototype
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

    // Slender Palm / Coconut tree prototype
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
    this.updateStreaming(190);
  }

  private createSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(285, 28, 18);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    const zenith = new THREE.Color(0x3b82c4);
    const midSky = new THREE.Color(0x8ec5e8);
    const horizon = new THREE.Color(0xf2d7ae);
    const groundFade = new THREE.Color(0xe5cfa9);
    const tmp = new THREE.Color();
    const sunCol = new THREE.Color(0xffdfa3);
    const dir = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      dir.set(pos.getX(i), pos.getY(i), pos.getZ(i)).normalize();
      const yNorm = dir.y;
      if (yNorm >= 0.32) {
        tmp.lerpColors(midSky, zenith, Math.min(1, (yNorm - 0.32) / 0.68));
      } else if (yNorm >= 0) {
        tmp.lerpColors(horizon, midSky, yNorm / 0.32);
      } else {
        tmp.lerpColors(horizon, groundFade, Math.min(1, -yNorm / 0.25));
      }

      // Warm golden solar scatter around sun direction
      const sunDot = Math.max(0, dir.dot(this.sunDir));
      tmp.lerp(sunCol, Math.pow(sunDot, 5) * 0.65);

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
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
    sprite.scale.set(48, 48, 1);
    sprite.renderOrder = -9;
    return sprite;
  }

  public reset(): void {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.updateStreaming(190);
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
    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];
    const disposableTexs: THREE.Texture[] = [];

    const bridge = TrackSpline.getBridgeSpanInRange(sStart, sEnd);
    const crossingS = TrackSpline.getLevelCrossingInRange(sStart, sEnd);

    // 1. Track Ballast, Metallic Rails, and Instanced Concrete Sleepers
    this.buildChunkTrack(sStart, sEnd, group, disposableGeos);

    // 2. Countryside Terrain Corridor & Distant Low-Poly Hills
    this.buildChunkTerrain(sStart, sEnd, bridge, group, disposableGeos);

    // 3. Steel Truss River Bridge (when chunk intersects a bridge span)
    if (bridge) {
      const bStart = Math.max(sStart, bridge.startS);
      const bEnd = Math.min(sEnd, bridge.endS);
      if (bEnd - bStart > 10) {
        this.buildChunkBridge(bStart, bEnd, group, disposableGeos);
      }
    }

    // 4. Rural Level Crossing ("Phatak") + Village Cottages
    if (crossingS !== null) {
      this.buildLevelCrossing(crossingS, group, disposableGeos);
    }

    // 5. Instanced Trees (Neem/Banyan + Palms), Concrete Poles, Signals, Km Stones
    this.buildChunkProps(chunkIndex, sStart, sEnd, bridge, crossingS, group, disposableGeos, disposableMats, disposableTexs);

    return { index: chunkIndex, group, disposableGeos, disposableMats, disposableTexs };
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

    for (let i = 0; i < samples; i++) {
      const s = Math.min(sEnd, sStart + (i / (samples - 1)) * (sEnd - sStart));
      const f = this.spline.sampleAt(s);

      for (let p = 0; p < bProfile.length; p++) {
        const px = f.position.x + f.right.x * bProfile[p].x + f.up.x * bProfile[p].y;
        const py = f.position.y + f.right.y * bProfile[p].x + f.up.y * bProfile[p].y;
        const pz = f.position.z + f.right.z * bProfile[p].x + f.up.z * bProfile[p].y;
        ballastPositions.push(px, py, pz);
        ballastNormals.push(f.up.x, f.up.y, f.up.z);
        ballastUvs.push(p / (bProfile.length - 1), s * 0.28);
      }

      for (const sideOffset of [-HALF_GAUGE, HALF_GAUGE]) {
        for (let p = 0; p < rProfile.length; p++) {
          const ox = sideOffset + rProfile[p].x;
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
      const b0 = i * 4;
      const b1 = (i + 1) * 4;
      for (let q = 0; q < 3; q++) {
        ballastIndices.push(b0 + q, b1 + q, b0 + q + 1);
        ballastIndices.push(b0 + q + 1, b1 + q, b1 + q + 1);
      }

      for (let side = 0; side < 2; side++) {
        const r0 = i * 12 + side * 6;
        const r1 = (i + 1) * 12 + side * 6;
        for (let q = 0; q < 5; q++) {
          railIndices.push(r0 + q, r1 + q, r0 + q + 1);
          railIndices.push(r0 + q + 1, r1 + q, r1 + q + 1);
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

    // Instanced concrete sleepers every 0.65 m
    const spacing = 0.65;
    const sPositions: number[] = [];
    for (let s = sStart + spacing * 0.5; s < sEnd; s += spacing) {
      sPositions.push(s);
    }

    const sleeperInst = new THREE.InstancedMesh(this.sleeperGeo, this.sleeperMat, sPositions.length);
    sleeperInst.receiveShadow = true;
    const clipInst = new THREE.InstancedMesh(this.combinedClipGeo, this.clipMat, sPositions.length);

    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();
    for (let i = 0; i < sPositions.length; i++) {
      const f = this.spline.sampleAt(sPositions[i]);
      basis.makeBasis(f.right, f.up, f.tangent);
      dummy.position.copy(f.position).addScaledVector(f.up, -0.23);
      dummy.quaternion.setFromRotationMatrix(basis);
      dummy.updateMatrix();
      sleeperInst.setMatrixAt(i, dummy.matrix);
      clipInst.setMatrixAt(i, dummy.matrix);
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
    const latOffsets = [-115, -72, -38, -16, -5.2, -2.1, 2.1, 5.2, 16, 38, 72, 115];
    const cols = latOffsets.length;

    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const brightMeadow = new THREE.Color(0xc2d8a4);
    const warmHarvest = new THREE.Color(0xe6d9a2);
    const vergeGrass = new THREE.Color(0x9fb872);
    const distantHill = new THREE.Color(0x88ab6e);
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

      const nearStation = Math.abs(((s - 1800) % 2000 + 2000) % 2000) < 130 ||
        Math.abs((((s - 1800) % 2000 + 2000) % 2000) - 2000) < 130;

      for (let j = 0; j < cols; j++) {
        const ox = latOffsets[j];
        const px = f.position.x + f.right.x * ox;
        const pz = f.position.z + f.right.z * ox;

        let py = f.position.y - 0.52;
        if (Math.abs(ox) <= 2.3) {
          py = f.position.y - 0.52 - valleyDip;
        } else if (Math.abs(ox) <= 5.5) {
          py = f.position.y - 0.68 - valleyDip;
        } else {
          const hillWave =
            Math.sin(s * 0.012 + ox * 0.04) * 2.8 +
            Math.cos(s * 0.021 - ox * 0.03) * 1.8;
          const outerHill = Math.max(0, (Math.abs(ox) - 34) * 0.18);
          py = f.position.y - 0.78 + hillWave * 0.7 + outerHill - valleyDip;

          if (nearStation && ox > 0 && ox < 26) {
            py = f.position.y - 0.48;
          }
        }

        positions.push(px, py, pz);
        uvs.push((ox + 120) * 0.015, s * 0.018);

        if (valleyDip > 3.5) {
          tmpCol.copy(valleyDirt);
        } else if (Math.abs(ox) <= 6) {
          tmpCol.copy(vergeGrass);
        } else if (Math.abs(ox) >= 70) {
          tmpCol.copy(distantHill);
        } else {
          const blend = 0.5 + 0.5 * Math.sin(s * 0.015 + ox * 0.09);
          tmpCol.lerpColors(brightMeadow, warmHarvest, blend);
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
    const deckGeo = new THREE.BoxGeometry(5.2, 0.72, spanStep + 0.35);
    const sideChordGeo = new THREE.BoxGeometry(0.24, 0.28, spanStep + 0.2);
    const vertPostGeo = new THREE.BoxGeometry(0.22, 4.6, 0.22);
    const diagGeo = new THREE.BoxGeometry(0.18, 6.2, 0.18);
    const topStrutGeo = new THREE.BoxGeometry(5.1, 0.22, 0.24);
    const pierGeo = new THREE.BoxGeometry(3.5, 16, 1.9);
    disposableGeos.push(deckGeo, sideChordGeo, vertPostGeo, diagGeo, topStrutGeo, pierGeo);

    for (let s = bStart; s < bEnd; s += spanStep) {
      const midS = Math.min(bEnd, s + spanStep * 0.5);
      const f = this.spline.sampleAt(midS);
      const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
      const q = new THREE.Quaternion().setFromRotationMatrix(basis);

      const deck = new THREE.Mesh(deckGeo, this.bridgeConcreteMat);
      deck.position.copy(f.position).addScaledVector(f.up, -0.82);
      deck.quaternion.copy(q);
      deck.receiveShadow = true;
      group.add(deck);

      // Steel Warren/Pratt Truss Cage on both sides + top cross bracing
      for (const side of [-2.48, 2.48]) {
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
      topStrut.position.copy(f.position).addScaledVector(f.up, 4.35);
      topStrut.quaternion.copy(q);
      group.add(topStrut);
    }

    for (let s = bStart + 18; s <= bEnd - 15; s += 30) {
      const f = this.spline.sampleAt(s);
      const pier = new THREE.Mesh(pierGeo, this.bridgeConcreteMat);
      pier.position.set(f.position.x, f.position.y - 8.6, f.position.z);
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
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const f = this.spline.sampleAt(crossS);
    const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
    const lcGroup = new THREE.Group();
    lcGroup.position.copy(f.position);
    lcGroup.quaternion.setFromRotationMatrix(basis);

    // Asphalt road crossing perpendicular to track
    const roadGeo = new THREE.BoxGeometry(58, 0.14, 6.2);
    disposableGeos.push(roadGeo);
    const road = new THREE.Mesh(roadGeo, this.roadMat);
    road.position.set(0, -0.06, 0);
    road.receiveShadow = true;
    lcGroup.add(road);

    // Yellow-and-black phatak boom barriers (raised upright for clear train passage!)
    const postGeo = new THREE.BoxGeometry(0.24, 1.4, 0.24);
    const boomGeo = new THREE.BoxGeometry(0.12, 4.6, 0.12);
    disposableGeos.push(postGeo, boomGeo);

    for (const side of [-3.6, 3.6]) {
      const post = new THREE.Mesh(postGeo, this.darkMetalMat);
      post.position.set(side, 0.55, side > 0 ? -3.4 : 3.4);
      lcGroup.add(post);

      const boom = new THREE.Mesh(boomGeo, this.barrierYellowMat);
      boom.position.set(side, 3.05, side > 0 ? -3.4 : 3.4);
      boom.rotation.x = side > 0 ? 0.14 : -0.14; // Upright open gate
      lcGroup.add(boom);
    }

    // Small gatekeeper cabin
    const cabinGeo = new THREE.BoxGeometry(2.8, 2.6, 2.8);
    const roofGeo = new THREE.ConeGeometry(2.4, 1.0, 4);
    roofGeo.rotateY(Math.PI / 4);
    disposableGeos.push(cabinGeo, roofGeo);

    const cabin = new THREE.Mesh(cabinGeo, this.houseWallMat);
    cabin.position.set(-7.5, 1.0, -5.8);
    cabin.castShadow = true;
    const roof = new THREE.Mesh(roofGeo, this.houseRoofMat);
    roof.position.set(-7.5, 2.75, -5.8);
    lcGroup.add(cabin, roof);

    group.add(lcGroup);
  }

  private buildChunkProps(
    chunkIndex: number,
    sStart: number,
    sEnd: number,
    bridge: { startS: number; endS: number } | null,
    crossingS: number | null,
    group: THREE.Group,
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

    // 1. Neem/Banyan & Palm Trees via InstancedMesh
    const neemPlacements: { pos: THREE.Vector3; scale: number; rot: number; tint: number }[] = [];
    const palmPlacements: { pos: THREE.Vector3; scale: number; rot: number }[] = [];

    for (let s = sStart + 8; s < sEnd; s += 10) {
      if (bridge && s > bridge.startS - 24 && s < bridge.endS + 24) continue;
      if (crossingS !== null && Math.abs(s - crossingS) < 18) continue;

      const blockLocal = ((s - 1800) % 2000 + 2000) % 2000;
      const nearStation = blockLocal < 135 || blockLocal > 2000 - 135;

      for (const side of [-1, 1]) {
        if (rand() < 0.25) continue;
        // Station platform sits on -right (or +right); keep +X clear near stations
        if (nearStation && side > 0) continue;

        const latDist = 11 + rand() * 44;
        const f = this.spline.sampleAt(s);
        const ox = side * latDist;
        const hillWave =
          Math.sin(s * 0.012 + ox * 0.04) * 2.8 +
          Math.cos(s * 0.021 - ox * 0.03) * 1.8;
        const outerHill = Math.max(0, (Math.abs(ox) - 34) * 0.18);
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

    // 2. Concrete Trackside Poles every 50 m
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
        dummy.position.copy(f.position).addScaledVector(f.right, -3.2).addScaledVector(f.up, 1.8);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poles.setMatrixAt(i, dummy.matrix);
      }
      poles.instanceMatrix.needsUpdate = true;
      group.add(poles);
    }

    // 3. Rural Indian Village Cottages (2–3 per countryside chunk away from bridges/stations)
    const houseWallGeo = new THREE.BoxGeometry(5.5, 3.2, 4.4);
    const houseRoofGeo = new THREE.ConeGeometry(4.4, 1.6, 4);
    houseRoofGeo.rotateY(Math.PI / 4);
    disposableGeos.push(houseWallGeo, houseRoofGeo);

    for (let h = 0; h < 2; h++) {
      const hs = sStart + 45 + h * 115 + rand() * 30;
      if (bridge && hs > bridge.startS - 30 && hs < bridge.endS + 30) continue;
      const blockLocal = ((hs - 1800) % 2000 + 2000) % 2000;
      if (blockLocal < 145 || blockLocal > 2000 - 145) continue;

      const f = this.spline.sampleAt(hs);
      const ox = (h % 2 === 0 ? -1 : 1) * (24 + rand() * 20);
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

    // 4. Indian 3-Aspect Railway Signals (every 500 m, i.e., 1 per 2 chunks)
    if (chunkIndex % 2 === 1) {
      const sigS = sStart + 140;
      const f = this.spline.sampleAt(sigS);
      const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
      const sigGroup = new THREE.Group();
      sigGroup.position
        .copy(f.position)
        .addScaledVector(f.right, -2.55)
        .addScaledVector(f.up, -0.2);
      sigGroup.quaternion.setFromRotationMatrix(basis);

      const mastGeo = new THREE.CylinderGeometry(0.08, 0.1, 4.9, 8);
      const headGeo = new THREE.BoxGeometry(0.46, 1.35, 0.34);
      const lensGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
      lensGeo.rotateX(Math.PI / 2);
      disposableGeos.push(mastGeo, headGeo, lensGeo);

      const mast = new THREE.Mesh(mastGeo, this.signalPostMat);
      mast.position.y = 2.45;
      const head = new THREE.Mesh(headGeo, this.darkMetalMat);
      head.position.set(0, 4.4, 0);
      sigGroup.add(mast, head);

      // Green (top), Yellow (mid), Red (bottom) 3-aspect arrangement
      const distToNextStation = ((1800 - sigS) % 2000 + 2000) % 2000;
      const activeAspect = distToNextStation < 550 ? 'yellow' : 'green';

      const aspects: Array<{ y: number; mat: THREE.Material }> = [
        { y: 4.82, mat: activeAspect === 'green' ? this.greenLampMat : this.darkMetalMat },
        { y: 4.4, mat: activeAspect === 'yellow' ? this.yellowLampMat : this.darkMetalMat },
        { y: 3.98, mat: this.redLampMat }, // faint red marker or unlit when green
      ];
      aspects[2].mat = this.darkMetalMat;

      for (const a of aspects) {
        const lens = new THREE.Mesh(lensGeo, a.mat);
        lens.position.set(0, a.y, -0.17); // facing approaching trains (-Z in local frame)
        sigGroup.add(lens);
      }
      group.add(sigGroup);
    }

    // 5. Yellow-and-Black Kilometer Stones every 200 m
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
        .addScaledVector(f.right, -2.55)
        .addScaledVector(f.up, -0.35);

      group.add(postGroup);
    }
  }

  public update(cameraPos: THREE.Vector3, trainPos: THREE.Vector3, trainS: number): void {
    this.updateStreaming(trainS);

    this.skyDome.position.copy(cameraPos);
    this.sunSprite.position.copy(cameraPos).addScaledVector(this.sunDir, 250);

    // Keep shadow camera tightly centered around locomotive & leading coaches
    this.sunLight.position.set(
      trainPos.x + this.sunDir.x * 55,
      trainPos.y + this.sunDir.y * 75,
      trainPos.z + this.sunDir.z * 55
    );
    this.sunLight.target.position.copy(trainPos);
    this.sunLight.target.updateMatrixWorld();
  }
}
