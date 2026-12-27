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

export interface StationDef {
  index: number;
  s: number;
  stopStartS: number;
  stopEndS: number;
  english: string;
  hindi: string;
  subtext: string;
}

export interface AheadCurveInfo {
  hasCurve: boolean;
  limitKmh: number;
  distanceM: number;
  inCurve: boolean;
}

export const TRACK_GAUGE = 1.676; // Indian Railways Broad Gauge (1676 mm)
export const HALF_GAUGE = TRACK_GAUGE * 0.5;
export const ADJACENT_TRACK_OFFSET = -5.4; // Parallel broad-gauge mainline track center-to-center spacing

export const STATION_INTERVAL_M = 2000;
export const FIRST_STATION_S = 2280;
export const STOP_ZONE_HALF_LEN = 24;
export const MAX_ROUTE_SPEED_KMH = 130;

export const STATION_CYCLE: Array<{ english: string; hindi: string; code: string }> = [
  { english: 'ITARSI JN', hindi: 'इटारसी जं.', code: 'ET · WCR' },
  { english: 'HOSHANGABAD', hindi: 'होशंगाबाद', code: 'NDPM · WCR' },
  { english: 'BHOPAL JN', hindi: 'भोपाल जं.', code: 'BPL · WCR' },
  { english: 'VIDISHA', hindi: 'विदिशा', code: 'BHS · WCR' },
  { english: 'BINA JN', hindi: 'बीना जं.', code: 'BINA · WCR' },
  { english: 'JHANSI JN', hindi: 'झाँसी जं.', code: 'VGLJ · NCR' },
  { english: 'GWALIOR JN', hindi: 'ग्वालियर जं.', code: 'GWL · NCR' },
];

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const WAYPOINT_STEP_M = 125;
const SAMPLE_STEP_M = 0.5;

export const ZONE_LEN_M = 350;

export function curvatureToSpeedLimitKmh(absKappa: number): number {
  if (absKappa <= 0.0022) return MAX_ROUTE_SPEED_KMH;
  if (absKappa <= 0.0038) return 110;
  if (absKappa <= 0.0056) return 90;
  if (absKappa <= 0.0078) return 75;
  if (absKappa <= 0.0115) return 60;
  return 45;
}

/**
 * Endless deterministic broad-gauge spline route with smooth curves,
 * ghat/hill gradients, steel-truss river bridges, level crossings,
 * steady 350m speed limit zones, and Indian Railways stations every ~2.0 km.
 */
export class TrackSpline {
  private readonly waypoints: THREE.Vector3[] = [];
  private waypointHeadPos = new THREE.Vector3(0, 0, 0);
  private waypointHeading = 0;
  private nextWaypointIdx = 0;

  private readonly frames: TrackFrame[] = [];
  private readonly zoneSpeedCache = new Map<number, number>();
  private baseFrameIndex = 0;
  private splineHeadS = 0;
  private splineSegIdx = 0;

  constructor() {
    this.seedStart();
    this.ensureWindow(680);
  }

  private seedStart(): void {
    this.appendWaypoint(new THREE.Vector3(0, 0, -WAYPOINT_STEP_M));
    this.appendWaypoint(new THREE.Vector3(0, 0, 0));
    this.appendWaypoint(new THREE.Vector3(0, 0, WAYPOINT_STEP_M));
    this.appendWaypoint(new THREE.Vector3(0, 0, WAYPOINT_STEP_M * 2));
    this.waypointHeadPos.set(0, 0, WAYPOINT_STEP_M * 2);
    this.nextWaypointIdx = 3;
    this.splineSegIdx = 1;
  }

  public reset(anchorS = 680): void {
    this.waypoints.length = 0;
    this.frames.length = 0;
    this.zoneSpeedCache.clear();
    this.baseFrameIndex = 0;
    this.splineHeadS = 0;
    this.waypointHeading = 0;
    this.seedStart();
    this.ensureWindow(Math.max(680, anchorS));
  }

  private appendWaypoint(p: THREE.Vector3): void {
    this.waypoints.push(p);
  }

  private generateNextWaypoint(): void {
    const idx = this.nextWaypointIdx++;
    const approxS = idx * WAYPOINT_STEP_M;

    const cycleOffset =
      (((approxS - FIRST_STATION_S) % STATION_INTERVAL_M) + STATION_INTERVAL_M) %
      STATION_INTERVAL_M;
    const nearStation = cycleOffset < 220 || cycleOffset > STATION_INTERVAL_M - 220;

    const blockLocal = approxS % STATION_INTERVAL_M;
    const nearBridge =
      approxS < STATION_INTERVAL_M
        ? approxS >= 1060 && approxS <= 1380
        : blockLocal >= 640 && blockLocal <= 940;
    const nearCrossing =
      approxS < STATION_INTERVAL_M
        ? approxS >= 1560 && approxS <= 1800
        : blockLocal >= 1200 && blockLocal <= 1450;

    let dHeading = 0;
    let targetY = 0;

    if (idx <= 7 || nearStation) {
      dHeading = 0;
      targetY = 0;
    } else if (nearBridge) {
      dHeading = Math.sin(idx * 0.7) * 0.04;
      targetY = 6.2;
    } else if (nearCrossing) {
      dHeading = 0;
      targetY = 0.0;
    } else {
      const waveA = Math.sin(idx * 0.62 + 0.4);
      const waveB = Math.cos(idx * 0.37 - 0.8);
      dHeading = waveA * 0.25 + waveB * 0.13;
      const elevWave = Math.max(0, Math.sin((blockLocal / STATION_INTERVAL_M) * Math.PI * 1.15));
      targetY = elevWave * 5.8;
    }

    this.waypointHeading += dHeading;
    const dx = Math.sin(this.waypointHeading) * WAYPOINT_STEP_M;
    const dz = Math.cos(this.waypointHeading) * WAYPOINT_STEP_M;
    const nextY = this.waypointHeadPos.y + (targetY - this.waypointHeadPos.y) * 0.36;

    this.waypointHeadPos = new THREE.Vector3(
      this.waypointHeadPos.x + dx,
      nextY,
      this.waypointHeadPos.z + dz
    );
    this.appendWaypoint(this.waypointHeadPos);
  }

  private evalCatmullRom(seg: number, t: number, outPos: THREE.Vector3): void {
    const p0 = this.waypoints[seg - 1];
    const p1 = this.waypoints[seg];
    const p2 = this.waypoints[seg + 1];
    const p3 = this.waypoints[seg + 2];

    const t2 = t * t;
    const t3 = t2 * t;

    outPos.set(
      0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      0.5 *
        (2 * p1.z +
          (-p0.z + p2.z) * t +
          (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
          (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
    );
  }

  public ensureWindow(centerS: number): void {
    const targetHeadS = centerS + 780;
    const minTailS = Math.max(0, centerS - 960);
    const framesBefore = this.frames.length;

    const posA = new THREE.Vector3();
    const posB = new THREE.Vector3();
    const segTemp = new THREE.Vector3();

    while (this.splineHeadS < targetHeadS) {
      while (this.splineSegIdx + 3 >= this.waypoints.length) {
        this.generateNextWaypoint();
      }

      const subSteps = 60;
      const segPts: THREE.Vector3[] = [];
      const segArc: number[] = [0];
      let totalSegLen = 0;

      for (let i = 0; i <= subSteps; i++) {
        const pt = new THREE.Vector3();
        this.evalCatmullRom(this.splineSegIdx, i / subSteps, pt);
        segPts.push(pt);
        if (i > 0) {
          totalSegLen += pt.distanceTo(segPts[i - 1]);
          segArc.push(totalSegLen);
        }
      }

      const segStartS = this.splineHeadS;
      const segEndS = segStartS + totalSegLen;
      let nextEmitIndex = this.baseFrameIndex + this.frames.length;
      let nextEmitS = nextEmitIndex * SAMPLE_STEP_M;

      while (nextEmitS <= segEndS) {
        const localArc = Math.max(0, nextEmitS - segStartS);
        let k = 0;
        while (k < subSteps - 1 && segArc[k + 1] < localArc) {
          k++;
        }
        const span = Math.max(0.0001, segArc[k + 1] - segArc[k]);
        const frac = (localArc - segArc[k]) / span;
        posA.lerpVectors(segPts[k], segPts[k + 1], frac);

        const tApprox = (k + frac) / subSteps;
        const tPrev = Math.max(0, tApprox - 0.015);
        const tNext = Math.min(1, tApprox + 0.015);
        this.evalCatmullRom(this.splineSegIdx, tPrev, segTemp);
        this.evalCatmullRom(this.splineSegIdx, tNext, posB);
        const tangent = posB.clone().sub(segTemp).normalize();

        const right = new THREE.Vector3().crossVectors(WORLD_UP, tangent).normalize();
        const up = new THREE.Vector3().crossVectors(tangent, right).normalize();

        this.frames.push({
          s: nextEmitS,
          position: posA.clone(),
          tangent,
          right,
          up,
          curvature: 0,
          slope: tangent.y,
        });

        nextEmitIndex++;
        nextEmitS = nextEmitIndex * SAMPLE_STEP_M;
      }

      this.splineHeadS = segEndS;
      this.splineSegIdx++;
    }

    const span = 8;
    const startCalc = Math.max(0, framesBefore - span * 2);
    for (let i = startCalc; i < this.frames.length; i++) {
      const iPrev = Math.max(0, i - span);
      const iNext = Math.min(this.frames.length - 1, i + span);
      const ds = (iNext - iPrev) * SAMPLE_STEP_M;
      if (ds > 0.01) {
        const dTx = this.frames[iNext].tangent.x - this.frames[iPrev].tangent.x;
        const dTz = this.frames[iNext].tangent.z - this.frames[iPrev].tangent.z;
        const signedDot = -(dTx * this.frames[i].right.x + dTz * this.frames[i].right.z);
        this.frames[i].curvature = signedDot / ds;
      }
    }

    const minKeepGlobalIdx = Math.floor(minTailS / SAMPLE_STEP_M);
    const dropCount = minKeepGlobalIdx - this.baseFrameIndex;
    if (dropCount > 120) {
      this.frames.splice(0, dropCount);
      this.baseFrameIndex += dropCount;
    }
  }

  public findSafeStraightRestoreS(
    beforeS: number,
    minAllowedS = 680,
    consistTailM = 160
  ): number {
    const tailMargin = Math.max(150, Math.min(620, consistTailM));
    this.reset(Math.max(minAllowedS, beforeS));
    const minValid = Math.max(minAllowedS, this.baseFrameIndex * SAMPLE_STEP_M + tailMargin + 20);
    const searchStart = Math.max(minValid, beforeS - 85);

    const isConsistClearAndStraight = (candS: number): boolean => {
      const blockMin = Math.max(0, Math.floor((candS - tailMargin) / STATION_INTERVAL_M));
      const blockMax = Math.floor((candS + 200) / STATION_INTERVAL_M);
      for (let b = blockMin; b <= blockMax; b++) {
        const stS = FIRST_STATION_S + b * STATION_INTERVAL_M;
        const crossS = b * STATION_INTERVAL_M + 1320;
        // Entire train [candS - tailMargin .. candS + 18] must clear station roof/platform & phatak
        if (candS + 18 >= stS - 125 && candS - tailMargin <= stS + 125) return false;
        if (candS + 18 >= crossS - 26 && candS - tailMargin <= crossS + 26) return false;
      }

      if (this.getZoneSpeedLimitKmh(candS) < MAX_ROUTE_SPEED_KMH) return false;
      for (let probe = candS - Math.min(tailMargin, 240); probe <= candS + 30; probe += 15) {
        const f = this.sampleAt(probe);
        if (Math.abs(f.curvature) > 0.0014) return false;
      }
      return true;
    };

    for (let cand = searchStart; cand >= minValid; cand -= 12) {
      if (isConsistClearAndStraight(cand)) {
        this.reset(cand);
        return cand;
      }
    }

    // Fallback: step back safely to start straight corridor
    const fallback = Math.max(minAllowedS, beforeS - 320);
    this.reset(fallback);
    for (let cand = fallback; cand >= Math.max(minAllowedS, fallback - 360); cand -= 12) {
      if (isConsistClearAndStraight(cand)) {
        this.reset(cand);
        return cand;
      }
    }

    this.reset(minAllowedS);
    return minAllowedS;
  }

  public sampleAt(s: number): TrackFrame {
    const minS = this.baseFrameIndex * SAMPLE_STEP_M;
    const maxS = (this.baseFrameIndex + this.frames.length - 1) * SAMPLE_STEP_M;
    const clampedS = Math.max(minS, Math.min(maxS, s));

    const exactGlobal = clampedS / SAMPLE_STEP_M - this.baseFrameIndex;
    const i0 = Math.max(0, Math.min(Math.floor(exactGlobal), this.frames.length - 1));
    const i1 = Math.min(i0 + 1, this.frames.length - 1);
    const alpha = Math.max(0, Math.min(1, exactGlobal - i0));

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

    return {
      s: clampedS,
      position,
      tangent,
      right,
      up,
      curvature: f0.curvature + (f1.curvature - f0.curvature) * alpha,
      slope: f0.slope + (f1.slope - f0.slope) * alpha,
    };
  }

  public sampleInto(
    s: number,
    outPos: THREE.Vector3,
    outTangent: THREE.Vector3,
    outRight: THREE.Vector3,
    outUp: THREE.Vector3
  ): { curvature: number; slope: number } {
    const minS = this.baseFrameIndex * SAMPLE_STEP_M;
    const maxS = (this.baseFrameIndex + this.frames.length - 1) * SAMPLE_STEP_M;
    const clampedS = Math.max(minS, Math.min(maxS, s));

    const exactGlobal = clampedS / SAMPLE_STEP_M - this.baseFrameIndex;
    const i0 = Math.max(0, Math.min(Math.floor(exactGlobal), this.frames.length - 1));
    const i1 = Math.min(i0 + 1, this.frames.length - 1);
    const alpha = Math.max(0, Math.min(1, exactGlobal - i0));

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

  public getZoneSpeedLimitKmh(s: number): number {
    const zoneIdx = Math.max(0, Math.floor(s / ZONE_LEN_M));
    const cached = this.zoneSpeedCache.get(zoneIdx);
    if (cached !== undefined) return cached;

    const minS = this.baseFrameIndex * SAMPLE_STEP_M;
    const maxS = (this.baseFrameIndex + Math.max(0, this.frames.length - 1)) * SAMPLE_STEP_M;
    const zStart = zoneIdx * ZONE_LEN_M;
    const zEnd = zStart + ZONE_LEN_M;

    let maxAbsKappa = 0;
    for (let zs = Math.max(minS, zStart); zs < Math.min(maxS, zEnd); zs += 10) {
      const idx = Math.max(0, Math.min(this.frames.length - 1, Math.round(zs / SAMPLE_STEP_M) - this.baseFrameIndex));
      const ak = Math.abs(this.frames[idx]?.curvature ?? 0);
      if (ak > maxAbsKappa) maxAbsKappa = ak;
    }

    const limit = curvatureToSpeedLimitKmh(maxAbsKappa);
    if (maxS >= zEnd && minS <= zStart) {
      this.zoneSpeedCache.set(zoneIdx, limit);
    }
    return limit;
  }

  /**
   * Groups route curves into steady 350m Speed Limit Zones and warns 300m ahead
   * of upcoming lower-limit zones so the HUD never flickers.
   */
  public getAheadCurveInfo(s: number, lookaheadM = 300): AheadCurveInfo {
    const curZone = Math.max(0, Math.floor(s / ZONE_LEN_M));
    const curLimit = this.getZoneSpeedLimitKmh(s);

    const nextStart = (curZone + 1) * ZONE_LEN_M;
    const distToNext = nextStart - s;
    const nextLimit = this.getZoneSpeedLimitKmh(nextStart + 5);

    if (distToNext > 0 && distToNext <= lookaheadM && nextLimit < curLimit) {
      return {
        hasCurve: true,
        limitKmh: nextLimit,
        distanceM: distToNext,
        inCurve: false,
      };
    }

    if (curLimit < MAX_ROUTE_SPEED_KMH) {
      return {
        hasCurve: true,
        limitKmh: curLimit,
        distanceM: 0,
        inCurve: true,
      };
    }

    return {
      hasCurve: false,
      limitKmh: MAX_ROUTE_SPEED_KMH,
      distanceM: 0,
      inCurve: false,
    };
  }

  public static getStationByIndex(index: number): StationDef {
    const item = STATION_CYCLE[index % STATION_CYCLE.length];
    const s = FIRST_STATION_S + index * STATION_INTERVAL_M;
    return {
      index,
      s,
      stopStartS: s - STOP_ZONE_HALF_LEN,
      stopEndS: s + STOP_ZONE_HALF_LEN,
      english: item.english,
      hindi: item.hindi,
      subtext: `ELEV 328m · ${item.code}`,
    };
  }

  public static getBridgeSpanInRange(
    sStart: number,
    sEnd: number
  ): { startS: number; endS: number } | null {
    const blockIdx = Math.floor(((sStart + sEnd) * 0.5) / STATION_INTERVAL_M);
    const localStart = blockIdx === 0 ? 1160 : 720;
    const localEnd = blockIdx === 0 ? 1300 : 860;
    const bStart = blockIdx * STATION_INTERVAL_M + localStart;
    const bEnd = blockIdx * STATION_INTERVAL_M + localEnd;
    if (bEnd >= sStart && bStart <= sEnd) {
      return { startS: bStart, endS: bEnd };
    }
    return null;
  }

  public static getLevelCrossingInRange(sStart: number, sEnd: number): number | null {
    const blockIdx = Math.floor(((sStart + sEnd) * 0.5) / STATION_INTERVAL_M);
    const localCross = blockIdx === 0 ? 1680 : 1320;
    const crossS = blockIdx * STATION_INTERVAL_M + localCross;
    if (crossS >= sStart + 16 && crossS <= sEnd - 16) {
      return crossS;
    }
    return null;
  }

  public static getNextLevelCrossing(s: number): number {
    const blockIdx = Math.floor(s / STATION_INTERVAL_M);
    const localCross = blockIdx === 0 ? 1680 : 1320;
    const cand = blockIdx * STATION_INTERVAL_M + localCross;
    if (cand >= s - 15) return cand;
    const nextBlock = blockIdx + 1;
    const nextLocal = nextBlock === 0 ? 1680 : 1320;
    return nextBlock * STATION_INTERVAL_M + nextLocal;
  }
}
