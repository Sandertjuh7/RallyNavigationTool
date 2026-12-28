import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRoute, parseRouteFile, routeFileName, serializeRoute } from '../.test-build/routeFile.js';
import { isComplexJunctionTulip } from '../.test-build/tulipGeometry.js';

const isTulip = (value) => typeof value === 'object' && value !== null && value.kind === 'marker';
const waypoints = [{ latitude: 52, longitude: 5 }, { latitude: 52.1, longitude: 5.1 }];
const route = {
  geometry: { type: 'LineString', coordinates: [[5, 52], [5.1, 52.1]] },
  distance: 1000, duration: 100,
  instructions: [
    { type: 'depart', text: 'Start.', location: [5, 52], distanceFromStart: 0, distanceToNext: 1000,
      warning: false, tulip: { kind: 'marker', marker: 'start', turnAngle: 0 }, diagramReason: null },
    { type: 'arrive', text: 'Finish.', location: [5.1, 52.1], distanceFromStart: 1000, distanceToNext: 0,
      warning: false, tulip: null, diagramReason: 'Diagram unavailable.' },
  ],
};

test('export and import preserve waypoints, route, instructions, diagrams and warnings', () => {
  const json = serializeRoute(route, waypoints.map((point, id) => ({ ...point, id })));
  const result = parseRouteFile(json, isTulip);
  assert.deepEqual(result, { format: 'rally-navigation-route', version: 1, waypoints, route });
});

test('preserves a connected-junction diagram when exporting and importing', () => {
  const saved = structuredClone(route);
  saved.instructions[1].tulip = { kind: 'complex-junction',
    roads: [[[0, 0], [0, -20]], [[0, 0], [0, 10]], [[0, 10], [-20, 10]]],
    route: [[0, -20], [0, 0], [0, 10], [-20, 10]],
  };
  const parsed = parseRouteFile(serializeRoute(saved, waypoints),
    (value) => isTulip(value) || isComplexJunctionTulip(value));
  assert.deepEqual(parsed.route, saved);
});

test('rejects invalid files, unsupported versions and malformed route data', () => {
  assert.throws(() => parseRouteFile('{', isTulip), /not valid JSON/);
  const saved = JSON.parse(serializeRoute(route, waypoints));
  assert.throws(() => parseRouteFile(JSON.stringify({ ...saved, version: 2 }), isTulip), /not a supported/);
  assert.throws(() => parseRouteFile(JSON.stringify({ ...saved, waypoints: [{ latitude: 91, longitude: 5 }, waypoints[1]] }), isTulip), /invalid or incomplete/);
  assert.throws(() => parseRouteFile(JSON.stringify({ ...saved, waypoints: [waypoints[0]] }), isTulip), /invalid or incomplete/);
  const broken = structuredClone(saved);
  broken.route.instructions[0].tulip = { kind: 'bad' };
  assert.throws(() => parseRouteFile(JSON.stringify(broken), isTulip), /invalid or incomplete/);
  broken.route.instructions[0].tulip = null;
  broken.route.geometry.coordinates[0][0] = 181;
  assert.equal(isRoute(broken.route, isTulip), false);
});

test('preserves header metadata and accepts older files without it', () => {
  const header = { title: 'Weekend rally', start: 'Boxtel (Main Street)', finish: 'Vught (Park Road)' };
  const saved = parseRouteFile(serializeRoute(route, waypoints, header), isTulip);
  assert.deepEqual(saved.header, header);
  assert.equal(parseRouteFile(serializeRoute(route, waypoints), isTulip).header, undefined);
  const invalid = JSON.parse(serializeRoute(route, waypoints, header));
  invalid.header.start = 42;
  assert.throws(() => parseRouteFile(JSON.stringify(invalid), isTulip), /invalid roadbook header/);
});

test('uses a safe title for exported filenames and falls back when empty', () => {
  assert.equal(routeFileName('  Sunday Rally  '), 'Sunday Rally.json');
  assert.equal(routeFileName(''), 'rally-route.json');
  assert.equal(routeFileName('   '), 'rally-route.json');
  assert.equal(routeFileName('..'), 'rally-route.json');
  assert.equal(routeFileName('Route / 1.json'), 'Route _ 1.json');
  assert.equal(routeFileName('CON'), '_CON.json');
  assert.ok(new TextEncoder().encode(routeFileName('🚗'.repeat(160))).length <= 225);
});
