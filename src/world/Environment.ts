import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ADJACENT_TRACK_OFFSET,
  FIRST_STATION_S,
  HALF_GAUGE,
  STATION_INTERVAL_M,
  TrackSpline,
  ZONE_LEN_M,
} from './TrackSpline';
import {
  createBallastPBRTextures,
  createConcreteTexture,
  createCrossingBarrierTexture,
  createCrossingRoadTexture,
  createKmPostTexture,
  createSleeperPBRTextures,
  createSparkTexture,
  createSpeedBoardTexture,
  createTerrainPBRTextures,
} from './ProceduralTextures';

export type WeatherMode = 'day' | 'sunset' | 'night' | 'rain';

const CHUNK_LEN = 250;
const RAIN_COUNT = 260;
const MAX_GRASS_INSTANCES = 1400;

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
  beaconLeft: THREE.Mesh;
  beaconRight: THREE.Mesh;
  beaconMat: THREE.MeshBasicMaterial;
  beaconHaloLeft: THREE.Sprite;
  beaconHaloRight: THREE.Sprite;
  beaconHaloMat: THREE.SpriteMaterial;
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
 * - Supports Daylight (low-angle golden sun + warm brown earth bounce + sky PMREM), Sunset, Night & Monsoon Rain
 * - 2-material rails (rough rusted iron web/sides + polished steel running head)
 * - PBR Color/Bump/Roughness ballast, weathered concrete sleepers, organic patchy countryside + distant horizon hills
 * - Single InstancedMesh procedural grass with vertex-shader breeze animation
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
  private readonly sunDir = new THREE.Vector3(0.56, 0.38, 0.73).normalize();
  private pmremGen: THREE.PMREMGenerator | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;

  public weather: WeatherMode = 'day';
  private readonly chunks = new Map<number, StreamedChunk>();
  private readonly spline: TrackSpline;

  // Shared materials & prototype geometries
  private readonly railSideMat: THREE.MeshStandardMaterial;
  private readonly railTopMat: THREE.MeshStandardMaterial;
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

  // Single pooled animated grass InstancedMesh + wind shader uniform
  private readonly grassInst: THREE.InstancedMesh;
  private readonly grassTimeUniform = { value: 0 };
  private lastGrassCenterS = -9999;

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

    this.fog = new THREE.FogExp2(0xe3e4d8, 0.0042);
    scene.background = new THREE.Color(0xe3e4d8);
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

    // Soft sky blue top, warm brown earth bounce bottom
    this.hemiLight = new THREE.HemisphereLight(0xa8d8ff, 0x8d6c47, 1.32);
    scene.add(this.hemiLight);

    // Low-angle warm daylight DirectionalLight with crisp loco-following frustum
    this.sunLight = new THREE.DirectionalLight(0xfff1d4, 3.15);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 140;
    const d = 38;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0007;
    this.sunLight.shadow.normalBias = 0.042;
    this.sunLight.shadow.radius = 2.2;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    const ballastPBR = createBallastPBRTextures();
    const sleeperPBR = createSleeperPBRTextures();
    const concreteTex = createConcreteTexture();
    const terrainPBR = createTerrainPBRTextures();
    terrainPBR.map.repeat.set(2, 3);
    terrainPBR.bumpMap.repeat.set(2, 3);
    terrainPBR.roughnessMap.repeat.set(2, 3);

    this.glowTex = createSparkTexture();

    // 2-Material Rail look: rough rusted iron web/sides + shiny polished running steel top
    this.railSideMat = new THREE.MeshStandardMaterial({
      color: 0x5c4333,
      roughness: 0.85,
      metalness: 0.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.railTopMat = new THREE.MeshStandardMaterial({
      color: 0xd8e0e8,
      metalness: 0.9,
      roughness: 0.15,
      envMapIntensity: 1.55,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    this.ballastMat = new THREE.MeshStandardMaterial({
      map: ballastPBR.map,
      bumpMap: ballastPBR.bumpMap,
      bumpScale: 0.045,
      roughnessMap: ballastPBR.roughnessMap,
      roughness: 0.98,
      metalness: 0.04,
    });
    this.sleeperMat = new THREE.MeshStandardMaterial({
      map: sleeperPBR.map,
      bumpMap: sleeperPBR.bumpMap,
      bumpScale: 0.02,
      roughnessMap: sleeperPBR.roughnessMap,
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.04,
    });
    this.clipMat = new THREE.MeshStandardMaterial({
      color: 0x26292d,
      metalness: 0.72,
      roughness: 0.44,
    });
    this.terrainMat = new THREE.MeshStandardMaterial({
      map: terrainPBR.map,
      bumpMap: terrainPBR.bumpMap,
      bumpScale: 0.035,
      roughnessMap: terrainPBR.roughnessMap,
      vertexColors: true,
      roughness: 0.98,
      metalness: 0.02,
    });
    this.bridgeConcreteMat = new THREE.MeshStandardMaterial({
      map: concreteTex,
      color: 0xa59f94,
      roughness: 0.88,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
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
      map: createCrossingRoadTexture(),
      roughness: 0.88,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.barrierYellowMat = new THREE.MeshStandardMaterial({
      map: createCrossingBarrierTexture(),
      roughness: 0.45,
      metalness: 0.25,
    });
    this.houseWallMat = new THREE.MeshStandardMaterial({
      color: 0xefe3c8,
      roughness: 0.88,
    });
    this.houseRoofMat = new THREE.MeshStandardMaterial({
      color: 0xb85134,
      roughness: 0.8,
    });

    // Single InstancedMesh for lightweight vertex-shader wind-animated grass tufts
    const grassGeo = this.buildGrassTuftGeo();
    const grassMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.grassTimeUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vec3 instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
            float heightRatio = clamp(position.y / 0.44, 0.0, 1.0);
            float gust = sin(uTime * 1.9 + instOrigin.x * 0.35 + instOrigin.z * 0.28)
                       + 0.45 * cos(uTime * 3.1 + instOrigin.z * 0.6);
            transformed.x += gust * 0.11 * heightRatio * heightRatio;
            transformed.z += gust * 0.055 * heightRatio * heightRatio;
          #endif`
        );
    };
    grassMat.customProgramCacheKey = () => 'wind-grass-v1';

    this.grassInst = new THREE.InstancedMesh(grassGeo, grassMat, MAX_GRASS_INSTANCES);
    this.grassInst.castShadow = false;
    this.grassInst.receiveShadow = false;
    this.grassInst.frustumCulled = false;
    this.grassInst.count = 0;
    this.worldGroup.add(this.grassInst);

    this.sleeperGeo = new THREE.BoxGeometry(2.74, 0.11, 0.24);
    const clipLeft = new THREE.BoxGeometry(0.16, 0.04, 0.18);
    clipLeft.translate(-HALF_GAUGE, 0.075, 0);
    const clipRight = new THREE.BoxGeometry(0.16, 0.04, 0.18);
    clipRight.translate(HALF_GAUGE, 0.075, 0);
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
    this.updateStreaming(680);
    this.updateGrassBelt(680);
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
      this.sunDir.set(0.56, 0.38, 0.73).normalize();
      this.paintSkyDome(0x1f64bd, 0x7cb8e8, 0xe3e4d8, 0xfff1cf, 0.45);
      (this.scene.background as THREE.Color).setHex(0xe3e4d8);
      this.fog.color.setHex(0xe3e4d8);
      this.fog.density = 0.0042;
      this.hemiLight.color.setHex(0xa8d8ff);
      this.hemiLight.groundColor.setHex(0x8d6c47);
      this.hemiLight.intensity = 1.32;
      this.sunLight.color.setHex(0xfff1d4);
      this.sunLight.intensity = 3.15;
      this.sunSprite.visible = true;
      (this.sunSprite.material as THREE.SpriteMaterial).color.setHex(0xfffbe8);
      this.starPoints.visible = false;
      this.rainLines.visible = false;
      this.railTopMat.roughness = 0.15;
      this.railSideMat.roughness = 0.85;
    } else if (mode === 'sunset') {
      this.sunDir.set(0.62, 0.24, 0.74).normalize();
      this.paintSkyDome(0x2e4e8c, 0xc28b78, 0xf2bf86, 0xffd185, 0.72);
      (this.scene.background as THREE.Color).setHex(0xebc294);
      this.fog.color.setHex(0xebc294);
      this.fog.density = 0.0052;
      this.hemiLight.color.setHex(0xffd2a6);
      this.hemiLight.groundColor.setHex(0x70583c);
      this.hemiLight.intensity = 1.15;
      this.sunLight.color.setHex(0xffbd75);
      this.sunLight.intensity = 2.75;
      this.sunSprite.visible = true;
      (this.sunSprite.material as THREE.SpriteMaterial).color.setHex(0xffcf7a);
      this.starPoints.visible = false;
      this.rainLines.visible = false;
      this.railTopMat.roughness = 0.16;
      this.railSideMat.roughness = 0.85;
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
      this.railTopMat.roughness = 0.14;
      this.railSideMat.roughness = 0.82;
    } else {
      // Monsoon Rain
      this.sunDir.set(0.3, 0.65, 0.6).normalize();
      this.paintSkyDome(0x475569, 0x6b7c8f, 0x9aa8b6, 0xcbd5e1, 0.08);
      (this.scene.background as THREE.Color).setHex(0x8e9da9);
      this.fog.color.setHex(0x8e9da9);
      this.fog.density = 0.0102;
      this.hemiLight.color.setHex(0x9fb0c2);
      this.hemiLight.groundColor.setHex(0x524c3e);
      this.hemiLight.intensity = 1.05;
      this.sunLight.color.setHex(0xc8d4e0);
      this.sunLight.intensity = 1.08;
      this.sunSprite.visible = false;
      this.starPoints.visible = false;
      this.rainLines.visible = true;
      // Wet glistening rails in rain!
      this.railTopMat.roughness = 0.07;
      this.railSideMat.roughness = 0.58;
    }

    this.refreshPMREMEnvMap();
  }

  public initPMREM(renderer: THREE.WebGLRenderer): void {
    this.pmremGen = new THREE.PMREMGenerator(renderer);
    this.pmremGen.compileEquirectangularShader();
    this.refreshPMREMEnvMap();
  }

  private refreshPMREMEnvMap(): void {
    if (!this.pmremGen) return;

    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 64);

    if (this.weather === 'day') {
      grad.addColorStop(0, '#2a74cc');
      grad.addColorStop(0.42, '#add8f6');
      grad.addColorStop(0.52, '#f2efe2');
      grad.addColorStop(0.57, '#8f724d');
      grad.addColorStop(1, '#4c3e2b');
    } else if (this.weather === 'sunset') {
      grad.addColorStop(0, '#2a4a82');
      grad.addColorStop(0.42, '#db9b6e');
      grad.addColorStop(0.52, '#ffcf86');
      grad.addColorStop(0.56, '#6e5c3e');
      grad.addColorStop(1, '#30281b');
    } else if (this.weather === 'night') {
      grad.addColorStop(0, '#040914');
      grad.addColorStop(0.46, '#13223b');
      grad.addColorStop(0.52, '#223659');
      grad.addColorStop(0.56, '#0e1622');
      grad.addColorStop(1, '#070b12');
    } else {
      grad.addColorStop(0, '#4e5d6e');
      grad.addColorStop(0.46, '#8495a6');
      grad.addColorStop(0.52, '#b0bcc8');
      grad.addColorStop(0.56, '#4c4f44');
      grad.addColorStop(1, '#2d2f27');
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 64);

    const eqTex = new THREE.CanvasTexture(canvas);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    const rt = this.pmremGen.fromEquirectangular(eqTex);
    eqTex.dispose();

    const prevRt = this.envRenderTarget;
    this.envRenderTarget = rt;
    this.scene.environment = rt.texture;
    if (prevRt) prevRt.dispose();
  }

  public reset(anchorS = 680): void {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.lastGrassCenterS = -9999;
    this.updateStreaming(anchorS);
    this.updateGrassBelt(anchorS);
  }

  public updateStreaming(trainS: number): void {
    this.spline.ensureWindow(trainS);

    const minChunk = Math.max(0, Math.floor((trainS - 720) / CHUNK_LEN));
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
        this.buildChunkBridge(bStart, bEnd, bridge, group, disposableGeos);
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
    const railSideIndices: number[] = [];
    const railTopIndices: number[] = [];

    const bProfile = [
      { x: -2.45, y: -0.78 },
      { x: -1.55, y: -0.24 },
      { x: 1.55, y: -0.24 },
      { x: 2.45, y: -0.78 },
    ];

    const trackOffsets = [0, ADJACENT_TRACK_OFFSET];

    for (let tIdx = 0; tIdx < trackOffsets.length; tIdx++) {
      const trackCenterOx = trackOffsets[tIdx];
      const baseBallastVert = tIdx * samples * 4;
      // 8 vertices per rail per sample: 6 flank/web verts + 2 crisp flat top crown verts
      const baseRailVert = tIdx * samples * 16;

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
          // 6 flank/web vertices + 2 flat top crown vertices
          const railPts: Array<{ x: number; y: number; nx: number; ny: number }> = [
            { x: -0.068, y: -0.15, nx: -0.82, ny: 0.56 },
            { x: -0.036, y: -0.035, nx: -0.96, ny: 0.25 },
            { x: -0.038, y: 0.0, nx: -1.0, ny: 0.05 },
            { x: 0.038, y: 0.0, nx: 1.0, ny: 0.05 },
            { x: 0.036, y: -0.035, nx: 0.96, ny: 0.25 },
            { x: 0.068, y: -0.15, nx: 0.82, ny: 0.56 },
            // Split vertices for razor-sharp upward normal along polished running head
            { x: -0.038, y: 0.0, nx: 0, ny: 1.0 },
            { x: 0.038, y: 0.0, nx: 0, ny: 1.0 },
          ];
          for (let p = 0; p < railPts.length; p++) {
            const pt = railPts[p];
            const ox = trackCenterOx + sideOffset + pt.x;
            const px = f.position.x + f.right.x * ox + f.up.x * pt.y;
            const py = f.position.y + f.right.y * ox + f.up.y * pt.y;
            const pz = f.position.z + f.right.z * ox + f.up.z * pt.y;
            railPositions.push(px, py, pz);
            railNormals.push(
              f.right.x * pt.nx + f.up.x * pt.ny,
              f.right.y * pt.nx + f.up.y * pt.ny,
              f.right.z * pt.nx + f.up.z * pt.ny
            );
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
          const r0 = baseRailVert + i * 16 + side * 8;
          const r1 = baseRailVert + (i + 1) * 16 + side * 8;
          // Rusted iron sides/web quads: 0->1, 1->2, 3->4, 4->5
          for (const q of [0, 1, 3, 4]) {
            railSideIndices.push(r0 + q, r1 + q, r0 + q + 1);
            railSideIndices.push(r0 + q + 1, r1 + q, r1 + q + 1);
          }
          // Polished shiny steel running head top: split vertices 6 -> 7
          railTopIndices.push(r0 + 6, r1 + 6, r0 + 7);
          railTopIndices.push(r0 + 7, r1 + 6, r1 + 7);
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
    railGeo.setIndex([...railSideIndices, ...railTopIndices]);
    railGeo.clearGroups();
    railGeo.addGroup(0, railSideIndices.length, 0);
    railGeo.addGroup(railSideIndices.length, railTopIndices.length, 1);
    railGeo.computeBoundingSphere();
    disposableGeos.push(railGeo);

    group.add(new THREE.Mesh(railGeo, [this.railSideMat, this.railTopMat]));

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
    const sleeperTint = new THREE.Color();
    let instIdx = 0;
    for (let i = 0; i < sPositions.length; i++) {
      const f = this.spline.sampleAt(sPositions[i]);
      basis.makeBasis(f.right, f.up, f.tangent);
      for (const trackCenterOx of trackOffsets) {
        dummy.position
          .copy(f.position)
          .addScaledVector(f.right, trackCenterOx)
          .addScaledVector(f.up, -0.205);
        dummy.quaternion.setFromRotationMatrix(basis);
        dummy.updateMatrix();
        sleeperInst.setMatrixAt(instIdx, dummy.matrix);
        clipInst.setMatrixAt(instIdx, dummy.matrix);

        // Subtle deterministic weathered concrete tint variation per sleeper
        const v = 0.91 + 0.12 * Math.sin(sPositions[i] * 2.13 + trackCenterOx * 1.7);
        sleeperTint.setRGB(v, v * 0.985, v * 0.955);
        sleeperInst.setColorAt(instIdx, sleeperTint);
        instIdx++;
      }
    }
    sleeperInst.instanceMatrix.needsUpdate = true;
    if (sleeperInst.instanceColor) sleeperInst.instanceColor.needsUpdate = true;
    clipInst.instanceMatrix.needsUpdate = true;
    sleeperInst.computeBoundingSphere();
    clipInst.computeBoundingSphere();

    group.add(sleeperInst, clipInst);
  }

  private sampleTerrainSurface(
    s: number,
    ox: number,
    px: number,
    pz: number,
    baseY: number,
    valleyDip: number,
    nearStation: boolean
  ): number {
    if (ox >= -8.2 && ox <= 2.75) {
      return baseY - 0.72 - valleyDip;
    }
    if (ox >= -11.4 && ox <= 6.0) {
      return baseY - 0.76 - valleyDip;
    }

    const hillWave =
      Math.sin(s * 0.012 + ox * 0.04) * 2.6 +
      Math.cos(s * 0.021 - ox * 0.03) * 1.7;

    let outerHill = Math.max(0, (Math.abs(ox) - 38) * 0.14);
    if (Math.abs(ox) > 68) {
      // Sculpted low-poly horizon mountain ridges fading softly into atmospheric fog
      const ridgeA = Math.sin(px * 0.013 + pz * 0.011) * Math.cos(px * 0.009 - pz * 0.015);
      const ridgeB = Math.sin(px * 0.029 - pz * 0.024 + 1.4) * 0.45;
      const hillFactor = Math.min(1, (Math.abs(ox) - 68) / 85);
      outerHill += hillFactor * (Math.abs(ridgeA + ridgeB) * 19.5 + (Math.abs(ox) - 68) * 0.12);
    }

    if (nearStation && ox > 0 && ox < 26) {
      return baseY - 0.7;
    }
    return baseY - 0.84 + hillWave * 0.65 + outerHill - valleyDip;
  }

  private buildChunkTerrain(
    sStart: number,
    sEnd: number,
    bridge: { startS: number; endS: number } | null,
    group: THREE.Group,
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const step = 6.25;
    const samples = Math.floor((sEnd - sStart) / step) + 1;
    // Roadbed under ballast (-8.1..2.7), grassy/gravel shoulders, rolling fields, and distant horizon hills (+-215m)
    const latOffsets = [
      -215, -155, -110, -72, -40, -18, -11.2, -8.1, -5.4, -2.7, -2.05, 2.05, 2.7, 5.8, 18, 40,
      72, 110, 155, 215,
    ];
    const cols = latOffsets.length;

    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const fieldTintA = new THREE.Color(0xdce6cc);
    const fieldTintB = new THREE.Color(0xe6dec2);
    const gravelShoulder = new THREE.Color(0xa69d85);
    const grassEmbankment = new THREE.Color(0x7aa34c);
    const distantHillLow = new THREE.Color(0x88a872);
    const distantRidge = new THREE.Color(0x7c977b);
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

        const py = this.sampleTerrainSurface(s, ox, px, pz, f.position.y, valleyDip, nearStation);
        positions.push(px, py, pz);

        // Multi-scale irregular UV distortion to suppress any tiling periodicity
        const uvJitter = Math.sin(px * 0.015) * 0.05 + Math.cos(pz * 0.017) * 0.04;
        uvs.push((ox + 215) * 0.0085 + uvJitter, s * 0.0085 + uvJitter * 0.6);

        if (valleyDip > 3.5) {
          tmpCol.copy(valleyDirt);
        } else if (ox >= -8.2 && ox <= 2.75) {
          tmpCol.copy(gravelShoulder);
        } else if (ox >= -11.4 && ox <= 6.0) {
          const shoulderBlend = 0.5 + 0.5 * Math.sin(s * 0.07 + ox);
          tmpCol.lerpColors(grassEmbankment, gravelShoulder, shoulderBlend * 0.35);
        } else if (Math.abs(ox) >= 145) {
          const hFactor = Math.min(1, Math.max(0, (py - f.position.y) / 18));
          tmpCol.lerpColors(distantHillLow, distantRidge, hFactor);
        } else if (Math.abs(ox) >= 70) {
          tmpCol.copy(distantHillLow);
        } else {
          const blend = 0.5 + 0.5 * Math.sin(px * 0.014 + pz * 0.016);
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
    fullBridge: { startS: number; endS: number },
    group: THREE.Group,
    disposableGeos: THREE.BufferGeometry[]
  ): void {
    const spanStep = 10;
    const bridgeCenterOx = ADJACENT_TRACK_OFFSET * 0.5; // -2.7 m centered over both tracks
    const bridgeWidth = 10.8;
    // Slight 0.02 m gap prevents adjacent span boxes from Z-fighting at identical Y
    const deckGeo = new THREE.BoxGeometry(bridgeWidth, 0.78, spanStep - 0.02);
    const lowerChordGeo = new THREE.BoxGeometry(0.42, 0.34, spanStep - 0.02);
    const topChordGeo = new THREE.BoxGeometry(0.42, 0.38, spanStep - 0.02);
    const vertPostGeo = new THREE.BoxGeometry(0.36, 6.5, 0.36);
    const diagGeo = new THREE.BoxGeometry(0.26, 8.1, 0.26);
    const topStrutGeo = new THREE.BoxGeometry(bridgeWidth, 0.34, 0.34);
    const pierGeo = new THREE.BoxGeometry(9.6, 16, 2.1);
    const abutmentGeo = new THREE.BoxGeometry(12.0, 14.5, 5.2);
    const wingWallGeo = new THREE.BoxGeometry(0.9, 4.6, 6.4);
    disposableGeos.push(
      deckGeo,
      lowerChordGeo,
      topChordGeo,
      vertPostGeo,
      diagGeo,
      topStrutGeo,
      pierGeo,
      abutmentGeo,
      wingWallGeo
    );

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

      for (const side of [bridgeCenterOx - 5.05, bridgeCenterOx + 5.05]) {
        const lowerChord = new THREE.Mesh(lowerChordGeo, this.bridgeSteelMat);
        lowerChord.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, -0.28);
        lowerChord.quaternion.copy(q);
        group.add(lowerChord);

        const topChord = new THREE.Mesh(topChordGeo, this.bridgeSteelMat);
        topChord.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 6.26);
        topChord.quaternion.copy(q);
        group.add(topChord);

        const post = new THREE.Mesh(vertPostGeo, this.bridgeSteelMat);
        post.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 2.98);
        post.quaternion.copy(q);
        group.add(post);

        const diag = new THREE.Mesh(diagGeo, this.bridgeSteelMat);
        diag.position
          .copy(f.position)
          .addScaledVector(f.right, side)
          .addScaledVector(f.up, 2.98);
        diag.quaternion.copy(q);
        diag.rotateX(0.68);
        group.add(diag);
      }

      const topStrut = new THREE.Mesh(topStrutGeo, this.bridgeSteelMat);
      topStrut.position
        .copy(f.position)
        .addScaledVector(f.right, bridgeCenterOx)
        .addScaledVector(f.up, 6.26);
      topStrut.quaternion.copy(q);
      group.add(topStrut);
    }

    // Build start abutment & single continuous river plane only once per bridge (never duplicated across chunk seams)
    const isStartChunk = Math.abs(bStart - fullBridge.startS) < 0.1;
    const isEndChunk = Math.abs(bEnd - fullBridge.endS) < 0.1;

    const addAbutmentAt = (endS: number) => {
      const f = this.spline.sampleAt(endS);
      const yaw = Math.atan2(f.tangent.x, f.tangent.z);
      const abut = new THREE.Mesh(abutmentGeo, this.bridgeConcreteMat);
      abut.position.set(
        f.position.x + f.right.x * bridgeCenterOx,
        f.position.y - 7.65,
        f.position.z + f.right.z * bridgeCenterOx
      );
      abut.rotation.y = yaw;
      group.add(abut);

      for (const wSide of [-5.5, 5.5]) {
        const wing = new THREE.Mesh(wingWallGeo, this.bridgeConcreteMat);
        wing.position.set(
          f.position.x + f.right.x * (bridgeCenterOx + wSide),
          f.position.y - 1.8,
          f.position.z + f.right.z * (bridgeCenterOx + wSide)
        );
        wing.rotation.y = yaw;
        group.add(wing);
      }
    };

    if (isStartChunk) addAbutmentAt(fullBridge.startS - 1.5);
    if (isEndChunk) addAbutmentAt(fullBridge.endS + 1.5);

    for (let s = bStart + 24; s <= bEnd - 20; s += 30) {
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

    if (isStartChunk) {
      const mid = this.spline.sampleAt((fullBridge.startS + fullBridge.endS) * 0.5);
      const riverGeo = new THREE.PlaneGeometry(240, fullBridge.endS - fullBridge.startS + 60);
      riverGeo.rotateX(-Math.PI / 2);
      disposableGeos.push(riverGeo);
      const river = new THREE.Mesh(riverGeo, this.riverMat);
      river.position.set(mid.position.x, mid.position.y - 12.2, mid.position.z);
      river.rotation.y = Math.atan2(mid.tangent.x, mid.tangent.z);
      group.add(river);
    }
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

    // Asphalt road (-0.032 m top) & concrete track apron (-0.014 m top) sit cleanly below rail heads (0.0 m)
    const roadGeo = new THREE.BoxGeometry(64, 0.14, 6.6);
    const apronGeo = new THREE.BoxGeometry(11.4, 0.14, 6.3);
    disposableGeos.push(roadGeo, apronGeo);
    const road = new THREE.Mesh(roadGeo, this.roadMat);
    road.position.set(-2.7, -0.102, 0);
    road.receiveShadow = true;
    const apron = new THREE.Mesh(apronGeo, this.bridgeConcreteMat);
    apron.position.set(-2.7, -0.084, 0);
    apron.receiveShadow = true;
    lcGroup.add(road, apron);

    const postGeo = new THREE.BoxGeometry(0.26, 2.5, 0.26);
    // Align U axis along boom length before rotating upright so yellow-black diagonal stripes run cleanly
    const boomGeo = new THREE.BoxGeometry(5.8, 0.18, 0.14);
    boomGeo.rotateZ(Math.PI / 2);
    const counterGeo = new THREE.BoxGeometry(0.32, 0.55, 0.24);
    const lampLensGeo = new THREE.SphereGeometry(0.16, 10, 8);
    disposableGeos.push(postGeo, boomGeo, counterGeo, lampLensGeo);

    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x3b1111 });
    const beaconHaloMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: 0xff2b20,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposableMats.push(beaconMat, beaconHaloMat);

    const makeBarrier = (
      bx: number,
      bz: number,
    ): { pivot: THREE.Group; beacon: THREE.Mesh; halo: THREE.Sprite } => {
      const post = new THREE.Mesh(postGeo, this.darkMetalMat);
      post.position.set(bx, 1.18, bz);
      lcGroup.add(post);

      const beacon = new THREE.Mesh(lampLensGeo, beaconMat);
      beacon.position.set(bx, 2.52, bz);
      const halo = new THREE.Sprite(beaconHaloMat);
      halo.position.set(bx, 2.52, bz);
      halo.scale.set(1.9, 1.9, 1);
      lcGroup.add(beacon, halo);

      const pivot = new THREE.Group();
      pivot.position.set(bx, 1.18, bz);
      const boom = new THREE.Mesh(boomGeo, this.barrierYellowMat);
      boom.position.set(0, 2.85, 0);
      const counter = new THREE.Mesh(counterGeo, this.darkMetalMat);
      counter.position.set(0, -0.42, 0);
      pivot.add(boom, counter);
      pivot.rotation.x = 0.12;
      lcGroup.add(pivot);
      return { pivot, beacon, halo };
    };

    const rightGate = makeBarrier(-8.7, -3.55);
    const leftGate = makeBarrier(3.3, 3.55);

    // Gatekeeper cabin
    const cabinGeo = new THREE.BoxGeometry(2.8, 2.6, 2.8);
    const roofGeo = new THREE.ConeGeometry(2.4, 1.0, 4);
    roofGeo.rotateY(Math.PI / 4);
    disposableGeos.push(cabinGeo, roofGeo);

    const cabin = new THREE.Mesh(cabinGeo, this.houseWallMat);
    cabin.position.set(7.4, 1.0, -5.9);
    cabin.castShadow = true;
    const roof = new THREE.Mesh(roofGeo, this.houseRoofMat);
    roof.position.set(7.4, 2.75, -5.9);
    lcGroup.add(cabin, roof);

    // Detailed Low-Poly Waiting Vehicles Behind the Phatak Gates
    const autoYellowMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.38 });
    const autoGreenMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.45 });
    const truckCabMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.4 });
    const truckBedMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.72 });
    const carMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.3 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: 0.9 });
    const vehGlassMat = new THREE.MeshStandardMaterial({ color: 0x0f1d2c, roughness: 0.1, metalness: 0.85 });
    const vehLightMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });
    disposableMats.push(
      autoYellowMat,
      autoGreenMat,
      truckCabMat,
      truckBedMat,
      carMat,
      tireMat,
      vehGlassMat,
      vehLightMat
    );

    const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 10);
    wheelGeo.rotateX(Math.PI / 2);
    const truckWheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.28, 10);
    truckWheelGeo.rotateX(Math.PI / 2);
    const autoTubGeo = new THREE.BoxGeometry(2.15, 0.74, 1.32);
    const autoCanopyGeo = new THREE.BoxGeometry(1.75, 0.78, 1.28);
    const autoWindshieldGeo = new THREE.BoxGeometry(0.1, 0.56, 1.12);
    const autoLampGeo = new THREE.BoxGeometry(0.08, 0.16, 0.2);

    const truckCabGeo = new THREE.BoxGeometry(2.0, 2.05, 2.25);
    const truckCargoGeo = new THREE.BoxGeometry(4.6, 2.35, 2.36);
    const truckWindshieldGeo = new THREE.BoxGeometry(0.1, 0.72, 1.95);

    const carBodyGeo = new THREE.BoxGeometry(4.1, 0.74, 1.78);
    const carCabinGeo = new THREE.BoxGeometry(2.15, 0.68, 1.6);
    const carWindshieldGeo = new THREE.BoxGeometry(2.24, 0.52, 1.54);

    disposableGeos.push(
      wheelGeo,
      truckWheelGeo,
      autoTubGeo,
      autoCanopyGeo,
      autoWindshieldGeo,
      autoLampGeo,
      truckCabGeo,
      truckCargoGeo,
      truckWindshieldGeo,
      carBodyGeo,
      carCabinGeo,
      carWindshieldGeo
    );

    // 1. Iconic Indian Yellow-Green Auto-Rickshaw (+X side facing -X toward tracks)
    const auto = new THREE.Group();
    const aBase = new THREE.Mesh(autoTubGeo, autoGreenMat);
    aBase.position.y = 0.62;
    const aTop = new THREE.Mesh(autoCanopyGeo, autoYellowMat);
    aTop.position.set(0.16, 1.35, 0);
    const aWs = new THREE.Mesh(autoWindshieldGeo, vehGlassMat);
    aWs.position.set(-0.76, 1.3, 0);
    aWs.rotation.z = -0.25;
    const aLamp = new THREE.Mesh(autoLampGeo, vehLightMat);
    aLamp.position.set(-1.08, 0.72, 0);
    const awFront = new THREE.Mesh(wheelGeo, tireMat);
    awFront.position.set(-0.82, 0.28, 0);
    const awRL = new THREE.Mesh(wheelGeo, tireMat);
    awRL.position.set(0.74, 0.28, -0.62);
    const awRR = new THREE.Mesh(wheelGeo, tireMat);
    awRR.position.set(0.74, 0.28, 0.62);
    auto.add(aBase, aTop, aWs, aLamp, awFront, awRL, awRR);
    auto.position.set(6.2, -0.032, 1.55);
    lcGroup.add(auto);

    // 2. Indian Cargo Truck behind Auto-Rickshaw (+X side facing -X)
    const truck = new THREE.Group();
    const tCab = new THREE.Mesh(truckCabGeo, truckCabMat);
    tCab.position.set(-1.25, 1.32, 0);
    const tWs = new THREE.Mesh(truckWindshieldGeo, vehGlassMat);
    tWs.position.set(-2.26, 1.65, 0);
    const tCargo = new THREE.Mesh(truckCargoGeo, truckBedMat);
    tCargo.position.set(2.15, 1.48, 0);
    for (const wx of [-1.4, 1.1, 3.2]) {
      for (const wz of [-1.05, 1.05]) {
        const tw = new THREE.Mesh(truckWheelGeo, tireMat);
        tw.position.set(wx, 0.46, wz);
        truck.add(tw);
      }
    }
    const tLampL = new THREE.Mesh(autoLampGeo, vehLightMat);
    tLampL.position.set(-2.26, 0.78, -0.78);
    const tLampR = tLampL.clone();
    tLampR.position.z = 0.78;
    truck.add(tCab, tWs, tCargo, tLampL, tLampR);
    truck.position.set(12.2, -0.032, 1.6);
    lcGroup.add(truck);

    // 3. Sedan Car waiting on -X side facing +X toward tracks
    const car = new THREE.Group();
    const cBody = new THREE.Mesh(carBodyGeo, carMat);
    cBody.position.y = 0.62;
    const cCab = new THREE.Mesh(carCabinGeo, carMat);
    cCab.position.set(-0.22, 1.24, 0);
    const cWs = new THREE.Mesh(carWindshieldGeo, vehGlassMat);
    cWs.position.set(-0.22, 1.24, 0);
    for (const cx of [-1.28, 1.28]) {
      for (const cz of [-0.84, 0.84]) {
        const cw = new THREE.Mesh(wheelGeo, tireMat);
        cw.position.set(cx, 0.28, cz);
        car.add(cw);
      }
    }
    car.add(cBody, cCab, cWs);
    car.position.set(-12.4, -0.032, -1.55);
    lcGroup.add(car);

    group.add(lcGroup);
    crossings.push({
      crossS,
      rightBoom: rightGate.pivot,
      leftBoom: leftGate.pivot,
      beaconLeft: leftGate.beacon,
      beaconRight: rightGate.beacon,
      beaconMat,
      beaconHaloLeft: leftGate.halo,
      beaconHaloRight: rightGate.halo,
      beaconHaloMat,
      angle: 0.12,
    });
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

    // 5. Curve Speed Limit Caution Boards placed cleanly at 350m zone transitions
    const firstZoneStart = Math.ceil((sStart + 5) / ZONE_LEN_M) * ZONE_LEN_M;
    for (let zStart = firstZoneStart; zStart < sEnd + 110; zStart += ZONE_LEN_M) {
      const signS = zStart - 95;
      if (signS < sStart || signS >= sEnd) continue;

      const limZone = this.spline.getZoneSpeedLimitKmh(zStart + 5);
      const limPrev = this.spline.getZoneSpeedLimitKmh(Math.max(0, zStart - 5));

      if (limZone < limPrev && limZone < 130) {
        const fHere = this.spline.sampleAt(signS);
        const tex = createSpeedBoardTexture(limZone);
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
    const blinkOn = Math.sin(performance.now() * 0.011) > 0;
    for (const chunk of this.chunks.values()) {
      for (const cr of chunk.crossings) {
        const shouldClose = trainS > cr.crossS - 290 && trainS < cr.crossS + 175;
        const targetAngle = shouldClose ? Math.PI * 0.48 : 0.12;
        cr.angle += (targetAngle - cr.angle) * Math.min(1, dt * 3.8);
        cr.rightBoom.rotation.x = cr.angle;
        cr.leftBoom.rotation.x = -cr.angle;

        const beaconLit = shouldClose && blinkOn;
        cr.beaconMat.color.setHex(beaconLit ? 0xff3b30 : 0x451212);
        cr.beaconHaloMat.opacity = beaconLit ? 0.9 : 0;
        cr.beaconHaloLeft.visible = beaconLit;
        cr.beaconHaloRight.visible = beaconLit;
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

  private buildGrassTuftGeo(): THREE.BufferGeometry {
    // 2 crossed tapered blades, 5 triangles per blade (10 tris total), dark green base -> dry yellow-green tips
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const addBlade = (yaw: number, lean: number, height: number) => {
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const nx = -sinY;
      const nz = cosY;

      const levels = [
        { y: 0.0, w: 0.048, z: 0.0, c: [0.16, 0.34, 0.1] },
        { y: height * 0.36, w: 0.036, z: lean * 0.28, c: [0.28, 0.46, 0.15] },
        { y: height * 0.72, w: 0.02, z: lean * 0.68, c: [0.45, 0.56, 0.21] },
        { y: height, w: 0.0, z: lean, c: [0.64, 0.68, 0.28] },
      ];

      const baseIdx = positions.length / 3;
      for (let i = 0; i < 3; i++) {
        const lv = levels[i];
        positions.push(
          -lv.w * cosY - lv.z * sinY,
          lv.y,
          -lv.w * sinY + lv.z * cosY,
          lv.w * cosY - lv.z * sinY,
          lv.y,
          lv.w * sinY + lv.z * cosY
        );
        normals.push(nx, 0.28, nz, nx, 0.28, nz);
        colors.push(lv.c[0], lv.c[1], lv.c[2], lv.c[0], lv.c[1], lv.c[2]);
      }
      const tip = levels[3];
      positions.push(-tip.z * sinY, tip.y, tip.z * cosY);
      normals.push(nx, 0.35, nz);
      colors.push(tip.c[0], tip.c[1], tip.c[2]);

      // 2 quads (4 tris) + 1 tapered tip tri = 5 tris per blade
      indices.push(baseIdx + 0, baseIdx + 1, baseIdx + 2);
      indices.push(baseIdx + 1, baseIdx + 3, baseIdx + 2);
      indices.push(baseIdx + 2, baseIdx + 3, baseIdx + 4);
      indices.push(baseIdx + 3, baseIdx + 5, baseIdx + 4);
      indices.push(baseIdx + 4, baseIdx + 5, baseIdx + 6);
    };

    addBlade(0.25, 0.08, 0.44);
    addBlade(1.82, 0.075, 0.39);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  }

  private updateGrassBelt(trainS: number): void {
    const centerBucket = Math.round(trainS / 18) * 18;
    const minS = Math.max(4, centerBucket - 96);
    const maxS = centerBucket + 168;
    this.lastGrassCenterS = centerBucket;

    const dummy = new THREE.Object3D();
    const fPos = new THREE.Vector3();
    const fTan = new THREE.Vector3();
    const fRight = new THREE.Vector3();
    const fUp = new THREE.Vector3();

    // Candidate track shoulder lanes avoiding rails & ballast center
    const lanes = [-10.5, -9.1, -8.0, -3.25, -2.55, 2.35, 3.4, 5.2, 7.6];
    let count = 0;

    for (let s = minS; s < maxS && count < MAX_GRASS_INSTANCES; s += 1.45) {
      const blockIdx = Math.floor(s / STATION_INTERVAL_M);
      const bStart = blockIdx * STATION_INTERVAL_M + 705;
      const bEnd = blockIdx * STATION_INTERVAL_M + 875;
      if (s >= bStart && s <= bEnd) continue;

      const crossS = blockIdx * STATION_INTERVAL_M + 1320;
      if (Math.abs(s - crossS) < 5.2) continue;

      const stS = FIRST_STATION_S + blockIdx * STATION_INTERVAL_M;
      const inStationLen = Math.abs(s - stS) < 118;

      this.spline.sampleInto(s, fPos, fTan, fRight, fUp);

      for (let li = 0; li < lanes.length && count < MAX_GRASS_INSTANCES; li++) {
        const laneOx = lanes[li];
        if (inStationLen && laneOx > 1.3) continue;

        const h1 = Math.sin(s * 1.37 + laneOx * 4.91) * 43758.5453;
        const r1 = h1 - Math.floor(h1);
        // Keep instances moderate and patchy along shoulders & sparse ballast edge wisps
        const isBallastEdge = laneOx >= -3.1 && laneOx <= 2.45;
        if (isBallastEdge ? r1 < 0.72 : r1 < 0.44) continue;

        const h2 = Math.sin(s * 2.71 - laneOx * 3.17) * 43758.5453;
        const r2 = h2 - Math.floor(h2);
        const h3 = Math.sin(s * 0.89 + laneOx * 7.13) * 43758.5453;
        const r3 = h3 - Math.floor(h3);

        const ox = laneOx + (r2 - 0.5) * 0.65;
        const pyLocal =
          ox >= -8.2 && ox <= 2.75
            ? Math.abs(ox) < 2.5 || Math.abs(ox - ADJACENT_TRACK_OFFSET) < 2.45
              ? -0.68
              : -0.72
            : ox >= -11.4 && ox <= 6.0
              ? -0.75
              : -0.82;

        dummy.position
          .copy(fPos)
          .addScaledVector(fRight, ox)
          .addScaledVector(fUp, pyLocal);
        dummy.rotation.set(0, r2 * Math.PI * 2, 0);
        const sVal = isBallastEdge ? 0.55 + r3 * 0.45 : 0.78 + r3 * 0.72;
        dummy.scale.set(sVal, sVal * (0.85 + r2 * 0.35), sVal);
        dummy.updateMatrix();
        this.grassInst.setMatrixAt(count, dummy.matrix);
        count++;
      }
    }

    this.grassInst.count = count;
    this.grassInst.instanceMatrix.needsUpdate = true;
  }

  public update(
    cameraPos: THREE.Vector3,
    trainPos: THREE.Vector3,
    trainS: number,
    activeStationIndex: number,
    stationCleared: boolean,
    dt: number
  ): void {
    this.grassTimeUniform.value += dt;
    this.updateStreaming(trainS);
    if (Math.abs(trainS - this.lastGrassCenterS) >= 14) {
      this.updateGrassBelt(trainS);
    }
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
