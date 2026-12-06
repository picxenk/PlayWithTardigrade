import { BlurFilter, Container, Graphics, Mesh, MeshGeometry, Shader, UniformGroup } from 'pixi.js';
import { R, type Tardigrade } from '../creatures/tardigrade';

/**
 * Volumetric brightfield rendering of the tardigrade.
 *
 * The body is a signed distance field (round cones along the spine, stubby legs, a mouth ring).
 * Each pixel casts a ray straight through the slide, accumulating tissue thickness and the
 * absorption of the organs inside. The result is composited as transmitted light over the
 * backdrop, with refraction darkening at the cuticle and a bright diffraction halo outside it.
 */

const SPINE_N = 13;
const CELL_N = 48;
const MARGIN = R * 1.3;
const LEG_Z = R * 0.5;

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vWorld;

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vWorld = aPosition;
}
`;

const fragment = /* glsl */ `
precision highp float;

in vec2 vWorld;
out vec4 finalColor;

uniform vec4 uSpine[${SPINE_N}];
uniform vec4 uLegs[16];
uniform vec4 uCells[${CELL_N}];
uniform vec4 uNose;
uniform vec4 uBulb;
uniform vec4 uEye;
uniform vec4 uStylets[5];
uniform vec3 uBg;
uniform vec4 uGut;
uniform vec4 uFlow;
uniform float uDepth;
uniform float uTime;

const int STEPS = 26;

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// Inigo Quilez's round cone.
float sdRoundCone(vec3 p, vec3 a, vec3 b, float r1, float r2) {
  vec3 ba = b - a;
  float l2 = max(dot(ba, ba), 1e-4);
  float rr = r1 - r2;
  float a2 = l2 - rr * rr;
  float il2 = 1.0 / l2;
  vec3 pa = p - a;
  float y = dot(pa, ba);
  float z = y - l2;
  vec3 xv = pa * l2 - ba * y;
  float x2 = dot(xv, xv);
  float y2 = y * y * l2;
  float z2 = z * z * l2;
  float k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) return sqrt(x2 + z2) * il2 - r2;
  if (sign(y) * a2 * y2 < k) return sqrt(x2 + y2) * il2 - r1;
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

float sdf(vec3 p) {
  float d = 1e5;
  for (int i = 0; i < ${SPINE_N - 1}; i++) {
    vec4 a = uSpine[i];
    vec4 b = uSpine[i + 1];
    d = min(d, sdRoundCone(p, vec3(a.xy, 0.0), vec3(b.xy, 0.0), a.z, b.z));
  }
  for (int i = 0; i < 8; i++) {
    vec4 h = uLegs[i * 2];
    vec4 f = uLegs[i * 2 + 1];
    d = smin(d, sdRoundCone(p, h.xyz, f.xyz, h.w, f.w), 5.0);
  }

  // Mouth: a short tube ending in a thick lip, open in the middle.
  // Tilted toward the objective so the lip reads as a ring, as in the footage.
  vec3 axis = normalize(vec3(uNose.zw, 0.75));
  vec3 q = p - vec3(uNose.xy, 0.0);
  float along = dot(q, axis);
  vec3 perp = q - axis * along;
  float pr = length(perp);
  float lip = length(vec2(pr - 7.5, along - 4.5)) - 2.8;
  d = smin(d, lip, 2.5);
  float hole = max(pr - 4.6, -(along + 7.0));
  d = max(d, -hole);

  // Fine cuticle wrinkles.
  d += 0.45 * sin(p.x * 0.55 + p.z * 0.3) * sin(p.y * 0.5 - p.z * 0.4) * sin(p.z * 0.6 + p.x * 0.2);
  return d;
}

vec3 grad(vec3 p) {
  const vec2 e = vec2(0.6, -0.6);
  return normalize(
    e.xyy * sdf(p + e.xyy) + e.yyx * sdf(p + e.yyx) + e.yxy * sdf(p + e.yxy) + e.xxx * sdf(p + e.xxx)
  );
}

float chord(float d, float r) {
  return 2.0 * sqrt(max(r * r - d * d, 0.0));
}

float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0.0, 1.0);
  return length(pa - ba * h);
}

void main(void) {
  vec2 p = vWorld;

  // Cheap reject: legs sit at most LEG_Z off the mid-plane.
  float d0 = sdf(vec3(p, 0.0));
  if (d0 > ${(LEG_Z + 14).toFixed(1)}) discard;

  float zTop = uDepth;
  float dz = (2.0 * uDepth) / float(STEPS);
  float thickness = 0.0;
  float minD = 1e5;
  bool hit = false;
  vec3 entry = vec3(0.0);
  float prevD = 1e5;
  for (int i = 0; i < STEPS; i++) {
    float z = zTop - (float(i) + 0.5) * dz;
    float d = sdf(vec3(p, z));
    minD = min(minD, d);
    thickness += clamp(0.5 - d / dz, 0.0, 1.0) * dz;
    if (!hit && d < 0.0) {
      hit = true;
      float t = prevD < 1e4 ? prevD / max(prevD - d, 1e-3) : 0.0;
      entry = vec3(p, z + dz * (1.0 - t));
    }
    prevD = d;
  }

  float cover = smoothstep(0.0, 4.0, thickness);
  vec3 absorb = vec3(0.0050, 0.0058, 0.0080) * thickness;

  // Organs, projected through the body.
  vec3 organs = vec3(0.0);
  for (int i = 0; i < ${CELL_N}; i++) {
    vec4 c = uCells[i];
    float d = length(p - c.xy);
    if (d > c.z * 1.3) continue;
    if (c.w < 0.5) {
      // Storage cell: pale cytoplasm, dark membrane, orange-brown lipid core.
      organs += vec3(0.008, 0.011, 0.02) * chord(d, c.z);
      float ring = exp(-pow((d - c.z * 0.92) / (c.z * 0.13), 2.0));
      organs += vec3(0.16, 0.2, 0.24) * ring;
      organs += vec3(0.03, 0.08, 0.15) * chord(d, c.z * 0.55);
    } else {
      organs += vec3(0.04, 0.09, 0.15) * chord(d, c.z);
    }
  }

  // Gut along the trunk axis.
  float gutD = 1e5;
  for (int i = 4; i < ${SPINE_N - 2}; i++) gutD = min(gutD, segDist(p, uSpine[i].xy, uSpine[i + 1].xy));
  organs += vec3(0.004, 0.0035, 0.009) * chord(gutD, R_GUT);
  organs += uGut.rgb * chord(gutD, R_GUT * uGut.w);

  // Prey contents pulsing up the buccal tube and into the gut.
  if (uFlow.w > 0.01) {
    float offset = 0.0;
    for (int k = 0; k < 2; k++) {
      vec2 a = k == 0 ? uStylets[0].xy : uStylets[0].zw;
      vec2 ba = (k == 0 ? uStylets[0].zw : uSpine[4].xy) - a;
      float len = length(ba);
      float h = clamp(dot(p - a, ba) / (len * len), 0.0, 1.0);
      float d = length(p - a - ba * h);
      float pulse = 0.5 + 0.5 * sin((offset + h * len) * 0.45 - uTime * 16.0);
      organs += uFlow.rgb * 9.0 * exp(-d * d / (k == 0 ? 3.0 : 10.0)) * pulse * uFlow.w;
      offset += len;
    }
  }

  // Pharyngeal bulb, buccal tube, stylets, eye spot.
  float bd = length(p - uBulb.xy);
  organs += vec3(0.012, 0.015, 0.022) * chord(bd, uBulb.z);
  organs += vec3(0.35) * exp(-pow((bd - uBulb.z * 0.9) / 1.2, 2.0));
  organs += vec3(0.25) * exp(-pow(bd / (uBulb.z * 0.35), 2.0));
  for (int i = 0; i < 5; i++) {
    float sd = segDist(p, uStylets[i].xy, uStylets[i].zw);
    organs += vec3(0.22, 0.25, 0.28) * exp(-sd * sd / 0.6) * (i == 0 ? 0.5 : 1.0);
  }
  float ed = length(p - uEye.xy);
  organs += vec3(1.6) * exp(-ed * ed / (uEye.z * uEye.z));

  absorb += organs * cover;
  vec3 T = exp(-absorb);

  vec3 irid = vec3(0.0);
  if (hit) {
    vec3 n = grad(entry);
    float rim = pow(1.0 - abs(n.z), 2.4);
    // Light escaping the objective at steep cuticle slopes darkens the outline.
    T *= mix(1.0, 0.3, rim * cover);
    // Oblique condenser light gives the shaded relief.
    T *= 1.0 + 0.32 * dot(n.xy, normalize(vec2(-0.55, -0.83))) * (1.0 - rim * 0.6);
    float phase = thickness * 0.05 + n.x * 0.8 + n.y * 0.5 + uTime * 0.05;
    vec3 film = 0.5 + 0.5 * cos(6.2832 * (phase + vec3(0.0, 0.33, 0.67)));
    irid = (film - 0.5) * uBg * 0.09 * smoothstep(0.15, 0.6, rim) * cover;
  }
  // Thick tissue scatters a little light out of the cone even where it is clear.
  T *= mix(1.0, 0.9, smoothstep(5.0, 40.0, thickness));
  T = mix(vec3(1.0), T, cover);

  float halo = exp(-pow(max(minD, 0.0) / 3.0, 2.0)) * (1.0 - cover) * 0.1;

  float Ts = min(T.r, min(T.g, T.b));
  vec3 color = uBg * (T - Ts) + irid + vec3(halo);
  finalColor = vec4(max(color, 0.0), 1.0 - Ts);
}
`.replace(/R_GUT/g, (R * 0.42).toFixed(2));

interface Cell {
  u: number;
  w: number;
  r: number;
  big: boolean;
  phase: number;
}

export class Tardigrade3D {
  readonly container = new Container();
  private mesh: Mesh<MeshGeometry, Shader>;
  private claws = new Graphics();
  private uniforms: UniformGroup;
  private cells: Cell[] = [];
  private defocus = new BlurFilter({ strength: 0, quality: 3 });

  constructor(background: number) {
    const geometry = new MeshGeometry({
      positions: new Float32Array(8),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    this.uniforms = new UniformGroup({
      uSpine: { value: new Float32Array(SPINE_N * 4), type: 'vec4<f32>', size: SPINE_N },
      uLegs: { value: new Float32Array(16 * 4), type: 'vec4<f32>', size: 16 },
      uCells: { value: new Float32Array(CELL_N * 4), type: 'vec4<f32>', size: CELL_N },
      uNose: { value: new Float32Array(4), type: 'vec4<f32>' },
      uBulb: { value: new Float32Array(4), type: 'vec4<f32>' },
      uEye: { value: new Float32Array(4), type: 'vec4<f32>' },
      uStylets: { value: new Float32Array(20), type: 'vec4<f32>', size: 5 },
      uBg: {
        value: new Float32Array([((background >> 16) & 255) / 255, ((background >> 8) & 255) / 255, (background & 255) / 255]),
        type: 'vec3<f32>',
      },
      uGut: { value: new Float32Array([0, 0, 0, 1]), type: 'vec4<f32>' },
      uFlow: { value: new Float32Array(4), type: 'vec4<f32>' },
      uDepth: { value: R * 1.25, type: 'f32' },
      uTime: { value: 0, type: 'f32' },
    });
    const shader = Shader.from({ gl: { vertex, fragment }, resources: { tg: this.uniforms } });
    this.mesh = new Mesh({ geometry, shader });
    this.claws.blendMode = 'multiply';
    // Behind the body, so claws only show where they poke out past the feet.
    this.container.addChild(this.claws, this.mesh);

    for (let i = 0; i < 18; i++) {
      this.cells.push({ u: 1.4 + Math.random() * 3.9, w: (Math.random() * 2 - 1) * 0.62, r: 5 + Math.random() * 3.5, big: true, phase: Math.random() * 10 });
    }
    for (let i = 0; i < CELL_N - 18; i++) {
      this.cells.push({ u: 1 + Math.random() * 4.5, w: (Math.random() * 2 - 1) * 0.7, r: 0.9 + Math.random() * 1.5, big: false, phase: Math.random() * 10 });
    }
  }

  set visible(v: boolean) {
    this.container.visible = v;
  }

  draw(t: Tardigrade, blur: number): void {
    if (blur > 0.5) {
      this.defocus.strength = blur;
      this.container.filters = [this.defocus];
      this.claws.blendMode = 'normal';
      this.container.alpha = 1 / (1 + blur * 0.04);
    } else {
      this.container.filters = null;
      this.claws.blendMode = 'multiply';
      this.container.alpha = 1;
    }

    const u = this.uniforms.uniforms;
    const sf = t.speedFrac;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const grow = (x: number, y: number) => {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    };

    const spine = u.uSpine as Float32Array;
    for (let i = 0; i < SPINE_N; i++) {
      const s = t.sample(i * 0.5, sf);
      // Integer u are segment centres, half-integers are the folds between them.
      const bump = 0.5 + 0.5 * Math.cos(i * 0.5 * Math.PI * 2);
      spine.set([s.x, s.y, s.r * (0.9 + 0.17 * bump), 0], i * 4);
      grow(s.x, s.y);
    }

    const legs = u.uLegs as Float32Array;
    const claws = this.claws.clear();
    t.legs.forEach((leg, i) => {
      const { hip } = t.legHome(leg);
      const z = leg.far ? -LEG_Z : LEG_Z;
      legs.set([hip.x, hip.y, z * 0.8, 9.5, leg.foot.x, leg.foot.y, z * 1.1, 5.2], i * 8);
      grow(leg.foot.x, leg.foot.y);
      this.drawClaws(claws, hip, leg.foot, leg.far ? 0.5 : 0.85);
    });

    const nose = t.sample(0, sf);
    (u.uNose as Float32Array).set([nose.x, nose.y, nose.tx, nose.ty]);
    grow(nose.x + nose.tx * 8, nose.y + nose.ty * 8);

    const back = -t.side;
    const bulb = t.sample(1.25, sf);
    (u.uBulb as Float32Array).set([bulb.x, bulb.y, R * 0.3, 0]);
    const eye = t.sample(0.8, sf);
    (u.uEye as Float32Array).set([eye.x + eye.nx * back * eye.r * 0.5, eye.y + eye.ny * back * eye.r * 0.5, 1.8, 0]);

    const stylets = u.uStylets as Float32Array;
    const tip = { x: nose.x + nose.tx * 2, y: nose.y + nose.ty * 2 };
    stylets.set([nose.x, nose.y, bulb.x, bulb.y], 0);
    [-1, 1].forEach((s, k) => {
      const mid = { x: (nose.x + bulb.x) / 2 + bulb.nx * s * 5, y: (nose.y + bulb.y) / 2 + bulb.ny * s * 5 };
      const end = { x: bulb.x + bulb.nx * s * 7, y: bulb.y + bulb.ny * s * 7 };
      stylets.set([tip.x, tip.y, mid.x, mid.y], 4 + k * 8);
      stylets.set([mid.x, mid.y, end.x, end.y], 8 + k * 8);
    });

    const cells = u.uCells as Float32Array;
    this.cells.forEach((c, i) => {
      const wob = 0.05 * Math.sin(t.time * 1.1 + c.phase) + 0.06 * sf * Math.sin(t.time * 5 + c.phase);
      const s = t.sample(Math.max(0, Math.min(6, c.u + wob)), sf);
      const w = c.w + 0.04 * Math.sin(t.time * 0.8 + c.phase * 2);
      cells.set([s.x + s.nx * w * s.r, s.y + s.ny * w * s.r, c.r, c.big ? 0 : 1], i * 4);
    });

    const gut = t.gut;
    const k = Math.min(gut.amount, 1.6) * 0.6;
    (u.uGut as Float32Array).set([gut.absorb[0] * k, gut.absorb[1] * k, gut.absorb[2] * k, 1 + 0.3 * Math.min(1, gut.amount)]);
    (u.uFlow as Float32Array).set([...t.flowAbsorb, t.flow]);

    if (t.stylet > 0.05) {
      // The stylets slide out through the mouth as a pair of fine needles.
      const m = t.mouth;
      for (const k2 of [-1, 1]) {
        claws
          .moveTo(m.x - m.ty * k2 * 0.8, m.y + m.tx * k2 * 0.8)
          .lineTo(m.tipX + -m.ty * k2 * 0.3, m.tipY + m.tx * k2 * 0.3)
          .stroke({ color: 0x241c14, width: 1.1, alpha: 0.85 });
      }
      grow(m.tipX, m.tipY);
    }

    u.uTime = t.time;
    this.uniforms.update();

    minX -= MARGIN;
    minY -= MARGIN;
    maxX += MARGIN;
    maxY += MARGIN;
    const pos = this.mesh.geometry.getBuffer('aPosition');
    (pos.data as Float32Array).set([minX, minY, maxX, minY, maxX, maxY, minX, maxY]);
    pos.update();
  }

  private drawClaws(g: Graphics, hip: { x: number; y: number }, foot: { x: number; y: number }, strength: number): void {
    const angle = Math.atan2(foot.y - hip.y, foot.x - hip.x);
    for (const spread of [-0.75, -0.25, 0.25, 0.75]) {
      const a = angle + spread;
      const bx = foot.x + Math.cos(angle) * 4.5;
      const by = foot.y + Math.sin(angle) * 4.5;
      g.moveTo(bx, by)
        .quadraticCurveTo(bx + Math.cos(a) * 4, by + Math.sin(a) * 4, bx + Math.cos(a + spread * 0.8) * 8, by + Math.sin(a + spread * 0.8) * 8)
        .stroke({ color: 0x2a2018, width: 1, alpha: 0.75 * strength });
    }
  }
}
