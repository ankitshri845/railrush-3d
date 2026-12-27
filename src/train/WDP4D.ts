import * as THREE from 'three';
import { HALF_GAUGE } from '../world/TrackSpline';
import {
  createChevronTexture,
  createLocoCabSideTexture,
  createLocoFrontNoseTexture,
  createLocoHoodSideTexture,
  createLocoPBRMaps,
  createSmokeParticleTexture,
  createSparkTexture,
  LOCO_PALETTES,
  LocoId,
} from '../world/ProceduralTextures';
import {
  attachLocoBogieSuspension,
  BogieSuspensionRig,
  updateBogieSuspensionRig,
} from './BogieSuspension';

export const WHEEL_RADIUS = 0.546;
export const BOGIE_PIVOT_OFFSET = 6.15;

interface SmokeParticle {
  mesh: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  baseScale: number;
  active: boolean;
}

interface SparkParticle {
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

/**
 * 100% Procedural Indian Railways Locomotive (supports WDP-4D ERS 40103, WDP-4D BGKT 40215,
 * and electric WAP-7 GZB 30218 with raised roof pantograph) + interactive Cab 1 driver's desk.
 */
export class WDP4D {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly frontBogie = new THREE.Group();
  public readonly rearBogie = new THREE.Group();

  public locoId: LocoId = 'wdp4d_ers';
  public isElectric = false;

  private readonly axles: THREE.Group[] = [];
  private readonly suspensionRig: BogieSuspensionRig = { springs: [], dampers: [] };
  private readonly coolingFans: THREE.Group[] = [];
  private readonly exhaustOrigin = new THREE.Vector3(0, 4.18, 0.9);
  private readonly exhaustWorldPos = new THREE.Vector3();

  // Swappable livery materials & cached textures
  private readonly lowerBodyMat: THREE.MeshStandardMaterial;
  private readonly upperCabMat: THREE.MeshStandardMaterial;
  private readonly roofMat: THREE.MeshStandardMaterial;
  private readonly hoodSideMat: THREE.MeshStandardMaterial;
  private readonly cabSideMat: THREE.MeshStandardMaterial;
  private readonly frontNoseMat: THREE.MeshStandardMaterial;
  private readonly liveryTextures = new Map<
    LocoId,
    { hood: THREE.CanvasTexture; cab: THREE.CanvasTexture; nose: THREE.CanvasTexture }
  >();

  // Diesel vs Electric roof/carbody assemblies
  private readonly dieselRoofGroup = new THREE.Group();
  private readonly electricRoofGroup = new THREE.Group();

  // Interactive Cab 1 interior controls & rain wipers
  private throttleLeverPivot: THREE.Group | null = null;
  private brakeLeverPivot: THREE.Group | null = null;
  private readonly cab1WiperPivots: THREE.Group[] = [];
  private cabGaugeCanvas: HTMLCanvasElement | null = null;
  private cabGaugeCtx: CanvasRenderingContext2D | null = null;
  private cabGaugeTex: THREE.CanvasTexture | null = null;
  private lastGaugeDraw = -1;
  private wiperPhase = 0;

  // Dynamic night/rain headlight SpotLight + volumetric beam cones
  private readonly headlightSpot: THREE.SpotLight;
  private readonly headlightTarget = new THREE.Object3D();
  private readonly headlightCones: THREE.Mesh[] = [];
  private readonly headlightConeMats: THREE.MeshBasicMaterial[] = [];
  private readonly frontHaloMat: THREE.SpriteMaterial | null = null;

  // Particle pools (exhaust smoke, derailment gravel dust, flange sparks)
  private readonly smokeParticles: SmokeParticle[] = [];
  private smokeAccum = 0;
  private readonly dustParticles: SmokeParticle[] = [];
  private dustAccum = 0;

  private readonly sparkGeo: THREE.BufferGeometry;
  private readonly sparkPositions: Float32Array;
  private readonly sparkPool: SparkParticle[] = [];
  private sparkAccum = 0;

  private wheelAngle = 0;
  private fanAngle = 0;
  private readonly tmpFwd = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.root.add(this.bodyGroup);

    // Pre-generate crisp canvas liveries & PBR maps for all 3 locomotives
    for (const id of ['wdp4d_ers', 'wdp4d_bgkt', 'wap7_gzb'] as LocoId[]) {
      this.liveryTextures.set(id, {
        hood: createLocoHoodSideTexture(id),
        cab: createLocoCabSideTexture(id),
        nose: createLocoFrontNoseTexture(id),
      });
    }
    const defaultTex = this.liveryTextures.get('wdp4d_ers')!;
    const pbrMaps = createLocoPBRMaps();
    const chevronTex = createChevronTexture();

    this.lowerBodyMat = new THREE.MeshStandardMaterial({
      color: 0xff621a,
      metalness: 0.34,
      roughness: 0.36,
      envMapIntensity: 1.15,
    });
    this.upperCabMat = new THREE.MeshStandardMaterial({
      color: 0xf8f0df,
      metalness: 0.24,
      roughness: 0.38,
      envMapIntensity: 1.1,
    });
    this.roofMat = new THREE.MeshStandardMaterial({
      color: 0x32373e,
      metalness: 0.52,
      roughness: 0.5,
      envMapIntensity: 1.0,
    });
    const chassisMat = new THREE.MeshStandardMaterial({
      color: 0x222529,
      metalness: 0.58,
      roughness: 0.52,
    });
    const bogieSteelMat = new THREE.MeshStandardMaterial({
      color: 0x2d3035,
      metalness: 0.64,
      roughness: 0.48,
    });
    const wheelSteelMat = new THREE.MeshStandardMaterial({
      color: 0x6a7078,
      metalness: 0.88,
      roughness: 0.22,
      envMapIntensity: 1.35,
    });
    const chromeMat = new THREE.MeshStandardMaterial({
      color: 0xdce1e8,
      metalness: 0.9,
      roughness: 0.18,
      envMapIntensity: 1.4,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x101e29,
      metalness: 0.9,
      roughness: 0.05,
      transparent: true,
      opacity: 0.56,
      envMapIntensity: 1.55,
    });
    const grilleMat = new THREE.MeshStandardMaterial({
      color: 0x17191c,
      metalness: 0.68,
      roughness: 0.45,
    });
    this.hoodSideMat = new THREE.MeshStandardMaterial({
      map: defaultTex.hood,
      bumpMap: pbrMaps.bumpMap,
      bumpScale: 0.015,
      roughnessMap: pbrMaps.roughnessMap,
      roughness: 0.92,
      metalness: 0.34,
      envMapIntensity: 1.15,
    });
    this.cabSideMat = new THREE.MeshStandardMaterial({
      map: defaultTex.cab,
      metalness: 0.32,
      roughness: 0.38,
      envMapIntensity: 1.15,
    });
    this.frontNoseMat = new THREE.MeshStandardMaterial({
      map: defaultTex.nose,
      metalness: 0.32,
      roughness: 0.38,
      envMapIntensity: 1.15,
    });
    const chevronMat = new THREE.MeshStandardMaterial({
      map: chevronTex,
      metalness: 0.25,
      roughness: 0.52,
    });

    this.buildUnderframe(chassisMat, bogieSteelMat);
    this.buildCentralHood(
      this.hoodSideMat,
      this.roofMat,
      this.lowerBodyMat,
      chromeMat,
      grilleMat
    );
    this.frontHaloMat = this.buildDualCabs(
      this.lowerBodyMat,
      this.upperCabMat,
      this.roofMat,
      chassisMat,
      chromeMat,
      glassMat,
      grilleMat,
      this.cabSideMat,
      this.frontNoseMat,
      chevronMat
    );
    this.buildWalkwayHandrails(chassisMat, this.upperCabMat);

    // WDP-4D / WAP-7 Twin-Beam Forward Headlight SpotLight + Volumetric Beam Cones
    this.headlightSpot = new THREE.SpotLight(0xfff1cc, 0, 125, Math.PI * 0.2, 0.55, 1.15);
    this.headlightSpot.position.set(0, 2.55, 10.62);
    this.headlightTarget.position.set(0, 0.2, 56);
    this.bodyGroup.add(this.headlightSpot, this.headlightTarget);
    this.headlightSpot.target = this.headlightTarget;

    const beamTex = this.createHeadlightBeamTexture();
    const coneGeo = new THREE.ConeGeometry(4.4, 34, 18, 1, true);
    coneGeo.translate(0, -17, 0);
    coneGeo.rotateX(-Math.PI / 2);

    for (const bx of [-0.14, 0.14]) {
      const coneMat = new THREE.MeshBasicMaterial({
        map: beamTex,
        color: 0xfff3d0,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(bx, 2.48, 10.6);
      cone.visible = false;
      this.bodyGroup.add(cone);
      this.headlightCones.push(cone);
      this.headlightConeMats.push(coneMat);
    }

    // Co-Co Bogies with 3D helical primary/secondary springs & dampers
    this.buildCoCoBogie(this.frontBogie, bogieSteelMat, wheelSteelMat, chassisMat, chromeMat, 1);
    this.buildCoCoBogie(this.rearBogie, bogieSteelMat, wheelSteelMat, chassisMat, chromeMat, -1);
    this.frontBogie.position.set(0, 0, BOGIE_PIVOT_OFFSET);
    this.rearBogie.position.set(0, 0, -BOGIE_PIVOT_OFFSET);
    this.root.add(this.frontBogie, this.rearBogie);

    // Diesel Exhaust Smoke Pool
    const smokeTex = createSmokeParticleTexture();
    for (let i = 0; i < 130; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.smokeParticles.push({
        mesh: sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        baseScale: 0.3,
        active: false,
      });
    }

    // Derailment Gravel & Embankment Dust Cloud Pool (rich earthy brown clouds)
    const dustColors = [0x7a5b3e, 0x8d6a49, 0x6b4e33];
    for (let i = 0; i < 96; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: dustColors[i % dustColors.length],
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.dustParticles.push({
        mesh: sprite,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        baseScale: 1.25,
        active: false,
      });
    }

    // Wheel-Rail Spark Pool
    const sparkCount = 120;
    this.sparkPositions = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      this.sparkPositions[i * 3 + 1] = -999;
      this.sparkPool.push({
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.35,
        active: false,
      });
    }
    this.sparkGeo = new THREE.BufferGeometry();
    this.sparkGeo.setAttribute('position', new THREE.BufferAttribute(this.sparkPositions, 3));
    const sparkMat = new THREE.PointsMaterial({
      map: createSparkTexture(),
      size: 0.44,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      color: 0xffb347,
    });
    const sparkPoints = new THREE.Points(this.sparkGeo, sparkMat);
    sparkPoints.frustumCulled = false;
    scene.add(sparkPoints);

    scene.add(this.root);
    this.setLocoModel('wdp4d_ers');
  }

  public setLocoModel(id: LocoId): void {
    this.locoId = id;
    const pal = LOCO_PALETTES[id];
    const tex = this.liveryTextures.get(id)!;
    this.isElectric = pal.isElectric;

    this.lowerBodyMat.color.set(pal.lowerBody);
    this.upperCabMat.color.set(pal.upperCab);
    this.roofMat.color.set(pal.roof);

    this.hoodSideMat.map = tex.hood;
    this.hoodSideMat.needsUpdate = true;
    this.cabSideMat.map = tex.cab;
    this.cabSideMat.needsUpdate = true;
    this.frontNoseMat.map = tex.nose;
    this.frontNoseMat.needsUpdate = true;

    this.dieselRoofGroup.visible = !this.isElectric;
    this.electricRoofGroup.visible = this.isElectric;

    if (this.isElectric) {
      for (const p of this.smokeParticles) {
        p.active = false;
        p.mesh.visible = false;
      }
    }
  }

  private createHeadlightBeamTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, 'rgba(255, 248, 220, 0.72)');
    grad.addColorStop(0.35, 'rgba(255, 242, 196, 0.25)');
    grad.addColorStop(1, 'rgba(255, 236, 180, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 128);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  public setHeadlightIntensity(level: number): void {
    // level: 0 = daylight subtle, 0.45 = sunset/rain, 1.0 = full night beam
    this.headlightSpot.intensity = level > 0.7 ? 88 : level > 0.2 ? 28 : 0;
    const coneAlpha = level > 0.7 ? 0.22 : level > 0.2 ? 0.08 : 0;
    for (let i = 0; i < this.headlightCones.length; i++) {
      this.headlightCones[i].visible = coneAlpha > 0.01;
      this.headlightConeMats[i].opacity = coneAlpha;
    }
    if (this.frontHaloMat) {
      this.frontHaloMat.opacity = 0.52 + level * 0.46;
    }
  }

  private buildUnderframe(chassisMat: THREE.Material, tankMat: THREE.Material): void {
    // Main heavy steel underframe deck (y = 1.08 to 1.36 m)
    const sillGeo = new THREE.BoxGeometry(3.04, 0.28, 21.1);
    const sill = new THREE.Mesh(sillGeo, chassisMat);
    sill.position.set(0, 1.22, 0);
    sill.castShadow = true;
    sill.receiveShadow = true;
    this.bodyGroup.add(sill);

    // Side deck skirts
    const skirtGeo = new THREE.BoxGeometry(3.08, 0.12, 21.15);
    const skirt = new THREE.Mesh(skirtGeo, chassisMat);
    skirt.position.set(0, 1.36, 0);
    this.bodyGroup.add(skirt);

    // Central heavy diesel fuel tank slung between bogies (z = -2.35 to +2.35 m)
    const tankBodyGeo = new THREE.BoxGeometry(2.1, 0.72, 4.1);
    const tankBody = new THREE.Mesh(tankBodyGeo, tankMat);
    tankBody.position.set(0, 0.72, 0);
    tankBody.castShadow = true;
    this.bodyGroup.add(tankBody);

    // Rounded lower fuel tank belly cylinders
    const bellyGeo = new THREE.CylinderGeometry(0.46, 0.46, 4.1, 12);
    bellyGeo.rotateX(Math.PI / 2);
    for (const bx of [-0.62, 0.62]) {
      const belly = new THREE.Mesh(bellyGeo, tankMat);
      belly.position.set(bx, 0.56, 0);
      this.bodyGroup.add(belly);
    }

    // Battery / equipment boxes flanking the fuel tank
    const batBoxGeo = new THREE.BoxGeometry(2.35, 0.64, 1.05);
    for (const bz of [-2.65, 2.65]) {
      const box = new THREE.Mesh(batBoxGeo, chassisMat);
      box.position.set(0, 0.76, bz);
      box.castShadow = true;
      this.bodyGroup.add(box);
    }

    // Twin horizontal air brake reservoirs on both sides above fuel tank
    const resGeo = new THREE.CylinderGeometry(0.21, 0.21, 1.65, 12);
    resGeo.rotateX(Math.PI / 2);
    for (const sx of [-1.18, 1.18]) {
      for (const sz of [-1.1, 1.1]) {
        const res = new THREE.Mesh(resGeo, tankMat);
        res.position.set(sx, 1.02, sz);
        this.bodyGroup.add(res);
      }
    }
  }

  private buildCentralHood(
    hoodSideMat: THREE.Material,
    darkRoofMat: THREE.Material,
    orangeMat: THREE.Material,
    chromeMat: THREE.Material,
    grilleMat: THREE.Material
  ): void {
    const hoodLen = 15.6;
    const hoodW = 2.26;
    const hoodH = 2.48;

    const hoodGeo = new THREE.BoxGeometry(hoodW, hoodH, hoodLen);
    const hood = new THREE.Mesh(hoodGeo, [
      hoodSideMat,
      hoodSideMat,
      darkRoofMat,
      orangeMat,
      darkRoofMat,
      darkRoofMat,
    ]);
    hood.position.set(0, 1.38 + hoodH * 0.5, 0);
    hood.castShadow = true;
    hood.receiveShadow = true;
    this.bodyGroup.add(hood);

    // Diesel-specific flared radiator roof + 3 cooling fans + exhaust stack
    this.bodyGroup.add(this.dieselRoofGroup);
    const flareShape = new THREE.Shape();
    flareShape.moveTo(-1.12, 3.48);
    flareShape.lineTo(-1.32, 3.82);
    flareShape.quadraticCurveTo(0, 4.14, 1.32, 3.82);
    flareShape.lineTo(1.12, 3.48);
    flareShape.closePath();

    const flareGeo = new THREE.ExtrudeGeometry(flareShape, {
      depth: 9.4,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.06,
      bevelSegments: 2,
      curveSegments: 8,
    });
    flareGeo.translate(0, 0, -4.7);
    const flareRoof = new THREE.Mesh(flareGeo, darkRoofMat);
    flareRoof.position.set(0, 0, -0.4);
    flareRoof.castShadow = true;
    this.dieselRoofGroup.add(flareRoof);

    // Rounded longitudinal hood top spine along forward & rear ends
    const hoodCrownShape = new THREE.Shape();
    hoodCrownShape.moveTo(-1.12, 3.74);
    hoodCrownShape.quadraticCurveTo(0, 4.04, 1.12, 3.74);
    hoodCrownShape.lineTo(1.12, 3.68);
    hoodCrownShape.lineTo(-1.12, 3.68);
    hoodCrownShape.closePath();
    const hoodCrownGeo = new THREE.ExtrudeGeometry(hoodCrownShape, {
      depth: 15.2,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.04,
      bevelSegments: 2,
      curveSegments: 6,
    });
    hoodCrownGeo.translate(0, 0, -7.6);
    const hoodCrown = new THREE.Mesh(hoodCrownGeo, darkRoofMat);
    this.dieselRoofGroup.add(hoodCrown);

    const rearGrille = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.14, 3.2), grilleMat);
    rearGrille.position.set(0, 3.94, -5.6);
    this.dieselRoofGroup.add(rearGrille);

    const shroudGeo = new THREE.CylinderGeometry(0.68, 0.72, 0.22, 18, 1, true);
    const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.14, 12);
    const bladeGeo = new THREE.BoxGeometry(0.16, 0.03, 0.56);
    const ringGeo = new THREE.TorusGeometry(0.66, 0.04, 8, 20);
    ringGeo.rotateX(Math.PI / 2);

    for (const fz of [-2.85, -1.15, 3.05]) {
      const shroud = new THREE.Mesh(shroudGeo, darkRoofMat);
      shroud.position.set(0, 4.08, fz);
      this.dieselRoofGroup.add(shroud);

      const ring = new THREE.Mesh(ringGeo, grilleMat);
      ring.position.set(0, 4.18, fz);
      this.dieselRoofGroup.add(ring);

      const fanGroup = new THREE.Group();
      fanGroup.position.set(0, 4.06, fz);
      fanGroup.add(new THREE.Mesh(hubGeo, chromeMat));
      for (let b = 0; b < 6; b++) {
        const blade = new THREE.Mesh(bladeGeo, chromeMat);
        const angle = (b * Math.PI) / 3;
        blade.position.set(Math.sin(angle) * 0.34, 0, Math.cos(angle) * 0.34);
        blade.rotation.y = angle;
        blade.rotation.x = 0.25;
        fanGroup.add(blade);
      }
      this.dieselRoofGroup.add(fanGroup);
      this.coolingFans.push(fanGroup);
    }

    const stack = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.28, 0.84), grilleMat);
    stack.position.set(0, 4.08, 0.9);
    this.dieselRoofGroup.add(stack);

    // Electric WAP-7 Full-Width Carbody Shell + Beveled Curved Roof + Raised Pantograph
    this.bodyGroup.add(this.electricRoofGroup);
    this.electricRoofGroup.visible = false;

    const elecBody = new THREE.Mesh(new THREE.BoxGeometry(2.92, 2.62, 15.6), [
      hoodSideMat,
      hoodSideMat,
      darkRoofMat,
      orangeMat,
      darkRoofMat,
      darkRoofMat,
    ]);
    elecBody.position.set(0, 2.68, 0);
    elecBody.castShadow = true;
    this.electricRoofGroup.add(elecBody);

    const elecRoofShape = new THREE.Shape();
    elecRoofShape.moveTo(-1.45, 3.92);
    elecRoofShape.quadraticCurveTo(0, 4.26, 1.45, 3.92);
    elecRoofShape.lineTo(1.45, 3.84);
    elecRoofShape.lineTo(-1.45, 3.84);
    elecRoofShape.closePath();
    const elecRoofGeo = new THREE.ExtrudeGeometry(elecRoofShape, {
      depth: 15.2,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.06,
      bevelSegments: 2,
      curveSegments: 8,
    });
    elecRoofGeo.translate(0, 0, -7.6);
    const elecRoof = new THREE.Mesh(elecRoofGeo, darkRoofMat);
    elecRoof.castShadow = true;
    this.electricRoofGroup.add(elecRoof);

    // High-voltage roof busbar + ceramic insulators
    const insulMat = new THREE.MeshStandardMaterial({ color: 0x7c2d12, roughness: 0.45 });
    const insulGeo = new THREE.CylinderGeometry(0.08, 0.1, 0.26, 8);
    for (const iz of [-5.2, -2.6, 0, 2.6, 5.2]) {
      const ins = new THREE.Mesh(insulGeo, insulMat);
      ins.position.set(0, 4.32, iz);
      this.electricRoofGroup.add(ins);
    }
    const busbar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 10.6, 6), chromeMat);
    busbar.rotation.x = Math.PI / 2;
    busbar.position.set(0, 4.44, 0);
    this.electricRoofGroup.add(busbar);

    // Build 2 roof pantographs (rear raised to 5.75 m, front folded)
    const pantoArmMat = new THREE.MeshStandardMaterial({
      color: 0xd94624,
      metalness: 0.55,
      roughness: 0.35,
    });
    const buildPantograph = (zCenter: number, raised: boolean) => {
      const panto = new THREE.Group();
      panto.position.set(0, 4.26, zCenter);

      const base = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.1, 1.35), grilleMat);
      panto.add(base);

      if (raised) {
        const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.18, 0.08), pantoArmMat);
        lowerArm.position.set(0, 0.52, -0.35);
        lowerArm.rotation.x = 0.65;

        const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.15, 0.06), pantoArmMat);
        upperArm.position.set(0, 1.18, -0.25);
        upperArm.rotation.x = -0.68;

        const collectorBar = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.05, 0.24), chromeMat);
        collectorBar.position.set(0, 1.54, 0.12);

        const hornTipGeo = new THREE.BoxGeometry(0.28, 0.04, 0.18);
        for (const hx of [-0.94, 0.94]) {
          const tip = new THREE.Mesh(hornTipGeo, pantoArmMat);
          tip.position.set(hx, 1.48, 0.12);
          tip.rotation.z = hx > 0 ? -0.45 : 0.45;
          panto.add(tip);
        }
        panto.add(lowerArm, upperArm, collectorBar);
      } else {
        const folded = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 1.2), pantoArmMat);
        folded.position.set(0, 0.16, 0);
        panto.add(folded);
      }
      this.electricRoofGroup.add(panto);
    };

    buildPantograph(-4.6, true);
    buildPantograph(4.6, false);
  }

  private buildDualCabs(
    orangeMat: THREE.Material,
    creamMat: THREE.Material,
    darkRoofMat: THREE.Material,
    chassisMat: THREE.Material,
    chromeMat: THREE.Material,
    glassMat: THREE.Material,
    grilleMat: THREE.Material,
    cabSideMat: THREE.Material,
    frontNoseMat: THREE.Material,
    chevronMat: THREE.Material
  ): THREE.SpriteMaterial | null {
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff3d0,
      emissiveIntensity: 3.2,
      roughness: 0.15,
    });
    const whiteMarkerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xeef8ff,
      emissiveIntensity: 2.2,
    });
    const redMarkerMat = new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 2.2,
    });
    const dashMat = new THREE.MeshStandardMaterial({
      color: 0x1d2126,
      roughness: 0.8,
    });

    let frontHaloMatOut: THREE.SpriteMaterial | null = null;

    const buildOneCab = (dir: 1 | -1) => {
      const cab = new THREE.Group();
      const isFront = dir === 1;

      // Lower front nose apron with rounded vertical corners & sloped aerodynamic brow fairing
      const noseGeo = new THREE.BoxGeometry(2.84, 1.06, 2.74);
      const nose = new THREE.Mesh(noseGeo, [
        cabSideMat,
        cabSideMat,
        creamMat,
        orangeMat,
        frontNoseMat,
        orangeMat,
      ]);
      nose.position.set(0, 1.92, 1.38);
      nose.castShadow = true;
      cab.add(nose);

      const bullnoseGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.06, 10);
      for (const bx of [-1.36, 1.36]) {
        const corner = new THREE.Mesh(bullnoseGeo, orangeMat);
        corner.position.set(bx, 1.92, 2.66);
        cab.add(corner);
      }

      // Sloped beveled transition deck from cab windshield base down to nose tip
      const browShape = new THREE.Shape();
      browShape.moveTo(2.15, 2.44);
      browShape.lineTo(2.58, 2.58);
      browShape.lineTo(2.8, 2.38);
      browShape.lineTo(2.15, 2.32);
      browShape.closePath();
      const browGeo = new THREE.ExtrudeGeometry(browShape, {
        depth: 2.72,
        bevelEnabled: true,
        bevelThickness: 0.08,
        bevelSize: 0.04,
        bevelSegments: 2,
      });
      // Shape is in (Z, Y) -> rotateY(-PI/2) maps +X_shape -> +Z, +Z_depth -> -X
      browGeo.rotateY(-Math.PI / 2);
      browGeo.translate(1.36, 0, 0);
      const browMesh = new THREE.Mesh(browGeo, creamMat);
      browMesh.castShadow = true;
      cab.add(browMesh);

      // Sloped upper cab side walls
      const sideWallGeo = new THREE.BoxGeometry(0.14, 1.48, 2.55);
      for (const sx of [-1.45, 1.45]) {
        const wall = new THREE.Mesh(sideWallGeo, creamMat);
        wall.position.set(sx, 3.2, 1.25);
        wall.castShadow = true;
        cab.add(wall);

        const winFrame = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 0.72, 1.35),
          grilleMat
        );
        winFrame.position.set(sx, 3.36, 1.05);
        cab.add(winFrame);

        const sideGlass = new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.62, 1.24),
          glassMat
        );
        sideGlass.position.set(sx, 3.36, 1.05);
        cab.add(sideGlass);
      }

      const bulkhead = new THREE.Mesh(
        new THREE.BoxGeometry(2.92, 1.5, 0.14),
        dashMat
      );
      bulkhead.position.set(0, 3.2, 0.08);
      cab.add(bulkhead);

      const desk = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.36, 0.56), dashMat);
      desk.position.set(0, 2.6, 2.12);
      cab.add(desk);

      if (isFront) {
        // Sloped instrument panel console on Cab 1 desk (visible in CAB view!)
        const consolePanel = new THREE.Mesh(
          new THREE.BoxGeometry(2.1, 0.16, 0.44),
          grilleMat
        );
        consolePanel.position.set(-0.2, 2.84, 2.16);
        consolePanel.rotation.x = -0.35;
        cab.add(consolePanel);

        // Bezel housing & glowing digital speedometer/notch screen angled toward driver
        const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.27, 0.05), dashMat);
        bezel.position.set(-0.56, 2.98, 2.12);
        bezel.rotation.x = 0.45;
        cab.add(bezel);

        this.cabGaugeCanvas = document.createElement('canvas');
        this.cabGaugeCanvas.width = 256;
        this.cabGaugeCanvas.height = 128;
        this.cabGaugeCtx = this.cabGaugeCanvas.getContext('2d')!;
        this.cabGaugeTex = new THREE.CanvasTexture(this.cabGaugeCanvas);
        this.cabGaugeTex.colorSpace = THREE.SRGBColorSpace;
        const screenGeo = new THREE.PlaneGeometry(0.47, 0.23);
        screenGeo.rotateY(Math.PI);
        const screenMat = new THREE.MeshBasicMaterial({ map: this.cabGaugeTex });
        const screen = new THREE.Mesh(screenGeo, screenMat);
        screen.position.set(-0.56, 2.995, 2.09);
        screen.rotation.x = 0.45;
        cab.add(screen);

        // Animated Throttle Lever (Notch 0..8)
        const leverBase = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.26), grilleMat);
        leverBase.position.set(-0.96, 2.89, 2.1);
        cab.add(leverBase);

        this.throttleLeverPivot = new THREE.Group();
        this.throttleLeverPivot.position.set(-0.96, 2.92, 2.1);
        const tStem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.22, 6), chromeMat);
        tStem.position.y = 0.11;
        const tKnob = new THREE.Mesh(
          new THREE.CylinderGeometry(0.032, 0.032, 0.1, 8),
          orangeMat
        );
        tKnob.rotation.z = Math.PI / 2;
        tKnob.position.y = 0.22;
        this.throttleLeverPivot.add(tStem, tKnob);
        this.throttleLeverPivot.rotation.x = -0.45;
        cab.add(this.throttleLeverPivot);

        // Animated Brake Lever
        const bBase = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.26), grilleMat);
        bBase.position.set(-0.18, 2.89, 2.1);
        cab.add(bBase);

        this.brakeLeverPivot = new THREE.Group();
        this.brakeLeverPivot.position.set(-0.18, 2.92, 2.1);
        const bStem = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.2, 6), chromeMat);
        bStem.position.y = 0.1;
        const bKnob = new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.03, 0.09, 8),
          redMarkerMat
        );
        bKnob.rotation.z = Math.PI / 2;
        bKnob.position.y = 0.2;
        this.brakeLeverPivot.add(bStem, bKnob);
        this.brakeLeverPivot.rotation.x = -0.3;
        cab.add(this.brakeLeverPivot);
      }

      // Smooth curved beveled Cab Roof (replaces stacked boxes)
      const cabRoofShape = new THREE.Shape();
      cabRoofShape.moveTo(-1.46, 3.88);
      cabRoofShape.quadraticCurveTo(0, 4.3, 1.46, 3.88);
      cabRoofShape.lineTo(1.46, 3.8);
      cabRoofShape.lineTo(-1.46, 3.8);
      cabRoofShape.closePath();

      const cabRoofGeo = new THREE.ExtrudeGeometry(cabRoofShape, {
        depth: 2.26,
        bevelEnabled: true,
        bevelThickness: 0.14,
        bevelSize: 0.06,
        bevelSegments: 3,
        curveSegments: 8,
      });
      const cabRoof = new THREE.Mesh(cabRoofGeo, creamMat);
      cabRoof.position.set(0, 0, 0.06);
      cabRoof.castShadow = true;
      cab.add(cabRoof);

      const wsGroup = new THREE.Group();
      wsGroup.position.set(0, 3.22, 2.48);
      wsGroup.rotation.x = -0.31;

      for (const px of [-1.38, 0, 1.38]) {
        const pillar = new THREE.Mesh(
          new THREE.BoxGeometry(0.16, 1.35, 0.16),
          creamMat
        );
        pillar.position.set(px, 0, 0);
        wsGroup.add(pillar);
      }
      const topHeader = new THREE.Mesh(
        new THREE.BoxGeometry(2.94, 0.2, 0.18),
        creamMat
      );
      topHeader.position.set(0, 0.62, 0);
      wsGroup.add(topHeader);

      const botHeader = new THREE.Mesh(
        new THREE.BoxGeometry(2.94, 0.18, 0.18),
        creamMat
      );
      botHeader.position.set(0, -0.62, 0);
      wsGroup.add(botHeader);

      for (const wx of [-0.68, 0.68]) {
        // Recessed reflective dark glass behind outer window molding & wipers
        const glass = new THREE.Mesh(
          new THREE.PlaneGeometry(1.16, 1.04),
          glassMat
        );
        glass.position.set(wx, 0, -0.025);
        wsGroup.add(glass);

        const frameTop = new THREE.Mesh(
          new THREE.BoxGeometry(1.2, 0.04, 0.05),
          grilleMat
        );
        frameTop.position.set(wx, 0.49, 0.04);
        const frameBot = frameTop.clone();
        frameBot.position.set(wx, -0.49, 0.04);
        const frameLeft = new THREE.Mesh(
          new THREE.BoxGeometry(0.04, 1.02, 0.05),
          grilleMat
        );
        frameLeft.position.set(wx - 0.58, 0, 0.04);
        const frameRight = frameLeft.clone();
        frameRight.position.set(wx + 0.58, 0, 0.04);
        wsGroup.add(frameTop, frameBot, frameLeft, frameRight);

        for (let b = -0.48; b <= 0.48; b += 0.16) {
          const bar = new THREE.Mesh(
            new THREE.CylinderGeometry(0.008, 0.008, 0.96, 5),
            grilleMat
          );
          bar.position.set(wx + b, 0, 0.06);
          wsGroup.add(bar);
        }

        // Pivoted wiper arm (sweeps in Monsoon Rain!)
        const wiperPivot = new THREE.Group();
        wiperPivot.position.set(wx - 0.16, -0.46, 0.045);
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.026, 0.62, 0.02),
          grilleMat
        );
        blade.position.set(0, 0.31, 0);
        wiperPivot.add(blade);
        wiperPivot.rotation.z = -0.35;
        wsGroup.add(wiperPivot);
        if (isFront) {
          this.cab1WiperPivots.push(wiperPivot);
        }
      }
      cab.add(wsGroup);

      const acPod = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, 0.22, 0.85),
        darkRoofMat
      );
      acPod.position.set(0, 4.32, 1.45);
      cab.add(acPod);

      const hornGeo = new THREE.CylinderGeometry(0.075, 0.028, 0.48, 10);
      hornGeo.rotateX(Math.PI / 2);
      for (const hx of [-0.22, 0.04]) {
        const horn = new THREE.Mesh(hornGeo, chromeMat);
        horn.position.set(hx, 4.36, 2.02);
        cab.add(horn);
      }

      const browLight = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 0.1, 12),
        isFront ? headlightMat : grilleMat
      );
      browLight.rotation.x = Math.PI / 2;
      browLight.position.set(0, 4.08, 2.28);
      cab.add(browLight);

      const hlBox = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.24, 0.12),
        grilleMat
      );
      hlBox.position.set(0, 2.48, 2.75);
      cab.add(hlBox);

      const hlGeo = new THREE.CylinderGeometry(0.095, 0.095, 0.08, 14);
      hlGeo.rotateX(Math.PI / 2);
      for (const hx of [-0.13, 0.13]) {
        const hl = new THREE.Mesh(hlGeo, isFront ? headlightMat : grilleMat);
        hl.position.set(hx, 2.48, 2.78);
        cab.add(hl);
      }

      if (isFront) {
        frontHaloMatOut = new THREE.SpriteMaterial({
          map: createSparkTexture(),
          color: 0xfff5d4,
          transparent: true,
          opacity: 0.65,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const halo = new THREE.Sprite(frontHaloMatOut);
        halo.position.set(0, 2.48, 2.94);
        halo.scale.set(1.5, 0.92, 1);
        cab.add(halo);
      }

      const markerGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.06, 10);
      markerGeo.rotateX(Math.PI / 2);
      for (const mx of [-1.18, -0.96, 0.96, 1.18]) {
        const isInner = Math.abs(mx) < 1.05;
        const mMat = isFront
          ? isInner
            ? whiteMarkerMat
            : grilleMat
          : isInner
            ? grilleMat
            : redMarkerMat;
        const lamp = new THREE.Mesh(markerGeo, mMat);
        lamp.position.set(mx, 2.3, 2.76);
        cab.add(lamp);
      }

      // Buffer Beam, Side Buffers, Coupler Pocket & Cowcatcher
      const endBeam = new THREE.Mesh(
        new THREE.BoxGeometry(2.96, 0.65, 0.3),
        chassisMat
      );
      endBeam.position.set(0, 0.98, 2.78);
      cab.add(endBeam);

      const bufStalkGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.42, 10);
      bufStalkGeo.rotateX(Math.PI / 2);
      const bufHeadGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 14);
      bufHeadGeo.rotateX(Math.PI / 2);
      for (const bx of [-0.98, 0.98]) {
        const stalk = new THREE.Mesh(bufStalkGeo, chassisMat);
        stalk.position.set(bx, 1.02, 3.02);
        const head = new THREE.Mesh(bufHeadGeo, chromeMat);
        head.position.set(bx, 1.02, 3.22);
        cab.add(stalk, head);
      }

      // Lead cab has static front AAR coupler; rear cab pocket receives dynamic CBC coupler to Coach 1
      if (isFront) {
        const coupler = new THREE.Mesh(
          new THREE.BoxGeometry(0.32, 0.24, 0.55),
          chassisMat
        );
        coupler.position.set(0, 0.95, 3.12);
        cab.add(coupler);
      } else {
        const pocket = new THREE.Mesh(
          new THREE.BoxGeometry(0.34, 0.26, 0.22),
          chassisMat
        );
        pocket.position.set(0, 0.96, 2.92);
        cab.add(pocket);
      }

      const cowcatcher = new THREE.Mesh(
        new THREE.BoxGeometry(2.38, 0.44, 0.34),
        [chassisMat, chassisMat, chassisMat, chassisMat, chevronMat, chassisMat]
      );
      cowcatcher.position.set(0, 0.46, 2.78);
      cowcatcher.rotation.x = 0.22;
      cab.add(cowcatcher);

      cab.position.set(0, 0, dir * 7.8);
      if (dir === -1) {
        cab.rotation.y = Math.PI;
      }
      this.bodyGroup.add(cab);
    };

    buildOneCab(1);
    buildOneCab(-1);
    return frontHaloMatOut;
  }

  private buildWalkwayHandrails(
    postMat: THREE.Material,
    railMat: THREE.Material
  ): void {
    const postGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.98, 6);
    const railGeo = new THREE.CylinderGeometry(0.02, 0.02, 15.6, 6);
    railGeo.rotateX(Math.PI / 2);

    for (const sx of [-1.46, 1.46]) {
      const topRail = new THREE.Mesh(railGeo, railMat);
      topRail.position.set(sx, 2.34, 0);
      const midRail = new THREE.Mesh(railGeo, postMat);
      midRail.position.set(sx, 1.88, 0);
      this.bodyGroup.add(topRail, midRail);

      for (let z = -7.2; z <= 7.2; z += 1.8) {
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(sx, 1.86, z);
        this.bodyGroup.add(post);
      }
    }
  }

  private buildCoCoBogie(
    bogieGroup: THREE.Group,
    frameMat: THREE.Material,
    wheelMat: THREE.Material,
    darkMat: THREE.Material,
    chromeMat: THREE.Material,
    bogieZSign: number
  ): void {
    // Side cast-steel bogie frames
    const sideFrameGeo = new THREE.BoxGeometry(0.24, 0.46, 4.95);
    for (const sx of [-1.06, 1.06]) {
      const frame = new THREE.Mesh(sideFrameGeo, frameMat);
      frame.position.set(sx, 0.66, 0);
      frame.castShadow = true;
      bogieGroup.add(frame);
    }

    // Cross bolster
    const bolster = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.34, 1.25),
      darkMat
    );
    bolster.position.set(0, 0.88, 0);
    bogieGroup.add(bolster);

    // 3 Axles (Co-Co) + 6 steel flanged wheels
    const axleZOffsets = [-1.92, 0, 1.92];
    const shaftGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.85, 8);
    shaftGeo.rotateZ(Math.PI / 2);

    const treadGeo = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.14, 18);
    treadGeo.rotateZ(Math.PI / 2);

    const flangeGeo = new THREE.CylinderGeometry(
      WHEEL_RADIUS + 0.032,
      WHEEL_RADIUS + 0.032,
      0.03,
      18
    );
    flangeGeo.rotateZ(Math.PI / 2);

    for (const az of axleZOffsets) {
      const axle = new THREE.Group();
      axle.position.set(0, WHEEL_RADIUS, az);

      const shaft = new THREE.Mesh(shaftGeo, darkMat);
      axle.add(shaft);

      for (const wx of [-HALF_GAUGE, HALF_GAUGE]) {
        const wheel = new THREE.Mesh(treadGeo, wheelMat);
        wheel.position.set(wx, 0, 0);
        axle.add(wheel);

        const flange = new THREE.Mesh(flangeGeo, wheelMat);
        flange.position.set(wx + (wx > 0 ? -0.065 : 0.065), 0, 0);
        axle.add(flange);
      }

      bogieGroup.add(axle);
      this.axles.push(axle);
    }

    // Attach 3D working helical axle-box springs, bolster coils, and hydraulic shock dampers
    attachLocoBogieSuspension(
      bogieGroup,
      bogieZSign,
      WHEEL_RADIUS,
      darkMat,
      chromeMat,
      this.suspensionRig
    );
  }

  public updateVisuals(
    dt: number,
    speedMs: number,
    wheelSpinMs: number,
    throttleNotch: number,
    brakePressure: number,
    emergencyBrake: boolean,
    isRaining: boolean,
    rollRad: number,
    bounceY: number,
    swayX: number,
    pitchRad: number,
    emitSparks: boolean,
    emitBallastDust = false,
    sparkMultiplier = 1,
    staticLoadFrac = 0
  ): void {
    const loadSag = Math.max(0, Math.min(1, staticLoadFrac)) * 0.032;
    this.bodyGroup.position.set(swayX, bounceY - loadSag, 0);
    this.bodyGroup.rotation.set(pitchRad, 0, rollRad);

    updateBogieSuspensionRig(
      this.suspensionRig,
      bounceY,
      pitchRad,
      rollRad,
      staticLoadFrac
    );

    this.wheelAngle += (wheelSpinMs / WHEEL_RADIUS) * dt;
    for (let i = 0; i < this.axles.length; i++) {
      this.axles[i].rotation.x = this.wheelAngle;
    }

    if (!this.isElectric) {
      const fanSpeed = 5.5 + throttleNotch * 2.6;
      this.fanAngle += fanSpeed * dt;
      for (let i = 0; i < this.coolingFans.length; i++) {
        this.coolingFans[i].rotation.y = this.fanAngle + i * 1.1;
      }
    }

    // Animate interactive Cab 1 throttle & brake levers
    if (this.throttleLeverPivot) {
      const targetAngle = -0.45 + (throttleNotch / 8) * 0.92;
      this.throttleLeverPivot.rotation.x +=
        (targetAngle - this.throttleLeverPivot.rotation.x) * Math.min(1, dt * 14);
    }
    if (this.brakeLeverPivot) {
      const targetBrake = -0.3 + (emergencyBrake ? 0.85 : brakePressure * 0.68);
      this.brakeLeverPivot.rotation.x +=
        (targetBrake - this.brakeLeverPivot.rotation.x) * Math.min(1, dt * 14);
    }

    // Animate windshield wipers in Monsoon Rain Mode
    if (isRaining) {
      this.wiperPhase += dt * 4.8;
      const sweep = -0.15 + Math.sin(this.wiperPhase) * 0.56;
      for (const wp of this.cab1WiperPivots) {
        wp.rotation.z = sweep;
      }
    } else {
      for (const wp of this.cab1WiperPivots) {
        wp.rotation.z += (-0.35 - wp.rotation.z) * Math.min(1, dt * 8);
      }
    }

    // Refresh backlit cab speedometer screen at ~12 Hz
    this.lastGaugeDraw += dt;
    if (this.lastGaugeDraw >= 0.08 && this.cabGaugeCtx && this.cabGaugeTex) {
      this.lastGaugeDraw = 0;
      const ctx = this.cabGaugeCtx;
      ctx.fillStyle = '#09111a';
      ctx.fillRect(0, 0, 256, 128);
      ctx.strokeStyle = '#1e3a5f';
      ctx.lineWidth = 4;
      ctx.strokeRect(4, 4, 248, 120);

      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 16px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(LOCO_PALETTES[this.locoId].className, 16, 26);

      ctx.fillStyle = emergencyBrake ? '#ef4444' : brakePressure > 0.1 ? '#fb923c' : '#22c55e';
      ctx.textAlign = 'right';
      ctx.fillText(emergencyBrake ? 'E-BRK' : brakePressure > 0.1 ? 'BRAKE' : 'RUN', 240, 26);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 54px monospace';
      ctx.textAlign = 'left';
      ctx.fillText(String(Math.round(speedMs * 3.6)).padStart(3, '0'), 14, 92);

      ctx.font = 'bold 18px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('KM/H', 118, 92);

      ctx.fillStyle = throttleNotch > 0 ? '#fb923c' : '#94a3b8';
      ctx.font = '900 32px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(throttleNotch === 0 ? 'IDLE' : `N${throttleNotch}`, 240, 92);

      this.cabGaugeTex.needsUpdate = true;
    }

    this.updateSmoke(dt, speedMs, throttleNotch);
    this.updateDust(dt, speedMs, emitBallastDust);
    this.updateSparks(dt, Math.max(speedMs, wheelSpinMs), emitSparks, sparkMultiplier);
  }

  private updateSmoke(dt: number, speedMs: number, notch: number): void {
    if (!this.isElectric) {
      this.exhaustWorldPos.copy(this.exhaustOrigin);
      this.bodyGroup.localToWorld(this.exhaustWorldPos);

      this.tmpFwd.set(0, 0, 1).applyQuaternion(this.root.quaternion).normalize();

      // Light wispy idle/N0-2 -> thick billowing dark charcoal plume under N5-8 power
      const notchNorm = notch / 8;
      const rate = notch <= 2 ? 7 + notch * 3.0 : 14 + Math.pow(notch - 1.5, 1.32) * 5.2;
      this.smokeAccum += dt * rate;

      while (this.smokeAccum >= 1) {
        this.smokeAccum -= 1;
        const p = this.smokeParticles.find((item) => !item.active);
        if (p) {
          p.active = true;
          p.age = 0;
          p.maxAge = (notch <= 2 ? 0.95 : 1.25) + Math.random() * 0.7 + notch * 0.1;
          p.baseScale = (notch <= 2 ? 0.19 : 0.25) + notch * 0.048;
          p.mesh.visible = true;
          p.mesh.position.copy(this.exhaustWorldPos);
          p.mesh.position.x += (Math.random() - 0.5) * 0.1;
          p.mesh.position.z += (Math.random() - 0.5) * 0.1;

          const upBoost = 1.65 + notch * 0.45;
          p.vel
            .copy(this.tmpFwd)
            .multiplyScalar(speedMs * 0.34)
            .add(
              new THREE.Vector3(
                (Math.random() - 0.5) * (0.35 + notchNorm * 0.35),
                upBoost + Math.random() * 0.45,
                (Math.random() - 0.5) * (0.35 + notchNorm * 0.35)
              )
            );

          // Idle/N0-2 light wispy grey (0.68..0.58) -> N5-8 heavy dark soot (0.28..0.15)
          const shade =
            notch <= 2
              ? 0.68 - notch * 0.045
              : Math.max(0.15, 0.56 - (notch - 2) * 0.068);
          p.mesh.material.color.setRGB(shade, shade, shade * 1.03);
        }
      }
    }

    for (let i = 0; i < this.smokeParticles.length; i++) {
      const p = this.smokeParticles[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      const t = p.age / p.maxAge;
      p.mesh.position.addScaledVector(p.vel, dt);
      const drag = Math.max(0, 1 - 1.85 * dt);
      p.vel.x *= drag;
      p.vel.z *= drag;
      p.vel.y *= Math.max(0, 1 - 0.52 * dt);

      const scale = p.baseScale * (1 + t * (notch <= 2 ? 3.2 : 4.2));
      p.mesh.scale.set(scale, scale, 1);

      const peakAlpha =
        notch <= 2
          ? 0.09 + notch * 0.03
          : Math.min(0.56, 0.16 + (notch - 2) * 0.066);
      const envelope = Math.sin(Math.pow(t, 0.7) * Math.PI);
      p.mesh.material.opacity = peakAlpha * Math.max(0, envelope);
    }
  }

  public clearParticles(): void {
    this.smokeAccum = 0;
    this.dustAccum = 0;
    this.sparkAccum = 0;
    for (const p of this.smokeParticles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (const p of this.dustParticles) {
      p.active = false;
      p.mesh.visible = false;
    }
    for (let i = 0; i < this.sparkPool.length; i++) {
      this.sparkPool[i].active = false;
      this.sparkPositions[i * 3 + 1] = -999;
    }
    this.sparkGeo.attributes.position.needsUpdate = true;
  }

  private updateDust(dt: number, speedMs: number, emitDust: boolean): void {
    if (emitDust && speedMs > 0.6) {
      const rate = Math.min(72, 24 + speedMs * 2.1);
      this.dustAccum += dt * rate;
      while (this.dustAccum >= 1) {
        this.dustAccum -= 1;
        const p = this.dustParticles.find((item) => !item.active);
        if (!p) break;
        p.active = true;
        p.age = 0;
        p.maxAge = 1.15 + Math.random() * 0.85;
        p.baseScale = 1.15 + Math.random() * 0.85;
        p.mesh.visible = true;

        const bogie = Math.random() < 0.55 ? this.frontBogie : this.rearBogie;
        const side = (Math.random() < 0.5 ? -1 : 1) * (1.0 + Math.random() * 0.85);
        const worldPos = new THREE.Vector3(side, 0.2 + Math.random() * 0.35, (Math.random() - 0.5) * 6.0);
        bogie.localToWorld(worldPos);
        p.mesh.position.copy(worldPos);

        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion);
        p.vel
          .copy(right)
          .multiplyScalar((side > 0 ? 1 : -1) * (1.8 + Math.random() * 2.8));
        p.vel.y = 1.9 + Math.random() * 2.8;
      }
    }

    for (let i = 0; i < this.dustParticles.length; i++) {
      const p = this.dustParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const t = p.age / p.maxAge;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.max(0, 1 - 1.45 * dt));
      const scale = p.baseScale * (1 + t * 3.3);
      p.mesh.scale.set(scale, scale, 1);
      p.mesh.material.opacity = 0.64 * Math.sin(t * Math.PI);
    }
  }

  private updateSparks(
    dt: number,
    speedMs: number,
    emitSparks: boolean,
    multiplier = 1
  ): void {
    if (emitSparks && speedMs > 1.2) {
      this.sparkAccum += dt * 110 * multiplier;
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(this.root.quaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.root.quaternion);

      while (this.sparkAccum >= 1) {
        this.sparkAccum -= 1;
        const idx = this.sparkPool.findIndex((s) => !s.active);
        if (idx === -1) break;

        const sp = this.sparkPool[idx];
        sp.active = true;
        sp.age = 0;
        sp.maxAge = 0.22 + Math.random() * 0.22;

        // Emit from random bogie wheel-rail contact point
        const bogie = Math.random() < 0.5 ? this.frontBogie : this.rearBogie;
        const side = Math.random() < 0.5 ? -HALF_GAUGE : HALF_GAUGE;
        const axleZ = (Math.floor(Math.random() * 3) - 1) * 1.92;
        const worldContact = new THREE.Vector3(side, 0.06, axleZ);
        bogie.localToWorld(worldContact);

        this.sparkPositions[idx * 3] = worldContact.x;
        this.sparkPositions[idx * 3 + 1] = worldContact.y;
        this.sparkPositions[idx * 3 + 2] = worldContact.z;

        const outSign = side > 0 ? 1 : -1;
        sp.vel
          .copy(forward)
          .multiplyScalar(-speedMs * 0.35 - Math.random() * 3)
          .addScaledVector(right, outSign * (1.2 + Math.random() * 2.8));
        sp.vel.y = 1.4 + Math.random() * 2.8;
      }
    }

    let dirty = false;
    for (let i = 0; i < this.sparkPool.length; i++) {
      const sp = this.sparkPool[i];
      if (!sp.active) continue;
      dirty = true;
      sp.age += dt;
      if (sp.age >= sp.maxAge) {
        sp.active = false;
        this.sparkPositions[i * 3 + 1] = -999;
        continue;
      }
      sp.vel.y -= 9.8 * dt;
      this.sparkPositions[i * 3] += sp.vel.x * dt;
      this.sparkPositions[i * 3 + 1] += sp.vel.y * dt;
      this.sparkPositions[i * 3 + 2] += sp.vel.z * dt;
    }

    if (dirty || emitSparks) {
      this.sparkGeo.attributes.position.needsUpdate = true;
    }
  }
}
