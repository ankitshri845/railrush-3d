import * as THREE from 'three';

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

let configuredAnisotropy = 4;

export function setTextureAnisotropy(maxSupported: number): void {
  configuredAnisotropy = Math.max(1, Math.min(4, Math.floor(maxSupported || 1)));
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
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = configuredAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface SurfacePBRSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function createBallastPBRTextures(): SurfacePBRSet {
  const [cCanvas, cCtx] = makeCanvas(512, 512);
  const [bCanvas, bCtx] = makeCanvas(512, 512);
  const [rCanvas, rCtx] = makeCanvas(512, 512);

  cCtx.fillStyle = '#625d55';
  cCtx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#505050';
  bCtx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, 512, 512);

  const centerGrad = cCtx.createLinearGradient(0, 0, 512, 0);
  centerGrad.addColorStop(0, 'rgba(36, 33, 29, 0.25)');
  centerGrad.addColorStop(0.25, 'rgba(90, 84, 75, 0)');
  centerGrad.addColorStop(0.5, 'rgba(68, 48, 32, 0.28)');
  centerGrad.addColorStop(0.75, 'rgba(90, 84, 75, 0)');
  centerGrad.addColorStop(1, 'rgba(36, 33, 29, 0.25)');
  cCtx.fillStyle = centerGrad;
  cCtx.fillRect(0, 0, 512, 512);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tones = ['#7d776f', '#5b564f', '#928c82', '#47433d', '#736a60', '#a39c90'];
  for (let i = 0; i < 6800; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const w = 3 + rand() * 7;
    const h = 2 + rand() * 5;
    const ang = rand() * Math.PI;
    const toneIdx = Math.floor(rand() * tones.length);
    const bumpShade = Math.floor(95 + rand() * 145);
    const roughShade = Math.floor(185 + rand() * 65);

    cCtx.save();
    cCtx.translate(x, y);
    cCtx.rotate(ang);
    cCtx.fillStyle = tones[toneIdx];
    cCtx.fillRect(-w * 0.5, -h * 0.5, w, h);
    cCtx.restore();

    bCtx.save();
    bCtx.translate(x, y);
    bCtx.rotate(ang);
    bCtx.fillStyle = `rgb(${bumpShade}, ${bumpShade}, ${bumpShade})`;
    bCtx.fillRect(-w * 0.5, -h * 0.5, w, h);
    bCtx.restore();

    rCtx.fillStyle = `rgb(${roughShade}, ${roughShade}, ${roughShade})`;
    rCtx.fillRect(x, y, w * 0.8, h * 0.8);
  }

  return {
    map: finalizeTexture(cCanvas, 1, 1, true),
    bumpMap: finalizeTexture(bCanvas, 1, 1, false),
    roughnessMap: finalizeTexture(rCanvas, 1, 1, false),
  };
}

export function createBallastTexture(): THREE.CanvasTexture {
  return createBallastPBRTextures().map;
}

export function createSleeperPBRTextures(): SurfacePBRSet {
  const [cCanvas, cCtx] = makeCanvas(256, 256);
  const [bCanvas, bCtx] = makeCanvas(256, 256);
  const [rCanvas, rCtx] = makeCanvas(256, 256);

  cCtx.fillStyle = '#aea89e';
  cCtx.fillRect(0, 0, 256, 256);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, 256, 256);
  rCtx.fillStyle = '#cecece';
  rCtx.fillRect(0, 0, 256, 256);

  // Subtle weathered rust/oil staining near rail seat bands
  for (const sx of [58, 198]) {
    const g = cCtx.createRadialGradient(sx, 128, 4, sx, 128, 44);
    g.addColorStop(0, 'rgba(92, 62, 42, 0.28)');
    g.addColorStop(1, 'rgba(92, 62, 42, 0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(0, 0, 256, 256);

    const rg = rCtx.createRadialGradient(sx, 128, 4, sx, 128, 44);
    rg.addColorStop(0, 'rgba(130, 130, 130, 0.5)');
    rg.addColorStop(1, 'rgba(130, 130, 130, 0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(0, 0, 256, 256);
  }

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 2800; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 1 + rand() * 2.6;
    const v = Math.floor(132 + rand() * 52);
    cCtx.fillStyle = `rgba(${v}, ${v - 3}, ${v - 7}, 0.36)`;
    cCtx.fillRect(x, y, r, r);

    const bv = Math.floor(105 + rand() * 70);
    bCtx.fillStyle = `rgba(${bv}, ${bv}, ${bv}, 0.45)`;
    bCtx.fillRect(x, y, r, r);
  }

  cCtx.strokeStyle = 'rgba(65, 62, 58, 0.22)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = '#5c5c5c';
  bCtx.lineWidth = 2;
  for (let y = 0; y < 256; y += 64) {
    cCtx.beginPath();
    cCtx.moveTo(0, y);
    cCtx.lineTo(256, y);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(256, y);
    bCtx.stroke();
  }

  return {
    map: finalizeTexture(cCanvas, 1, 1, true),
    bumpMap: finalizeTexture(bCanvas, 1, 1, false),
    roughnessMap: finalizeTexture(rCanvas, 1, 1, false),
  };
}

export function createConcreteTexture(): THREE.CanvasTexture {
  return createSleeperPBRTextures().map;
}

/**
 * Multi-scale Indian countryside procedural PBR textures (Color + Bump + Roughness):
 * Irregular Voronoi farm plots blending lush paddy green, golden harvest fields,
 * dry brown earth, and dusty gravel patches (zero artificial checkerboard grid).
 */
export function createTerrainPBRTextures(): SurfacePBRSet {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const fieldColors: Array<[number, number, number]> = [
    [74, 122, 48],   // paddy green
    [94, 138, 56],   // crop foliage
    [68, 102, 46],   // deep grass
    [164, 142, 72],  // golden wheat harvest
    [182, 154, 62],  // mustard patch
    [126, 114, 72],  // dry pasture
    [128, 102, 70],  // dry Indian alluvial soil
    [108, 104, 86],  // gravelly fallow patch
  ];

  const seeds: Array<{ x: number; y: number; col: [number, number, number]; angle: number }> = [];
  for (let i = 0; i < 24; i++) {
    seeds.push({
      x: rand() * size,
      y: rand() * size,
      col: fieldColors[i % fieldColors.length],
      angle: rand() * Math.PI,
    });
  }

  const lowSize = 256;
  const [lowC, lowCCtx] = makeCanvas(lowSize, lowSize);
  const [lowB, lowBCtx] = makeCanvas(lowSize, lowSize);
  const [lowR, lowRCtx] = makeCanvas(lowSize, lowSize);

  const imgC = lowCCtx.createImageData(lowSize, lowSize);
  const imgB = lowBCtx.createImageData(lowSize, lowSize);
  const imgR = lowRCtx.createImageData(lowSize, lowSize);
  const scale = size / lowSize;

  for (let py = 0; py < lowSize; py++) {
    const wy = py * scale;
    for (let px = 0; px < lowSize; px++) {
      const wx = px * scale;
      const warpX =
        wx + Math.sin(wy * 0.017) * 20 + Math.cos((wx + wy) * 0.012) * 14;
      const warpY =
        wy + Math.cos(wx * 0.017) * 20 + Math.sin((wx - wy) * 0.012) * 14;

      let d1 = 1e9;
      let d2 = 1e9;
      let bestIdx = 0;

      for (let i = 0; i < seeds.length; i++) {
        let dx = Math.abs(warpX - seeds[i].x);
        let dy = Math.abs(warpY - seeds[i].y);
        if (dx > size * 0.5) dx = size - dx;
        if (dy > size * 0.5) dy = size - dy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
          bestIdx = i;
        } else if (d < d2) {
          d2 = d;
        }
      }

      const field = seeds[bestIdx];
      const edgeDist = d2 - d1;
      const bundBlend = edgeDist < 19 ? 1 - edgeDist / 19 : 0;

      const rotProj = wx * Math.cos(field.angle) + wy * Math.sin(field.angle);
      const furrow = Math.sin(rotProj * 0.25) * 6;
      const fbm =
        (Math.sin(wx * 0.06 + wy * 0.05) +
          0.5 * Math.cos(wx * 0.13 - wy * 0.11) +
          0.25 * Math.sin(wx * 0.23 + wy * 0.19)) *
        5;

      let r = field.col[0] + furrow + fbm;
      let g = field.col[1] + furrow + fbm;
      let b = field.col[2] + furrow * 0.6 + fbm * 0.6;

      // Blend dry earthy/grassy soil bund at plot boundaries
      r = r * (1 - bundBlend * 0.58) + 110 * (bundBlend * 0.58);
      g = g * (1 - bundBlend * 0.58) + 106 * (bundBlend * 0.58);
      b = b * (1 - bundBlend * 0.58) + 70 * (bundBlend * 0.58);

      const idx = (py * lowSize + px) * 4;
      imgC.data[idx] = Math.max(0, Math.min(255, r));
      imgC.data[idx + 1] = Math.max(0, Math.min(255, g));
      imgC.data[idx + 2] = Math.max(0, Math.min(255, b));
      imgC.data[idx + 3] = 255;

      const bumpVal = Math.max(
        0,
        Math.min(255, 128 + furrow * 4.5 + fbm * 3.0 + bundBlend * 22)
      );
      imgB.data[idx] = bumpVal;
      imgB.data[idx + 1] = bumpVal;
      imgB.data[idx + 2] = bumpVal;
      imgB.data[idx + 3] = 255;

      // Dry soil slightly rougher (240), damp green paddy slightly less rough (195)
      const isDry = field.col[0] > field.col[1];
      const roughVal = Math.max(
        175,
        Math.min(252, (isDry ? 238 : 204) + fbm * 1.6)
      );
      imgR.data[idx] = roughVal;
      imgR.data[idx + 1] = roughVal;
      imgR.data[idx + 2] = roughVal;
      imgR.data[idx + 3] = 255;
    }
  }

  lowCCtx.putImageData(imgC, 0, 0);
  lowBCtx.putImageData(imgB, 0, 0);
  lowRCtx.putImageData(imgR, 0, 0);

  cCtx.imageSmoothingEnabled = true;
  cCtx.drawImage(lowC, 0, 0, size, size);
  bCtx.imageSmoothingEnabled = true;
  bCtx.drawImage(lowB, 0, 0, size, size);
  rCtx.imageSmoothingEnabled = true;
  rCtx.drawImage(lowR, 0, 0, size, size);

  // Fine organic gravel/grass/soil speckles across all 3 PBR maps
  for (let i = 0; i < 4600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 2 + rand() * 8;
    const soilPick = rand();
    cCtx.fillStyle =
      soilPick > 0.55
        ? 'rgba(84, 124, 50, 0.14)'
        : soilPick > 0.2
          ? 'rgba(176, 152, 74, 0.12)'
          : 'rgba(116, 94, 68, 0.15)';
    cCtx.beginPath();
    cCtx.arc(x, y, rad, 0, Math.PI * 2);
    cCtx.fill();

    const bShade = Math.floor(105 + rand() * 60);
    bCtx.fillStyle = `rgba(${bShade}, ${bShade}, ${bShade}, 0.22)`;
    bCtx.fillRect(x, y, rad * 0.7, rad * 0.7);
  }

  return {
    map: finalizeTexture(cCanvas, 1, 1, true),
    bumpMap: finalizeTexture(bCanvas, 1, 1, false),
    roughnessMap: finalizeTexture(rCanvas, 1, 1, false),
  };
}

export function createTerrainTexture(): THREE.CanvasTexture {
  return createTerrainPBRTextures().map;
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

export type LocoId = 'wdp4d_ers' | 'wdp4d_bgkt' | 'wap7_gzb';

interface LiveryPalette {
  lowerBody: string;
  upperCab: string;
  roof: string;
  band: string;
  stripeTop: string;
  stripeBottom: string;
  textMain: string;
  textLight: string;
  roadNumber: string;
  className: string;
  shed: string;
  isElectric: boolean;
}

export const LOCO_PALETTES: Record<LocoId, LiveryPalette> = {
  wdp4d_ers: {
    lowerBody: '#ff621a',
    upperCab: '#f8f0df',
    roof: '#32373e',
    band: '#f8f0df',
    stripeTop: '#360d12',
    stripeBottom: '#360d12',
    textMain: '#2b0d11',
    textLight: '#fffaf0',
    roadNumber: '40103',
    className: 'WDP-4D',
    shed: 'ERS',
    isElectric: false,
  },
  wdp4d_bgkt: {
    lowerBody: '#243c5a', // Classic Royal Blue
    upperCab: '#ced4dc',  // Crisp Light Grey-White cab
    roof: '#2c3644',
    band: '#f3f4f6',
    stripeTop: '#eab308', // Iconic Yellow + Red horizontal twin band
    stripeBottom: '#dc2626',
    textMain: '#f8fafc',
    textLight: '#ffffff',
    roadNumber: '40215',
    className: 'WDP-4D',
    shed: 'BGKT',
    isElectric: false,
  },
  wap7_gzb: {
    lowerBody: '#f1f4f8', // Iconic WAP-7 White
    upperCab: '#f1f4f8',
    roof: '#cbd5e1',
    band: '#c81e24',      // Bold Crimson-Red express band
    stripeTop: '#360d12',
    stripeBottom: '#1e293b',
    textMain: '#ffffff',
    textLight: '#1e293b',
    roadNumber: '30218',
    className: 'WAP-7',
    shed: 'GZB',
    isElectric: true,
  },
};

export function createLocoHoodSideTexture(locoId: LocoId = 'wdp4d_ers'): THREE.CanvasTexture {
  const pal = LOCO_PALETTES[locoId];
  const [canvas, ctx] = makeCanvas(2048, 512);

  ctx.fillStyle = pal.lowerBody;
  ctx.fillRect(0, 0, 2048, 512);

  // Upper roof / radiator rim
  ctx.fillStyle = pal.roof;
  ctx.fillRect(0, 0, 2048, 92);

  if (locoId === 'wdp4d_bgkt') {
    // BGKT Royal Blue: narrow yellow-white-red central stripe across mid-body
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(0, 178, 2048, 34);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 212, 2048, 32);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 244, 2048, 42);
  } else {
    // Central band
    ctx.fillStyle = pal.band;
    ctx.fillRect(0, 176, 2048, 118);

    ctx.fillStyle = pal.stripeTop;
    ctx.fillRect(0, 166, 2048, 12);
    ctx.fillStyle = pal.stripeBottom;
    ctx.fillRect(0, 292, 2048, 14);
  }

  ctx.fillStyle = '#25292e';
  ctx.fillRect(0, 90, 2048, 8);

  // Metallic panel seams
  for (let x = 80; x < 2000; x += 112) {
    ctx.strokeStyle = 'rgba(22, 16, 14, 0.24)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 96);
    ctx.lineTo(x, 504);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 250, 240, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3, 96);
    ctx.lineTo(x + 3, 504);
    ctx.stroke();

    ctx.fillStyle = '#25292e';
    ctx.fillRect(x + 14, 340, 10, 26);
  }

  // Louvered radiator / traction inverter grilles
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

  // "INDIAN RAILWAYS" lettering
  ctx.fillStyle = locoId === 'wdp4d_bgkt' ? '#ffffff' : pal.textMain;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 72px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('INDIAN RAILWAYS', 1024, locoId === 'wdp4d_bgkt' ? 142 : 236);

  if (!pal.isElectric) {
    const topSoot = ctx.createLinearGradient(0, 0, 0, 130);
    topSoot.addColorStop(0, 'rgba(18, 20, 24, 0.3)');
    topSoot.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topSoot;
    ctx.fillRect(0, 0, 2048, 130);
  }

  const bottomGrime = ctx.createLinearGradient(0, 420, 0, 512);
  bottomGrime.addColorStop(0, 'rgba(0, 0, 0, 0)');
  bottomGrime.addColorStop(1, 'rgba(30, 18, 12, 0.22)');
  ctx.fillStyle = bottomGrime;
  ctx.fillRect(0, 420, 2048, 92);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createLocoCabSideTexture(locoId: LocoId = 'wdp4d_ers'): THREE.CanvasTexture {
  const pal = LOCO_PALETTES[locoId];
  const [canvas, ctx] = makeCanvas(512, 512);

  ctx.fillStyle = pal.upperCab;
  ctx.fillRect(0, 0, 512, 276);

  ctx.fillStyle = pal.lowerBody;
  ctx.fillRect(0, 276, 512, 236);

  if (locoId === 'wdp4d_bgkt') {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 248, 512, 22);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 270, 512, 16);
  } else if (locoId === 'wap7_gzb') {
    ctx.fillStyle = '#c81e24';
    ctx.fillRect(0, 250, 512, 54);
  } else {
    ctx.fillStyle = pal.stripeTop;
    ctx.fillRect(0, 266, 512, 16);
  }

  ctx.strokeStyle = 'rgba(25, 18, 16, 0.26)';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 18, 472, 476);

  drawIREmblem(ctx, 108, 356, 34);

  ctx.fillStyle = pal.textLight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px "Arial Black", Arial, sans-serif';
  ctx.fillText(pal.roadNumber, 312, 356);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = pal.textLight;
  ctx.fillText(`${pal.className}  ·  ${pal.shed}`, 284, 420);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createLocoFrontNoseTexture(locoId: LocoId = 'wdp4d_ers'): THREE.CanvasTexture {
  const pal = LOCO_PALETTES[locoId];
  const [canvas, ctx] = makeCanvas(512, 512);

  ctx.fillStyle = pal.lowerBody;
  ctx.fillRect(0, 0, 512, 512);

  ctx.fillStyle = pal.upperCab;
  ctx.fillRect(0, 0, 512, 118);

  if (locoId === 'wdp4d_bgkt') {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(0, 96, 512, 24);
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 120, 512, 14);
  } else if (locoId === 'wap7_gzb') {
    ctx.fillStyle = '#c81e24';
    ctx.fillRect(0, 96, 512, 58);
  } else {
    ctx.fillStyle = pal.stripeTop;
    ctx.fillRect(0, 112, 512, 18);
  }

  ctx.strokeStyle = 'rgba(20, 14, 12, 0.22)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(148, 0);
  ctx.lineTo(148, 512);
  ctx.moveTo(364, 0);
  ctx.lineTo(364, 512);
  ctx.stroke();

  ctx.fillStyle = pal.textLight;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 46px "Arial Black", Arial, sans-serif';
  ctx.fillText(pal.roadNumber, 132, 270);
  ctx.fillText(pal.className, 368, 270);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = locoId === 'wap7_gzb' ? '#ffffff' : '#261114';
  ctx.fillText(pal.shed, 256, locoId === 'wap7_gzb' ? 124 : 58);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createWDP4DHoodSideTexture(): THREE.CanvasTexture {
  return createLocoHoodSideTexture('wdp4d_ers');
}
export function createWDP4DCabSideTexture(): THREE.CanvasTexture {
  return createLocoCabSideTexture('wdp4d_ers');
}
export function createWDP4DFrontNoseTexture(): THREE.CanvasTexture {
  return createLocoFrontNoseTexture('wdp4d_ers');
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

export function createLHBCoachEmissiveTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 1024, 256);

  // Warm interior lights for end doors
  ctx.fillStyle = '#ffd584';
  for (const dx of [17, 959]) {
    ctx.fillRect(dx + 11, 81, 26, 59);
  }

  // Warm glowing passenger windows for Night Mode
  const startX = 93;
  const stepX = 85;
  for (let i = 0; i < 10; i++) {
    const wx = startX + i * stepX;
    // Slight cabin-to-cabin variation (dimmer sleeping berth vs bright compartment)
    ctx.fillStyle = i % 3 === 1 ? '#e2a854' : '#ffda8e';
    ctx.fillRect(wx + 2, 82, 61, 61);
  }

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSpeedBoardTexture(limitKmh: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, 236, 236);

  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillText('CURVE', 128, 58);

  ctx.font = '900 104px "Arial Black", Arial, sans-serif';
  ctx.fillText(String(limitKmh), 128, 152);

  ctx.font = 'bold 26px Arial, sans-serif';
  ctx.fillText('KM/H', 128, 214);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSmokeParticleTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);

  // Soft overlapping wispy lobes for organic diesel exhaust stream (no hard dark circles)
  const puffs = [
    { x: 64, y: 64, r: 54, a: 0.44 },
    { x: 50, y: 58, r: 40, a: 0.32 },
    { x: 78, y: 60, r: 38, a: 0.3 },
    { x: 62, y: 74, r: 42, a: 0.28 },
  ];

  for (const p of puffs) {
    const grad = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, p.r);
    grad.addColorStop(0, `rgba(115, 118, 124, ${p.a})`);
    grad.addColorStop(0.45, `rgba(105, 108, 114, ${p.a * 0.52})`);
    grad.addColorStop(1, 'rgba(95, 98, 104, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }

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

export function createLocoPBRMaps(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const [bCanvas, bCtx] = makeCanvas(1024, 256);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, 1024, 256);

  const [rCanvas, rCtx] = makeCanvas(1024, 256);
  rCtx.fillStyle = '#585858'; // clean painted steel roughness (~0.34)
  rCtx.fillRect(0, 0, 1024, 256);

  // Panel seams & micro rivet lines
  for (let x = 40; x < 1000; x += 56) {
    bCtx.fillStyle = '#525252';
    bCtx.fillRect(x, 48, 2, 204);
    rCtx.fillStyle = '#888888';
    rCtx.fillRect(x, 48, 2, 204);

    // Subtle rivet dots along vertical seams
    bCtx.fillStyle = '#c8c8c8';
    for (let ry = 56; ry < 248; ry += 16) {
      bCtx.fillRect(x + 4, ry, 2, 2);
      bCtx.fillRect(x - 4, ry, 2, 2);
    }
  }

  // Deep radiator louver grooves
  const louverZones = [
    [55, 52, 120, 30],
    [185, 92, 75, 50],
    [849, 52, 120, 30],
    [764, 92, 75, 50],
  ];
  for (const [lx, ly, lw, lh] of louverZones) {
    bCtx.fillStyle = '#404040';
    bCtx.fillRect(lx, ly, lw, lh);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(lx, ly, lw, lh);
    for (let sy = ly + 4; sy < ly + lh - 3; sy += 5) {
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(lx + 3, sy, lw - 6, 2);
    }
  }

  // Roof exhaust soot & lower underbody operational dust roughness gradient
  const topSoot = rCtx.createLinearGradient(0, 0, 0, 56);
  topSoot.addColorStop(0, 'rgba(210, 210, 210, 0.72)');
  topSoot.addColorStop(1, 'rgba(100, 100, 100, 0)');
  rCtx.fillStyle = topSoot;
  rCtx.fillRect(0, 0, 1024, 56);

  const dustGrad = rCtx.createLinearGradient(0, 204, 0, 256);
  dustGrad.addColorStop(0, 'rgba(160, 160, 160, 0)');
  dustGrad.addColorStop(1, 'rgba(220, 220, 220, 0.75)');
  rCtx.fillStyle = dustGrad;
  rCtx.fillRect(0, 204, 1024, 52);

  const bumpMap = finalizeTexture(bCanvas, 1, 1, false);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;

  const roughnessMap = finalizeTexture(rCanvas, 1, 1, false);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  return { bumpMap, roughnessMap };
}

export function createCoachPBRMaps(): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const [bCanvas, bCtx] = makeCanvas(1024, 256);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, 1024, 256);

  const [rCanvas, rCtx] = makeCanvas(1024, 256);
  rCtx.fillStyle = '#5c5c5c'; // painted aluminum-steel body
  rCtx.fillRect(0, 0, 1024, 256);

  // Subtle horizontal LHB beadings & metallic window band shine
  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 71, 1024, 87);
  for (const fy of [32, 48, 174, 192]) {
    bCtx.fillStyle = '#a8a8a8';
    bCtx.fillRect(0, fy, 1024, 2);
  }

  // Vertical coach panel & door seams + rivets
  for (let x = 16; x < 1010; x += 85) {
    bCtx.fillStyle = '#555555';
    bCtx.fillRect(x, 10, 2, 238);
    bCtx.fillStyle = '#bcbcbc';
    for (let ry = 20; ry < 240; ry += 20) {
      bCtx.fillRect(x + 3, ry, 2, 2);
    }
  }

  // Door recesses & glossy passenger glass roughness (super smooth glass)
  for (const dx of [17, 959]) {
    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 3;
    bCtx.strokeRect(dx, 46, 48, 198);
    rCtx.fillStyle = '#181818';
    rCtx.fillRect(dx + 11, 81, 26, 59);
  }

  const startX = 93;
  const stepX = 85;
  for (let i = 0; i < 10; i++) {
    const wx = startX + i * stepX;
    // Beveled raised window molding & deeply recessed glass
    bCtx.fillStyle = '#bebebe';
    bCtx.fillRect(wx - 2, 79, 69, 67);
    bCtx.fillStyle = '#444444';
    bCtx.fillRect(wx + 1, 82, 63, 61);

    rCtx.fillStyle = '#141414'; // ultra-glossy tinted glass catches PMREM sky highlights!
    rCtx.fillRect(wx + 1, 82, 63, 61);
  }

  // Lower skirt operational track dust
  const dustGrad = rCtx.createLinearGradient(0, 212, 0, 256);
  dustGrad.addColorStop(0, 'rgba(180, 180, 180, 0)');
  dustGrad.addColorStop(1, 'rgba(235, 235, 235, 0.78)');
  rCtx.fillStyle = dustGrad;
  rCtx.fillRect(0, 212, 1024, 44);

  const bumpMap = finalizeTexture(bCanvas, 1, 1, false);
  bumpMap.wrapS = THREE.ClampToEdgeWrapping;
  bumpMap.wrapT = THREE.ClampToEdgeWrapping;

  const roughnessMap = finalizeTexture(rCanvas, 1, 1, false);
  roughnessMap.wrapS = THREE.ClampToEdgeWrapping;
  roughnessMap.wrapT = THREE.ClampToEdgeWrapping;

  return { bumpMap, roughnessMap };
}

export function createCrossingRoadTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = '#3f4348';
  ctx.fillRect(0, 0, 512, 256);

  // Subtle asphalt grain
  let seed = 5511;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 3500; i++) {
    const shade = 52 + Math.floor(rand() * 26);
    ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 5})`;
    ctx.fillRect(rand() * 512, rand() * 256, 2, 2);
  }

  // Crisp edge lines & dashed center road line
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(0, 12, 512, 7);
  ctx.fillRect(0, 237, 512, 7);

  ctx.fillStyle = '#facc15';
  for (let x = 10; x < 512; x += 36) {
    ctx.fillRect(x, 124, 20, 8);
  }

  // Concrete rail crossing apron across track corridors
  ctx.fillStyle = '#737980';
  ctx.fillRect(210, 4, 92, 248);
  ctx.fillStyle = '#25272a';
  ctx.fillRect(208, 0, 4, 256);
  ctx.fillRect(300, 0, 4, 256);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createCrossingBarrierTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = '#141414';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 24, 0);
    ctx.lineTo(x + 56, 64);
    ctx.lineTo(x + 32, 64);
    ctx.closePath();
    ctx.fill();
  }

  return finalizeTexture(canvas, 3, 1, true);
}

