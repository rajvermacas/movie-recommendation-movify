import type { StageTitle } from './types';

export function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

const HUES = [
  218, 336, 272, 196, 228, 348, 208, 254, 310, 230, 322, 292,
  204, 242, 338, 198, 264, 46, 224, 352, 314, 212, 330, 184,
];
const DEEP_HUES = [
  226, 318, 260, 204, 232, 340, 210, 248, 300, 236, 326, 286,
  212, 240, 332, 202, 268, 44, 228, 346, 306, 216, 324, 190,
];

export type PosterColors = {
  deep: string;
  deepA: (a: number) => string;
  mid: string;
  c1: string;
  c1a: string;
  c2: string;
  c3: string;
};

export function itemPosterColors(seedIndex: number): PosterColors {
  const idx = Math.abs(seedIndex);
  const h = HUES[idx % HUES.length];
  const d = DEEP_HUES[idx % DEEP_HUES.length];
  const h2 = (h + 18 + Math.round(seeded(idx * 7 + 2) * 26)) % 360;
  const h3 = h2 > 150 && h2 < 170 ? 330 : (h2 + 28) % 360;
  return {
    deep: `hsl(${d}, 74%, 31%)`,
    deepA: (a: number) => `hsla(${d}, 74%, 31%, ${a})`,
    mid: `hsl(${h}, 88%, 52%)`,
    c1: `hsl(${h}, 96%, 63%)`,
    c1a: `hsla(${h}, 96%, 63%, .55)`,
    c2: `hsl(${h2}, 100%, 78%)`,
    c3: `hsl(${h3}, 100%, 84%)`,
  };
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function paintPosterPlaceholder(
  ctx: CanvasRenderingContext2D,
  item: StageTitle,
  seedIndex: number,
): void {
  const W = 512;
  const H = 768;
  const p = itemPosterColors(seedIndex);
  const yearNum = Number(item.year) || 2020;
  const m = Math.abs(item.id) % 11;

  // Fill full canvas with solid white so mipmap filtering along edges never bleeds black RGB
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  roundRectPath(ctx, 10, 10, W - 20, H - 20, 26);
  ctx.clip();

  const base = ctx.createLinearGradient(0, 0, W * 0.5, H);
  base.addColorStop(0, p.deep);
  base.addColorStop(0.55, p.mid);
  base.addColorStop(1, p.deep);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(
    W * (0.3 + seeded(seedIndex * 3) * 0.4),
    H * (0.24 + seeded(seedIndex * 5) * 0.18),
    12,
    W * 0.5,
    H * 0.32,
    390,
  );
  glow.addColorStop(0, p.c2);
  glow.addColorStop(0.42, p.c1a);
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.strokeStyle = p.c3;
  ctx.fillStyle = p.c3;
  ctx.lineWidth = 3.5;

  if (m === 0) {
    for (let i = 0; i < 7; i++) {
      ctx.globalAlpha = 0.7 - i * 0.08;
      ctx.beginPath();
      ctx.arc(W * 0.5, H * 0.35, 28 + i * 34, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = p.c2;
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.35, 22, 0, Math.PI * 2);
    ctx.fill();
    for (let k = 0; k < 5; k++) {
      const a = k * 1.256;
      ctx.beginPath();
      ctx.arc(W * 0.5 + Math.cos(a) * 130, H * 0.35 + Math.sin(a) * 130, 7, 0, 6.28);
      ctx.fill();
    }
  } else if (m === 1) {
    for (let i = 0; i < 9; i++) {
      ctx.globalAlpha = 0.14 + i * 0.055;
      ctx.beginPath();
      ctx.ellipse(W * 0.5, 355 + i * 26, 250 - i * 16, 16 + i * 5, -0.07, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#ffc94d';
    ctx.beginPath();
    ctx.arc(W * 0.68, 210, 48, 0, 6.28);
    ctx.fill();
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(W * 0.14, 470);
    ctx.lineTo(W * 0.86, 120);
    ctx.stroke();
  } else if (m === 2) {
    for (let i = 0; i < 18; i++) {
      ctx.globalAlpha = 0.12 + seeded(i + yearNum) * 0.5;
      const x = 24 + i * 27;
      const y = 110 + seeded(i * 3 + yearNum) * 310;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 78, y + 46);
      ctx.lineTo(x + 24, y + 132);
      ctx.closePath();
      ctx.stroke();
    }
  } else if (m === 3) {
    ctx.globalAlpha = 0.32;
    for (let x = 34; x < W - 20; x += 38) {
      ctx.beginPath();
      ctx.moveTo(x, 60);
      ctx.lineTo(x, H - 170);
      ctx.stroke();
    }
    for (let y = 60; y < H - 170; y += 38) {
      ctx.beginPath();
      ctx.moveTo(34, y);
      ctx.lineTo(W - 34, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = p.c2;
    ctx.fillRect(152, 190, 208, 208);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = p.deep;
    ctx.fillRect(188, 226, 136, 136);
    ctx.globalCompositeOperation = 'screen';
    ctx.strokeStyle = p.c3;
  } else if (m === 4) {
    for (let i = 0; i < 12; i++) {
      ctx.globalAlpha = 0.16 + i * 0.058;
      ctx.fillStyle = i % 3 === 0 ? '#ffc94d' : p.c2;
      ctx.fillRect(26 + i * 40, 50 + seeded(i + 7) * 65, 20, 360 - i * 12);
    }
  } else if (m === 5) {
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#ffc94d';
    ctx.beginPath();
    ctx.arc(W * 0.5, 265, 106, 0, 6.28);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = p.deep;
    ctx.beginPath();
    ctx.arc(W * 0.6, 240, 96, 0, 6.28);
    ctx.fill();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.65;
    ctx.strokeStyle = p.c2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.arc(W * 0.5, 265, 126 + i * 25, -0.7, 2.5);
      ctx.stroke();
    }
    for (let k = 0; k < 22; k++) {
      const x = 40 + k * 20;
      const h = 20 + seeded(k + 9) * 70;
      ctx.globalAlpha = 0.38;
      ctx.fillRect(x, 470 - h, 8, h);
    }
  } else if (m === 6) {
    ctx.globalAlpha = 0.28;
    ctx.fillRect(0, 0, W * 0.5, H);
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.moveTo(W * 0.5, 42);
    ctx.lineTo(W * 0.5, H - 160);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W * 0.5, 280, 120, 0, 6.28);
    ctx.stroke();
    ctx.fillStyle = p.c2;
    ctx.beginPath();
    ctx.arc(W * 0.5, 280, 120, Math.PI, 6.28);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.fillRect(W * 0.5 - 48, 400, 96, 140);
  } else if (m === 7) {
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = p.c1;
    ctx.beginPath();
    ctx.moveTo(W * 0.5, 60);
    ctx.lineTo(W - 38, 470);
    ctx.lineTo(38, 470);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#ffc94d';
    ctx.beginPath();
    ctx.arc(W * 0.5, 370, 34, 0, 6.28);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 2;
    for (let i = 0; i < 30; i++) {
      const x = seeded(i * 5 + 1) * W;
      const y = seeded(i * 9 + 2) * H;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 14, y + 46);
      ctx.stroke();
    }
  } else if (m === 8) {
    for (let i = 0; i < 6; i++) {
      ctx.globalAlpha = 0.55 - i * 0.07;
      ctx.save();
      ctx.translate(W * 0.5, 270);
      ctx.rotate(i * 0.14);
      ctx.strokeRect(-118 + i * 13, -118 + i * 13, 236 - i * 26, 236 - i * 26);
      ctx.restore();
    }
  } else if (m === 9) {
    ctx.globalAlpha = 0.58;
    ctx.beginPath();
    ctx.arc(W * 0.5, 290, 140, Math.PI, 0);
    ctx.lineTo(W * 0.5 + 140, 500);
    ctx.lineTo(W * 0.5 - 140, 500);
    ctx.closePath();
    ctx.stroke();
    for (let i = 0; i < 5; i++) {
      ctx.globalAlpha = 0.15 + i * 0.1;
      ctx.strokeStyle = i % 2 ? '#ffc94d' : p.c2;
      ctx.beginPath();
      ctx.arc(W * 0.5, 290, 140 - i * 26, Math.PI, 0);
      ctx.stroke();
    }
  } else {
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(24, 470);
    ctx.lineTo(W - 24, 90);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(24, 90);
    ctx.lineTo(W - 24, 470);
    ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#ffc94d';
    ctx.beginPath();
    ctx.arc(W * 0.5, 280, 82, 0, 6.28);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(W * 0.5, 280, 130, 0, 6.28);
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 110; i++) {
    ctx.globalAlpha = 0.04 + seeded(i * 5 + yearNum) * 0.1;
    ctx.fillRect(seeded(i * 11 + yearNum) * W, seeded(i * 17 + yearNum) * H, 2, 2);
  }
  ctx.globalAlpha = 1;

  const shade = ctx.createLinearGradient(0, 470, 0, H);
  shade.addColorStop(0, p.deepA(0));
  shade.addColorStop(0.55, p.deepA(0.62));
  shade.addColorStop(1, p.deepA(0.92));
  ctx.fillStyle = shade;
  ctx.fillRect(0, 470, W, H - 470);

  ctx.fillStyle = 'rgba(255,255,255,.96)';
  ctx.font = '600 19px "DM Sans", sans-serif';
  const typeLabel = item.type === 'movie' ? 'FILM' : 'SERIES';
  ctx.fillText(item.year ? `${typeLabel}  ·  ${item.year}` : typeLabel, 40, 60);

  const sheen = ctx.createLinearGradient(0, 0, W, H * 0.75);
  sheen.addColorStop(0, 'rgba(255,255,255,.20)');
  sheen.addColorStop(0.38, 'rgba(255,255,255,.05)');
  sheen.addColorStop(0.62, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#ffffff';
  let titleSize = 56;
  let lines: string[] = [];
  while (titleSize >= 34) {
    ctx.font = `600 ${titleSize}px "Fraunces", Georgia, serif`;
    lines = [];
    let line = '';
    for (const w of item.title.split(' ')) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > W - 80 && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= 2) break;
    titleSize -= 6;
  }
  const lineH = Math.round(titleSize * 1.08);
  const startY = H - 42 - (lines.length - 1) * lineH;
  ctx.fillStyle = p.c3;
  ctx.fillRect(40, startY - titleSize - 18, 74, 6);
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 38, startY + i * lineH);
  }

  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 14;
  roundRectPath(ctx, 7, 7, W - 14, H - 14, 28);
  ctx.stroke();
  ctx.restore();
}

export function paintPosterImage(ctx: CanvasRenderingContext2D, img: HTMLImageElement): void {
  const W = 512;
  const H = 768;
  // Fill full canvas with solid white so mipmap filtering along edges never bleeds black RGB
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  roundRectPath(ctx, 10, 10, W - 20, H - 20, 26);
  ctx.clip();

  // Cover crop keeping the poster properly framed
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const targetRatio = W / H;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (imgRatio > targetRatio) {
    sw = img.naturalHeight * targetRatio;
    sx = (img.naturalWidth - sw) * 0.5;
  } else {
    sh = img.naturalWidth / targetRatio;
    sy = (img.naturalHeight - sh) * 0.5;
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);

  // Subtle glossy diagonal sheen to match the approved card aesthetic
  const sheen = ctx.createLinearGradient(0, 0, W, H * 0.72);
  sheen.addColorStop(0, 'rgba(255,255,255,.16)');
  sheen.addColorStop(0.32, 'rgba(255,255,255,.03)');
  sheen.addColorStop(0.55, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  // Crisp solid rounded white frame border (no black alpha fringe)
  ctx.globalAlpha = 1;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 14;
  roundRectPath(ctx, 7, 7, W - 14, H - 14, 28);
  ctx.stroke();
  ctx.restore();
}

export function toW342PosterUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith('https://image.tmdb.org/t/p/')) {
    return url.replace(/\/t\/p\/[^/]+\//, '/t/p/w342/');
  }
  return url;
}
