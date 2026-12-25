import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchOsmArms, routeArm } from './roadGeometry.js';
import { generateInstructions } from './instructions.js';

const origin: [number, number] = [5, 52];
const point = (east: number, north: number): [number, number] =>
  [origin[0] + east / (111320 * Math.cos(origin[1] * Math.PI / 180)), origin[1] + north / 111320];
const north = [origin, point(0, 10), point(3, 20), point(8, 30)];
const south = [origin, point(0, -10), point(-2, -20), point(-5, -30)];
const east = [origin, point(10, 0), point(20, 2), point(30, 5)];
const tulip = { bearings: [0, 90, 180], incoming: 2, outgoing: 0 };

test('samples route geometry outward and rejects insufficient or mismatched geometry', () => {
  const arm = routeArm(origin, { type: 'LineString', coordinates: [...south].reverse() }, true, 180);
  assert.equal(arm?.source, 'osrm');
  assert.equal(arm?.points.length, 6);
  assert.ok((arm?.points[5][0] ?? 0) < -1);
  assert.ok(Math.abs(Math.hypot(...(arm?.points[0] ?? [0, 0])) - 4) < 0.01);
  assert.ok(Math.hypot(...(arm?.points[5] ?? [0, 0])) <= 24.01);
  assert.equal(routeArm(origin, { type: 'LineString', coordinates: north }, false, 180), null);
  assert.equal(routeArm(origin, { type: 'LineString', coordinates: north.slice(0, 2) }, false, 0), null);
});

test('matches unselected OSM road shapes uniquely by node and bearing', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8, 9, 10], geometry: east },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.deepEqual(arms.map((arm) => arm?.source), ['openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.ok((arms[1]?.points[5][1] ?? 0) > 0);
  assert.equal(matchOsmArms(origin, tulip, [...ways, { nodes: [1, 11, 12, 13], geometry: east }])[1], null);
  assert.ok(matchOsmArms(origin, tulip, [...ways, { nodes: [99, 100], geometry: [point(2, 0), point(30, 0)] }]).every((arm) => arm === null));
});

test('follows an untaken road across split ways and nearby shape nodes', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8, 9], geometry: [origin, point(2, 0), point(10, 0)] },
    { nodes: [9, 10, 11], geometry: [point(10, 0), point(20, 2), point(30, 5)] },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.deepEqual(arms.map((arm) => arm?.source), ['openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.equal(arms[1]?.points.length, 6);
  assert.ok((arms[1]?.points[5][1] ?? 0) > 2);
});

test('does not guess at another junction or continue through a branch', () => {
  const ways = [
    { nodes: [1, 2, 3, 4], geometry: north },
    { nodes: [1, 5, 6, 7], geometry: south },
    { nodes: [1, 8], geometry: [origin, point(10, 0)] },
    { nodes: [8, 9], geometry: [point(10, 0), point(30, 5)] },
    { nodes: [8, 10], geometry: [point(10, 0), point(30, -5)] },
  ];
  const arms = matchOsmArms(origin, tulip, ways);
  assert.ok(arms[0]);
  assert.equal(arms[1], null);
  assert.ok(arms[2]);
  const nearbyJunction = [
    { nodes: [20, 21], geometry: [point(2, 2), point(4, 20)] },
    { nodes: [20, 22], geometry: [point(2, 2), point(20, 4)] },
    { nodes: [20, 23], geometry: [point(2, 2), point(-20, 4)] },
  ];
  assert.ok(matchOsmArms(origin, tulip, [...ways, ...nearbyJunction]).every((arm) => arm === null));
});

test('uses the preceding and current OSRM step for selected arms', () => {
  const result = generateInstructions([{ steps: [
    { distance: 30, maneuver: { type: 'depart', location: south.at(-1), bearing_after: 0 },
      geometry: { type: 'LineString', coordinates: [...south].reverse() } },
    { distance: 30, maneuver: { type: 'turn', modifier: 'straight', location: origin },
      intersections: [{ location: origin, bearings: [0, 90, 180], entry: [true, true, false], in: 2, out: 0 }],
      geometry: { type: 'LineString', coordinates: north } },
    { distance: 0, maneuver: { type: 'arrive', location: north.at(-1), bearing_before: 0 } },
  ] }], 2);
  const junction = result?.[1].tulip;
  assert.ok(junction && !('kind' in junction));
  assert.deepEqual(junction.arms?.map((arm) => arm?.source ?? null), ['osrm', null, 'osrm']);
});
