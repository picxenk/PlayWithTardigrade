import { Application, BlurFilter, Container, Graphics } from 'pixi.js';
import { Camera } from './camera/camera';
import { R, Tardigrade } from './creatures/tardigrade';
import { Input } from './input/input';
import { Tardigrade3D } from './render/tardigrade3d';
import { MicroscopeFilter } from './shaders/microscope';
import { Debris } from './world/debris';
import { type Food, FoodField, GUT_ABSORB } from './world/food';
import { Moss } from './world/moss';

const BACKGROUND = 0xb9c2c4;
/** World units per micrometre: the animal is about 190 units and 300 µm long. */
const UNITS_PER_MICRON = 0.62;
const FREE_PAN_SPEED = 320;
/** Contents drained per second while feeding. */
const FEED_RATE = { algae: 0.3, rotifer: 0.11 };
/** Gut fill gained from a whole prey item. */
const FEED_YIELD = { algae: 0.35, rotifer: 0.7 };

async function start(): Promise<void> {
  const app = new Application();
  await app.init({
    resizeTo: window,
    background: BACKGROUND,
    antialias: true,
    preference: 'webgl',
    resolution: Math.min(window.devicePixelRatio, 2),
    autoDensity: true,
  });
  document.body.prepend(app.canvas);

  const input = new Input();
  const camera = new Camera();
  const debris = new Debris();
  const tardigrade = new Tardigrade(0, 0);

  const backdrop = new Graphics();
  const world = new Container();
  const tardigrade3d = new Tardigrade3D(BACKGROUND);
  const moss = new Moss();
  const food = new FoodField(0, 0);
  const scene = new Container();
  const sceneBlur = new BlurFilter({ strength: 0, quality: 3 });
  scene.addChild(moss.container, food.container);
  world.addChild(scene, tardigrade.container, tardigrade3d.container);
  app.stage.addChild(backdrop, debris.back, world, debris.front);

  if (import.meta.env.DEV) Object.assign(window, { game: { tardigrade, food, moss, camera } });

  const microscope = new MicroscopeFilter();
  microscope.resolution = app.renderer.resolution;
  app.stage.filters = [microscope];
  app.stage.filterArea = app.screen;

  const status = document.getElementById('status')!;
  const scaleBar = document.getElementById('scale-bar')!;

  let time = 0;
  let freeLook = false;
  let volumetric = true;
  let gripping = true;
  let autoCloseUp = true;
  let prey: Food | null = null;
  /** Prey position and heading in the mouth's frame, captured when the stylets go in. */
  const hold = { along: 0, across: 0, angle: 0 };
  const freeTarget = { x: 0, y: 0 };
  let wanderAngle = 0;
  let wanderRest = 0;

  app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS / 1000, 0.05);
    time += dt;
    const { width, height } = app.screen;

    if (input.justPressed('KeyV')) volumetric = !volumetric;
    if (input.justPressed('KeyC')) autoCloseUp = !autoCloseUp;

    if (input.justPressed('Tab')) {
      freeLook = !freeLook;
      freeTarget.x = camera.x;
      freeTarget.y = camera.y;
    }

    const axis = input.moveAxis();
    let move = axis;
    let aim: { x: number; y: number } | null = {
      x: camera.x + (input.mouseX - width / 2) / camera.zoom,
      y: camera.y + (input.mouseY - height / 2) / camera.zoom,
    };

    if (freeLook) {
      freeTarget.x += (axis.x * FREE_PAN_SPEED * dt) / camera.zoom;
      freeTarget.y += (axis.y * FREE_PAN_SPEED * dt) / camera.zoom;
      // Left alone, the animal ambles about and pauses now and then.
      wanderRest -= dt;
      if (wanderRest < -6) wanderRest = 1 + Math.random() * 3;
      wanderAngle += (Math.random() - 0.5) * 1.6 * dt;
      move = wanderRest > 0 ? { x: 0, y: 0 } : { x: Math.cos(wanderAngle) * 0.7, y: Math.sin(wanderAngle) * 0.7 };
      aim = null;
    }

    moss.update(tardigrade.x, tardigrade.y);
    if (input.justPressed('Space') && !freeLook) {
      const hit = moss.nearest(tardigrade.x, tardigrade.y);
      gripping = !gripping && !!hit && hit.dist < R * 3.2;
    }
    const stab = input.mouseDown && !freeLook;

    tardigrade.update(dt, move, aim, { ground: moss, gripping, stab, thrust: prey ? 0.25 : 1 });
    gripping = tardigrade.gripping;

    const mouth = tardigrade.mouth;
    const release = () => {
      if (!prey) return;
      prey.held = false;
      if (prey.content <= 0.02) {
        prey.content = 0;
        prey.dead = 0;
      }
      prey = null;
    };
    if (prey && (!stab || prey.content <= 0)) release();
    if (!prey && stab && tardigrade.stylet > 0.6) {
      const hit = food.touching(mouth.tipX, mouth.tipY, 6);
      if (hit) {
        prey = hit;
        prey.held = true;
        prey.vx = prey.vy = 0;
        const dx = prey.x - mouth.tipX;
        const dy = prey.y - mouth.tipY;
        hold.along = dx * mouth.tx + dy * mouth.ty;
        hold.across = -dx * mouth.ty + dy * mouth.tx;
        hold.angle = prey.angle - Math.atan2(mouth.ty, mouth.tx);
      }
    }
    if (prey) {
      const drain = Math.min(prey.content, FEED_RATE[prey.kind] * dt);
      prey.content -= drain;
      tardigrade.feed(GUT_ABSORB[prey.kind], drain * FEED_YIELD[prey.kind]);
      // Skewered prey moves with the head, sagging slightly onto the tip as it empties.
      hold.along += (Math.max(hold.along * 0.6, 0) - hold.along) * 0.2 * dt;
      prey.x = mouth.tipX + mouth.tx * hold.along - mouth.ty * hold.across;
      prey.y = mouth.tipY + mouth.ty * hold.along + mouth.tx * hold.across;
      prey.angle = hold.angle + Math.atan2(mouth.ty, mouth.tx);
    }

    food.update(dt, { x: tardigrade.x, y: tardigrade.y }, { x: mouth.x, y: mouth.y }, (x, y) => moss.nearest(x, y)?.dist ?? Infinity);
    food.draw();

    const focusDir = (input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0);
    let targetX = freeLook ? freeTarget.x : tardigrade.x + tardigrade.velocity.x * 0.4;
    let targetY = freeLook ? freeTarget.y : tardigrade.y + tardigrade.velocity.y * 0.4;
    const feeding = !!prey && autoCloseUp && !freeLook;
    if (feeding) {
      // Frame the bite.
      targetX += (mouth.tipX - targetX) * 0.6;
      targetY += (mouth.tipY - targetY) * 0.6;
    }
    camera.update(dt, targetX, targetY, input.wheel, focusDir, feeding ? 1 : 0);

    const jitter = camera.jitter;
    const focus = camera.effectiveFocus;
    world.scale.set(camera.zoom);
    world.position.set(width / 2 - camera.x * camera.zoom + jitter.x, height / 2 - camera.y * camera.zoom + jitter.y);

    backdrop.clear().rect(0, 0, width, height).fill(BACKGROUND);
    debris.update(dt, {
      camX: camera.x,
      camY: camera.y,
      zoom: camera.zoom,
      focus,
      width,
      height,
      jitterX: jitter.x,
      jitterY: jitter.y,
    });
    const blur = Math.max(0, Math.abs(focus) - 0.03) * (8 + camera.zoom * 8);
    sceneBlur.strength = blur;
    scene.filters = blur > 0.5 ? [sceneBlur] : null;
    tardigrade.container.visible = !volumetric;
    tardigrade3d.visible = volumetric;
    if (volumetric) tardigrade3d.draw(tardigrade, blur);
    else tardigrade.draw(blur);

    microscope.time = time;
    // Higher magnification gathers less light.
    microscope.brightness = 1.07 - 0.04 * camera.zoom;

    status.textContent =
      `BF  ${(camera.zoom * 12.5).toFixed(0)}×   Z ${(camera.focus * 40).toFixed(1)} µm` + (volumetric ? '   3D' : '   2D') +
      (gripping ? '   붙잡음' : '   떠 있음') +
      (prey ? '   먹는 중' : '') +
      (freeLook ? '   자유 관찰' : '');
    scaleBar.style.width = `${100 * UNITS_PER_MICRON * camera.zoom}px`;

    input.endFrame();
  });
}

start();
