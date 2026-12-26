import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkpointTulip, generateTulip, markerTulip } from './tulip.js';

const location: [number, number] = [5, 52];
const intersection = { location, bearings: [0, 90, 180, 270], entry: [true, false, false, true], in: 2, out: 3 };

test('preserves all OSRM bearings including restricted arms and route indices', () => {
  assert.deepEqual(generateTulip('turn', 'left', location, [intersection]), {
    tulip: { bearings: [0, 90, 180, 270], incoming: 2, outgoing: 3 }, diagramReason: null,
  });
});

test('rejects missing, inconsistent, incomplete and unsupported situations', () => {
  for (const candidate of [
    undefined, [], [{ ...intersection, location: [5.1, 52] }],
    [{ ...intersection, bearings: [0, 90, 90, 270] }],
    [{ ...intersection, entry: [true] }],
    [{ ...intersection, out: 1 }],
    [{ ...intersection, in: 3 }],
    [{ ...intersection, out: 9 }],
    [{ ...intersection, bearings: [0, 90, 180, 360] }],
  ]) {
    const result = generateTulip('turn', 'left', location, candidate);
    assert.equal(result.tulip, null);
    assert.ok(result.diagramReason);
  }
  assert.equal(generateTulip('roundabout', 'left', location, [intersection]).tulip, null);
  assert.equal(generateTulip('depart', undefined, location, [intersection]).tulip, null);
  assert.equal(generateTulip('turn', 'uturn', location, [intersection]).tulip, null);
});

test('renders only reported arms for straight road name changes and joining roads', () => {
  const twoRoads = { location, bearings: [0, 180], entry: [true, false], in: 1, out: 0 };
  assert.deepEqual(generateTulip('new name', 'straight', location, [twoRoads]).tulip,
    { bearings: [0, 180], incoming: 1, outgoing: 0 });
  const joiningRoad = { location, bearings: [0, 135, 180], entry: [true, true, false], in: 2, out: 0 };
  assert.deepEqual(generateTulip('new name', 'straight', location, [joiningRoad]).tulip,
    { bearings: [0, 135, 180], incoming: 2, outgoing: 0 });
  assert.ok(generateTulip('turn', 'left', location, [twoRoads]).tulip);
});

test('accepts intersection details for ramps, merges, and other supported maneuvers', () => {
  for (const type of ['merge', 'on ramp', 'off ramp', 'ramp', 'notification', 'roundabout turn']) {
    assert.ok(generateTulip(type, 'right', location, [intersection]).tulip, type);
    assert.equal(generateTulip(type, 'right', location, []).tulip, null);
  }
});

test('explains why junction diagrams are unavailable', () => {
  assert.match(generateTulip('turn', 'left', location, []).diagramReason ?? '', /intersection details/);
  assert.match(generateTulip('turn', 'left', location, [{ ...intersection, location: [6, 52] }]).diagramReason ?? '', /location/);
  assert.match(generateTulip('turn', 'left', location, [{ ...intersection, bearings: [0, 0] }]).diagramReason ?? '', /bearings/);
  assert.match(generateTulip('turn', 'left', location, [{ ...intersection, entry: [] }]).diagramReason ?? '', /access/);
  assert.match(generateTulip('turn', 'left', location, [{ ...intersection, out: 1 }]).diagramReason ?? '', /not permitted/);
});

test('normalizes checkpoint bearings and rejects sharp changes or invalid marker bearings', () => {
  assert.deepEqual(checkpointTulip(350, 10, true), { kind: 'marker', marker: 'checkpoint', turnAngle: 20 });
  assert.deepEqual(checkpointTulip(10, 350, true), { kind: 'marker', marker: 'checkpoint', turnAngle: -20 });
  assert.equal(checkpointTulip(0, 46, true), null);
  assert.equal(checkpointTulip(0, 0, false), null);
  assert.equal(markerTulip('start', 360), null);
});
