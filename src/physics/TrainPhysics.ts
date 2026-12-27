import {
  MAX_ROUTE_SPEED_KMH,
  StationDef,
  TrackSpline,
} from '../world/TrackSpline';

export type RunOutcome = 'running' | 'boarding' | 'stopped_success' | 'derailing' | 'derailed';

export interface TrainTelemetry {
  s: number;
  speedMs: number;
  wheelSpinMs: number;
  speedKmh: number;
  throttleNotch: number;
  engineLoad: number;
  serviceBrakeHeld: boolean;
  emergencyBrakeActive: boolean;
  brakePressure: number;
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

export const START_S = 190;
// Loco (~123 t) + 6 LHB Express Coaches (6 x 41 t) = 369 tonnes
const MASS_KG = 369_000;
const DIESEL_RAIL_POWER_W = 3_150_000; // 4,500 HP diesel-electric prime mover (WDP-4D)
const DIESEL_MAX_TRACTIVE_N = 405_000;
const ELECTRIC_RAIL_POWER_W = 4_470_000; // 6,000 HP 3-phase electric (WAP-7)
const ELECTRIC_MAX_TRACTIVE_N = 425_000;
const BOARDING_DURATION_SEC = 4.0;
const MAX_SERVICE_BRAKE_N = 430_000;
const EMERGENCY_BRAKE_N = 840_000;
const GRAVITY = 9.81;

/**
 * Custom 1D spline train physics for WDP-4D / WAP-7 + 6 LHB Express Coaches:
 * - 8-notch throttle with governor lag (faster 3-phase electric acceleration for WAP-7)
 * - Distributed service & emergency air brakes (+35% stopping distance in Monsoon Rain)
 * - Wet-rail wheel slip at low speed + high throttle
 * - Steady 350m curve speed limit zones + 4-stage progressive derailment physics
 * - 4-second station boarding sequence, level crossing horn bonus, and live score/star ratings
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

  public serviceBrakeHeld = false;
  public emergencyBrakeActive = false;
  private brakePressure = 0;
  public isWetRail = false;

  private rollRad = 0;
  private rollVel = 0;
  private bounceY = 0;
  private bounceVel = 0;
  private swayX = 0;
  private swayVel = 0;
  private pitchRad = 0;
  private pitchVel = 0;
  private lastJointIndex = 0;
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
  private derailTimer = 0; // Stage 1 wheel climb progress timer (0..1.2s)
  private derailStage: 0 | 1 | 2 | 3 | 4 = 0;
  private derailStageTime = 0; // Elapsed seconds since Stage 2 ballast drop onset
  private derailStoppedTimer = 0; // Extra hold after reaching 0 km/h before modal fade-in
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

  public reset(): void {
    this.s = START_S;
    this.speedMs = 0;
    this.throttleNotch = 0;
    this.engineLoad = 0;
    this.serviceBrakeHeld = false;
    this.emergencyBrakeActive = false;
    this.brakePressure = 0;
    this.rollRad = 0;
    this.rollVel = 0;
    this.bounceY = 0;
    this.bounceVel = 0;
    this.swayX = 0;
    this.swayVel = 0;
    this.pitchRad = 0;
    this.pitchVel = 0;
    this.lastJointIndex = Math.floor(START_S / 13);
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
   * Restores the train cleanly back onto the spline before the curve where it derailed.
   */
  public resetOnTrack(): number {
    this.s = Math.max(START_S, this.safeRestoreS);
    this.spline.ensureWindow(this.s);
    this.speedMs = 0;
    this.throttleNotch = 0;
    this.engineLoad = 0;
    this.serviceBrakeHeld = false;
    this.emergencyBrakeActive = false;
    this.brakePressure = 0;
    this.rollRad = 0;
    this.rollVel = 0;
    this.bounceY = 0;
    this.bounceVel = 0;
    this.swayX = 0;
    this.swayVel = 0;
    this.pitchRad = 0;
    this.pitchVel = 0;
    this.derailTimer = 0;
    this.derailStage = 0;
    this.derailStageTime = 0;
    this.derailStoppedTimer = 0;
    this.derailLateralOffset = 0;
    this.derailBallastDropY = 0;
    this.derailYawRad = 0;
    this.derailRollRad = 0;
    this.derailReason = '';
    this.outcome = 'running';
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
      return {
        s: this.s,
        speedMs: this.speedMs,
        wheelSpinMs: this.speedMs,
        speedKmh: this.speedMs * 3.6,
        throttleNotch: 0,
        engineLoad: 0,
        serviceBrakeHeld: false,
        emergencyBrakeActive: this.emergencyBrakeActive,
        brakePressure: 1,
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
      return {
        s: this.s,
        speedMs: 0,
        wheelSpinMs: 0,
        speedKmh: 0,
        throttleNotch: 0,
        engineLoad: 0,
        serviceBrakeHeld: false,
        emergencyBrakeActive: false,
        brakePressure: 0,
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

    const frame = this.spline.sampleAt(this.s);

    // 1. Governor load & brake pressure dynamics
    const targetLoad =
      this.emergencyBrakeActive || this.outcome !== 'running'
        ? 0
        : Math.pow(this.throttleNotch / 8, 1.12);

    const loadRate = targetLoad > this.engineLoad ? 0.78 : 1.4;
    this.engineLoad += (targetLoad - this.engineLoad) * Math.min(1, loadRate * dt * 2.2);

    if (this.emergencyBrakeActive) {
      this.brakePressure = 1;
    } else if (this.serviceBrakeHeld) {
      this.brakePressure = Math.min(1, this.brakePressure + dt * 1.15);
    } else {
      this.brakePressure = Math.max(0, this.brakePressure - dt * 1.55);
    }

    // 2. Wet-Rail Wheel Slip & Longitudinal Forces
    const speedKmhPre = this.speedMs * 3.6;
    const isWheelSlip =
      this.isWetRail &&
      this.outcome === 'running' &&
      !this.serviceBrakeHeld &&
      !this.emergencyBrakeActive &&
      this.throttleNotch >= 5 &&
      speedKmhPre < 40;

    let tractiveForce = 0;
    if (this.engineLoad > 0.002 && !this.serviceBrakeHeld && !this.emergencyBrakeActive) {
      const notchPower = this.railPowerW * this.engineLoad;
      const notchMaxTraction = this.maxTractionN * (0.24 + 0.76 * (this.throttleNotch / 8));
      const vEff = Math.max(this.speedMs, 2.0);
      tractiveForce = Math.min(notchMaxTraction, notchPower / vEff);
      if (isWheelSlip) {
        const slipMod = 0.54 + 0.14 * Math.sin(this.simTime * 22);
        tractiveForce *= slipMod;
      }
    }

    const wheelSpinMs = isWheelSlip
      ? this.speedMs + (this.throttleNotch - 3.5) * 2.1
      : this.speedMs;

    const rollingRes =
      this.speedMs > 0.01 ? MASS_KG * GRAVITY * (0.0014 + 0.000032 * this.speedMs) : 0;
    const aeroDrag = 0.5 * 1.225 * 11.2 * 1.35 * this.speedMs * this.speedMs;
    const slopeForce = -MASS_KG * GRAVITY * frame.slope;

    // Wet rails in Monsoon Rain reduce brake friction (~35% longer braking distance)
    const wetBrakeFactor = this.isWetRail ? 0.74 : 1.0;
    const brakeForce =
      (this.emergencyBrakeActive
        ? EMERGENCY_BRAKE_N
        : MAX_SERVICE_BRAKE_N * this.brakePressure) * wetBrakeFactor;

    const drivePlusSlope = tractiveForce + slopeForce;
    const resistingMag = rollingRes + aeroDrag + brakeForce;

    if (this.speedMs <= 0.005) {
      const netForward = drivePlusSlope - (brakeForce + MASS_KG * GRAVITY * 0.0028);
      if (netForward > 0 && this.outcome === 'running') {
        this.speedMs += (netForward / MASS_KG) * dt;
      } else {
        this.speedMs = 0;
      }
    } else {
      const netForce = drivePlusSlope - resistingMag;
      this.speedMs = Math.max(0, this.speedMs + (netForce / MASS_KG) * dt);
    }

    const maxMs = MAX_ROUTE_SPEED_KMH / 3.6;
    if (this.speedMs > maxMs) {
      this.speedMs = maxMs;
    }

    this.s += this.speedMs * dt;
    const updatedFrame = this.spline.sampleAt(this.s);
    const speedKmh = this.speedMs * 3.6;

    // 3. Steady 350m Zone Curve Speed Limit, 300m Lookahead & Stage 1 Wheel-Climb Warning
    const absKappa = Math.abs(updatedFrame.curvature);
    const curveLimitKmh = this.spline.getZoneSpeedLimitKmh(this.s);
    const isCurveOverspeed = curveLimitKmh < MAX_ROUTE_SPEED_KMH && speedKmh > curveLimitKmh + 1.5;

    if (!isCurveOverspeed && curveLimitKmh >= MAX_ROUTE_SPEED_KMH && this.s - this.safeRestoreS > 140) {
      this.safeRestoreS = Math.max(START_S, this.s - 60);
    }

    const aheadCurve = this.spline.getAheadCurveInfo(this.s, 300);

    let justDerailed = false;
    const severeOverspeed =
      curveLimitKmh < MAX_ROUTE_SPEED_KMH &&
      absKappa > 0.0018 &&
      speedKmh > curveLimitKmh + 18;

    if (severeOverspeed && !(this.emergencyBrakeActive && speedKmh < curveLimitKmh + 25)) {
      const climbRate = speedKmh > curveLimitKmh + 32 ? 1.25 : 1.0;
      this.derailTimer += dt * climbRate;
      this.derailStage = 1;
      this.derailLateralSign = updatedFrame.curvature >= 0 ? -1 : 1;

      if (this.derailTimer >= 1.2) {
        // Stage 2 onset: front bogie drops onto ballast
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

    const wheelClimbProgress = Math.min(1, this.derailTimer / 1.2);

    // 4. Centrifugal Curve Roll, Smooth Stage 1 Wheel-Climb Ramp (base -> 18 deg) & Suspension
    const lateralAccel = this.speedMs * this.speedMs * updatedFrame.curvature;
    const baseRoll = Math.max(-0.085, Math.min(0.085, -lateralAccel * 0.032));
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
    const jointIndex = Math.floor(this.s / 13);
    if (jointIndex !== this.lastJointIndex && this.speedMs > 1.2) {
      this.lastJointIndex = jointIndex;
      railJointTriggered = true;
      const intensity = Math.min(1.0, this.speedMs / 28);
      this.bounceVel -= (0.14 + Math.random() * 0.06) * intensity;
      this.swayVel +=
        ((jointIndex % 2 === 0 ? 1 : -1) * 0.09 + (Math.random() - 0.5) * 0.04) * intensity;
      this.pitchVel -= 0.014 * intensity;
    }

    if (this.speedMs > 2) {
      const rumble = Math.sin(this.s * 1.9) * 0.025 * Math.min(1, this.speedMs / 25);
      this.bounceVel += rumble * dt * 14;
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
      (this.emergencyBrakeActive ? 0.012 : this.brakePressure * 0.005) - this.engineLoad * 0.004;
    this.pitchVel += ((targetPitch - this.pitchRad) * 34 - this.pitchVel * 8.5) * dt;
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
      serviceBrakeHeld: this.serviceBrakeHeld,
      emergencyBrakeActive: this.emergencyBrakeActive,
      brakePressure: this.brakePressure,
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
      sleeperThudTriggered: false,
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
