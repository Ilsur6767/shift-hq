import assert from 'node:assert/strict';
import test from 'node:test';
import { agentActors, blocksWalking, chairs, clearWalkingSegment, coffee, demoPeople,
  position, roomAreas, walkingRoute, world, zones } from '../public/world.js';

test('every intended station can be reached through open doorways', () => {
  const targets = [
    world.spawn, ...zones.map(({ approach }) => approach), ...chairs.map(({ approach }) => approach),
    coffee.approach, ...demoPeople.map(({ x, y }) => ({ x, y })),
    ...roomAreas.map(({ x, y, w, h }) => position(x + w * .5, y + h * .85)),
  ];
  for (const from of targets) {
    assert.equal(blocksWalking(from.x, from.y), false);
    for (const to of targets) {
      const path = walkingRoute(from, to);
      assert.deepEqual(path.at(-1), to);
      let previous = from;
      for (const point of path) {
        assert.ok(clearWalkingSegment(previous, point), JSON.stringify({ previous, point }));
        previous = point;
      }
    }
  }
  assert.equal(clearWalkingSegment({ x: 185, y: 145 }, { x: 220, y: 145 }), false);
});

test('active agents patrol without crossing solid tiles, while offline agents stay put', () => {
  const activeAgent = { id: 'connected-agent', reported: 'idle' };
  const agents = [activeAgent, { id: 'real-reviewer', reported: 'working' },
    { id: 'offline-guide', reported: 'offline' }, { id: 'paused', reported: 'paused' }];
  const positions = new Map(agents.map(({ id }) => [id, new Set()]));
  for (let time = 0; time <= 160_000; time += 17) {
    for (const { id, x, y } of agentActors(agents, time)) {
      assert.equal(blocksWalking(x, y), false, JSON.stringify({ id, time, x, y }));
      positions.get(id).add(`${x},${y}`);
    }
  }
  assert.ok(positions.get(activeAgent.id).size > 60);
  assert.ok(positions.get('real-reviewer').size > 60);
  assert.equal(positions.get('offline-guide').size, 1);
  assert.equal(positions.get('paused').size, 1);
});
