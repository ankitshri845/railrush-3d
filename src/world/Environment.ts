import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BRIDGE_END_S,
  BRIDGE_START_S,
  HALF_GAUGE,
  STATION_CENTER_S,
  TrackSpline,
} from './TrackSpline';
import {
  createBallastTexture,
  createConcreteTexture,
  createKmPostTexture,
  createTerrainTexture,
} from './ProceduralTextures';

const CHUNK_COUNT = 8;

/**
 * Builds the 2.5 km broad-gauge railway world:
 * - Sky dome & golden-hour FogExp2 atmospheric haze
 * - Chunked ballast bed, metallic steel rails, and InstancedMesh concrete sleepers
 * - River viaduct bridge at s = 720–880 m
 * - Rolling terrain corridor, instanced low-poly trees, km stones, and end buffer stop
 */
export class Environment {
  public readonly group = new THREE.Group();
  public readonly sunLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;

  constructor(scene: THREE.Scene, spline: TrackSpline) {
    // Warm golden-hour / late-afternoon Indian countryside atmosphere
    const fogColor = new THREE.Color(0xd9cab2);
    scene.background = fogColor;
    scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0082);

    // Sky dome (kept centered on camera, fog disabled so horizon blends cleanly)
    this.skyDome = this.createSkyDome();
    scene.add(this.skyDome);

    // Balanced lighting for metallic PBR locomotive + grounded shadows
    const hemi = new THREE.HemisphereLight(0xa7cde8, 0x6f5b43, 1.05);
    scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff0d4, 2.55);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 120;
    const d = 34;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    // Shared procedural PBR textures & materials
    const ballastTex = createBallastTexture();
    const concreteTex = createConcreteTexture();
    const terrainTex = createTerrainTexture();

    const railMat = new THREE.MeshStandardMaterial({
      color: 0x6b7075,
      metalness: 0.86,
      roughness: 0.28,
    });

    const ballastMat = new THREE.MeshStandardMaterial({
      map: ballastTex,
      roughness: 0.94,
      metalness: 0.04,
    });

    const sleeperMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0xb6b1a8,
      roughness: 0.88,
      metalness: 0.05,
    });

    const clipMat = new THREE.MeshStandardMaterial({
      color: 0x26282a,
      metalness: 0.72,
      roughness: 0.45,
    });

    this.buildTrackChunks(spline, railMat, ballastMat, sleeperMat, clipMat);
    this.buildTerrain(spline, terrainTex);
    this.buildViaductBridge(spline, concreteTex);
    this.buildTrees(spline);
    this.buildKmPosts(spline);
    this.buildBufferStop(spline, railMat);

    scene.add(this.group);
  }

  private createSkyDome(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(245, 24, 16);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);

    const zenith = new THREE.Color(0x4c82b6);
    const midSky = new THREE.Color(0x9abbd4);
    const horizon = new THREE.Color(0xdecbb0);
    const groundFade = new THREE.Color(0xcab99f);
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const yNorm = pos.getY(i) / 245;
      if (yNorm >= 0.35) {
        tmp.lerpColors(midSky, zenith, Math.min(1, (yNorm - 0.35) / 0.65));
      } else if (yNorm >= 0) {
        tmp.lerpColors(horizon, midSky, yNorm / 0.35);
      } else {
        tmp.lerpColors(horizon, groundFade, Math.min(1, -yNorm / 0.25));
      }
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

  private buildTrackChunks(
    spline: TrackSpline,
    railMat: THREE.Material,
    ballastMat: THREE.Material,
    sleeperMat: THREE.Material,
    clipMat: THREE.Material
  ): void {
    const totalLen = spline.totalLength;
    const chunkLen = totalLen / CHUNK_COUNT;
    const step = 2.0;

    // Sleeper prototype geometry (broad gauge prestressed concrete sleeper)
    const sleeperGeo = new THREE.BoxGeometry(2.74, 0.16, 0.24);
    const clipLeft = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipLeft.translate(-HALF_GAUGE, 0.09, 0);
    const clipRight = new THREE.BoxGeometry(0.18, 0.05, 0.18);
    clipRight.translate(HALF_GAUGE, 0.09, 0);
    const combinedClipGeo = mergeGeometries([clipLeft, clipRight]);

    const dummy = new THREE.Object3D();
    const basis = new THREE.Matrix4();

    for (let c = 0; c < CHUNK_COUNT; c++) {
      const chunkGroup = new THREE.Group();
      const sStart = c * chunkLen;
      const sEnd = Math.min(totalLen, (c + 1) * chunkLen);

      // 1. Extrude Ballast & Left/Right Rails along chunk
      const ballastPositions: number[] = [];
      const ballastNormals: number[] = [];
      const ballastUvs: number[] = [];
      const ballastIndices: number[] = [];

      const railPositions: number[] = [];
      const railNormals: number[] = [];
      const railIndices: number[] = [];

      const samples = Math.max(2, Math.ceil((sEnd - sStart) / step) + 1);

      // Ballast cross-section (4 vertices across: left toe, left shoulder, right shoulder, right toe)
      const bProfile = [
        { x: -2.25, y: -0.5 },
        { x: -1.55, y: -0.22 },
        { x: 1.55, y: -0.22 },
        { x: 2.25, y: -0.5 },
      ];

      // Rail cross-section (crisp metallic head + sloped web)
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
        const f = spline.sampleAt(s);

        // Ballast ring
        for (let p = 0; p < bProfile.length; p++) {
          const px = f.position.x + f.right.x * bProfile[p].x + f.up.x * bProfile[p].y;
          const py = f.position.y + f.right.y * bProfile[p].x + f.up.y * bProfile[p].y;
          const pz = f.position.z + f.right.z * bProfile[p].x + f.up.z * bProfile[p].y;
          ballastPositions.push(px, py, pz);
          ballastNormals.push(f.up.x, f.up.y, f.up.z);
          ballastUvs.push(p / (bProfile.length - 1), s * 0.28);
        }

        // Left & right rail rings
        for (const sideOffset of [-HALF_GAUGE, HALF_GAUGE]) {
          for (let p = 0; p < rProfile.length; p++) {
            const ox = sideOffset + rProfile[p].x;
            const oy = rProfile[p].y;
            const px = f.position.x + f.right.x * ox + f.up.x * oy;
            const py = f.position.y + f.right.y * ox + f.up.y * oy;
            const pz = f.position.z + f.right.z * ox + f.up.z * oy;
            railPositions.push(px, py, pz);
            // Outward normal approximation for crisp metallic specular edge
            const nx = p < 2 ? -f.right.x : p > 3 ? f.right.x : f.up.x;
            const ny = p >= 2 && p <= 3 ? f.up.y : 0.35;
            const nz = p < 2 ? -f.right.z : p > 3 ? f.right.z : f.up.z;
            railNormals.push(nx, ny, nz);
          }
        }
      }

      for (let i = 0; i < samples - 1; i++) {
        // Ballast quads (outward/upward winding with +X right and +Z forward)
        const b0 = i * 4;
        const b1 = (i + 1) * 4;
        for (let q = 0; q < 3; q++) {
          ballastIndices.push(b0 + q, b1 + q, b0 + q + 1);
          ballastIndices.push(b0 + q + 1, b1 + q, b1 + q + 1);
        }

        // Left and right rail quads (12 verts per ring: 6 left, 6 right)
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

      const ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
      ballastMesh.receiveShadow = true;
      chunkGroup.add(ballastMesh);

      const railGeo = new THREE.BufferGeometry();
      railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
      railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(railNormals, 3));
      railGeo.setIndex(railIndices);
      railGeo.computeVertexNormals();
      railGeo.computeBoundingSphere();

      const railMesh = new THREE.Mesh(railGeo, railMat);
      chunkGroup.add(railMesh);

      // 2. Concrete sleepers via InstancedMesh (every 0.65 m)
      const sleeperSpacing = 0.65;
      const sPositions: number[] = [];
      for (let s = sStart + sleeperSpacing * 0.5; s < sEnd; s += sleeperSpacing) {
        sPositions.push(s);
      }

      const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sPositions.length);
      sleeperInst.receiveShadow = true;

      const clipInst = new THREE.InstancedMesh(combinedClipGeo, clipMat, sPositions.length);

      for (let i = 0; i < sPositions.length; i++) {
        const f = spline.sampleAt(sPositions[i]);
        basis.makeBasis(f.right, f.up, f.tangent);
        dummy.position.copy(f.position).addScaledVector(f.up, -0.23);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        sleeperInst.setMatrixAt(i, dummy.matrix);
        clipInst.setMatrixAt(i, dummy.matrix);
      }
      sleeperInst.instanceMatrix.needsUpdate = true;
      clipInst.instanceMatrix.needsUpdate = true;
      sleeperInst.computeBoundingSphere();
      clipInst.computeBoundingSphere();

      chunkGroup.add(sleeperInst);
      chunkGroup.add(clipInst);

      this.group.add(chunkGroup);
    }
  }

  private buildTerrain(spline: TrackSpline, terrainTex: THREE.Texture): void {
    const step = 12;
    const samples = Math.floor(spline.totalLength / step) + 1;
    // Cross-section offsets from centerline (meters)
    const latOffsets = [-75, -42, -18, -5.0, -2.1, 2.1, 5.0, 18, 42, 75];
    const cols = latOffsets.length;

    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const dryGrass = new THREE.Color(0x887f52);
    const scrubGreen = new THREE.Color(0x636e42);
    const embankment = new THREE.Color(0x6b5d4c);
    const valleyDirt = new THREE.Color(0x5d4d3a);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < samples; i++) {
      const s = Math.min(spline.totalLength, i * step);
      const f = spline.sampleAt(s);

      // Valley drop under the river viaduct bridge
      const inValley = s > BRIDGE_START_S - 18 && s < BRIDGE_END_S + 18;
      let valleyDip = 0;
      if (inValley) {
        const mid = (BRIDGE_START_S + BRIDGE_END_S) * 0.5;
        const halfW = (BRIDGE_END_S - BRIDGE_START_S) * 0.5 + 18;
        const t = Math.max(0, 1 - Math.abs(s - mid) / halfW);
        valleyDip = Math.sin(t * Math.PI * 0.5) * 14.5;
      }

      // Flatten right side near Itarsi Jn station platform
      const nearStation = Math.abs(s - STATION_CENTER_S) < 130;

      for (let j = 0; j < cols; j++) {
        const ox = latOffsets[j];
        const px = f.position.x + f.right.x * ox;
        const pz = f.position.z + f.right.z * ox;

        let py = f.position.y - 0.52;
        if (Math.abs(ox) <= 2.3) {
          py = inValley ? f.position.y - 0.52 - valleyDip : f.position.y - 0.52;
        } else if (Math.abs(ox) <= 5.2) {
          py = inValley ? f.position.y - 0.7 - valleyDip : f.position.y - 0.72;
        } else {
          // Gentle rolling Indian countryside hills
          const hillWave =
            Math.sin(s * 0.011 + ox * 0.05) * 2.4 +
            Math.cos(s * 0.023 - ox * 0.04) * 1.5;
          const outerLift = Math.max(0, (Math.abs(ox) - 14) * 0.14);
          py = f.position.y - 0.85 + hillWave * 0.65 + outerLift - valleyDip;

          if (nearStation && ox > 0 && ox < 26) {
            py = f.position.y - 0.45;
          }
        }

        positions.push(px, py, pz);
        uvs.push(ox * 0.08, s * 0.08);

        if (inValley) {
          tmpCol.copy(valleyDirt);
        } else if (Math.abs(ox) <= 5.2) {
          tmpCol.copy(embankment);
        } else {
          const blend = 0.5 + 0.5 * Math.sin(s * 0.017 + ox * 0.12);
          tmpCol.lerpColors(dryGrass, scrubGreen, blend);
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

    terrainTex.repeat.set(6, 6);
    const mat = new THREE.MeshStandardMaterial({
      map: terrainTex,
      vertexColors: true,
      roughness: 0.96,
      metalness: 0.02,
    });

    const terrainMesh = new THREE.Mesh(geo, mat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);
  }

  private buildViaductBridge(spline: TrackSpline, concreteTex: THREE.Texture): void {
    const bridgeGroup = new THREE.Group();
    const bridgeMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0x9b958b,
      roughness: 0.88,
      metalness: 0.06,
    });
    const girderMat = new THREE.MeshStandardMaterial({
      color: 0x454d54,
      metalness: 0.65,
      roughness: 0.45,
    });

    const spanStep = 8;
    const deckSegGeo = new THREE.BoxGeometry(4.9, 0.72, spanStep + 0.35);
    const parapetGeo = new THREE.BoxGeometry(0.24, 0.95, spanStep + 0.25);

    for (let s = BRIDGE_START_S; s < BRIDGE_END_S; s += spanStep) {
      const f = spline.sampleAt(s + spanStep * 0.5);
      const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
      const q = new THREE.Quaternion().setFromRotationMatrix(basis);

      const deck = new THREE.Mesh(deckSegGeo, bridgeMat);
      deck.position.copy(f.position).addScaledVector(f.up, -0.82);
      deck.quaternion.copy(q);
      deck.receiveShadow = true;
      bridgeGroup.add(deck);

      for (const side of [-2.35, 2.35]) {
        const wall = new THREE.Mesh(parapetGeo, girderMat);
        wall.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, -0.05);
        wall.quaternion.copy(q);
        wall.castShadow = true;
        bridgeGroup.add(wall);
      }
    }

    // Concrete piers descending into river gully
    const pierGeo = new THREE.BoxGeometry(3.4, 15.5, 1.8);
    for (let s = BRIDGE_START_S + 20; s <= BRIDGE_END_S - 20; s += 30) {
      const f = spline.sampleAt(s);
      const pier = new THREE.Mesh(pierGeo, bridgeMat);
      pier.position.set(f.position.x, f.position.y - 8.6, f.position.z);
      const angle = Math.atan2(f.tangent.x, f.tangent.z);
      pier.rotation.y = angle;
      bridgeGroup.add(pier);
    }

    // River water plane in the valley beneath the bridge
    const midBridge = spline.sampleAt((BRIDGE_START_S + BRIDGE_END_S) * 0.5);
    const riverGeo = new THREE.PlaneGeometry(240, 145);
    riverGeo.rotateX(-Math.PI / 2);
    const riverMat = new THREE.MeshStandardMaterial({
      color: 0x3b636b,
      roughness: 0.22,
      metalness: 0.55,
    });
    const river = new THREE.Mesh(riverGeo, riverMat);
    river.position.set(midBridge.position.x, midBridge.position.y - 12.2, midBridge.position.z);
    river.rotation.y = Math.atan2(midBridge.tangent.x, midBridge.tangent.z);
    bridgeGroup.add(river);

    this.group.add(bridgeGroup);
  }

  private buildTrees(spline: TrackSpline): void {
    // Low-poly multi-tier tree prototype (trunk + 2 muted foliage clusters)
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.32, 2.8, 6);
    trunkGeo.translate(0, 1.4, 0);

    const crownA = new THREE.DodecahedronGeometry(1.75, 0);
    crownA.scale(1.1, 0.85, 1.0);
    crownA.translate(0, 3.3, 0);

    const crownB = new THREE.DodecahedronGeometry(1.25, 0);
    crownB.translate(0.65, 2.7, 0.45);

    const foliageGeo = mergeGeometries([crownA, crownB]);

    const trunkMat = new THREE.MeshStandardMaterial({
      color: 0x4e3b2c,
      roughness: 0.95,
      metalness: 0.02,
    });
    const foliageMat = new THREE.MeshStandardMaterial({
      color: 0x465d34,
      roughness: 0.88,
      metalness: 0.03,
    });

    let seed = 777;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    const chunkLen = spline.totalLength / CHUNK_COUNT;
    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();

    for (let c = 0; c < CHUNK_COUNT; c++) {
      const sStart = c * chunkLen;
      const sEnd = Math.min(spline.totalLength, (c + 1) * chunkLen);

      const placements: { pos: THREE.Vector3; scale: number; rot: number; tint: number }[] = [];
      for (let s = sStart + 8; s < sEnd; s += 11) {
        if (s > BRIDGE_START_S - 20 && s < BRIDGE_END_S + 20) continue;

        for (const side of [-1, 1]) {
          if (rand() < 0.35) continue;
          // Keep clear of station platform on right side
          if (side > 0 && Math.abs(s - STATION_CENTER_S) < 130) continue;

          const latDist = 11 + rand() * 38;
          const f = spline.sampleAt(s);
          const ox = side * latDist;
          const hillWave =
            Math.sin(s * 0.011 + ox * 0.05) * 2.4 +
            Math.cos(s * 0.023 - ox * 0.04) * 1.5;
          const outerLift = Math.max(0, (Math.abs(ox) - 14) * 0.14);
          const y = f.position.y - 0.85 + hillWave * 0.65 + outerLift;

          const pos = new THREE.Vector3(
            f.position.x + f.right.x * ox,
            y,
            f.position.z + f.right.z * ox
          );
          placements.push({
            pos,
            scale: 0.75 + rand() * 0.95,
            rot: rand() * Math.PI * 2,
            tint: 0.82 + rand() * 0.32,
          });
        }
      }

      if (placements.length === 0) continue;

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, placements.length);
      const foliage = new THREE.InstancedMesh(foliageGeo, foliageMat, placements.length);
      foliage.castShadow = true;

      for (let i = 0; i < placements.length; i++) {
        const p = placements[i];
        dummy.position.copy(p.pos);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);
        foliage.setMatrixAt(i, dummy.matrix);

        colorTmp.setRGB(0.28 * p.tint, 0.39 * p.tint, 0.21 * p.tint);
        foliage.setColorAt(i, colorTmp);
      }

      trunks.instanceMatrix.needsUpdate = true;
      foliage.instanceMatrix.needsUpdate = true;
      if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
      trunks.computeBoundingSphere();
      foliage.computeBoundingSphere();

      this.group.add(trunks, foliage);
    }
  }

  private buildKmPosts(spline: TrackSpline): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d3, roughness: 0.85 });
    const postGeo = new THREE.BoxGeometry(0.14, 0.85, 0.14);
    const signGeo = new THREE.BoxGeometry(0.42, 0.42, 0.08);

    for (let s = 200; s <= 2400; s += 200) {
      const f = spline.sampleAt(s);
      const kmLabel = (s / 1000).toFixed(1);
      const tex = createKmPostTexture(kmLabel);
      const faceMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65 });

      const postGroup = new THREE.Group();
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.y = 0.2;
      const sign = new THREE.Mesh(signGeo, [
        postMat,
        postMat,
        postMat,
        postMat,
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

      this.group.add(postGroup);
    }
  }

  private buildBufferStop(spline: TrackSpline, railMat: THREE.Material): void {
    const f = spline.sampleAt(spline.totalLength - 18);
    const stopGroup = new THREE.Group();
    const basis = new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent);
    stopGroup.quaternion.setFromRotationMatrix(basis);
    stopGroup.position.copy(f.position);

    const beamGeo = new THREE.BoxGeometry(2.4, 0.35, 0.35);
    const redMat = new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.55,
      metalness: 0.2,
    });
    const beam = new THREE.Mesh(beamGeo, redMat);
    beam.position.set(0, 0.95, 0);
    stopGroup.add(beam);

    const legGeo = new THREE.BoxGeometry(0.14, 1.25, 0.14);
    for (const sx of [-0.84, 0.84]) {
      const leg = new THREE.Mesh(legGeo, railMat);
      leg.position.set(sx, 0.5, 0.35);
      leg.rotation.x = 0.45;
      stopGroup.add(leg);
    }
    this.group.add(stopGroup);
  }

  public update(cameraPos: THREE.Vector3, trainPos: THREE.Vector3): void {
    this.skyDome.position.copy(cameraPos);

    // Keep shadow camera tightly centered on the WDP-4D locomotive for sharp shadows on mobile
    this.sunLight.position.set(trainPos.x + 28, trainPos.y + 42, trainPos.z - 22);
    this.sunLight.target.position.copy(trainPos);
    this.sunLight.target.updateMatrixWorld();
  }
}
