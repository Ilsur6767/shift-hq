import { avatarIndex, spriteGrid, world } from './world.js';

// Leave time to read the parked taxi, the passenger, and the opening doorway.
export const arrivalTiming = Object.freeze({
  park: 2040,
  exit: 2540,
  stepOut: 3140,
  walk: 3500,
  doorStarts: 5150,
  doorOpen: 6170,
  inside: 6270,
  camera: 6200,
  fade: 7180,
  finish: 7650,
});
const clock = arrivalTiming;
const cues = [['park', clock.park], ['stepOut', clock.exit], ['glass', clock.doorStarts], ['inside', clock.inside]];
const defaultDoor = { x: 458, y: 242, width: 36, height: 54 };
const defaultCar = new URL('./pixels/arrival-car.png', import.meta.url);
const people = new URL('./pixels/limezu-people.png', import.meta.url);
const walkCycle = [1, 2, 3, 2];
const clamp = (number) => Math.min(1, Math.max(0, number));
const fraction = (time, start, end) => clamp((time - start) / (end - start));
const mix = (from, to, phase) => from + (to - from) * phase;
const ease = (phase) => phase * phase * (3 - 2 * phase);

function preload(url) {
  const image = new Image();
  image.src = url;
  const ready = image.decode().then(() => image.naturalWidth > 0).catch(() => false);
  return { image, ready };
}

function currentAvatar() {
  try { return avatarIndex(Number(localStorage.getItem('shift-avatar'))); } catch { return 0; }
}

function pointAt(from, to, phase) {
  return { x: Math.round(mix(from.x, to.x, phase)), y: Math.round(mix(from.y, to.y, phase)) };
}

function drawPortal(ctx, facade, door, open, floor, floorMix) {
  if (!open) return;
  const { x, y, width, height } = door;
  const seam = Math.floor(width / 2);
  const right = width - seam;
  const slideLeft = Math.round(seam * open);
  const slideRight = Math.round(right * open);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.clip();

  // The recess behind the glass is part of the exterior; the playable floor is the next shot.
  ctx.fillStyle = '#372f3e';
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = '#62454b';
  ctx.fillRect(x + 3, y + 4, width - 6, Math.max(2, Math.floor(height * .72)));
  ctx.fillStyle = '#8e615a';
  ctx.fillRect(x + 3, y + Math.floor(height * .72), width - 6, Math.ceil(height * .28));
  ctx.fillStyle = '#ba8b73';
  ctx.fillRect(x + 2, y + height - 3, width - 4, 2);
  ctx.fillStyle = '#e0b283';
  ctx.fillRect(x + Math.floor(width * .28), y + 5, Math.max(2, Math.floor(width * .44)), 2);
  if (floor && floorMix) {
    // See the actual map through the doorway as the camera gets closer.
    const cover = Math.max(width / floor.width, height / floor.height);
    const cropW = Math.round(width / cover);
    const cropH = Math.round(height / cover);
    ctx.globalAlpha = floorMix;
    ctx.drawImage(floor, Math.floor((floor.width - cropW) / 2), Math.floor((floor.height - cropH) / 2),
      cropW, cropH, x, y, width, height);
    ctx.globalAlpha = 1;
  }

  const scale = facade.width / world.width;
  ctx.drawImage(facade, x * scale, y * scale, seam * scale, height * scale, x - slideLeft, y, seam, height);
  ctx.drawImage(facade, (x + seam) * scale, y * scale, right * scale, height * scale,
    x + seam + slideRight, y, right, height);
  ctx.restore();
}

function drawCar(ctx, image, openCar, park, carScale, time, doorCenter) {
  const width = image.naturalWidth * carScale;
  const height = image.naturalHeight * carScale;
  const progress = fraction(time, 120, clock.park);
  const braking = 1 - (1 - progress) ** 2;
  const x = Math.round(mix(-width, park.x - width / 2, braking));
  const y = Math.round(park.y - height);

  ctx.fillStyle = '#11132175';
  ctx.fillRect(x + Math.floor(width * .07), park.y - 2, Math.floor(width * .9), 4);
  // The beam disappears once the car settles, leaving the lobby as the focal light.
  if (time < clock.exit) {
    const tail = Math.max(0, 1 - fraction(time, clock.park - 90, clock.exit));
    const light = Math.min(35, doorCenter - x - width + 20);
    if (light > 4) {
      ctx.globalAlpha = tail * .65;
      ctx.fillStyle = '#d7aa723f';
      for (let stripe = 0; stripe < 6; stripe++) ctx.fillRect(x + width - 2, park.y - 5 + stripe, light - Math.floor(stripe / 2), 1);
      ctx.globalAlpha = 1;
    }
  }
  const passengerDoorOpen = time >= clock.exit - 180 && time < clock.walk + 120
    && openCar?.complete && openCar.naturalWidth === image.naturalWidth && openCar.naturalHeight === image.naturalHeight;
  ctx.drawImage(passengerDoorOpen ? openCar : image, x, y, width, height);
  return width;
}

function drawVisitor(ctx, atlas, avatar, door, park, vehicleWidth, time, scale) {
  if (time < clock.exit || time >= clock.inside) return;
  const feet = door.y + door.height;
  const center = door.x + Math.floor(door.width / 2);
  // The chosen taxi's rear passenger opening is centered at source pixel x40 of 108.
  const seat = { x: park.x + Math.round(vehicleWidth * (40 / 108 - .5)), y: park.y - 14 };
  const curb = { x: seat.x + 6, y: park.y + 3 };
  const walkway = { x: center, y: Math.min(park.y + 3, world.height - 2) };
  const threshold = { x: center, y: feet - 7 };
  const across = Math.hypot(walkway.x - curb.x, walkway.y - curb.y);
  const up = Math.hypot(threshold.x - walkway.x, threshold.y - walkway.y);
  const turn = mix(clock.walk, clock.inside, across / ((across + up) || 1));
  let phase;
  let character;
  let direction;
  if (time < clock.stepOut) {
    phase = ease(fraction(time, clock.exit, clock.stepOut));
    character = pointAt(seat, curb, phase);
    direction = 0;
  } else if (time < clock.walk) {
    character = curb;
    direction = walkway.x >= curb.x ? 2 : 1;
  } else if (time < turn) {
    phase = fraction(time, clock.walk, turn);
    character = pointAt(curb, walkway, phase);
    direction = walkway.x >= curb.x ? 2 : 1;
  } else {
    phase = fraction(time, turn, clock.inside);
    character = pointAt(walkway, threshold, phase);
    direction = 3;
  }

  const { width, height, frames } = spriteGrid;
  const gait = time >= clock.stepOut && time < clock.walk
    ? 0
    : walkCycle[Math.floor((time - clock.exit) / 150) % walkCycle.length];
  const drawWidth = Math.round(width * scale);
  const drawHeight = Math.round(height * scale);
  const shadow = Math.round(6 * scale);
  ctx.save();
  ctx.globalAlpha = fraction(time, clock.exit, clock.exit + 180) * (1 - fraction(time, clock.inside - 190, clock.inside));
  ctx.fillStyle = '#1b172290';
  ctx.fillRect(character.x - shadow, character.y - 1, shadow * 2, 2);
  ctx.drawImage(atlas, (direction * frames + gait) * width, avatar * height, width, height,
    character.x - drawWidth / 2, character.y - drawHeight + 1, drawWidth, drawHeight);
  ctx.restore();
}

function drawFrame(ctx, facade, car, openCar, atlas, exitFrame, avatar, geometry, time, sceneTime, drawWindowOverlay) {
  const { width, height } = world;
  const { door, park, carScale, visitorScale } = geometry;
  const focusX = door.x + door.width / 2;
  const focusY = door.y + door.height * .63;
  const move = ease(fraction(time, clock.camera, clock.finish - 110));
  const zoom = 1 + move * 7;
  const pan = ease(fraction(time, clock.camera, clock.fade - 210));
  const halfWidth = width / (2 * zoom);
  const halfHeight = height / (2 * zoom);
  const centerX = Math.max(halfWidth, Math.min(width - halfWidth, mix(width / 2, focusX, pan)));
  const centerY = Math.max(halfHeight, Math.min(height - halfHeight, mix(height / 2, focusY, pan)));

  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.scale(zoom, zoom);
  ctx.translate(-centerX, -centerY);
  ctx.drawImage(facade, 0, 0, width, height);
  if (drawWindowOverlay) {
    ctx.save();
    try { drawWindowOverlay(ctx, sceneTime); } catch { /* Ambient details are optional. */ }
    ctx.restore();
  }
  drawPortal(ctx, facade, door, ease(fraction(time, clock.doorStarts, clock.doorOpen)),
    exitFrame, ease(fraction(time, clock.inside, clock.fade - 160)));
  const vehicleWidth = drawCar(ctx, car, openCar, park, carScale, time, focusX);
  drawVisitor(ctx, atlas, avatar, door, park, vehicleWidth, time, visitorScale);
  ctx.restore();

  const fade = ease(fraction(time, clock.fade, clock.finish));
  if (fade) {
    ctx.save();
    ctx.globalAlpha = fade;
    if (exitFrame) ctx.drawImage(exitFrame, 0, 0);
    else {
      ctx.fillStyle = '#13151e';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }
}

function captureExit(provider) {
  if (!provider) return null;
  try {
    const source = provider();
    if (source?.width !== world.width || source.height !== world.height || typeof source.getContext !== 'function') return null;
    const exitFrame = document.createElement('canvas');
    exitFrame.width = world.width;
    exitFrame.height = world.height;
    const ctx = exitFrame.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, 0, 0);
    return exitFrame;
  } catch {
    return null;
  }
}

export function createArrival({
  stage, canvas, facade, status, skipButton, navigate = (href) => location.assign(href),
  carUrl = defaultCar, openCarUrl, carScale = 1, door = defaultDoor, park, onPhase, getExitFrame, drawWindowOverlay,
}) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const car = motion.matches ? null : preload(carUrl);
  const openCar = !motion.matches && openCarUrl ? preload(openCarUrl).image : null;
  const cast = motion.matches ? null : preload(people);
  const parking = park ?? { x: Math.round(door.x + door.width / 2 - 92), y: door.y + door.height + 49 };
  const initialStatus = status?.textContent ?? '';
  let destination;
  let trigger;
  let running = false;
  let shot;
  let deadline;
  let raf;

  function reset() {
    running = false;
    destination = null;
    shot = null;
    cancelAnimationFrame(raf);
    clearTimeout(deadline);
    delete stage.dataset.arrival;
    canvas.hidden = true;
    if (skipButton) skipButton.hidden = true;
    if (status) status.textContent = initialStatus;
    if (trigger !== document.body && trigger?.isConnected) trigger.focus({ preventScroll: true });
    trigger = null;
  }

  function finish() {
    if (!running || !destination) return;
    running = false;
    cancelAnimationFrame(raf);
    clearTimeout(deadline);
    stage.dataset.arrival = 'done';
    if (skipButton) skipButton.hidden = true;
    if (status) status.textContent = 'Входим в офис…';
    navigate(destination);
  }

  function start(href) {
    let url;
    try { url = new URL(href, location.href); } catch { return false; }
    if (url.origin !== location.origin || url.pathname !== '/office') return false;
    if (destination) return true;
    running = true;
    trigger = document.activeElement;
    destination = url.pathname + url.search + url.hash;
    if (motion.matches || !car || !cast) {
      finish();
      return true;
    }

    stage.dataset.arrival = 'preparing';
    if (skipButton) {
      skipButton.hidden = false;
      skipButton.focus({ preventScroll: true });
    }
    if (status) status.textContent = 'Машина подъезжает…';
    deadline = setTimeout(finish, 1000);
    Promise.all([car.ready, cast.ready]).then(([carReady, castReady]) => {
      if (!running) return;
      if (!carReady || !castReady || motion.matches) return finish();
      const source = typeof facade === 'function' ? facade() : facade;
      if (!source) return finish();
      shot = document.createElement('canvas');
      shot.width = canvas.width = source.naturalWidth ?? source.width;
      shot.height = canvas.height = source.naturalHeight ?? source.height;
      const capture = shot.getContext('2d');
      const ctx = canvas.getContext('2d');
      if (!capture || !ctx) return finish();
      // Draw in scene coordinates without reducing the captured painting or the taxi first.
      ctx.scale(canvas.width / world.width, canvas.height / world.height);
      capture.imageSmoothingEnabled = ctx.imageSmoothingEnabled = false;
      capture.drawImage(source, 0, 0);
      const avatar = currentAvatar();
      const geometry = { door, park: parking, carScale, visitorScale: stage.clientWidth < 480 ? 1.25 : 1 };
      canvas.hidden = false;
      stage.dataset.arrival = 'active';
      clearTimeout(deadline);
      deadline = setTimeout(finish, clock.finish + 400);
      let firstFrame;
      let nextCue = 0;
      let exitFrame;
      function frame(time) {
        if (!running) return;
        firstFrame ??= time;
        const elapsed = Math.min(clock.finish, time - firstFrame);
        while (onPhase && running && nextCue < cues.length && elapsed >= cues[nextCue][1]) {
          const [phase] = cues[nextCue++];
          try { onPhase(phase); } catch { /* Optional cues must not interrupt the entry. */ }
        }
        if (!running) return;
        if (elapsed >= clock.inside && exitFrame === undefined) exitFrame = captureExit(getExitFrame);
        drawFrame(ctx, shot, car.image, openCar, cast.image, exitFrame, avatar, geometry, elapsed, time, drawWindowOverlay);
        if (elapsed >= clock.finish) finish();
        else raf = requestAnimationFrame(frame);
      }
      raf = requestAnimationFrame(frame);
    }).catch(finish);
    return true;
  }

  skipButton?.addEventListener('click', finish);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && running) {
      event.preventDefault();
      finish();
    }
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) reset(); });
  motion.addEventListener('change', () => { if (motion.matches) finish(); });
  start.skip = finish;
  Object.defineProperty(start, 'running', { get: () => running });
  return start;
}
