import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionGeometry } from '../.test-build/tulipGeometry.js';

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} should be near ${expected}`);
}

test('creates only reported arms, with incoming dot and chosen outgoing arrow', () => {
  const geometry = junctionGeometry({ bearings: [0, 90, 180, 270], incoming: 2, outgoing: 3 });
  assert.equal(geometry.points.length, 5);
  assert.deepEqual(geometry.paths, [[0, 1], [0, 2], [0, 3], [0, 4]]);
  assert.deepEqual(geometry.points[geometry.start], { x: 50, y: 85 });
  near(geometry.points[geometry.arrow].x, 15);
  near(geometry.points[geometry.arrow].y, 50);
});

test('preserves oblique bearings and rotation for many arms', () => {
  const first = junctionGeometry({ bearings: [10, 55, 100, 145, 190, 235, 280], incoming: 4, outgoing: 1 });
  const rotated = junctionGeometry({ bearings: [80, 125, 170, 215, 260, 305, 350], incoming: 4, outgoing: 1 });
  assert.equal(first.paths.length, 7);
  assert.deepEqual(first.paths, rotated.paths);
  first.points.forEach((point, index) => {
    near(point.x, rotated.points[index].x);
    near(point.y, rotated.points[index].y);
  });

  near(first.points[first.arrow].x, 50 + 35 * Math.sin(3 * Math.PI / 4));
  near(first.points[first.arrow].y, 50 - 35 * Math.cos(Math.PI / 4));
});

test('uses three measured segments for curved arms while keeping missing arms straight', () => {
  const geometry = junctionGeometry({
    bearings: [0, 90, 180], incoming: 2, outgoing: 0,
    arms: [
      { source: 'osrm', points: [[0, 8], [2, 16], [6, 23]] },
      null,
      { source: 'openstreetmap', points: [[0, -8], [-1, -16], [-4, -23]] },
    ],
  });
  assert.deepEqual(geometry.paths.map((path) => path.length), [4, 2, 4]);
  assert.ok(geometry.points[geometry.arrow].x > 50);
  assert.ok(geometry.points[geometry.start].x < 50);
  assert.equal(geometry.arrow, geometry.paths[0].at(-1));
  assert.equal(geometry.start, geometry.paths[2].at(-1));
});
