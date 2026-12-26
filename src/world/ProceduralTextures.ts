import * as THREE from 'three';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  srgb = true
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createBallastTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#68635b';
  ctx.fillRect(0, 0, 512, 512);

  const centerGrad = ctx.createLinearGradient(0, 0, 512, 0);
  centerGrad.addColorStop(0, 'rgba(38, 35, 30, 0.22)');
  centerGrad.addColorStop(0.25, 'rgba(90, 84, 75, 0)');
  centerGrad.addColorStop(0.5, 'rgba(72, 50, 34, 0.25)');
  centerGrad.addColorStop(0.75, 'rgba(90, 84, 75, 0)');
  centerGrad.addColorStop(1, 'rgba(38, 35, 30, 0.22)');
  ctx.fillStyle = centerGrad;
  ctx.fillRect(0, 0, 512, 512);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tones = ['#7d776f', '#5b564f', '#928c82', '#4a4640', '#736a60', '#a39c90'];
  for (let i = 0; i < 6500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const w = 3 + rand() * 7;
    const h = 2 + rand() * 5;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI);
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }

  return finalizeTexture(canvas, 1, 1, true);
}

export function createConcreteTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#aba69d';
  ctx.fillRect(0, 0, 256, 256);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 2400; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 1 + rand() * 2.5;
    const v = Math.floor(138 + rand() * 45);
    ctx.fillStyle = `rgba(${v}, ${v - 2}, ${v - 6}, 0.35)`;
    ctx.fillRect(x, y, r, r);
  }

  ctx.strokeStyle = 'rgba(65, 62, 58, 0.22)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  return finalizeTexture(canvas, 1, 1, true);
}

/**
 * Vibrant Indian countryside patchwork procedural texture:
 * lush green paddy/wheat fields, golden mustard/harvest plots, red-ochre dirt paths,
 * and grassy verge texture.
 */
export function createTerrainTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 1024);

  // Base vibrant meadow green
  ctx.fillStyle = '#5c8f3b';
  ctx.fillRect(0, 0, 1024, 1024);

  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Agricultural patchwork plots (paddy green, golden mustard, fresh grass, tilled soil)
  const plotPalette = [
    '#4f8c33', // lush paddy green
    '#66a13c', // sunlit crop green
    '#dfb42b', // golden mustard field
    '#c79b2c', // harvest wheat gold
    '#749c44', // grassy pasture
    '#876745', // freshly tilled soil
    '#55813a', // deep field green
  ];

  const grid = 6;
  const cell = 1024 / grid;
  for (let gx = 0; gx < grid; gx++) {
    for (let gy = 0; gy < grid; gy++) {
      const col = plotPalette[(gx * 5 + gy * 3 + Math.floor(rand() * 3)) % plotPalette.length];
      ctx.fillStyle = col;
      ctx.fillRect(gx * cell + 3, gy * cell + 3, cell - 6, cell - 6);

      // Subtle crop plow rows inside each field plot
      ctx.strokeStyle = 'rgba(255, 255, 230, 0.09)';
      ctx.lineWidth = 2;
      const horizontal = (gx + gy) % 2 === 0;
      for (let line = 10; line < cell - 8; line += 10) {
        ctx.beginPath();
        if (horizontal) {
          ctx.moveTo(gx * cell + 6, gy * cell + line);
          ctx.lineTo((gx + 1) * cell - 6, gy * cell + line);
        } else {
          ctx.moveTo(gx * cell + line, gy * cell + 6);
          ctx.lineTo(gx * cell + line, (gy + 1) * cell - 6);
        }
        ctx.stroke();
      }

      // Grassy earthen bunds (medh) separating Indian farm fields
      ctx.strokeStyle = '#6c7c3e';
      ctx.lineWidth = 6;
      ctx.strokeRect(gx * cell, gy * cell, cell, cell);
    }
  }

  // Winding rural dirt footpath across the fields
  ctx.strokeStyle = '#a47c52';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 340);
  ctx.bezierCurveTo(320, 310, 680, 420, 1024, 340);
  ctx.stroke();

  // Organic grass/wildflower stipples for rich ground detail
  for (let i = 0; i < 3200; i++) {
    const x = rand() * 1024;
    const y = rand() * 1024;
    const r = 2 + rand() * 7;
    ctx.fillStyle = rand() > 0.35 ? 'rgba(92, 148, 52, 0.24)' : 'rgba(225, 190, 70, 0.2)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeTexture(canvas, 1, 1, true);
}

export function createChevronTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#1b1d1f';
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = '#f2b705';
  const stripeW = 36;
  for (let x = -128; x < 640; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 128);
    ctx.lineTo(x + stripeW, 128);
    ctx.lineTo(x + stripeW + 96, 0);
    ctx.lineTo(x + 96, 0);
    ctx.closePath();
    ctx.fill();
  }

  const grime = ctx.createLinearGradient(0, 0, 0, 128);
  grime.addColorStop(0, 'rgba(0,0,0,0.22)');
  grime.addColorStop(0.5, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(20,16,12,0.32)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 0, 512, 128);

  return finalizeTexture(canvas, 1, 1, true);
}

export function createStationBoardTexture(
  english: string,
  hindi: string,
  subtext: string
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 384);

  ctx.fillStyle = '#f6c30d';
  ctx.fillRect(0, 0, 1024, 384);

  const grad = ctx.createLinearGradient(0, 0, 0, 384);
  grad.addColorStop(0, 'rgba(255,255,255,0.14)');
  grad.addColorStop(0.85, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(40,30,10,0.16)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 384);

  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 18;
  ctx.strokeRect(18, 18, 988, 348);

  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 952, 312);

  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = 'bold 54px sans-serif';
  ctx.fillText(hindi, 512, 108);

  ctx.font = '900 100px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(english, 512, 212);

  ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = '#242424';
  ctx.fillText(subtext, 512, 304);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createKmPostTexture(kmLabel: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#f5f0e4';
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = '#f5b800';
  ctx.fillRect(0, 0, 256, 68);

  ctx.strokeStyle = '#1a1a1a';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 248);

  ctx.fillStyle = '#151515';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 36px Arial, sans-serif';
  ctx.fillText('KM', 128, 36);

  ctx.font = '900 84px Arial, sans-serif';
  ctx.fillText(kmLabel, 128, 162);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function drawIREmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#c81e1e';
  ctx.fill();
  ctx.lineWidth = Math.max(2, radius * 0.12);
  ctx.strokeStyle = '#faf3e6';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.65, 0, Math.PI * 2);
  ctx.strokeStyle = '#faf3e6';
  ctx.lineWidth = Math.max(1.5, radius * 0.08);
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * radius * 0.6, Math.sin(a) * radius * 0.6);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Polished ERS Orange & Cream livery texture for WDP-4D long hood sides:
 * vibrant saffron-orange + warm cream + dark maroon pinstripe + dark slate-grey roof.
 */
export function createWDP4DHoodSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 512);

  // Vibrant Saffron-Orange lower & mid hood
  ctx.fillStyle = '#ff621a';
  ctx.fillRect(0, 0, 2048, 512);

  // Clean dark slate-grey upper roof / radiator hood rim
  ctx.fillStyle = '#32373e';
  ctx.fillRect(0, 0, 2048, 92);

  // Warm cream central side band
  ctx.fillStyle = '#f8f0df';
  ctx.fillRect(0, 176, 2048, 118);

  // Thin crisp dark maroon pinstripes
  ctx.fillStyle = '#360d12';
  ctx.fillRect(0, 166, 2048, 12);
  ctx.fillRect(0, 292, 2048, 14);
  ctx.fillRect(0, 90, 2048, 8);

  // Metallic engine access door seams
  for (let x = 80; x < 2000; x += 112) {
    ctx.strokeStyle = 'rgba(22, 16, 14, 0.28)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 96);
    ctx.lineTo(x, 504);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 250, 240, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3, 96);
    ctx.lineTo(x + 3, 504);
    ctx.stroke();

    ctx.fillStyle = '#25292e';
    ctx.fillRect(x + 14, 340, 10, 26);
  }

  // Louvered radiator intake grilles
  const drawLouverPanel = (px: number, py: number, pw: number, ph: number) => {
    ctx.fillStyle = '#1e2227';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#444a52';
    ctx.lineWidth = 3;
    ctx.strokeRect(px, py, pw, ph);
    for (let ly = py + 8; ly < py + ph - 6; ly += 9) {
      ctx.fillStyle = '#101215';
      ctx.fillRect(px + 6, ly, pw - 12, 4);
      ctx.fillStyle = '#4f565f';
      ctx.fillRect(px + 6, ly + 4, pw - 12, 2);
    }
  };
  drawLouverPanel(110, 104, 240, 60);
  drawLouverPanel(370, 184, 150, 100);
  drawLouverPanel(1698, 104, 240, 60);
  drawLouverPanel(1528, 184, 150, 100);

  // Crisp "INDIAN RAILWAYS" lettering
  ctx.fillStyle = '#2b0d11';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 72px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('INDIAN RAILWAYS', 1024, 236);

  // Light realistic soot near exhaust top & subtle bottom shadow
  const topSoot = ctx.createLinearGradient(0, 0, 0, 130);
  topSoot.addColorStop(0, 'rgba(18, 20, 24, 0.32)');
  topSoot.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topSoot;
  ctx.fillRect(0, 0, 2048, 130);

  const bottomGrime = ctx.createLinearGradient(0, 420, 0, 512);
  bottomGrime.addColorStop(0, 'rgba(0, 0, 0, 0)');
  bottomGrime.addColorStop(1, 'rgba(30, 18, 12, 0.25)');
  ctx.fillStyle = bottomGrime;
  ctx.fillRect(0, 420, 2048, 92);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createWDP4DCabSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Warm cream upper cab
  ctx.fillStyle = '#f8f0df';
  ctx.fillRect(0, 0, 512, 276);

  // Vibrant saffron-orange lower cab
  ctx.fillStyle = '#ff621a';
  ctx.fillRect(0, 276, 512, 236);

  // Dark maroon pinstripe
  ctx.fillStyle = '#360d12';
  ctx.fillRect(0, 266, 512, 16);

  ctx.strokeStyle = 'rgba(25, 18, 16, 0.28)';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 18, 472, 476);

  drawIREmblem(ctx, 108, 344, 34);

  ctx.fillStyle = '#fffaf0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px "Arial Black", Arial, sans-serif';
  ctx.fillText('40103', 312, 346);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = '#fdf4e4';
  ctx.fillText('WDP-4D  ·  ERS', 284, 412);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createWDP4DFrontNoseTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Vibrant Saffron-Orange nose
  ctx.fillStyle = '#ff621a';
  ctx.fillRect(0, 0, 512, 512);

  // Top warm cream band
  ctx.fillStyle = '#f8f0df';
  ctx.fillRect(0, 0, 512, 118);

  // Dark maroon pinstripe
  ctx.fillStyle = '#360d12';
  ctx.fillRect(0, 112, 512, 18);

  ctx.strokeStyle = 'rgba(20, 14, 12, 0.24)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(148, 0);
  ctx.lineTo(148, 512);
  ctx.moveTo(364, 0);
  ctx.lineTo(364, 512);
  ctx.stroke();

  ctx.fillStyle = '#fffaf0';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 46px "Arial Black", Arial, sans-serif';
  ctx.fillText('40103', 132, 260);
  ctx.fillText('WDP-4D', 368, 260);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = '#360d12';
  ctx.fillText('ERS', 256, 60);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Classic Indian Railways LHB Express Coach side texture:
 * Crimson red upper/lower panels, metallic silver-grey central window band,
 * dark tinted passenger windows with silver trim, and "INDIAN RAILWAYS" header.
 */
export function createLHBCoachSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 512);

  // Classic LHB Crimson Red base
  ctx.fillStyle = '#b91c22';
  ctx.fillRect(0, 0, 2048, 512);

  // Metallic silver-grey window band
  ctx.fillStyle = '#cbd2d9';
  ctx.fillRect(0, 142, 2048, 174);

  // Thin dark metallic trim stripes bordering the window band
  ctx.fillStyle = '#2c3138';
  ctx.fillRect(0, 134, 2048, 10);
  ctx.fillRect(0, 314, 2048, 10);

  // Cream/gold lower coach pinstripe
  ctx.fillStyle = '#f3e7ce';
  ctx.fillRect(0, 412, 2048, 12);

  // End boarding doors
  for (const dx of [34, 1918]) {
    ctx.fillStyle = '#92151a';
    ctx.fillRect(dx, 92, 96, 396);
    ctx.strokeStyle = '#3b0b0e';
    ctx.lineWidth = 4;
    ctx.strokeRect(dx, 92, 96, 396);

    // Door window
    ctx.fillStyle = '#13222e';
    ctx.fillRect(dx + 22, 162, 52, 118);
    ctx.strokeStyle = '#dce2e8';
    ctx.lineWidth = 3;
    ctx.strokeRect(dx + 22, 162, 52, 118);
  }

  // Row of 10 LHB tinted passenger windows
  const startX = 186;
  const stepX = 170;
  for (let i = 0; i < 10; i++) {
    const wx = startX + i * stepX;
    // Aluminum frame
    ctx.fillStyle = '#e5e9ee';
    ctx.fillRect(wx - 4, 158, 138, 134);

    // Dark tinted glass with subtle sky reflection
    const wGrad = ctx.createLinearGradient(wx, 162, wx, 288);
    wGrad.addColorStop(0, '#1e3545');
    wGrad.addColorStop(0.45, '#101d28');
    wGrad.addColorStop(1, '#091118');
    ctx.fillStyle = wGrad;
    ctx.fillRect(wx, 162, 130, 126);

    // Emergency window subtle red border on 2 windows
    if (i === 2 || i === 7) {
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 4;
      ctx.strokeRect(wx + 2, 164, 126, 122);
    }
  }

  // Crisp white "INDIAN RAILWAYS" above windows
  ctx.fillStyle = '#faf8f2';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 44px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('INDIAN RAILWAYS', 1024, 84);

  // Subtle underbody dust gradient
  const dust = ctx.createLinearGradient(0, 440, 0, 512);
  dust.addColorStop(0, 'rgba(0,0,0,0)');
  dust.addColorStop(1, 'rgba(20, 15, 12, 0.35)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 440, 2048, 72);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Iconic Indian Railways Last Vehicle (LV) rear coach bulkhead with large yellow "X" mark and "LV" board.
 */
export function createLHBRearXTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // LHB Crimson Red rear wall
  ctx.fillStyle = '#b91c22';
  ctx.fillRect(0, 0, 512, 512);

  // Metallic silver window band wrapping around rear
  ctx.fillStyle = '#cbd2d9';
  ctx.fillRect(0, 142, 512, 174);

  // Center vestibule door recess
  ctx.fillStyle = '#25292e';
  ctx.fillRect(190, 96, 132, 376);

  // Large iconic bright yellow "X" across the rear coach end!
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 44;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(64, 108);
  ctx.lineTo(448, 420);
  ctx.moveTo(448, 108);
  ctx.lineTo(64, 420);
  ctx.stroke();

  // Subtle black outline around the yellow X for crisp contrast
  ctx.strokeStyle = 'rgba(20, 20, 20, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, 476, 476);

  // Yellow & Black "LV" (Last Vehicle) board on bottom right
  ctx.fillStyle = '#facc15';
  ctx.fillRect(352, 384, 114, 72);
  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 6;
  ctx.strokeRect(352, 384, 114, 72);

  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 44px "Arial Black", Arial, sans-serif';
  ctx.fillText('LV', 409, 422);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSmokeParticleTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(32, 32, 35, 0.95)');
  grad.addColorStop(0.45, 'rgba(46, 46, 50, 0.62)');
  grad.addColorStop(1, 'rgba(60, 60, 64, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSparkTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(64, 64);
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 245, 200, 1)');
  grad.addColorStop(0.35, 'rgba(255, 160, 40, 0.95)');
  grad.addColorStop(0.75, 'rgba(235, 70, 10, 0.35)');
  grad.addColorStop(1, 'rgba(200, 30, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
