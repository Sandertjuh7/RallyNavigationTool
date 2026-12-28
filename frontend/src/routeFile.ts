import type { Tulip } from './TulipDiagram';

export type WaypointCoordinates = { latitude: number; longitude: number };
export type Instruction = {
  text: string;
  type: string;
  location: [number, number];
  distanceFromStart: number;
  distanceToNext: number;
  warning: boolean;
  tulip: Tulip | null;
  diagramReason?: string | null;
};
export type Route = {
  geometry: { type: 'LineString'; coordinates: [number, number][] };
  distance: number;
  duration: number;
  instructions: Instruction[];
};
export type RoadbookHeader = { title: string; start: string | null; finish: string | null };
type SavedRoute = { format: 'rally-navigation-route'; version: 1; waypoints: WaypointCoordinates[]; route: Route; header?: RoadbookHeader };
export const MAX_ROUTE_FILE_BYTES = 10 * 1024 * 1024;

export function routeFileName(title: string): string {
  let name = title.trim().replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/\.json$/i, '').replace(/[. ]+$/g, '').trim();
  if (!name) return 'rally-route.json';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(name)) name = `_${name}`;
  let shortened = '';
  for (const character of name) {
    if (new TextEncoder().encode(shortened + character).length > 220) break;
    shortened += character;
  }
  return `${shortened.replace(/[. ]+$/g, '') || 'rally-route'}.json`;
}

function isRoadbookHeader(value: unknown): value is RoadbookHeader {
  return typeof value === 'object' && value !== null &&
    'title' in value && typeof value.title === 'string' && value.title.length <= 160 &&
    'start' in value && (value.start === null || typeof value.start === 'string') &&
    'finish' in value && (value.finish === null || typeof value.finish === 'string');
}

function isCoordinate(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) && value[0] >= -180 && value[0] <= 180 &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) && value[1] >= -90 && value[1] <= 90;
}

export function isRoute(value: unknown, isTulip: (value: unknown) => value is Tulip): value is Route {
  if (typeof value !== 'object' || value === null || !('geometry' in value) ||
    !('distance' in value) || !('duration' in value) || !('instructions' in value)) return false;
  const { geometry, distance, duration, instructions } = value;
  if (typeof geometry !== 'object' || geometry === null ||
    !('type' in geometry) || geometry.type !== 'LineString' ||
    !('coordinates' in geometry) || !Array.isArray(geometry.coordinates) ||
    geometry.coordinates.length < 2 || !geometry.coordinates.every(isCoordinate)) return false;
  return typeof distance === 'number' && Number.isFinite(distance) && distance >= 0 &&
    typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 &&
    Array.isArray(instructions) && instructions.length > 0 && instructions.every((item: unknown) => {
      if (typeof item !== 'object' || item === null ||
        !('text' in item) || typeof item.text !== 'string' ||
        !('type' in item) || typeof item.type !== 'string' ||
        !('warning' in item) || typeof item.warning !== 'boolean' ||
        !('tulip' in item) || (item.tulip !== null && !isTulip(item.tulip)) ||
        ('diagramReason' in item && item.diagramReason !== null && typeof item.diagramReason !== 'string') ||
        !('distanceFromStart' in item) || typeof item.distanceFromStart !== 'number' ||
        !Number.isFinite(item.distanceFromStart) || item.distanceFromStart < 0 ||
        !('distanceToNext' in item) || typeof item.distanceToNext !== 'number' ||
        !Number.isFinite(item.distanceToNext) || item.distanceToNext < 0 ||
        !('location' in item) || !isCoordinate(item.location)) return false;
      return true;
    });
}

export function serializeRoute(route: Route, waypoints: WaypointCoordinates[], header?: RoadbookHeader): string {
  const file: SavedRoute = {
    format: 'rally-navigation-route', version: 1,
    waypoints: waypoints.map(({ latitude, longitude }) => ({ latitude, longitude })),
    route, ...(header ? { header } : {}),
  };
  return JSON.stringify(file, null, 2);
}

export function parseRouteFile(text: string, isTulip: (value: unknown) => value is Tulip): SavedRoute {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (typeof value !== 'object' || value === null || !('format' in value) ||
    value.format !== 'rally-navigation-route' || !('version' in value) || value.version !== 1) {
    throw new Error('This is not a supported Rally Navigation route file.');
  }
  if (!('waypoints' in value) || !Array.isArray(value.waypoints) ||
    value.waypoints.length < 2 || value.waypoints.length > 50 ||
    !value.waypoints.every((point: unknown) =>
      typeof point === 'object' && point !== null &&
      'latitude' in point && 'longitude' in point && isCoordinate([point.longitude, point.latitude])) ||
    !('route' in value) || !isRoute(value.route, isTulip)) {
    throw new Error('The route file has invalid or incomplete waypoints or instructions.');
  }
  if ('header' in value && !isRoadbookHeader(value.header)) {
    throw new Error('The route file has invalid roadbook header information.');
  }
  const header = 'header' in value && isRoadbookHeader(value.header) ? value.header : undefined;
  return { format: value.format, version: value.version, waypoints: value.waypoints, route: value.route,
    ...(header ? { header } : {}) };
}
