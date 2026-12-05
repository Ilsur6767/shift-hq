import { world, spriteGrid, roomAreas, walls, passages, zones, chairs, fixtures, avatarIndex, agentActors } from './world.js';

const ink = '#342d2a';
const wallInk = '#342b36';
const floorWood = ['#76605d', '#816961', '#7b645e', '#886e64', '#735a57'];
const props = ['plant', 'cooler', 'limezu-people', 'limezu-seated', 'limezu-relaxed', 'limezu-breathing', 'limezu-chair-left', 'limezu-chair-right',
  'limezu-chair-front', 'limezu-chair-back', 'limezu-room-materials'];
const materials = {
  hall: [0, 0, 16, 16],
  wallpaper: [16, 0, 16, 32],
  notice: [32, 16, 32, 16],
};
const pixels = new Map(props.map((name) => {
  const img = new Image();
  img.src = new URL(`./pixels/${name}.png`, import.meta.url);
  return [name, img];
}));
export const artReady = Promise.allSettled([...pixels.values()].map((img) => img.decode()));

function painter(ctx) {
  return (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
}

function image(ctx, name, x, y) {
  const art = pixels.get(name);
  if (art?.complete && art.naturalWidth) ctx.drawImage(art, x, y);
}

function material(ctx, name, x, y, scale = 1) {
  const atlas = pixels.get('limezu-room-materials');
  if (!atlas.complete || !atlas.naturalWidth) return;
  const [sx, sy, w, h] = materials[name];
  ctx.drawImage(atlas, sx, sy, w, h, x, y, w * scale, h * scale);
}

function repeatMaterial(ctx, name, x, y, w, h, originX = x, originY = y) {
  const atlas = pixels.get('limezu-room-materials');
  if (!atlas.complete || !atlas.naturalWidth) return;
  const [, , tileW, tileH] = materials[name];
  const startX = originX + Math.floor((x - originX) / tileW) * tileW;
  const startY = originY + Math.floor((y - originY) / tileH) * tileH;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  for (let yy = startY; yy < y + h; yy += tileH) {
    for (let xx = startX; xx < x + w; xx += tileW) material(ctx, name, xx, yy);
  }
  ctx.restore();
}

function windows(rect) {
  const glass = ['#484e69', '#505974', '#525a72', '#4b5571'];
  for (const x of [30, 144, 221, 274, 327, 380, 451, 504, 557]) {
    rect(x, 48, 47, 31, '#373542');
    rect(x + 2, 50, 43, 26, '#c6aea3');
    rect(x + 4, 52, 39, 19, glass[Math.floor(x / 53) % glass.length]);
    rect(x + 4, 63, 39, 8, '#3a4159');
    rect(x + 7, 61, 8, 10, '#44475e');
    rect(x + 30, 58, 9, 13, '#4c4e65');
    rect(x + 4, 52, 39, 2, '#808397');
    rect(x + 18, 53, 2, 18, '#ad9795');
    rect(x + 21, 54, 4, 1, '#b9a499');
    rect(x + 32, 63, 5, 1, '#77798a');
    rect(x + 1, 76, 46, 2, '#9d8077');
  }
}

function plankFloor(rect, x, y, w, h) {
  rect(x, y, w, h, '#654f52');
  for (let yy = y; yy < y + h; yy += 6) {
    const offset = (yy % 11) * 3;
    for (let xx = x - offset; xx < x + w; xx += 31) {
      const start = Math.max(xx, x);
      const width = Math.min(xx + 30, x + w) - start;
      if (width > 0) rect(start, yy, width, Math.min(5, y + h - yy), floorWood[Math.abs(xx * 13 + yy * 7) % floorWood.length]);
    }
  }
}

function tiledFloor(rect, x, y, w, h, colors, size = 10) {
  rect(x, y, w, h, colors[2]);
  for (let yy = y; yy < y + h; yy += size) {
    for (let xx = x; xx < x + w; xx += size) {
      const i = ((xx - x) / size + (yy - y) / size) % 2;
      rect(xx, yy, Math.min(size - 1, x + w - xx), Math.min(size - 1, y + h - yy), colors[i]);
    }
  }
}

function wovenRug(rect, x, y, w, h, shades, stripe = 7) {
  const [trim, border, surface, line] = shades;
  rect(x, y, w, h, trim);
  rect(x + 1, y + 1, w - 2, h - 2, border);
  rect(x + 3, y + 4, w - 6, h - 8, surface);
  for (let yy = y + 8; yy < y + h - 4; yy += stripe) rect(x + 5, yy, w - 10, 1, line);
  for (let xx = x + 3; xx < x + w - 2; xx += 5) rect(xx, y + h, 2, 2, border);
}

function stairs(rect) {
  rect(282, 350, 76, 13, '#3f463e');
  rect(287, 351, 66, 12, '#756a54');
  for (let y = 357; y <= 375; y += 4) {
    const outset = Math.floor((y - 357) / 4) * 2;
    rect(288 - outset, y, 64 + outset * 2, 4, '#a69a80');
    rect(288 - outset, y, 64 + outset * 2, 1, '#d6c6a9');
  }
  rect(297, 351, 46, 5, '#a98967');
}

function partitions(ctx, rect) {
  for (const { x, y, w, h } of walls) {
    rect(x + 2, y + 2, w, h + 2, '#30273756');
    rect(x, y, w, h, wallInk);
    if (h > w) {
      rect(x + 1, y + 1, 4, h - 2, '#d0bbb4');
      rect(x + 5, y + 2, 4, h - 4, '#9a8486');
      rect(x + 2, y + 1, 1, h - 2, '#e1cec2');
      rect(x + 2, y + h - 2, w - 4, 1, '#b99f9e');
    } else {
      rect(x + 1, y + 1, w - 2, 4, '#d0bbb4');
      rect(x + 1, y + 5, w - 2, 4, '#8e787e');
      rect(x + 1, y + 1, w - 2, 1, '#e1cec2');
      rect(x + 1, y + 8, w - 2, 1, '#725e68');
    }
  }
}

function corkBoard(ctx, rect) {
  // Both the shadow and mounting clips end inside the back wall.
  rect(85, 52, 52, 26, '#3529368f');
  rect(84, 50, 52, 25, '#8d654d');
  rect(92, 48, 2, 4, '#4d4047');
  rect(128, 48, 2, 4, '#4d4047');
  material(ctx, 'notice', 78, 50, 2);
}

function drawFloor(ctx) {
  const rect = painter(ctx);
  // Street and court establish the outline of one building.
  rect(0, 0, world.width, world.height, '#1a1b2c');
  rect(0, 29, world.width, 22, '#272738');
  for (let i = 0; i < 46; i++) {
    const x = i * 14;
    const roof = 9 + (i * 13) % 24;
    rect(x, roof, 12, 41 - roof, i % 2 ? '#2d2e41' : '#26283b');
    for (let y = roof + 5; y < 36; y += 6) {
      rect(x + 3, y, 2, 2, (i + y) % 5 ? '#4c4b60' : '#a5846f');
      rect(x + 7, y, 2, 2, '#4d4b61');
    }
  }
  rect(0, 360, 640, 24, '#232635');
  rect(0, 371, 640, 2, '#555567');
  for (let x = 10; x < 632; x += 37) rect(x, 378, 18, 1, '#777080');
  rect(12, 32, 616, 330, '#20212f');
  rect(17, 34, 606, 327, '#695a62');
  rect(18, 35, 604, 4, '#b9a09a');
  rect(20, 40, 600, 3, '#48414c');
  rect(24, 43, 592, 40, '#866e6a');
  repeatMaterial(ctx, 'wallpaper', 24, 46, 592, 32);
  rect(24, 78, 592, 3, '#6d5365');
  windows(rect);
  rect(24, 81, 592, 274, '#776264');

  // A red meeting rug, green drafting floor and a gridded lab break up the north wing.
  plankFloor(rect, 24, 82, 172, 113);
  wovenRug(rect, 42, 116, 128, 62, ['#4d3a43', '#c08479', '#82515b', '#915b64']);
  plankFloor(rect, 207, 82, 227, 113);
  wovenRug(rect, 221, 110, 199, 70, ['#3d4c4e', '#8fa599', '#4a665e', '#57746a']);
  tiledFloor(rect, 445, 82, 171, 113, ['#454a65', '#4d536e', '#383f58'], 11);
  // One flat charging area; no empty footprints resembling duplicate robots.
  rect(455, 143, 156, 45, '#3a4057');
  rect(456, 144, 154, 43, '#515774');
  rect(457, 145, 152, 41, '#424862');
  for (let x = 458; x < 605; x += 14) rect(x, 184, 5, 1, '#616986');

  // Hall and reception share an origin. Only the walls cut the finished tile pattern.
  rect(24, 205, 592, 41, '#695d6b');
  rect(207, 245, 227, 110, '#695d6b');
  repeatMaterial(ctx, 'hall', 24, 205, 592, 41, 24, 205);
  repeatMaterial(ctx, 'hall', 207, 245, 227, 110, 24, 205);
  wovenRug(rect, 290, 274, 60, 72, ['#503f46', '#b58269', '#775b56', '#876760'], 6);
  for (let y = 290; y <= 329; y += 13) {
    rect(309, y, 22, 1, '#ae8069');
    rect(313, y - 2, 14, 1, '#ae8069');
  }

  // Warm spill from the same lit entrance as the facade, stepped at native scale.
  for (let y = 307; y < 354; y += 3) {
    const inset = Math.floor((y - 307) / 5);
    rect(286 + inset, y, 68 - inset * 2, 3, y > 330 ? '#ffbe7533' : '#ffbe751c');
  }
  tiledFloor(rect, 24, 256, 172, 99, ['#9b8067', '#ac8d6f', '#7c675a'], 12);
  plankFloor(rect, 445, 256, 171, 99);
  wovenRug(rect, 453, 271, 150, 73, ['#44394f', '#998795', '#65566e', '#746581'], 7);
  corkBoard(ctx, rect);
  image(ctx, 'plant', 29, 86);
  image(ctx, 'plant', 178, 90);
  image(ctx, 'plant', 418, 95);
  image(ctx, 'plant', 600, 81);
  image(ctx, 'plant', 25, 322);
  image(ctx, 'plant', 597, 308);
  image(ctx, 'plant', 218, 312);
  image(ctx, 'plant', 409, 312);
  image(ctx, 'cooler', 174, 280);
  rect(24, 354, 592, 4, '#c6a887');
  rect(24, 358, 592, 2, '#7a6457');
  for (const x of [18, 615]) {
    rect(x, 42, 7, 315, '#554940');
    rect(x + 1, 42, 2, 312, '#b09375');
  }
  partitions(ctx, rect);
  for (const { x, y, w, h } of passages) {
    // Corridor tiles continue into the gaps on the same origin as the main hall.
    repeatMaterial(ctx, 'hall', x, y, w, h, 24, 205);
  }
  stairs(rect);
}

function table(rect, { x, y, w, h }, stain = '#976a4f') {
  const top = y + 8;
  const apron = top + Math.min(h - 11, 12);
  const base = y + h;
  // Surface, apron, legs and their ground shadow get distinct elevations.
  rect(x - 3, base - 2, w + 6, 7, '#3e382e53');
  rect(x + 2, apron + 2, 5, base - apron, '#4f3e33');
  rect(x + w - 7, apron + 2, 5, base - apron, '#4f3e33');
  rect(x + 3, apron + 2, 2, base - apron - 1, '#9a795d');
  rect(x + w - 6, apron + 2, 2, base - apron - 1, '#8d6b51');
  rect(x, top, w, apron - top + 5, '#493a31');
  rect(x + 1, top + 1, w - 2, apron - top - 1, stain);
  rect(x + 2, top + 1, w - 4, 2, '#c5986b');
  rect(x + 1, apron, w - 2, 3, '#7b5641');
  rect(x + 2, apron + 3, w - 4, 1, '#b78c62');
}

function monitor(rect, x, y, screen, wide = 16) {
  rect(x + 5, y + 14, wide - 10, 4, '#45443b');
  rect(x, y, wide, 14, '#403b33');
  rect(x + 1, y + 1, wide - 2, 11, '#b4a789');
  rect(x + 2, y + 2, wide - 4, 8, '#293d3b');
  rect(x + 3, y + 3, wide - 8, 1, screen);
  rect(x + 3, y + 5, Math.max(4, wide - 11), 1, '#839989');
  rect(x + wide - 4, y + 11, 1, 1, '#cfc984');
}

function fixture(rect, item, engaged = false, phase = 0) {
  const { kind, x, y, w, h, direction } = item;
  if (kind === 'table') {
    table(rect, item, '#a37657');
    rect(x + 19, y + 11, 12, 8, '#dfd1ae');
    rect(x + 21, y + 13, 7, 1, '#9c9076');
    rect(x + 21, y + 15, 5, 1, '#9c9076');
    rect(x + 36, y + 12, 4, 4, '#677a6c');
    rect(x + 41, y + 12, 1, 2, '#b8bc94');
    return;
  }
  if (kind === 'computer' || kind === 'console') {
    table(rect, item, kind === 'computer' ? '#876b54' : '#65716b');
    const screenX = x + (kind === 'console' ? 20 : direction === 0 ? 21 : 11);
    const screenY = y - 3;
    monitor(rect, screenX, screenY, kind === 'console' ? '#c2b9e8' : engaged ? '#d4dda6' : '#779887', kind === 'console' ? 21 : 16);
    if (engaged) rect(screenX + 3, screenY + 6, 4 + phase % 4, 1, '#a8cba1');
    const keyX = x + (direction === 0 ? 11 : 14);
    rect(keyX, y + 16, 11, 4, '#4f493d');
    rect(keyX + 1, y + 16, 9, 2, '#c7b698');
    for (let dx = 2; dx <= 8; dx += 2) rect(keyX + dx, y + 16, 1, 1, '#706c55');
    return;
  }
  if (kind === 'racks') {
    rect(x + 1, y + h - 1, w + 3, 3, '#283632');
    rect(x, y, w, h, '#2b3439');
    rect(x + 1, y + 1, w - 2, 3, '#88988e');
    for (let yy = y + 6; yy < y + h - 4; yy += 7) {
      rect(x + 3, yy, w - 6, 5, '#424e53');
      rect(x + 4, yy + 1, w - 14, 1, '#768984');
      rect(x + w - 7, yy + 2, 2, 2, (yy % 3) ? '#c9a477' : '#91c0a3');
    }
    return;
  }
  if (kind === 'counter') {
    rect(x - 2, y + h - 1, w + 5, 5, '#51483b57');
    rect(x, y + 8, w, h - 8, '#60563e');
    rect(x + 1, y + 10, w - 2, 15, '#907857');
    rect(x + 1, y + 7, w - 2, 10, '#b5996b');
    rect(x + 2, y + 7, w - 4, 2, '#dcc6a1');
    for (let xx = x + 13; xx < x + w; xx += 22) {
      rect(xx, y + 20, 1, 10, '#614f3f');
      rect(xx - 7, y + 22, 4, 1, '#d3b78a');
    }
    rect(x + 15, y, 22, 14, '#333d38');
    rect(x + 16, y + 1, 20, 10, '#626c58');
    rect(x + 19, y + 5, 12, 7, '#494c3a');
    rect(x + 20, y + 10, 5, 5, '#d9c6a0');
    rect(x + 24, y + 11, 3, 2, '#d9c6a0');
    rect(x + 32, y + 3, 2, 2, '#cb9e65');
    rect(x + 79, y + 8, 21, 9, '#6f8480');
    rect(x + 80, y + 9, 19, 7, '#a6aa95');
    rect(x + 84, y + 9, 11, 4, '#6b8176');
    rect(x + 90, y + 3, 2, 9, '#cbc7a8');
    rect(x + 90, y + 3, 6, 2, '#cbc7a8');
    return;
  }
  if (kind === 'sofa') {
    rect(x - 2, y + h - 2, w + 5, 5, '#4a454654');
    rect(x, y, w, h, '#474a49');
    rect(x + 2, y + 2, w - 4, 11, '#7c876e');
    rect(x + 4, y + 3, w - 8, 2, '#a2a687');
    rect(x + 4, y + 12, w - 8, 11, '#9b9d7c');
    rect(x + Math.floor(w / 2), y + 12, 1, 10, '#6d795e');
    for (const xx of [x + 2, x + w - 5]) rect(xx, y + 9, 3, 13, '#798467');
    rect(x + 5, y + 23, w - 10, 2, '#5d6a57');
    return;
  }
  if (kind === 'reception') {
    table(rect, item, '#937356');
    rect(x + 7, y + 10, 10, 6, '#d7c698');
    rect(x + 8, y + 12, 6, 1, '#8a8068');
    rect(x + 26, y + 12, 7, 3, '#735d47');
    rect(x + 27, y + 10, 5, 2, '#b8bc94');
    return;
  }
  if (kind === 'low-table') {
    table(rect, { ...item, y: y - 4, h: h + 4 }, '#9e805e');
    rect(x + 8, y + 7, 10, 4, '#c8b88b');
    rect(x + 20, y + 7, 2, 5, '#9faf93');
  }
}

export function drawChair(ctx, seat) {
  if (seat.direction === 0 || seat.direction === 3) {
    const name = seat.direction === 3 ? 'limezu-chair-back' : 'limezu-chair-front';
    const chair = pixels.get(name);
    if (chair.complete && chair.naturalWidth) image(ctx, name, seat.x - Math.floor(chair.naturalWidth / 2), seat.y - chair.naturalHeight + 1);
    return;
  }
  const right = seat.direction === 2;
  const name = right ? 'limezu-chair-right' : 'limezu-chair-left';
  const chair = pixels.get(name);
  if (!chair.complete || !chair.naturalWidth) return;
  const x = seat.x - (right ? 9 : 4);
  image(ctx, name, x, seat.y - chair.naturalHeight + 1);
}

export function drawPersonSprite(ctx, { x, y, direction = 0, avatar = 0, gait = 0, chair, idleFrame, fullFrame, relaxed }, seatedFrame = 0) {
  const { width, height, frames } = spriteGrid;
  // The atlas frame is feet-anchored. Raise the seated pose to the chair's seat line.
  const headOn = chair && (direction === 0 || direction === 3);
  const lift = headOn ? (direction === 0 ? 0 : 3) : chair ? 5 : 0;
  const shift = chair && !headOn ? (direction === 2 ? 1 : -1) : 0;
  const breathing = idleFrame !== undefined && (!chair || headOn);
  const seatedAtlas = relaxed ? 'limezu-relaxed' : 'limezu-seated';
  const atlas = pixels.get(breathing ? 'limezu-breathing' : chair && !headOn ? seatedAtlas : 'limezu-people');
  if (atlas.complete && atlas.naturalWidth) {
    const cell = breathing ? direction * 6 + idleFrame
      : headOn ? direction * frames
      : chair ? (direction === 2 ? 0 : 6) + seatedFrame : direction * frames + gait;
    const visibleHeight = headOn && !fullFrame ? height - (direction === 0 ? 4 : 6) : height;
    ctx.drawImage(atlas, cell * width, avatarIndex(avatar) * height, width, visibleHeight,
      x + shift - width / 2, y - height + 1 - lift, width, visibleHeight);
  }
  return { lift, shift };
}

function character(ctx, rect, sprite, seatedFrame, timed) {
  const { x, y, direction = 0, chair, cup } = sprite;
  if (!chair) rect(x - 6, y - 1, 12, 2, '#554837');
  const { lift, shift } = drawPersonSprite(ctx, sprite, seatedFrame);
  if (cup && direction !== 3) {
    const grip = x + shift + (direction === 1 ? -7 : 6);
    rect(grip, y - 9 - lift, 4, 5, '#464148');
    rect(grip + 1, y - 8 - lift, 2, 3, '#eed8a8');
    rect(grip + 4, y - 8 - lift, 1, 2, '#eed8a8');
  }
  if (sprite.mine) {
    rect(x - 3, y - 29 - lift, 7, 2, '#f3eca3');
    rect(x - 1, y - 27 - lift, 3, 2, '#f3eca3');
  }
  if (timed) {
    // A native-scale timer lamp follows the assigned person around the floor.
    rect(x + 7, y - 24 - lift, 6, 6, '#352f42');
    rect(x + 8, y - 23 - lift, 4, 4, '#ffc58c');
    rect(x + 9, y - 22 - lift, 1, 2, '#4b3837');
    rect(x + 10, y - 21 - lift, 1, 1, '#4b3837');
  }
}

const shells = [
  ['#b6b9b1', '#818883'], ['#c5ad84', '#977557'],
  ['#a9afa0', '#717e72'], ['#b1acbd', '#7a7588'],
];

function robot(rect, robot) {
  const { x, y, reported, skin, direction, gait } = robot;
  const color = { working: '#95dbad', error: '#e59180', paused: '#d9b795', offline: '#8f9392' }[reported] ?? '#c0b9e3';
  const [shell, shadow] = shells[skin ?? 0];
  const raised = gait === 1 ? 1 : 0;
  const left = direction === 1 ? 1 : 0;
  const right = direction === 2 ? 1 : 0;
  rect(x - 7, y - 2, 14, 3, '#4a4b4568');
  rect(x - 6, y - 18 - raised, 12, 15, ink);
  rect(x - 6, y - 16 - raised, 12, 10, shell);
  rect(x - 5, y - 9 - raised, 10, 3, shadow);
  rect(x - 5 - left, y - 13 - raised, 10 + left + right, 5, '#414d50');
  if (direction === 3) {
    rect(x - 1, y - 12 - raised, 2, 2, shadow);
  } else {
    rect(x - 1 + right * 3 - left * 3, y - 12 - raised, 3, 2, color);
  }
  rect(x + right - left, y - 21 - raised, 2, 5, ink);
  rect(x + right - left, y - 21 - raised, 2, 2, shadow);
  rect(x - 5, y - 4 - (gait === 2 ? 1 : 0), 3, 4, ink);
  rect(x + 2, y - 4 - raised, 3, 4, ink);
}

export function createRenderer(canvas) {
  canvas.width = world.width;
  canvas.height = world.height;
  const cache = document.createElement('canvas');
  cache.width = world.width;
  cache.height = world.height;
  const background = cache.getContext('2d');
  const ctx = canvas.getContext('2d');
  background.imageSmoothingEnabled = ctx.imageSmoothingEnabled = false;
  drawFloor(background);
  artReady.then(() => drawFloor(background));
  const rect = painter(ctx);
  const furniture = fixtures.map((item) => ({ kind: 'fixture', item, y: item.footprint.y + item.footprint.h }));
  const seats = chairs.map((item) => ({ kind: 'seat', item, y: item.y - 1 }));

  return ({ player, people = [], active, agents = [], agentSprites, workingOwners,
    seatedFrame = 0, time = 0, focusRoom = false }) => {
    ctx.drawImage(cache, 0, 0);
    const zone = zones.find(({ id }) => id === active);
    if (zone) {
      const { x, y } = zone.approach;
      rect(x - 6, y - 1, 3, 2, zone.color);
      rect(x + 4, y - 1, 3, 2, zone.color);
      rect(x - 3, y + 3, 7, 1, zone.color);
      if (focusRoom) {
        const room = roomAreas.find(({ id }) => id === zone.room);
        if (room) {
          const { x, y, w, h } = room;
          rect(x + 1, y + 1, w - 2, 2, zone.color);
          rect(x + 1, y + h - 4, w - 2, 2, zone.color);
          rect(x + 1, y + 1, 2, h - 3, zone.color);
          rect(x + w - 3, y + 1, 2, h - 3, zone.color);
        }
      }
    }
    const bots = agentSprites ?? agentActors(agents, time).map((actor) => ({ ...actor, kind: 'robot' }));
    const occupied = new Set(people.map(({ chair }) => chair));
    if (player?.chair) occupied.add(player.chair);
    const sprites = [...furniture, ...seats, ...people, ...bots, ...(player ? [{ ...player, mine: true }] : [])]
      .sort((a, b) => a.y - b.y);
    for (const sprite of sprites) {
      if (sprite.kind === 'fixture') fixture(rect, sprite.item, occupied.has(sprite.item.seat) && Boolean(sprite.item.seat), seatedFrame);
      else if (sprite.kind === 'seat') drawChair(ctx, sprite.item);
      else if (sprite.kind === 'robot') robot(rect, sprite);
      else character(ctx, rect, sprite, seatedFrame, workingOwners?.has(sprite.id));
    }
  };
}
