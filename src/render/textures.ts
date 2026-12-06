import { Texture } from 'pixi.js';

export const TEX_SIZE = 112;
/** Defocus radius, in texture pixels, of each pre-rendered blur level. */
export const BLUR_LEVELS = [0, 2, 5, 9, 15, 24];

export type DebrisKind = 'dot' | 'speck' | 'rod' | 'bubble' | 'algae' | 'clump' | 'fiber';

type Painter = (ctx: CanvasRenderingContext2D) => void;

const painters: Record<DebrisKind, Painter> = {
  dot(ctx) {
    ctx.fillStyle = 'rgba(52, 56, 50, 0.75)';
    circle(ctx, 0, 0, 2.6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 250, 250, 0.35)';
    ctx.lineWidth = 1.2;
    circle(ctx, 0, 0, 4);
    ctx.stroke();
  },
  speck(ctx) {
    ctx.fillStyle = 'rgba(120, 96, 62, 0.45)';
    ctx.strokeStyle = 'rgba(60, 50, 36, 0.7)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 6, 4.4, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  },
  rod(ctx) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(48, 56, 54, 0.7)';
    ctx.lineWidth = 3.6;
    line(ctx, -5, 0, 5, 0);
    ctx.strokeStyle = 'rgba(214, 226, 222, 0.7)';
    ctx.lineWidth = 1.6;
    line(ctx, -5, 0, 5, 0);
  },
  bubble(ctx) {
    ctx.fillStyle = 'rgba(250, 252, 250, 0.4)';
    circle(ctx, 0, 0, 8);
    ctx.fill();
    ctx.strokeStyle = 'rgba(30, 34, 34, 0.8)';
    ctx.lineWidth = 2.6;
    circle(ctx, 0, 0, 8);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.lineWidth = 1;
    circle(ctx, 0, 0, 10.4);
    ctx.stroke();
  },
  algae(ctx) {
    ctx.fillStyle = 'rgba(120, 150, 52, 0.55)';
    ctx.strokeStyle = 'rgba(58, 82, 30, 0.75)';
    ctx.lineWidth = 1.3;
    circle(ctx, 0, 0, 7.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(70, 110, 30, 0.55)';
    ctx.beginPath();
    ctx.ellipse(-1.5, 1, 4.2, 3, 0.7, 0, Math.PI * 2);
    ctx.fill();
  },
  clump(ctx) {
    const blobs = [
      [-4, -2, 5],
      [3, -3, 4],
      [1, 3, 5.5],
      [-5, 4, 3],
      [6, 2, 3.5],
    ];
    for (const [x, y, r] of blobs) {
      ctx.fillStyle = 'rgba(96, 78, 48, 0.4)';
      ctx.strokeStyle = 'rgba(50, 42, 30, 0.45)';
      ctx.lineWidth = 1;
      circle(ctx, x, y, r);
      ctx.fill();
      ctx.stroke();
    }
  },
  fiber(ctx) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(54, 60, 56, 0.6)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-20, 3);
    ctx.bezierCurveTo(-8, -7, 6, 8, 20, -3);
    ctx.stroke();
  },
};

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

function line(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = TEX_SIZE;
  return [canvas, canvas.getContext('2d')!];
}

/** Averages copies of the image over a disc, like a defocused lens aperture. */
function defocus(sharp: HTMLCanvasElement, radius: number): HTMLCanvasElement {
  if (radius === 0) return sharp;
  const [canvas, ctx] = makeCanvas();
  const samples = Math.round(24 + radius * 3);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = 1 / samples;
  for (let i = 0; i < samples; i++) {
    const r = radius * Math.sqrt((i + 0.5) / samples);
    const a = i * 2.39996323;
    ctx.drawImage(sharp, Math.cos(a) * r, Math.sin(a) * r);
  }
  return canvas;
}

export function createDebrisTextures(): Record<DebrisKind, Texture[]> {
  const out = {} as Record<DebrisKind, Texture[]>;
  for (const kind of Object.keys(painters) as DebrisKind[]) {
    const [sharp, ctx] = makeCanvas();
    ctx.translate(TEX_SIZE / 2, TEX_SIZE / 2);
    painters[kind](ctx);
    out[kind] = BLUR_LEVELS.map((radius) => Texture.from(defocus(sharp, radius)));
  }
  return out;
}
