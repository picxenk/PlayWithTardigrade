export const ZOOM_MIN = 0.9;
export const ZOOM_MAX = 4;
/** Magnification the camera eases to while the animal feeds. */
const CLOSE_UP_ZOOM = 3.3;

export class Camera {
  x = 0;
  y = 0;
  zoom = 2;
  zoomTarget = 2;
  focus = 0;
  focusTarget = 0;
  /** Automatic close-up blend, 0..1. */
  private close = 0;
  private time = 0;

  update(dt: number, targetX: number, targetY: number, wheel: number, focusDir: number, closeUp = 0): void {
    this.time += dt;

    const follow = 1 - Math.exp(-2.5 * dt);
    this.x += (targetX - this.x) * follow;
    this.y += (targetY - this.y) * follow;

    this.zoomTarget = clamp(this.zoomTarget * Math.exp(-wheel * 0.0015), ZOOM_MIN, ZOOM_MAX);
    // Slow in, slower out, like a camera operator reacting to the action.
    this.close += (closeUp - this.close) * (1 - Math.exp(-(closeUp > this.close ? 0.9 : 0.5) * dt));
    const target = this.zoomTarget + (Math.max(this.zoomTarget, CLOSE_UP_ZOOM) - this.zoomTarget) * this.close;
    this.zoom += (target - this.zoom) * (1 - Math.exp(-6 * dt));

    this.focusTarget = clamp(this.focusTarget + focusDir * 0.5 * dt, -1, 1);
    this.focus += (this.focusTarget - this.focus) * (1 - Math.exp(-8 * dt));
  }

  /** Focus plane including the slow drift of a hand-held focus knob. */
  get effectiveFocus(): number {
    return this.focus + 0.012 * Math.sin(this.time * 0.7) + 0.006 * Math.sin(this.time * 1.9);
  }

  /** Small stage vibration, in screen pixels. */
  get jitter(): { x: number; y: number } {
    const t = this.time;
    return {
      x: 0.5 * Math.sin(t * 7.3) + 0.3 * Math.sin(t * 13.1),
      y: 0.5 * Math.cos(t * 6.1) + 0.3 * Math.sin(t * 11.7),
    };
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
