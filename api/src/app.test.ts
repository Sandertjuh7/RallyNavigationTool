import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { after, before, test } from 'node:test';
import { createApp } from './app.js';

let api: Server;
let upstream: Server;
let apiUrl: string;
let upstreamPath = '';
let upstreamStatus = 200;
let upstreamBody: unknown;
let overpassBody: unknown = { elements: [] };
let overpassStatus = 200;
let overpassQuery = '';
let overpassQueries: string[] = [];
let expandedOverpassBody: unknown | undefined;
let expandedOverpassStatus = 200;
const points = [{ latitude: 52.1, longitude: 5.2 }, { latitude: 52.2, longitude: 5.3 }];
const validRoute = {
  code: 'Ok',
  routes: [{
    geometry: { type: 'LineString', coordinates: [[5.2, 52.1], [5.3, 52.2]] },
    distance: 1200, duration: 90,
    legs: [{ steps: [
      { distance: 200, name: 'Main Street', maneuver: { type: 'depart', location: [5.2, 52.1], bearing_after: 0 } },
      { distance: 1000, name: 'Park Road', maneuver: { type: 'turn', modifier: 'left', location: [5.25, 52.15] },
        intersections: [{ location: [5.25, 52.15], bearings: [0, 90, 180, 270], entry: [true, true, false, true], in: 2, out: 3 }] },
      { distance: 0, name: 'Park Road', maneuver: { type: 'arrive', location: [5.3, 52.2], bearing_before: 270 } },
    ] }],
  }],
};

async function listen(server: Server): Promise<string> {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test server address');
  return `http://127.0.0.1:${address.port}`;
}

before(async () => {
  upstream = createServer((request, response) => {
    if (request.url === '/overpass') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        overpassQuery = new URLSearchParams(Buffer.concat(chunks).toString()).get('data') ?? '';
        overpassQueries.push(overpassQuery);
        const expanded = overpassQuery.includes('around:100,');
        response.writeHead(expanded ? expandedOverpassStatus : overpassStatus, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(expanded && expandedOverpassBody !== undefined ? expandedOverpassBody : overpassBody));
      });
      return;
    }
    upstreamPath = request.url ?? '';
    response.writeHead(upstreamStatus, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(upstreamBody));
  });
  const upstreamUrl = await listen(upstream);
  api = createApp(`${upstreamUrl}/osrm`, `${upstreamUrl}/overpass`);
  apiUrl = await listen(api);
});

after(async () => {
  await Promise.all([
    new Promise<void>((resolve, reject) => api.close((error) => error ? reject(error) : resolve())),
    new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve())),
  ]);
});

async function request(body: unknown) {
  return fetch(`${apiUrl}/api/routes`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

test('calculates route using ordered longitude,latitude coordinates and GeoJSON', async () => {
  upstreamBody = validRoute;
  const response = await request({ waypoints: points });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    geometry: validRoute.routes[0].geometry, distance: 1200, duration: 90,
    instructions: [
      { type: 'depart', text: 'Start the route.', location: [5.2, 52.1], distanceFromStart: 0, distanceToNext: 200, warning: false, tulip: { kind: 'marker', marker: 'start', turnAngle: 0 }, diagramReason: null },
      { type: 'turn', text: 'Turn left onto Park Road.', location: [5.25, 52.15], distanceFromStart: 200, distanceToNext: 1000, warning: false,
        tulip: null,
        diagramReason: 'Overpass roads could not all be matched reliably to the route intersection.' },
      { type: 'arrive', text: 'Arrive at the destination.', location: [5.3, 52.2], distanceFromStart: 1200, distanceToNext: 0, warning: false, tulip: { kind: 'marker', marker: 'finish', turnAngle: 0 }, diagramReason: null },
    ],
  });
  assert.equal(upstreamPath, '/osrm/route/v1/driving/5.2,52.1;5.3,52.2?overview=full&geometries=geojson&steps=true');
  assert.ok(overpassQueries.some((query) => /around:50,52\.15,5\.25/.test(query)));
});

test('retries unmatched junctions in a larger area and reports retry failures', async () => {
  const [lon, lat] = [5.25, 52.15];
  const point = (east: number, north: number) => ({
    lon: lon + east / (111320 * Math.cos(lat * Math.PI / 180)), lat: lat + north / 111320,
  });
  const roads = { elements: [[0, 30], [30, 0], [0, -30], [-30, 0]].map(([east, north], index) => ({
    type: 'way', nodes: [1, index + 2], geometry: [point(0, 0), point(east, north)],
  })) };
  upstreamBody = validRoute;
  overpassBody = { elements: roads.elements.slice(0, 3) };
  expandedOverpassBody = roads;
  overpassQueries = [];
  try {
    const response = await request({ waypoints: points });
    const body = await response.json() as { instructions: { tulip: unknown; diagramReason: string | null }[] };
    assert.ok(body.instructions[1].tulip);
    assert.match(body.instructions[1].diagramReason ?? '', /Expanded road matching is experimental/);
    assert.equal(overpassQueries.length, 2);
    assert.match(overpassQueries[0], /around:50,52\.15,5\.25/);
    assert.match(overpassQueries[1], /around:100,52\.15,5\.25/);

    expandedOverpassStatus = 503;
    const failed = await request({ waypoints: points });
    const failedBody = await failed.json() as { instructions: { tulip: unknown; diagramReason: string }[] };
    assert.equal(failed.status, 200);
    assert.equal(failedBody.instructions[1].tulip, null);
    assert.match(failedBody.instructions[1].diagramReason, /expanded lookup failed/);
  } finally {
    expandedOverpassBody = undefined;
    expandedOverpassStatus = 200;
    overpassBody = { elements: [] };
  }
});

test('uses Overpass geometry for all junction arms and reports provider failure', async () => {
  const [lon, lat] = [5.25, 52.15];
  const geometry = (east: number, north: number) => ({
    lon: lon + east / (111320 * Math.cos(lat * Math.PI / 180)), lat: lat + north / 111320,
  });
  const roads = { elements: [
    { type: 'way', nodes: [1, 2, 3], geometry: [geometry(0, 0), geometry(0, 10), geometry(4, 30)] },
    { type: 'way', nodes: [1, 4, 5], geometry: [geometry(0, 0), geometry(3, 0), geometry(10, 0)] },
    { type: 'way', nodes: [5, 10, 11], geometry: [geometry(10, 0), geometry(20, 2), geometry(30, 4)] },
    { type: 'way', nodes: [1, 6, 7], geometry: [geometry(0, 0), geometry(0, -10), geometry(-4, -30)] },
    { type: 'way', nodes: [1, 8, 9], geometry: [geometry(0, 0), geometry(-10, 0), geometry(-30, 4)] },
  ] };
  overpassBody = { elements: [...roads.elements,
    { type: 'way', nodes: [1, 50], geometry: [geometry(0, 0), geometry(-20, 20)], tags: { highway: 'footway' } },
    { type: 'way', nodes: [5, 51], geometry: [geometry(10, 0), geometry(10, 20)], tags: { highway: 'cycleway' } },
  ] };
  upstreamBody = validRoute;
  overpassQueries = [];
  const response = await request({ waypoints: points });
  const body = await response.json() as { instructions: { tulip: { arms: { source: string; points: [number, number][] }[] }; diagramReason: string | null }[] };
  assert.equal(response.status, 200);
  assert.deepEqual(body.instructions[1].tulip.arms.map((arm) => arm.source),
    ['openstreetmap', 'openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.ok(body.instructions[1].tulip.arms[1].points[5][1] > 1);
  assert.equal(body.instructions[1].diagramReason, null);
  assert.equal(overpassQueries.length, 1, 'a matched junction does not trigger an expanded lookup');

  for (const [modifier, out] of [['left', 3], ['right', 1]] as const) {
    const route = structuredClone(validRoute);
    route.routes[0].legs[0].steps[1].maneuver.modifier = modifier;
    route.routes[0].legs[0].steps[1].intersections![0].out = out;
    upstreamBody = route;
    const result = await request({ waypoints: points });
    const data = await result.json() as { instructions: { text: string; tulip: {
      bearings: number[]; incoming: number; outgoing: number; arms: { source: string }[];
    } }[] };
    const instruction = data.instructions[1];
    assert.match(instruction.text, new RegExp(`Turn ${modifier}`));
    assert.equal(instruction.tulip.bearings[instruction.tulip.incoming], 180);
    assert.equal(instruction.tulip.bearings[instruction.tulip.outgoing], out === 3 ? 270 : 90);
    assert.ok(instruction.tulip.arms.every((arm) => arm.source === 'openstreetmap'));
  }
  upstreamBody = validRoute;
  overpassBody = { elements: roads.elements.map((road) => road.nodes[1] === 8
    ? { ...road, nodes: [1, 8], geometry: [geometry(0, 0), geometry(-6, 0)] } : road) };
  const shortResponse = await request({ waypoints: points });
  const shortBody = await shortResponse.json() as { instructions: { tulip: unknown; diagramReason: string | null }[] };
  assert.ok(shortBody.instructions[1].tulip);
  assert.equal(shortBody.instructions[1].diagramReason, null);
  overpassBody = roads;

  for (const type of ['merge', 'on ramp', 'off ramp', 'roundabout turn']) {
    const route = structuredClone(validRoute);
    route.routes[0].legs[0].steps[1].maneuver.type = type;
    upstreamBody = route;
    const result = await request({ waypoints: points });
    const data = await result.json() as typeof body;
    assert.equal(result.status, 200);
    assert.ok(data.instructions[1].tulip.arms.every((arm) => arm.source === 'openstreetmap'), type);
  }
  upstreamBody = validRoute;
  overpassBody = { elements: roads.elements.slice(0, -1) };
  const incomplete = await request({ waypoints: points });
  const incompleteBody = await incomplete.json() as { instructions: { tulip: unknown; diagramReason: string }[] };
  assert.equal(incompleteBody.instructions[1].tulip, null);
  assert.match(incompleteBody.instructions[1].diagramReason, /could not all be matched/);
  overpassBody = roads;
  overpassStatus = 503;
  const fallback = await request({ waypoints: points });
  const fallbackBody = await fallback.json() as { instructions: { tulip: unknown; diagramReason: string }[] };
  assert.equal(fallback.status, 200);
  assert.equal(fallbackBody.instructions[1].tulip, null);
  assert.match(fallbackBody.instructions[1].diagramReason, /could not be retrieved/);
  overpassStatus = 200;
  overpassBody = { elements: [] };
});

test('withholds junction diagrams when the displayed direction clearly conflicts with the instruction', async () => {
  const [lon, lat] = [5.25, 52.15];
  const geometry = ([east, north]: number[]) => ({
    lon: lon + east / (111320 * Math.cos(lat * Math.PI / 180)), lat: lat + north / 111320,
  });
  const cases: { modifier: string; out: number; path: number[][]; conflict: boolean }[] = [
    { modifier: 'left', out: 3, path: [[0, 0], [-8, 0], [-8, 30]], conflict: true },
    { modifier: 'right', out: 1, path: [[0, 0], [8, 0], [8, 30]], conflict: true },
    { modifier: 'left', out: 3, path: [[0, 0], [-8, 0], [-8, 8], [20, 8]], conflict: true },
    { modifier: 'straight', out: 0, path: [[0, 0], [0, 8], [30, 8]], conflict: true },
    { modifier: 'slight left', out: 3, path: [[0, 0], [-8, 0], [-8, 30]], conflict: false },
    { modifier: 'left', out: 3, path: [[0, 0], [-30, 0]], conflict: false },
    { modifier: 'right', out: 1, path: [[0, 0], [30, 0]], conflict: false },
  ];
  try {
    for (const { modifier, out, path, conflict } of cases) {
      const route = structuredClone(validRoute);
      route.routes[0].legs[0].steps[1].maneuver.modifier = modifier;
      route.routes[0].legs[0].steps[1].intersections![0].out = out;
      upstreamBody = route;
      const paths = [
        [[0, 0], [0, 30]], [[0, 0], [30, 0]],
        [[0, 0], [0, -30]], [[0, 0], [-30, 0]],
      ];
      paths[out] = path;
      overpassBody = { elements: paths.map((coordinates, index) => ({
        type: 'way', nodes: coordinates.map((_, pointIndex) => pointIndex === 0 ? 1 : 10 + index * 10 + pointIndex),
        geometry: coordinates.map(geometry), tags: { highway: 'residential' },
      })) };
      const response = await request({ waypoints: points });
      assert.equal(response.status, 200);
      const body = await response.json() as { instructions: { tulip: unknown; diagramReason: string | null }[] };
      const instruction = body.instructions[1];
      if (conflict) {
        assert.equal(instruction.tulip, null, modifier);
        assert.match(instruction.diagramReason ?? '', /drawn direction may conflict/i);
      } else {
        assert.ok(instruction.tulip, modifier);
        assert.equal(instruction.diagramReason, null, modifier);
      }
    }
  } finally {
    upstreamBody = validRoute;
    overpassBody = { elements: [] };
  }
});

test('uses the routed connector to draw a conflicting multi-node turn', async () => {
  const [lon, lat] = [5.25, 52.15];
  const coordinate = (east: number, north: number) => [
    lon + east / (111320 * Math.cos(lat * Math.PI / 180)), lat + north / 111320,
  ];
  const geometry = (east: number, north: number) => {
    const [lon, lat] = coordinate(east, north);
    return { lon, lat };
  };
  overpassBody = { elements: [
    { type: 'way', nodes: [1, 2], geometry: [geometry(0, 0), geometry(0, -30)] },
    { type: 'way', nodes: [1, 3], geometry: [geometry(0, 0), geometry(30, 0)] },
    { type: 'way', nodes: [1, 4], geometry: [geometry(0, 0), geometry(-30, 0)] },
    { type: 'way', nodes: [1, 5], geometry: [geometry(0, 0), geometry(0, 10)] },
    { type: 'way', nodes: [5, 6], geometry: [geometry(0, 10), geometry(0, 40)] },
    { type: 'way', nodes: [5, 7, 8], geometry: [geometry(0, 10), geometry(-30, 10), geometry(-60, 10)] },
  ] };
  const route = structuredClone(validRoute);
  const turn = route.routes[0].legs[0].steps[1];
  const routedTurn = { ...turn,
    intersections: [{ ...turn.intersections![0], out: 0 }],
    geometry: { type: 'LineString', coordinates: [
      coordinate(0, 0), coordinate(0, 10), coordinate(-30, 10), coordinate(-60, 10),
    ] },
  };
  try {
    upstreamBody = { ...route, routes: [{ ...route.routes[0], legs: [{ steps: [
      route.routes[0].legs[0].steps[0], routedTurn, route.routes[0].legs[0].steps[2],
    ] }] }] };
    const response = await request({ waypoints: points });
    const body = await response.json() as { instructions: { tulip: { kind: string; route: number[][] };
      diagramReason: string | null }[] };
    assert.equal(response.status, 200);
    assert.equal(body.instructions[1].tulip.kind, 'complex-junction');
    assert.ok(body.instructions[1].tulip.route.at(-1)![0] < -20);
    assert.equal(body.instructions[1].diagramReason, null);
  } finally {
    upstreamBody = validRoute;
    overpassBody = { elements: [] };
  }
});

test('returns a full roundabout ring and all matched exit roads from OSM', async () => {
  const center: [number, number] = [5.25, 52.15];
  const ring = Array.from({ length: 8 }, (_, index) => {
    const angle = index * Math.PI / 4;
    return [
      center[0] + Math.sin(angle) * 15 / (111320 * Math.cos(center[1] * Math.PI / 180)),
      center[1] + Math.cos(angle) * 15 / 111320,
    ];
  });
  const bearingBetween = (a: number[], b: number[]) =>
    (Math.atan2((b[0] - a[0]) * Math.cos(center[1] * Math.PI / 180), b[1] - a[1]) * 180 / Math.PI + 360) % 360;
  const routeBearing = Math.round(bearingBetween(ring[0], ring[1]));
  const roadCoordinates = (origin: number[], bearing: number) => [10, 20, 30].map((metres) => [
    origin[0] + Math.sin(bearing * Math.PI / 180) * metres / (111320 * Math.cos(center[1] * Math.PI / 180)),
    origin[1] + Math.cos(bearing * Math.PI / 180) * metres / 111320,
  ]);
  const exits = [
    { index: 0, bearing: (routeBearing + 180) % 360 },
    { index: 2, bearing: 45 },
    { index: 3, bearing: 135 },
    { index: 5, bearing: 270 },
  ];
  overpassBody = { elements: [
    { id: 1, type: 'way', nodes: [...Array.from({ length: 8 }, (_, i) => 100 + i), 100],
      geometry: [...ring, ring[0]].map(([lon, lat]) => ({ lon, lat })),
      tags: { highway: 'residential', junction: 'roundabout' } },
    ...exits.map(({ index, bearing }) => {
      const points = [ring[index], ...roadCoordinates(ring[index], bearing)];
      return { id: 10 + index, type: 'way',
        nodes: [100 + index, 200 + index, 300 + index, 400 + index],
        geometry: points.map(([lon, lat]) => ({ lon, lat })),
        tags: { highway: 'residential' } };
    }),
    ...['footway', 'cycleway'].map((highway, index) => ({
      id: 50 + index, type: 'way', nodes: [101 + index, 500 + index],
      geometry: [ring[1 + index], roadCoordinates(ring[1 + index], 30)[0]]
        .map(([lon, lat]) => ({ lon, lat })),
      tags: { highway },
    })),
  ] };
  upstreamBody = { code: 'Ok', routes: [{
    geometry: { type: 'LineString', coordinates: [ring[0], ring[1], ring[2], ring[3]] },
    distance: 300, duration: 30,
    legs: [{ steps: [
      { distance: 30, name: 'Entry road', maneuver: { type: 'depart', location: [5.1, 52.1] },
        geometry: { type: 'LineString', coordinates: [roadCoordinates(ring[0], (routeBearing + 180) % 360)[2], ring[0]] } },
      { distance: 250, name: 'Exit road', maneuver: { type: 'roundabout', location: ring[0], exit: 2, bearing_before: routeBearing },
        geometry: { type: 'LineString', coordinates: [ring[0], ring[1], ring[2], ring[3]] },
        intersections: [
          { location: ring[0], bearings: [0, 180], in: 1, out: 0 },
          { location: ring[1], bearings: [0, 90, 180], in: 2, out: 0 },
        ] },
      { distance: 20, name: 'Exit road', maneuver: { type: 'exit roundabout', location: ring[3], bearing_after: 135 },
        geometry: { type: 'LineString', coordinates: [ring[3], roadCoordinates(ring[3], 135)[0]] } },
      { distance: 0, name: 'Exit road', maneuver: { type: 'arrive', location: ring[3] } },
    ] }],
  }] };
  const response = await request({ waypoints: points });
  const body = await response.json() as { instructions: { tulip: {
    topology?: { ring: unknown[]; arms: unknown[] }; combinedTopology?: unknown;
    osrmPreview?: unknown;
  }; diagramReason: string | null; warning: boolean }[] };
  assert.equal(response.status, 200);
  assert.ok(body.instructions[1].tulip, JSON.stringify(body.instructions));
  assert.equal(body.instructions[1].tulip.topology?.ring.length, 8);
  assert.equal(body.instructions[1].tulip.topology?.arms.length, 4);
  assert.equal(body.instructions[1].tulip.osrmPreview, undefined);
  assert.equal(body.instructions[1].tulip.combinedTopology, undefined);
  assert.equal(body.instructions[1].warning, false);
  assert.equal(body.instructions[1].diagramReason, null);
  assert.equal((overpassQuery.match(/way\(around:50/g) ?? []).length, 2);
  const original = overpassBody as { elements: { id: number; type: string; nodes: number[];
    geometry: { lon: number; lat: number }[]; tags: Record<string, string> }[] };
  overpassBody = { elements: original.elements.map((way) => way.id === 12
    ? { ...way, tags: { ...way.tags, oneway: 'yes' } } : way) };
  const unpaired = await request({ waypoints: points });
  const unpairedBody = await unpaired.json() as typeof body;
  assert.equal(unpairedBody.instructions[1].diagramReason, null);
  overpassBody = { elements: [] };
  const missingOverpass = await request({ waypoints: points });
  const fallback = await missingOverpass.json() as { instructions: { tulip: unknown; diagramReason: string }[] };
  assert.equal(missingOverpass.status, 200);
  assert.equal(fallback.instructions[1].tulip, null);
  assert.match(fallback.instructions[1].diagramReason, /Overpass/);
  upstreamBody = validRoute;
});

test('returns four paired roads for the supplied Oosteind route', async () => {
  const data = JSON.parse(readFileSync(new URL('../src/fixtures/oosteind.json', import.meta.url), 'utf8')) as {
    features: { id: string; tags: Record<string, unknown>; coordinates: [number, number][] }[];
  };
  const ids = new Map<string, number>();
  const node = (point: [number, number]) => {
    const key = point.join(',');
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    return ids.get(key)!;
  };
  overpassBody = { elements: data.features.map((feature) => ({
    type: 'way', id: Number(feature.id.split('/')[1]), tags: feature.tags,
    nodes: feature.coordinates.map(node),
    geometry: feature.coordinates.map(([lon, lat]) => ({ lon, lat })),
  })) };
  const entry = [5.33941, 51.593177], exit = [5.339577, 51.593201];
  const arc = data.features.find((feature) => feature.id === 'way/7174636')!.coordinates;
  upstreamBody = { code: 'Ok', routes: [{
    geometry: { type: 'LineString', coordinates: [entry, exit] }, distance: 176.4, duration: 30,
    legs: [{ steps: [
      { distance: 41.5, maneuver: { type: 'depart', location: entry, bearing_after: 56 } },
      { distance: 100, name: 'Schijndelseweg', maneuver: {
        type: 'roundabout', location: entry, exit: 1, bearing_before: 56,
      }, geometry: { type: 'LineString', coordinates: arc } },
      { distance: 34.9, maneuver: { type: 'exit roundabout', location: exit, bearing_after: 97 } },
      { distance: 0, maneuver: { type: 'arrive', location: exit, bearing_before: 97 } },
    ] }],
  }] };
  const response = await request({ waypoints: points });
  const body = await response.json() as { instructions: { tulip: {
    topology: { arms: unknown[]; pairedArms: [number, number][]; entryArm: number; exitArm: number };
  } }[] };
  assert.equal(response.status, 200);
  const topology = body.instructions[1].tulip.topology;
  assert.equal(topology.arms.length, 8);
  assert.equal(topology.pairedArms.length, 4);
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.entryArm)));
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.exitArm)));
  overpassBody = { elements: [] };
  upstreamBody = validRoute;
});

test('returns four roads for the supplied De Goor roundabout route', async () => {
  const data = JSON.parse(readFileSync(new URL('../src/fixtures/de-goor.json', import.meta.url), 'utf8')) as {
    features: { id: string; tags: Record<string, unknown>; coordinates: [number, number][] }[];
  };
  const ids = new Map<string, number>();
  const node = (point: [number, number]) => {
    const key = point.join(',');
    if (!ids.has(key)) ids.set(key, ids.size + 1);
    return ids.get(key)!;
  };
  overpassBody = { elements: data.features.map((feature) => ({
    type: 'way', id: Number(feature.id.split('/')[1]), tags: feature.tags,
    nodes: feature.coordinates.map(node),
    geometry: feature.coordinates.map(([lon, lat]) => ({ lon, lat })),
  })) };
  const entry = [5.340187, 51.575918], exit = [5.340467, 51.575739];
  const arc = data.features.find((feature) => feature.id === 'way/406244206')!.coordinates;
  upstreamBody = { code: 'Ok', routes: [{
    geometry: { type: 'LineString', coordinates: [entry, exit] }, distance: 300, duration: 30,
    legs: [{ steps: [
      { distance: 50, maneuver: { type: 'depart', location: entry, bearing_after: 149 } },
      { distance: 200, name: 'Eindhovenseweg', maneuver: {
        type: 'roundabout', location: entry, exit: 2, bearing_before: 149,
      }, geometry: { type: 'LineString', coordinates: arc } },
      { distance: 50, maneuver: { type: 'exit roundabout', location: exit, bearing_after: 146 } },
      { distance: 0, maneuver: { type: 'arrive', location: exit, bearing_before: 146 } },
    ] }],
  }] };
  const response = await request({ waypoints: points });
  const body = await response.json() as { instructions: { tulip: {
    topology: { arms: unknown[]; pairedArms: [number, number][]; entryArm: number; exitArm: number };
  } }[] };
  assert.equal(response.status, 200);
  const topology = body.instructions[1].tulip.topology;
  assert.equal(topology.arms.length, 7);
  assert.equal(topology.pairedArms.length, 3);
  assert.ok(topology.pairedArms.some((pair) => pair.includes(topology.entryArm)));
  assert.ok(!topology.pairedArms.some((pair) => pair.includes(topology.exitArm)));
  overpassBody = { elements: [] };
  upstreamBody = validRoute;
});

test('rejects invalid coordinates and waypoint counts without contacting OSRM', async () => {
  upstreamPath = '';
  for (const waypoints of [[], [points[0]], Array(51).fill(points[0]), [points[0], { latitude: 91, longitude: 1 }], [points[0], { latitude: '52', longitude: 1 }]]) {
    assert.equal((await request({ waypoints })).status, 400);
  }
  assert.equal(upstreamPath, '');
});

test('rejects invalid JSON and oversized requests', async () => {
  assert.equal((await fetch(`${apiUrl}/api/routes`, { method: 'POST', body: '{' })).status, 400);
  assert.equal((await fetch(`${apiUrl}/api/routes`, { method: 'POST', body: 'x'.repeat(16_385) })).status, 413);
});

test('reports no route and malformed provider results explicitly', async () => {
  upstreamStatus = 400;
  upstreamBody = { code: 'NoRoute' };
  assert.equal((await request({ waypoints: points })).status, 422);
  upstreamStatus = 200;
  upstreamBody = { code: 'Ok', routes: [{ geometry: { type: 'LineString', coordinates: [[999, 1], [2, 3]] }, distance: 2, duration: 1 }] };
  assert.equal((await request({ waypoints: points })).status, 502);
  upstreamBody = { code: 'Ok', routes: [] };
  assert.equal((await request({ waypoints: points })).status, 502);
  upstreamBody = { code: 'Ok', routes: [{ ...validRoute.routes[0], legs: [] }] };
  assert.equal((await request({ waypoints: points })).status, 502);
});

test('reports provider HTTP errors without treating them as routes', async () => {
  upstreamStatus = 503;
  upstreamBody = { message: 'Unavailable' };
  const response = await request({ waypoints: points });
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: 'The routing provider could not calculate the route.' });
  upstreamStatus = 200;
});

test('rejects unsafe provider URL configuration', () => {
  for (const url of ['file:///tmp/osrm', 'https://user:pass@example.com/', 'https://example.com/?redirect=elsewhere']) {
    assert.throws(() => createApp(url), /OSRM_URL/);
  }
});

test('handles unsupported HTTP methods', async () => {
  const response = await fetch(`${apiUrl}/api/routes`);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST');
});
