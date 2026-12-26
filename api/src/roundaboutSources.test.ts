import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combineRoundaboutSources, osrmRoundaboutPreview } from './roundaboutSources.js';
import type { RoundaboutTulip } from './tulip.js';

const origin: [number, number] = [5, 52];
const point = (east: number, north: number): [number, number] =>
  [origin[0] + east / (111320 * Math.cos(origin[1] * Math.PI / 180)), origin[1] + north / 111320];

test('builds a partial OSRM preview with reported off-route bearings', () => {
  const tulip: RoundaboutTulip = {
    kind: 'roundabout', turnAngle: 90, entryLocation: origin, exitLocation: point(10, 10),
    bearingBefore: 0, bearingAfter: 90,
    routeGeometry: [origin, point(0, 10), point(10, 10)],
    routeIntersections: [
      { location: origin, bearings: [0, 180], in: 1, out: 0 },
      { location: point(0, 10), bearings: [90, 180, 270], in: 1, out: 0 },
    ],
  };
  const preview = osrmRoundaboutPreview(tulip);
  assert.ok(preview);
  assert.equal(preview.arms.length, 1);
  assert.ok(preview.arms[0].end[0] < preview.arms[0].start[0]);
  assert.equal(osrmRoundaboutPreview({ ...tulip, routeIntersections: undefined }), null);
  assert.equal(osrmRoundaboutPreview({ ...tulip, routeIntersections: [{ location: origin, bearings: [90], in: 0, out: 5 }] }), null);
  assert.equal(osrmRoundaboutPreview({ ...tulip, routeIntersections: [{ location: point(80, 80), bearings: [0, 180], in: 1, out: 0 }] }), null);
  assert.equal(osrmRoundaboutPreview({ ...tulip, exitLocation: point(100, 100) }), null);
});

test('keeps overpass arms, adds only unambiguous OSRM arms, and warns about differences', () => {
  const topology: NonNullable<RoundaboutTulip['topology']> = {
    ring: [[0, 0], [0, 10], [10, 10], [10, 0]],
    arms: [
      { ringIndex: 0, points: [[0, -4], [0, -8], [0, -12], [0, -16], [0, -20], [0, -24]] },
      { ringIndex: 2, points: [[14, 10], [18, 10], [22, 10], [26, 10], [30, 10], [34, 10]] },
    ],
    entryArm: 0, exitArm: 1,
  };
  const preview: NonNullable<RoundaboutTulip['osrmPreview']> = {
    route: [[0, 0], [0, 10], [10, 10]], entry: [0, -20], exit: [30, 10],
    arms: [{ start: [0, 10], end: [-16, 10] }, { start: [100, 100], end: [110, 100] }],
  };
  const result = combineRoundaboutSources(topology, preview);
  assert.equal(result.topology.arms.length, 3);
  assert.equal(topology.arms.length, 2);
  assert.equal(result.topology.arms[2].ringIndex, 1);
  assert.match(result.warning, /1 OSRM bearing-only road\(s\) added; 1 could not be matched/);
});

test('reports unmatched Overpass and ambiguous OSRM roads without adding guesses', () => {
  const topology: NonNullable<RoundaboutTulip['topology']> = {
    ring: [[0, 0], [0, 10], [10, 10], [10, 0]],
    arms: [
      { ringIndex: 0, points: [[0, -4], [0, -8], [0, -12], [0, -16], [0, -20], [0, -24]] },
      { ringIndex: 1, points: [[-4, 10], [-8, 10], [-12, 10], [-16, 10], [-20, 10], [-24, 10]] },
      { ringIndex: 2, points: [[14, 10], [18, 10], [22, 10], [26, 10], [30, 10], [34, 10]] },
    ],
    entryArm: 0, exitArm: 2,
  };
  const preview: NonNullable<RoundaboutTulip['osrmPreview']> = {
    route: [[0, 0], [0, 10], [10, 10]], entry: [0, -20], exit: [30, 10],
    arms: [{ start: [0, 10], end: [-16, 10] }, { start: [5, 10], end: [5, 20] }],
  };
  const matched = combineRoundaboutSources(topology, preview);
  assert.equal(matched.topology.arms.length, 3);
  assert.match(matched.warning, /0 OSRM bearing-only road\(s\) added; 1 could not be matched; 0 Overpass/);
  const unmatched = combineRoundaboutSources(topology, { ...preview, arms: [] });
  assert.match(unmatched.warning, /1 Overpass road\(s\) on the driven arc/);
});
