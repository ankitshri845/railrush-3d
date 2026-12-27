import { TrainTelemetry } from '../physics/TrainPhysics';

/**
 * Pure Web Audio API procedural WDP-4D / WAP-7 sound synthesizer (zero external audio files):
 * - All audio routed through a Master DynamicsCompressorNode + Master Gain capped at 0.45 (zero clipping/crackling)
 * - Smooth setTargetAtTime(..., ctx.currentTime, 0.05) on every parameter update (zero pops/clicks)
 * - Clean warm low-pass filtered (< 220 Hz) rhythmic EMD diesel thump/chug (45–95 Hz sub-bass), zero siren/whine
 * - Soft muffled low-mid broad-gauge track clack (140–240 Hz filtered noise thud)
 * - Subtle quiet double-beep overspeed alert once every 2 seconds
 * - Authentic dual-tone air horn, pneumatic brake hiss, Monsoon rain wash, and derailment rumble
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private initialized = false;
  public muted = false;
  private volume = 0.78;
  private isElectricLoco = false;

  // Diesel prime mover nodes (strictly low-pass filtered < 220 Hz, warm 45–95 Hz sub-bass chug)
  private dieselOscA: OscillatorNode | null = null;
  private dieselOscB: OscillatorNode | null = null;
  private dieselChugLfo: OscillatorNode | null = null;
  private dieselChugDepth: GainNode | null = null;
  private dieselChugAmp: GainNode | null = null;
  private dieselFilter: BiquadFilterNode | null = null;
  private dieselGain: GainNode | null = null;

  // WAP-7 electric traction hum (soft, warm, non-piercing)
  private electricOscA: OscillatorNode | null = null;
  private electricOscB: OscillatorNode | null = null;
  private electricFilter: BiquadFilterNode | null = null;
  private electricGain: GainNode | null = null;

  // Brake hiss, ballast drag & rain ambiance nodes
  private noiseBuffer: AudioBuffer | null = null;
  private brakeHissGain: GainNode | null = null;
  private ballastGrindGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private isRainActive = false;

  // Dual-tone air horn nodes
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornGain: GainNode | null = null;
  private hornHeld = false;

  // Quiet double-beep overspeed timer (fires once every 2.0 seconds)
  private lastOverspeedBeepAt = -10;

  private get effectiveMasterGain(): number {
    return this.muted ? 0 : Math.min(0.45, this.volume * 0.45);
  }

  public unlock(): void {
    if (!this.initialized) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx();

      // Master DynamicsCompressorNode prevents any clipping or crackling at all speeds/notches
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -18;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 8;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.14;

      // Master Gain strictly capped at 0.45
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.effectiveMasterGain;

      this.compressor.connect(this.masterGain);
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
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.effectiveMasterGain, this.ctx.currentTime, 0.05);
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
      this.masterGain.gain.setTargetAtTime(this.effectiveMasterGain, this.ctx.currentTime, 0.05);
    }
    return this.muted;
  }

  public setRainAmbient(active: boolean): void {
    this.isRainActive = active;
    if (this.ctx && this.rainGain) {
      this.rainGain.gain.setTargetAtTime(active ? 0.1 : 0, this.ctx.currentTime, 0.2);
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Slightly pink-tinted noise so filtered hits feel warm rather than harsh white static
    let b0 = 0;
    let b1 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.96 * b0 + white * 0.04;
      b1 = 0.85 * b1 + white * 0.15;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + white * 0.25) * 0.9));
    }
    return buf;
  }

  private setupDieselEngine(ctx: AudioContext): void {
    // Hard low-pass strictly below 220 Hz for warm, deep EMD diesel thump/chug
    this.dieselFilter = ctx.createBiquadFilter();
    this.dieselFilter.type = 'lowpass';
    this.dieselFilter.frequency.value = 118;
    this.dieselFilter.Q.value = 0.55;

    this.dieselChugAmp = ctx.createGain();
    this.dieselChugAmp.gain.value = 0.62;

    this.dieselGain = ctx.createGain();
    this.dieselGain.gain.value = 0.24;

    // Deep sub-bass prime-mover sine (45–95 Hz)
    this.dieselOscA = ctx.createOscillator();
    this.dieselOscA.type = 'sine';
    this.dieselOscA.frequency.value = 46;

    // Subtle soft second harmonic triangle for diesel piston warmth (tamed by <220 Hz lowpass)
    this.dieselOscB = ctx.createOscillator();
    this.dieselOscB.type = 'triangle';
    this.dieselOscB.frequency.value = 92;

    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.22;

    // Deep combustion rumble bed from pink-tinted noise buffer
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.noiseBuffer;
    rumbleSrc.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 125;
    rumbleFilter.Q.value = 0.5;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.22;
    rumbleSrc.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(this.dieselFilter);
    rumbleSrc.start();

    // Smooth rhythmic EMD diesel chug pulse AM LFO (tempo rises cleanly from Notch 0 to 8)
    this.dieselChugLfo = ctx.createOscillator();
    this.dieselChugLfo.type = 'sine';
    this.dieselChugLfo.frequency.value = 3.4;

    this.dieselChugDepth = ctx.createGain();
    this.dieselChugDepth.gain.value = 0.22;
    this.dieselChugLfo.connect(this.dieselChugDepth);
    this.dieselChugDepth.connect(this.dieselChugAmp.gain);

    this.dieselOscA.connect(this.dieselFilter);
    this.dieselOscB.connect(oscBGain);
    oscBGain.connect(this.dieselFilter);
    this.dieselFilter.connect(this.dieselChugAmp);
    this.dieselChugAmp.connect(this.dieselGain);
    this.dieselGain.connect(this.compressor!);

    this.dieselOscA.start();
    this.dieselOscB.start();
    this.dieselChugLfo.start();
  }

  private setupElectricTraction(ctx: AudioContext): void {
    this.electricFilter = ctx.createBiquadFilter();
    this.electricFilter.type = 'lowpass';
    this.electricFilter.frequency.value = 460;
    this.electricFilter.Q.value = 0.65;

    this.electricGain = ctx.createGain();
    this.electricGain.gain.value = 0;

    this.electricOscA = ctx.createOscillator();
    this.electricOscA.type = 'sine';
    this.electricOscA.frequency.value = 110;

    this.electricOscB = ctx.createOscillator();
    this.electricOscB.type = 'sine';
    this.electricOscB.frequency.value = 220;

    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.35;

    this.electricOscA.connect(this.electricFilter);
    this.electricOscB.connect(oscBGain);
    oscBGain.connect(this.electricFilter);
    this.electricFilter.connect(this.electricGain);
    this.electricGain.connect(this.compressor!);

    this.electricOscA.start();
    this.electricOscB.start();
  }

  private setupBrakesAndRain(ctx: AudioContext): void {
    if (!this.noiseBuffer) return;

    // Gentle pneumatic air-brake hiss (warm bandpass, capped low)
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = this.noiseBuffer;
    hissSrc.loop = true;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.value = 1850;
    hissFilter.Q.value = 0.8;

    this.brakeHissGain = ctx.createGain();
    this.brakeHissGain.gain.value = 0;

    hissSrc.connect(hissFilter);
    hissFilter.connect(this.brakeHissGain);
    this.brakeHissGain.connect(this.compressor!);
    hissSrc.start();

    // Soft rain wash
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 1350;

    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = this.isRainActive ? 0.1 : 0;

    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.compressor!);
    rainSrc.start();

    // Deep gravel ballast drag rumble during Stage 2–3 derailment
    const grindSrc = ctx.createBufferSource();
    grindSrc.buffer = this.noiseBuffer;
    grindSrc.loop = true;

    const grindFilter = ctx.createBiquadFilter();
    grindFilter.type = 'lowpass';
    grindFilter.frequency.value = 230;
    grindFilter.Q.value = 0.85;

    this.ballastGrindGain = ctx.createGain();
    this.ballastGrindGain.gain.value = 0;

    grindSrc.connect(grindFilter);
    grindFilter.connect(this.ballastGrindGain);
    this.ballastGrindGain.connect(this.compressor!);
    grindSrc.start();
  }

  private setupHorn(ctx: AudioContext): void {
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 1150;
    hornFilter.Q.value = 0.9;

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
    this.hornGain.connect(this.compressor!);

    this.hornOscA.start();
    this.hornOscB.start();
  }

  public setHorn(held: boolean): void {
    if (held) this.unlock();
    this.hornHeld = held;
    if (!this.ctx || !this.hornGain) return;

    const now = this.ctx.currentTime;
    this.hornGain.gain.setTargetAtTime(held ? 0.24 : 0, now, 0.05);
  }

  public triggerCrash(): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Heavy low impact boom
    const boomOsc = this.ctx.createOscillator();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(98, now);
    boomOsc.frequency.exponentialRampToValueAtTime(26, now + 0.72);

    const boomGain = this.ctx.createGain();
    boomGain.gain.setValueAtTime(0.0001, now);
    boomGain.gain.setTargetAtTime(0.45, now, 0.02);
    boomGain.gain.setTargetAtTime(0.0001, now + 0.14, 0.24);
    boomOsc.connect(boomGain);
    boomGain.connect(this.compressor);
    boomOsc.start(now);
    boomOsc.stop(now + 1.15);

    // Muffled metallic crunch burst
    const crunchSrc = this.ctx.createBufferSource();
    crunchSrc.buffer = this.noiseBuffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, now);
    lp.Q.value = 0.7;

    const crunchGain = this.ctx.createGain();
    crunchGain.gain.setValueAtTime(0.0001, now);
    crunchGain.gain.setTargetAtTime(0.38, now, 0.02);
    crunchGain.gain.setTargetAtTime(0.0001, now + 0.22, 0.3);

    crunchSrc.connect(lp);
    lp.connect(crunchGain);
    crunchGain.connect(this.compressor);
    crunchSrc.start(now);
    crunchSrc.stop(now + 1.55);
  }

  public triggerGuardWhistle(): void {
    this.unlock();
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;

    const bursts: Array<[number, number]> = [
      [0, 0.22],
      [0.32, 0.34],
    ];

    for (const [startOff, dur] of bursts) {
      const t0 = now + startOff;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2420, t0);

      const trill = this.ctx.createOscillator();
      trill.type = 'sine';
      trill.frequency.setValueAtTime(17, t0);
      const trillDepth = this.ctx.createGain();
      trillDepth.gain.setValueAtTime(95, t0);
      trill.connect(trillDepth);
      trillDepth.connect(osc.frequency);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.setTargetAtTime(0.11, t0, 0.03);
      g.gain.setTargetAtTime(0.0001, t0 + dur - 0.06, 0.04);

      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      trill.start(t0);
      osc.stop(t0 + dur + 0.14);
      trill.stop(t0 + dur + 0.14);
    }
  }

  public triggerAIHorn(): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 920;
    filter.Q.value = 1.0;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.setTargetAtTime(0.1, now, 0.06);
    g.gain.setTargetAtTime(0.0001, now + 0.56, 0.11);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.setValueAtTime(329.63, now);
    oscA.frequency.setTargetAtTime(304, now + 0.25, 0.35);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'sawtooth';
    oscB.frequency.setValueAtTime(415.3, now);
    oscB.frequency.setTargetAtTime(382, now + 0.25, 0.35);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(g);
    g.connect(this.compressor);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + 1.05);
    oscB.stop(now + 1.05);
  }

  public triggerPassingWhoosh(relativeSpeedMs: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const speedFactor = Math.max(0.55, Math.min(1.25, relativeSpeedMs / 40));

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(680 * speedFactor, now);
    lp.frequency.setTargetAtTime(190, now + 0.12, 0.28);
    lp.Q.value = 0.7;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.setTargetAtTime(0.22 * speedFactor, now, 0.08);
    g.gain.setTargetAtTime(0.0001, now + 0.32, 0.22);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.compressor);
    src.start(now);
    src.stop(now + 1.25);

    // Subtle sub-bass pressure thump
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(84, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.34);

    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.setTargetAtTime(0.18 * speedFactor, now, 0.04);
    tg.gain.setTargetAtTime(0.0001, now + 0.15, 0.12);

    thump.connect(tg);
    tg.connect(this.compressor);
    thump.start(now);
    thump.stop(now + 0.65);
  }

  /**
   * Quiet, subtle double-beep overspeed advisory triggered once every 2.0 seconds (never a harsh siren).
   */
  private triggerOverspeedDoubleBeep(now: number): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    if (now - this.lastOverspeedBeepAt < 2.0) return;
    this.lastOverspeedBeepAt = now;

    const offsets = [0, 0.16];
    for (const off of offsets) {
      const t0 = now + off;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, t0);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.setTargetAtTime(0.055, t0, 0.015);
      g.gain.setTargetAtTime(0.0001, t0 + 0.075, 0.025);

      osc.connect(g);
      g.connect(this.compressor);
      osc.start(t0);
      osc.stop(t0 + 0.18);
    }
  }

  private triggerSleeperThud(intensity = 1): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(98, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.1);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.setTargetAtTime(Math.min(0.28, 0.18 * intensity), now, 0.012);
    g.gain.setTargetAtTime(0.0001, now + 0.045, 0.045);

    osc.connect(g);
    g.connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  /**
   * Soft, muffled low-mid broad-gauge track clack (140–240 Hz filtered noise burst, zero sharp clicks).
   */
  private triggerTrackClack(speedMs: number): void {
    if (!this.ctx || !this.compressor || !this.noiseBuffer || this.muted) return;

    const now = this.ctx.currentTime;
    const bogieGap = Math.max(0.075, Math.min(0.22, 2.2 / Math.max(speedMs, 3.5)));
    const thudVol = Math.min(0.22, 0.07 + speedMs * 0.0045);

    for (let b = 0; b < 2; b++) {
      const t = now + b * bogieGap;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = b === 0 ? 175 : 210;
      bp.Q.value = 1.0;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(thudVol, t + 0.014);
      g.gain.setTargetAtTime(0.0001, t + 0.025, 0.032);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.compressor);
      src.start(t);
      src.stop(t + 0.14);
    }
  }

  public update(t: TrainTelemetry): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    const isDerailed = t.outcome === 'derailed' || t.derailStage >= 2;
    const load = isDerailed ? 0 : Math.max(t.engineLoad, t.throttleNotch / 9.2);

    if (this.isElectricLoco) {
      if (this.dieselGain) this.dieselGain.gain.setTargetAtTime(0, now, 0.05);

      if (this.electricOscA && this.electricOscB && this.electricFilter && this.electricGain) {
        const speedNorm = Math.min(1, t.speedKmh / 120);
        const fBase = 115 + speedNorm * 195 + load * 45;
        this.electricOscA.frequency.setTargetAtTime(fBase, now, 0.05);
        this.electricOscB.frequency.setTargetAtTime(fBase * 2.0, now, 0.05);
        this.electricFilter.frequency.setTargetAtTime(360 + speedNorm * 220, now, 0.05);
        const eVol = isDerailed ? 0 : 0.02 + load * 0.065 + speedNorm * 0.035;
        this.electricGain.gain.setTargetAtTime(eVol, now, 0.05);
      }
    } else {
      if (this.electricGain) this.electricGain.gain.setTargetAtTime(0, now, 0.05);

      if (
        this.dieselOscA &&
        this.dieselOscB &&
        this.dieselChugLfo &&
        this.dieselChugDepth &&
        this.dieselFilter &&
        this.dieselGain
      ) {
        // Warm sub-bass EMD diesel thump (45–95 Hz), filter strictly < 220 Hz
        const fA = 45 + load * 48;
        this.dieselOscA.frequency.setTargetAtTime(fA, now, 0.05);
        this.dieselOscB.frequency.setTargetAtTime(fA * 2.0, now, 0.05);
        this.dieselChugLfo.frequency.setTargetAtTime(3.3 + load * 8.2, now, 0.05);
        this.dieselChugDepth.gain.setTargetAtTime(0.2 + load * 0.14, now, 0.05);
        this.dieselFilter.frequency.setTargetAtTime(118 + load * 96, now, 0.05);
        const engVol = t.outcome === 'derailed' ? 0.05 : isDerailed ? 0.1 : 0.22 + load * 0.18;
        this.dieselGain.gain.setTargetAtTime(engVol, now, 0.05);
      }
    }

    if (t.railJointTriggered && !isDerailed) {
      this.triggerTrackClack(t.speedMs);
    }

    if (t.sleeperThudTriggered) {
      this.triggerSleeperThud(Math.min(1.25, 0.55 + t.speedMs / 25));
    }

    if (this.ballastGrindGain) {
      const grindActive = (t.derailStage === 2 || t.derailStage === 3) && t.speedKmh > 1.0;
      const grindVol = grindActive ? Math.min(0.26, 0.05 + (t.speedKmh / 100) * 0.21) : 0;
      this.ballastGrindGain.gain.setTargetAtTime(grindVol, now, 0.05);
    }

    if (this.brakeHissGain) {
      const brakingAtSpeed = !isDerailed && t.brakePressure > 0.05 && t.speedKmh > 1.5;
      const hissVol = brakingAtSpeed ? Math.min(0.095, t.brakePressure * 0.095) : 0;
      this.brakeHissGain.gain.setTargetAtTime(hissVol, now, 0.05);
    }

    // Quiet subtle double-beep once every 2s during curve overspeed or Stage 1 wheel climb
    if (
      !isDerailed &&
      t.outcome === 'running' &&
      (t.isCurveOverspeed || t.derailStage === 1) &&
      t.speedKmh > 12
    ) {
      this.triggerOverspeedDoubleBeep(now);
    }

    if (this.hornGain) {
      this.hornGain.gain.setTargetAtTime(this.hornHeld ? 0.24 : 0, now, 0.05);
    }
  }
}
