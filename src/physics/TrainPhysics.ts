import { StationDef, TrackSpline } from '../world/TrackSpline';

export type RunOutcome = 'running' | 'stopped_success';

export interface TrainTelemetry {
  s: number;
  speedMs: number;
  speedKmh: number;
  throttleNotch: number;
  engineLoad: number;
  serviceBrakeHeld: boolean;
  emergencyBrakeActive: boolean;
  brakePressure: number;
  slopePercent: number;
  curvature: number;
  curveLimitKmh: number;
  isCurveOverspeed: boolean;
  emitSparks: boolean;
  railJointTriggered: boolean;
  stationName: string;
  stationHindi: string;
  stationIndex: number;
  stationsStoppedCount: number;
  distanceToStationM: number;
  inStopZone: boolean;
  rollRad: number;
  bounceY: number;
  swayX: number;
  pitchRad: number;
  outcome: RunOutcome;
  stopAccuracyPct: number;
  stopStars: number;
}

export const START_S = 190;
// WDP-4D (123 t) + 6 LHB Express Coaches (6 x 41 t) = 369 tonnes
const MASS_KG = 369_000;
const MAX_RAIL_POWER_W = 3_150_000; // 4,500 HP diesel-electric prime mover
const MAX_TRACTIVE_EFFORT_N = 405_000;
const MAX_SERVICE_BRAKE_N = 430_000; // Distributed air brakes across loco + 6 LHB coaches
const EMERGENCY_BRAKE_N = 840_000;
const GRAVITY = 9.81;
const MAX_SPEED_KMH = 130;

/**
 * Custom 1D spline train physics for WDP-4D + 6 LHB Express Coaches:
 * - 8-notch diesel-electric throttle with governor lag
 * - Distributed service & emergency air brakes
 * - Uphill/downhill ghat slope physics
 * - Centrifugal curve roll & rail-joint spring-damper suspension
 * - Endless multi-station stopping evaluation & automatic next-station progression
 */
export class TrainPhysics {
  private readonly spline: TrackSpline;

  public s = START_S;
  public speedMs = 0;
  public throttleNotch = 0;
  private engineLoad = 0;

  public serviceBrakeHeld = false;
  public emergencyBrakeActive = false;
  private brakePressure = 0;

  private rollRad = 0;
  private rollVel = 0;
  private bounceY = 0;
  private bounceVel = 0;
  private swayX = 0;
  private swayVel = 0;
  private pitchRad = 0;
  private pitchVel = 0;
  private lastJointIndex = 0;

  private activeStationIndex = 0;
  private stationsStoppedCount = 0;
  private stopHoldTimer = 0;
  public outcome: RunOutcome = 'running';
  public stopAccuracyPct = 0;
  public stopStars = 0;

  constructor(spline: TrackSpline) {
    this.spline = spline;
    this.reset();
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
    this.activeStationIndex = 0;
    this.stationsStoppedCount = 0;
    this.stopHoldTimer = 0;
    this.outcome = 'running';
    this.stopAccuracyPct = 0;
    this.stopStars = 0;
  }

  public continueToNextStation(): void {
    if (this.outcome === 'stopped_success') {
      this.activeStationIndex++;
      this.outcome = 'running';
      this.stopHoldTimer = 0;
      this.emergencyBrakeActive = false;
    }
  }

  public setThrottle(notch: number): void {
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
    this.emergencyBrakeActive = !this.emergencyBrakeActive;
    if (this.emergencyBrakeActive) {
      this.throttleNotch = 0;
    }
  }

  public step(dtRaw: number): TrainTelemetry {
    const dt = Math.min(dtRaw, 0.05);
    this.spline.ensureWindow(this.s);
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

    // 2. Longitudinal forces (Traction, Resistance, Slope, Braking)
    let tractiveForce = 0;
    if (this.engineLoad > 0.002 && !this.serviceBrakeHeld && !this.emergencyBrakeActive) {
      const notchPower = MAX_RAIL_POWER_W * this.engineLoad;
      const notchMaxTraction = MAX_TRACTIVE_EFFORT_N * (0.24 + 0.76 * (this.throttleNotch / 8));
      const vEff = Math.max(this.speedMs, 2.0);
      tractiveForce = Math.min(notchMaxTraction, notchPower / vEff);
    }

    // Davis rolling resistance + aerodynamic drag for loco + 6 LHB coaches
    const rollingRes =
      this.speedMs > 0.01 ? MASS_KG * GRAVITY * (0.0014 + 0.000032 * this.speedMs) : 0;
    const aeroDrag = 0.5 * 1.225 * 11.2 * 1.35 * this.speedMs * this.speedMs;

    // Uphill/downhill slope gravity component
    const slopeForce = -MASS_KG * GRAVITY * frame.slope;

    const brakeForce = this.emergencyBrakeActive
      ? EMERGENCY_BRAKE_N
      : MAX_SERVICE_BRAKE_N * this.brakePressure;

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

    const maxMs = MAX_SPEED_KMH / 3.6;
    if (this.speedMs > maxMs) {
      this.speedMs = maxMs;
    }

    this.s += this.speedMs * dt;
    const updatedFrame = this.spline.sampleAt(this.s);
    const speedKmh = this.speedMs * 3.6;

    // 3. Curve limit & overspeed detection
    const absKappa = Math.abs(updatedFrame.curvature);
    let curveLimitKmh = MAX_SPEED_KMH;
    if (absKappa > 0.0012) {
      const safeMs = Math.sqrt(0.95 / absKappa);
      curveLimitKmh = Math.min(MAX_SPEED_KMH, Math.max(45, Math.round((safeMs * 3.6) / 5) * 5));
    }
    const isCurveOverspeed = absKappa > 0.0014 && speedKmh > curveLimitKmh + 1.5;

    // 4. Centrifugal Curve Roll & Rail-Joint Suspension
    const lateralAccel = this.speedMs * this.speedMs * updatedFrame.curvature;
    const targetRoll = Math.max(-0.085, Math.min(0.085, -lateralAccel * 0.032));
    this.rollVel += ((targetRoll - this.rollRad) * 28 - this.rollVel * 7.5) * dt;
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

    this.bounceVel += (-this.bounceY * 62 - this.bounceVel * 9.2) * dt;
    this.bounceY += this.bounceVel * dt;

    this.swayVel += (-this.swayX * 36 - this.swayVel * 7.2) * dt;
    this.swayX += this.swayVel * dt;

    const targetPitch =
      (this.emergencyBrakeActive ? 0.012 : this.brakePressure * 0.005) - this.engineLoad * 0.004;
    this.pitchVel += ((targetPitch - this.pitchRad) * 34 - this.pitchVel * 8.5) * dt;
    this.pitchRad += this.pitchVel * dt;

    // 5. Endless Multi-Station Progression & Stop Evaluation
    let station: StationDef = TrackSpline.getStationByIndex(this.activeStationIndex);
    // Automatically track next upcoming station if player passes without stopping
    if (this.s > station.stopEndS + 42) {
      this.activeStationIndex++;
      station = TrackSpline.getStationByIndex(this.activeStationIndex);
      this.stopHoldTimer = 0;
    }

    const inStopZone = this.s >= station.stopStartS && this.s <= station.stopEndS;
    const distanceToStationM = station.s - this.s;

    if (this.outcome === 'running') {
      if (inStopZone && speedKmh < 0.45) {
        this.stopHoldTimer += dt;
        if (this.stopHoldTimer >= 0.45) {
          this.speedMs = 0;
          this.outcome = 'stopped_success';
          this.stationsStoppedCount++;
          const halfZone = (station.stopEndS - station.stopStartS) * 0.5;
          const err = Math.abs(this.s - station.s);
          this.stopAccuracyPct = Math.round(Math.max(60, 100 - (err / halfZone) * 36));
          this.stopStars = this.stopAccuracyPct >= 90 ? 3 : this.stopAccuracyPct >= 75 ? 2 : 1;
        }
      } else {
        this.stopHoldTimer = 0;
      }
    }

    const emitSparks =
      (this.emergencyBrakeActive && speedKmh > 3) || (isCurveOverspeed && speedKmh > 12);

    return {
      s: this.s,
      speedMs: this.speedMs,
      speedKmh,
      throttleNotch: this.throttleNotch,
      engineLoad: this.engineLoad,
      serviceBrakeHeld: this.serviceBrakeHeld,
      emergencyBrakeActive: this.emergencyBrakeActive,
      brakePressure: this.brakePressure,
      slopePercent: updatedFrame.slope * 100,
      curvature: updatedFrame.curvature,
      curveLimitKmh,
      isCurveOverspeed,
      emitSparks,
      railJointTriggered,
      stationName: station.english,
      stationHindi: station.hindi,
      stationIndex: this.activeStationIndex,
      stationsStoppedCount: this.stationsStoppedCount,
      distanceToStationM,
      inStopZone,
      rollRad: this.rollRad,
      bounceY: this.bounceY,
      swayX: this.swayX,
      pitchRad: this.pitchRad,
      outcome: this.outcome,
      stopAccuracyPct: this.stopAccuracyPct,
      stopStars: this.stopStars,
    };
  }
}
