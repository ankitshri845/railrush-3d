import * as THREE from 'three';
import './style.css';
import { CameraController } from './camera/CameraController';
import { TrainPhysics } from './physics/TrainPhysics';
import { BOGIE_PIVOT_OFFSET, WDP4D } from './train/WDP4D';
import { HUD } from './ui/HUD';
import { Environment } from './world/Environment';
import { Station } from './world/Station';
import { TrackSpline } from './world/TrackSpline';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

function bootstrap(): void {
  const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();

  // camera.far = 260 paired with FogExp2 for smooth Android 60 FPS distance fade
  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.25,
    260
  );

  const spline = new TrackSpline();
  const environment = new Environment(scene, spline);
  const station = new Station(scene, spline);
  const loco = new WDP4D(scene);
  const physics = new TrainPhysics(spline);
  const camCtrl = new CameraController(canvas);

  const hud = new HUD(hudRoot, {
    onThrottleChange: (notch) => physics.setThrottle(notch),
    onBrakeHold: (held) => physics.setServiceBrake(held),
    onEmergencyBrakeToggle: () => physics.toggleEmergencyBrake(),
    onToggleCamera: () => {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    },
    onRestartRun: () => {
      physics.reset();
      hud.setThrottleUI(0);
      camCtrl.resetView();
    },
  });

  // Desktop keyboard shortcuts (handy for testing alongside Android touch controls)
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.key === 'w' || e.key === 'W' || e.key === 'ArrowUp') {
      physics.setThrottle(physics.throttleNotch + 1);
    } else if (e.key === 's' || e.key === 'S' || e.key === 'ArrowDown') {
      physics.setThrottle(physics.throttleNotch - 1);
    } else if (e.key === ' ' || e.key === 'b' || e.key === 'B') {
      physics.setServiceBrake(true);
    } else if (e.key === 'e' || e.key === 'E') {
      physics.toggleEmergencyBrake();
    } else if (e.key === 'c' || e.key === 'C') {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    } else if (e.key === 'r' || e.key === 'R') {
      physics.reset();
      hud.setThrottleUI(0);
      camCtrl.resetView();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'b' || e.key === 'B') {
      physics.setServiceBrake(false);
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(w, h, false);
  });

  // Pre-allocated math objects for zero-GC per-frame spline kinematics
  const fPos = new THREE.Vector3();
  const fTan = new THREE.Vector3();
  const fRight = new THREE.Vector3();
  const fUp = new THREE.Vector3();

  const rPos = new THREE.Vector3();
  const rTan = new THREE.Vector3();
  const rRight = new THREE.Vector3();
  const rUp = new THREE.Vector3();

  const bodyMid = new THREE.Vector3();
  const bodyFwd = new THREE.Vector3();
  const bodyRight = new THREE.Vector3();
  const bodyUp = new THREE.Vector3();
  const bodyBasis = new THREE.Matrix4();
  const invRootQuat = new THREE.Quaternion();
  const localBogieTan = new THREE.Vector3();

  let lastTime = performance.now();
  let elapsed = 0;

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    elapsed += dt;

    const telemetry = physics.step(dt);

    // Sample front & rear bogie pivots on the broad-gauge track spline
    spline.sampleInto(telemetry.s + BOGIE_PIVOT_OFFSET, fPos, fTan, fRight, fUp);
    spline.sampleInto(telemetry.s - BOGIE_PIVOT_OFFSET, rPos, rTan, rRight, rUp);

    bodyMid.addVectors(fPos, rPos).multiplyScalar(0.5);
    bodyFwd.subVectors(fPos, rPos).normalize();
    bodyRight.crossVectors(WORLD_UP, bodyFwd).normalize();
    bodyUp.crossVectors(bodyFwd, bodyRight).normalize();

    bodyBasis.makeBasis(bodyRight, bodyUp, bodyFwd);
    loco.root.position.copy(bodyMid);
    loco.root.quaternion.setFromRotationMatrix(bodyBasis);

    // Swivel both 3-axle Co-Co bogies independently to hug track curvature
    invRootQuat.copy(loco.root.quaternion).invert();
    localBogieTan.copy(fTan).applyQuaternion(invRootQuat);
    loco.frontBogie.rotation.y = Math.atan2(localBogieTan.x, localBogieTan.z);

    localBogieTan.copy(rTan).applyQuaternion(invRootQuat);
    loco.rearBogie.rotation.y = Math.atan2(localBogieTan.x, localBogieTan.z);

    loco.updateVisuals(
      dt,
      telemetry.speedMs,
      telemetry.throttleNotch,
      telemetry.rollRad,
      telemetry.bounceY,
      telemetry.swayX,
      telemetry.pitchRad,
      telemetry.emitSparks
    );

    camCtrl.update(camera, loco, dt);
    environment.update(camera.position, loco.root.position);
    station.update(elapsed);
    hud.update(telemetry);

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

bootstrap();
