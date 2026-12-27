import * as THREE from 'three';
import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { CameraController } from './camera/CameraController';
import { START_S, TrainPhysics } from './physics/TrainPhysics';
import { LHBTrainRake } from './train/LHBCoach';
import { BOGIE_PIVOT_OFFSET, WDP4D } from './train/WDP4D';
import { HUD } from './ui/HUD';
import {
  GraphicsPreset,
  loadPlayerStats,
  MainMenu,
  savePlayerStats,
} from './ui/MainMenu';
import { AITrainManager } from './world/AITrains';
import { Environment, WeatherMode } from './world/Environment';
import { LOCO_PALETTES, LocoId } from './world/ProceduralTextures';
import { StationManager } from './world/Station';
import { TrackSpline } from './world/TrackSpline';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WEATHER_ORDER: WeatherMode[] = ['day', 'sunset', 'night', 'rain'];

function bootstrap(): void {
  const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;
  const menuRoot = document.getElementById('menu-root') as HTMLElement;

  const stats = loadPlayerStats();
  let lastSavedScore = stats.highScore;
  let gameState: 'menu' | 'playing' = 'menu';

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const applyGraphicsPreset = (preset: GraphicsPreset) => {
    stats.graphics = preset;
    if (preset === 'low') {
      renderer.setPixelRatio(1.0);
      renderer.shadowMap.enabled = false;
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.shadowMap.enabled = true;
    }
    renderer.shadowMap.needsUpdate = true;
    savePlayerStats(stats);
  };
  applyGraphicsPreset(stats.graphics);

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(
    58,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.25,
    300
  );

  const spline = new TrackSpline();
  const environment = new Environment(scene, spline);
  environment.initPMREM(renderer);
  const stationManager = new StationManager(scene, spline);
  const aiTrains = new AITrainManager(scene);
  const loco = new WDP4D(scene);
  const lhbRake = new LHBTrainRake(scene);
  lhbRake.reset(START_S);

  const physics = new TrainPhysics(spline);
  const sound = new SoundEngine();
  sound.setVolume(stats.volume);
  const camCtrl = new CameraController(canvas);
  camCtrl.setShowcaseMode(true);

  let weatherIdx = 0;
  let currentWeather: WeatherMode = 'day';

  const applyWeatherMode = (mode: WeatherMode) => {
    currentWeather = mode;
    environment.setWeatherMode(mode);
    const isNight = mode === 'night';
    const isRain = mode === 'rain';
    const headlightLevel = isNight ? 1.0 : mode === 'sunset' || isRain ? 0.45 : 0.0;

    loco.setHeadlightIntensity(headlightLevel);
    lhbRake.setNightMode(isNight ? 1.0 : 0.0);
    aiTrains.setWeatherMode(mode);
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

  let prevDerailStage = 0;
  let focusVehicleIndex = 0;

  const snapTrainOnTrack = (anchorS: number, keepCamera = false) => {
    prevDerailStage = 0;
    focusVehicleIndex = 0;
    hud.setFocusIndex(0);
    loco.clearParticles();
    environment.reset(anchorS);
    stationManager.reset(anchorS);
    lhbRake.reset(anchorS);
    aiTrains.reset();
    hud.setThrottleUI(0);
    if (!keepCamera) {
      camCtrl.resetView();
    }
  };

  const resetAll = (keepCamera = false) => {
    spline.reset(START_S);
    physics.reset();
    snapTrainOnTrack(START_S, keepCamera);
  };

  const resetOnTrack = () => {
    const restoredS = physics.resetOnTrack();
    snapTrainOnTrack(restoredS);
  };

  const applySelectedLoco = (id: LocoId) => {
    stats.selectedLoco = id;
    savePlayerStats(stats);
    const isElectric = id === 'wap7_gzb';
    loco.setLocoModel(id);
    physics.setElectricLoco(isElectric);
    sound.setElectricLoco(isElectric);
    const pal = LOCO_PALETTES[id];
    hud.setLocoLabel(`${pal.className} ${pal.shed} #${pal.roadNumber}`);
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
    onFocusVehicle: (index) => {
      focusVehicleIndex = index;
      camCtrl.setFocusIndex(index);
      hud.setCameraLabel(camCtrl.mode);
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
    onOpenMenu: () => {
      gameState = 'menu';
      focusVehicleIndex = 0;
      physics.setThrottle(0);
      physics.setServiceBrake(false);
      sound.setHorn(false);
      savePlayerStats(stats);
      hud.setVisible(false);
      mainMenu.syncStats(stats);
      mainMenu.setVisible(true);
      camCtrl.setShowcaseMode(true);
    },
    onContinueRoute: () => physics.continueToNextStation(),
    onResetOnTrack: resetOnTrack,
    onRestartRun: () => resetAll(),
  });

  const mainMenu = new MainMenu(menuRoot, stats, {
    onSelectLoco: (id) => {
      sound.unlock();
      applySelectedLoco(id);
    },
    onPlayRoute: () => {
      sound.unlock();
      gameState = 'playing';
      resetAll(true);
      mainMenu.setVisible(false);
      hud.setVisible(true);
      hud.setCameraLabel('chase');
      camCtrl.setShowcaseMode(false);
    },
    onGraphicsChange: (preset) => applyGraphicsPreset(preset),
    onVolumeChange: (vol) => {
      stats.volume = vol;
      sound.setVolume(vol);
      savePlayerStats(stats);
    },
  });

  applySelectedLoco(stats.selectedLoco);
  hud.setVisible(false);
  mainMenu.setVisible(true);

  document.addEventListener('fullscreenchange', () => {
    hud.setFullscreenUI(Boolean(document.fullscreenElement));
  });

  window.addEventListener('keydown', (e) => {
    if (e.repeat || gameState !== 'playing') return;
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
    if (gameState !== 'playing') return;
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
    renderer.setPixelRatio(
      stats.graphics === 'low' ? 1.0 : Math.min(window.devicePixelRatio || 1, 1.5)
    );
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

  const placeTrainOnSpline = (
    anchorS: number,
    latOffset = 0,
    dropY = 0,
    yawOffset = 0
  ) => {
    spline.sampleInto(anchorS + BOGIE_PIVOT_OFFSET, fPos, fTan, fRight, fUp);
    spline.sampleInto(anchorS - BOGIE_PIVOT_OFFSET, rPos, rTan, rRight, rUp);

    if (latOffset !== 0 || yawOffset !== 0 || dropY !== 0) {
      const sinYaw = Math.sin(yawOffset);
      fPos
        .addScaledVector(fRight, latOffset + sinYaw * BOGIE_PIVOT_OFFSET)
        .addScaledVector(fUp, dropY);
      rPos
        .addScaledVector(rRight, latOffset - sinYaw * BOGIE_PIVOT_OFFSET)
        .addScaledVector(rUp, dropY);
    }

    bodyMid.addVectors(fPos, rPos).multiplyScalar(0.5);
    const halfChord = fPos.distanceTo(rPos) * 0.5;
    bodyFwd.subVectors(fPos, rPos).normalize();
    bodyRight.crossVectors(WORLD_UP, bodyFwd).normalize();
    bodyUp.crossVectors(bodyFwd, bodyRight).normalize();

    bodyBasis.makeBasis(bodyRight, bodyUp, bodyFwd);
    loco.root.position.copy(bodyMid);
    loco.root.quaternion.setFromRotationMatrix(bodyBasis);

    // Pin Co-Co bogies at exact chord endpoints & full 3D track orientation (flush contact)
    invRootQuat.copy(loco.root.quaternion).invert();

    loco.frontBogie.position.set(0, 0, halfChord);
    bogieBasis.makeBasis(fRight, fUp, fTan);
    bogieWorldQuat.setFromRotationMatrix(bogieBasis);
    loco.frontBogie.quaternion.copy(invRootQuat).multiply(bogieWorldQuat);

    loco.rearBogie.position.set(0, 0, -halfChord);
    bogieBasis.makeBasis(rRight, rUp, rTan);
    bogieWorldQuat.setFromRotationMatrix(bogieBasis);
    loco.rearBogie.quaternion.copy(invRootQuat).multiply(bogieWorldQuat);
  };

  let lastTime = performance.now();
  let elapsed = 0;

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    elapsed += dt;

    const isRaining = currentWeather === 'rain';

    if (gameState === 'menu') {
      spline.ensureWindow(START_S);
      placeTrainOnSpline(START_S);
      loco.updateVisuals(dt, 0, 0, 0, 0, false, isRaining, 0, 0, 0, 0, false);
      lhbRake.update(spline, loco, START_S, 0, dt, elapsed);
      environment.update(camera.position, loco.root.position, START_S, 0, false, dt);
      stationManager.update(START_S, elapsed);
      camCtrl.update(camera, loco, spline, START_S, dt);
      renderer.render(scene, camera);
      return;
    }

    const telemetry = physics.step(dt);

    if (telemetry.justFinishedBoarding) {
      sound.triggerGuardWhistle();
      stats.totalStops++;
      stats.bestAccuracy = Math.max(stats.bestAccuracy, telemetry.stopAccuracyPct);
      stats.highScore = Math.max(stats.highScore, telemetry.score);
      lastSavedScore = stats.highScore;
      savePlayerStats(stats);
    } else if (telemetry.score > stats.highScore) {
      stats.highScore = telemetry.score;
      if (stats.highScore >= lastSavedScore + 50 || telemetry.justDerailed) {
        lastSavedScore = stats.highScore;
        savePlayerStats(stats);
      }
    }

    if (telemetry.derailStage === 2 && prevDerailStage < 2) {
      camCtrl.triggerShake(0.45);
    } else if (telemetry.derailStage === 3 && prevDerailStage < 3) {
      sound.triggerCrash();
      camCtrl.triggerShake(0.75);
    }
    prevDerailStage = telemetry.derailStage;

    const isDerailing =
      telemetry.outcome === 'derailing' || telemetry.outcome === 'derailed';

    if (isDerailing) {
      // Stages 2–4: Heavy momentum ballast drag & side tip-over grounded on embankment
      placeTrainOnSpline(
        telemetry.s,
        telemetry.derailLateralOffset,
        telemetry.derailBallastDropY,
        telemetry.derailYawRad
      );

      const emitDust =
        (telemetry.derailStage === 2 || telemetry.derailStage === 3) &&
        telemetry.speedMs > 0.6;

      loco.updateVisuals(
        dt,
        telemetry.speedMs,
        telemetry.wheelSpinMs,
        0,
        1,
        true,
        isRaining,
        telemetry.rollRad,
        telemetry.bounceY,
        telemetry.swayX,
        telemetry.pitchRad,
        telemetry.emitSparks,
        emitDust,
        3.2
      );

      lhbRake.stepProgressiveDerailment(
        spline,
        loco,
        telemetry.s,
        telemetry.derailStageTime,
        telemetry.speedMs,
        telemetry.derailLateralSign,
        dt,
        elapsed
      );
    } else {
      // Stage 0 & Stage 1 (wheel climb on rail head)
      placeTrainOnSpline(telemetry.s);

      loco.updateVisuals(
        dt,
        telemetry.speedMs,
        telemetry.wheelSpinMs,
        telemetry.throttleNotch,
        telemetry.brakePressure,
        telemetry.emergencyBrakeActive,
        isRaining,
        telemetry.rollRad,
        telemetry.bounceY,
        telemetry.swayX,
        telemetry.pitchRad,
        telemetry.emitSparks,
        false,
        telemetry.derailStage === 1 ? 3.2 : 1.0
      );

      // 2. Update 6 LHB Express Coaches + dynamic world-space 3D couplers & gangways
      lhbRake.update(spline, loco, telemetry.s, telemetry.speedMs, dt, elapsed);
    }

    // 3. Update double-track oncoming AI Express & Freight trains
    aiTrains.update(spline, telemetry.s, telemetry.speedMs, dt, {
      onApproachHorn: () => sound.triggerAIHorn(),
      onPassPlayer: (relMs) => {
        sound.triggerPassingWhoosh(relMs);
        camCtrl.triggerShake(0.32);
      },
    });

    environment.update(
      camera.position,
      loco.root.position,
      telemetry.s,
      telemetry.stationIndex,
      telemetry.stationCleared,
      dt
    );
    stationManager.update(telemetry.s, elapsed);
    const focusTarget =
      focusVehicleIndex === 0
        ? loco.root
        : lhbRake.coaches[focusVehicleIndex - 1]?.root ?? loco.root;
    camCtrl.update(camera, loco, spline, telemetry.s, dt, isDerailing, focusTarget);
    if (isDerailing) {
      focusVehicleIndex = 0;
      hud.setFocusIndex(0);
      hud.setCameraLabel(camCtrl.mode);
    }
    sound.update(telemetry);
    hud.update(telemetry, dt);

    renderer.render(scene, camera);
  };

  requestAnimationFrame(animate);
}

bootstrap();
