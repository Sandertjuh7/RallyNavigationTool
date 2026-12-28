import assert from 'node:assert/strict';
import { test } from 'node:test';
import { complexJunctionGeometry, isComplexJunctionTulip, isRoundaboutArmGroups, junctionGeometry, mappedRoundaboutGeometry, roundaboutProjection, unrelatedRouteCrossings } from '../.test-build/tulipGeometry.js';

test('projects a connected turn with the routed path distinct from the surrounding roads', () => {
  const tulip = { kind: 'complex-junction',
    roads: [[[0, 0], [0, -20]], [[0, 0], [0, 12]], [[0, 0], [20, 0]],
      [[0, 12], [0, 30]], [[0, 12], [-20, 12]]],
    route: [[0, -20], [0, 0], [0, 12], [-20, 12]],
  };
  assert.ok(isComplexJunctionTulip(tulip));
  const geometry = complexJunctionGeometry(tulip);
  assert.equal(geometry.roads.length, tulip.roads.length);
  assert.ok(geometry.route.at(-1)[0] < geometry.route[1][0]);
  assert.ok(geometry.route[0][1] > geometry.route.at(-1)[1]);
  assert.ok([...geometry.roads.flat(), ...geometry.route].every(([x, y]) =>
    x >= 10 - 1e-8 && x <= 90 + 1e-8 && y >= 10 - 1e-8 && y <= 90 + 1e-8));
  assert.equal(isComplexJunctionTulip({ ...tulip, route: [[0, 0], [0, 0]] }), false);
  assert.equal(isComplexJunctionTulip({ ...tulip, roads: [[[Infinity, 0], [0, 0]]] }), false);
});

test('separates unrelated crossings without masking connected junctions or overlapping route segments', () => {
  const route = [[50, 10], [50, 90]];
  assert.deepEqual(unrelatedRouteCrossings([[[10, 50], [90, 50]]], route), [[50, 50]]);
  assert.deepEqual(unrelatedRouteCrossings([[[50, 50], [90, 50]]],
    [[50, 10], [50, 50], [50, 90]]), []);
  assert.deepEqual(unrelatedRouteCrossings([[[50, 20], [50, 80]]], route), []);
  assert.deepEqual(unrelatedRouteCrossings([
    [[10, 50], [90, 50]], [[50, 50], [75, 75]],
  ], route), []);
  assert.deepEqual(unrelatedRouteCrossings([[[10, 50], [90, 50]]],
    [[50, 10], [50, 50], [50, 90]]), []);
  assert.deepEqual(unrelatedRouteCrossings([
    [[10, 50], [90, 50]], [[10, 52], [90, 52]],
  ], route), []);
  assert.deepEqual(unrelatedRouteCrossings([
    [[10, 50], [90, 50]], [[50, 10], [50, 90]],
  ], route), [[50, 50]]);
  assert.deepEqual(unrelatedRouteCrossings([[[50, 50], [50, 50]]], route), []);
  assert.deepEqual(unrelatedRouteCrossings([[[10, 50], [90, 50]]],
    [[50, 10], [50, 90], [50, 90]]), [[50, 50]]);
  assert.deepEqual(unrelatedRouteCrossings([[[10, 50], [90, 50]]],
    [[10, 49], [90, 51]]), []);
  assert.deepEqual(unrelatedRouteCrossings([
    [[10, 30], [90, 30]], [[10, 70], [90, 70]],
  ], route), [[50, 30], [50, 70]]);
});

test('mapped roundabouts keep a small ring and readable arms at different map scales', () => {
  for (const radius of [5, 50, 150]) {
    const ring = [[0, -radius], [radius, 0], [0, radius], [-radius, 0]];
    const arm = (ringIndex, dx, dy) => ({
      ringIndex, points: Array.from({ length: 6 }, (_, index) =>
        [ring[ringIndex][0] + dx * (index + 1), ring[ringIndex][1] + dy * (index + 1)]),
    });
    const geometry = mappedRoundaboutGeometry({
      ring, arms: [arm(0, 0, -1), arm(1, 1, 0), arm(2, 0, 1)], entryArm: 0, exitArm: 1,
    });
    near(Math.hypot(...geometry.ring[0]), 14);
    for (const path of geometry.arms) near(Math.hypot(path.at(-1)[0] - path[0][0], path.at(-1)[1] - path[0][1]), 17);
    const entry = geometry.arms[geometry.entryArm];
    const projected = roundaboutProjection([...geometry.ring, ...geometry.arms.flat()], entry.at(-1), entry.at(-2), 1);
    near(Math.hypot(projected.points[0][0] - projected.points[32][0], projected.points[0][1] - projected.points[32][1]), 28);
  }
});

test('paired carriageways become one line without losing the entry or exit', () => {
  const ring = [[0, -10], [4, -9], [10, 0], [0, 10], [-10, 0]];
  const arm = (ringIndex, dx, dy) => ({
    ringIndex, points: Array.from({ length: 6 }, (_, i) =>
      [ring[ringIndex][0] + dx * (i + 1), ring[ringIndex][1] + dy * (i + 1)]),
  });
  const geometry = mappedRoundaboutGeometry({
    ring, arms: [arm(0, 0, -2), arm(1, 0, -2), arm(2, 2, 0), arm(3, 0, 2)],
    entryArm: 0, exitArm: 2, pairedArms: [[0, 1]],
  });
  assert.equal(geometry.arms.length, 3);
  assert.equal(geometry.entryArm, 0);
  assert.equal(geometry.exitArm, 1);
  near(Math.hypot(...geometry.arms[0][0]), 14);
  near(geometry.arms[0][0][0], 0);
  near(geometry.arms[0][0][1], -14);
});

test('grouped roundabout carriageways render once and retain the selected exit', () => {
  const ring = [[0, -10], [10, 0], [9, 3], [8, 6], [0, 10]];
  const arm = (ringIndex, dx, dy) => ({
    ringIndex, points: Array.from({ length: 6 }, (_, index) =>
      [ring[ringIndex][0] + dx * (index + 1), ring[ringIndex][1] + dy * (index + 1)]),
  });
  const topology = { ring, arms: [
    arm(0, 0, -4), arm(1, 4, 0), arm(2, 4, 0), arm(3, 4, 0), arm(4, 0, 4),
  ], entryArm: 0, exitArm: 2, groupedArms: [[1, 2, 3]] };
  assert.ok(isRoundaboutArmGroups(topology, 5, 0, 2));
  const geometry = mappedRoundaboutGeometry(topology);
  assert.equal(geometry.arms.length, 3);
  assert.equal(geometry.exitArm, 1);
  assert.ok(geometry.arms[geometry.exitArm][1][0] > 30);
  assert.equal(isRoundaboutArmGroups({ groupedArms: [[0, 2]] }, 5, 0, 2), false);
  assert.equal(isRoundaboutArmGroups({ pairedArms: [[1, 2]], groupedArms: [[2, 3]] }, 5, 0, 4), false);
  assert.equal(isRoundaboutArmGroups({ groupedArms: [[1, 1]] }, 5, 0, 4), false);
});

test('paired roads use their outer mapped direction so opposite roads look straight', () => {
  const ring = [[-4, -9], [3, -10], [4, 9], [-3, 10], [10, 0], [-10, 0]];
  const arm = (ringIndex, dx, dy) => ({
    ringIndex, points: Array.from({ length: 6 }, (_, index) =>
      [ring[ringIndex][0] + dx * (index + 1), ring[ringIndex][1] + dy * (index + 1)]),
  });
  const geometry = mappedRoundaboutGeometry({
    ring, arms: [
      arm(0, 0, -4), arm(1, 0, -4), arm(2, 0, 4), arm(3, 0, 4),
      arm(4, 4, 0), arm(5, -4, 0),
    ],
    pairedArms: [[0, 1], [2, 3]], entryArm: 1, exitArm: 3,
  });
  assert.equal(geometry.arms.length, 4);
  assert.equal(geometry.entryArm, 0);
  assert.equal(geometry.exitArm, 1);
  near(geometry.arms[0][0][0], 0);
  near(geometry.arms[1][0][0], 0);
  near(geometry.arms[0][0][1], -14);
  near(geometry.arms[1][0][1], 14);
  const entry = geometry.arms[geometry.entryArm];
  const projected = roundaboutProjection([...geometry.ring, ...geometry.arms.flat()], entry[1], entry[0], 1);
  const exitEnd = projected.points[64 + geometry.exitArm * 2 + 1];
  near(exitEnd[0], 50);
  assert.ok(exitEnd[1] < projected.startY);
});

test('paired road direction lies between the two outward carriageway directions', () => {
  const ring = [[-3, -10], [3, -10], [10, 0], [0, 10], [-10, 0]];
  const arm = (ringIndex, degrees) => ({
    ringIndex, points: Array.from({ length: 6 }, (_, index) => {
      const angle = degrees * Math.PI / 180;
      return [ring[ringIndex][0] + 4 * (index + 1) * Math.sin(angle),
        ring[ringIndex][1] + 4 * (index + 1) * Math.cos(angle)];
    }),
  });
  const geometry = mappedRoundaboutGeometry({
    ring, arms: [arm(0, 170), arm(1, 200), arm(2, 90)],
    pairedArms: [[0, 1]], entryArm: 0, exitArm: 2,
  });
  const [x, y] = geometry.arms[0][0];
  near(x, 14 * Math.sin(185 * Math.PI / 180));
  near(y, 14 * Math.cos(185 * Math.PI / 180));
});

test('short or divergent paired geometry retains the connection-based direction', () => {
  const ring = [[0, -10], [4, -9], [10, 0], [0, 10], [-10, 0]];
  const makeArm = (ringIndex, dx, dy) => ({
    ringIndex, points: Array.from({ length: 6 }, (_, index) =>
      [ring[ringIndex][0] + dx * (index + 1), ring[ringIndex][1] + dy * (index + 1)]),
  });
  for (const second of [makeArm(1, 0, -0.5), makeArm(1, 4, -1)]) {
    const geometry = mappedRoundaboutGeometry({
      ring, arms: [makeArm(0, 0, -4), second, makeArm(2, 4, 0)],
      pairedArms: [[0, 1]], entryArm: 0, exitArm: 2,
    });
    assert.ok(geometry.arms[0][0][0] > 0);
    assert.ok(geometry.arms[0][0][1] < 0);
  }
});

test('roundabout arms are straight radial lines and shared-node roads stay distinct', () => {
  const ring = [[0, -10], [10, 0], [0, 10], [-10, 0]];
  const arm = (ringIndex, points) => ({ ringIndex, points });
  const geometry = mappedRoundaboutGeometry({
    ring, arms: [
      arm(0, [[0, -14], [1, -17], [3, -20], [5, -23], [7, -25], [9, -27]]),
      arm(1, [[14, 1], [17, 3], [20, 6], [23, 8], [26, 10], [29, 12]]),
      arm(1, [[14, -1], [17, -3], [20, -6], [23, -8], [26, -10], [29, -12]]),
      arm(2, [[0, 14], [0, 18], [0, 22], [0, 26], [0, 30], [0, 34]]),
    ], entryArm: 0, exitArm: 1,
  });
  assert.equal(geometry.arms.length, 4);
  for (const [start, end] of geometry.arms) {
    near(Math.hypot(...start), 14);
    near(Math.hypot(...end), 31);
    near(start[0] * end[1] - start[1] * end[0], 0);
  }
  assert.notDeepEqual(geometry.arms[1][0], geometry.arms[2][0]);
  assert.ok(geometry.arms[1][0][1] > geometry.arms[2][0][1]);
  const start = geometry.arms[geometry.entryArm].at(-1);
  const next = geometry.arms[geometry.entryArm][0];
  const projected = roundaboutProjection([...geometry.ring, ...geometry.arms.flat()], start, next, 1);
  assert.ok(projected.points.every(([x, y]) => x >= 10 - 1e-8 && x <= 90 + 1e-8 && y >= 10 - 1e-8 && y <= 90 + 1e-8));
});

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

test('places mapped left and right arrows correctly for three to six road arms', () => {
  for (const bearings of [[30, 180, 330], [90, 180, 270], [0, 90, 180, 270],
    [0, 60, 120, 180, 270], [0, 50, 100, 180, 230, 280]]) {
    const incoming = bearings.indexOf(180);
    const arms = bearings.map((bearing) => ({
      source: 'openstreetmap',
      points: Array.from({ length: 6 }, (_, index) => {
        const distance = 4 * (index + 1);
        const angle = bearing * Math.PI / 180;
        return [distance * Math.sin(angle), distance * Math.cos(angle)];
      }),
    }));
    for (const right of [true, false]) {
      const outgoing = bearings.findIndex((bearing) => right ? bearing < 180 && bearing > 0 : bearing > 180);
      const geometry = junctionGeometry({ bearings, incoming, outgoing, arms });
      checkLayout(geometry, incoming, outgoing);
      const x = geometry.points[geometry.arrow].x;
      assert.ok(right ? x > 50 : x < 50, `${bearings}: arrow x=${x}`);
    }
  }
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
