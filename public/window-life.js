import { artReady, drawChair, drawPersonSprite } from './art.js';
import { world } from './world.js';

const deskSeat = { x: 513, y: 132, direction: 2 };
const steps = [1, 2, 3, 2];
const mug = { x: 441, y: 176, width: 5, sampleX: 448, rows: [[1, 4], [0, 5], [0, 5], [1, 4]] };
const mugFrames = [null, [441, 175], [441, 172], [440, 169], [440, 169], [441, 172], [441, 175], null];
const idleFrameAt = (time) => Math.floor(time / 220) % 6;
const paintedWindows = new WeakMap();
let spritesReady = false;
artReady.then(() => { spritesReady = true; });

const rooms = [
  { x: 485, y: 96, width: 70, height: 39, draw: atComputer, pose: (time) => ({ idleFrame: idleFrameAt(time) }),
    shadow: [33, 25, 53], light: [185, 135, 125], chroma: .48, reflection: 614,
    lamp: { x: 510, y: 101, radius: 25, tint: [17, 9, 2] } },
  { x: 398, y: 150, width: 69, height: 38, draw: acrossRoom, pose: meetingPose, mug,
    shadow: [57, 29, 33], light: [226, 153, 95], chroma: .54,
    lamp: { x: 434, y: 162, radius: 28, tint: [22, 13, 6] } },
  { x: 342, y: 263, width: 44, height: 51, draw: onCouch, pose: (time) => ({ idleFrame: idleFrameAt(time + 460) }),
    shadow: [52, 28, 36], light: [222, 157, 113], chroma: .55, reflection: 638,
    lamp: { x: 356, y: 286, radius: 28, tint: [24, 14, 6] } },
];

export const livingFacadeWindows = rooms.map(({ x, y, width, height }) => ({ x, y, width, height }));

function atComputer(ctx, { idleFrame }) {
  drawChair(ctx, deskSeat);
  drawPersonSprite(ctx, { ...deskSeat, avatar: 1, chair: true, fullFrame: true }, idleFrame);
}

const approachTime = 1850;
const mugFrameTime = 200;
const returnStart = approachTime + mugFrameTime * mugFrames.length;
export const meetingCycle = returnStart + approachTime + 740;

function meetingPose(time) {
  const cycle = time % meetingCycle;
  if (cycle >= approachTime && cycle < returnStart) {
    const hold = cycle - approachTime;
    return { x: 437, y: 183, avatar: 2, direction: 2, idleFrame: idleFrameAt(hold),
      cup: mugFrames[Math.floor(hold / mugFrameTime)] };
  }
  const returning = cycle >= returnStart;
  const leg = returning ? cycle - returnStart : cycle;
  const moving = leg < approachTime;
  const travelled = Math.min(1, leg / approachTime);
  const distance = returning ? 1 - travelled : travelled;
  return {
    x: Math.round(414 + 23 * distance), y: 183, avatar: 2,
    direction: moving ? (returning ? 1 : 2) : 0,
    gait: moving ? steps[Math.floor(leg / 142) % steps.length] : 0,
    idleFrame: moving ? undefined : idleFrameAt(leg),
  };
}

function acrossRoom(ctx, pose) {
  const { x, y } = pose;
  ctx.fillStyle = '#69381f42';
  ctx.fillRect(x - 4, y - 1, 8, 1);
  ctx.fillRect(x - 3, y, 6, 1);
  drawPersonSprite(ctx, pose);
  if (pose.cup) {
    const [cupX, cupY] = pose.cup;
    const shoulderY = y - 10;
    const wristY = cupY + 3;
    ctx.fillStyle = '#954b6a';
    ctx.fillRect(x + 4, Math.min(shoulderY, wristY), 2, Math.abs(wristY - shoulderY) + 1);
    ctx.fillStyle = '#efb48a';
    ctx.fillRect(x + 5, wristY, 2, 1);
  }
}

function onCouch(ctx, { idleFrame }) {
  drawPersonSprite(ctx, { x: 363, y: 310, direction: 1, avatar: 0, chair: true, relaxed: true, fullFrame: true }, idleFrame);
}

function prepareCup(facade, mug) {
  const scale = (facade.naturalWidth ?? facade.width) / world.width;
  const image = document.createElement('canvas');
  image.width = mug.width * scale;
  image.height = mug.rows.length * scale;
  const emptyTable = document.createElement('canvas');
  emptyTable.width = image.width;
  emptyTable.height = image.height;
  const item = image.getContext('2d');
  const table = emptyTable.getContext('2d');
  // Lift the mug and fill its old position using pixels from the same painted tabletop.
  mug.rows.forEach(([start, end], row) => {
    const sourceY = (mug.y + row) * scale;
    const strip = (end - start) * scale;
    const x = start * scale;
    const y = row * scale;
    item.drawImage(facade, mug.x * scale + x, sourceY, strip, scale, x, y, strip, scale);
    table.drawImage(facade, mug.sampleX * scale, sourceY, strip, scale, x, y, strip, scale);
  });
  return { image, emptyTable };
}

function prepareWindow(facade, room) {
  const { width, height, mug } = room;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  const cup = mug ? prepareCup(facade, mug) : null;
  return { room, canvas, ctx, cup, frames: new Map(), current: null };
}

function paintWindow({ room, ctx }, pose) {
  const { x, y, width, height, shadow, light, chroma, reflection, lamp } = room;
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(-x, -y);
  room.draw(ctx, pose);
  ctx.restore();

  const sprite = ctx.getImageData(0, 0, width, height).data;
  const frame = ctx.createImageData(width, height);
  const pixels = frame.data;
  // Tint the native sprites on a transparent layer over the higher-resolution room painting.
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const coverage = sprite[offset + 3] / 255;
    if (!coverage) continue;
    const luma = .2126 * sprite[offset] + .7152 * sprite[offset + 1] + .0722 * sprite[offset + 2];
    const value = Math.max(0, Math.min(1, (luma - 33) / 210));
    const index = offset / 4;
    const worldX = x + index % width;
    const worldY = y + Math.floor(index / width);
    const pool = Math.max(0, 1 - Math.hypot(worldX - lamp.x, worldY - lamp.y) / lamp.radius);
    const gloss = reflection && Math.abs(worldX + worldY - reflection) < 3 ? .18 : .035;
    pixels[offset + 3] = 255 * coverage * (1 - gloss);
    for (let channel = 0; channel < 3; channel++) {
      const lit = shadow[channel] + (light[channel] - shadow[channel] + lamp.tint[channel] * pool) * value +
        (sprite[offset + channel] - luma) * chroma;
      pixels[offset + channel] = lit;
    }
  }
  return frame;
}

export function drawWindowLife(ctx, time = 0, facade) {
  if (!spritesReady || !facade || !(facade.naturalWidth ?? facade.width)) return;
  const elapsed = Math.max(0, Number(time) || 0);
  let windows = paintedWindows.get(facade);
  if (!windows) {
    windows = rooms.map((room) => prepareWindow(facade, room));
    paintedWindows.set(facade, windows);
  }
  for (const window of windows) {
    const { room, canvas, cup } = window;
    const pose = room.pose(elapsed);
    const key = `${pose.x}:${pose.y}:${pose.direction}:${pose.gait}:${pose.idleFrame}:${pose.cup}`;
    if (window.current !== key) {
      let frame = window.frames.get(key);
      if (!frame) {
        frame = paintWindow(window, pose);
        window.frames.set(key, frame);
      }
      window.ctx.putImageData(frame, 0, 0);
      window.current = key;
    }
    if (pose.cup) {
      ctx.drawImage(cup.emptyTable, mug.x, mug.y, mug.width, mug.rows.length);
    }
    ctx.drawImage(canvas, room.x, room.y);
    if (pose.cup) {
      ctx.drawImage(cup.image, ...pose.cup, mug.width, mug.rows.length);
    }
  }
}
