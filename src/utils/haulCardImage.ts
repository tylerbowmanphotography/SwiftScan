/**
 * Branded thrift-haul card painted on a canvas (1080×1920, story size).
 * The browser draws it. Nothing is uploaded and no model is called.
 */
import type { HaulCard } from './yardSale';
import { formatUsd } from './money';

export const HAUL_CARD_W = 1080;
export const HAUL_CARD_H = 1920;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  let t = text;
  if (ctx.measureText(t).width <= max) return t;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

const money = (v: number | null, missing: string) => (v == null ? missing : formatUsd(v));

export function paintHaulCard(ctx: CanvasRenderingContext2D, card: HaulCard) {
  const w = HAUL_CARD_W;
  const h = HAUL_CARD_H;
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#fb7185');
  bg.addColorStop(0.45, '#be185d');
  bg.addColorStop(1, '#4c0519');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#fff';
  ctx.font = '800 28px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('SWIFTSCAN', 80, 150);
  ctx.font = '900 84px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("Today's", 80, 280);
  ctx.fillText('Thrift Haul', 80, 380);

  ctx.font = '700 32px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillText(`${card.itemCount} ${card.itemCount === 1 ? 'item' : 'items'} scanned`, 80, 460);

  roundRect(ctx, 64, 520, w - 128, 1120, 48);
  ctx.fillStyle = '#fff';
  ctx.fill();

  const rows: [string, string][] = [
    ['Total paid', money(card.totalPaid, 'Add what you paid')],
    ['Est. resale value', money(card.resaleValue, 'Unknown')],
    ['Est. net profit', money(card.netProfit, 'Unknown')],
  ];
  rows.forEach((row, i) => {
    const y = 680 + i * 210;
    ctx.fillStyle = '#9d174d';
    ctx.font = '800 28px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(row[0].toUpperCase(), 112, y);
    ctx.fillStyle = '#111214';
    ctx.font = '900 64px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(fit(ctx, row[1], w - 240), 112, y + 80);
  });

  roundRect(ctx, 112, 1340, w - 224, 220, 32);
  ctx.fillStyle = '#fdf2f7';
  ctx.fill();
  ctx.fillStyle = '#9d174d';
  ctx.font = '800 26px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText('BEST FLIP', 148, 1410);
  ctx.fillStyle = '#111214';
  ctx.font = '800 40px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  const flip = card.bestFlip ? `${card.bestFlip.name}  ${formatUsd(card.bestFlip.profit)}` : 'Add prices to highlight a flip';
  ctx.fillText(fit(ctx, flip, w - 320), 148, 1480);

  ctx.fillStyle = '#fff';
  ctx.font = '800 36px "Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(card.site, 80, 1800);
}

export async function shareHaulCard(card: HaulCard): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const canvas = document.createElement('canvas');
  canvas.width = HAUL_CARD_W;
  canvas.height = HAUL_CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  paintHaulCard(ctx, card);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  if (!blob) throw new Error('Could not draw the haul card');
  const file = new File([blob], 'swiftscan-thrift-haul.png', { type: 'image/png' });
  const text = `${card.title} — ${card.site}`;
  try {
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: card.title, text });
      return 'shared';
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError') return 'cancelled';
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'swiftscan-thrift-haul.png';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return 'downloaded';
}
