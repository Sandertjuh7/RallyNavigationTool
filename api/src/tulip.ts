export type JunctionTulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
  arms?: ({ points: [number, number][]; source: 'osrm' | 'openstreetmap' } | null)[];
};

export type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

export type RoundaboutTulip = {
  kind: 'roundabout';
  turnAngle: number;
  entryLocation?: [number, number];
  exitLocation?: [number, number];
  bearingBefore?: number;
  bearingAfter?: number;
  routeGeometry?: [number, number][];
  routeIntersections?: unknown;
  osrmPreview?: {
    route: [number, number][];
    arms: { start: [number, number]; end: [number, number] }[];
    entry: [number, number];
    exit: [number, number];
  };
  combinedTopology?: RoundaboutTulip['topology'];
  sourcesWarning?: string;
  topology?: {
    ring: [number, number][];
    arms: { ringIndex: number; points: [number, number][] }[];
    entryArm: number;
    exitArm: number;
    pairedArms?: [number, number][];
  };
};

export type UturnTulip = { kind: 'uturn' };

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip | UturnTulip;
export type TulipResult = { tulip: Tulip | null; diagramReason: string | null };

function isBearing(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 360;
}

export function markerTulip(marker: 'start' | 'finish', bearing: unknown): MarkerTulip | null {
  return isBearing(bearing) ? { kind: 'marker', marker, turnAngle: 0 } : null;
}

export function checkpointTulip(before: unknown, after: unknown, sameLocation: boolean): MarkerTulip | null {
  if (!sameLocation || !isBearing(before) || !isBearing(after)) return null;
  const turnAngle = ((after - before + 540) % 360) - 180;
  if (Math.abs(turnAngle) > 45) return null;
  return { kind: 'marker', marker: 'checkpoint', turnAngle };
}

export function roundaboutTulip(
  before: unknown, after: unknown, entryLocation?: [number, number], exitLocation?: [number, number],
  routeGeometry?: [number, number][],
): RoundaboutTulip | null {
  if (!isBearing(before) || !isBearing(after)) return null;
  const turnAngle = ((after - before + 540) % 360) - 180;
  if (Math.abs(turnAngle) > 150) return null;
  return {
    kind: 'roundabout', turnAngle,
    ...(entryLocation ? { entryLocation } : {}),
    ...(exitLocation ? { exitLocation } : {}),
    bearingBefore: before,
    bearingAfter: after,
    ...(routeGeometry ? { routeGeometry } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function generateTulip(
  type: string,
  modifier: unknown,
  location: [number, number],
  intersections: unknown,
): TulipResult {
  if (modifier === 'uturn' && ['turn', 'continue', 'end of road', 'fork', 'new name'].includes(type)) {
    return { tulip: { kind: 'uturn' }, diagramReason: 'Schematic U-turn only; the side and surrounding roads are not verified.' };
  }
  if (!['turn', 'continue', 'end of road', 'fork', 'new name'].includes(type)) {
    return { tulip: null, diagramReason: `Diagrams for ${type} maneuvers are not supported yet.` };
  }
  if (!Array.isArray(intersections) || !isRecord(intersections[0])) {
    return { tulip: null, diagramReason: 'The routing provider did not supply intersection details.' };
  }
  const junction = intersections[0];
  if (!Array.isArray(junction.location) || junction.location.length !== 2 ||
    junction.location[0] !== location[0] || junction.location[1] !== location[1]) {
    return { tulip: null, diagramReason: 'The intersection location does not match the maneuver.' };
  }
  if (!Array.isArray(junction.bearings) || junction.bearings.length < 2 ||
    !junction.bearings.every((bearing: unknown) =>
      typeof bearing === 'number' && Number.isInteger(bearing) && bearing >= 0 && bearing < 360) ||
    new Set(junction.bearings).size !== junction.bearings.length) {
    return { tulip: null, diagramReason: 'The intersection has missing or invalid road bearings.' };
  }
  if (junction.bearings.length === 2 &&
    (!['continue', 'new name'].includes(type) || modifier !== 'straight')) {
    return { tulip: null, diagramReason: 'There are too few road bearings for this maneuver.' };
  }
  if (!Array.isArray(junction.entry) || junction.entry.length !== junction.bearings.length ||
    !junction.entry.every((entry: unknown) => typeof entry === 'boolean')) {
    return { tulip: null, diagramReason: 'The intersection has missing or invalid road access information.' };
  }
  if (
    typeof junction.in !== 'number' || !Number.isInteger(junction.in) ||
    typeof junction.out !== 'number' || !Number.isInteger(junction.out) ||
    junction.in < 0 || junction.in >= junction.bearings.length ||
    junction.out < 0 || junction.out >= junction.bearings.length ||
    junction.in === junction.out || junction.entry[junction.out] !== true) {
    return { tulip: null, diagramReason: 'The incoming or outgoing road is missing, invalid, or not permitted.' };
  }

  return {
    tulip: { bearings: junction.bearings, incoming: junction.in, outgoing: junction.out },
    diagramReason: null,
  };
}
