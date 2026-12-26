import { CameraMode } from '../camera/CameraController';
import { TrainTelemetry } from '../physics/TrainPhysics';

export interface HUDCallbacks {
  onThrottleChange: (notch: number) => void;
  onBrakeHold: (held: boolean) => void;
  onEmergencyBrakeToggle: () => void;
  onToggleCamera: () => void;
  onRestartRun: () => void;
}

/**
 * Clean, thumb-friendly Android Landscape HUD:
 * - Left: Vertical Throttle Notch Slider (0–8)
 * - Right: Brake hold button + E-BRAKE button + Camera toggle
 * - Top Center: Speed (km/h), Current Notch, Distance to Station, and Curve Overspeed warning
 * - Outcome modal on successful platform stop ("Stopped Successfully (Accuracy %)") + Restart Run
 */
export class HUD {
  private readonly speedEl: HTMLElement;
  private readonly notchEl: HTMLElement;
  private readonly stationEl: HTMLElement;
  private readonly gradientEl: HTMLElement;
  private readonly overspeedEl: HTMLElement;

  private readonly throttleTrack: HTMLElement;
  private readonly throttleFill: HTMLElement;
  private readonly throttleThumb: HTMLElement;
  private readonly throttleBadge: HTMLElement;
  private readonly notchTicks: HTMLElement[] = [];

  private readonly brakeBtn: HTMLButtonElement;
  private readonly eBrakeBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;

  private readonly bannerOverlay: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerSubtitle: HTMLElement;
  private readonly bannerScore: HTMLElement;

  private activeNotch = 0;

  constructor(container: HTMLElement, callbacks: HUDCallbacks) {
    container.innerHTML = `
      <div class="hud-layer">
        <!-- Top Center Telemetry Pill -->
        <div class="hud-top-stack">
          <div class="telemetry-pill">
            <div class="tel-block">
              <span class="tel-label">SPEED</span>
              <div class="tel-value-row">
                <span id="hud-speed" class="tel-speed">0</span>
                <span class="tel-unit">km/h</span>
              </div>
            </div>
            <div class="tel-divider"></div>
            <div class="tel-block">
              <span class="tel-label">THROTTLE</span>
              <span id="hud-notch" class="tel-notch">IDLE</span>
            </div>
            <div class="tel-divider"></div>
            <div class="tel-block tel-station-block">
              <span class="tel-label">ITARSI JN</span>
              <span id="hud-station" class="tel-station">1.76 km</span>
            </div>
            <div class="tel-divider"></div>
            <div class="tel-block">
              <span class="tel-label">GRADE</span>
              <span id="hud-grade" class="tel-grade">0.0%</span>
            </div>
          </div>

          <div id="hud-overspeed" class="overspeed-alert hidden">
            <span class="alert-dot"></span>
            <span id="hud-overspeed-text">CURVE OVERSPEED — REDUCE SPEED</span>
          </div>
        </div>

        <!-- Left Thumb: Vertical 0–8 Throttle Notch Slider -->
        <div class="hud-left-controls">
          <div class="throttle-panel">
            <div class="throttle-header">
              <span class="ctrl-tag">NOTCH</span>
              <span id="throttle-badge" class="throttle-badge">0</span>
            </div>
            <div id="throttle-track" class="throttle-track" role="slider" aria-label="Throttle Notch 0 to 8" aria-valuemin="0" aria-valuemax="8" aria-valuenow="0">
              <div id="throttle-fill" class="throttle-fill"></div>
              <div class="throttle-ticks" id="throttle-ticks"></div>
              <div id="throttle-thumb" class="throttle-thumb">
                <span class="thumb-grip"></span>
              </div>
            </div>
          </div>
        </div>

        <!-- Right Thumb: Camera Toggle + Service Brake + E-Brake -->
        <div class="hud-right-controls">
          <button id="btn-cam" class="hud-btn cam-btn" type="button">
            <span class="btn-sub">CAMERA</span>
            <span class="btn-main" id="cam-label">CHASE</span>
          </button>

          <button id="btn-brake" class="hud-btn brake-btn" type="button">
            <span class="btn-main">BRAKE</span>
            <span class="btn-sub">HOLD</span>
          </button>

          <button id="btn-ebrake" class="hud-btn ebrake-btn" type="button">
            <span class="btn-main">E-BRAKE</span>
            <span class="btn-sub" id="ebrake-sub">EMERGENCY</span>
          </button>
        </div>

        <!-- Station Stop / Outcome Overlay -->
        <div id="hud-banner" class="banner-overlay hidden">
          <div class="banner-card">
            <div class="banner-badge">WDP-4D #40103 · ERS</div>
            <h2 id="banner-title" class="banner-title">Stopped Successfully</h2>
            <p id="banner-score" class="banner-score">Accuracy: 96%</p>
            <p id="banner-sub" class="banner-sub">Arrived safely in Itarsi Jn platform zone.</p>
            <button id="btn-restart" class="restart-btn" type="button">Restart Run</button>
          </div>
        </div>
      </div>
    `;

    this.speedEl = container.querySelector('#hud-speed')!;
    this.notchEl = container.querySelector('#hud-notch')!;
    this.stationEl = container.querySelector('#hud-station')!;
    this.gradientEl = container.querySelector('#hud-grade')!;
    this.overspeedEl = container.querySelector('#hud-overspeed')!;

    this.throttleTrack = container.querySelector('#throttle-track')!;
    this.throttleFill = container.querySelector('#throttle-fill')!;
    this.throttleThumb = container.querySelector('#throttle-thumb')!;
    this.throttleBadge = container.querySelector('#throttle-badge')!;

    const ticksContainer = container.querySelector('#throttle-ticks')!;
    for (let n = 8; n >= 0; n--) {
      const tick = document.createElement('div');
      tick.className = 'notch-tick';
      tick.innerHTML = `<span class="tick-bar"></span><span class="tick-num">${n}</span>`;
      ticksContainer.appendChild(tick);
      this.notchTicks.push(tick);
    }

    this.brakeBtn = container.querySelector('#btn-brake')!;
    this.eBrakeBtn = container.querySelector('#btn-ebrake')!;
    this.camBtn = container.querySelector('#btn-cam')!;

    this.bannerOverlay = container.querySelector('#hud-banner')!;
    this.bannerTitle = container.querySelector('#banner-title')!;
    this.bannerScore = container.querySelector('#banner-score')!;
    this.bannerSubtitle = container.querySelector('#banner-sub')!;
    const restartBtn = container.querySelector('#btn-restart') as HTMLButtonElement;

    // Vertical throttle drag with pointer capture for silky mobile thumb control
    const updateThrottleFromPointer = (clientY: number) => {
      const rect = this.throttleTrack.getBoundingClientRect();
      const pad = 16;
      const usableH = Math.max(1, rect.height - pad * 2);
      const rel = 1 - (clientY - (rect.top + pad)) / usableH;
      const clamped = Math.max(0, Math.min(1, rel));
      const notch = Math.round(clamped * 8);
      if (notch !== this.activeNotch) {
        this.setThrottleUI(notch);
        callbacks.onThrottleChange(notch);
      }
    };

    let throttlePointerId: number | null = null;
    this.throttleTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      throttlePointerId = e.pointerId;
      this.throttleTrack.setPointerCapture(e.pointerId);
      updateThrottleFromPointer(e.clientY);
    });
    this.throttleTrack.addEventListener('pointermove', (e) => {
      if (throttlePointerId !== e.pointerId) return;
      e.preventDefault();
      updateThrottleFromPointer(e.clientY);
    });
    const endThrottle = (e: PointerEvent) => {
      if (throttlePointerId === e.pointerId) {
        throttlePointerId = null;
      }
    };
    this.throttleTrack.addEventListener('pointerup', endThrottle);
    this.throttleTrack.addEventListener('pointercancel', endThrottle);

    // Service Brake Hold button
    const releaseBrake = (e: Event) => {
      e.preventDefault();
      this.brakeBtn.classList.remove('active');
      callbacks.onBrakeHold(false);
    };
    this.brakeBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.brakeBtn.setPointerCapture(e.pointerId);
      this.brakeBtn.classList.add('active');
      callbacks.onBrakeHold(true);
    });
    this.brakeBtn.addEventListener('pointerup', releaseBrake);
    this.brakeBtn.addEventListener('pointercancel', releaseBrake);
    this.brakeBtn.addEventListener('lostpointercapture', releaseBrake);

    // Emergency Brake toggle
    this.eBrakeBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onEmergencyBrakeToggle();
    });

    // Camera toggle
    this.camBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onToggleCamera();
    });

    // Restart run
    restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRestartRun();
    });

    this.setThrottleUI(0);
  }

  public setThrottleUI(notch: number): void {
    this.activeNotch = notch;
    const pct = (notch / 8) * 100;
    this.throttleFill.style.height = `${pct}%`;
    this.throttleThumb.style.bottom = `calc(${pct}% - 18px)`;
    this.throttleBadge.textContent = String(notch);
    this.throttleTrack.setAttribute('aria-valuenow', String(notch));

    // notchTicks[0] is N8, notchTicks[8] is N0
    for (let i = 0; i < this.notchTicks.length; i++) {
      const tickNotch = 8 - i;
      this.notchTicks[i].classList.toggle('lit', tickNotch <= notch && notch > 0);
      this.notchTicks[i].classList.toggle('current', tickNotch === notch);
    }
  }

  public setCameraLabel(mode: CameraMode): void {
    const el = this.camBtn.querySelector('#cam-label');
    if (el) {
      el.textContent = mode === 'chase' ? 'CHASE' : 'CAB';
    }
  }

  public update(t: TrainTelemetry): void {
    this.speedEl.textContent = String(Math.round(t.speedKmh));
    this.notchEl.textContent = t.throttleNotch === 0 ? 'IDLE' : `N${t.throttleNotch}`;
    this.notchEl.classList.toggle('active-power', t.throttleNotch > 0);

    if (t.throttleNotch !== this.activeNotch) {
      this.setThrottleUI(t.throttleNotch);
    }

    // Distance to station countdown
    if (t.inStopZone) {
      this.stationEl.textContent = 'IN ZONE';
      this.stationEl.className = 'tel-station in-zone';
    } else if (t.distanceToStationM < -22) {
      this.stationEl.textContent = `PASSED +${Math.abs(Math.round(t.distanceToStationM))} m`;
      this.stationEl.className = 'tel-station passed';
    } else if (t.distanceToStationM >= 1000) {
      this.stationEl.textContent = `${(t.distanceToStationM / 1000).toFixed(2)} km`;
      this.stationEl.className = 'tel-station';
    } else {
      this.stationEl.textContent = `${Math.max(0, Math.round(t.distanceToStationM))} m`;
      this.stationEl.className =
        t.distanceToStationM < 300 ? 'tel-station approaching' : 'tel-station';
    }

    // Slope indicator
    const g = t.slopePercent;
    this.gradientEl.textContent = `${g > 0.05 ? '+' : ''}${g.toFixed(1)}%`;

    // Curve Overspeed Warning
    if (t.isCurveOverspeed) {
      this.overspeedEl.classList.remove('hidden');
      const alertText = this.overspeedEl.querySelector('#hud-overspeed-text');
      if (alertText) {
        alertText.textContent = `CURVE OVERSPEED · LIMIT ${t.curveLimitKmh} km/h`;
      }
    } else {
      this.overspeedEl.classList.add('hidden');
    }

    // Emergency brake button visual state
    this.eBrakeBtn.classList.toggle('engaged', t.emergencyBrakeActive);
    const eSub = this.eBrakeBtn.querySelector('#ebrake-sub');
    if (eSub) {
      eSub.textContent = t.emergencyBrakeActive ? 'ENGAGED' : 'EMERGENCY';
    }

    // Outcome overlay banner
    if (t.outcome === 'stopped_success') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerTitle.textContent = `Stopped Successfully (${t.stopAccuracyPct}%)`;
      this.bannerScore.textContent = `Accuracy: ${t.stopAccuracyPct}%`;
      this.bannerScore.className = 'banner-score success';
      this.bannerSubtitle.textContent = 'Clean halt inside the Itarsi Jn green stopping zone.';
    } else if (t.outcome === 'overshot') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerTitle.textContent = 'Overshot Itarsi Jn';
      this.bannerScore.textContent = 'Missed Platform Zone';
      this.bannerScore.className = 'banner-score warn';
      this.bannerSubtitle.textContent = 'Apply Service Brake earlier on approach to 1.8 km.';
    } else if (t.outcome === 'end_buffer') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerTitle.textContent = 'Reached End of Line';
      this.bannerScore.textContent = 'Buffer Stop at 2.5 km';
      this.bannerScore.className = 'banner-score warn';
      this.bannerSubtitle.textContent = 'Restart run to try stopping at Itarsi Jn (1.8 km).';
    } else {
      this.bannerOverlay.classList.add('hidden');
    }
  }
}
