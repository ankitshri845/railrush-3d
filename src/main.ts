import * as THREE from 'three';
import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { CameraController } from './camera/CameraController';
import { START_S, TrainPhysics } from './physics/TrainPhysics';
import { LHBTrainRake } from './train/LHBCoach';
import { BOGIE_PIVOT_OFFSET, WDP4D } from './train/WDP4D';
import { HUD } from './ui/HUD';
import { Environment } from './world/Environment';
import { StationManager } from './world/Station';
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
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();

  // camera.far = 300 paired with warm golden-hour FogExp2
  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.25,
    300
  );

  const spline = new TrackSpline();
  const environment = new Environment(scene, spline);
  const stationManager = new StationManager(scene, spline);
  const loco = new WDP4D(scene);
  const lhbRake = new LHBTrainRake(scene);
  lhbRake.reset(START_S);

  const physics = new TrainPhysics(spline);
  const sound = new SoundEngine();
  const camCtrl = new CameraController(canvas);

  const unlockAudio = () => sound.unlock();
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const toggleFullscreenLandscape = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        const orientation = screen.orientation as ScreenOrientation & {
          lock?: (type: string) => Promise<void>;
        };
        if (orientation?.lock) {
          await orientation.lock('landscape').catch(() => {});
        }
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore on browsers where fullscreen/orientation lock is unsupported
    }
  };

  const resetAll = () => {
    spline.reset();
    physics.reset();
    environment.reset();
    stationManager.reset();
    lhbRake.reset(START_S);
    hud.setThrottleUI(0);
    camCtrl.resetView();
  };

  const hud = new HUD(hudRoot, {
    onThrottleChange: (notch) => {
      sound.unlock();
      physics.setThrottle(notch);
    },
    onBrakeHold: (held) => {
      sound.unlock();
      physics.setServiceBrake(held);
    },
    onEmergencyBrakeToggle: () => {
      sound.unlock();
      physics.toggleEmergencyBrake();
    },
    onHornHold: (held) => sound.setHorn(held),
    onToggleCamera: () => {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    },
    onToggleMute: () => {
      sound.unlock();
      return sound.toggleMute();
    },
    onToggleFullscreen: () => {
      void toggleFullscreenLandscape();
    },
    onContinueRoute: () => physics.continueToNextStation(),
    onRestartRun: resetAll,
  });

  document.addEventListener('fullscreenchange', () => {
    hud.setFullscreenUI(Boolean(document.fullscreenElement));
  });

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
    } else if (e.key === 'h' || e.key === 'H') {
      sound.setHorn(true);
    } else if (e.key === 'm' || e.key === 'M') {
      const muted = sound.toggleMute();
      hud.setMuteUI(muted);
    } else if (e.key === 'c' || e.key === 'C') {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    } else if (e.key === 'r' || e.key === 'R') {
      resetAll();
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'b' || e.key === 'B') {
      physics.setServiceBrake(false);
    } else if (e.key === 'h' || e.key === 'H') {
      sound.setHorn(false);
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

    // 1. Sample front & rear bogie pivots for WDP-4D
    spline.sampleInto(telemetry.s + BOGIE_PIVOT_OFFSET, fPos, fTan, fRight, fUp);
    spline.sampleInto(telemetry.s - BOGIE_PIVOT_OFFSET, rPos, rTan, rRight, rUp);

    bodyMid.addVectors(fPos, rPos).multiplyScalar(0.5);
    bodyFwd.subVectors(fPos, rPos).normalize();
    bodyRight.crossVectors(WORLD_UP, bodyFwd).normalize();
    bodyUp.crossVectors(bodyFwd, bodyRight).normalize();

    bodyBasis.makeBasis(bodyRight, bodyUp, bodyFwd);
    loco.root.position.copy(bodyMid);
    loco.root.quaternion.setFromRotationMatrix(bodyBasis);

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

    // 2. Update 6 LHB Express Coaches behind WDP-4D
    lhbRake.update(spline, telemetry.s, telemetry.speedMs, dt, elapsed);

    // 3. Stream world chunks & stations, update camera, audio, and HUD
    environment.update(camera.position, loco.root.position, telemetry.s);
    stationManager.update(telemetry.s, elapsed);
    camCtrl.update(camera, loco, spline, telemetry.s, dt);
    sound.update(telemetry);
    hud.update(telemetry);

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

bootstrap();
