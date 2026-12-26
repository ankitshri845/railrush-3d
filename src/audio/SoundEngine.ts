import { TrainTelemetry } from '../physics/TrainPhysics';

/**
 * Pure Web Audio API procedural WDP-4D sound synthesizer (zero external audio files):
 * - EMD 710 diesel prime-mover chug + rising turbocharger whine (scales with Notch 0–8)
 * - Speed-reactive broad-gauge rail-joint "tak-tak... tak-tak" clack
 * - Authentic Indian Railways dual-tone air horn
 * - Pneumatic air-brake hiss & metallic wheel-flange screech
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private initialized = false;
  public muted = false;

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

  // Brake hiss & screech nodes
  private noiseBuffer: AudioBuffer | null = null;
  private brakeHissGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private screechOsc: OscillatorNode | null = null;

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
      this.masterGain.gain.value = this.muted ? 0 : 0.78;
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx);
      this.setupDieselEngine(this.ctx);
      this.setupBrakes(this.ctx);
      this.setupHorn(this.ctx);

      this.initialized = true;
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.78, this.ctx.currentTime, 0.04);
    }
    return this.muted;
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

    // LFO modulating diesel filter cutoff / gain for authentic EMD rhythmic chug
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

    // Turbocharger whine
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 520;

    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0.002;

    this.turboOsc.connect(this.turboGain);
    this.turboGain.connect(this.masterGain!);
    this.turboOsc.start();
  }

  private setupBrakes(ctx: AudioContext): void {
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
  }

  private setupHorn(ctx: AudioContext): void {
    // Classic Indian Railways WDP-4D dual-tone air horn (~311 Hz D#4 + ~392 Hz G4)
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

    // 1. Scale diesel chug & turbo whine smoothly with throttle notch & engine load
    const load = Math.max(t.engineLoad, t.throttleNotch / 10);
    if (this.dieselOscA && this.dieselOscB && this.dieselChugLfo && this.dieselFilter && this.dieselGain) {
      this.dieselOscA.frequency.setTargetAtTime(34 + load * 44, now, 0.12);
      this.dieselOscB.frequency.setTargetAtTime(68 + load * 88, now, 0.12);
      this.dieselChugLfo.frequency.setTargetAtTime(4.8 + load * 11.5, now, 0.15);
      this.dieselFilter.frequency.setTargetAtTime(145 + load * 390, now, 0.15);
      this.dieselGain.gain.setTargetAtTime(0.14 + load * 0.18, now, 0.12);
    }

    if (this.turboOsc && this.turboGain) {
      this.turboOsc.frequency.setTargetAtTime(460 + load * 1450, now, 0.22);
      this.turboGain.gain.setTargetAtTime(0.002 + load * 0.036, now, 0.18);
    }

    // 2. Rail-joint broad-gauge track clack
    if (t.railJointTriggered) {
      this.triggerTrackClack(t.speedMs);
    }

    // 3. Air-brake hiss & metallic screech
    if (this.brakeHissGain && this.screechGain && this.screechOsc) {
      const brakingAtSpeed = t.brakePressure > 0.05 && t.speedKmh > 1.5;
      const hissVol = brakingAtSpeed ? t.brakePressure * 0.14 : 0;
      this.brakeHissGain.gain.setTargetAtTime(hissVol, now, 0.08);

      const screechActive =
        ((t.emergencyBrakeActive || t.brakePressure > 0.45) && t.speedKmh > 6) ||
        t.isCurveOverspeed;
      const screechVol = screechActive ? (t.emergencyBrakeActive ? 0.055 : 0.032) : 0;
      this.screechOsc.frequency.setTargetAtTime(2350 + Math.sin(now * 9) * 85, now, 0.06);
      this.screechGain.gain.setTargetAtTime(screechVol, now, 0.09);
    }

    // Keep horn synced if held
    if (this.hornHeld && this.hornGain && this.hornGain.gain.value < 0.05) {
      this.hornGain.gain.setTargetAtTime(0.32, now, 0.03);
    }
  }
}
