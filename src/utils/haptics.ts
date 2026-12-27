export type HapticKind = 'slip' | 'ebrake' | 'overspeed' | 'derail' | 'click';

const lastPulseMs: Record<HapticKind, number> = {
  slip: 0,
  ebrake: 0,
  overspeed: 0,
  derail: 0,
  click: 0,
};

const COOLDOWN_MS: Record<HapticKind, number> = {
  slip: 360,
  ebrake: 480,
  overspeed: 920,
  derail: 1500,
  click: 80,
};

const PATTERN_MS: Record<HapticKind, number | number[]> = {
  slip: 18,
  ebrake: 36,
  overspeed: [26, 45, 26],
  derail: [70, 45, 95],
  click: 12,
};

export function triggerHaptic(kind: HapticKind): void {
  const now = performance.now();
  if (now - lastPulseMs[kind] < COOLDOWN_MS[kind]) return;
  lastPulseMs[kind] = now;

  try {
    const capHaptics = (window as unknown as {
      Capacitor?: {
        Plugins?: {
          Haptics?: {
            impact?: (opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }) => Promise<void>;
            vibrate?: (opts: { duration: number }) => Promise<void>;
          };
        };
      };
    }).Capacitor?.Plugins?.Haptics;

    if (capHaptics?.impact) {
      const style =
        kind === 'derail' || kind === 'ebrake'
          ? 'HEAVY'
          : kind === 'overspeed'
          ? 'MEDIUM'
          : 'LIGHT';
      void capHaptics.impact({ style }).catch(() => {});
      return;
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(PATTERN_MS[kind]);
    }
  } catch {
    // Ignore on browsers without vibration support or user gesture permission.
  }
}
