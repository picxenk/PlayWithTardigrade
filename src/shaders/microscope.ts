import { Filter, GlProgram } from 'pixi.js';

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

void main(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}
`;

const fragment = /* glsl */ `
precision highp float;

in vec2 vTextureCoord;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform float uTime;
uniform float uBrightness;
uniform float uAberration;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 soft(vec2 tc) {
  vec2 px = uInputSize.zw * 1.3;
  vec3 c = texture(uTexture, tc).rgb;
  vec3 n = texture(uTexture, tc + vec2(px.x, px.y)).rgb
         + texture(uTexture, tc + vec2(-px.x, px.y)).rgb
         + texture(uTexture, tc + vec2(px.x, -px.y)).rgb
         + texture(uTexture, tc + vec2(-px.x, -px.y)).rgb;
  return mix(c, n * 0.25, 0.45);
}

void main(void) {
  vec2 maxCoord = uOutputFrame.zw * uInputSize.zw;
  vec2 uv = vTextureCoord / maxCoord;
  vec2 c = uv - 0.5;
  float aspect = uOutputFrame.z / uOutputFrame.w;
  float r2 = dot(vec2(c.x * aspect, c.y), vec2(c.x * aspect, c.y));

  // Lateral chromatic aberration grows toward the edge of the field.
  vec2 off = c * (0.25 + r2) * uAberration;
  vec3 col;
  col.r = soft((uv + off) * maxCoord).r;
  col.g = soft(vTextureCoord).g;
  col.b = soft((uv - off) * maxCoord).b;

  // Uneven Köhler illumination and vignette.
  col *= 1.0 + 0.035 * sin(uv.x * 3.0 + 1.0) + 0.025 * cos(uv.y * 2.5 + 0.4);
  col *= mix(1.0, 0.5, smoothstep(0.08, 1.1, r2));

  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma), 0.14);

  float grain = hash(gl_FragCoord.xy + fract(uTime) * 311.0) - 0.5;
  col += grain * 0.045;

  finalColor = vec4(col * uBrightness, 1.0);
}
`;

export class MicroscopeFilter extends Filter {
  constructor() {
    super({
      glProgram: GlProgram.from({ vertex, fragment }),
      resources: {
        microUniforms: {
          uTime: { value: 0, type: 'f32' },
          uBrightness: { value: 1, type: 'f32' },
          uAberration: { value: 0.006, type: 'f32' },
        },
      },
    });
  }

  set time(v: number) {
    this.resources.microUniforms.uniforms.uTime = v;
  }

  set brightness(v: number) {
    this.resources.microUniforms.uniforms.uBrightness = v;
  }
}
