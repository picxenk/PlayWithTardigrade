import { Container, Sprite, Texture } from 'pixi.js';
import { BLUR_LEVELS, createDebrisTextures, DebrisKind } from '../render/textures';

const FIELD = 3600;
const COUNT = 6000;
const PARALLAX = 0.25;

const KIND_WEIGHTS: [DebrisKind, number][] = [
  ['dot', 55],
  ['speck', 15],
  ['rod', 12],
  ['bubble', 4],
  ['algae', 6],
  ['clump', 5],
  ['fiber', 3],
];

interface Particle {
  sprite: Sprite;
  textures: Texture[];
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  spin: number;
  size: number;
  alpha: number;
  mobility: number;
}

export interface View {
  camX: number;
  camY: number;
  zoom: number;
  focus: number;
  width: number;
  height: number;
  jitterX: number;
  jitterY: number;
}

/**
 * Suspended particles filling the water column. The field wraps around the
 * camera, so it is endless. Each particle has a depth; distance from the focal
 * plane picks a pre-blurred texture.
 */
export class Debris {
  readonly back = new Container();
  readonly front = new Container();
  private particles: Particle[] = [];
  private time = 0;

  constructor() {
    const textures = createDebrisTextures();
    const total = KIND_WEIGHTS.reduce((s, [, w]) => s + w, 0);

    for (let i = 0; i < COUNT; i++) {
      let pick = Math.random() * total;
      let kind = KIND_WEIGHTS[0][0];
      for (const [k, w] of KIND_WEIGHTS) {
        if (pick < w) {
          kind = k;
          break;
        }
        pick -= w;
      }

      const size = (kind === 'dot' ? 0.5 : 0.7) + Math.random() ** 2 * 1.1;
      // Biased toward the focal plane so a fair share of particles is sharp.
      const z = (Math.random() < 0.5 ? -1 : 1) * Math.random() ** 1.7;
      const sprite = new Sprite(textures[kind][0]);
      sprite.anchor.set(0.5);
      sprite.rotation = Math.random() * Math.PI * 2;
      (z < 0 ? this.back : this.front).addChild(sprite);

      this.particles.push({
        sprite,
        textures: textures[kind],
        x: Math.random() * FIELD,
        y: Math.random() * FIELD,
        z,
        vx: 0,
        vy: 0,
        spin: (Math.random() - 0.5) * 0.6,
        size,
        alpha: 0.6 + Math.random() * 0.4,
        mobility: 1 / size,
      });
    }
  }

  update(dt: number, view: View): void {
    this.time += dt;
    const flowAngle = 0.3 + 0.4 * Math.sin(this.time * 0.05);
    const flowX = Math.cos(flowAngle) * 5;
    const flowY = Math.sin(flowAngle) * 5;
    const kick = 55 * Math.sqrt(dt);
    const damp = Math.exp(-2.5 * dt);
    const dof = 6 + view.zoom * 5;
    const halfW = view.width / 2;
    const halfH = view.height / 2;

    for (const p of this.particles) {
      // Brownian motion as a damped random walk on velocity.
      p.vx = p.vx * damp + (Math.random() - 0.5) * kick * p.mobility;
      p.vy = p.vy * damp + (Math.random() - 0.5) * kick * p.mobility;
      p.x += (p.vx + flowX) * dt;
      p.y += (p.vy + flowY) * dt;

      const par = 1 + p.z * PARALLAX;
      const k = view.zoom * par;
      const sx = wrap(p.x - view.camX) * k;
      const sy = wrap(p.y - view.camY) * k;

      const depth = Math.abs(p.z - view.focus);
      const blur = depth * dof;
      const scale = p.size * k * (1 + depth * 0.9);
      const margin = 56 * scale;
      const sprite = p.sprite;

      if (Math.abs(sx) > halfW + margin || Math.abs(sy) > halfH + margin) {
        sprite.visible = false;
        continue;
      }

      sprite.visible = true;
      sprite.position.set(halfW + sx + view.jitterX, halfH + sy + view.jitterY);
      sprite.rotation += p.spin * p.mobility * dt;
      sprite.scale.set(scale);
      sprite.alpha = p.alpha / (1 + blur * 0.07);
      sprite.texture = p.textures[blurLevel(blur)];
    }
  }
}

function wrap(v: number): number {
  return ((((v + FIELD / 2) % FIELD) + FIELD) % FIELD) - FIELD / 2;
}

function blurLevel(blur: number): number {
  let best = 0;
  for (let i = 1; i < BLUR_LEVELS.length; i++) {
    if (Math.abs(BLUR_LEVELS[i] - blur) < Math.abs(BLUR_LEVELS[best] - blur)) best = i;
  }
  return best;
}
