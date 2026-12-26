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
  ctx.fillStyle = '#5c5852';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle center rust/oil track staining
  const centerGrad = ctx.createLinearGradient(0, 0, 512, 0);
  centerGrad.addColorStop(0, 'rgba(35, 32, 28, 0.25)');
  centerGrad.addColorStop(0.25, 'rgba(80, 74, 66, 0.0)');
  centerGrad.addColorStop(0.5, 'rgba(65, 45, 30, 0.28)');
  centerGrad.addColorStop(0.75, 'rgba(80, 74, 66, 0.0)');
  centerGrad.addColorStop(1, 'rgba(35, 32, 28, 0.25)');
  ctx.fillStyle = centerGrad;
  ctx.fillRect(0, 0, 512, 512);

  // Crushed granite stones
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tones = ['#736e66', '#524e48', '#868076', '#423f3a', '#686058', '#968f84'];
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
  ctx.fillStyle = '#9a968e';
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
    const v = Math.floor(125 + rand() * 45);
    ctx.fillStyle = `rgba(${v}, ${v - 2}, ${v - 6}, 0.35)`;
    ctx.fillRect(x, y, r, r);
  }

  // Subtle joint lines
  ctx.strokeStyle = 'rgba(55, 52, 48, 0.25)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }

  return finalizeTexture(canvas, 1, 1, true);
}

export function createTerrainTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#7c7651';
  ctx.fillRect(0, 0, 512, 512);

  let seed = 9001;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const patches = ['#6c6943', '#8b7b55', '#5f6841', '#94865f', '#725d42'];
  for (let i = 0; i < 2200; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 4 + rand() * 18;
    ctx.fillStyle = patches[Math.floor(rand() * patches.length)];
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  return finalizeTexture(canvas, 1, 1, true);
}

export function createChevronTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 128);
  ctx.fillStyle = '#1d1e20';
  ctx.fillRect(0, 0, 512, 128);

  ctx.fillStyle = '#e8ad15';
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

  // Subtle grime
  const grime = ctx.createLinearGradient(0, 0, 0, 128);
  grime.addColorStop(0, 'rgba(0,0,0,0.35)');
  grime.addColorStop(0.5, 'rgba(0,0,0,0.0)');
  grime.addColorStop(1, 'rgba(30,22,15,0.45)');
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

  // Iconic Indian Railways bright golden-yellow board
  ctx.fillStyle = '#f5be0b';
  ctx.fillRect(0, 0, 1024, 384);

  // Subtle metallic weathering gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 384);
  grad.addColorStop(0, 'rgba(255,255,255,0.12)');
  grad.addColorStop(0.85, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(40,30,10,0.2)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 384);

  // Crisp black outer border
  ctx.strokeStyle = '#161616';
  ctx.lineWidth = 18;
  ctx.strokeRect(18, 18, 988, 348);

  // Inner thin hairline
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, 952, 312);

  // Text
  ctx.fillStyle = '#141414';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = 'bold 54px sans-serif';
  ctx.fillText(hindi, 512, 108);

  ctx.font = '900 108px "Arial Black", "Helvetica Neue", Arial, sans-serif';
  ctx.fillText(english, 512, 212);

  ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
  ctx.fillStyle = '#252525';
  ctx.fillText(subtext, 512, 304);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createKmPostTexture(kmLabel: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = '#f2ede0';
  ctx.fillRect(0, 0, 256, 256);

  // Yellow top band
  ctx.fillStyle = '#eab308';
  ctx.fillRect(0, 0, 256, 68);

  // Black border
  ctx.strokeStyle = '#1c1c1c';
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

/**
 * Draws the Indian Railways circular emblem badge at (cx, cy).
 */
function drawIREmblem(ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#b91c1c';
  ctx.fill();
  ctx.lineWidth = Math.max(2, radius * 0.12);
  ctx.strokeStyle = '#f5e8cc';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.65, 0, Math.PI * 2);
  ctx.strokeStyle = '#f5e8cc';
  ctx.lineWidth = Math.max(1.5, radius * 0.08);
  ctx.stroke();

  // Inner star/wheel spokes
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
 * Creates the iconic ERS Orange & Cream livery texture for the WDP-4D long hood sides.
 * UV maps along length (U: 0..1) and height (V: 0..1 from bottom sill to upper roof).
 */
export function createWDP4DHoodSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 512);

  // Base: Vibrant Saffron-Orange lower & mid hood
  ctx.fillStyle = '#e25614';
  ctx.fillRect(0, 0, 2048, 512);

  // Dark charcoal upper roof / radiator hood rim (top 18%)
  ctx.fillStyle = '#2b2f35';
  ctx.fillRect(0, 0, 2048, 92);

  // Warm cream central side band (around middle height)
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(0, 178, 2048, 114);

  // Thin dark maroon-black pinstripes bordering the cream band and upper transition
  ctx.fillStyle = '#291114';
  ctx.fillRect(0, 168, 2048, 12);
  ctx.fillRect(0, 290, 2048, 14);
  ctx.fillRect(0, 90, 2048, 8);

  // Subtle metallic panel vertical seams & engine access doors
  for (let x = 80; x < 2000; x += 112) {
    ctx.strokeStyle = 'rgba(22, 16, 14, 0.34)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, 96);
    ctx.lineTo(x, 504);
    ctx.stroke();

    // Subtle highlight next to seam
    ctx.strokeStyle = 'rgba(255, 240, 220, 0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + 3, 96);
    ctx.lineTo(x + 3, 504);
    ctx.stroke();

    // Door latch detail
    ctx.fillStyle = '#25282c';
    ctx.fillRect(x + 14, 340, 10, 26);
  }

  // Dark louvered radiator air-intake grilles (near both ends of hood, matching reference)
  const drawLouverPanel = (px: number, py: number, pw: number, ph: number) => {
    ctx.fillStyle = '#1c1f23';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#3c4148';
    ctx.lineWidth = 3;
    ctx.strokeRect(px, py, pw, ph);
    for (let ly = py + 8; ly < py + ph - 6; ly += 9) {
      ctx.fillStyle = '#0e1012';
      ctx.fillRect(px + 6, ly, pw - 12, 4);
      ctx.fillStyle = '#474c54';
      ctx.fillRect(px + 6, ly + 4, pw - 12, 2);
    }
  };
  drawLouverPanel(110, 104, 240, 62);
  drawLouverPanel(370, 184, 150, 100);
  drawLouverPanel(1698, 104, 240, 62);
  drawLouverPanel(1528, 184, 150, 100);

  // Crisp "INDIAN RAILWAYS" lettering along the central cream band
  ctx.fillStyle = '#241214';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 72px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('INDIAN RAILWAYS', 1024, 236);

  // Subtle lower road grime + upper exhaust soot weathering
  const topSoot = ctx.createLinearGradient(0, 0, 0, 165);
  topSoot.addColorStop(0, 'rgba(12, 13, 15, 0.55)');
  topSoot.addColorStop(0.55, 'rgba(18, 18, 20, 0.22)');
  topSoot.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = topSoot;
  ctx.fillRect(0, 0, 2048, 165);

  const bottomGrime = ctx.createLinearGradient(0, 380, 0, 512);
  bottomGrime.addColorStop(0, 'rgba(0, 0, 0, 0)');
  bottomGrime.addColorStop(1, 'rgba(32, 22, 16, 0.48)');
  ctx.fillStyle = bottomGrime;
  ctx.fillRect(0, 380, 2048, 132);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Cab side texture in ERS Orange & Cream with "40103", "WDP-4D", "ERS" & IR emblem.
 */
export function createWDP4DCabSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Warm cream upper cab
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(0, 0, 512, 278);

  // Vibrant saffron-orange lower cab
  ctx.fillStyle = '#e25614';
  ctx.fillRect(0, 278, 512, 234);

  // Maroon-black dividing pinstripe
  ctx.fillStyle = '#291114';
  ctx.fillRect(0, 268, 512, 16);

  // Panel seams
  ctx.strokeStyle = 'rgba(25, 18, 16, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(20, 18, 472, 476);

  // IR circular emblem
  drawIREmblem(ctx, 108, 344, 34);

  // "ERS" shed code + road number "40103" + "WDP-4D"
  ctx.fillStyle = '#fff8eb';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 58px "Arial Black", Arial, sans-serif';
  ctx.fillText('40103', 312, 346);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = '#f7ebd4';
  ctx.fillText('WDP-4D  ·  ERS', 284, 412);

  // Weathering at bottom
  const grime = ctx.createLinearGradient(0, 410, 0, 512);
  grime.addColorStop(0, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(30,20,15,0.45)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 410, 512, 102);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Front nose lower apron texture with "40103", "WDP-4D", and "ERS" in ERS Orange & Cream.
 */
export function createWDP4DFrontNoseTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);

  // Saffron orange base
  ctx.fillStyle = '#e25614';
  ctx.fillRect(0, 0, 512, 512);

  // Top cream band matching cab beltline
  ctx.fillStyle = '#f3ead6';
  ctx.fillRect(0, 0, 512, 118);

  // Thin dark maroon-black pinstripe
  ctx.fillStyle = '#291114';
  ctx.fillRect(0, 112, 512, 18);

  // Subtle vertical seam lines
  ctx.strokeStyle = 'rgba(20, 14, 12, 0.28)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(148, 0);
  ctx.lineTo(148, 512);
  ctx.moveTo(364, 0);
  ctx.lineTo(364, 512);
  ctx.stroke();

  // Crisp road number & class on front nose (matching reference photo placement!)
  ctx.fillStyle = '#fff9ee';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 46px "Arial Black", Arial, sans-serif';
  ctx.fillText('40103', 132, 260);
  ctx.fillText('WDP-4D', 368, 260);

  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillStyle = '#261114';
  ctx.fillText('ERS', 256, 60);

  // Subtle lower grime
  const grime = ctx.createLinearGradient(0, 340, 0, 512);
  grime.addColorStop(0, 'rgba(0,0,0,0)');
  grime.addColorStop(1, 'rgba(25,18,14,0.48)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, 340, 512, 172);

  const tex = finalizeTexture(canvas, 1, 1, true);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createSmokeParticleTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
  grad.addColorStop(0, 'rgba(42, 42, 45, 0.92)');
  grad.addColorStop(0.45, 'rgba(54, 54, 58, 0.55)');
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
