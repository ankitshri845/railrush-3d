import { CameraMode } from '../camera/CameraController';
import { TrainTelemetry } from '../physics/TrainPhysics';

export interface HUDCallbacks {
  onThrottleChange: (notch: number) => void;
  onBrakeHold: (held: boolean) => void;
  onEmergencyBrakeToggle: () => void;
  onHornHold: (held: boolean) => void;
  onToggleCamera: () => void;
  onToggleMute: () => boolean;
  onToggleFullscreen: () => void;
  onContinueRoute: () => void;
  onRestartRun: () => void;
}

/**
 * Compact, responsive mobile HUD (Landscape & Portrait):
 * - Top Center: Speed (km/h), Notch, Next Station countdown, Grade, Curve Overspeed alert
 * - Top Right: Sound Mute & Fullscreen/Landscape buttons
 * - Left: Compact Vertical Throttle Notch Slider (0–8)
 * - Right Bottom: HORN hold, CAM (CHASE / CAB / FLYBY), BRAKE hold, E-BRAKE
 */
export class HUD {
  private readonly speedEl: HTMLElement;
  private readonly notchEl: HTMLElement;
  private readonly stationNameEl: HTMLElement;
  private readonly stationEl: HTMLElement;
  private readonly gradientEl: HTMLElement;
  private readonly overspeedEl: HTMLElement;

  private readonly throttleTrack: HTMLElement;
  private readonly throttleFill: HTMLElement;
  private readonly throttleThumb: HTMLElement;
  private readonly throttleBadge: HTMLElement;
  private readonly notchTicks: HTMLElement[] = [];

  private readonly hornBtn: HTMLButtonElement;
  private readonly brakeBtn: HTMLButtonElement;
  private readonly eBrakeBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly fsBtn: HTMLButtonElement;

  private readonly bannerOverlay: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerStars: HTMLElement;
  private readonly bannerScore: HTMLElement;
  private readonly bannerSubtitle: HTMLElement;

  private activeNotch = 0;

  constructor(container: HTMLElement, callbacks: HUDCallbacks) {
    container.innerHTML = `
      <div class="hud-layer">
        <!-- Top Center Compact Telemetry Pill -->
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
              <span class="tel-label">NOTCH</span>
              <span id="hud-notch" class="tel-notch">IDLE</span>
            </div>
            <div class="tel-divider"></div>
            <div class="tel-block tel-station-block">
              <span id="hud-station-name" class="tel-label">ITARSI JN</span>
              <span id="hud-station" class="tel-station">1.61 km</span>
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

        <!-- Top Right Utility Controls (Audio Mute + Fullscreen/Landscape) -->
        <div class="hud-top-right">
          <button id="btn-mute" class="util-btn" type="button" title="Toggle Audio">
            <span id="mute-label">🔊 SFX</span>
          </button>
          <button id="btn-fs" class="util-btn" type="button" title="Fullscreen Landscape">
            <span id="fs-label">⛶ FULL</span>
          </button>
        </div>

        <!-- Left Thumb: Compact Vertical 0–8 Throttle Notch Slider -->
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

        <!-- Right Thumb: HORN + CAM + BRAKE + E-BRAKE -->
        <div class="hud-right-controls">
          <div class="right-top-row">
            <button id="btn-horn" class="hud-btn horn-btn" type="button">
              <span class="btn-main">HORN</span>
              <span class="btn-sub">HOLD</span>
            </button>

            <button id="btn-cam" class="hud-btn cam-btn" type="button">
              <span class="btn-sub">CAMERA</span>
              <span class="btn-main" id="cam-label">CHASE</span>
            </button>
          </div>

          <button id="btn-brake" class="hud-btn brake-btn" type="button">
            <span class="btn-main">BRAKE</span>
            <span class="btn-sub">HOLD</span>
          </button>

          <button id="btn-ebrake" class="hud-btn ebrake-btn" type="button">
            <span class="btn-main">E-BRAKE</span>
            <span class="btn-sub" id="ebrake-sub">EMERGENCY</span>
          </button>
        </div>

        <!-- Station Stop Banner -->
        <div id="hud-banner" class="banner-overlay hidden">
          <div class="banner-card">
            <div class="banner-badge">WDP-4D #40103 · 6 LHB COACHES</div>
            <h2 id="banner-title" class="banner-title">Stopped Successfully</h2>
            <div id="banner-stars" class="banner-stars">★★★</div>
            <p id="banner-score" class="banner-score success">Accuracy: 96%</p>
            <p id="banner-sub" class="banner-sub">Clean halt at ITARSI JN platform zone.</p>
            <div class="banner-actions">
              <button id="btn-continue" class="restart-btn" type="button">Continue Route →</button>
              <button id="btn-restart" class="secondary-btn" type="button">Restart</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.speedEl = container.querySelector('#hud-speed')!;
    this.notchEl = container.querySelector('#hud-notch')!;
    this.stationNameEl = container.querySelector('#hud-station-name')!;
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

    this.hornBtn = container.querySelector('#btn-horn')!;
    this.brakeBtn = container.querySelector('#btn-brake')!;
    this.eBrakeBtn = container.querySelector('#btn-ebrake')!;
    this.camBtn = container.querySelector('#btn-cam')!;
    this.muteBtn = container.querySelector('#btn-mute')!;
    this.fsBtn = container.querySelector('#btn-fs')!;

    this.bannerOverlay = container.querySelector('#hud-banner')!;
    this.bannerTitle = container.querySelector('#banner-title')!;
    this.bannerStars = container.querySelector('#banner-stars')!;
    this.bannerScore = container.querySelector('#banner-score')!;
    this.bannerSubtitle = container.querySelector('#banner-sub')!;

    const continueBtn = container.querySelector('#btn-continue') as HTMLButtonElement;
    const restartBtn = container.querySelector('#btn-restart') as HTMLButtonElement;

    // Vertical throttle drag
    const updateThrottleFromPointer = (clientY: number) => {
      const rect = this.throttleTrack.getBoundingClientRect();
      const pad = 14;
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

    // Horn hold button
    const releaseHorn = (e: Event) => {
      e.preventDefault();
      this.hornBtn.classList.remove('active');
      callbacks.onHornHold(false);
    };
    this.hornBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.hornBtn.setPointerCapture(e.pointerId);
      this.hornBtn.classList.add('active');
      callbacks.onHornHold(true);
    });
    this.hornBtn.addEventListener('pointerup', releaseHorn);
    this.hornBtn.addEventListener('pointercancel', releaseHorn);
    this.hornBtn.addEventListener('lostpointercapture', releaseHorn);

    // Service Brake hold button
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

    // Camera toggle (CHASE -> CAB -> FLYBY)
    this.camBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onToggleCamera();
    });

    // Mute toggle
    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = callbacks.onToggleMute();
      this.setMuteUI(muted);
    });

    // Fullscreen / Landscape toggle
    this.fsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleFullscreen();
    });

    continueBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onContinueRoute();
    });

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
    this.throttleThumb.style.bottom = `calc(${pct}% - 15px)`;
    this.throttleBadge.textContent = String(notch);
    this.throttleTrack.setAttribute('aria-valuenow', String(notch));

    for (let i = 0; i < this.notchTicks.length; i++) {
      const tickNotch = 8 - i;
      this.notchTicks[i].classList.toggle('lit', tickNotch <= notch && notch > 0);
      this.notchTicks[i].classList.toggle('current', tickNotch === notch);
    }
  }

  public setCameraLabel(mode: CameraMode): void {
    const el = this.camBtn.querySelector('#cam-label');
    if (el) {
      el.textContent = mode === 'chase' ? 'CHASE' : mode === 'cab' ? 'CAB' : 'FLYBY';
    }
  }

  public setMuteUI(muted: boolean): void {
    const el = this.muteBtn.querySelector('#mute-label');
    if (el) {
      el.textContent = muted ? '🔇 MUTE' : '🔊 SFX';
    }
    this.muteBtn.classList.toggle('muted', muted);
  }

  public setFullscreenUI(isFullscreen: boolean): void {
    const el = this.fsBtn.querySelector('#fs-label');
    if (el) {
      el.textContent = isFullscreen ? '✕ EXIT' : '⛶ FULL';
    }
  }

  public update(t: TrainTelemetry): void {
    this.speedEl.textContent = String(Math.round(t.speedKmh));
    this.notchEl.textContent = t.throttleNotch === 0 ? 'IDLE' : `N${t.throttleNotch}`;
    this.notchEl.classList.toggle('active-power', t.throttleNotch > 0);
    this.stationNameEl.textContent = t.stationName;

    if (t.throttleNotch !== this.activeNotch) {
      this.setThrottleUI(t.throttleNotch);
    }

    if (t.inStopZone) {
      this.stationEl.textContent = 'IN ZONE';
      this.stationEl.className = 'tel-station in-zone';
    } else if (t.distanceToStationM < -24) {
      this.stationEl.textContent = `+${Math.abs(Math.round(t.distanceToStationM))} m`;
      this.stationEl.className = 'tel-station passed';
    } else if (t.distanceToStationM >= 1000) {
      this.stationEl.textContent = `${(t.distanceToStationM / 1000).toFixed(2)} km`;
      this.stationEl.className = 'tel-station';
    } else {
      this.stationEl.textContent = `${Math.max(0, Math.round(t.distanceToStationM))} m`;
      this.stationEl.className =
        t.distanceToStationM < 320 ? 'tel-station approaching' : 'tel-station';
    }

    const g = t.slopePercent;
    this.gradientEl.textContent = `${g > 0.05 ? '+' : ''}${g.toFixed(1)}%`;

    if (t.isCurveOverspeed) {
      this.overspeedEl.classList.remove('hidden');
      const alertText = this.overspeedEl.querySelector('#hud-overspeed-text');
      if (alertText) {
        alertText.textContent = `CURVE OVERSPEED · LIMIT ${t.curveLimitKmh} km/h`;
      }
    } else {
      this.overspeedEl.classList.add('hidden');
    }

    this.eBrakeBtn.classList.toggle('engaged', t.emergencyBrakeActive);
    const eSub = this.eBrakeBtn.querySelector('#ebrake-sub');
    if (eSub) {
      eSub.textContent = t.emergencyBrakeActive ? 'ENGAGED' : 'EMERGENCY';
    }

    if (t.outcome === 'stopped_success') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerTitle.textContent = `Stopped Successfully (${t.stopAccuracyPct}%)`;
      this.bannerStars.textContent = '★'.repeat(t.stopStars) + '☆'.repeat(3 - t.stopStars);
      this.bannerScore.textContent = `Accuracy: ${t.stopAccuracyPct}% · Stops: ${t.stationsStoppedCount}`;
      this.bannerScore.className = 'banner-score success';
      this.bannerSubtitle.textContent = `Arrived cleanly at ${t.stationName}. Throttle up or tap Continue for the next station.`;
    } else {
      this.bannerOverlay.classList.add('hidden');
    }
  }
}
