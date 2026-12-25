import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { generateInstructions } from './instructions.js';
import type { Instruction } from './instructions.js';
import { enrichRoadGeometry } from './roadGeometry.js';

type Waypoint = { latitude: number; longitude: number };
type Route = { geometry: { type: 'LineString'; coordinates: number[][] }; distance: number; duration: number; instructions: Instruction[] };

class RequestError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseWaypoints(value: unknown): Waypoint[] {
  if (!isRecord(value) || !Array.isArray(value.waypoints) || value.waypoints.length < 2 || value.waypoints.length > 50) {
    throw new RequestError(400, 'Provide between 2 and 50 waypoints.');
  }
  return value.waypoints.map((point: unknown) => {
    if (!isRecord(point) ||
      typeof point.latitude !== 'number' || !Number.isFinite(point.latitude) ||
      typeof point.longitude !== 'number' || !Number.isFinite(point.longitude) ||
      point.latitude < -90 || point.latitude > 90 || point.longitude < -180 || point.longitude > 180) {
      throw new RequestError(400, 'Each waypoint must contain valid latitude and longitude numbers.');
    }
    return { latitude: point.latitude, longitude: point.longitude };
  });
}

function parseRoute(value: unknown, waypointCount: number): Route {
  if (!isRecord(value) || value.code !== 'Ok' || !Array.isArray(value.routes) || !isRecord(value.routes[0])) {
    throw new RequestError(502, 'The routing provider returned an invalid response.');
  }
  const route = value.routes[0];
  if (!isRecord(route.geometry) || route.geometry.type !== 'LineString' ||
    !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2 ||
    !route.geometry.coordinates.every((point: unknown) =>
      Array.isArray(point) && point.length === 2 &&
      typeof point[0] === 'number' && Number.isFinite(point[0]) && point[0] >= -180 && point[0] <= 180 &&
      typeof point[1] === 'number' && Number.isFinite(point[1]) && point[1] >= -90 && point[1] <= 90) ||
    typeof route.distance !== 'number' || !Number.isFinite(route.distance) || route.distance < 0 ||
    typeof route.duration !== 'number' || !Number.isFinite(route.duration) || route.duration < 0) {
    throw new RequestError(502, 'The routing provider returned invalid route data.');
  }
  const instructions = generateInstructions(route.legs, waypointCount);
  if (!instructions) throw new RequestError(502, 'The routing provider returned invalid instruction data.');
  return { geometry: { type: 'LineString', coordinates: route.geometry.coordinates }, distance: route.distance, duration: route.duration, instructions };
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += data.length;
    if (length > 16_384) throw new RequestError(413, 'Request body is too large.');
    chunks.push(data);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new RequestError(400, 'Request body must be valid JSON.');
  }
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
}

export function createApp(osrmBaseUrl: string, overpassUrl = 'https://overpass-api.de/api/interpreter') {
  const baseUrl = new URL(osrmBaseUrl);
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('OSRM_URL must be an HTTP(S) URL without credentials, query, or fragment.');
  }
  baseUrl.pathname = `${baseUrl.pathname.replace(/\/+$/, '')}/`;
  const overpass = new URL(overpassUrl);
  if (!['http:', 'https:'].includes(overpass.protocol) || overpass.username || overpass.password || overpass.search || overpass.hash) {
    throw new Error('OVERPASS_URL must be an HTTP(S) URL without credentials, query, or fragment.');
  }

  return createServer(async (request, response) => {
    if (request.url !== '/api/routes') {
      send(response, 404, { error: 'Endpoint not found.' });
      return;
    }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      send(response, 405, { error: 'Method not allowed.' });
      return;
    }

    try {
      const waypoints = parseWaypoints(await readJson(request));
      const coordinates = waypoints.map(({ longitude, latitude }) => `${longitude},${latitude}`).join(';');
      const url = new URL(`route/v1/driving/${coordinates}`, baseUrl);
      url.search = new URLSearchParams({ overview: 'full', geometries: 'geojson', steps: 'true' }).toString();

      let upstream: Response;
      try {
        upstream = await fetch(url, {
          signal: AbortSignal.timeout(10_000),
          headers: { 'User-Agent': 'RallyNavigationTool/0.1 (https://github.com/Sandertjuh7/RallyNavigationTool)' },
        });
      } catch {
        throw new RequestError(502, 'The routing provider is unavailable or timed out.');
      }

      let data: unknown;
      try {
        data = await upstream.json();
      } catch {
        throw new RequestError(502, 'The routing provider returned an invalid response.');
      }
      if (isRecord(data) && (data.code === 'NoRoute' || data.code === 'NoSegment')) {
        throw new RequestError(422, 'No driving route could be found for these waypoints.');
      }
      if (!upstream.ok) throw new RequestError(502, 'The routing provider could not calculate the route.');
      const route = parseRoute(data, waypoints.length);
      await enrichRoadGeometry(route.instructions, overpass.href);
      send(response, 200, route);
    } catch (error) {
      if (error instanceof RequestError) {
        send(response, error.status, { error: error.message });
      } else {
        console.error('Route request failed:', error);
        send(response, 500, { error: 'An unexpected error occurred.' });
      }
    }
  });
}
