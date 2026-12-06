import { Container, Graphics } from 'pixi.js';

export type FoodKind = 'algae' | 'rotifer';

export type Absorb = [number, number, number];

/** What each prey colours the gut with, as absorption per unit of gut depth. */
export const GUT_ABSORB: Record<FoodKind, Absorb> = {
  algae: [0.05, 0.014, 0.06],
  rotifer: [0.008, 0.035, 0.065],
};

export interface Food {
  kind: FoodKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  size: number;
  /** Edible contents left, 1 when untouched. */
  content: number;
  held: boolean;
  /** Seconds since it was emptied, or -1 while alive. */
  dead: number;
  phase: number;
  /** 0 swimming with corona out, 1 fully contracted. */
  contract: number;
  wander: number;
}

const ALGAE_COUNT = 45;
const ROTIFER_COUNT = 6;
const SPAWN_MIN = 650;
const SPAWN_MAX = 1300;
const DESPAWN = 1700;
const THREAT = 110;
const ROTIFER_LEN = 34;

export class FoodField {
  readonly container = new Container();
  readonly list: Food[] = [];
  private g = new Graphics();
  private time = 0;

  constructor(x: number, y: number) {
    this.container.addChild(this.g);
    // An opening scene like the footage: a rotifer just ahead of the animal, algae around.
    this.list.push(make('rotifer', x + 150, y - 20, 2.9));
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 90 + Math.random() * 260;
      this.list.push(make('algae', x + Math.cos(a) * r, y + Math.sin(a) * r - 60));
    }
  }

  /** Food whose surface is within `reach` of the point, closest first. */
  touching(x: number, y: number, reach: number): Food | null {
    let best: Food | null = null;
    let bestD = reach;
    for (const f of this.list) {
      if (f.dead >= 0 || f.content <= 0) continue;
      const d = surfaceDistance(f, x, y);
      if (d < bestD) {
        best = f;
        bestD = d;
      }
    }
    return best;
  }

  update(dt: number, around: { x: number; y: number }, threat: { x: number; y: number }, ground: (x: number, y: number) => number): void {
    this.time += dt;

    for (const f of this.list) {
      if (f.dead >= 0) f.dead += dt;
      if (f.held) {
        f.contract += (1 - f.contract) * (1 - Math.exp(-6 * dt));
        continue;
      }
      const damp = Math.exp(-2 * dt);
      f.vx *= damp;
      f.vy *= damp;

      if (f.kind === 'algae' || f.dead >= 0) {
        const kick = 14 * Math.sqrt(dt);
        f.vx += (Math.random() - 0.5) * kick;
        f.vy += (Math.random() - 0.5) * kick;
      } else {
        const dx = f.x - threat.x;
        const dy = f.y - threat.y;
        const d = Math.hypot(dx, dy);
        const scared = d < THREAT ? 1 : 0;
        f.contract += ((scared ? 1 : 0) - f.contract) * (1 - Math.exp(-(scared ? 6 : 0.8) * dt));
        if (scared) {
          // Snap shut and drift away; a contracted rotifer cannot swim.
          f.vx += (dx / d) * 7 * dt;
          f.vy += (dy / d) * 7 * dt;
        } else {
          f.wander += (Math.random() - 0.5) * 1.5 * dt;
          f.angle += Math.sin(f.wander) * 0.4 * dt;
          const swim = 22 * (1 - f.contract);
          f.vx += Math.cos(f.angle) * swim * dt;
          f.vy += Math.sin(f.angle) * swim * dt;
        }
        // Steer clear of moss stems.
        if (ground(f.x, f.y) < 25) f.angle += 2 * dt;
      }
      f.x += f.vx * dt;
      f.y += f.vy * dt;
    }

    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      const far = Math.hypot(f.x - around.x, f.y - around.y) > DESPAWN;
      if ((f.dead > 6 && !f.held) || (far && !f.held)) this.list.splice(i, 1);
    }

    const alive = (k: FoodKind) => this.list.filter((f) => f.kind === k && f.dead < 0).length;
    for (const kind of ['algae', 'rotifer'] as FoodKind[]) {
      const want = kind === 'algae' ? ALGAE_COUNT : ROTIFER_COUNT;
      for (let n = alive(kind); n < want; n++) {
        const a = Math.random() * Math.PI * 2;
        const r = SPAWN_MIN + Math.random() * (SPAWN_MAX - SPAWN_MIN);
        this.list.push(make(kind, around.x + Math.cos(a) * r, around.y + Math.sin(a) * r));
      }
    }
  }

  draw(): void {
    const g = this.g.clear();
    for (const f of this.list) {
      const fade = f.dead < 0 ? 1 : Math.max(0, 1 - f.dead / 6);
      if (f.kind === 'algae') drawAlgae(g, f, fade);
      else drawRotifer(g, f, fade, this.time);
    }
  }
}

function make(kind: FoodKind, x: number, y: number, angle = Math.random() * Math.PI * 2): Food {
  return {
    kind,
    x,
    y,
    vx: 0,
    vy: 0,
    angle,
    size: kind === 'algae' ? 5.5 + Math.random() * 4 : 0.9 + Math.random() * 0.25,
    content: 1,
    held: false,
    dead: -1,
    phase: Math.random() * 10,
    contract: 0,
    wander: Math.random() * 10,
  };
}

/** Body axis of a rotifer: foot to head, shortened as it contracts. */
function rotiferAxis(f: Food): { hx: number; hy: number; fx: number; fy: number; r: number } {
  const len = ROTIFER_LEN * f.size * (1 - 0.35 * f.contract) * (0.7 + 0.3 * f.content);
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return {
    hx: f.x + c * len * 0.5,
    hy: f.y + s * len * 0.5,
    fx: f.x - c * len * 0.5,
    fy: f.y - s * len * 0.5,
    r: 12 * f.size * (1 + 0.15 * f.contract) * (0.75 + 0.25 * f.content),
  };
}

export function surfaceDistance(f: Food, x: number, y: number): number {
  if (f.kind === 'algae') return Math.hypot(x - f.x, y - f.y) - f.size * (0.6 + 0.4 * f.content);
  const a = rotiferAxis(f);
  const bx = a.hx - a.fx;
  const by = a.hy - a.fy;
  const h = Math.max(0, Math.min(1, ((x - a.fx) * bx + (y - a.fy) * by) / (bx * bx + by * by)));
  return Math.hypot(x - (a.fx + bx * h), y - (a.fy + by * h)) - a.r;
}

function drawAlgae(g: Graphics, f: Food, fade: number): void {
  const r = f.size * (0.6 + 0.4 * f.content);
  const green = f.content;
  g.circle(f.x, f.y, r + 2).stroke({ color: 0xffffff, width: 2.5, alpha: 0.25 * fade });
  g.circle(f.x, f.y, r)
    .fill({ color: mix(0xb8c0a8, 0x6e9a32, green), alpha: (0.3 + 0.35 * green) * fade })
    .stroke({ color: mix(0x55604a, 0x2f4a16, green), width: 1.2, alpha: 0.75 * fade });
  // Cup-shaped chloroplast.
  if (green > 0.05) {
    const a = f.angle;
    g.ellipse(f.x - Math.cos(a) * r * 0.2, f.y - Math.sin(a) * r * 0.2, r * 0.62, r * 0.45)
      .fill({ color: 0x3f6e18, alpha: 0.45 * green * fade });
    g.circle(f.x + Math.cos(a) * r * 0.35, f.y + Math.sin(a) * r * 0.35, r * 0.18).fill({ color: 0x9a3a20, alpha: 0.5 * green * fade });
  }
}

function drawRotifer(g: Graphics, f: Food, fade: number, time: number): void {
  const a = rotiferAxis(f);
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  const nx = -s;
  const ny = c;
  const wiggle = f.held ? Math.sin(time * 19 + f.phase) * 0.15 : 0;

  // Sac-shaped body: wide behind the head, tapering to the foot.
  const outline: number[] = [];
  const steps = 14;
  const side = (k: number) => {
    for (let i = 0; i <= steps; i++) {
      const t = k > 0 ? i / steps : 1 - i / steps;
      const w = a.r * Math.pow(Math.sin(Math.PI * (0.12 + 0.88 * t)), 0.7) * (0.45 + 0.55 * t) * (1 + wiggle * Math.sin(t * 9));
      const px = a.fx + (a.hx - a.fx) * t;
      const py = a.fy + (a.hy - a.fy) * t;
      outline.push(px + nx * w * k, py + ny * w * k);
    }
  };
  side(1);
  side(-1);

  g.poly(outline, true).stroke({ color: 0xffffff, width: 4, alpha: 0.28 * fade, join: 'round' });
  g.poly(outline, true)
    .fill({ color: 0xd7d2bc, alpha: 0.32 * fade })
    .stroke({ color: 0x40382a, width: 1.3, alpha: 0.6 * fade, join: 'round' });

  // Telescoping foot with two toes.
  const footLen = 14 * f.size * (1 - 0.6 * f.contract);
  const tx = a.fx - c * footLen;
  const ty = a.fy - s * footLen;
  g.moveTo(a.fx, a.fy).lineTo(tx, ty).stroke({ color: 0x40382a, width: 3.2 * f.size, alpha: 0.35 * fade, cap: 'round' });
  for (const k of [-1, 1]) {
    g.moveTo(tx, ty)
      .lineTo(tx - c * 5 + nx * k * 2, ty - s * 5 + ny * k * 2)
      .stroke({ color: 0x40382a, width: 1.2, alpha: 0.55 * fade, cap: 'round' });
  }

  // Gut mass, red-orange, drained as it is eaten.
  const gx = f.x - c * a.r * 0.1;
  const gy = f.y - s * a.r * 0.1;
  const content = f.content;
  g.ellipse(gx, gy, a.r * 0.55 * (0.4 + 0.6 * content), a.r * 0.42 * (0.4 + 0.6 * content))
    .fill({ color: mix(0xb7a890, 0xc0482a, content), alpha: (0.15 + 0.5 * content) * fade });
  g.circle(gx + c * a.r * 0.15, gy + s * a.r * 0.15, a.r * 0.18).fill({ color: 0x8a3020, alpha: 0.45 * content * fade });
  // Mastax (jaws) behind the head.
  const mx = a.hx - c * a.r * 0.55;
  const my = a.hy - s * a.r * 0.55;
  g.circle(mx, my, a.r * 0.2).fill({ color: 0x6a5a40, alpha: 0.35 * fade }).stroke({ color: 0x40382a, width: 0.8, alpha: 0.5 * fade });

  // Corona: two ciliated wheels that fold in when contracted.
  const open = (1 - f.contract) * (f.dead < 0 ? 1 : 0);
  if (open > 0.05) {
    for (const k of [-1, 1]) {
      const wx = a.hx + nx * k * a.r * 0.5 * open + c * 2;
      const wy = a.hy + ny * k * a.r * 0.5 * open + s * 2;
      const wr = a.r * 0.45 * open;
      g.circle(wx, wy, wr).fill({ color: 0xd7d2bc, alpha: 0.25 * fade }).stroke({ color: 0x40382a, width: 1, alpha: 0.5 * fade });
      const n = 14;
      for (let i = 0; i < n; i++) {
        // Metachronal wave: the cilia beat in sequence, so the wheel seems to spin.
        const ang = (i / n) * Math.PI * 2 + k * time * 5;
        const beat = 0.5 + 0.5 * Math.sin(i * 1.7 - time * 18 * k);
        const l = 3 + 3 * beat;
        g.moveTo(wx + Math.cos(ang) * wr, wy + Math.sin(ang) * wr)
          .lineTo(wx + Math.cos(ang + 0.3 * k) * (wr + l), wy + Math.sin(ang + 0.3 * k) * (wr + l))
          .stroke({ color: 0x40382a, width: 0.7, alpha: 0.45 * open * fade });
      }
    }
  }
}

function mix(a: number, b: number, t: number): number {
  const ch = (shift: number) => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
