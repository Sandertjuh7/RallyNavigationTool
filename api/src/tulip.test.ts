import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkpointTulip, generateTulip, markerTulip } from './tulip.js';

const location: [number, number] = [5, 52];
const intersection = { location, bearings: [0, 90, 180, 270], entry: [true, false, false, true], in: 2, out: 3 };

test('preserves all OSRM bearings including restricted arms and route indices', () => {
  assert.deepEqual(generateTulip('turn', 'left', location, [intersection]), {
    bearings: [0, 90, 180, 270], incoming: 2, outgoing: 3,
  });
});

test('rejects missing, inconsistent, incomplete and unsupported situations', () => {
  for (const candidate of [
    undefined, [], [{ ...intersection, location: [5.1, 52] }],
    [{ ...intersection, bearings: [0, 90], entry: [true, true], in: 0, out: 1 }],
    [{ ...intersection, bearings: [0, 90, 90, 270] }],
    [{ ...intersection, entry: [true] }],
    [{ ...intersection, out: 1 }],
    [{ ...intersection, in: 3 }],
    [{ ...intersection, out: 9 }],
    [{ ...intersection, bearings: [0, 90, 180, 360] }],
  ]) assert.equal(generateTulip('turn', 'left', location, candidate), null);
  assert.equal(generateTulip('roundabout', 'left', location, [intersection]), null);
  assert.equal(generateTulip('depart', undefined, location, [intersection]), null);
  assert.equal(generateTulip('turn', 'uturn', location, [intersection]), null);
});

test('normalizes checkpoint bearings and rejects sharp changes or invalid marker bearings', () => {
  assert.deepEqual(checkpointTulip(350, 10, true), { kind: 'marker', marker: 'checkpoint', turnAngle: 20 });
  assert.deepEqual(checkpointTulip(10, 350, true), { kind: 'marker', marker: 'checkpoint', turnAngle: -20 });
  assert.equal(checkpointTulip(0, 46, true), null);
  assert.equal(checkpointTulip(0, 0, false), null);
  assert.equal(markerTulip('start', 360), null);
});
