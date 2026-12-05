// Native 640 × 384 ink-and-pixel plate. The door anchor also positions the DOM entry link.
export const entrance = { x: 491, y: 294 };
export const addressSign = { x: 491, y: 230 };

const width = 640;
const height = 384;
const plates = new WeakMap();
const color = {
  asphalt: '#1e2331', bronze: '#a06d52', honey: '#df9b5b', gold: '#ffc789', lamp: '#ffe1a3',
};
const signLetters = {
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
};

function painter(ctx) {
  function rect(x, y, w, h, fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
  }

  // Rasterize the angled faces on the pixel grid, with no antialiased edge.
  function shape(points, fill) {
    const top = Math.min(...points.map(([, y]) => y));
    const bottom = Math.max(...points.map(([, y]) => y));
    for (let y = top; y < bottom; y++) {
      const scan = y + .5;
      const cuts = [];
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        if (scan >= Math.min(ay, by) && scan < Math.max(ay, by)) cuts.push(ax + (scan - ay) * (bx - ax) / (by - ay));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i < cuts.length; i += 2) {
        const left = Math.round(cuts[i]);
        const right = Math.round(cuts[i + 1]);
        rect(left, y, right - left, 1, fill);
      }
    }
  }
  return { rect, shape };
}

function skyline({ rect, shape }) {
  rect(0, 0, width, height, '#1a1b2c');
  rect(0, 0, 640, 66, '#171827');
  rect(0, 66, 640, 60, '#1b1c2e');
  rect(0, 126, 640, 55, '#202033');
  rect(0, 181, 640, 48, '#262338');
  rect(0, 229, 640, 72, '#2c273b');
  shape([[0, 111], [174, 111], [251, 115], [336, 115], [385, 121], [203, 121], [93, 117], [0, 117]], '#1d1e30');
  shape([[0, 155], [95, 155], [111, 158], [210, 158], [273, 164], [426, 164], [372, 168], [152, 167], [98, 164], [0, 164]], '#222235');
  rect(167, 95, 2, 1, '#6d627c');
  rect(205, 127, 1, 1, '#74627b');
  rect(630, 67, 1, 1, '#7b6b85');

  // The neighbouring block stays subdued behind the left-hand title.
  const silhouettes = [
    [0, 264, 42, 43], [35, 249, 42, 58], [70, 264, 34, 43], [97, 234, 48, 73],
    [136, 257, 32, 50], [163, 243, 27, 64], [184, 267, 41, 40], [220, 259, 44, 49],
  ];
  for (const [x, y, w, h] of silhouettes) {
    rect(x, y, w, h, '#242535');
    rect(x + 2, y + 2, w - 4, 1, '#303046');
  }
  rect(109, 228, 22, 6, '#252637');
  rect(124, 217, 1, 12, '#36354a');
  rect(178, 229, 1, 15, '#38364b');
  rect(172, 233, 13, 1, '#323347');
  for (const [x, y] of [[15, 278], [44, 272], [58, 282], [106, 250], [121, 251], [106, 264], [121, 276], [173, 260], [178, 278], [203, 285]]) {
    rect(x, y, 4, 3, '#4b414d');
  }
  rect(0, 292, 640, 16, '#292a3c');
}

function street({ rect, shape }) {
  rect(0, 308, 640, 76, color.asphalt);
  shape([[0, 309], [577, 309], [640, 276], [640, 322], [578, 344], [0, 344]], '#333649');
  shape([[0, 319], [575, 319], [640, 288], [640, 313], [576, 336], [0, 336]], '#413d4e');
  rect(0, 331, 571, 2, '#4e4a5b');
  rect(0, 338, 575, 3, '#222735');
  rect(0, 337, 575, 1, '#655467');
  shape([[575, 337], [640, 311], [640, 313], [575, 341]], '#655467');
  shape([[571, 341], [640, 313], [640, 317], [575, 344]], '#252735');

  // A diagonal pedestrian crossing points back toward the actual door.
  for (let i = 0; i < 6; i++) {
    const y = 345 + i * 7;
    const left = 448 - i * 7;
    const right = 523 + i * 4;
    shape([[left, y], [right, y], [right + 1, y + 3], [left - 3, y + 3]], i % 2 ? '#7c7181' : '#958595');
    rect(left + 8, y + 1, 12 + i * 4, 1, '#677082');
  }
  for (const [x, y, w] of [[54, 350, 16], [113, 366, 34], [154, 365, 6], [229, 350, 49], [263, 372, 17], [303, 358, 14], [582, 350, 38], [592, 373, 23]]) {
    rect(x, y, w, 1, '#3b3d51');
    if (w > 20) rect(x + 7, y + 1, w - 16, 1, '#322f44');
  }
  for (let x = 28; x < 404; x += 71) {
    rect(x, 329, 15, 1, '#504758');
    rect(x + 12, 326, 1, 4, '#322f42');
  }
  rect(14, 355, 33, 2, '#394052');
  rect(76, 355, 20, 2, '#394052');
}

function shell({ rect, shape }) {
  // Shadowed flank and parapet give the façade a different silhouette from the floor plan.
  shape([[556, 77], [630, 42], [630, 272], [558, 309]], '#383a4d');
  shape([[566, 85], [624, 58], [624, 268], [565, 297]], '#434456');
  shape([[591, 74], [619, 61], [619, 255], [591, 270]], '#3a3b4e');
  for (const y of [114, 166, 218, 278]) {
    shape([[561, y], [629, y - 33], [629, y - 27], [561, y + 7]], '#2b2e41');
    shape([[561, y], [629, y - 33], [629, y - 31], [561, y + 2]], '#606277');
  }
  rect(264, 76, 298, 230, '#565569');
  rect(266, 83, 293, 217, '#636072');
  rect(266, 92, 48, 204, '#575569');
  rect(266, 92, 3, 204, '#858196');
  rect(270, 93, 4, 204, '#656276');
  rect(309, 89, 6, 212, '#3d3a4d');
  rect(555, 82, 9, 225, '#333549');
  rect(558, 84, 2, 222, '#817c91');

  shape([[255, 74], [314, 42], [633, 42], [563, 74]], '#555768');
  shape([[272, 71], [318, 48], [609, 48], [562, 71]], '#35394e');
  shape([[283, 69], [318, 52], [576, 52], [541, 69]], '#404356');
  rect(255, 73, 309, 10, '#4b4c61');
  rect(255, 73, 309, 2, '#89879c');
  rect(262, 81, 299, 4, '#323548');
  shape([[564, 73], [633, 42], [633, 49], [564, 83]], '#67697c');
  shape([[564, 73], [633, 42], [633, 44], [564, 76]], '#89879c');
  rect(254, 75, 4, 8, '#757489');

  shape([[340, 58], [361, 45], [403, 45], [380, 58]], '#79798b');
  rect(340, 57, 39, 12, '#44465c');
  rect(342, 58, 36, 2, '#858399');
  shape([[379, 58], [403, 45], [403, 55], [379, 68]], '#32364a');
  for (let x = 344; x < 376; x += 4) rect(x, 62, 2, 6, '#5e6278');
  rect(406, 24, 2, 31, '#777690');
  rect(398, 31, 16, 1, '#777690');
  rect(400, 37, 13, 1, '#6a6b80');
  rect(405, 20, 3, 3, '#a77677');
  rect(440, 39, 18, 19, '#37394e');
  shape([[436, 40], [443, 35], [462, 35], [458, 40]], '#75778b');
  rect(440, 40, 2, 16, '#686d81');

  for (const [x, y, w] of [[277, 104, 28], [266, 152, 39], [271, 198, 29], [278, 226, 27]]) {
    rect(x, y, w, 1, '#434255');
    rect(x + 1, y + 1, w - 2, 1, '#777386');
  }
  rect(295, 89, 2, 146, '#3f4052');
  rect(297, 89, 1, 146, '#6e697f');
  rect(297, 235, 8, 2, '#6e697f');
}

function workWindow({ rect, shape }, x, y, w, h, type) {
  const [base, dark, sheen] = {
    blue: ['#45566f', '#29374a', '#62738c'],
    lilac: ['#53556b', '#35384e', '#787489'],
    amber: ['#947763', '#5a4952', '#b69b70'],
  }[type];
  rect(x, y, w, h, '#292c3d');
  rect(x + 3, y + 3, w - 6, h - 6, base);
  rect(x + 3, y + 3, w - 6, 2, sheen);
  rect(x + 3, y + h - 11, w - 6, 7, dark);
  shape([[x + 4, y + 9], [x + w - 4, y + 8], [x + w - 4, y + 12], [x + 4, y + 17]], sheen);
  if (type === 'lilac' && y < 150) {
    rect(x + 7, y + 6, 25, 16, '#6d6c80');
    for (let dy = 8; dy < 22; dy += 3) rect(x + 7, y + dy, 25, 1, '#4b4d65');
    rect(x + 54, y + 13, 12, 14, '#40465a');
    rect(x + 56, y + 14, 8, 9, '#828095');
    rect(x + 57, y + 15, 2, 1, '#a399a4');
  } else {
    rect(x + 5, y + h - 13, 13, 2, '#232a3b');
    rect(x + 14, y + h - 20, 10, 7, dark);
    rect(x + 15, y + h - 19, 8, 4, type === 'amber' ? '#bdaa81' : '#5c7d88');
    rect(x + 18, y + h - 15, 2, 3, dark);
    rect(x + w - 17, y + h - 14, 10, 2, dark);
    rect(x + w - 12, y + h - 22, 3, 8, dark);
    rect(x + w - 16, y + h - 23, 8, 2, type === 'amber' ? '#e5c494' : '#8c869d');
  }
  rect(x + Math.floor(w * .47), y + 2, 2, h - 4, '#30364a');
}

function windows(p) {
  const { rect, shape } = p;
  for (const [y, band] of [[99, ['blue', 'lilac', 'blue']], [149, ['blue', 'amber', 'lilac']], [199, ['lilac', 'blue', 'amber']]]) {
    rect(316, y - 4, 243, 36, '#434457');
    for (let i = 0; i < band.length; i++) workWindow(p, 319 + i * 79, y - 2, 75, 31, band[i]);
    rect(314, y + 29, 246, 5, '#46485d');
    rect(314, y + 29, 246, 2, '#8a8799');
    rect(316, y + 35, 242, 3, '#333648');
  }

  // Ribbon windows turn the corner.
  for (const y of [103, 153, 203]) {
    shape([[565, y], [618, y - 25], [618, y - 3], [565, y + 23]], '#2c3044');
    shape([[568, y + 1], [614, y - 21], [614, y - 6], [568, y + 17]], '#41485f');
    shape([[568, y + 1], [614, y - 21], [614, y - 19], [568, y + 4]], '#73778c');
    rect(583, y - 7, 2, 20, '#30354a');
    rect(599, y - 15, 2, 20, '#30354a');
  }
}

function lobby({ rect, shape }) {
  // Dark lintel, burnt gold glazing, interior counter and the tall entrance.
  shape([[310, 302], [559, 302], [578, 315], [294, 321], [280, 318]], '#504050');
  shape([[326, 304], [557, 304], [551, 318], [327, 320]], '#65505a');
  shape([[445, 305], [538, 305], [561, 332], [405, 332]], '#77545b');
  shape([[468, 305], [518, 305], [528, 326], [447, 326]], '#997163');
  rect(470, 318, 42, 2, '#ae8069');
  rect(451, 326, 34, 2, '#8b655e');
  rect(493, 326, 24, 1, '#b6846b');
  rect(478, 333, 26, 1, '#815c63');
  rect(459, 335, 24, 1, '#734f5b');

  rect(305, 241, 252, 67, '#35313f');
  rect(309, 245, 245, 57, color.bronze);
  rect(313, 248, 238, 50, color.honey);
  rect(313, 249, 238, 5, color.gold);
  rect(313, 286, 238, 12, '#a97555');
  rect(321, 289, 92, 2, '#ba8660');
  rect(325, 293, 69, 1, '#ce9666');
  shape([[314, 271], [413, 249], [431, 249], [314, 279]], '#ebb171');
  shape([[314, 285], [413, 263], [428, 263], [319, 290], [314, 290]], '#cf8c57');
  rect(352, 255, 61, 2, '#b47c55');
  rect(362, 256, 1, 12, '#9e6748');
  rect(403, 256, 1, 10, '#9e6748');
  rect(349, 266, 68, 3, '#fde0a3');
  rect(351, 269, 64, 1, '#ecbe88');

  rect(336, 277, 19, 16, '#73514d');
  rect(335, 277, 22, 3, '#9a624c');
  rect(341, 280, 12, 10, '#845447');
  rect(339, 276, 6, 1, '#dfaa75');
  rect(353, 275, 11, 3, '#725049');
  rect(357, 270, 6, 6, '#5e4650');
  rect(358, 271, 4, 3, '#dcbe83');
  rect(393, 276, 24, 17, '#6b4d4a');
  rect(391, 275, 28, 4, '#ab6d4f');
  rect(400, 268, 7, 7, '#755253');
  rect(402, 266, 4, 8, '#e8a779');
  rect(412, 270, 4, 4, '#ede0a9');
  rect(422, 287, 10, 10, '#80564a');
  rect(424, 279, 7, 8, '#655b58');
  rect(421, 279, 4, 4, '#7a735d');
  rect(428, 275, 4, 8, '#877a61');

  rect(441, 243, 97, 65, '#694b4b');
  rect(445, 247, 91, 56, '#bd8056');
  rect(450, 250, 81, 3, color.lamp);
  rect(460, 254, 63, 54, '#4c3b43');
  rect(463, 256, 57, 50, '#fac489');
  rect(465, 259, 52, 48, '#ad7858');
  rect(466, 261, 24, 43, '#eab073');
  rect(493, 261, 23, 43, '#fcce8d');
  rect(466, 288, 24, 15, '#b9835d');
  rect(493, 288, 23, 15, '#d59c66');
  rect(467, 262, 22, 2, '#ffe4aa');
  rect(494, 262, 21, 2, '#ffedba');
  shape([[467, 272], [490, 265], [490, 271], [467, 279]], '#faca8c');
  shape([[493, 277], [515, 271], [515, 276], [493, 281]], '#ffdda3');
  rect(490, 257, 3, 50, '#664a46');
  rect(488, 281, 1, 8, '#69514c');
  rect(495, 281, 1, 8, '#966d55');
  rect(462, 305, 60, 2, '#ffe3a2');
  rect(455, 307, 74, 3, '#8d665a');
  rect(449, 311, 87, 2, '#b08569');
  rect(444, 314, 98, 2, '#8c635e');

  for (const x of [313, 378, 436, 539]) {
    rect(x, 246, 4, 55, '#6a4645');
    rect(x + 1, 247, 1, 53, '#b67c56');
  }
  rect(302, 234, 259, 9, '#3a374a');
  rect(302, 234, 259, 2, '#8d777a');
  rect(312, 239, 239, 2, '#cf9a70');
  rect(320, 241, 226, 1, '#ffe0a6');

  // Service entrance and corner fins are kept subordinate to the public doors.
  rect(271, 239, 28, 66, '#333548');
  rect(274, 242, 22, 60, '#43485d');
  rect(276, 246, 18, 22, '#374254');
  rect(277, 247, 16, 2, '#696a7e');
  rect(291, 276, 2, 5, '#8e817f');
  rect(268, 304, 34, 3, '#747087');
  rect(275, 231, 19, 4, '#686077');
  rect(280, 232, 9, 1, '#b09da0');
  shape([[562, 239], [620, 211], [620, 263], [562, 295]], '#3b3546');
  shape([[567, 242], [615, 220], [615, 260], [567, 286]], '#77534d');
  shape([[568, 248], [615, 224], [615, 242], [568, 264]], '#bd8057');
  shape([[568, 268], [615, 245], [615, 256], [568, 280]], '#a66f52');
  rect(581, 235, 3, 42, '#524149');
  rect(602, 225, 3, 43, '#524149');
  rect(563, 238, 4, 59, '#51414a');
}

function planter({ rect, shape }, x, y, side) {
  rect(x - 2, y + 12, 22, 2, '#252735');
  rect(x, y + 1, 17, 12, '#504654');
  rect(x + 1, y + 2, 15, 2, '#796471');
  rect(x + 2, y + 5, 13, 7, '#544753');
  rect(x + 7, y - 11, 2, 14, '#4c5961');
  shape([[x + 2, y - 8], [x + 7, y - 12], [x + 9, y - 8], [x + 7, y], [x + 3, y - 2]], '#46545e');
  shape([[x + 7, y - 13], [x + 12, y - 16], [x + 13, y - 7], [x + 9, y + 1]], '#5b6969');
  shape([[x + 10, y - 6], [x + 15, y - 12], [x + 17, y - 8], [x + 14, y - 3], [x + 9, y + 1]], side ? '#6d7565' : '#53616a');
}

function buildingSign({ rect, shape }) {
  const { x, y } = addressSign;
  shape([[x - 61, y - 11], [x + 58, y - 11], [x + 65, y - 15], [x - 54, y - 15]], '#785f64');
  rect(x - 61, y - 11, 120, 23, '#252637');
  rect(x - 59, y - 9, 116, 19, '#363448');
  rect(x - 59, y - 9, 116, 1, '#a08a86');
  rect(x - 59, y + 9, 116, 1, '#6d565e');
  shape([[x + 59, y - 11], [x + 65, y - 15], [x + 65, y + 7], [x + 59, y + 12]], '#5a4c5c');
  rect(x - 55, y, 2, 2, '#c2a790');
  rect(x + 51, y, 2, 2, '#bca08b');
  let column = x - 44;
  for (const letter of 'SHIFT HQ') {
    if (letter === ' ') {
      column += 6;
      continue;
    }
    signLetters[letter].forEach((row, dy) => {
      for (let dx = 0; dx < row.length; dx++) {
        if (row[dx] === '1') rect(column + dx * 2, y - 6 + dy * 2, 2, 2, '#f4c38f');
      }
    });
    column += 12;
  }
}

function nightShift({ rect }) {
  // Two room silhouettes tie the street’s lit windows to the people and agents upstairs.
  rect(384, 276, 5, 6, '#51414b');
  rect(383, 277, 7, 4, '#51414b');
  rect(387, 279, 3, 3, '#d4a075');
  rect(383, 282, 7, 8, '#5e5a69');
  rect(389, 284, 5, 2, '#6f6875');
  rect(384, 290, 2, 4, '#544553');
  rect(388, 290, 2, 4, '#544553');
  rect(383, 294, 4, 1, '#574452');
  rect(387, 294, 4, 1, '#574452');

  rect(435, 169, 8, 5, '#464151');
  rect(436, 168, 6, 2, '#7f7c88');
  rect(437, 170, 4, 2, '#d5b085');
  rect(438, 166, 1, 2, '#8e8a9a');
  rect(437, 174, 4, 2, '#554d58');
}

function streetDetails(p) {
  const { rect, shape } = p;
  planter(p, 305, 305, false);
  planter(p, 544, 303, true);
  planter(p, 616, 274, false);

  // Bicycle frame, bike rack and utility box on the side sidewalk.
  rect(582, 301, 28, 2, '#2b2b3b');
  rect(581, 304, 31, 1, '#272635');
  const wheels = [587, 606];
  for (const x of wheels) {
    rect(x - 4, 294, 8, 2, '#292937');
    rect(x - 6, 296, 2, 6, '#292937');
    rect(x + 4, 296, 2, 6, '#292937');
    rect(x - 4, 302, 8, 2, '#292937');
    rect(x - 2, 298, 4, 2, '#5f5668');
  }
  shape([[587, 299], [595, 289], [604, 291], [599, 299], [597, 299], [601, 293], [596, 292], [589, 300]], '#a37972');
  rect(593, 288, 6, 2, '#6b6679');
  rect(603, 287, 2, 11, '#7b7383');
  rect(601, 287, 5, 2, '#8f818a');
  rect(613, 274, 11, 17, '#49475c');
  rect(614, 275, 8, 2, '#696379');
  rect(615, 279, 6, 1, '#36374b');

  // A low street lamp and a small notice board mark the alley off the main frontage.
  rect(239, 210, 3, 100, '#262839');
  rect(240, 212, 1, 96, '#5b5369');
  rect(235, 307, 11, 4, '#2b2d3e');
  rect(235, 210, 16, 3, '#37384d');
  rect(244, 211, 7, 1, '#a58982');
  rect(247, 213, 3, 1, '#b9a082');
  rect(215, 287, 16, 19, '#33374c');
  rect(217, 288, 12, 14, '#6b6578');
  rect(219, 291, 8, 2, '#ab9393');
  rect(219, 296, 6, 1, '#98878f');
  rect(219, 298, 7, 1, '#857786');
}

function plateFor(canvas) {
  const cached = plates.get(canvas);
  if (cached) return cached;
  const plate = canvas.ownerDocument.createElement('canvas');
  plate.width = width;
  plate.height = height;
  const pixels = painter(plate.getContext('2d'));
  skyline(pixels);
  street(pixels);
  shell(pixels);
  windows(pixels);
  lobby(pixels);
  buildingSign(pixels);
  nightShift(pixels);
  streetDetails(pixels);
  plates.set(canvas, plate);
  return plate;
}

export function drawStreet(canvas, { time = 0 } = {}) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(plateFor(canvas), 0, 0);
  const { rect } = painter(ctx);
  const phase = Math.floor(Math.max(0, time) / 800);
  // Small reflections and the monitor change without pulsing the entrance itself.
  rect(411, 168, 8, 1, phase % 4 === 3 ? '#9a9f91' : '#b0b694');
  rect(408, 167, 2, 1, '#d6a77d');
  rect(520 + phase % 2, 327, 8, 1, '#a2786a');
  rect(514, 333, 5, 1, phase % 3 === 1 ? '#c2987d' : '#a17971');
}
