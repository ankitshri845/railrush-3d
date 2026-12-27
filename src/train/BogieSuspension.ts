import * as THREE from 'three';

export interface SuspensionSpringRef {
  mesh: THREE.Mesh;
  xSign: number;
  zSign: number;
  kind: 'primary' | 'secondary';
}

export interface SuspensionDamperRef {
  sleeve: THREE.Mesh;
  baseSleeveY: number;
  xSign: number;
  zSign: number;
  strokeM: number;
}

export interface BogieSuspensionRig {
  springs: SuspensionSpringRef[];
  dampers: SuspensionDamperRef[];
}

interface SharedSpringAssets {
  primaryGeo: THREE.TubeGeometry;
  secondaryGeo: THREE.TubeGeometry;
  locoSecondaryGeo: THREE.TubeGeometry;
  pistonGeo: THREE.CylinderGeometry;
  sleeveGeo: THREE.CylinderGeometry;
  capGeo: THREE.CylinderGeometry;
  axleBoxGeo: THREE.BoxGeometry;
  springSteelMat: THREE.MeshStandardMaterial;
  damperBodyMat: THREE.MeshStandardMaterial;
}

let cachedAssets: SharedSpringAssets | null = null;

function createHelixTubeGeometry(
  coilRadius: number,
  height: number,
  turns: number,
  wireRadius: number
): THREE.TubeGeometry {
  const pts: THREE.Vector3[] = [];
  const steps = Math.round(turns * 9);
  for (let i = 0; i <= steps; i++) {
    const frac = i / steps;
    const angle = frac * turns * Math.PI * 2;
    pts.push(
      new THREE.Vector3(
        Math.cos(angle) * coilRadius,
        frac * height,
        Math.sin(angle) * coilRadius
      )
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.TubeGeometry(curve, Math.max(22, steps), wireRadius, 5, false);
}

function getSharedAssets(): SharedSpringAssets {
  if (cachedAssets) return cachedAssets;

  const primaryGeo = createHelixTubeGeometry(0.088, 0.28, 4.2, 0.024);
  const secondaryGeo = createHelixTubeGeometry(0.115, 0.36, 4.5, 0.03);
  const locoSecondaryGeo = createHelixTubeGeometry(0.135, 0.42, 4.5, 0.034);

  const pistonGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.3, 6);
  const sleeveGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.22, 8);
  const capGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.035, 10);
  const axleBoxGeo = new THREE.BoxGeometry(0.32, 0.26, 0.32);

  const springSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b424d,
    metalness: 0.72,
    roughness: 0.36,
  });
  const damperBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.55,
    roughness: 0.42,
  });

  cachedAssets = {
    primaryGeo,
    secondaryGeo,
    locoSecondaryGeo,
    pistonGeo,
    sleeveGeo,
    capGeo,
    axleBoxGeo,
    springSteelMat,
    damperBodyMat,
  };
  return cachedAssets;
}

/**
 * Adds primary helical axle-box coil springs, heavy secondary bolster coils,
 * and vertical hydraulic shock dampers to a locomotive Co-Co bogie.
 */
export function attachLocoBogieSuspension(
  bogieGroup: THREE.Group,
  bogieZSign: number,
  wheelRadius: number,
  darkMat: THREE.Material,
  chromeMat: THREE.Material,
  rig: BogieSuspensionRig
): void {
  const assets = getSharedAssets();
  const axleZOffsets = [-1.92, 0, 1.92];

  for (const az of axleZOffsets) {
    const zSign = bogieZSign;
    for (const sx of [-1.08, 1.08]) {
      const box = new THREE.Mesh(assets.axleBoxGeo, darkMat);
      box.position.set(sx, wheelRadius, az);
      bogieGroup.add(box);

      const spring = new THREE.Mesh(assets.primaryGeo, assets.springSteelMat);
      spring.position.set(sx, wheelRadius + 0.12, az);
      bogieGroup.add(spring);

      rig.springs.push({
        mesh: spring,
        xSign: Math.sign(sx),
        zSign,
        kind: 'primary',
      });
    }
  }

  // Secondary heavy bolster helical coil springs & bolster brackets + vertical hydraulic dampers
  for (const sx of [-1.14, 1.14]) {
    const xSign = Math.sign(sx);
    for (const bz of [-0.52, 0.52]) {
      const seat = new THREE.Mesh(assets.capGeo, darkMat);
      seat.position.set(sx, 0.72, bz);
      bogieGroup.add(seat);

      const bolsterCoil = new THREE.Mesh(assets.locoSecondaryGeo, assets.springSteelMat);
      bolsterCoil.position.set(sx, 0.73, bz);
      bogieGroup.add(bolsterCoil);

      rig.springs.push({
        mesh: bolsterCoil,
        xSign,
        zSign: bogieZSign,
        kind: 'secondary',
      });
    }

    // Center vertical hydraulic shock absorber
    const piston = new THREE.Mesh(assets.pistonGeo, chromeMat);
    piston.position.set(sx, 0.85, 0);
    const sleeve = new THREE.Mesh(assets.sleeveGeo, assets.damperBodyMat);
    sleeve.position.set(sx, 1.01, 0);
    bogieGroup.add(piston, sleeve);

    rig.dampers.push({
      sleeve,
      baseSleeveY: 1.01,
      xSign,
      zSign: bogieZSign,
      strokeM: 0.14,
    });
  }
}

/**
 * Adds primary helical axle-box coil springs, secondary bolster coils, and hydraulic
 * shock dampers to an LHB Coach / BOXN Wagon 2-axle FIAT bogie.
 */
export function attachCoachBogieSuspension(
  bogieGroup: THREE.Group,
  bogieZSign: number,
  wheelRadius: number,
  darkMat: THREE.Material,
  chromeMat: THREE.Material,
  rig: BogieSuspensionRig
): void {
  const assets = getSharedAssets();

  for (const az of [-1.28, 1.28]) {
    for (const sx of [-1.05, 1.05]) {
      const box = new THREE.Mesh(assets.axleBoxGeo, darkMat);
      box.position.set(sx, wheelRadius, az);
      bogieGroup.add(box);

      const coil = new THREE.Mesh(assets.primaryGeo, assets.springSteelMat);
      coil.position.set(sx, wheelRadius + 0.08, az);
      coil.scale.set(0.88, 0.82, 0.88);
      bogieGroup.add(coil);

      rig.springs.push({
        mesh: coil,
        xSign: Math.sign(sx),
        zSign: bogieZSign,
        kind: 'primary',
      });
    }
  }

  // Secondary heavy bolster coil springs & central hydraulic shock dampers
  for (const sx of [-1.1, 1.1]) {
    const xSign = Math.sign(sx);
    for (const bz of [-0.32, 0.32]) {
      const seat = new THREE.Mesh(assets.capGeo, darkMat);
      seat.position.set(sx, 0.65, bz);
      bogieGroup.add(seat);

      const bolsterCoil = new THREE.Mesh(assets.secondaryGeo, assets.springSteelMat);
      bolsterCoil.position.set(sx, 0.66, bz);
      bogieGroup.add(bolsterCoil);

      rig.springs.push({
        mesh: bolsterCoil,
        xSign,
        zSign: bogieZSign,
        kind: 'secondary',
      });
    }

    const piston = new THREE.Mesh(assets.pistonGeo, chromeMat);
    piston.position.set(sx, 0.78, 0);
    const sleeve = new THREE.Mesh(assets.sleeveGeo, assets.damperBodyMat);
    sleeve.position.set(sx, 0.94, 0);
    bogieGroup.add(piston, sleeve);

    rig.dampers.push({
      sleeve,
      baseSleeveY: 0.94,
      xSign,
      zSign: bogieZSign,
      strokeM: 0.12,
    });
  }
}

/**
 * Updates 3D helical spring scale.y and hydraulic damper sleeve travel from live bounce,
 * acceleration squat / brake nose-dive pitch, curve outer-wheel roll, and static consist load.
 */
export function updateBogieSuspensionRig(
  rig: BogieSuspensionRig,
  bounceY: number,
  pitchRad: number,
  rollRad: number,
  staticLoadFrac: number
): void {
  const clampedLoad = Math.max(0, Math.min(1, staticLoadFrac));

  for (let i = 0; i < rig.springs.length; i++) {
    const sp = rig.springs[i];
    const isSec = sp.kind === 'secondary';
    const staticComp = clampedLoad * (isSec ? 0.16 : 0.08);
    const bounceComp = -bounceY * (isSec ? 2.5 : 1.5);
    const pitchComp = sp.zSign * pitchRad * (isSec ? 8.5 : 4.8);
    const rollComp = -sp.xSign * rollRad * (isSec ? 2.5 : 1.6);
    const scaleY = Math.max(0.56, Math.min(1.18, 1.0 - staticComp - bounceComp - pitchComp - rollComp));
    sp.mesh.scale.y = scaleY;
  }

  for (let i = 0; i < rig.dampers.length; i++) {
    const dp = rig.dampers[i];
    const staticComp = clampedLoad * 0.14;
    const bounceComp = -bounceY * 2.2;
    const pitchComp = dp.zSign * pitchRad * 7.5;
    const rollComp = -dp.xSign * rollRad * 2.2;
    const delta = Math.max(-0.4, Math.min(0.18, -(staticComp + bounceComp + pitchComp + rollComp)));
    dp.sleeve.position.y = dp.baseSleeveY + delta * dp.strokeM;
  }
}
