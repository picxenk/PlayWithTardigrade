import { BlurFilter, Container, Graphics } from 'pixi.js';
import type { Absorb } from '../world/food';
import type { Ground, GroundHit } from '../world/moss';

interface Vec {
  x: number;
  y: number;
}

export interface Leg {
  pair: number;
  far: boolean;
  foot: Vec;
  from: Vec;
  to: Vec;
  stepping: boolean;
  t: number;
}

interface Granule {
  u: number;
  w: number;
  r: number;
  color: number;
  alpha: number;
  phase: number;
  ring: boolean;
}

export interface SpineSample {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  r: number;
}

const SEGMENTS = 5;
const SPACING = 30;
export const R = 24;
const LEG_LEN = R * 0.85;
const STEP_LEN = 14;
const STEP_TIME = 0.2;
const TURN_RATE = 2.2;
const ACCEL = 230;
const DRAG = 3;
const MAX_BEND = 0.45;
const MAX_LOOK = 0.7;
/** How far the spine rides above a stem's centre line while clinging. */
const CLING = R * 1.6;
const FLOAT_THRUST = 0.4;
const STYLET_LEN = 16;
const DIGEST_RATE = 0.012;

export interface Env {
  ground?: Ground | null;
  gripping?: boolean;
  /** Extra thrust factor, e.g. while feeding. */
  thrust?: number;
  /** Holding the stylets out. */
  stab?: boolean;
}

// Radius at each spine control point: nose, head, four trunk segments, tail tip.
const PROFILE = [0.34, 0.74, 0.96, 1.06, 1.04, 0.88, 0.42].map((v) => v * R);
const U_MAX = PROFILE.length - 1;

const BODY = 0xd8c49c;
const OUTLINE = 0x4a3c28;
const GRANULE_COLORS = [0xc9772e, 0xb5622a, 0xd49a3c, 0x8a5a30, 0xc88a4a];

export class Tardigrade {
  readonly container = new Container();
  private halo = new Graphics();
  private body = new Graphics();
  private sheen = new Graphics();
  private defocus = new BlurFilter({ strength: 0, quality: 3 });

  private pts: Vec[] = [];
  private ctrl: Vec[] = [];
  private vel: Vec = { x: 0, y: 0 };
  private heading = 0;
  private look = 0;
  /** Which side of the spine the belly is on: +1 or -1, eased through 0 as the body rolls over. */
  side = 1;
  private sideTarget = 1;
  time = 0;
  private gait = 0;
  readonly legs: Leg[] = [];
  private granules: Granule[] = [];
  private grip: GroundHit | null = null;
  /** Stylet protrusion, 0..1. */
  stylet = 0;
  /** Gut contents: amount (0..1.6) and the mixed absorption colour. */
  readonly gut = { amount: 0, absorb: [0, 0, 0] as Absorb };
  /** Food currently streaming up the buccal tube, 0..1, and its colour. */
  flow = 0;
  flowAbsorb: Absorb = [0, 0, 0];

  constructor(x: number, y: number) {
    for (let i = 0; i < SEGMENTS; i++) this.pts.push({ x: x - i * SPACING, y });

    this.halo.filters = [new BlurFilter({ strength: 1.5, quality: 2 })];
    this.body.blendMode = 'multiply';
    this.sheen.filters = [new BlurFilter({ strength: 5, quality: 3 })];
    this.container.addChild(this.halo, this.body, this.sheen);

    this.buildControls();
    for (let pair = 0; pair < 4; pair++) {
      for (const far of [true, false]) {
        const leg: Leg = { pair, far, foot: { x: 0, y: 0 }, from: { x: 0, y: 0 }, to: { x: 0, y: 0 }, stepping: false, t: 0 };
        const home = this.legHome(leg).home;
        const stagger = (pair % 2 === 0) === far ? STEP_LEN * 0.5 : -STEP_LEN * 0.2;
        leg.foot = { x: home.x + stagger, y: home.y };
        this.legs.push(leg);
      }
    }

    for (let i = 0; i < 34; i++) {
      this.granules.push({
        u: 1.3 + Math.random() * 4,
        w: (Math.random() * 2 - 1) * 0.68,
        r: 2.6 + Math.random() * 3.6,
        color: Math.random() < 0.6 ? 0xdcc070 : 0xc9a060,
        alpha: 0.22 + Math.random() * 0.15,
        phase: Math.random() * 10,
        ring: true,
      });
    }
    for (let i = 0; i < 70; i++) {
      this.granules.push({
        u: 0.9 + Math.random() * 4.5,
        w: (Math.random() * 2 - 1) * 0.72,
        r: 0.8 + Math.random() * 1.7,
        color: GRANULE_COLORS[Math.floor(Math.random() * GRANULE_COLORS.length)],
        alpha: 0.45 + Math.random() * 0.35,
        phase: Math.random() * 10,
        ring: false,
      });
    }
  }

  get x(): number {
    return this.pts[2].x;
  }

  get y(): number {
    return this.pts[2].y;
  }

  get velocity(): Vec {
    return this.vel;
  }

  get speedFrac(): number {
    return Math.min(1, Math.hypot(this.vel.x, this.vel.y) / 70);
  }

  /**
   * @param move desired crawl direction in world space, length 0..1
   * @param aim world point the head turns toward, or null
   */
  update(dt: number, move: Vec, aim: Vec | null, env: Env = {}): void {
    this.time += dt;
    const head = this.pts[0];

    const ground = env.ground ?? null;
    this.grip = env.gripping && ground ? ground.nearest(this.pts[1].x, this.pts[1].y) : null;
    if (this.grip && this.grip.dist > CLING * 2.2) this.grip = null;
    const grip = this.grip;

    if (grip && Math.hypot(move.x, move.y) > 0.01) {
      // Clinging: crawl along the stem rather than off it.
      const along = move.x * grip.tx + move.y * grip.ty;
      const sign = Math.abs(along) > 0.15 ? Math.sign(along) : Math.sign(Math.cos(this.heading) * grip.tx + Math.sin(this.heading) * grip.ty) || 1;
      const m = Math.hypot(move.x, move.y);
      move = { x: grip.tx * sign * m, y: grip.ty * sign * m };
    }

    const mag = Math.hypot(move.x, move.y);
    if (mag > 0.01) {
      let diff = wrapAngle(Math.atan2(move.y, move.x) - this.heading);
      // Straight behind: commit to one turning direction instead of dithering at ±π.
      if (Math.abs(diff) > Math.PI - 0.1) diff = Math.abs(diff);
      this.heading += clamp(diff, -TURN_RATE * dt, TURN_RATE * dt);
      const thrust = ACCEL * mag * Math.max(0.12, Math.cos(diff)) * (grip ? 1 : FLOAT_THRUST) * (env.thrust ?? 1);
      this.vel.x += Math.cos(this.heading) * thrust * dt;
      this.vel.y += Math.sin(this.heading) * thrust * dt;
    }
    const drag = Math.exp(-DRAG * dt);
    this.vel.x *= drag;
    this.vel.y *= drag;
    head.x += this.vel.x * dt;
    head.y += this.vel.y * dt;

    // Each segment trails the one ahead at a fixed distance, with limited bending.
    let prevAngle = this.heading + Math.PI;
    for (let i = 1; i < SEGMENTS; i++) {
      const a = this.pts[i - 1];
      const b = this.pts[i];
      let angle = Math.atan2(b.y - a.y, b.x - a.x);
      angle = prevAngle + clamp(wrapAngle(angle - prevAngle), -MAX_BEND, MAX_BEND);
      b.x = a.x + Math.cos(angle) * SPACING;
      b.y = a.y + Math.sin(angle) * SPACING;
      prevAngle = angle;
    }

    if (grip) {
      // Hold every segment at clinging height above the stem.
      const pull = 1 - Math.exp(-5 * dt);
      for (const p of this.pts) {
        const hit = ground!.nearest(p.x, p.y);
        if (!hit || hit.dist < 1e-3) continue;
        const k = (CLING - hit.dist) / hit.dist;
        p.x += (p.x - hit.x) * k * pull;
        p.y += (p.y - hit.y) * k * pull;
      }
      // Belly toward the stem.
      const nx = -Math.sin(this.heading);
      const ny = Math.cos(this.heading);
      const toStem = (grip.x - this.pts[1].x) * nx + (grip.y - this.pts[1].y) * ny;
      this.sideTarget = toStem >= 0 ? 1 : -1;
    } else {
      const facing = Math.cos(this.heading);
      if (facing > 0.2) this.sideTarget = 1;
      else if (facing < -0.2) this.sideTarget = -1;
    }

    this.stylet += ((env.stab ? 1 : 0) - this.stylet) * (1 - Math.exp(-(env.stab ? 9 : 5) * dt));
    this.flow *= Math.exp(-3 * dt);
    this.gut.amount = Math.max(0, this.gut.amount - DIGEST_RATE * dt);
    this.side += (this.sideTarget - this.side) * (1 - Math.exp(-4 * dt));

    let lookTarget = 0;
    if (aim) {
      const toAim = Math.atan2(aim.y - head.y, aim.x - head.x);
      lookTarget = clamp(wrapAngle(toAim - this.heading), -MAX_LOOK, MAX_LOOK);
    }
    this.look += (lookTarget - this.look) * (1 - Math.exp(-5 * dt));

    const speed = Math.hypot(this.vel.x, this.vel.y);
    this.gait += (speed * dt) / SPACING;

    this.buildControls();
    this.updateLegs(dt, speed, grip ? ground : null);
  }

  get gripping(): boolean {
    return this.grip !== null;
  }

  /** Mouth opening, and the stylet tip in front of it. */
  get mouth(): { x: number; y: number; tx: number; ty: number; tipX: number; tipY: number } {
    const s = this.sample(0);
    const x = s.x + s.tx * 6;
    const y = s.y + s.ty * 6;
    const len = STYLET_LEN * this.stylet;
    return { x, y, tx: s.tx, ty: s.ty, tipX: x + s.tx * len, tipY: y + s.ty * len };
  }

  /** Swallow `amount` of food with the given gut colour. */
  feed(absorb: Absorb, amount: number): void {
    const total = this.gut.amount + amount;
    for (let i = 0; i < 3; i++) this.gut.absorb[i] = (this.gut.absorb[i] * this.gut.amount + absorb[i] * amount) / total;
    this.gut.amount = Math.min(1.6, total);
    this.flow = 1;
    this.flowAbsorb = absorb;
  }

  /** @param blur defocus strength in pixels; 0 when the animal is in the focal plane */
  draw(blur: number): void {
    if (blur > 0.5) {
      this.defocus.strength = blur;
      this.container.filters = [this.defocus];
      // Multiply cannot reach the backdrop from inside a filtered container.
      this.body.blendMode = 'normal';
      this.container.alpha = 1 / (1 + blur * 0.04);
    } else {
      this.container.filters = null;
      this.body.blendMode = 'multiply';
      this.container.alpha = 1;
    }

    const halo = this.halo.clear();
    const g = this.body.clear();
    const sheen = this.sheen.clear();

    const speedFrac = Math.min(1, Math.hypot(this.vel.x, this.vel.y) / 70);
    const samples: SpineSample[] = [];
    const steps = U_MAX * 8;
    for (let i = 0; i <= steps; i++) samples.push(this.sample((i / steps) * U_MAX, speedFrac));

    const sideA: number[] = [];
    const sideB: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const s = samples[i];
      const u = (i / steps) * U_MAX;
      const bump = 0.5 + 0.5 * Math.cos(u * Math.PI * 2);
      // Side A is the belly when `side` is positive: flatter there, lumpier on the back.
      const ra = s.r * (1 - 0.12 * this.side + bump * (0.05 + 0.1 * Math.max(0, -this.side)));
      const rb = s.r * (1 + 0.12 * this.side + bump * (0.05 + 0.1 * Math.max(0, this.side)));
      sideA.push(s.x + s.nx * ra, s.y + s.ny * ra);
      sideB.push(s.x - s.nx * rb, s.y - s.ny * rb);
    }

    const outline: number[] = [];
    const first = samples[0];
    const last = samples[steps];
    const tailAngle = Math.atan2(last.ty, last.tx);
    const noseAngle = Math.atan2(first.ty, first.tx);
    outline.push(...sideA);
    arc(outline, last.x, last.y, last.r, tailAngle + Math.PI / 2, tailAngle + (Math.PI * 3) / 2, 6);
    for (let i = steps; i >= 0; i--) outline.push(sideB[i * 2], sideB[i * 2 + 1]);
    arc(outline, first.x, first.y, first.r, noseAngle - Math.PI / 2, noseAngle + Math.PI / 2, 6);

    // Bright diffraction fringe just outside the cuticle.
    halo.poly(outline, true).stroke({ color: 0xffffff, width: 6, alpha: 0.4, join: 'round' });

    for (const leg of this.legs) if (leg.far) this.drawLeg(g, halo, leg, 0.55);

    g.poly(outline, true)
      .fill({ color: BODY, alpha: 0.5 })
      .stroke({ color: OUTLINE, width: 1.5, alpha: 0.62, join: 'round' });
    g.poly(outline, true).stroke({ color: OUTLINE, width: 6, alpha: 0.08, join: 'round' });

    // Gut running down the trunk.
    this.strokeSpine(g, samples, 1.7, 5.3, R * 0.95, 0x9a8a4e, 0.16);
    this.strokeSpine(g, samples, 1.9, 5.1, R * 0.5, 0x8a7a3e, 0.14);
    if (this.gut.amount > 0.01) {
      this.strokeSpine(g, samples, 1.9, 5.1, R * 0.55, absorbColor(this.gut.absorb), Math.min(0.6, this.gut.amount * 0.45));
    }
    if (this.stylet > 0.05) {
      const m = this.mouth;
      g.moveTo(m.x - m.tx * 10, m.y - m.ty * 10).lineTo(m.tipX, m.tipY).stroke({ color: 0x2a2018, width: 1.4, alpha: 0.8 });
    }

    // Folds between segments.
    for (const u of [0.55, 1.5, 2.5, 3.5, 4.5]) {
      const i = Math.round((u / U_MAX) * steps);
      const s = samples[i];
      const bow = 5;
      g.moveTo(sideA[i * 2], sideA[i * 2 + 1])
        .quadraticCurveTo(s.x - s.tx * bow, s.y - s.ty * bow, sideB[i * 2], sideB[i * 2 + 1])
        .stroke({ color: OUTLINE, width: 1.4, alpha: u < 1 ? 0.2 : 0.32 });
    }

    for (const gr of this.granules) {
      const wobbleU = 0.05 * Math.sin(this.time * 1.1 + gr.phase) + 0.06 * speedFrac * Math.sin(this.gait * 6 + gr.phase);
      const s = this.sample(clamp(gr.u + wobbleU, 0, U_MAX), speedFrac);
      const w = gr.w + 0.04 * Math.sin(this.time * 0.8 + gr.phase * 2);
      const x = s.x + s.nx * w * s.r;
      const y = s.y + s.ny * w * s.r;
      g.circle(x, y, gr.r).fill({ color: gr.color, alpha: gr.alpha });
      if (gr.ring) g.circle(x, y, gr.r).stroke({ color: 0x6a5230, width: 0.8, alpha: 0.4 });
    }

    this.drawHead(g, samples, steps);

    for (const leg of this.legs) if (!leg.far) this.drawLeg(g, halo, leg, 1);

    // Interference colours inside the cuticle.
    const spots: [number, number, number, number, number][] = [
      [1.5, -0.3, 7, 0x5fe0a0, 0.4],
      [0.95, -0.55, 5, 0xe07ab0, 0.4],
      [3.2, 0.2, 6, 0x5fe0a0, 0.22],
    ];
    for (const [u, towardBelly, radius, color, alpha] of spots) {
      const s = this.sample(u, speedFrac);
      const off = towardBelly * this.side * s.r;
      sheen.circle(s.x + s.nx * off, s.y + s.ny * off, radius).fill({ color, alpha });
    }
  }

  private drawHead(g: Graphics, samples: SpineSample[], steps: number): void {
    const nose = samples[0];
    const bulb = samples[Math.round((1.25 / U_MAX) * steps)];
    const eye = samples[Math.round((0.8 / U_MAX) * steps)];
    const back = -this.side;

    // Mouth ring.
    g.circle(nose.x - nose.tx * 2, nose.y - nose.ty * 2, nose.r * 0.62).stroke({ color: OUTLINE, width: 1.6, alpha: 0.6 });
    g.circle(nose.x - nose.tx * 2, nose.y - nose.ty * 2, nose.r * 0.3).stroke({ color: OUTLINE, width: 1, alpha: 0.45 });

    // Buccal tube and the two stylets converging on the mouth.
    g.moveTo(nose.x, nose.y).lineTo(bulb.x, bulb.y).stroke({ color: OUTLINE, width: 2.4, alpha: 0.28 });
    for (const s of [-1, 1]) {
      g.moveTo(nose.x + nose.tx * 2, nose.y + nose.ty * 2)
        .quadraticCurveTo(
          (nose.x + bulb.x) / 2 + bulb.nx * s * 6,
          (nose.y + bulb.y) / 2 + bulb.ny * s * 6,
          bulb.x + bulb.nx * s * 7,
          bulb.y + bulb.ny * s * 7,
        )
        .stroke({ color: OUTLINE, width: 1, alpha: 0.45 });
    }

    // Pharyngeal bulb.
    g.circle(bulb.x, bulb.y, R * 0.3)
      .fill({ color: 0xc8b488, alpha: 0.35 })
      .stroke({ color: OUTLINE, width: 1.3, alpha: 0.5 });
    g.circle(bulb.x, bulb.y, R * 0.12).fill({ color: OUTLINE, alpha: 0.25 });

    g.circle(eye.x + eye.nx * back * eye.r * 0.45, eye.y + eye.ny * back * eye.r * 0.45, 2.1).fill({ color: 0x1a1410, alpha: 0.8 });
  }

  private drawLeg(g: Graphics, halo: Graphics, leg: Leg, strength: number): void {
    const { hip } = this.legHome(leg);
    const foot = leg.foot;
    const shape = capsule(hip, 7, foot, 4.2);
    halo.poly(shape, true).stroke({ color: 0xffffff, width: 4, alpha: 0.3 * strength });
    g.poly(shape, true)
      .fill({ color: BODY, alpha: 0.32 * strength })
      .stroke({ color: OUTLINE, width: 1.2, alpha: 0.55 * strength });

    const angle = Math.atan2(foot.y - hip.y, foot.x - hip.x);
    for (const spread of [-0.75, -0.25, 0.25, 0.75]) {
      const a = angle + spread;
      const bx = foot.x + Math.cos(angle) * 3;
      const by = foot.y + Math.sin(angle) * 3;
      g.moveTo(bx, by)
        .quadraticCurveTo(bx + Math.cos(a) * 4, by + Math.sin(a) * 4, bx + Math.cos(a + spread * 0.8) * 7.5, by + Math.sin(a + spread * 0.8) * 7.5)
        .stroke({ color: 0x2a2018, width: 1, alpha: 0.7 * strength });
    }
  }

  private strokeSpine(g: Graphics, samples: SpineSample[], u0: number, u1: number, width: number, color: number, alpha: number): void {
    const steps = samples.length - 1;
    const i0 = Math.round((u0 / U_MAX) * steps);
    const i1 = Math.round((u1 / U_MAX) * steps);
    const off = -this.side * R * 0.08;
    g.moveTo(samples[i0].x + samples[i0].nx * off, samples[i0].y + samples[i0].ny * off);
    for (let i = i0 + 1; i <= i1; i++) g.lineTo(samples[i].x + samples[i].nx * off, samples[i].y + samples[i].ny * off);
    g.stroke({ color, width, alpha, cap: 'round', join: 'round' });
  }

  private buildControls(): void {
    const head = this.pts[0];
    const tail = this.pts[SEGMENTS - 1];
    const beforeTail = this.pts[SEGMENTS - 2];
    const noseAngle = this.heading + this.look;
    const tailAngle = Math.atan2(tail.y - beforeTail.y, tail.x - beforeTail.x);
    this.ctrl = [
      { x: head.x + Math.cos(noseAngle) * R * 0.95, y: head.y + Math.sin(noseAngle) * R * 0.95 },
      ...this.pts,
      { x: tail.x + Math.cos(tailAngle) * R * 0.7, y: tail.y + Math.sin(tailAngle) * R * 0.7 },
    ];
  }

  /** Catmull-Rom point on the spine. `u` runs from the nose (0) to the tail tip. */
  sample(u: number, speedFrac = 0): SpineSample {
    const c = this.ctrl;
    const i = Math.min(Math.floor(u), U_MAX - 1);
    const f = u - i;
    const p0 = c[Math.max(i - 1, 0)];
    const p1 = c[i];
    const p2 = c[i + 1];
    const p3 = c[Math.min(i + 2, U_MAX)];
    const f2 = f * f;
    const f3 = f2 * f;

    const x = 0.5 * (2 * p1.x + (p2.x - p0.x) * f + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 + (3 * p1.x - p0.x - 3 * p2.x + p3.x) * f3);
    const y = 0.5 * (2 * p1.y + (p2.y - p0.y) * f + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 + (3 * p1.y - p0.y - 3 * p2.y + p3.y) * f3);
    // The tangent points from tail to nose.
    let tx = -0.5 * (p2.x - p0.x + 2 * (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f + 3 * (3 * p1.x - p0.x - 3 * p2.x + p3.x) * f2);
    let ty = -0.5 * (p2.y - p0.y + 2 * (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f + 3 * (3 * p1.y - p0.y - 3 * p2.y + p3.y) * f2);
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;

    const e = f * f * (3 - 2 * f);
    const breathe = 1 + 0.025 * Math.sin(this.time * 1.8 + u) + 0.05 * speedFrac * Math.sin(this.gait * Math.PI * 2 - u * 1.3);
    const r = (PROFILE[i] + (PROFILE[i + 1] - PROFILE[i]) * e) * breathe;

    return { x, y, tx, ty, nx: -ty, ny: tx, r };
  }

  legHome(leg: Leg): { hip: Vec; home: Vec } {
    const s = this.sample(leg.pair + 2);
    const vx = s.nx * this.side;
    const vy = s.ny * this.side;
    const along = leg.far ? 5 : -3;
    const hip = {
      x: s.x + vx * s.r * 0.55 + s.tx * along,
      y: s.y + vy * s.r * 0.55 + s.ty * along,
    };
    // The hind pair points backward, as in real tardigrades.
    const home =
      leg.pair === 3
        ? { x: hip.x + vx * LEG_LEN * 0.6 - s.tx * LEG_LEN * 0.45, y: hip.y + vy * LEG_LEN * 0.6 - s.ty * LEG_LEN * 0.45 }
        : { x: hip.x + vx * LEG_LEN + s.tx * LEG_LEN * 0.15, y: hip.y + vy * LEG_LEN + s.ty * LEG_LEN * 0.15 };
    return { hip, home };
  }

  private updateLegs(dt: number, speed: number, ground: Ground | null): void {
    for (const leg of this.legs) {
      const { hip, home } = this.legHome(leg);
      const partner = this.legs.find((l) => l.pair === leg.pair && l.far !== leg.far)!;

      if (leg.stepping) {
        leg.t += dt / STEP_TIME;
        const t = Math.min(1, leg.t);
        const e = t * t * (3 - 2 * t);
        const lift = Math.sin(Math.PI * t) * 4;
        const s = this.sample(leg.pair + 2);
        leg.foot.x = leg.from.x + (leg.to.x - leg.from.x) * e - s.nx * this.side * lift;
        leg.foot.y = leg.from.y + (leg.to.y - leg.from.y) * e - s.ny * this.side * lift;
        if (t >= 1) leg.stepping = false;
      } else {
        const off = Math.hypot(leg.foot.x - home.x, leg.foot.y - home.y);
        if ((off > STEP_LEN && !partner.stepping) || off > STEP_LEN * 2.2) {
          leg.stepping = true;
          leg.t = 0;
          leg.from = { ...leg.foot };
          const lead = speed > 5 ? (STEP_LEN * 0.9) / speed : 0;
          leg.to = { x: home.x + this.vel.x * lead, y: home.y + this.vel.y * lead };
          // Plant the foot on the stem when it is within reach.
          const hit = ground?.nearest(leg.to.x, leg.to.y);
          if (hit && Math.hypot(hit.x - hip.x, hit.y - hip.y) < LEG_LEN * 1.5) {
            const k = hit.dist > 1e-3 ? 4.5 / hit.dist : 0;
            leg.to = { x: hit.x + (leg.to.x - hit.x) * k, y: hit.y + (leg.to.y - hit.y) * k };
          }
        }
      }

      const dx = leg.foot.x - hip.x;
      const dy = leg.foot.y - hip.y;
      const reach = Math.hypot(dx, dy);
      const max = LEG_LEN * 1.35;
      if (reach > max) {
        leg.foot.x = hip.x + (dx / reach) * max;
        leg.foot.y = hip.y + (dy / reach) * max;
      }
    }
  }
}

function capsule(a: Vec, ra: number, b: Vec, rb: number): number[] {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const out: number[] = [];
  arc(out, b.x, b.y, rb, angle - Math.PI / 2, angle + Math.PI / 2, 6);
  arc(out, a.x, a.y, ra, angle + Math.PI / 2, angle + (Math.PI * 3) / 2, 6);
  return out;
}

function arc(out: number[], cx: number, cy: number, r: number, from: number, to: number, steps: number): void {
  for (let i = 0; i <= steps; i++) {
    const a = from + ((to - from) * i) / steps;
    out.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
}

/** Colour seen through a thick layer of material with this absorption. */
export function absorbColor(a: Absorb): number {
  const ch = (k: number) => Math.round(255 * Math.exp(-a[k] * 30));
  return (ch(0) << 16) | (ch(1) << 8) | ch(2);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}
