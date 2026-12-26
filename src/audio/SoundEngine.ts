import { TrainTelemetry } from '../physics/TrainPhysics';

/**
 * Pure Web Audio API procedural WDP-4D sound synthesizer (zero external audio files):
 * - EMD 710 diesel prime-mover chug + rising turbocharger whine (scales with Notch 0–8)
 * - Speed-reactive broad-gauge rail-joint "tak-tak... tak-tak" clack
 * - Authentic Indian Railways dual-tone air horn
 * - Pneumatic air-brake hiss, wheel-flange screech, Monsoon rain ambiance, and derailment crash
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private initialized = false;
  public muted = false;
  private volume = 0.78;
  private isElectricLoco = false;

  // Diesel prime mover nodes
  private dieselOscA: OscillatorNode | null = null;
  private dieselOscB: OscillatorNode | null = null;
  private dieselChugLfo: OscillatorNode | null = null;
  private dieselChugDepth: GainNode | null = null;
  private dieselFilter: BiquadFilterNode | null = null;
  private dieselGain: GainNode | null = null;

  // Turbocharger whine nodes
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;

  // WAP-7 3-phase electric traction motor whine nodes
  private electricOscA: OscillatorNode | null = null;
  private electricOscB: OscillatorNode | null = null;
  private electricGain: GainNode | null = null;

  // Brake hiss, screech & rain ambiance nodes
  private noiseBuffer: AudioBuffer | null = null;
  private brakeHissGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechOsc: OscillatorNode | null = null;
  private rainGain: GainNode | null = null;
  private isRainActive = false;

  // Dual-tone horn nodes
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornGain: GainNode | null = null;
  private hornHeld = false;

  public unlock(): void {
    if (!this.initialized) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.setupDieselEngine(this.ctx);
      this.setupElectricTraction(this.ctx);
      this.setupBrakesAndRain(this.ctx);
      this.setupHorn(this.ctx);

      this.initialized = true;
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.ctx && this.masterGain && !this.muted) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setElectricLoco(isElectric: boolean): void {
    this.isElectricLoco = isElectric;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public setRainAmbient(active: boolean): void {
    this.isRainActive = active;
    if (this.ctx && this.rainGain) {
      this.rainGain.gain.setTargetAtTime(active ? 0.11 : 0, this.ctx.currentTime, 0.25);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private setupDieselEngine(ctx: AudioContext): void {
    this.dieselFilter = ctx.createBiquadFilter();
    this.dieselFilter.type = 'lowpass';
    this.dieselFilter.frequency.value = 160;
    this.dieselFilter.Q.value = 2.4;

    this.dieselGain = ctx.createGain();
    this.dieselGain.gain.value = 0.16;

    this.dieselOscA = ctx.createOscillator();
    this.dieselOscA.type = 'sawtooth';
    this.dieselOscA.frequency.value = 34;

    this.dieselOscB = ctx.createOscillator();
    this.dieselOscB.type = 'triangle';
    this.dieselOscB.frequency.value = 68;

    this.dieselChugLfo = ctx.createOscillator();
    this.dieselChugLfo.type = 'sine';
    this.dieselChugLfo.frequency.value = 5.2;

    this.dieselChugDepth = ctx.createGain();
    this.dieselChugDepth.gain.value = 55;

    this.dieselChugLfo.connect(this.dieselChugDepth);
    this.dieselChugDepth.connect(this.dieselFilter.frequency);

    this.dieselOscA.connect(this.dieselFilter);
    this.dieselOscB.connect(this.dieselFilter);
    this.dieselFilter.connect(this.dieselGain);
    this.dieselGain.connect(this.masterGain!);

    this.dieselOscA.start();
    this.dieselOscB.start();
    this.dieselChugLfo.start();

    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 520;

    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0.002;

    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.masterGain!);
    this.turboOsc.start();
  }

  private setupElectricTraction(ctx: AudioContext): void {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 540;
    bp.Q.value = 0.85;

    this.electricGain = ctx.createGain();
    this.electricGain.gain.value = 0;

    this.electricOscA = ctx.createOscillator();
    this.electricOscA.type = 'sine';
    this.electricOscA.frequency.value = 170;

    this.electricOscB = ctx.createOscillator();
    this.electricOscB.type = 'triangle';
    this.electricOscB.frequency.value = 340;

    this.electricOscA.connect(bp);
    this.electricOscB.connect(bp);
    bp.connect(this.electricGain);
    this.electricGain.connect(this.masterGain!);

    this.electricOscA.start();
    this.electricOscB.start();
  }

  private setupBrakesAndRain(ctx: AudioContext): void {
    if (!this.noiseBuffer) return;

    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = this.noiseBuffer;
    hissSrc.loop = true;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.value = 2800;
    hissFilter.Q.value = 0.9;

    this.brakeHissGain = ctx.createGain();
    this.brakeHissGain.gain.value = 0;

    hissSrc.connect(hissFilter);
    hissFilter.connect(this.brakeHissGain);
    this.brakeHissGain.connect(this.masterGain!);
    hissSrc.start();

    // Metallic brake / flange screech
    this.screechOsc = ctx.createOscillator();
    this.screechOsc.type = 'triangle';
    this.screechOsc.frequency.value = 2450;

    const screechBand = ctx.createBiquadFilter();
    screechBand.type = 'bandpass';
    screechBand.frequency.value = 2500;
    screechBand.Q.value = 6.5;

    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;

    this.screechOsc.connect(screechBand);
    screechBand.connect(this.screechGain);
    this.screechGain.connect(this.masterGain!);
    this.screechOsc.start();

    // Monsoon rain background wash
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 1650;

    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = this.isRainActive ? 0.11 : 0;

    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterGain!);
    rainSrc.start();
  }

  private setupHorn(ctx: AudioContext): void {
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'bandpass';
    hornFilter.frequency.value = 780;
    hornFilter.Q.value = 1.2;

    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;

    this.hornOscA = ctx.createOscillator();
    this.hornOscA.type = 'sawtooth';
    this.hornOscA.frequency.value = 311.13;

    this.hornOscB = ctx.createOscillator();
    this.hornOscB.type = 'sawtooth';
    this.hornOscB.frequency.value = 392.0;

    this.hornOscA.connect(hornFilter);
    this.hornOscB.connect(hornFilter);
    hornFilter.connect(this.hornGain);
    this.hornGain.connect(this.masterGain!);

    this.hornOscA.start();
    this.hornOscB.start();
  }

  public setHorn(held: boolean): void {
    if (held) this.unlock();
    this.hornHeld = held;
    if (!this.ctx || !this.hornGain) return;

    const now = this.ctx.currentTime;
    if (held) {
      this.hornGain.gain.setTargetAtTime(0.32, now, 0.035);
    } else {
      this.hornGain.gain.setTargetAtTime(0, now, 0.08);
    }
  }

  public triggerCrash(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Heavy low impact boom
    const boomOsc = this.ctx.createOscillator();
    boomOsc.type = 'triangle';
    boomOsc.frequency.setValueAtTime(115, now);
    boomOsc.frequency.exponentialRampToValueAtTime(24, now + 0.75);

    const boomGain = this.ctx.createGain();
    boomGain.gain.setValueAtTime(0.65, now);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    boomOsc.connect(boomGain);
    boomGain.connect(this.masterGain);
    boomOsc.start(now);
    boomOsc.stop(now + 0.95);

    // Metallic crunch noise burst
    const crunchSrc = this.ctx.createBufferSource();
    crunchSrc.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(980, now);
    bp.Q.value = 0.8;

    const crunchGain = this.ctx.createGain();
    crunchGain.gain.setValueAtTime(0.55, now);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

    crunchSrc.connect(bp);
    bp.connect(crunchGain);
    crunchGain.connect(this.masterGain);
    crunchSrc.start(now);
    crunchSrc.stop(now + 1.5);
  }

  public triggerGuardWhistle(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const bursts: Array<[number, number]> = [
      [0, 0.24],
      [0.32, 0.38],
    ];

    for (const [startOff, dur] of bursts) {
      const t0 = now + startOff;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2820, t0);

      const trill = this.ctx.createOscillator();
      trill.type = 'sine';
      trill.frequency.setValueAtTime(19, t0);
      const trillDepth = this.ctx.createGain();
      trillDepth.gain.setValueAtTime(140, t0);
      trill.connect(trillDepth);
      trillDepth.connect(osc.frequency);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.025);
      g.gain.setValueAtTime(0.15, t0 + dur - 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t0);
      trill.start(t0);
      osc.stop(t0 + dur + 0.02);
      trill.stop(t0 + dur + 0.02);
    }
  }

  public triggerAIHorn(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 720;
    filter.Q.value = 1.4;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.13, now + 0.14);
    g.gain.setValueAtTime(0.13, now + 0.56);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.88);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(329.63, now);
    oscA.frequency.linearRampToValueAtTime(304, now + 0.88);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.setValueAtTime(415.3, now);
    oscB.frequency.linearRampToValueAtTime(382, now + 0.88);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 0.92);
    oscB.stop(now + 0.92);
  }

  public triggerPassingWhoosh(relativeSpeedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const speedFactor = Math.max(0.55, Math.min(1.5, relativeSpeedMs / 40));

    // Wind rush bandpass sweep (high -> low Doppler pass)
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450 * speedFactor, now);
    bp.frequency.exponentialRampToValueAtTime(240, now + 0.95);
    bp.Q.value = 1.1;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.32 * speedFactor, now + 0.16);
    g.gain.exponentialRampToValueAtTime(0.001, now + 1.05);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 1.08);

    // Sub-bass pressure wave thump as the locos pass side-by-side
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(92, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.34);

    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.001, now);
    tg.gain.linearRampToValueAtTime(0.28 * speedFactor, now + 0.08);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    thump.connect(tg);
    tg.connect(this.masterGain);
    thump.start(now);
    thump.stop(now + 0.45);
  }

  private triggerTrackClack(speedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;

    const now = this.ctx.currentTime;
    const bogieGap = Math.max(0.055, Math.min(0.18, 1.9 / Math.max(speedMs, 4)));

    for (let b = 0; b < 2; b++) {
      const t = now + b * bogieGap;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = b === 0 ? 520 : 620;
      bp.Q.value = 2.8;

      const g = this.ctx.createGain();
      const vol = Math.min(0.24, 0.05 + speedMs * 0.006);
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.065);
    }
  }

  public update(t: TrainTelemetry): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    const isDerailed = t.outcome === 'derailed';
    const load = isDerailed ? 0 : Math.max(t.engineLoad, t.throttleNotch / 10);

    if (this.isElectricLoco) {
      if (this.dieselGain) this.dieselGain.gain.setTargetAtTime(0, now, 0.1);
      if (this.turboGain) this.turboGain.gain.setTargetAtTime(0, now, 0.1);

      if (this.electricOscA && this.electricOscB && this.electricGain) {
        const speedNorm = Math.min(1, t.speedKmh / 120);
        const fBase = 165 + speedNorm * 490 + load * 65;
        this.electricOscA.frequency.setTargetAtTime(fBase, now, 0.1);
        this.electricOscB.frequency.setTargetAtTime(fBase * 2.02, now, 0.1);
        const eVol = isDerailed ? 0 : 0.015 + load * 0.055 + speedNorm * 0.035;
        this.electricGain.gain.setTargetAtTime(eVol, now, 0.12);
      }
    } else {
      if (this.electricGain) this.electricGain.gain.setTargetAtTime(0, now, 0.1);

      if (this.dieselOscA && this.dieselOscB && this.dieselChugLfo && this.dieselFilter && this.dieselGain) {
        this.dieselOscA.frequency.setTargetAtTime(34 + load * 44, now, 0.12);
        this.dieselOscB.frequency.setTargetAtTime(68 + load * 88, now, 0.12);
        this.dieselChugLfo.frequency.setTargetAtTime(4.8 + load * 11.5, now, 0.15);
        this.dieselFilter.frequency.setTargetAtTime(145 + load * 390, now, 0.15);
        this.dieselGain.gain.setTargetAtTime(isDerailed ? 0.04 : 0.14 + load * 0.18, now, 0.15);
      }

      if (this.turboOsc && this.turboGain) {
        this.turboOsc.frequency.setTargetAtTime(460 + load * 1450, now, 0.22);
        this.turboGain.gain.setTargetAtTime(isDerailed ? 0 : 0.002 + load * 0.036, now, 0.18);
      }
    }

    if (t.railJointTriggered && !isDerailed) {
      this.triggerTrackClack(t.speedMs);
    }

    if (this.brakeHissGain && this.screechGain && this.screechOsc) {
      const brakingAtSpeed = !isDerailed && t.brakePressure > 0.05 && t.speedKmh > 1.5;
      const hissVol = brakingAtSpeed ? t.brakePressure * 0.14 : 0;
      this.brakeHissGain.gain.setTargetAtTime(hissVol, now, 0.08);

      const screechActive =
        !isDerailed &&
        (((t.emergencyBrakeActive || t.brakePressure > 0.45) && t.speedKmh > 6) ||
          t.isCurveOverspeed ||
          t.isWheelSlip);
      const screechVol = screechActive
        ? t.emergencyBrakeActive
          ? 0.055
          : t.isWheelSlip
            ? 0.025
            : 0.034
        : 0;
      this.screechOsc.frequency.setTargetAtTime(2350 + Math.sin(now * 9) * 85, now, 0.06);
      this.screechGain.gain.setTargetAtTime(screechVol, now, 0.09);
    }

    if (this.hornHeld && this.hornGain && this.hornGain.gain.value < 0.05) {
      this.hornGain.gain.setTargetAtTime(0.32, now, 0.03);
    }
  }
}
