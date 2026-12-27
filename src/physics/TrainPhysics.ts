import {
  FIRST_STATION_S,
  MAX_ROUTE_SPEED_KMH,
  STATION_INTERVAL_M,
  STOP_ZONE_HALF_LEN,
  StationDef,
  TrackSpline,
} from '../world/TrackSpline';

export type RunOutcome = 'running' | 'boarding' | 'stopped_success' | 'derailing' | 'derailed';
export type CarType = 'passenger' | 'freight';

export const MAX_CONSIST_CARS = 24;
export const LOCO_MASS_TONNES = 123;
export const PASSENGER_CAR_TONNES = 45;
export const FREIGHT_CAR_TONNES = 80;
export const START_S = 680;

export function computeConsistTonnes(carCount: number, carType: CarType): number {
  const count = Math.max(0, Math.min(MAX_CONSIST_CARS, Math.round(carCount)));
  const perCar = carType === 'freight' ? FREIGHT_CAR_TONNES : PASSENGER_CAR_TONNES;
  return LOCO_MASS_TONNES + count * perCar;
}

export interface TrainTelemetry {
  s: number;
  speedMs: number;
  wheelSpinMs: number;
  speedKmh: number;
  throttleNotch: number;
  engineLoad: number;
  carCount: number;
  carType: CarType;
  loadTonnes: number;
  staticLoadFrac: number;
  serviceBrakeHeld: boolean;
  emergencyBrakeActive: boolean;
  brakePressure: number;
  brakePipeBar: number;
  airReleaseIntensity: number;
  sanderActive: boolean;
  isWetRail: boolean;
  isWheelSlip: boolean;
  slopePercent: number;
  curvature: number;
  curveLimitKmh: number;
  aheadCurveLimitKmh: number;
  aheadCurveDistanceM: number;
  isCurveOverspeed: boolean;
  emitSparks: boolean;
  railJointTriggered: boolean;
  sleeperThudTriggered: boolean;
  couplerSlackJerkTriggered: boolean;
  justTriggeredEBrake: boolean;
  justDerailed: boolean;
  derailStage: 0 | 1 | 2 | 3 | 4;
  wheelClimbProgress: number;
  derailStageTime: number;
  derailLateralOffset: number;
  derailBallastDropY: number;
  derailYawRad: number;
  derailRollRad: number;
  derailLateralSign: number;
  derailReason: string;
  stationName: string;
  stationHindi: string;
  stationIndex: number;
  stationCleared: boolean;
  stationsStoppedCount: number;
  distanceToStationM: number;
  distanceToCrossingM: number;
  inStopZone: boolean;
  boardingProgress: number;
  justFinishedBoarding: boolean;
  rollRad: number;
  bounceY: number;
  swayX: number;
  pitchRad: number;
  outcome: RunOutcome;
  stopAccuracyPct: number;
  stopStars: number;
  score: number;
  overallStars: number;
  toastText: string;
  toastId: number;
}

const DIESEL_RAIL_POWER_W = 3_150_000; // 4,500 HP diesel-electric prime mover (WDP-4D)
const DIESEL_MAX_TRACTIVE_N = 405_000;
const ELECTRIC_RAIL_POWER_W = 4_470_000; // 6,000 HP 3-phase electric (WAP-7)
const ELECTRIC_MAX_TRACTIVE_N = 425_000;
const BOARDING_DURATION_SEC = 4.0;
const GRAVITY = 9.81;

/**
 * Custom 1D spline train physics for WDP-4D / WAP-7 + 0-24 passenger/freight cars:
 * - Cumulative tonnage: 123t loco + N * (45t LHB / 80t loaded BOXN wagon)
 * - Every attached car scales inertia, rolling resistance, grade gravity, aero drag & BP lag
 * - Heavy-load / uphill / wet-rail wheel slip with HUD SANDER adhesion recovery
 * - Spring-damper micro-movement & 2-stage curve overspeed / derailment
 */
export class TrainPhysics {
  private readonly spline: TrackSpline;

  public s = START_S;
  public speedMs = 0;
  public throttleNotch = 0;
  private engineLoad = 0;
  private isElectricLoco = false;
  private railPowerW = DIESEL_RAIL_POWER_W;
  private maxTractionN = DIESEL_MAX_TRACTIVE_N;

  public carCount = 6;
  public carType: CarType = 'passenger';

  public serviceBrakeHeld = false;
  public emergencyBrakeActive = false;
  public sanderHeld = false;
  private frontBpBar = 5.0;
  private rearBpBar = 5.0;
  private brakePipeBar = 5.0;
  private brakePressure = 0;
  private airReleaseIntensity = 0;
  private pendingEBrakeHaptic = false;
  private slipHoldTimer = 0;
  private slackImpulseTimer = 0;
  public isWetRail = false;

  private rollRad = 0;
  private rollVel = 0;
  private bounceY = 0;
  private bounceVel = 0;
  private swayX = 0;
  private swayVel = 0;
  private pitchRad = 0;
  private pitchVel = 0;
  private lastAccelMs2 = 0;
  private lastJointIndex = 0;
  private lastSwitchIndex = 0;
  private lastThudDist = 0;

  private activeStationIndex = 0;
  private stationCleared = false;
  private stationsStoppedCount = 0;
  private stopHoldTimer = 0;
  private boardingTimer = 0;

  public outcome: RunOutcome = 'running';
  public stopAccuracyPct = 0;
  public stopStars = 0;

  // 4-Stage progressive derailment state
  private derailTimer = 0;
  private derailStage: 0 | 1 | 2 | 3 | 4 = 0;
  private derailStageTime = 0;
  private derailStoppedTimer = 0;
  private derailLateralOffset = 0;
  private derailBallastDropY = 0;
  private derailYawRad = 0;
  private derailRollRad = 0;
  private derailSpeedSnapshotMs = 0;
  private derailLateralSign = 1;
  private derailReason = '';
  private safeRestoreS = START_S;

  // Scoring, horn bonus & penalties
  public score = 0;
  private complianceAccum = 0;
  private overspeedPenaltyCooldown = 0;
  private penaltyCount = 0;
  private lastHornCrossingS = -1;
  private lastCheckedStarterIdx = -1;
  private toastText = '';
  private toastId = 0;
  private simTime = 0;

  constructor(spline: TrackSpline) {
    this.spline = spline;
    this.reset();
  }

  public setElectricLoco(isElectric: boolean): void {
    this.isElectricLoco = isElectric;
    this.railPowerW = isElectric ? ELECTRIC_RAIL_POWER_W : DIESEL_RAIL_POWER_W;
    this.maxTractionN = isElectric ? ELECTRIC_MAX_TRACTIVE_N : DIESEL_MAX_TRACTIVE_N;
  }

  public setConsist(carCount: number, carType: CarType): void {
    this.carCount = Math.max(0, Math.min(MAX_CONSIST_CARS, Math.round(carCount)));
    this.carType = carType;
  }

  public getConsistSpecs() {
    const isFreight = this.carType === 'freight';
    const perCarTonnes = isFreight ? FREIGHT_CAR_TONNES : PASSENGER_CAR_TONNES;
    const tonnes = LOCO_MASS_TONNES + this.carCount * perCarTonnes;
    const massKg = tonnes * 1000;
    const cdA = 6.2 + this.carCount * (isFreight ? 0.72 : 0.44);
    const rollingBase =
      (LOCO_MASS_TONNES * 0.00115 +
        this.carCount * perCarTonnes * (isFreight ? 0.00165 : 0.00138)) /
      tonnes;
    const maxServiceBrakeN = 162_000 + this.carCount * (isFreight ? 31_000 : 35_000);
    const emergencyBrakeN = 265_000 + this.carCount * (isFreight ? 54_000 : 62_000);
    const propDelaySec = 0.45 + this.carCount * (isFreight ? 0.24 : 0.16);
    const rechargeRateBarPerSec = Math.max(0.18, 1.05 / (1 + this.carCount * 0.11));
    const staticLoadFrac = Math.min(1, (tonnes - LOCO_MASS_TONNES) / 1400);
    return {
      tonnes,
      massKg,
      cdA,
      rollingBase,
      maxServiceBrakeN,
      emergencyBrakeN,
      propDelaySec,
      rechargeRateBarPerSec,
      staticLoadFrac,
    };
  }

  public setSander(held: boolean): void {
    this.sanderHeld = held;
  }

  public reset(): void {
    this.s = START_S;
    this.speedMs = 0;
    this.throttleNotch = 0;
    this.engineLoad = 0;
    this.serviceBrakeHeld = false;
    this.emergencyBrakeActive = false;
    this.sanderHeld = false;
    this.frontBpBar = 5.0;
    this.rearBpBar = 5.0;
    this.brakePipeBar = 5.0;
    this.brakePressure = 0;
    this.airReleaseIntensity = 0;
    this.pendingEBrakeHaptic = false;
    this.slipHoldTimer = 0;
    this.slackImpulseTimer = 0;
    this.rollRad = 0;
    this.rollVel = 0;
    this.bounceY = 0;
    this.bounceVel = 0;
    this.swayX = 0;
    this.swayVel = 0;
    this.pitchRad = 0;
    this.pitchVel = 0;
    this.lastAccelMs2 = 0;
    this.lastJointIndex = Math.floor(START_S / 13);
    this.lastSwitchIndex = Math.floor(START_S / 280);
    this.lastThudDist = 0;
    this.activeStationIndex = 0;
    this.stationCleared = false;
    this.stationsStoppedCount = 0;
    this.stopHoldTimer = 0;
    this.boardingTimer = 0;
    this.outcome = 'running';
    this.stopAccuracyPct = 0;
    this.stopStars = 0;
    this.derailTimer = 0;
    this.derailStage = 0;
    this.derailStageTime = 0;
    this.derailStoppedTimer = 0;
    this.derailLateralOffset = 0;
    this.derailBallastDropY = 0;
    this.derailYawRad = 0;
    this.derailRollRad = 0;
    this.derailSpeedSnapshotMs = 0;
    this.derailLateralSign = 1;
    this.derailReason = '';
    this.safeRestoreS = START_S;
    this.score = 0;
    this.complianceAccum = 0;
    this.overspeedPenaltyCooldown = 0;
    this.penaltyCount = 0;
    this.lastHornCrossingS = -1;
    this.lastCheckedStarterIdx = -1;
    this.toastText = '';
    this.toastId = 0;
    this.simTime = 0;
    this.setElectricLoco(this.isElectricLoco);
  }

  /**
   * Restores the train cleanly onto a straight track segment before the curve where it derailed.
   */
  public resetOnTrack(): number {
    const consistTailM = 28 + this.carCount * 24.3;
    const restoreBase = Math.max(START_S, Math.min(this.safeRestoreS, this.s - 80));
    this.s = this.spline.findSafeStraightRestoreS(
      Math.max(START_S, restoreBase + 80),
      START_S,
      consistTailM
    );
    this.safeRestoreS = this.s;

    this.speedMs = 0;
    this.throttleNotch = 0;
    this.engineLoad = 0;
    this.serviceBrakeHeld = false;
    this.emergencyBrakeActive = false;
    this.sanderHeld = false;
    this.frontBpBar = 5.0;
    this.rearBpBar = 5.0;
    this.brakePipeBar = 5.0;
    this.brakePressure = 0;
    this.airReleaseIntensity = 0;
    this.pendingEBrakeHaptic = false;
    this.slipHoldTimer = 0;
    this.slackImpulseTimer = 0;
    this.rollRad = 0;
    this.rollVel = 0;
    this.bounceY = 0;
    this.bounceVel = 0;
    this.swayX = 0;
    this.swayVel = 0;
    this.pitchRad = 0;
    this.pitchVel = 0;
    this.lastAccelMs2 = 0;
    this.lastJointIndex = Math.floor(this.s / 13);
    this.lastSwitchIndex = Math.floor(this.s / 280);
    this.lastThudDist = 0;

    this.derailTimer = 0;
    this.derailStage = 0;
    this.derailStageTime = 0;
    this.derailStoppedTimer = 0;
    this.derailLateralOffset = 0;
    this.derailBallastDropY = 0;
    this.derailYawRad = 0;
    this.derailRollRad = 0;
    this.derailSpeedSnapshotMs = 0;
    this.derailLateralSign = 1;
    this.derailReason = '';
    this.outcome = 'running';

    this.activeStationIndex = Math.max(
      0,
      Math.floor((this.s - (FIRST_STATION_S + STOP_ZONE_HALF_LEN + 20)) / STATION_INTERVAL_M) + 1
    );
    this.stationCleared = false;
    this.stopHoldTimer = 0;
    this.boardingTimer = 0;
    this.lastCheckedStarterIdx = this.activeStationIndex - 1;

    this.pushToast('RERAILED SAFELY ON TRACK');
    return this.s;
  }

  private pushToast(text: string): void {
    this.toastText = text;
    this.toastId++;
  }

  public setWetRail(wet: boolean): void {
    this.isWetRail = wet;
  }

  public continueToNextStation(): void {
    if (this.outcome === 'stopped_success') {
      this.activeStationIndex++;
      this.stationCleared = false;
      this.outcome = 'running';
      this.stopHoldTimer = 0;
      this.emergencyBrakeActive = false;
      this.serviceBrakeHeld = false;
      this.frontBpBar = 5.0;
      this.rearBpBar = 5.0;
      this.brakePipeBar = 5.0;
      this.brakePressure = 0;
    }
  }

  public setThrottle(notch: number): void {
    if (this.outcome === 'derailed' || this.outcome === 'derailing' || this.outcome === 'boarding') {
      return;
    }
    const clamped = Math.max(0, Math.min(8, Math.round(notch)));
    this.throttleNotch = clamped;
    if (clamped > 0 && this.outcome === 'stopped_success') {
      this.continueToNextStation();
    }
    if (clamped > 0 && this.emergencyBrakeActive && this.speedMs < 0.25) {
      this.emergencyBrakeActive = false;
    }
  }

  public setServiceBrake(held: boolean): void {
    this.serviceBrakeHeld = held;
  }

  public toggleEmergencyBrake(): void {
    if (this.outcome === 'derailed' || this.outcome === 'derailing') return;
    this.emergencyBrakeActive = !this.emergencyBrakeActive;
    if (this.emergencyBrakeActive) {
      this.throttleNotch = 0;
      this.pendingEBrakeHaptic = true;
    }
  }

  public recordHorn(held: boolean): void {
    if (!held || this.outcome !== 'running') return;
    const nextCrossS = TrackSpline.getNextLevelCrossing(this.s);
    const dist = nextCrossS - this.s;
    if (dist >= -10 && dist <= 250 && this.lastHornCrossingS !== nextCrossS) {
      this.lastHornCrossingS = nextCrossS;
      this.score += 100;
      this.pushToast('+100 PHATAK HORN BONUS');
    }
  }

  public step(dtRaw: number): TrainTelemetry {
    const dt = Math.min(dtRaw, 0.05);
    this.simTime += dt;
    this.spline.ensureWindow(this.s);

    if (this.outcome === 'derailing') {
      this.derailStageTime += dt;
      const inStage3 = this.derailStageTime > 1.4;
      this.derailStage = inStage3 ? 3 : 2;

      // Stage 2: Heavy ballast drag (~7.2 m/s^2); Stage 3: Soft earth shoulder plowing (~10.8 m/s^2)
      const dragDecel = inStage3
        ? 10.6 + this.speedMs * 0.14
        : 7.2 + this.speedMs * 0.12;
      this.speedMs = Math.max(0, this.speedMs - dragDecel * dt);
      this.s += this.speedMs * dt;
      this.lastThudDist += this.speedMs * dt;

      let sleeperThudTriggered = false;
      if (this.lastThudDist >= 1.15 && this.speedMs > 1.2) {
        this.lastThudDist %= 1.15;
        sleeperThudTriggered = true;
      }

      if (!inStage3) {
        const t2 = Math.min(1, this.derailStageTime / 1.4);
        const dropFrac = Math.min(1, this.derailStageTime / 0.28);
        this.derailBallastDropY = -0.16 * dropFrac;
        this.derailLateralOffset = this.derailLateralSign * (1.75 * t2 * t2);
        this.derailYawRad = this.derailLateralSign * (0.14 * t2);
        this.derailRollRad = this.derailLateralSign * 0.314; // Holds ~18 deg tilt as front bogie drags ballast
      } else {
        const t3 = Math.min(1, (this.derailStageTime - 1.4) / 2.25);
        const eased3 = 1 - Math.pow(1 - t3, 2.2);
        this.derailBallastDropY = -0.16 - 0.34 * eased3;
        this.derailLateralOffset = this.derailLateralSign * (1.75 + 2.55 * eased3);
        this.derailYawRad = this.derailLateralSign * (0.14 + 0.18 * eased3);
        // Slow, heavy side tip-over: 18 deg -> 65 deg (0.314 -> 1.134 rad)
        this.derailRollRad = this.derailLateralSign * (0.314 + 0.82 * eased3);
      }

      // Tie thud vibration during Stage 2 ballast drag (zero toy air bounce!)
      this.bounceY =
        !inStage3 && this.speedMs > 0.6
          ? Math.sin(this.s * 9.5) * 0.048 * Math.min(1, this.speedMs / 18)
          : 0;
      this.swayX =
        this.speedMs > 0.6
          ? Math.sin(this.simTime * 36) * 0.025 * Math.min(1, this.speedMs / 15)
          : 0;

      // Stage 4: Wait until dead stop + 1.0s extra wreck-inspection hold before showing modal
      if (this.speedMs <= 0.12 && this.derailStageTime >= 3.65) {
        this.speedMs = 0;
        this.derailStoppedTimer += dt;
        if (this.derailStoppedTimer >= 1.0) {
          this.derailStage = 4;
          this.outcome = 'derailed';
        }
      } else {
        this.derailStoppedTimer = 0;
      }

      const f = this.spline.sampleAt(this.s);
      const cfgD = this.getConsistSpecs();
      const justEBrakeD = this.pendingEBrakeHaptic;
      this.pendingEBrakeHaptic = false;
      return {
        s: this.s,
        speedMs: this.speedMs,
        wheelSpinMs: this.speedMs,
        speedKmh: this.speedMs * 3.6,
        throttleNotch: 0,
        engineLoad: 0,
        carCount: this.carCount,
        carType: this.carType,
        loadTonnes: cfgD.tonnes,
        staticLoadFrac: cfgD.staticLoadFrac,
        serviceBrakeHeld: false,
        emergencyBrakeActive: this.emergencyBrakeActive,
        brakePressure: 1,
        brakePipeBar: 0,
        airReleaseIntensity: 0,
        sanderActive: false,
        isWetRail: this.isWetRail,
        isWheelSlip: false,
        slopePercent: f.slope * 100,
        curvature: f.curvature,
        curveLimitKmh: this.spline.getZoneSpeedLimitKmh(this.s),
        aheadCurveLimitKmh: MAX_ROUTE_SPEED_KMH,
        aheadCurveDistanceM: 0,
        isCurveOverspeed: true,
        emitSparks: this.speedMs > 1.8,
        railJointTriggered: false,
        sleeperThudTriggered,
        couplerSlackJerkTriggered: false,
        justTriggeredEBrake: justEBrakeD,
        justDerailed: false,
        derailStage: this.derailStage,
        wheelClimbProgress: 1,
        derailStageTime: this.derailStageTime,
        derailLateralOffset: this.derailLateralOffset,
        derailBallastDropY: this.derailBallastDropY,
        derailYawRad: this.derailYawRad,
        derailRollRad: this.derailRollRad,
        derailLateralSign: this.derailLateralSign,
        derailReason: this.derailReason,
        stationName: TrackSpline.getStationByIndex(this.activeStationIndex).english,
        stationHindi: TrackSpline.getStationByIndex(this.activeStationIndex).hindi,
        stationIndex: this.activeStationIndex,
        stationCleared: this.stationCleared,
        stationsStoppedCount: this.stationsStoppedCount,
        distanceToStationM: TrackSpline.getStationByIndex(this.activeStationIndex).s - this.s,
        distanceToCrossingM: TrackSpline.getNextLevelCrossing(this.s) - this.s,
        inStopZone: false,
        boardingProgress: 0,
        justFinishedBoarding: false,
        rollRad: this.derailRollRad,
        bounceY: this.bounceY,
        swayX: this.swayX,
        pitchRad: !inStage3 ? 0.015 : 0.03,
        outcome: this.outcome,
        stopAccuracyPct: this.stopAccuracyPct,
        stopStars: this.stopStars,
        score: this.score,
        overallStars: this.computeOverallStars(),
        toastText: this.toastText,
        toastId: this.toastId,
      };
    }

    if (this.outcome === 'derailed') {
      const f = this.spline.sampleAt(this.s);
      const cfgF = this.getConsistSpecs();
      this.pendingEBrakeHaptic = false;
      return {
        s: this.s,
        speedMs: 0,
        wheelSpinMs: 0,
        speedKmh: 0,
        throttleNotch: 0,
        engineLoad: 0,
        carCount: this.carCount,
        carType: this.carType,
        loadTonnes: cfgF.tonnes,
        staticLoadFrac: cfgF.staticLoadFrac,
        serviceBrakeHeld: false,
        emergencyBrakeActive: false,
        brakePressure: 0,
        brakePipeBar: 0,
        airReleaseIntensity: 0,
        sanderActive: false,
        isWetRail: this.isWetRail,
        isWheelSlip: false,
        slopePercent: f.slope * 100,
        curvature: f.curvature,
        curveLimitKmh: this.spline.getZoneSpeedLimitKmh(this.s),
        aheadCurveLimitKmh: MAX_ROUTE_SPEED_KMH,
        aheadCurveDistanceM: 0,
        isCurveOverspeed: true,
        emitSparks: false,
        railJointTriggered: false,
        sleeperThudTriggered: false,
        couplerSlackJerkTriggered: false,
        justTriggeredEBrake: false,
        justDerailed: false,
        derailStage: 4,
        wheelClimbProgress: 1,
        derailStageTime: this.derailStageTime,
        derailLateralOffset: this.derailLateralOffset,
        derailBallastDropY: this.derailBallastDropY,
        derailYawRad: this.derailYawRad,
        derailRollRad: this.derailRollRad,
        derailLateralSign: this.derailLateralSign,
        derailReason: this.derailReason,
        stationName: TrackSpline.getStationByIndex(this.activeStationIndex).english,
        stationHindi: TrackSpline.getStationByIndex(this.activeStationIndex).hindi,
        stationIndex: this.activeStationIndex,
        stationCleared: this.stationCleared,
        stationsStoppedCount: this.stationsStoppedCount,
        distanceToStationM: TrackSpline.getStationByIndex(this.activeStationIndex).s - this.s,
        distanceToCrossingM: TrackSpline.getNextLevelCrossing(this.s) - this.s,
        inStopZone: false,
        boardingProgress: 0,
        justFinishedBoarding: false,
        rollRad: this.derailRollRad,
        bounceY: 0,
        swayX: 0,
        pitchRad: 0.03,
        outcome: 'derailed',
        stopAccuracyPct: this.stopAccuracyPct,
        stopStars: this.stopStars,
        score: this.score,
        overallStars: this.computeOverallStars(),
        toastText: this.toastText,
        toastId: this.toastId,
      };
    }

    const justTriggeredEBrake = this.pendingEBrakeHaptic;
    this.pendingEBrakeHaptic = false;

    const frame = this.spline.sampleAt(this.s);
    const cfg = this.getConsistSpecs();
    const massKg = cfg.massKg;
    const prevSpeedMs = this.speedMs;

    // 1. Governor load & simulated 5.0 bar Brake Pipe (BP) air-brake dynamics scaled cumulatively by car count
    const targetLoad =
      this.emergencyBrakeActive || this.outcome !== 'running'
        ? 0
        : Math.pow(this.throttleNotch / 8, 1.26);

    const loadRate = targetLoad > this.engineLoad ? 0.76 : 1.35;
    this.engineLoad += (targetLoad - this.engineLoad) * Math.min(1, loadRate * dt * 2.2);

    const prevFrontBp = this.frontBpBar;
    let frontTargetBp = 5.0;
    let bpRate = cfg.rechargeRateBarPerSec;
    let propTau = cfg.propDelaySec * 0.72;

    if (this.emergencyBrakeActive) {
      frontTargetBp = 0.0;
      bpRate = 3.6;
      propTau = Math.max(0.42, cfg.propDelaySec * 0.52);
    } else if (this.serviceBrakeHeld) {
      frontTargetBp = 3.25;
      bpRate = 1.45;
      propTau = cfg.propDelaySec * 0.85;
    }

    if (frontTargetBp < this.frontBpBar) {
      this.frontBpBar = Math.max(frontTargetBp, this.frontBpBar - bpRate * dt);
    } else if (frontTargetBp > this.frontBpBar) {
      this.frontBpBar = Math.min(frontTargetBp, this.frontBpBar + bpRate * dt);
    }

    this.rearBpBar += (this.frontBpBar - this.rearBpBar) * (1 - Math.exp(-dt / Math.max(0.15, propTau)));
    this.brakePipeBar = Math.max(0, Math.min(5.0, 0.42 * this.frontBpBar + 0.58 * this.rearBpBar));

    const bpDropSpeed = Math.max(0, prevFrontBp - this.frontBpBar) / Math.max(dt, 0.001);
    const targetReleaseHiss =
      bpDropSpeed > 0.12
        ? Math.min(1, bpDropSpeed / 1.35)
        : this.serviceBrakeHeld && this.frontBpBar > 3.28
        ? 0.35
        : 0;
    this.airReleaseIntensity +=
      (targetReleaseHiss - this.airReleaseIntensity) * Math.min(1, dt * 10);

    const serviceNorm = Math.max(0, Math.min(1, (5.0 - this.brakePipeBar) / 1.75));
    const emergNorm = Math.max(0, Math.min(1, (3.25 - this.brakePipeBar) / 2.25));
    this.brakePressure += (serviceNorm - this.brakePressure) * Math.min(1, dt * 3.4);

    // 2. Adhesion, Wheel Slip, SANDER & Cumulative Longitudinal Forces
    const speedKmhPre = this.speedMs * 3.6;
    const uphillGrade = frame.slope > 0.0026;
    const isHeavyHaul = cfg.tonnes >= 520 || (this.carType === 'freight' && this.carCount >= 4);
    const highThrottleLowSpeed =
      this.outcome === 'running' &&
      !this.serviceBrakeHeld &&
      !this.emergencyBrakeActive &&
      this.throttleNotch >= 6 &&
      this.engineLoad > 0.42 &&
      ((this.isWetRail && speedKmhPre < 45) ||
        (isHeavyHaul && speedKmhPre < 25) ||
        (uphillGrade && this.carCount > 0 && speedKmhPre < 29) ||
        (this.throttleNotch === 8 && speedKmhPre < 12));

    if (
      this.sanderHeld ||
      this.throttleNotch <= 4 ||
      this.serviceBrakeHeld ||
      this.emergencyBrakeActive
    ) {
      this.slipHoldTimer = 0;
    } else if (highThrottleLowSpeed) {
      this.slipHoldTimer = 0.38;
    } else {
      this.slipHoldTimer = Math.max(0, this.slipHoldTimer - dt);
    }

    const isWheelSlip = this.slipHoldTimer > 0 && !this.sanderHeld;

    let tractiveForce = 0;
    if (this.engineLoad > 0.002 && !this.serviceBrakeHeld && !this.emergencyBrakeActive) {
      const notchPower = this.railPowerW * this.engineLoad;
      const notchMaxTraction =
        this.maxTractionN * (0.1 + 0.9 * Math.pow(this.throttleNotch / 8, 1.08));
      const vEff = Math.max(this.speedMs, 2.2);
      tractiveForce = Math.min(notchMaxTraction, notchPower / vEff);
      if (isWheelSlip) {
        const slipMod = 0.32 + 0.08 * Math.sin(this.simTime * 24);
        tractiveForce *= slipMod;
      } else if (this.sanderHeld) {
        tractiveForce *= 1.04;
      }
    }

    const wheelSpinMs = isWheelSlip
      ? Math.max(this.speedMs + 5.5, 13.5 + this.throttleNotch * 2.1)
      : this.speedMs;

    const rollingRes =
      this.speedMs > 0.01 ? massKg * GRAVITY * (cfg.rollingBase + 0.000032 * this.speedMs) : 0;
    const aeroDrag = 0.5 * 1.225 * cfg.cdA * this.speedMs * this.speedMs;
    const slopeForce = -massKg * GRAVITY * frame.slope;

    // Wet rails in Monsoon Rain reduce brake friction (~32% longer braking distance)
    const wetBrakeFactor = this.isWetRail ? 0.68 : 1.0;
    const rawBrakeN =
      this.brakePressure * cfg.maxServiceBrakeN +
      emergNorm * (cfg.emergencyBrakeN - cfg.maxServiceBrakeN);
    const brakeForce = rawBrakeN * wetBrakeFactor;

    const drivePlusSlope = tractiveForce + slopeForce;
    const resistingMag = rollingRes + aeroDrag + brakeForce;

    if (this.speedMs <= 0.005) {
      const breakawayRes = massKg * GRAVITY * (cfg.rollingBase * 2.1);
      const netForward = drivePlusSlope - (brakeForce + breakawayRes);
      if (netForward > 0 && this.outcome === 'running') {
        this.speedMs += (netForward / massKg) * dt;
      } else {
        this.speedMs = 0;
      }
    } else {
      const netForce = drivePlusSlope - resistingMag;
      this.speedMs = Math.max(0, this.speedMs + (netForce / massKg) * dt);
    }

    const accelMs2 = (this.speedMs - prevSpeedMs) / Math.max(dt, 0.001);
    this.lastAccelMs2 = this.lastAccelMs2 * 0.72 + accelMs2 * 0.28;

    let couplerSlackJerkTriggered = false;
    if (prevSpeedMs <= 0.02 && this.speedMs > 0.02 && this.carCount > 0) {
      const slackMult = Math.min(1.3, 0.35 + cfg.staticLoadFrac * 0.95);
      this.slackImpulseTimer = 0.42;
      this.pitchVel += 0.08 * slackMult;
      this.bounceVel -= 0.085 * slackMult;
      couplerSlackJerkTriggered = true;
    }
    if (this.slackImpulseTimer > 0) {
      this.slackImpulseTimer = Math.max(0, this.slackImpulseTimer - dt);
    }
    if (prevSpeedMs > 0.14 && this.speedMs === 0) {
      this.pitchVel -= 0.2 * Math.min(1.4, 0.55 + this.brakePressure);
      this.bounceVel += 0.06;
    }

    const maxMs = MAX_ROUTE_SPEED_KMH / 3.6;
    if (this.speedMs > maxMs) {
      this.speedMs = maxMs;
    }

    this.s += this.speedMs * dt;
    const updatedFrame = this.spline.sampleAt(this.s);
    const speedKmh = this.speedMs * 3.6;

    // 3. Steady 350m Zone Curve Speed Limit, Lateral Centrifugal Check & 2-Stage Warning / Derailment
    const absKappa = Math.abs(updatedFrame.curvature);
    const lateralAccelMag = this.speedMs * this.speedMs * absKappa;
    const curveLimitKmh = this.spline.getZoneSpeedLimitKmh(this.s);
    const isCurveOverspeed =
      (curveLimitKmh < MAX_ROUTE_SPEED_KMH && speedKmh > curveLimitKmh + 1.5) ||
      (absKappa > 0.0014 && lateralAccelMag > 1.08);

    if (
      (!isCurveOverspeed &&
        curveLimitKmh >= MAX_ROUTE_SPEED_KMH &&
        absKappa < 0.0012 &&
        this.s - this.safeRestoreS > 120) ||
      this.s - this.safeRestoreS > 460
    ) {
      this.safeRestoreS = Math.max(START_S, this.s - 90);
    }

    const aheadCurve = this.spline.getAheadCurveInfo(this.s, 300);

    let justDerailed = false;
    const severeOverspeed =
      (curveLimitKmh < MAX_ROUTE_SPEED_KMH &&
        absKappa > 0.0018 &&
        speedKmh > curveLimitKmh + 16) ||
      (absKappa > 0.0017 && lateralAccelMag > 1.58);

    if (severeOverspeed && !(this.emergencyBrakeActive && speedKmh < curveLimitKmh + 25)) {
      const climbRate = speedKmh > curveLimitKmh + 30 ? 1.3 : 1.0;
      this.derailTimer += dt * climbRate;
      this.derailStage = 1;
      this.derailLateralSign = updatedFrame.curvature >= 0 ? -1 : 1;

      if (this.derailTimer >= 1.1) {
        // Stage 2 onset: detach from spline rails into heavy ballast drag & side tip-over
        this.outcome = 'derailing';
        this.derailStage = 2;
        this.derailStageTime = 0;
        this.derailStoppedTimer = 0;
        this.lastThudDist = 0;
        this.derailRollRad = this.derailLateralSign * 0.314;
        this.derailLateralOffset = 0;
        this.derailBallastDropY = 0;
        this.derailYawRad = 0;
        justDerailed = true;
        this.derailSpeedSnapshotMs = this.speedMs;
        this.derailReason = `Derailed at ${Math.round(speedKmh)} km/h in ${curveLimitKmh} km/h curve!`;
        this.throttleNotch = 0;
        this.score = Math.max(0, this.score - 200);
        this.penaltyCount++;
      }
    } else {
      // Hitting E-Brake or slowing recovers safely during Stage 1!
      const recoverRate = this.emergencyBrakeActive ? 2.4 : 1.5;
      this.derailTimer = Math.max(0, this.derailTimer - dt * recoverRate);
      if (this.derailTimer <= 0.01) {
        this.derailStage = 0;
        this.derailTimer = 0;
      }
    }

    const wheelClimbProgress = Math.min(1, this.derailTimer / 1.1);

    // 4. Centrifugal Curve Roll, 80+ km/h Hunting Sway, Switch/Joint Thuds & Accel/Brake Pitch
    const signedLatAccel = this.speedMs * this.speedMs * updatedFrame.curvature;
    const overspeedTiltBoost = isCurveOverspeed ? 1.42 : 1.0;
    const baseRoll = Math.max(
      -0.115,
      Math.min(0.115, -signedLatAccel * 0.036 * overspeedTiltBoost)
    );
    const smoothClimb =
      wheelClimbProgress * wheelClimbProgress * (3 - 2 * wheelClimbProgress);
    const climbTarget = this.derailLateralSign * 0.314;
    const targetRoll =
      this.derailStage === 1
        ? baseRoll + (climbTarget - baseRoll) * smoothClimb
        : baseRoll;
    const rollStiffness = this.derailStage === 1 ? 16 : 28;
    const rollDamping = this.derailStage === 1 ? 8.2 : 7.5;
    this.rollVel += ((targetRoll - this.rollRad) * rollStiffness - this.rollVel * rollDamping) * dt;
    this.rollRad += this.rollVel * dt;

    let railJointTriggered = false;
    let switchThudTriggered = false;
    const jointIndex = Math.floor(this.s / 13);
    if (jointIndex !== this.lastJointIndex && this.speedMs > 1.2) {
      this.lastJointIndex = jointIndex;
      railJointTriggered = true;
      const intensity = Math.min(1.0, this.speedMs / 28);
      this.bounceVel -= (0.14 + Math.random() * 0.06) * intensity;
      this.swayVel +=
        ((jointIndex % 2 === 0 ? 1 : -1) * 0.09 + (Math.random() - 0.5) * 0.04) * intensity;
      this.pitchVel -= 0.015 * intensity;
    }

    // Track switch / level-crossing girder thud (~280m intervals)
    const switchIndex = Math.floor(this.s / 280);
    if (switchIndex !== this.lastSwitchIndex && this.speedMs > 2.5) {
      this.lastSwitchIndex = switchIndex;
      switchThudTriggered = true;
      const intensity = Math.min(1.2, 0.35 + this.speedMs / 26);
      this.bounceVel -= 0.24 * intensity;
      this.swayVel += (switchIndex % 2 === 0 ? 1 : -1) * 0.16 * intensity;
      this.pitchVel -= 0.022 * intensity;
    }

    if (this.speedMs > 2) {
      const rumble = Math.sin(this.s * 1.9) * 0.025 * Math.min(1, this.speedMs / 25);
      this.bounceVel += rumble * dt * 14;
    }

    // Bogie lateral hunting sway above 80 km/h
    if (speedKmh >= 78 && this.derailStage === 0) {
      const huntFactor = Math.min(1, (speedKmh - 78) / 42);
      const huntWave = Math.sin(this.simTime * 8.4 + this.s * 0.21);
      this.swayVel += huntWave * 0.58 * huntFactor * dt;
      this.rollVel += Math.cos(this.simTime * 8.4 + this.s * 0.21) * 0.09 * huntFactor * dt;
    }

    // Cab shudder in Curve Overspeed Warning Zone (even before Stage 2 derail)
    if (isCurveOverspeed && speedKmh > 12 && this.derailStage === 0) {
      this.swayVel += Math.sin(this.simTime * 28) * 0.22 * dt;
      this.bounceVel += Math.cos(this.simTime * 23) * 0.12 * dt;
    }

    if (this.derailStage === 1) {
      // Heavy progressive flange-climb shudder applied smoothly through spring velocities
      const shudderAmp = 0.28 + 0.72 * smoothClimb;
      this.swayVel += Math.sin(this.simTime * 34) * 0.85 * shudderAmp * dt;
      this.bounceVel += Math.cos(this.simTime * 29) * 0.42 * shudderAmp * dt;
    }

    this.bounceVel += (-this.bounceY * 62 - this.bounceVel * 9.2) * dt;
    this.bounceY += this.bounceVel * dt;

    this.swayVel += (-this.swayX * 36 - this.swayVel * 7.2) * dt;
    this.swayX += this.swayVel * dt;

    const targetPitch =
      Math.max(-0.016, Math.min(0.02, -this.lastAccelMs2 * 0.014)) +
      (this.emergencyBrakeActive ? 0.01 : this.brakePressure * 0.006);
    this.pitchVel += ((targetPitch - this.pitchRad) * 34 - this.pitchVel * 8.0) * dt;
    this.pitchRad += this.pitchVel * dt;

    // 5. Scoring & Signal Compliance
    if (this.outcome === 'running') {
      if (isCurveOverspeed) {
        this.overspeedPenaltyCooldown -= dt;
        if (this.overspeedPenaltyCooldown <= 0) {
          this.overspeedPenaltyCooldown = 2.0;
          this.score = Math.max(0, this.score - 25);
          this.penaltyCount++;
          this.pushToast('-25 PTS · CURVE OVERSPEED');
        }
      } else if (speedKmh > 25) {
        this.complianceAccum += dt * 8;
        if (this.complianceAccum >= 8) {
          this.score += Math.floor(this.complianceAccum);
          this.complianceAccum %= 1;
        }
      }
    }

    // 6. Endless Multi-Station Progression, Starter Signal & Stop Evaluation
    let station: StationDef = TrackSpline.getStationByIndex(this.activeStationIndex);

    // Check passing starter signal at station.s + 55 without stopping
    if (
      this.s > station.s + 55 &&
      !this.stationCleared &&
      this.lastCheckedStarterIdx !== this.activeStationIndex
    ) {
      this.lastCheckedStarterIdx = this.activeStationIndex;
      this.score = Math.max(0, this.score - 50);
      this.penaltyCount++;
      this.pushToast(`MISSED ${station.english} · -50 PTS`);
    }

    if (this.s > station.stopEndS + 42) {
      this.activeStationIndex++;
      this.stationCleared = false;
      station = TrackSpline.getStationByIndex(this.activeStationIndex);
      this.stopHoldTimer = 0;
    }

    const inStopZone = this.s >= station.stopStartS && this.s <= station.stopEndS;
    const distanceToStationM = station.s - this.s;
    const distanceToCrossingM = TrackSpline.getNextLevelCrossing(this.s) - this.s;

    let justFinishedBoarding = false;
    if (this.outcome === 'running') {
      if (inStopZone && speedKmh < 0.45) {
        this.stopHoldTimer += dt;
        if (this.stopHoldTimer >= 0.35) {
          this.speedMs = 0;
          this.throttleNotch = 0;
          this.engineLoad = 0;
          this.boardingTimer = 0;
          this.outcome = 'boarding';
          const halfZone = (station.stopEndS - station.stopStartS) * 0.5;
          const err = Math.abs(this.s - station.s);
          this.stopAccuracyPct = Math.round(Math.max(60, 100 - (err / halfZone) * 36));
          this.stopStars = this.stopAccuracyPct >= 90 ? 3 : this.stopAccuracyPct >= 75 ? 2 : 1;
        }
      } else {
        this.stopHoldTimer = 0;
      }
    } else if (this.outcome === 'boarding') {
      this.speedMs = 0;
      this.throttleNotch = 0;
      this.engineLoad = 0;
      this.boardingTimer += dt;
      if (this.boardingTimer >= BOARDING_DURATION_SEC) {
        this.boardingTimer = BOARDING_DURATION_SEC;
        this.outcome = 'stopped_success';
        this.stationCleared = true;
        this.stationsStoppedCount++;
        const bonus = Math.round(300 + this.stopAccuracyPct * 2);
        this.score += bonus;
        this.pushToast(`+${bonus} PTS · ALL CLEAR — DEPART!`);
        justFinishedBoarding = true;
      }
    }

    const boardingProgress =
      this.outcome === 'boarding'
        ? Math.min(1, this.boardingTimer / BOARDING_DURATION_SEC)
        : this.outcome === 'stopped_success'
          ? 1
          : 0;

    const emitSparks =
      this.derailStage === 1 ||
      (this.emergencyBrakeActive && speedKmh > 3) ||
      (isCurveOverspeed && speedKmh > 12) ||
      isWheelSlip;

    return {
      s: this.s,
      speedMs: justDerailed ? this.derailSpeedSnapshotMs : this.speedMs,
      wheelSpinMs,
      speedKmh,
      throttleNotch: this.throttleNotch,
      engineLoad: this.engineLoad,
      carCount: this.carCount,
      carType: this.carType,
      loadTonnes: cfg.tonnes,
      staticLoadFrac: cfg.staticLoadFrac,
      serviceBrakeHeld: this.serviceBrakeHeld,
      emergencyBrakeActive: this.emergencyBrakeActive,
      brakePressure: this.brakePressure,
      brakePipeBar: this.brakePipeBar,
      airReleaseIntensity: this.airReleaseIntensity,
      sanderActive: this.sanderHeld,
      isWetRail: this.isWetRail,
      isWheelSlip,
      slopePercent: updatedFrame.slope * 100,
      curvature: updatedFrame.curvature,
      curveLimitKmh,
      aheadCurveLimitKmh: aheadCurve.limitKmh,
      aheadCurveDistanceM: aheadCurve.distanceM,
      isCurveOverspeed,
      emitSparks,
      railJointTriggered,
      sleeperThudTriggered: switchThudTriggered,
      couplerSlackJerkTriggered,
      justTriggeredEBrake,
      justDerailed,
      derailStage: this.derailStage,
      wheelClimbProgress,
      derailStageTime: this.derailStageTime,
      derailLateralOffset: 0,
      derailBallastDropY: 0,
      derailYawRad: 0,
      derailRollRad: this.rollRad,
      derailLateralSign: this.derailLateralSign,
      derailReason: this.derailReason,
      stationName: station.english,
      stationHindi: station.hindi,
      stationIndex: this.activeStationIndex,
      stationCleared: this.stationCleared,
      stationsStoppedCount: this.stationsStoppedCount,
      distanceToStationM,
      distanceToCrossingM,
      inStopZone,
      boardingProgress,
      justFinishedBoarding,
      rollRad: this.rollRad,
      bounceY: this.bounceY,
      swayX: this.swayX,
      pitchRad: this.pitchRad,
      outcome: this.outcome,
      stopAccuracyPct: this.stopAccuracyPct,
      stopStars: this.stopStars,
      score: this.score,
      overallStars: this.computeOverallStars(),
      toastText: this.toastText,
      toastId: this.toastId,
    };
  }

  private computeOverallStars(): number {
    if (this.outcome === 'derailed' || this.outcome === 'derailing') return 1;
    const base = 3 - Math.min(2, Math.floor(this.penaltyCount / 2));
    return Math.max(1, Math.min(3, base));
  }
}
