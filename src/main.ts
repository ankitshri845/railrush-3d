import * as THREE from 'three';
import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { CameraController } from './camera/CameraController';
import { START_S, TrainPhysics } from './physics/TrainPhysics';
import { LHBTrainRake } from './train/LHBCoach';
import { BOGIE_PIVOT_OFFSET, WDP4D } from './train/WDP4D';
import { HUD } from './ui/HUD';
import { Environment, WeatherMode } from './world/Environment';
import { StationManager } from './world/Station';
import { TrackSpline } from './world/TrackSpline';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WEATHER_ORDER: WeatherMode[] = ['day', 'sunset', 'night', 'rain'];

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

  let weatherIdx = 0;

  const applyWeatherMode = (mode: WeatherMode) => {
    environment.setWeatherMode(mode);
    const isNight = mode === 'night';
    const isRain = mode === 'rain';
    const headlightLevel = isNight ? 1.0 : mode === 'sunset' || isRain ? 0.45 : 0.0;

    loco.setHeadlightIntensity(headlightLevel);
    lhbRake.setNightMode(isNight ? 1.0 : 0.0);
    stationManager.setNightMode(isNight);
    physics.setWetRail(isRain);
    sound.setRainAmbient(isRain);
  };

  applyWeatherMode('day');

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

  // Derailment rigid-body state for WDP-4D locomotive
  const locoDerailVel = new THREE.Vector3();
  const locoDerailAngVel = new THREE.Vector3();
  let derailGroundY = 0;
  const derailDq = new THREE.Quaternion();
  const derailEuler = new THREE.Euler();

  const snapTrainOnTrack = (anchorS: number) => {
    locoDerailVel.set(0, 0, 0);
    locoDerailAngVel.set(0, 0, 0);
    environment.reset(anchorS);
    stationManager.reset(anchorS);
    lhbRake.reset(anchorS);
    hud.setThrottleUI(0);
    camCtrl.resetView();
  };

  const resetAll = () => {
    spline.reset(START_S);
    physics.reset();
    snapTrainOnTrack(START_S);
  };

  const resetOnTrack = () => {
    const restoredS = physics.resetOnTrack();
    snapTrainOnTrack(restoredS);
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
    onHornHold: (held) => {
      sound.setHorn(held);
      physics.recordHorn(held);
    },
    onToggleCamera: () => {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    },
    onCycleWeather: () => {
      sound.unlock();
      weatherIdx = (weatherIdx + 1) % WEATHER_ORDER.length;
      const mode = WEATHER_ORDER[weatherIdx];
      applyWeatherMode(mode);
      return mode;
    },
    onToggleMute: () => {
      sound.unlock();
      return sound.toggleMute();
    },
    onToggleFullscreen: () => {
      void toggleFullscreenLandscape();
    },
    onContinueRoute: () => physics.continueToNextStation(),
    onResetOnTrack: resetOnTrack,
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
      physics.recordHorn(true);
    } else if (e.key === 'm' || e.key === 'M') {
      const muted = sound.toggleMute();
      hud.setMuteUI(muted);
    } else if (e.key === 'c' || e.key === 'C') {
      const mode = camCtrl.toggleMode();
      hud.setCameraLabel(mode);
    } else if (e.key === 'v' || e.key === 'V') {
      weatherIdx = (weatherIdx + 1) % WEATHER_ORDER.length;
      const mode = WEATHER_ORDER[weatherIdx];
      applyWeatherMode(mode);
      hud.setWeatherLabel(mode);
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
  const bogieBasis = new THREE.Matrix4();
  const bogieWorldQuat = new THREE.Quaternion();

  let lastTime = performance.now();
  let elapsed = 0;

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    elapsed += dt;

    const telemetry = physics.step(dt);

    if (telemetry.justDerailed) {
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(loco.root.quaternion).normalize();
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(loco.root.quaternion).normalize();
      derailGroundY = loco.root.position.y - 0.5;
      locoDerailVel
        .copy(fwd)
        .multiplyScalar(telemetry.speedMs * 0.9)
        .addScaledVector(right, telemetry.derailLateralSign * 5.2);
      locoDerailVel.y = 2.4;
      locoDerailAngVel.set(
        (Math.random() - 0.5) * 0.4,
        telemetry.derailLateralSign * 0.55,
        telemetry.derailLateralSign * 0.85
      );
      lhbRake.initDerailment(telemetry.speedMs, telemetry.derailLateralSign);
      sound.triggerCrash();
      camCtrl.triggerShake(1.0);
    }

    if (telemetry.outcome === 'derailed') {
      locoDerailVel.y -= 9.81 * dt;
      loco.root.position.addScaledVector(locoDerailVel, dt);
      if (loco.root.position.y < derailGroundY) {
        loco.root.position.y = derailGroundY;
        locoDerailVel.y = Math.abs(locoDerailVel.y) * 0.25;
        locoDerailVel.x *= Math.max(0, 1 - 2.6 * dt);
        locoDerailVel.z *= Math.max(0, 1 - 2.6 * dt);
        locoDerailAngVel.multiplyScalar(Math.max(0, 1 - 3.2 * dt));
      }
      derailEuler.set(
        locoDerailAngVel.x * dt,
        locoDerailAngVel.y * dt,
        locoDerailAngVel.z * dt
      );
      derailDq.setFromEuler(derailEuler);
      loco.root.quaternion.multiply(derailDq);

      lhbRake.stepDerailment(dt, derailGroundY);
      loco.updateVisuals(dt, 0, 0, 0, 0, 0, 0, 0, false);
    } else {
      // 1. Sample front & rear bogie pivots for WDP-4D
      spline.sampleInto(telemetry.s + BOGIE_PIVOT_OFFSET, fPos, fTan, fRight, fUp);
      spline.sampleInto(telemetry.s - BOGIE_PIVOT_OFFSET, rPos, rTan, rRight, rUp);

      bodyMid.addVectors(fPos, rPos).multiplyScalar(0.5);
      const halfChord = fPos.distanceTo(rPos) * 0.5;
      bodyFwd.subVectors(fPos, rPos).normalize();
      bodyRight.crossVectors(WORLD_UP, bodyFwd).normalize();
      bodyUp.crossVectors(bodyFwd, bodyRight).normalize();

      bodyBasis.makeBasis(bodyRight, bodyUp, bodyFwd);
      loco.root.position.copy(bodyMid);
      loco.root.quaternion.setFromRotationMatrix(bodyBasis);

      // Pin Co-Co bogies at exact chord endpoints & full 3D track orientation (flush wheel-rail contact)
      invRootQuat.copy(loco.root.quaternion).invert();

      loco.frontBogie.position.set(0, 0, halfChord);
      bogieBasis.makeBasis(fRight, fUp, fTan);
      bogieWorldQuat.setFromRotationMatrix(bogieBasis);
      loco.frontBogie.quaternion.copy(invRootQuat).multiply(bogieWorldQuat);

      loco.rearBogie.position.set(0, 0, -halfChord);
      bogieBasis.makeBasis(rRight, rUp, rTan);
      bogieWorldQuat.setFromRotationMatrix(bogieBasis);
      loco.rearBogie.quaternion.copy(invRootQuat).multiply(bogieWorldQuat);

      loco.updateVisuals(
        dt,
        telemetry.speedMs,
        telemetry.wheelSpinMs,
        telemetry.throttleNotch,
        telemetry.rollRad,
        telemetry.bounceY,
        telemetry.swayX,
        telemetry.pitchRad,
        telemetry.emitSparks
      );

      // 2. Update 6 LHB Express Coaches + dynamic world-space 3D couplers & gangways
      lhbRake.update(spline, loco, telemetry.s, telemetry.speedMs, dt, elapsed);
    }

    environment.update(
      camera.position,
      loco.root.position,
      telemetry.s,
      telemetry.stationIndex,
      telemetry.stationCleared,
      dt
    );
    stationManager.update(telemetry.s, elapsed);
    camCtrl.update(camera, loco, spline, telemetry.s, dt);
    sound.update(telemetry);
    hud.update(telemetry, dt);

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

bootstrap();
