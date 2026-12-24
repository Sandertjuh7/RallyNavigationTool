export type JunctionTulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
};

export type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

export type RoundaboutTulip = {
  kind: 'roundabout';
  turnAngle: number;
};

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip;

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

export function roundaboutTulip(before: unknown, after: unknown): RoundaboutTulip | null {
  if (!isBearing(before) || !isBearing(after)) return null;
  const turnAngle = ((after - before + 540) % 360) - 180;
  if (Math.abs(turnAngle) > 150) return null;
  return { kind: 'roundabout', turnAngle };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function generateTulip(
  type: string,
  modifier: unknown,
  location: [number, number],
  intersections: unknown,
): Tulip | null {
  if (!['turn', 'continue', 'end of road', 'fork'].includes(type) || modifier === 'uturn') return null;
  if (!Array.isArray(intersections) || !isRecord(intersections[0])) return null;
  const junction = intersections[0];
  if (!Array.isArray(junction.location) || junction.location.length !== 2 ||
    junction.location[0] !== location[0] || junction.location[1] !== location[1] ||
    !Array.isArray(junction.bearings) || junction.bearings.length < 3 ||
    !junction.bearings.every((bearing: unknown) =>
      typeof bearing === 'number' && Number.isInteger(bearing) && bearing >= 0 && bearing < 360) ||
    new Set(junction.bearings).size !== junction.bearings.length ||
    !Array.isArray(junction.entry) || junction.entry.length !== junction.bearings.length ||
    !junction.entry.every((entry: unknown) => typeof entry === 'boolean') ||
    typeof junction.in !== 'number' || !Number.isInteger(junction.in) ||
    typeof junction.out !== 'number' || !Number.isInteger(junction.out) ||
    junction.in < 0 || junction.in >= junction.bearings.length ||
    junction.out < 0 || junction.out >= junction.bearings.length ||
    junction.in === junction.out || junction.entry[junction.out] !== true) return null;

  return {
    bearings: junction.bearings,
    incoming: junction.in,
    outgoing: junction.out,
  };
}
