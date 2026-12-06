import { Container, Graphics } from 'pixi.js';

export interface GroundHit {
  x: number;
  y: number;
  /** Unit tangent of the stem at the hit. */
  tx: number;
  ty: number;
  dist: number;
}

export interface Ground {
  nearest(x: number, y: number): GroundHit | null;
}

interface Stem {
  pts: { x: number; y: number }[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  graphics: Graphics;
}

const CHUNK = 1100;
const KEEP = 2;
const SAMPLE = 12;
const STEM_WIDTH = 9;

/**
 * Moss stems: the terrain the animal clings to. Generated per chunk from a seeded random
 * stream around the camera, so the world is endless and revisiting a place finds the same stems.
 */
export class Moss implements Ground {
  readonly container = new Container();
  private chunks = new Map<string, Stem[]>();

  update(camX: number, camY: number): void {
    const cx = Math.floor(camX / CHUNK);
    const cy = Math.floor(camY / CHUNK);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const key = `${cx + dx},${cy + dy}`;
        if (!this.chunks.has(key)) this.chunks.set(key, this.build(cx + dx, cy + dy));
      }
    }
    for (const [key, stems] of this.chunks) {
      const [x, y] = key.split(',').map(Number);
      if (Math.abs(x - cx) > KEEP || Math.abs(y - cy) > KEEP) {
        for (const s of stems) s.graphics.destroy();
        this.chunks.delete(key);
      }
    }
  }

  nearest(x: number, y: number): GroundHit | null {
    let best: GroundHit | null = null;
    for (const stems of this.chunks.values()) {
      for (const s of stems) {
        if (x < s.minX - 200 || x > s.maxX + 200 || y < s.minY - 200 || y > s.maxY + 200) continue;
        for (let i = 0; i < s.pts.length - 1; i++) {
          const a = s.pts[i];
          const b = s.pts[i + 1];
          const bx = b.x - a.x;
          const by = b.y - a.y;
          const len2 = bx * bx + by * by;
          const h = Math.max(0, Math.min(1, ((x - a.x) * bx + (y - a.y) * by) / len2));
          const px = a.x + bx * h;
          const py = a.y + by * h;
          const dist = Math.hypot(x - px, y - py);
          if (!best || dist < best.dist) {
            const len = Math.sqrt(len2);
            best = { x: px, y: py, tx: bx / len, ty: by / len, dist };
          }
        }
      }
    }
    return best;
  }

  private build(cx: number, cy: number): Stem[] {
    const rand = mulberry32(hash(cx, cy));
    const stems: Stem[] = [];
    // The starting chunk always has a stem right under the animal.
    const count = cx === 0 && cy === 0 ? 1 : rand() < 0.6 ? 1 : rand() < 0.3 ? 2 : 0;
    for (let n = 0; n < count; n++) {
      const first = cx === 0 && cy === 0 && n === 0;
      const length = first ? 1500 : 700 + rand() * 800;
      let angle = first ? 0 : rand() * Math.PI * 2;
      let x = first ? -length * 0.45 : cx * CHUNK + rand() * CHUNK;
      let y = first ? 36 : cy * CHUNK + rand() * CHUNK;
      const bend = first ? 0 : (rand() - 0.5) * 0.0016;
      const jitter = first ? 0.004 : 0.02;
      const pts = [{ x, y }];
      for (let d = 0; d < length; d += SAMPLE) {
        angle += bend * SAMPLE + (rand() - 0.5) * jitter;
        x += Math.cos(angle) * SAMPLE;
        y += Math.sin(angle) * SAMPLE;
        pts.push({ x, y });
      }
      const graphics = drawStem(pts, rand);
      this.container.addChild(graphics);
      stems.push({
        pts,
        graphics,
        minX: Math.min(...pts.map((p) => p.x)),
        minY: Math.min(...pts.map((p) => p.y)),
        maxX: Math.max(...pts.map((p) => p.x)),
        maxY: Math.max(...pts.map((p) => p.y)),
      });
    }
    return stems;
  }
}

function drawStem(pts: { x: number; y: number }[], rand: () => number): Graphics {
  const g = new Graphics();

  // Serrated leaves, angled toward the growing tip, alternating sides.
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i + 1];
    const tl = Math.hypot(b.x - a.x, b.y - a.y);
    const tx = (b.x - a.x) / tl;
    const ty = (b.y - a.y) / tl;
    for (const side of [-1, 1]) {
      if (rand() < 0.25) continue;
      const along = rand() * SAMPLE;
      const bx = pts[i].x + tx * along + -ty * side * STEM_WIDTH * 0.3;
      const by = pts[i].y + ty * along + tx * side * STEM_WIDTH * 0.3;
      const spread = 0.55 + rand() * 0.35;
      const a2 = spread * side;
      const dx = tx * Math.cos(a2) - ty * Math.sin(a2);
      const dy = tx * Math.sin(a2) + ty * Math.cos(a2);
      const len = 15 + rand() * 12;
      g.poly(leaf(bx, by, dx, dy, len, 3 + rand() * 1.8), true)
        .fill({ color: 0x3f6b24, alpha: 0.42 })
        .stroke({ color: 0x1d3410, width: 0.8, alpha: 0.55 });
      // Midrib.
      g.moveTo(bx, by)
        .lineTo(bx + dx * len * 0.8, by + dy * len * 0.8)
        .stroke({ color: 0x1d3410, width: 0.7, alpha: 0.35 });
    }
  }

  const flat = pts.flatMap((p) => [p.x, p.y]);
  g.poly(flat, false).stroke({ color: 0xffffff, width: STEM_WIDTH + 5, alpha: 0.12, cap: 'round', join: 'round' });
  g.poly(flat, false).stroke({ color: 0x24401a, width: STEM_WIDTH, alpha: 0.88, cap: 'round', join: 'round' });
  g.poly(flat, false).stroke({ color: 0x6d8f3c, width: STEM_WIDTH * 0.35, alpha: 0.45, cap: 'round', join: 'round' });
  return g;
}

/** A lanceolate leaf with small teeth along both edges. */
function leaf(x: number, y: number, dx: number, dy: number, len: number, width: number): number[] {
  const nx = -dy;
  const ny = dx;
  const left: number[] = [];
  const right: number[] = [];
  const teeth = 5;
  for (let i = 0; i <= teeth * 2; i++) {
    const t = i / (teeth * 2);
    const w = width * Math.sin(Math.PI * Math.pow(t, 0.8)) * (i % 2 === 1 ? 1.25 : 1);
    const px = x + dx * len * t;
    const py = y + dy * len * t;
    left.push(px + nx * w, py + ny * w);
    right.push(px - nx * w, py - ny * w);
  }
  const out = [...left];
  for (let i = right.length - 2; i >= 0; i -= 2) out.push(right[i], right[i + 1]);
  return out;
}

function hash(x: number, y: number): number {
  let h = (x * 374761393 + y * 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
