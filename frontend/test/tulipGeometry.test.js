import assert from 'node:assert/strict';
import { test } from 'node:test';
import { junctionGeometry, roundaboutProjection } from '../.test-build/tulipGeometry.js';

test('roundabout projection keeps right-hand roads on the right and within the diagram', () => {
  for (const [start, next, right] of [
    [[0, -20], [0, 0], [100, 0]],
    [[-20, 0], [0, 0], [0, -100]],
  ]) {
    const { points, startY } = roundaboutProjection([start, next, right], start, next);
    near(points[0][0], 50);
    near(points[0][1], startY);
    near(points[1][0], 50);
    assert.ok(points[1][1] < startY);
    assert.ok(points[2][0] > 50 && points[2][0] <= 90);
    for (const [x, y] of points) assert.ok(x >= 10 && x <= 90 && y >= 10 && y <= 90);
  }
});

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} should be near ${expected}`);
}

function checkLayout(geometry, incoming, outgoing) {
  const start = geometry.points[geometry.start];
  const path = geometry.paths[incoming];
  const next = geometry.points[path[path.length - 2]];
  near(start.x, 50);
  assert.ok(start.y <= 80 + 1e-8);
  near(next.x, 50);
  assert.ok(next.y < start.y);
  assert.equal(geometry.arrow, geometry.paths[outgoing].at(-1));
  for (const point of geometry.points) {
    assert.ok(point.x >= 10 - 1e-8 && point.x <= 90 + 1e-8);
    assert.ok(point.y >= 10 - 1e-8 && point.y <= 90 + 1e-8);
  }
}

test('places the dot low and renders six straight segments for each fallback arm', () => {
  const geometry = junctionGeometry({ bearings: [0, 90, 180, 270], incoming: 2, outgoing: 3 });
  assert.deepEqual(geometry.paths.map((path) => path.length), [7, 7, 7, 7]);
  checkLayout(geometry, 2, 3);
  near(geometry.points[geometry.start].y, 80);
  near(geometry.points[geometry.arrow].y, 45);
  near(geometry.points[geometry.paths[0].at(-1)].y, 10);
  assert.ok(geometry.points[geometry.arrow].x < 50);
});

test('preserves relative geometry under a rotation of all bearings', () => {
  const first = junctionGeometry({ bearings: [10, 55, 100, 145, 190, 235, 280], incoming: 4, outgoing: 1 });
  const rotated = junctionGeometry({ bearings: [80, 125, 170, 215, 260, 305, 350], incoming: 4, outgoing: 1 });
  checkLayout(first, 4, 1);
  assert.deepEqual(first.paths, rotated.paths);
  first.points.forEach((point, index) => {
    near(point.x, rotated.points[index].x);
    near(point.y, rotated.points[index].y);
  });
});

test('rotates a curved incoming approach and all other arms together', () => {
  const geometry = junctionGeometry({
    bearings: [0, 90, 180], incoming: 2, outgoing: 0,
    arms: [
      { source: 'osrm', points: [[0, 4], [0, 8], [1, 12], [2, 16], [4, 20], [6, 23]] },
      null,
      { source: 'openstreetmap', points: [[0, -4], [0, -8], [-1, -12], [-1, -16], [-2, -20], [-4, -23]] },
    ],
  });
  assert.deepEqual(geometry.paths.map((path) => path.length), [7, 7, 7]);
  checkLayout(geometry, 2, 0);
  const incoming = geometry.paths[2].map((index) => geometry.points[index]);
  assert.ok(Math.abs(incoming[0].x - 50) > 1);
  const outgoing = geometry.paths[0].map((index) => geometry.points[index]);
  assert.notEqual(outgoing[2].x, outgoing[3].x);
});

test('accepts earlier three-sample arms while keeping the start horizontally centred', () => {
  const geometry = junctionGeometry({
    bearings: [0, 180], incoming: 1, outgoing: 0,
    arms: [null, { source: 'osrm', points: [[0, -8], [0, -16], [-2, -24]] }],
  });
  assert.deepEqual(geometry.paths.map((path) => path.length), [7, 4]);
  checkLayout(geometry, 1, 0);
});

test('moves the dot higher when a curved junction needs the space', () => {
  const geometry = junctionGeometry({
    bearings: [0, 90, 180], incoming: 2, outgoing: 1,
    arms: [
      null, null,
      { source: 'osrm', points: [[0, -4], [0, -8], [0, -12], [4, -16], [8, -16], [12, -16]] },
    ],
  });
  checkLayout(geometry, 2, 1);
  assert.ok(geometry.points[geometry.start].y < 79);
  assert.ok(geometry.points.some((point) => point.y > geometry.points[geometry.start].y));
});
