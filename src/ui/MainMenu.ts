import {
  CarType,
  computeConsistTonnes,
  FREIGHT_CAR_TONNES,
  MAX_CONSIST_CARS,
  PASSENGER_CAR_TONNES,
} from '../physics/TrainPhysics';
import { LOCO_PALETTES, LocoId } from '../world/ProceduralTextures';

export type GraphicsPreset = 'low' | 'high';

export interface PlayerStats {
  highScore: number;
  bestAccuracy: number;
  totalStops: number;
  selectedLoco: LocoId;
  carCount: number;
  carType: CarType;
  graphics: GraphicsPreset;
  volume: number;
}

export interface MainMenuCallbacks {
  onSelectLoco: (id: LocoId) => void;
  onConsistChange: (carCount: number, carType: CarType) => void;
  onPlayRoute: () => void;
  onGraphicsChange: (preset: GraphicsPreset) => void;
  onVolumeChange: (volume: number) => void;
}

const STORAGE_KEY = 'railrush3d_stats_v5';

export function loadPlayerStats(): PlayerStats {
  const defaults: PlayerStats = {
    highScore: 0,
    bestAccuracy: 0,
    totalStops: 0,
    selectedLoco: 'wdp4d_ers',
    carCount: 6,
    carType: 'passenger',
    graphics: 'high',
    volume: 0.78,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PlayerStats>;
    return {
      highScore: typeof parsed.highScore === 'number' ? parsed.highScore : 0,
      bestAccuracy: typeof parsed.bestAccuracy === 'number' ? parsed.bestAccuracy : 0,
      totalStops: typeof parsed.totalStops === 'number' ? parsed.totalStops : 0,
      selectedLoco:
        parsed.selectedLoco === 'wdp4d_bgkt' ||
        parsed.selectedLoco === 'wap7_gzb' ||
        parsed.selectedLoco === 'wdp4d_ers'
          ? parsed.selectedLoco
          : 'wdp4d_ers',
      carCount:
        typeof parsed.carCount === 'number'
          ? Math.max(0, Math.min(MAX_CONSIST_CARS, Math.round(parsed.carCount)))
          : 6,
      carType: parsed.carType === 'freight' ? 'freight' : 'passenger',
      graphics: parsed.graphics === 'low' ? 'low' : 'high',
      volume:
        typeof parsed.volume === 'number'
          ? Math.max(0, Math.min(1, parsed.volume))
          : 0.78,
    };
  } catch {
    return defaults;
  }
}

export function savePlayerStats(stats: PlayerStats): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota errors
  }
}

interface LocoMeta {
  id: LocoId;
  badge: string;
  spec: string;
  accent: string;
  swatchBg: string;
}

const LOCO_LIST: LocoMeta[] = [
  {
    id: 'wdp4d_ers',
    badge: 'ERS · DIESEL',
    spec: '4,500 HP EMD · Orange & Cream',
    accent: '#f97316',
    swatchBg: 'linear-gradient(135deg, #f05a1a 55%, #f5efe0 55%)',
  },
  {
    id: 'wdp4d_bgkt',
    badge: 'BGKT · DIESEL',
    spec: '4,500 HP EMD · Royal Blue',
    accent: '#3b82f6',
    swatchBg: 'linear-gradient(135deg, #164e9c 55%, #f3efe6 55%)',
  },
  {
    id: 'wap7_gzb',
    badge: 'GZB · ELECTRIC',
    spec: '6,000 HP 3-Phase · Raised Panto',
    accent: '#ef4444',
    swatchBg: 'linear-gradient(135deg, #f2f4f7 55%, #cc1f26 55%)',
  },
];

export class MainMenu {
  private readonly root: HTMLElement;
  private readonly highScoreEl: HTMLElement;
  private readonly bestAccEl: HTMLElement;
  private readonly totalStopsEl: HTMLElement;
  private readonly locoCards = new Map<LocoId, HTMLButtonElement>();
  private readonly carTypeBtns = new Map<CarType, HTMLButtonElement>();
  private readonly carSlider: HTMLInputElement;
  private readonly carMinusBtn: HTMLButtonElement;
  private readonly carPlusBtn: HTMLButtonElement;
  private readonly consistSummaryEl: HTMLElement;
  private readonly gfxLowBtn: HTMLButtonElement;
  private readonly gfxHighBtn: HTMLButtonElement;
  private readonly volSlider: HTMLInputElement;
  private readonly volValueEl: HTMLElement;

  private activeCarCount: number;
  private activeCarType: CarType;

  constructor(
    container: HTMLElement,
    initialStats: PlayerStats,
    callbacks: MainMenuCallbacks
  ) {
    this.activeCarCount = initialStats.carCount;
    this.activeCarType = initialStats.carType;

    const cardsHtml = LOCO_LIST.map((m) => {
      const palette = LOCO_PALETTES[m.id];
      return `
        <button class="loco-card" data-loco="${m.id}" type="button">
          <span class="loco-swatch" style="background:${m.swatchBg}"></span>
          <span class="loco-info">
            <span class="loco-title-row">
              <strong>${palette.className} · ${palette.shed} ${palette.roadNumber}</strong>
              <span class="loco-tag" style="border-color:${m.accent};color:${m.accent}">${m.badge}</span>
            </span>
            <span class="loco-spec">${m.spec}</span>
          </span>
        </button>
      `;
    }).join('');

    container.innerHTML = `
      <div id="main-menu-overlay" class="menu-overlay">
        <div class="menu-panel">
          <div class="menu-brand">
            <div class="menu-brand-pill">INDIAN RAILWAYS · PHASE 4</div>
            <h1 class="menu-title">RAILRUSH <span>3D</span></h1>
            <p class="menu-sub">Itarsi – Jhansi – Gwalior Broad-Gauge Express</p>
          </div>

          <div class="menu-stats-row">
            <div class="menu-stat">
              <span class="stat-k">HIGH SCORE</span>
              <strong id="menu-highscore" class="stat-v">0</strong>
            </div>
            <div class="menu-stat">
              <span class="stat-k">BEST STOP</span>
              <strong id="menu-bestacc" class="stat-v">0%</strong>
            </div>
            <div class="menu-stat">
              <span class="stat-k">HALTS</span>
              <strong id="menu-stops" class="stat-v">0</strong>
            </div>
          </div>

          <div class="menu-section-label">SELECT LOCOMOTIVE</div>
          <div class="loco-list">
            ${cardsHtml}
          </div>

          <div class="consist-header-row">
            <span class="menu-section-label">CONSIST BUILDER (0–24 CARS)</span>
            <span id="menu-consist-summary" class="consist-tonnage-badge">6 Cars · 393t</span>
          </div>

          <div class="consist-builder-card">
            <div class="ctype-row" role="radiogroup" aria-label="Car Type">
              <button class="ctype-btn" data-ctype="passenger" type="button">
                <strong>LHB PASSENGER</strong><span>${PASSENGER_CAR_TONNES}t / car</span>
              </button>
              <button class="ctype-btn" data-ctype="freight" type="button">
                <strong>FREIGHT WAGON</strong><span>${FREIGHT_CAR_TONNES}t / car</span>
              </button>
            </div>
            <div class="car-count-row">
              <button id="btn-car-minus" class="stepper-btn" type="button" aria-label="Remove Car">−</button>
              <input id="menu-car-slider" class="vol-slider car-slider" type="range" min="0" max="${MAX_CONSIST_CARS}" step="1" value="${initialStats.carCount}" aria-label="Number of Attached Cars" />
              <button id="btn-car-plus" class="stepper-btn" type="button" aria-label="Add Car">+</button>
            </div>
          </div>

          <div class="menu-settings-row">
            <div class="setting-group">
              <span class="stat-k">GRAPHICS</span>
              <div class="gfx-toggle">
                <button id="gfx-low" class="gfx-btn" type="button">LOW</button>
                <button id="gfx-high" class="gfx-btn" type="button">HIGH</button>
              </div>
            </div>

            <div class="setting-group setting-vol">
              <div class="vol-label-row">
                <span class="stat-k">SFX VOLUME</span>
                <span id="menu-vol-val" class="stat-k">78%</span>
              </div>
              <input id="menu-vol-slider" class="vol-slider" type="range" min="0" max="100" value="${Math.round(initialStats.volume * 100)}" />
            </div>
          </div>

          <button id="btn-play-route" class="play-route-btn" type="button">
            <span>▶ PLAY ROUTE</span>
          </button>
        </div>
      </div>
    `;

    this.root = container.querySelector('#main-menu-overlay')!;
    this.highScoreEl = container.querySelector('#menu-highscore')!;
    this.bestAccEl = container.querySelector('#menu-bestacc')!;
    this.totalStopsEl = container.querySelector('#menu-stops')!;
    this.carSlider = container.querySelector('#menu-car-slider') as HTMLInputElement;
    this.carMinusBtn = container.querySelector('#btn-car-minus') as HTMLButtonElement;
    this.carPlusBtn = container.querySelector('#btn-car-plus') as HTMLButtonElement;
    this.consistSummaryEl = container.querySelector('#menu-consist-summary')!;
    this.gfxLowBtn = container.querySelector('#gfx-low')!;
    this.gfxHighBtn = container.querySelector('#gfx-high')!;
    this.volSlider = container.querySelector('#menu-vol-slider') as HTMLInputElement;
    this.volValueEl = container.querySelector('#menu-vol-val')!;

    for (const m of LOCO_LIST) {
      const btn = container.querySelector(`[data-loco="${m.id}"]`) as HTMLButtonElement;
      this.locoCards.set(m.id, btn);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setSelectedLoco(m.id);
        callbacks.onSelectLoco(m.id);
      });
    }

    container.querySelectorAll<HTMLButtonElement>('.ctype-btn').forEach((btn) => {
      const ctype = (btn.dataset.ctype ?? 'passenger') as CarType;
      this.carTypeBtns.set(ctype, btn);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activeCarType = ctype;
        this.updateConsistUI();
        callbacks.onConsistChange(this.activeCarCount, this.activeCarType);
      });
    });

    const applyCount = (next: number) => {
      this.activeCarCount = Math.max(0, Math.min(MAX_CONSIST_CARS, Math.round(next)));
      this.updateConsistUI();
      callbacks.onConsistChange(this.activeCarCount, this.activeCarType);
    };

    this.carSlider.addEventListener('input', () => {
      applyCount(Number(this.carSlider.value));
    });
    this.carMinusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      applyCount(this.activeCarCount - 1);
    });
    this.carPlusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      applyCount(this.activeCarCount + 1);
    });

    this.gfxLowBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGraphics('low');
      callbacks.onGraphicsChange('low');
    });
    this.gfxHighBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGraphics('high');
      callbacks.onGraphicsChange('high');
    });

    this.volSlider.addEventListener('input', () => {
      const pct = Number(this.volSlider.value);
      this.volValueEl.textContent = `${pct}%`;
      callbacks.onVolumeChange(pct / 100);
    });

    const playBtn = container.querySelector('#btn-play-route') as HTMLButtonElement;
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onPlayRoute();
    });

    this.syncStats(initialStats);
  }

  private updateConsistUI(): void {
    const totalTonnes = computeConsistTonnes(this.activeCarCount, this.activeCarType);
    const carNoun = this.activeCarCount === 1 ? 'Car' : 'Cars';
    this.consistSummaryEl.textContent =
      this.activeCarCount === 0
        ? `0 Cars · ${totalTonnes}t (Solo)`
        : `${this.activeCarCount} ${carNoun} · ${totalTonnes}t`;

    this.carSlider.value = String(this.activeCarCount);
    this.carMinusBtn.disabled = this.activeCarCount <= 0;
    this.carPlusBtn.disabled = this.activeCarCount >= MAX_CONSIST_CARS;

    for (const [ctype, btn] of this.carTypeBtns.entries()) {
      btn.classList.toggle('active', ctype === this.activeCarType);
      btn.classList.toggle('solo-dim', this.activeCarCount === 0);
    }
  }

  public syncStats(stats: PlayerStats): void {
    this.highScoreEl.textContent = String(stats.highScore);
    this.bestAccEl.textContent = `${stats.bestAccuracy}%`;
    this.totalStopsEl.textContent = String(stats.totalStops);
    this.activeCarCount = stats.carCount;
    this.activeCarType = stats.carType;
    this.setSelectedLoco(stats.selectedLoco);
    this.updateConsistUI();
    this.setGraphics(stats.graphics);
    const pct = Math.round(stats.volume * 100);
    this.volSlider.value = String(pct);
    this.volValueEl.textContent = `${pct}%`;
  }

  public setSelectedLoco(id: LocoId): void {
    for (const [cardId, btn] of this.locoCards.entries()) {
      btn.classList.toggle('active', cardId === id);
    }
  }

  public setGraphics(preset: GraphicsPreset): void {
    this.gfxLowBtn.classList.toggle('active', preset === 'low');
    this.gfxHighBtn.classList.toggle('active', preset === 'high');
  }

  public setVisible(visible: boolean): void {
    this.root.classList.toggle('hidden', !visible);
  }
}
