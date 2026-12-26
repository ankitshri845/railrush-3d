import * as THREE from 'three';

export interface TrackFrame {
  s: number;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  slope: number;
}

export const TRACK_GAUGE = 1.676; // Indian Railways Broad Gauge (1676 mm)
export const HALF_GAUGE = TRACK_GAUGE * 0.5;

export const STATION_CENTER_S = 1800;
export const STOP_ZONE_START_S = 1778;
export const STOP_ZONE_END_S = 1822;
export const STOP_ZONE_CENTER_S = (STOP_ZONE_START_S + STOP_ZONE_END_S) * 0.5;

export const BRIDGE_START_S = 720;
export const BRIDGE_END_S = 880;

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/**
 * 2.5 km scenic broad-gauge spline track with smooth S-curves,
 * one gentle hill + viaduct bridge gradient, and a straight station at 1.8 km.
 */
export class TrackSpline {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly totalLength: number;
  private readonly frames: TrackFrame[] = [];
  private readonly sampleStep: number = 0.5;

  constructor() {
    // Control points roughly spaced ~100-150 m apart, scaled cleanly to ~2,500 m total length
    const rawPoints: THREE.Vector3[] = [
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, 130),
      new THREE.Vector3(0, 0, 260),
      // Gentle right curve + start of climb
      new THREE.Vector3(16, 1.2, 390),
      new THREE.Vector3(58, 3.6, 520),
      new THREE.Vector3(110, 6.2, 645),
      // Bridge approach & viaduct across river valley (crest ~7.5 m)
      new THREE.Vector3(145, 7.5, 760),
      new THREE.Vector3(165, 7.5, 890),
      // Descent with sweeping S-curve (sharpest curve around s=1100-1320m)
      new THREE.Vector3(168, 5.6, 1020),
      new THREE.Vector3(122, 2.8, 1140),
      new THREE.Vector3(54, 0.7, 1255),
      new THREE.Vector3(24, 0.0, 1380),
      // Smooth straighten-out into Itarsi Jn approach
      new THREE.Vector3(38, 0, 1510),
      new THREE.Vector3(60, 0, 1640),
      // Straight flat section through Itarsi Jn station (1680 - 2100 m)
      new THREE.Vector3(78, 0, 1770),
      new THREE.Vector3(96, 0, 1900),
      new THREE.Vector3(114, 0, 2030),
      new THREE.Vector3(132, 0, 2160),
      // Final gentle bend and run-off
      new THREE.Vector3(146, 0, 2290),
      new THREE.Vector3(154, 0, 2430),
      new THREE.Vector3(158, 0, 2500),
    ];

    const initialCurve = new THREE.CatmullRomCurve3(rawPoints, false, 'centripetal', 0.5);
    const measuredLen = initialCurve.getLength();
    const scaleFactor = 2500 / measuredLen;
    const scaledPoints = rawPoints.map((p) =>
      new THREE.Vector3(p.x * scaleFactor, p.y, p.z * scaleFactor)
    );

    this.curve = new THREE.CatmullRomCurve3(scaledPoints, false, 'centripetal', 0.5);
    this.totalLength = this.curve.getLength();
    this.buildLookupTable();
  }

  private buildLookupTable(): void {
    const count = Math.floor(this.totalLength / this.sampleStep) + 1;
    const rawFrames: TrackFrame[] = [];

    for (let i = 0; i < count; i++) {
      const s = Math.min(i * this.sampleStep, this.totalLength);
      const u = s / this.totalLength;
      const position = this.curve.getPointAt(u);
      const tangent = this.curve.getTangentAt(u).normalize();
      const right = new THREE.Vector3().crossVectors(WORLD_UP, tangent).normalize();
      const up = new THREE.Vector3().crossVectors(tangent, right).normalize();

      rawFrames.push({
        s,
        position,
        tangent,
        right,
        up,
        curvature: 0,
        slope: tangent.y,
      });
    }

    // Compute signed horizontal curvature kappa = (T_next - T_prev)_xz dot (-right) / (2 * ds)
    // (positive curvature = curving toward world-right of travel direction)
    const span = 8; // 4m half-window for smooth curvature without spline-knot spikes
    for (let i = 0; i < rawFrames.length; i++) {
      const iPrev = Math.max(0, i - span);
      const iNext = Math.min(rawFrames.length - 1, i + span);
      const ds = (iNext - iPrev) * this.sampleStep;
      if (ds > 0.01) {
        const dTx = rawFrames[iNext].tangent.x - rawFrames[iPrev].tangent.x;
        const dTz = rawFrames[iNext].tangent.z - rawFrames[iPrev].tangent.z;
        // Geometric right of forward motion is -right (since right = WORLD_UP x tangent = +X = port when facing +Z)
        const signedDot = -(dTx * rawFrames[i].right.x + dTz * rawFrames[i].right.z);
        rawFrames[i].curvature = signedDot / ds;
      }
      this.frames.push(rawFrames[i]);
    }
  }

  public sampleAt(s: number): TrackFrame {
    const clampedS = Math.max(0, Math.min(this.totalLength, s));
    const exactIdx = clampedS / this.sampleStep;
    const i0 = Math.min(Math.floor(exactIdx), this.frames.length - 1);
    const i1 = Math.min(i0 + 1, this.frames.length - 1);
    const alpha = exactIdx - i0;

    const f0 = this.frames[i0];
    const f1 = this.frames[i1];

    if (i0 === i1 || alpha <= 0) {
      return {
        s: clampedS,
        position: f0.position.clone(),
        tangent: f0.tangent.clone(),
        right: f0.right.clone(),
        up: f0.up.clone(),
        curvature: f0.curvature,
        slope: f0.slope,
      };
    }

    const position = f0.position.clone().lerp(f1.position, alpha);
    const tangent = f0.tangent.clone().lerp(f1.tangent, alpha).normalize();
    const right = new THREE.Vector3().crossVectors(WORLD_UP, tangent).normalize();
    const up = new THREE.Vector3().crossVectors(tangent, right).normalize();
    const curvature = f0.curvature + (f1.curvature - f0.curvature) * alpha;
    const slope = f0.slope + (f1.slope - f0.slope) * alpha;

    return { s: clampedS, position, tangent, right, up, curvature, slope };
  }

  /**
   * Writes interpolated frame into pre-allocated output vectors to avoid GC pressure per frame.
   */
  public sampleInto(
    s: number,
    outPos: THREE.Vector3,
    outTangent: THREE.Vector3,
    outRight: THREE.Vector3,
    outUp: THREE.Vector3
  ): { curvature: number; slope: number } {
    const clampedS = Math.max(0, Math.min(this.totalLength, s));
    const exactIdx = clampedS / this.sampleStep;
    const i0 = Math.min(Math.floor(exactIdx), this.frames.length - 1);
    const i1 = Math.min(i0 + 1, this.frames.length - 1);
    const alpha = exactIdx - i0;

    const f0 = this.frames[i0];
    const f1 = this.frames[i1];

    outPos.lerpVectors(f0.position, f1.position, alpha);
    outTangent.lerpVectors(f0.tangent, f1.tangent, alpha).normalize();
    outRight.crossVectors(WORLD_UP, outTangent).normalize();
    outUp.crossVectors(outTangent, outRight).normalize();

    return {
      curvature: f0.curvature + (f1.curvature - f0.curvature) * alpha,
      slope: f0.slope + (f1.slope - f0.slope) * alpha,
    };
  }
}
