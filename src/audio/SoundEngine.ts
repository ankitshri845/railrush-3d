import { TrainTelemetry } from '../physics/TrainPhysics';

/**
 * Click-free procedural Web Audio API sound engine:
 * - Zero direct .value assignments during gameplay (every continuous param uses setTargetAtTime(..., 0.06))
 * - Zero LFO, pulse, square, or sawtooth oscillators on engine idle/traction
 * - Seamless 4.5-second brown/pink noise loops via overlap-add sinusoidal crossfade
 * - Clean .stop() and .disconnect() engine graph teardown on loco switches & restarts
 * - Distinct Electric (WAP-7 transformer blower hum + pure sine IGBT traction whine)
 *   vs Diesel (WDP-4D non-pulsing 120-250 Hz brown-noise rumble + pure sine sub-bass)
 * - Strictly suspended/muted in Main Menu & Pause Menu, 0.5s fade-in on play, 0.2s fade-out on exit
 * - Routed through DynamicsCompressorNode -> Master GainNode (<= 0.7)
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private initialized = false;
  private gameplayActive = false;
  private pauseSuspendTimer: number | null = null;

  public muted = false;
  private volume = 0.78;
  private isElectricLoco = false;

  // Engine graph nodes tracked cleanly for full stop() + disconnect() teardown on switch/restart
  private engineStoppables: Array<{ stop: (when?: number) => void }> = [];
  private engineDisconnects: AudioNode[] = [];

  // Diesel nodes (active when !isElectricLoco)
  private dieselOscA: OscillatorNode | null = null;
  private dieselRumbleFilter: BiquadFilterNode | null = null;
  private dieselRumbleGain: GainNode | null = null;
  private dieselToneFilter: BiquadFilterNode | null = null;
  private dieselToneGain: GainNode | null = null;

  // Electric nodes (active when isElectricLoco)
  private elecHumOsc: OscillatorNode | null = null;
  private elecHumGain: GainNode | null = null;
  private elecBlowerGain: GainNode | null = null;
  private elecIgbtOscA: OscillatorNode | null = null;
  private elecIgbtOscB: OscillatorNode | null = null;
  private elecIgbtFilter: BiquadFilterNode | null = null;
  private elecIgbtGain: GainNode | null = null;

  // Seamless >=4s loop buffers
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  // Persistent rolling/brake/weather/horn buses
  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;
  private rollingMuted = true;
  private brakeHissGain: GainNode | null = null;
  private brakeSquealGain: GainNode | null = null;
  private flangeScreechGain: GainNode | null = null;
  private ballastGrindGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private isRainActive = false;

  private hornGain: GainNode | null = null;

  private lastParamUpdateAt = -1;
  private readonly lastParamTargets = new WeakMap<AudioParam, number>();
  private lastOverspeedBeepAt = -10;

  private get effectiveMasterGain(): number {
    return this.muted ? 0 : Math.min(0.7, this.volume * 0.62);
  }

  public get isGameplayAudioActive(): boolean {
    return this.gameplayActive;
  }

  public getAudioState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  /**
   * Smooth exponential parameter scheduling WITHOUT cancelScheduledValues/setValueAtTime jumps
   * so Chrome/Android WebView never produces sample discontinuity or zipper noise.
   */
  private setParamSmooth(
    param: AudioParam | null,
    target: number,
    now: number,
    tau = 0.06
  ): void {
    if (!param) return;
    const prev = this.lastParamTargets.get(param);
    if (prev !== undefined && Math.abs(target - prev) <= 0.004) {
      return;
    }
    this.lastParamTargets.set(param, target);
    param.setTargetAtTime(target, now, tau);
  }

  private ensureInitialized(): void {
    if (this.initialized) return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();

    // Master Compressor -> Master Gain (<= 0.7)
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
    this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
    this.compressor.ratio.setValueAtTime(6, this.ctx.currentTime);
    this.compressor.attack.setValueAtTime(0.005, this.ctx.currentTime);
    this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.setValueAtTime(0, this.ctx.currentTime);
    this.lastParamTargets.set(this.masterGain.gain, 0);

    this.compressor.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.pinkNoiseBuffer = this.createPinkNoiseBuffer(this.ctx);
    this.brownNoiseBuffer = this.createBrownNoiseBuffer(this.ctx);
    this.setupTrackBrakeAndHornBuses(this.ctx);
    this.rebuildEngineGraph();

    this.initialized = true;
  }

  /**
   * Stops and disconnects ALL previous engine audio nodes before building a fresh Diesel or Electric graph.
   */
  public rebuildEngineGraph(): void {
    this.clearEngineGraph();
    if (!this.ctx || !this.compressor || !this.brownNoiseBuffer || !this.pinkNoiseBuffer) return;

    const ctx = this.ctx;
    const t0 = ctx.currentTime;

    if (this.isElectricLoco) {
      // Electric Loco (WAP-7): Quiet transformer/blower idle hum + smooth pure-sine IGBT traction whine
      const blowerSrc = ctx.createBufferSource();
      blowerSrc.buffer = this.pinkNoiseBuffer;
      blowerSrc.loop = true;

      const blowerFilter = ctx.createBiquadFilter();
      blowerFilter.type = 'lowpass';
      blowerFilter.frequency.setValueAtTime(180, t0);
      blowerFilter.Q.setValueAtTime(0.55, t0);

      this.elecBlowerGain = ctx.createGain();
      this.elecBlowerGain.gain.setValueAtTime(0, t0);
      this.lastParamTargets.set(this.elecBlowerGain.gain, 0);

      blowerSrc.connect(blowerFilter);
      blowerFilter.connect(this.elecBlowerGain);
      this.elecBlowerGain.connect(this.compressor);
      blowerSrc.start(t0);

      // Soft 100 Hz transformer sine hum
      this.elecHumOsc = ctx.createOscillator();
      this.elecHumOsc.type = 'sine';
      this.elecHumOsc.frequency.setValueAtTime(100, t0);

      this.elecHumGain = ctx.createGain();
      this.elecHumGain.gain.setValueAtTime(0, t0);
      this.lastParamTargets.set(this.elecHumGain.gain, 0);

      this.elecHumOsc.connect(this.elecHumGain);
      this.elecHumGain.connect(this.compressor);
      this.elecHumOsc.start(t0);

      // Smooth pure-sine rising IGBT/GTO traction whine (zero pulsing/chugging)
      this.elecIgbtFilter = ctx.createBiquadFilter();
      this.elecIgbtFilter.type = 'lowpass';
      this.elecIgbtFilter.frequency.setValueAtTime(520, t0);
      this.elecIgbtFilter.Q.setValueAtTime(0.6, t0);

      this.elecIgbtGain = ctx.createGain();
      this.elecIgbtGain.gain.setValueAtTime(0, t0);
      this.lastParamTargets.set(this.elecIgbtGain.gain, 0);

      this.elecIgbtOscA = ctx.createOscillator();
      this.elecIgbtOscA.type = 'sine';
      this.elecIgbtOscA.frequency.setValueAtTime(140, t0);

      this.elecIgbtOscB = ctx.createOscillator();
      this.elecIgbtOscB.type = 'sine';
      this.elecIgbtOscB.frequency.setValueAtTime(280, t0);

      const igbtSubGain = ctx.createGain();
      igbtSubGain.gain.setValueAtTime(0.24, t0);

      this.elecIgbtOscA.connect(this.elecIgbtFilter);
      this.elecIgbtOscB.connect(igbtSubGain);
      igbtSubGain.connect(this.elecIgbtFilter);
      this.elecIgbtFilter.connect(this.elecIgbtGain);
      this.elecIgbtGain.connect(this.compressor);

      this.elecIgbtOscA.start(t0);
      this.elecIgbtOscB.start(t0);

      this.engineStoppables.push(blowerSrc, this.elecHumOsc, this.elecIgbtOscA, this.elecIgbtOscB);
      this.engineDisconnects.push(
        blowerSrc,
        blowerFilter,
        this.elecBlowerGain,
        this.elecHumOsc,
        this.elecHumGain,
        this.elecIgbtOscA,
        this.elecIgbtOscB,
        igbtSubGain,
        this.elecIgbtFilter,
        this.elecIgbtGain
      );
    } else {
      // Diesel Loco (WDP-4D): Deep non-pulsing 120-250 Hz brown-noise rumble + soft sub-bass sine
      const rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = this.brownNoiseBuffer;
      rumbleSrc.loop = true;

      this.dieselRumbleFilter = ctx.createBiquadFilter();
      this.dieselRumbleFilter.type = 'lowpass';
      this.dieselRumbleFilter.frequency.setValueAtTime(130, t0);
      this.dieselRumbleFilter.Q.setValueAtTime(0.55, t0);

      this.dieselRumbleGain = ctx.createGain();
      this.dieselRumbleGain.gain.setValueAtTime(0, t0);
      this.lastParamTargets.set(this.dieselRumbleGain.gain, 0);

      rumbleSrc.connect(this.dieselRumbleFilter);
      this.dieselRumbleFilter.connect(this.dieselRumbleGain);
      this.dieselRumbleGain.connect(this.compressor);
      rumbleSrc.start(t0);

      // Soft pure-sine sub-bass prime mover (NO LFO, NO triangle/square/saw)
      this.dieselToneFilter = ctx.createBiquadFilter();
      this.dieselToneFilter.type = 'lowpass';
      this.dieselToneFilter.frequency.setValueAtTime(160, t0);
      this.dieselToneFilter.Q.setValueAtTime(0.5, t0);

      this.dieselToneGain = ctx.createGain();
      this.dieselToneGain.gain.setValueAtTime(0, t0);
      this.lastParamTargets.set(this.dieselToneGain.gain, 0);

      this.dieselOscA = ctx.createOscillator();
      this.dieselOscA.type = 'sine';
      this.dieselOscA.frequency.setValueAtTime(54, t0);

      this.dieselOscA.connect(this.dieselToneFilter);
      this.dieselToneFilter.connect(this.dieselToneGain);
      this.dieselToneGain.connect(this.compressor);
      this.dieselOscA.start(t0);

      this.engineStoppables.push(rumbleSrc, this.dieselOscA);
      this.engineDisconnects.push(
        rumbleSrc,
        this.dieselRumbleFilter,
        this.dieselRumbleGain,
        this.dieselOscA,
        this.dieselToneFilter,
        this.dieselToneGain
      );
    }
  }

  private clearEngineGraph(): void {
    for (const s of this.engineStoppables) {
      try {
        s.stop();
      } catch {
        // Ignore already stopped source
      }
    }
    this.engineStoppables = [];
    for (const n of this.engineDisconnects) {
      try {
        n.disconnect();
      } catch {
        // Ignore already disconnected node
      }
    }
    this.engineDisconnects = [];

    this.dieselOscA = null;
    this.dieselRumbleFilter = null;
    this.dieselRumbleGain = null;
    this.dieselToneFilter = null;
    this.dieselToneGain = null;

    this.elecHumOsc = null;
    this.elecHumGain = null;
    this.elecBlowerGain = null;
    this.elecIgbtOscA = null;
    this.elecIgbtOscB = null;
    this.elecIgbtFilter = null;
    this.elecIgbtGain = null;
  }

  public unlock(): void {
    if (!this.gameplayActive) return;
    this.ensureInitialized();
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
  }

  public enterGameplay(forceFreshGraph = false): void {
    if (this.pauseSuspendTimer !== null) {
      window.clearTimeout(this.pauseSuspendTimer);
      this.pauseSuspendTimer = null;
    }

    this.ensureInitialized();
    if (forceFreshGraph && this.initialized) {
      this.rebuildEngineGraph();
    }

    this.gameplayActive = true;
    this.lastParamUpdateAt = -1;
    this.rollingMuted = true;

    if (!this.ctx) return;

    const fadeIn = () => {
      if (!this.ctx || !this.gameplayActive) return;
      const t0 = this.ctx.currentTime;
      const mTarget = this.effectiveMasterGain;

      if (this.masterGain) {
        this.lastParamTargets.set(this.masterGain.gain, mTarget);
        this.masterGain.gain.setTargetAtTime(mTarget, t0, 0.16);
      }

      if (this.isElectricLoco) {
        this.setParamSmooth(this.elecBlowerGain?.gain ?? null, 0.045, t0, 0.16);
        this.setParamSmooth(this.elecHumGain?.gain ?? null, 0.025, t0, 0.16);
        this.setParamSmooth(this.elecIgbtGain?.gain ?? null, 0, t0, 0.16);
      } else {
        this.setParamSmooth(this.dieselRumbleGain?.gain ?? null, 0.16, t0, 0.16);
        this.setParamSmooth(this.dieselToneGain?.gain ?? null, 0.095, t0, 0.16);
      }
      this.setParamSmooth(this.rainGain?.gain ?? null, this.isRainActive ? 0.08 : 0, t0, 0.16);
    };

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().then(fadeIn).catch(() => {});
    } else {
      fadeIn();
    }
  }

  public exitToMenu(): void {
    this.gameplayActive = false;
    this.rollingMuted = true;
    if (this.pauseSuspendTimer !== null) {
      window.clearTimeout(this.pauseSuspendTimer);
      this.pauseSuspendTimer = null;
    }

    if (!this.initialized || !this.ctx) return;
    const t0 = this.ctx.currentTime;

    // 0.2s smooth fade-out (~tau 0.06s reaches ~96% zero within 0.2s, zero discontinuity)
    this.setParamSmooth(this.hornGain?.gain ?? null, 0, t0, 0.03);
    this.setParamSmooth(this.masterGain?.gain ?? null, 0, t0, 0.055);
    this.setParamSmooth(this.dieselRumbleGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.dieselToneGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.elecBlowerGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.elecHumGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.elecIgbtGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.rollGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.brakeHissGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.brakeSquealGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.flangeScreechGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.ballastGrindGain?.gain ?? null, 0, t0, 0.05);
    this.setParamSmooth(this.rainGain?.gain ?? null, 0, t0, 0.05);

    this.pauseSuspendTimer = window.setTimeout(() => {
      this.pauseSuspendTimer = null;
      if (!this.gameplayActive && this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {});
      }
    }, 220);
  }

  public setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gameplayActive && this.ctx && this.masterGain) {
      this.setParamSmooth(this.masterGain.gain, this.effectiveMasterGain, this.ctx.currentTime, 0.06);
    }
  }

  public getVolume(): number {
    return this.volume;
  }

  public setElectricLoco(isElectric: boolean): void {
    const changed = this.isElectricLoco !== isElectric;
    this.isElectricLoco = isElectric;
    if (changed && this.initialized) {
      this.rebuildEngineGraph();
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.gameplayActive && this.ctx && this.masterGain) {
      this.setParamSmooth(this.masterGain.gain, this.effectiveMasterGain, this.ctx.currentTime, 0.06);
    }
    return this.muted;
  }

  public setRainAmbient(active: boolean): void {
    this.isRainActive = active;
    if (this.gameplayActive && this.ctx && this.rainGain) {
      this.setParamSmooth(this.rainGain.gain, active ? 0.08 : 0, this.ctx.currentTime, 0.06);
    }
  }

  /**
   * Seamless overlap-add crossfade at loop boundaries with constant-power weights (zero seam click).
   */
  private overlapAddLoopBuffer(
    ctx: AudioContext,
    raw: Float32Array,
    len: number,
    fadeSamples: number
  ): AudioBuffer {
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    data.set(raw.subarray(0, len));
    for (let i = 0; i < fadeSamples; i++) {
      const t = (i + 0.5) / fadeSamples;
      const wTail = Math.cos(t * Math.PI * 0.5);
      const wHead = Math.sin(t * Math.PI * 0.5);
      data[i] = Math.max(-1, Math.min(1, raw[len + i] * wTail + raw[i] * wHead));
    }
    return buf;
  }

  private createPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = Math.round(ctx.sampleRate * 4.5); // >= 4.0 seconds
    const fadeSamples = Math.round(ctx.sampleRate * 0.35);
    const total = len + fadeSamples;
    const raw = new Float32Array(total);

    let b0 = 0;
    let b1 = 0;
    for (let w = 0; w < 2048; w++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.96 * b0 + white * 0.04;
      b1 = 0.85 * b1 + white * 0.15;
    }

    for (let i = 0; i < total; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.96 * b0 + white * 0.04;
      b1 = 0.85 * b1 + white * 0.15;
      raw[i] = Math.max(-1, Math.min(1, (b0 + b1 + white * 0.2) * 0.82));
    }

    return this.overlapAddLoopBuffer(ctx, raw, len, fadeSamples);
  }

  private createBrownNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = Math.round(ctx.sampleRate * 4.5); // >= 4.0 seconds
    const fadeSamples = Math.round(ctx.sampleRate * 0.35);
    const total = len + fadeSamples;
    const raw = new Float32Array(total);

    let walk = 0;
    for (let w = 0; w < 2048; w++) {
      walk = walk * 0.986 + (Math.random() * 2 - 1) * 0.055;
    }

    let mean = 0;
    for (let i = 0; i < total; i++) {
      walk = walk * 0.986 + (Math.random() * 2 - 1) * 0.058;
      walk = Math.max(-1, Math.min(1, walk));
      raw[i] = walk;
      mean += walk;
    }
    mean /= total;
    for (let i = 0; i < total; i++) {
      raw[i] = Math.max(-1, Math.min(1, (raw[i] - mean) * 1.45));
    }

    return this.overlapAddLoopBuffer(ctx, raw, len, fadeSamples);
  }

  private setupTrackBrakeAndHornBuses(ctx: AudioContext): void {
    if (!this.pinkNoiseBuffer || !this.brownNoiseBuffer || !this.compressor) return;
    const t0 = ctx.currentTime;

    // Wheel-rail rolling rumble
    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = this.brownNoiseBuffer;
    rollSrc.loop = true;

    this.rollFilter = ctx.createBiquadFilter();
    this.rollFilter.type = 'bandpass';
    this.rollFilter.frequency.setValueAtTime(185, t0);
    this.rollFilter.Q.setValueAtTime(0.85, t0);

    this.rollGain = ctx.createGain();
    this.rollGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.rollGain.gain, 0);

    rollSrc.connect(this.rollFilter);
    this.rollFilter.connect(this.rollGain);
    this.rollGain.connect(this.compressor);
    rollSrc.start(t0);

    // Pneumatic brake pipe exhaust hiss
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = this.pinkNoiseBuffer;
    hissSrc.loop = true;

    const hissFilter = ctx.createBiquadFilter();
    hissFilter.type = 'bandpass';
    hissFilter.frequency.setValueAtTime(1600, t0);
    hissFilter.Q.setValueAtTime(0.8, t0);

    this.brakeHissGain = ctx.createGain();
    this.brakeHissGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.brakeHissGain.gain, 0);

    hissSrc.connect(hissFilter);
    hissFilter.connect(this.brakeHissGain);
    this.brakeHissGain.connect(this.compressor);
    hissSrc.start(t0);

    // Subtle brake-shoe friction squeal (< 15 km/h)
    const squealSrc = ctx.createBufferSource();
    squealSrc.buffer = this.pinkNoiseBuffer;
    squealSrc.loop = true;

    const squealFilter = ctx.createBiquadFilter();
    squealFilter.type = 'bandpass';
    squealFilter.frequency.setValueAtTime(1480, t0);
    squealFilter.Q.setValueAtTime(7.5, t0);

    this.brakeSquealGain = ctx.createGain();
    this.brakeSquealGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.brakeSquealGain.gain, 0);

    squealSrc.connect(squealFilter);
    squealFilter.connect(this.brakeSquealGain);
    this.brakeSquealGain.connect(this.compressor);
    squealSrc.start(t0);

    // Curve flange screech (Stage 1 overspeed)
    const flangeSrc = ctx.createBufferSource();
    flangeSrc.buffer = this.pinkNoiseBuffer;
    flangeSrc.loop = true;

    const flangeFilter = ctx.createBiquadFilter();
    flangeFilter.type = 'bandpass';
    flangeFilter.frequency.setValueAtTime(2160, t0);
    flangeFilter.Q.setValueAtTime(6.2, t0);

    this.flangeScreechGain = ctx.createGain();
    this.flangeScreechGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.flangeScreechGain.gain, 0);

    flangeSrc.connect(flangeFilter);
    flangeFilter.connect(this.flangeScreechGain);
    this.flangeScreechGain.connect(this.compressor);
    flangeSrc.start(t0);

    // Monsoon rain ambiance
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = this.pinkNoiseBuffer;
    rainSrc.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.setValueAtTime(1280, t0);

    this.rainGain = ctx.createGain();
    this.rainGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.rainGain.gain, 0);

    rainSrc.connect(rainFilter);
    rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.compressor);
    rainSrc.start(t0);

    // Gravel ballast drag rumble during derailment
    const grindSrc = ctx.createBufferSource();
    grindSrc.buffer = this.brownNoiseBuffer;
    grindSrc.loop = true;

    const grindFilter = ctx.createBiquadFilter();
    grindFilter.type = 'lowpass';
    grindFilter.frequency.setValueAtTime(220, t0);
    grindFilter.Q.setValueAtTime(0.8, t0);

    this.ballastGrindGain = ctx.createGain();
    this.ballastGrindGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.ballastGrindGain.gain, 0);

    grindSrc.connect(grindFilter);
    grindFilter.connect(this.ballastGrindGain);
    this.ballastGrindGain.connect(this.compressor);
    grindSrc.start(t0);

    // Warm dual-tone horn (low-passed triangle, zero square/sawtooth)
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.setValueAtTime(760, t0);
    hornFilter.Q.setValueAtTime(0.85, t0);

    this.hornGain = ctx.createGain();
    this.hornGain.gain.setValueAtTime(0, t0);
    this.lastParamTargets.set(this.hornGain.gain, 0);

    const hornOscA = ctx.createOscillator();
    hornOscA.type = 'triangle';
    hornOscA.frequency.setValueAtTime(311.13, t0);

    const hornOscB = ctx.createOscillator();
    hornOscB.type = 'triangle';
    hornOscB.frequency.setValueAtTime(392.0, t0);

    hornOscA.connect(hornFilter);
    hornOscB.connect(hornFilter);
    hornFilter.connect(this.hornGain);
    this.hornGain.connect(this.compressor);

    hornOscA.start(t0);
    hornOscB.start(t0);
  }

  public setHorn(held: boolean): void {
    if (!this.gameplayActive) held = false;
    if (held) this.unlock();
    if (!this.ctx || !this.hornGain) return;
    const now = this.ctx.currentTime;
    const target = held && this.gameplayActive ? 0.22 : 0;
    this.setParamSmooth(this.hornGain.gain, target, now, held ? 0.025 : 0.04);
  }

  public triggerCrash(): void {
    if (!this.gameplayActive || !this.ctx || !this.compressor || !this.brownNoiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    const boomOsc = this.ctx.createOscillator();
    boomOsc.type = 'sine';
    boomOsc.frequency.setValueAtTime(112, now);
    boomOsc.frequency.exponentialRampToValueAtTime(52, now + 0.72);

    const boomEnd = now + 0.92;
    const boomGain = this.ctx.createGain();
    boomGain.gain.setValueAtTime(0, now);
    boomGain.gain.linearRampToValueAtTime(0.36, now + 0.035);
    boomGain.gain.linearRampToValueAtTime(0, boomEnd);

    boomOsc.connect(boomGain);
    boomGain.connect(this.compressor);
    boomOsc.onended = () => {
      boomOsc.disconnect();
      boomGain.disconnect();
    };
    boomOsc.start(now);
    boomOsc.stop(boomEnd + 0.035);

    const crunchSrc = this.ctx.createBufferSource();
    crunchSrc.buffer = this.brownNoiseBuffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.Q.setValueAtTime(0.65, now);

    const crunchEnd = now + 1.25;
    const crunchGain = this.ctx.createGain();
    crunchGain.gain.setValueAtTime(0, now);
    crunchGain.gain.linearRampToValueAtTime(0.32, now + 0.035);
    crunchGain.gain.linearRampToValueAtTime(0, crunchEnd);

    crunchSrc.connect(lp);
    lp.connect(crunchGain);
    crunchGain.connect(this.compressor);
    crunchSrc.onended = () => {
      crunchSrc.disconnect();
      lp.disconnect();
      crunchGain.disconnect();
    };
    crunchSrc.start(now);
    crunchSrc.stop(crunchEnd + 0.035);
  }

  public triggerGuardWhistle(): void {
    if (!this.gameplayActive) return;
    this.unlock();
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;

    const bursts: Array<[number, number]> = [
      [0, 0.22],
      [0.32, 0.34],
    ];

    for (const [startOff, dur] of bursts) {
      const t0 = now + startOff;
      const endTime = t0 + dur;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2420, t0);

      const trill = this.ctx.createOscillator();
      trill.type = 'sine';
      trill.frequency.setValueAtTime(17, t0);
      const trillDepth = this.ctx.createGain();
      trillDepth.gain.setValueAtTime(85, t0);
      trill.connect(trillDepth);
      trillDepth.connect(osc.frequency);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.1, t0 + 0.03);
      g.gain.setValueAtTime(0.1, endTime - 0.045);
      g.gain.linearRampToValueAtTime(0, endTime);

      osc.connect(g);
      g.connect(this.compressor);
      osc.onended = () => {
        osc.disconnect();
        trill.disconnect();
        trillDepth.disconnect();
        g.disconnect();
      };
      osc.start(t0);
      trill.start(t0);
      osc.stop(endTime + 0.035);
      trill.stop(endTime + 0.035);
    }
  }

  public triggerAIHorn(): void {
    if (!this.gameplayActive || !this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;
    const endTime = now + 0.88;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(740, now);
    filter.Q.setValueAtTime(0.85, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.1);
    g.gain.setValueAtTime(0.09, now + 0.56);
    g.gain.linearRampToValueAtTime(0, endTime);

    const oscA = this.ctx.createOscillator();
    oscA.type = 'triangle';
    oscA.frequency.setValueAtTime(329.63, now);
    oscA.frequency.linearRampToValueAtTime(304, endTime);

    const oscB = this.ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(415.3, now);
    oscB.frequency.linearRampToValueAtTime(382, endTime);

    oscA.connect(filter);
    oscB.connect(filter);
    filter.connect(g);
    g.connect(this.compressor);

    oscA.onended = () => {
      oscA.disconnect();
      oscB.disconnect();
      filter.disconnect();
      g.disconnect();
    };
    oscA.start(now);
    oscB.start(now);
    oscA.stop(endTime + 0.035);
    oscB.stop(endTime + 0.035);
  }

  public triggerPassingWhoosh(relativeSpeedMs: number): void {
    if (!this.gameplayActive || !this.ctx || !this.compressor || !this.brownNoiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const speedFactor = Math.max(0.55, Math.min(1.25, relativeSpeedMs / 40));

    const src = this.ctx.createBufferSource();
    src.buffer = this.brownNoiseBuffer;
    src.loop = true;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520 * speedFactor, now);
    lp.frequency.linearRampToValueAtTime(160, now + 0.9);
    lp.Q.setValueAtTime(0.7, now);

    const endTime = now + 0.94;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.2 * speedFactor, now + 0.16);
    g.gain.linearRampToValueAtTime(0, endTime);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.compressor);
    src.onended = () => {
      src.disconnect();
      lp.disconnect();
      g.disconnect();
    };
    src.start(now);
    src.stop(endTime + 0.035);

    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(104, now);
    thump.frequency.linearRampToValueAtTime(60, now + 0.36);

    const thumpEnd = now + 0.42;
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0, now);
    tg.gain.linearRampToValueAtTime(0.15 * speedFactor, now + 0.06);
    tg.gain.linearRampToValueAtTime(0, thumpEnd);

    thump.connect(tg);
    tg.connect(this.compressor);
    thump.onended = () => {
      thump.disconnect();
      tg.disconnect();
    };
    thump.start(now);
    thump.stop(thumpEnd + 0.035);
  }

  private triggerOverspeedDoubleBeep(now: number): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    if (now - this.lastOverspeedBeepAt < 2.0) return;
    this.lastOverspeedBeepAt = now;

    for (const off of [0, 0.18]) {
      const t0 = now + off;
      const endTime = t0 + 0.11;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, t0);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(0.045, t0 + 0.02);
      g.gain.linearRampToValueAtTime(0, endTime);

      osc.connect(g);
      g.connect(this.compressor);
      osc.onended = () => {
        osc.disconnect();
        g.disconnect();
      };
      osc.start(t0);
      osc.stop(endTime + 0.035);
    }
  }

  private triggerSleeperThud(intensity = 1): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;
    const endTime = now + 0.12;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(106, now);
    osc.frequency.linearRampToValueAtTime(58, endTime);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(Math.min(0.2, 0.14 * intensity), now + 0.018);
    g.gain.linearRampToValueAtTime(0, endTime);

    osc.connect(g);
    g.connect(this.compressor);
    osc.onended = () => {
      osc.disconnect();
      g.disconnect();
    };
    osc.start(now);
    osc.stop(endTime + 0.035);
  }

  private triggerTrackClack(speedMs: number): void {
    if (!this.ctx || !this.compressor || !this.brownNoiseBuffer || this.muted) return;
    if (speedMs * 3.6 < 0.5) return;

    const now = this.ctx.currentTime;
    const bogieGap = Math.max(0.075, Math.min(0.22, 2.2 / Math.max(speedMs, 3.5)));
    const thudVol = Math.min(0.16, 0.05 + speedMs * 0.0035);

    for (let b = 0; b < 2; b++) {
      const t0 = now + b * bogieGap;
      const endTime = t0 + 0.085;
      const src = this.ctx.createBufferSource();
      src.buffer = this.brownNoiseBuffer;

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(b === 0 ? 170 : 210, t0);
      bp.Q.setValueAtTime(0.9, t0);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(thudVol, t0 + 0.016);
      g.gain.linearRampToValueAtTime(0, endTime);

      src.connect(bp);
      bp.connect(g);
      g.connect(this.compressor);
      src.onended = () => {
        src.disconnect();
        bp.disconnect();
        g.disconnect();
      };
      src.start(t0);
      src.stop(endTime + 0.035);
    }
  }

  public update(t: TrainTelemetry): void {
    if (!this.gameplayActive || !this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    const isDerailed = t.outcome === 'derailed' || t.derailStage >= 2;
    const canRoll = !isDerailed && t.speedKmh >= 0.5;
    const isOverspeedWarn =
      canRoll && t.outcome === 'running' && (t.isCurveOverspeed || t.derailStage === 1) && t.speedKmh > 12;

    if (!canRoll && !this.rollingMuted) {
      this.rollingMuted = true;
      this.setParamSmooth(this.rollGain?.gain ?? null, 0, now, 0.06);
      this.setParamSmooth(this.brakeSquealGain?.gain ?? null, 0, now, 0.06);
      this.setParamSmooth(this.flangeScreechGain?.gain ?? null, 0, now, 0.06);
    }

    if (t.railJointTriggered && canRoll) {
      this.triggerTrackClack(t.speedMs);
    }
    if (t.sleeperThudTriggered && t.speedKmh >= 0.5) {
      this.triggerSleeperThud(Math.min(1.2, 0.55 + t.speedMs / 25));
    }
    if (isOverspeedWarn) {
      this.triggerOverspeedDoubleBeep(now);
    }

    // Throttle continuous setTargetAtTime checks to ~16 Hz
    if (this.lastParamUpdateAt >= 0 && now - this.lastParamUpdateAt < 0.06) {
      return;
    }
    this.lastParamUpdateAt = now;

    const slipBoost = t.isWheelSlip ? 0.25 : 0;
    const load = isDerailed
      ? 0
      : Math.min(1.15, Math.max(t.engineLoad, t.throttleNotch / 8.8) + slipBoost);

    if (this.isElectricLoco) {
      const speedNorm = Math.min(1, t.speedKmh / 120);
      const blowerVol = isDerailed ? 0.015 : 0.045 + load * 0.018;
      const humVol = isDerailed ? 0.01 : 0.025 + load * 0.01;

      const igbtFreq = 135 + speedNorm * 245 + load * 35 + (t.isWheelSlip ? 48 : 0);
      const igbtVol = isDerailed || t.speedKmh < 0.8 && load < 0.05 ? 0 : load * 0.05 + speedNorm * 0.032;

      this.setParamSmooth(this.elecBlowerGain?.gain ?? null, blowerVol, now, 0.06);
      this.setParamSmooth(this.elecHumGain?.gain ?? null, humVol, now, 0.06);
      this.setParamSmooth(this.elecIgbtOscA?.frequency ?? null, igbtFreq, now, 0.06);
      this.setParamSmooth(this.elecIgbtOscB?.frequency ?? null, igbtFreq * 2.0, now, 0.06);
      this.setParamSmooth(this.elecIgbtFilter?.frequency ?? null, 380 + speedNorm * 260, now, 0.06);
      this.setParamSmooth(this.elecIgbtGain?.gain ?? null, igbtVol, now, 0.06);
    } else {
      // Diesel: deep non-pulsing brown-noise rumble (125-245 Hz) + pure soft sub-bass sine
      const subFreq = 52 + load * 44; // 52 Hz idle -> ~96 Hz Notch 8
      const rumbleCutoff = 125 + load * 120; // 125 Hz -> 245 Hz
      const rumbleVol = t.outcome === 'derailed' ? 0.035 : isDerailed ? 0.075 : 0.15 + Math.min(0.18, load * 0.16);
      const toneVol = t.outcome === 'derailed' ? 0.02 : isDerailed ? 0.04 : 0.09 + Math.min(0.11, load * 0.095);

      this.setParamSmooth(this.dieselRumbleFilter?.frequency ?? null, rumbleCutoff, now, 0.06);
      this.setParamSmooth(this.dieselRumbleGain?.gain ?? null, rumbleVol, now, 0.06);
      this.setParamSmooth(this.dieselOscA?.frequency ?? null, subFreq, now, 0.06);
      this.setParamSmooth(this.dieselToneFilter?.frequency ?? null, 150 + load * 90, now, 0.06);
      this.setParamSmooth(this.dieselToneGain?.gain ?? null, toneVol, now, 0.06);
    }

    if (canRoll) {
      this.rollingMuted = false;
      const speedNorm = Math.min(1, t.speedKmh / 110);
      this.setParamSmooth(this.rollFilter?.frequency ?? null, 165 + speedNorm * 75, now, 0.06);
      this.setParamSmooth(this.rollGain?.gain ?? null, 0.015 + speedNorm * 0.085, now, 0.06);

      const squealFrac =
        t.speedKmh < 15 && t.brakePressure > 0.1
          ? Math.min(1, t.brakePressure) *
            Math.min(1, (15 - t.speedKmh) / 10) *
            Math.min(1, t.speedKmh / 2.2)
          : 0;
      this.setParamSmooth(this.brakeSquealGain?.gain ?? null, squealFrac * 0.028, now, 0.06);
      this.setParamSmooth(this.flangeScreechGain?.gain ?? null, isOverspeedWarn ? 0.032 : 0, now, 0.06);
    } else {
      this.setParamSmooth(this.rollGain?.gain ?? null, 0, now, 0.06);
      this.setParamSmooth(this.brakeSquealGain?.gain ?? null, 0, now, 0.06);
      this.setParamSmooth(this.flangeScreechGain?.gain ?? null, 0, now, 0.06);
    }

    const hissTarget = isDerailed
      ? 0
      : Math.max(
          canRoll && t.brakePressure > 0.05 ? Math.min(0.06, t.brakePressure * 0.055) : 0,
          t.airReleaseIntensity * 0.1
        );
    this.setParamSmooth(this.brakeHissGain?.gain ?? null, hissTarget, now, 0.06);

    const grindActive = (t.derailStage === 2 || t.derailStage === 3) && t.speedKmh >= 0.5;
    const grindVol = grindActive ? Math.min(0.22, 0.05 + (t.speedKmh / 100) * 0.17) : 0;
    this.setParamSmooth(this.ballastGrindGain?.gain ?? null, grindVol, now, 0.06);
  }
}
