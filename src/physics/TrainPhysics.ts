import {
  STOP_ZONE_CENTER_S,
  STOP_ZONE_END_S,
  STOP_ZONE_START_S,
  TrackSpline,
} from '../world/TrackSpline';

export type RunOutcome = 'running' | 'stopped_success' | 'overshot' | 'end_buffer';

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
  distanceToStationM: number;
  inStopZone: boolean;
  rollRad: number;
  bounceY: number;
  swayX: number;
  pitchRad: number;
  outcome: RunOutcome;
  stopAccuracyPct: number;
}

const START_S = 40;
const MASS_KG = 123_000; // Authentic WDP-4D ~123 tonnes
const MAX_RAIL_POWER_W = 2_980_000; // 4,500 HP diesel-electric prime mover -> ~2.98 MW at rail
const MAX_TRACTIVE_EFFORT_N = 395_000; // ~400 kN starting tractive effort
const MAX_SERVICE_BRAKE_N = 195_000;
const EMERGENCY_BRAKE_N = 385_000;
const GRAVITY = 9.81;
const MAX_SPEED_KMH = 130;

/**
 * Custom lightweight 1D spline train physics with weighty diesel-electric momentum,
 * 8-notch throttle, service & emergency brakes, slope gravity, centrifugal curve roll,
 * rail-joint spring-damper suspension, and station stopping accuracy evaluation.
 */
export class TrainPhysics {
  private readonly spline: TrackSpline;

  public s = START_S;
  public speedMs = 0;
  public throttleNotch = 0;
  private engineLoad = 0; // 0..1 governor response

  public serviceBrakeHeld = false;
  public emergencyBrakeActive = false;
  private brakePressure = 0; // 0..1

  // Spring-damper suspension state
  private rollRad = 0;
  private rollVel = 0;
  private bounceY = 0;
  private bounceVel = 0;
  private swayX = 0;
  private swayVel = 0;
  private pitchRad = 0;
  private pitchVel = 0;
  private lastJointIndex = 0;

  private stopHoldTimer = 0;
  public outcome: RunOutcome = 'running';
  public stopAccuracyPct = 0;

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
    this.stopHoldTimer = 0;
    this.outcome = 'running';
    this.stopAccuracyPct = 0;
  }

  public setThrottle(notch: number): void {
    const clamped = Math.max(0, Math.min(8, Math.round(notch)));
    this.throttleNotch = clamped;
    // Raising throttle after coming to a halt or manually releasing E-Brake
    if (clamped > 0 && this.emergencyBrakeActive && this.speedMs < 0.2) {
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

  public engageEmergencyBrake(active: boolean): void {
    this.emergencyBrakeActive = active;
    if (active) {
      this.throttleNotch = 0;
    }
  }

  public step(dtRaw: number): TrainTelemetry {
    const dt = Math.min(dtRaw, 0.05);
    const frame = this.spline.sampleAt(this.s);

    // 1. Governor load & brake pressure dynamics
    const targetLoad =
      this.emergencyBrakeActive || this.outcome !== 'running'
        ? 0
        : Math.pow(this.throttleNotch / 8, 1.15);

    const loadRate = targetLoad > this.engineLoad ? 0.72 : 1.35;
    this.engineLoad += (targetLoad - this.engineLoad) * Math.min(1, loadRate * dt * 2.2);

    if (this.emergencyBrakeActive) {
      this.brakePressure = 1;
    } else if (this.serviceBrakeHeld) {
      this.brakePressure = Math.min(1, this.brakePressure + dt * 1.1);
    } else {
      this.brakePressure = Math.max(0, this.brakePressure - dt * 1.5);
    }

    // 2. Longitudinal forces (Traction, Resistance, Slope, Braking)
    let tractiveForce = 0;
    if (this.engineLoad > 0.002 && !this.serviceBrakeHeld && !this.emergencyBrakeActive) {
      const notchPower = MAX_RAIL_POWER_W * this.engineLoad;
      const notchMaxTraction = MAX_TRACTIVE_EFFORT_N * (0.22 + 0.78 * (this.throttleNotch / 8));
      const vEff = Math.max(this.speedMs, 1.8);
      tractiveForce = Math.min(notchMaxTraction, notchPower / vEff);
    }

    // Davis rolling resistance + aerodynamic drag
    const rollingRes =
      this.speedMs > 0.01 ? MASS_KG * GRAVITY * (0.0017 + 0.000038 * this.speedMs) : 0;
    const aeroDrag = 0.5 * 1.225 * 9.8 * 0.72 * this.speedMs * this.speedMs;

    // Uphill/downhill slope gravity component
    const slopeForce = -MASS_KG * GRAVITY * frame.slope;

    // Braking force
    const brakeForce = this.emergencyBrakeActive
      ? EMERGENCY_BRAKE_N
      : MAX_SERVICE_BRAKE_N * this.brakePressure;

    // Net acceleration
    const drivePlusSlope = tractiveForce + slopeForce;
    const resistingMag = rollingRes + aeroDrag + brakeForce;

    if (this.speedMs <= 0.005) {
      // Static hold when stopped unless tractive + slope force overcomes brakes + static friction
      const netForward = drivePlusSlope - (brakeForce + MASS_KG * GRAVITY * 0.003);
      if (netForward > 0 && this.outcome === 'running') {
        this.speedMs += (netForward / MASS_KG) * dt;
      } else {
        this.speedMs = 0;
      }
    } else {
      const netForce = drivePlusSlope - resistingMag;
      this.speedMs = Math.max(0, this.speedMs + (netForce / MASS_KG) * dt);
    }

    // Cap at track ceiling
    const maxMs = MAX_SPEED_KMH / 3.6;
    if (this.speedMs > maxMs) {
      this.speedMs = maxMs;
    }

    // Advance along spline
    this.s += this.speedMs * dt;
    const endBufferS = this.spline.totalLength - 22;
    if (this.s >= endBufferS) {
      this.s = endBufferS;
      this.speedMs = 0;
      this.throttleNotch = 0;
      if (this.outcome === 'running') {
        this.outcome = 'end_buffer';
      }
    }

    const updatedFrame = this.spline.sampleAt(this.s);
    const speedKmh = this.speedMs * 3.6;

    // 3. Curve limit & overspeed detection
    const absKappa = Math.abs(updatedFrame.curvature);
    let curveLimitKmh = MAX_SPEED_KMH;
    if (absKappa > 0.0012) {
      // Safe lateral acceleration threshold ~0.92 m/s^2 for Indian broad-gauge curved turnouts
      const safeMs = Math.sqrt(0.92 / absKappa);
      curveLimitKmh = Math.min(MAX_SPEED_KMH, Math.max(45, Math.round((safeMs * 3.6) / 5) * 5));
    }
    const isCurveOverspeed = absKappa > 0.0014 && speedKmh > curveLimitKmh + 1.5;

    // 4. Centrifugal Curve Roll & Spring-Damper Rail-Joint Suspension
    const lateralAccel = this.speedMs * this.speedMs * updatedFrame.curvature;
    // Outward lean: positive curvature (curving right) rolls body slightly left/outward
    const targetRoll = Math.max(-0.085, Math.min(0.085, -lateralAccel * 0.032));
    const rollSpring = (targetRoll - this.rollRad) * 28 - this.rollVel * 7.5;
    this.rollVel += rollSpring * dt;
    this.rollRad += this.rollVel * dt;

    // Periodic welded rail-joint impulse every 13 m
    const jointIndex = Math.floor(this.s / 13);
    if (jointIndex !== this.lastJointIndex && this.speedMs > 1.5) {
      this.lastJointIndex = jointIndex;
      const intensity = Math.min(1.0, this.speedMs / 28);
      this.bounceVel -= (0.14 + Math.random() * 0.07) * intensity;
      this.swayVel += ((jointIndex % 2 === 0 ? 1 : -1) * 0.09 + (Math.random() - 0.5) * 0.04) * intensity;
      this.pitchVel -= 0.014 * intensity;
    }

    // Subtle continuous track roughness vibration at speed
    if (this.speedMs > 2) {
      const rumble = Math.sin(this.s * 1.9) * 0.025 * Math.min(1, this.speedMs / 25);
      this.bounceVel += rumble * dt * 14;
    }

    // Vertical spring-damper
    this.bounceVel += (-this.bounceY * 62 - this.bounceVel * 9.2) * dt;
    this.bounceY += this.bounceVel * dt;

    // Lateral sway spring-damper
    this.swayVel += (-this.swayX * 36 - this.swayVel * 7.2) * dt;
    this.swayX += this.swayVel * dt;

    // Pitch spring-damper (subtle nose dive under heavy braking, squat under notch 8)
    const targetPitch =
      (this.emergencyBrakeActive ? 0.012 : this.brakePressure * 0.005) - this.engineLoad * 0.004;
    this.pitchVel += ((targetPitch - this.pitchRad) * 34 - this.pitchVel * 8.5) * dt;
    this.pitchRad += this.pitchVel * dt;

    // 5. Station Stopping Check (Itarsi Jn green zone: 1778 m .. 1822 m)
    const inStopZone = this.s >= STOP_ZONE_START_S && this.s <= STOP_ZONE_END_S;
    const distanceToStationM = STOP_ZONE_CENTER_S - this.s;

    if (this.outcome === 'running') {
      if (inStopZone && speedKmh < 0.45) {
        this.stopHoldTimer += dt;
        if (this.stopHoldTimer >= 0.45) {
          this.speedMs = 0;
          this.outcome = 'stopped_success';
          const halfZone = (STOP_ZONE_END_S - STOP_ZONE_START_S) * 0.5;
          const err = Math.abs(this.s - STOP_ZONE_CENTER_S);
          this.stopAccuracyPct = Math.round(Math.max(60, 100 - (err / halfZone) * 36));
        }
      } else {
        this.stopHoldTimer = 0;
        if (this.s > STOP_ZONE_END_S + 48 && speedKmh < 0.5) {
          this.outcome = 'overshot';
        }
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
      distanceToStationM,
      inStopZone,
      rollRad: this.rollRad,
      bounceY: this.bounceY,
      swayX: this.swayX,
      pitchRad: this.pitchRad,
      outcome: this.outcome,
      stopAccuracyPct: this.stopAccuracyPct,
    };
  }
}
