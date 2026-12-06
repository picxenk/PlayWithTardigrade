import { Application, Container, Graphics } from 'pixi.js';
import { Camera } from './camera/camera';
import { Tardigrade } from './creatures/tardigrade';
import { Input } from './input/input';
import { Tardigrade3D } from './render/tardigrade3d';
import { MicroscopeFilter } from './shaders/microscope';
import { Debris } from './world/debris';

const BACKGROUND = 0xb9c2c4;
/** World units per micrometre: the animal is about 190 units and 300 µm long. */
const UNITS_PER_MICRON = 0.62;
const FREE_PAN_SPEED = 320;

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
  world.addChild(tardigrade.container, tardigrade3d.container);
  app.stage.addChild(backdrop, debris.back, world, debris.front);

  const microscope = new MicroscopeFilter();
  microscope.resolution = app.renderer.resolution;
  app.stage.filters = [microscope];
  app.stage.filterArea = app.screen;

  const status = document.getElementById('status')!;
  const scaleBar = document.getElementById('scale-bar')!;

  let time = 0;
  let freeLook = false;
  let volumetric = true;
  const freeTarget = { x: 0, y: 0 };
  let wanderAngle = 0;
  let wanderRest = 0;

  app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS / 1000, 0.05);
    time += dt;
    const { width, height } = app.screen;

    if (input.justPressed('KeyV')) volumetric = !volumetric;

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

    tardigrade.update(dt, move, aim);

    const focusDir = (input.down('KeyE') ? 1 : 0) - (input.down('KeyQ') ? 1 : 0);
    const targetX = freeLook ? freeTarget.x : tardigrade.x + tardigrade.velocity.x * 0.4;
    const targetY = freeLook ? freeTarget.y : tardigrade.y + tardigrade.velocity.y * 0.4;
    camera.update(dt, targetX, targetY, input.wheel, focusDir);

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
    tardigrade.container.visible = !volumetric;
    tardigrade3d.visible = volumetric;
    if (volumetric) tardigrade3d.draw(tardigrade, blur);
    else tardigrade.draw(blur);

    microscope.time = time;
    // Higher magnification gathers less light.
    microscope.brightness = 1.07 - 0.04 * camera.zoom;

    status.textContent =
      `BF  ${(camera.zoom * 12.5).toFixed(0)}×   Z ${(camera.focus * 40).toFixed(1)} µm` + (volumetric ? '   3D' : '   2D') + (freeLook ? '   자유 관찰' : '');
    scaleBar.style.width = `${100 * UNITS_PER_MICRON * camera.zoom}px`;

    input.endFrame();
  });
}

start();
