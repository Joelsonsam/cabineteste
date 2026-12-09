import { detectWindows, type DetectResult } from './frame-detect';

export const ACCENTS = ['#FF5E1F', '#FFC531', '#3DDC97', '#33B6FF', '#7A6CFF', '#FF4FA3', '#F4F2EC', '#E2341D'];

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

function luminance([r, g, b]: [number, number, number]) {
  const ch = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

const INK = '#17181C';

export function onAccent(hex: string) {
  return luminance(hexToRgb(hex)) > 0.36 ? INK : '#FFFFFF';
}

export function contrast(a: string, b: string) {
  const la = luminance(hexToRgb(a));
  const lb = luminance(hexToRgb(b));
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function onAccentSmall(hex: string) {
  if (contrast('#FFFFFF', hex) >= 4.5) return '#FFFFFF';
  return contrast(INK, hex) >= contrast('#FFFFFF', hex) ? INK : '#FFFFFF';
}

export function mixHex(a: string, b: string, t: number) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function accentVars(hex: string) {
  const [r, g, b] = hexToRgb(hex);
  return `--accent:${hex};--accent-rgb:${r},${g},${b};--on-accent:${onAccentSmall(hex)};--on-accent-lg:${onAccent(hex)};`;
}

export async function blobToBitmap(blob: Blob): Promise<ImageBitmap> {
  return createImageBitmap(blob);
}

export async function analyzeFrame(blob: Blob, unitPx: [number, number], maxWindows = 6) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = unitPx[0];
  c.height = unitPx[1];
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, unitPx[0], unitPx[1]);
  const data = ctx.getImageData(0, 0, unitPx[0], unitPx[1]);
  const result: DetectResult = detectWindows({ data: data.data, width: data.width, height: data.height }, { maxWindows });
  const srcRatio = bmp.width / bmp.height;
  const dstRatio = unitPx[0] / unitPx[1];
  const sizeMatches = bmp.width === unitPx[0] && bmp.height === unitPx[1];
  const ratioOff = Math.abs(srcRatio - dstRatio) / dstRatio > 0.02;
  const lowRes = bmp.width < unitPx[0] * 0.9;
  const dims: [number, number] = [bmp.width, bmp.height];
  bmp.close();
  return { ...result, sizeMatches, ratioOff, lowRes, dims };
}

export function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
  return `${(n / 1024 ** 3).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} GB`;
}

export function fileStamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function slug(s: string) {
  return (
    s
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'evento'
  );
}

export const vibrate = (ms: number | number[]) => {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* sem vibração */
  }
};

const lastTap = new Map<string, number>();

export function guardTap(key: string, ms = 250) {
  const now = Date.now();
  if (now - (lastTap.get(key) ?? 0) < ms) return false;
  lastTap.set(key, now);
  return true;
}

export function sessionCode(id: string) {
  return id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase();
}

export async function halvesMatch(blob: Blob): Promise<boolean> {
  const bmp = await createImageBitmap(blob);
  const W = 64;
  const H = 96;
  const c = document.createElement('canvas');
  c.width = W * 2;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, 0, 0, bmp.width / 2, bmp.height, 0, 0, W, H);
  ctx.drawImage(bmp, bmp.width / 2, 0, bmp.width / 2, bmp.height, W, 0, W, H);
  bmp.close();
  const d = ctx.getImageData(0, 0, W * 2, H).data;
  let diff = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const a = (y * W * 2 + x) * 4;
      const b = a + W * 4;
      diff += Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]) + Math.abs(d[a + 3] - d[b + 3]);
    }
  }
  return diff / (W * H * 4) < 12;
}

export async function cropLeftHalf(blob: Blob, unitPx: [number, number]): Promise<Blob> {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = unitPx[0];
  c.height = unitPx[1];
  c.getContext('2d')!.drawImage(bmp, 0, 0, bmp.width / 2, bmp.height, 0, 0, unitPx[0], unitPx[1]);
  bmp.close();
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Falha ao recortar'))), 'image/png'));
}
