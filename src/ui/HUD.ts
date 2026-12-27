import { CameraMode } from '../camera/CameraController';
import { TrainTelemetry } from '../physics/TrainPhysics';
import { WeatherMode } from '../world/Environment';

export interface HUDCallbacks {
  onThrottleChange: (notch: number) => void;
  onBrakeHold: (held: boolean) => void;
  onEmergencyBrakeToggle: () => void;
  onHornHold: (held: boolean) => void;
  onToggleCamera: () => void;
  onFocusVehicle: (index: number) => void;
  onCycleWeather: () => WeatherMode;
  onToggleMute: () => boolean;
  onToggleFullscreen: () => void;
  onOpenMenu: () => void;
  onContinueRoute: () => void;
  onResetOnTrack: () => void;
  onRestartRun: () => void;
}

/**
 * Compact, responsive mobile HUD (Landscape & Portrait):
 * - Top Center: Speed, Notch, Next Station countdown, Score & Stars, Boarding Progress, Curve Advisories
 * - Top Right: Weather/Time toggle (Day/Sunset/Night/Rain), Mute, Fullscreen, Menu
 * - Left: Compact Vertical Throttle Notch Slider (0–8)
 * - Right Bottom: HORN hold, CAM (CHASE / CAB / FLYBY), BRAKE hold, E-BRAKE
 * - Station Stop & Derailment Overlays
 */
export class HUD {
  private readonly rootLayer: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly notchEl: HTMLElement;
  private readonly stationNameEl: HTMLElement;
  private readonly stationEl: HTMLElement;
  private readonly scoreEl: HTMLElement;
  private readonly starsEl: HTMLElement;

  private readonly overspeedEl: HTMLElement;
  private readonly advisoryEl: HTMLElement;
  private readonly slipEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly boardingEl: HTMLElement;
  private readonly boardingFillEl: HTMLElement;
  private readonly boardingLabelEl: HTMLElement;

  private readonly throttleTrack: HTMLElement;
  private readonly throttleFill: HTMLElement;
  private readonly throttleThumb: HTMLElement;
  private readonly throttleBadge: HTMLElement;
  private readonly notchTicks: HTMLElement[] = [];

  private readonly hornBtn: HTMLButtonElement;
  private readonly brakeBtn: HTMLButtonElement;
  private readonly eBrakeBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly weatherBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly fsBtn: HTMLButtonElement;
  private readonly menuBtn: HTMLButtonElement;

  private readonly bannerOverlay: HTMLElement;
  private readonly bannerBadge: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerStars: HTMLElement;
  private readonly bannerScore: HTMLElement;
  private readonly bannerSubtitle: HTMLElement;
  private readonly continueBtn: HTMLButtonElement;
  private readonly resetTrackBtn: HTMLButtonElement;
  private readonly focusBar: HTMLElement;
  private readonly focusBtns: HTMLButtonElement[] = [];

  private activeNotch = 0;
  private lastToastId = 0;
  private toastTimer = 0;
  private locoLabel = 'WDP-4D ERS #40103';

  constructor(container: HTMLElement, callbacks: HUDCallbacks) {
    container.innerHTML = `
      <div class="hud-layer" id="hud-layer">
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
              <span id="hud-stars" class="tel-label tel-stars">★★★</span>
              <span id="hud-score" class="tel-score">0</span>
            </div>
          </div>

          <div id="hud-boarding" class="boarding-pill hidden">
            <div class="boarding-head">
              <span id="hud-boarding-label">BOARDING PASSENGERS...</span>
            </div>
            <div class="boarding-bar-bg">
              <div id="hud-boarding-fill" class="boarding-bar-fill"></div>
            </div>
          </div>

          <div id="hud-overspeed" class="overspeed-alert hidden">
            <span class="alert-dot"></span>
            <span id="hud-overspeed-text">CURVE OVERSPEED — REDUCE SPEED</span>
          </div>

          <div id="hud-advisory" class="advisory-pill hidden"></div>
          <div id="hud-slip" class="slip-pill hidden">⚠ WET RAIL WHEEL SLIP — EASE THROTTLE</div>
          <div id="hud-toast" class="toast-pill hidden"></div>
        </div>

        <!-- Top Right Utility Controls (Weather/Time + Audio Mute + Fullscreen + Menu) -->
        <div class="hud-top-right">
          <button id="btn-weather" class="util-btn" type="button" title="Cycle Day / Sunset / Night / Rain">
            <span id="weather-label">☀ DAY</span>
          </button>
          <button id="btn-mute" class="util-btn" type="button" title="Toggle Audio">
            <span id="mute-label">🔊 SFX</span>
          </button>
          <button id="btn-fs" class="util-btn" type="button" title="Fullscreen Landscape">
            <span id="fs-label">⛶ FULL</span>
          </button>
          <button id="btn-menu" class="util-btn" type="button" title="Main Menu">
            <span>🏠 MENU</span>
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

        <!-- Bottom-Center Vehicle Focus Selector -->
        <div id="hud-focus-bar" class="focus-bar" role="tablist" aria-label="Focus Vehicle">
          <button class="focus-pill active" data-focus="0" type="button">LOCO</button>
          <button class="focus-pill" data-focus="1" type="button">C1</button>
          <button class="focus-pill" data-focus="2" type="button">C2</button>
          <button class="focus-pill" data-focus="3" type="button">C3</button>
          <button class="focus-pill" data-focus="4" type="button">C4</button>
          <button class="focus-pill" data-focus="5" type="button">C5</button>
          <button class="focus-pill" data-focus="6" type="button">C6</button>
        </div>

        <!-- Station Stop / Derailment Modal -->
        <div id="hud-banner" class="banner-overlay hidden">
          <div class="banner-card" id="banner-card">
            <div id="banner-badge" class="banner-badge">WDP-4D #40103 · 6 LHB COACHES</div>
            <h2 id="banner-title" class="banner-title">Stopped Successfully</h2>
            <div id="banner-stars" class="banner-stars">★★★</div>
            <p id="banner-score" class="banner-score success">Accuracy: 96%</p>
            <p id="banner-sub" class="banner-sub">Clean halt at ITARSI JN platform zone.</p>
            <div class="banner-actions">
              <button id="btn-continue" class="restart-btn" type="button">Continue Route →</button>
              <button id="btn-reset-track" class="restart-btn hidden" type="button">Reset on Track</button>
              <button id="btn-restart" class="secondary-btn" type="button">Restart</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.rootLayer = container.querySelector('#hud-layer')!;
    this.speedEl = container.querySelector('#hud-speed')!;
    this.notchEl = container.querySelector('#hud-notch')!;
    this.stationNameEl = container.querySelector('#hud-station-name')!;
    this.stationEl = container.querySelector('#hud-station')!;
    this.scoreEl = container.querySelector('#hud-score')!;
    this.starsEl = container.querySelector('#hud-stars')!;

    this.overspeedEl = container.querySelector('#hud-overspeed')!;
    this.advisoryEl = container.querySelector('#hud-advisory')!;
    this.slipEl = container.querySelector('#hud-slip')!;
    this.toastEl = container.querySelector('#hud-toast')!;
    this.boardingEl = container.querySelector('#hud-boarding')!;
    this.boardingFillEl = container.querySelector('#hud-boarding-fill')!;
    this.boardingLabelEl = container.querySelector('#hud-boarding-label')!;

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
    this.weatherBtn = container.querySelector('#btn-weather')!;
    this.muteBtn = container.querySelector('#btn-mute')!;
    this.fsBtn = container.querySelector('#btn-fs')!;
    this.menuBtn = container.querySelector('#btn-menu')!;

    this.bannerOverlay = container.querySelector('#hud-banner')!;
    this.bannerBadge = container.querySelector('#banner-badge')!;
    this.bannerTitle = container.querySelector('#banner-title')!;
    this.bannerStars = container.querySelector('#banner-stars')!;
    this.bannerScore = container.querySelector('#banner-score')!;
    this.bannerSubtitle = container.querySelector('#banner-sub')!;
    this.continueBtn = container.querySelector('#btn-continue') as HTMLButtonElement;
    this.resetTrackBtn = container.querySelector('#btn-reset-track') as HTMLButtonElement;
    const restartBtn = container.querySelector('#btn-restart') as HTMLButtonElement;

    this.focusBar = container.querySelector('#hud-focus-bar')!;
    this.focusBar.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.focusBar.addEventListener('touchstart', (e) => e.stopPropagation(), { passive: true });
    this.focusBar.querySelectorAll<HTMLButtonElement>('.focus-pill').forEach((btn) => {
      this.focusBtns.push(btn);
      const idx = Number(btn.dataset.focus ?? '0');
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.setFocusIndex(idx);
        callbacks.onFocusVehicle(idx);
      });
    });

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

    this.eBrakeBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onEmergencyBrakeToggle();
    });

    this.camBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      callbacks.onToggleCamera();
    });

    this.weatherBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const mode = callbacks.onCycleWeather();
      this.setWeatherLabel(mode);
    });

    this.muteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const muted = callbacks.onToggleMute();
      this.setMuteUI(muted);
    });

    this.fsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onToggleFullscreen();
    });

    this.menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onOpenMenu();
    });

    this.continueBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onContinueRoute();
    });

    this.resetTrackBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onResetOnTrack();
    });

    restartBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRestartRun();
    });

    this.setThrottleUI(0);
  }

  public setVisible(visible: boolean): void {
    this.rootLayer.classList.toggle('hidden', !visible);
  }

  public setLocoLabel(label: string): void {
    this.locoLabel = label;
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

  public setFocusIndex(index: number): void {
    const clamped = Math.max(0, Math.min(6, Math.round(index)));
    for (let i = 0; i < this.focusBtns.length; i++) {
      this.focusBtns[i].classList.toggle('active', i === clamped);
    }
  }

  public setWeatherLabel(mode: WeatherMode): void {
    const el = this.weatherBtn.querySelector('#weather-label');
    if (el) {
      el.textContent =
        mode === 'day'
          ? '☀ DAY'
          : mode === 'sunset'
            ? '🌅 SUNSET'
            : mode === 'night'
              ? '🌙 NIGHT'
              : '🌧 RAIN';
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

  public update(t: TrainTelemetry, dt: number): void {
    this.speedEl.textContent = String(Math.round(t.speedKmh));
    this.notchEl.textContent = t.throttleNotch === 0 ? 'IDLE' : `N${t.throttleNotch}`;
    this.notchEl.classList.toggle('active-power', t.throttleNotch > 0);
    this.stationNameEl.textContent = t.stationName;
    this.scoreEl.textContent = String(t.score);
    this.starsEl.textContent = '★'.repeat(t.overallStars) + '☆'.repeat(3 - t.overallStars);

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

    // Curve overspeed & Stage 1–3 progressive derailment alert
    if (t.outcome === 'derailing') {
      this.overspeedEl.classList.remove('hidden');
      const alertText = this.overspeedEl.querySelector('#hud-overspeed-text');
      if (alertText) {
        alertText.textContent =
          t.derailStage === 2
            ? 'DERAILMENT — BALLAST DRAG'
            : 'DERAILMENT — LOCO ROLLING OVER';
      }
    } else if (t.derailStage === 1 && t.outcome === 'running') {
      this.overspeedEl.classList.remove('hidden');
      const alertText = this.overspeedEl.querySelector('#hud-overspeed-text');
      if (alertText) {
        alertText.textContent = `⚠ WHEEL CLIMB (${t.curveLimitKmh} km/h) — HIT E-BRAKE!`;
      }
    } else if (t.isCurveOverspeed && t.outcome === 'running') {
      this.overspeedEl.classList.remove('hidden');
      const alertText = this.overspeedEl.querySelector('#hud-overspeed-text');
      if (alertText) {
        alertText.textContent = `ZONE OVERSPEED · LIMIT ${t.curveLimitKmh} km/h`;
      }
    } else {
      this.overspeedEl.classList.add('hidden');
    }

    // Ahead 350m Speed Limit Zone / Phatak Crossing Horn Advisory (steady, zero flickering)
    if (t.outcome === 'running' && t.distanceToCrossingM > 10 && t.distanceToCrossingM < 240) {
      this.advisoryEl.classList.remove('hidden');
      this.advisoryEl.textContent = `PHATAK ${Math.round(t.distanceToCrossingM)}m · BLOW HORN`;
    } else if (t.outcome === 'running' && t.aheadCurveLimitKmh < 130) {
      this.advisoryEl.classList.remove('hidden');
      if (t.aheadCurveDistanceM <= 1) {
        this.advisoryEl.textContent = `ZONE LIMIT ${t.aheadCurveLimitKmh} km/h`;
      } else {
        this.advisoryEl.textContent = `SPEED ZONE ${t.aheadCurveLimitKmh} km/h · ${Math.round(t.aheadCurveDistanceM)}m`;
      }
    } else {
      this.advisoryEl.classList.add('hidden');
    }

    // Wet-rail wheel slip indicator
    this.slipEl.classList.toggle('hidden', !t.isWheelSlip);

    // Bonus/penalty toast
    if (t.toastId !== this.lastToastId && t.toastText) {
      this.lastToastId = t.toastId;
      this.toastTimer = 2.4;
      this.toastEl.textContent = t.toastText;
      this.toastEl.classList.remove('hidden');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
      }
    }

    this.eBrakeBtn.classList.toggle('engaged', t.emergencyBrakeActive);
    const eSub = this.eBrakeBtn.querySelector('#ebrake-sub');
    if (eSub) {
      eSub.textContent = t.emergencyBrakeActive ? 'ENGAGED' : 'EMERGENCY';
    }

    if (t.outcome === 'boarding') {
      this.boardingEl.classList.remove('hidden');
      const pct = Math.round(t.boardingProgress * 100);
      const remSec = Math.max(0, 4 * (1 - t.boardingProgress)).toFixed(1);
      this.boardingFillEl.style.width = `${pct}%`;
      this.boardingLabelEl.textContent = `BOARDING AT ${t.stationName} · ${remSec}s`;
    } else {
      this.boardingEl.classList.add('hidden');
    }

    this.focusBar.classList.toggle(
      'hidden',
      t.outcome === 'derailed' || t.outcome === 'stopped_success'
    );

    if (t.outcome === 'stopped_success') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerBadge.textContent = `${this.locoLabel} · 6 LHB COACHES`;
      this.bannerBadge.className = 'banner-badge';
      this.bannerTitle.textContent = `ALL CLEAR — DEPART (${t.stopAccuracyPct}%)`;
      this.bannerStars.textContent = '★'.repeat(t.stopStars) + '☆'.repeat(3 - t.stopStars);
      this.bannerScore.textContent = `Accuracy: ${t.stopAccuracyPct}% · Total Score: ${t.score}`;
      this.bannerScore.className = 'banner-score success';
      this.bannerSubtitle.textContent = `Boarding complete at ${t.stationName}. Throttle up or tap Depart for the next station.`;
      this.continueBtn.textContent = 'ALL CLEAR — DEPART →';
      this.continueBtn.classList.remove('hidden');
      this.resetTrackBtn.classList.add('hidden');
    } else if (t.outcome === 'derailed') {
      this.bannerOverlay.classList.remove('hidden');
      this.bannerBadge.textContent = 'EMERGENCY INCIDENT';
      this.bannerBadge.className = 'banner-badge danger';
      this.bannerTitle.textContent = 'DERAILED!';
      this.bannerStars.textContent = '⚠';
      this.bannerScore.textContent = `Score: ${t.score}`;
      this.bannerScore.className = 'banner-score danger';
      this.bannerSubtitle.textContent = t.derailReason;
      this.continueBtn.classList.add('hidden');
      this.resetTrackBtn.classList.remove('hidden');
    } else {
      this.bannerOverlay.classList.add('hidden');
    }
  }
}
