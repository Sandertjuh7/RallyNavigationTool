import assert from 'node:assert/strict';
import { once } from 'node:events';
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
        response.writeHead(overpassStatus, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(overpassBody));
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
        tulip: { bearings: [0, 90, 180, 270], incoming: 2, outgoing: 3, arms: [null, null, null, null] },
        diagramReason: 'Some roads could not be matched reliably. 4 arm(s) shown as straight bearing-only lines.' },
      { type: 'arrive', text: 'Arrive at the destination.', location: [5.3, 52.2], distanceFromStart: 1200, distanceToNext: 0, warning: false, tulip: { kind: 'marker', marker: 'finish', turnAngle: 0 }, diagramReason: null },
    ],
  });
  assert.equal(upstreamPath, '/osrm/route/v1/driving/5.2,52.1;5.3,52.2?overview=full&geometries=geojson&steps=true');
  assert.match(overpassQuery, /around:35,52\.15,5\.25/);
});

test('enriches untaken arms from Overpass and reports provider failure as fallback', async () => {
  const [lon, lat] = [5.25, 52.15];
  const geometry = (east: number, north: number) => ({
    lon: lon + east / (111320 * Math.cos(lat * Math.PI / 180)), lat: lat + north / 111320,
  });
  overpassBody = { elements: [
    { type: 'way', nodes: [1, 2, 3], geometry: [geometry(0, 0), geometry(0, 10), geometry(4, 30)] },
    { type: 'way', nodes: [1, 4, 5], geometry: [geometry(0, 0), geometry(3, 0), geometry(10, 0)] },
    { type: 'way', nodes: [5, 10, 11], geometry: [geometry(10, 0), geometry(20, 2), geometry(30, 4)] },
    { type: 'way', nodes: [1, 6, 7], geometry: [geometry(0, 0), geometry(0, -10), geometry(-4, -30)] },
    { type: 'way', nodes: [1, 8, 9], geometry: [geometry(0, 0), geometry(-10, 0), geometry(-30, 4)] },
  ] };
  upstreamBody = validRoute;
  const response = await request({ waypoints: points });
  const body = await response.json() as { instructions: { tulip: { arms: { source: string; points: [number, number][] }[] }; diagramReason: string }[] };
  assert.equal(response.status, 200);
  assert.deepEqual(body.instructions[1].tulip.arms.map((arm) => arm.source),
    ['openstreetmap', 'openstreetmap', 'openstreetmap', 'openstreetmap']);
  assert.ok(body.instructions[1].tulip.arms[1].points[5][1] > 1);
  assert.match(body.instructions[1].diagramReason, /Experimental/);

  overpassStatus = 503;
  const fallback = await request({ waypoints: points });
  const fallbackBody = await fallback.json() as { instructions: { tulip: { arms: unknown[] }; diagramReason: string }[] };
  assert.equal(fallback.status, 200);
  assert.deepEqual(fallbackBody.instructions[1].tulip.arms, [null, null, null, null]);
  assert.match(fallbackBody.instructions[1].diagramReason, /could not be retrieved/);
  overpassStatus = 200;
  overpassBody = { elements: [] };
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
