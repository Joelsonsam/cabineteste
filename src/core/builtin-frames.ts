import { FORMATS, type FormatId, type Rect } from './formats';

export type BuiltinStyle = 'sol' | 'roxo';

export interface BuiltinFrame {
  style: BuiltinStyle;
  line: string;
}

export const BUILTIN_STYLES: { id: BuiltinStyle; name: string; swatch: [string, string] }[] = [
  { id: 'sol', name: 'Sol', swatch: ['#FF5E1F', '#FFB21A'] },
  { id: 'roxo', name: 'Roxo Mude!', swatch: ['#462882', '#DB9600'] },
];

type Mode = 'bottom' | 'stories' | 'strip';

interface Layout {
  windows: Rect[];
  footer: [number, number];
  mode: Mode;
}

export function todayLine() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export function builtinLayout(format: FormatId, poses: number): Layout {
  switch (format) {
    case 'feed':
      return { windows: [{ x: 56, y: 56, w: 968, h: 1050 }], footer: [1106, 1350], mode: 'bottom' };
    case 'stories':
      return { windows: [{ x: 56, y: 232, w: 968, h: 1452 }], footer: [1684, 1920], mode: 'stories' };
    case 'quadrada':
      return { windows: [{ x: 56, y: 56, w: 968, h: 820 }], footer: [876, 1080], mode: 'bottom' };
    case 'lembranca-retrato':
      return { windows: [{ x: 60, y: 60, w: 1061, h: 1420 }], footer: [1480, 1772], mode: 'bottom' };
    case 'lembranca-paisagem':
      return { windows: [{ x: 60, y: 60, w: 1652, h: 900 }], footer: [960, 1181], mode: 'bottom' };
    case 'polaroid':
      return { windows: [{ x: 50, y: 50, w: 786, h: 786 }], footer: [836, 1181], mode: 'bottom' };
    case 'tirinha': {
      const n = Math.max(1, Math.min(4, poses));
      const gap = 20;
      const h = Math.floor((1462 - (n - 1) * gap) / n);
      return {
        windows: Array.from({ length: n }, (_, i) => ({ x: 36, y: 36 + i * (h + gap), w: 519, h })),
        footer: [1498, 1772],
        mode: 'strip',
      };
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, font: (size: number) => string, size: number, maxW: number) {
  let s = size;
  ctx.font = font(s);
  while (s > 12 && ctx.measureText(text).width > maxW) {
    s -= 2;
    ctx.font = font(s);
  }
  return s;
}

export async function renderBuiltinFrame(format: FormatId, poses: number, eventName: string, cfg: BuiltinFrame): Promise<{ blob: Blob; windows: Rect[] }> {
  const [W, H] = FORMATS[format].unitPx;
  const { windows, footer, mode } = builtinLayout(format, poses);
  const S = Math.min(W, H);
  const r = Math.round(S * 0.018);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  const sans = (size: number, weight = 600) => `${weight} ${size}px 'Host Grotesk Variable', sans-serif`;
  const mono = (size: number) => `400 ${size}px 'Geist Mono Variable', monospace`;
  try {
    await Promise.all([document.fonts.load(sans(40, 700)), document.fonts.load(mono(20))]);
  } catch {
    /* segue com a fonte do sistema */
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  for (const w of windows) roundRect(ctx, w.x, w.y, w.w, w.h, r);
  ctx.clip('evenodd');

  const sol = cfg.style === 'sol';
  ctx.fillStyle = sol ? '#FF5E1F' : '#462882';
  ctx.fillRect(0, 0, W, H);

  const circle = (x: number, y: number, rad: number, color: string) => {
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  if (sol) {
    circle(W * 0.92, H * 0.02, S * 0.34, '#FFB21A');
    if (mode === 'bottom') {
      circle(W * 0.98, H, S * 0.28, '#E8440C');
      circle(W * 0.98, H, S * 0.16, '#FFB21A');
    } else {
      circle(0, H * 0.5, S * 0.22, '#E8440C');
    }
    ctx.strokeStyle = '#FFF6EC';
    ctx.lineWidth = Math.max(3, S * 0.005);
    for (const w of windows) {
      const o = S * 0.012;
      ctx.beginPath();
      roundRect(ctx, w.x - o, w.y - o, w.w + 2 * o, w.h + 2 * o, r + o);
      ctx.stroke();
    }
  } else {
    const step = W / 12;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 0; x <= W + 1; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = 0; y <= H + step; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();
    const boxes = mode === 'strip' ? [{ x: windows[0].x, y: windows[0].y, w: windows[0].w, h: windows[windows.length - 1].y + windows[windows.length - 1].h - windows[0].y }] : windows;
    ctx.strokeStyle = '#DB9600';
    ctx.lineWidth = Math.max(4, S * 0.007);
    ctx.lineCap = 'square';
    for (const b of boxes) {
      const o = S * 0.016;
      const l = S * 0.07;
      const pts: [number, number, number, number][] = [
        [b.x - o, b.y - o, 1, 1],
        [b.x + b.w + o, b.y - o, -1, 1],
        [b.x - o, b.y + b.h + o, 1, -1],
        [b.x + b.w + o, b.y + b.h + o, -1, -1],
      ];
      ctx.beginPath();
      for (const [cx, cy, dx, dy] of pts) {
        ctx.moveTo(cx, cy + dy * l);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + dx * l, cy);
      }
      ctx.stroke();
    }
  }

  const name = eventName.trim() || 'Seu evento';
  const nameColor = '#FFFFFF';
  const lineColor = sol ? 'rgba(255,255,255,0.82)' : '#DB9600';
  const weight = sol ? 700 : 600;
  const pad = windows[0].x;
  const [f0, f1] = footer;
  const fh = f1 - f0;
  ctx.textBaseline = 'alphabetic';

  if (mode === 'strip') {
    ctx.textAlign = 'center';
    const ns = fitText(ctx, name, (s) => sans(s, weight), W * 0.085, W - pad * 2);
    ctx.fillStyle = nameColor;
    ctx.fillText(name, W / 2, f0 + fh * 0.42);
    if (cfg.line) {
      const ds = Math.min(W * 0.042, ns * 0.55);
      ctx.font = mono(ds);
      ctx.fillStyle = lineColor;
      ctx.fillText(cfg.line, W / 2, f0 + fh * 0.42 + ds * 2);
    }
  } else if (mode === 'stories') {
    const top = windows[0].y;
    ctx.textAlign = 'left';
    fitText(ctx, name, (s) => sans(s, weight), W * 0.07, cfg.line ? W * 0.6 : W - pad * 2);
    ctx.fillStyle = nameColor;
    ctx.fillText(name, pad, top * 0.62);
    if (cfg.line) {
      ctx.textAlign = 'right';
      ctx.font = mono(W * 0.03);
      ctx.fillStyle = lineColor;
      ctx.fillText(cfg.line, W - pad, top * 0.62);
    }
  } else {
    ctx.textAlign = 'left';
    const ns = fitText(ctx, name, (s) => sans(s, weight), Math.min(fh * 0.3, W * 0.075), W - pad * 2 - (sol ? S * 0.2 : 0));
    const y = cfg.line ? f0 + fh * 0.5 : f0 + fh * 0.58;
    ctx.fillStyle = nameColor;
    ctx.fillText(name, pad, y);
    if (cfg.line) {
      const ds = ns * 0.42;
      ctx.font = mono(ds);
      ctx.fillStyle = lineColor;
      ctx.fillText(cfg.line, pad, y + ds * 2.1);
    }
  }
  ctx.restore();

  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Falha ao gerar a moldura'))), 'image/png'));
  return { blob, windows };
}
