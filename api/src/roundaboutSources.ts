import type { RoundaboutTulip } from './tulip.js';

type Coord = [number, number];
type Preview = NonNullable<RoundaboutTulip['osrmPreview']>;
type Topology = NonNullable<RoundaboutTulip['topology']>;

function isCoordinate(value: unknown): value is Coord {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
}

function displacement(origin: Coord, point: Coord): Coord {
  return [(point[0] - origin[0]) * 111320 * Math.cos(origin[1] * Math.PI / 180),
    (point[1] - origin[1]) * 111320];
}

function heading(bearing: number, length: number): Coord {
  return [Math.sin(bearing * Math.PI / 180) * length, Math.cos(bearing * Math.PI / 180) * length];
}

function dist(a: Coord, b: Coord): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

// OSRM reports intersection bearings, not the shapes of untaken roads.
export function osrmRoundaboutPreview(tulip: RoundaboutTulip): Preview | null {
  const { entryLocation: origin, exitLocation: exit, bearingBefore, bearingAfter, routeGeometry, routeIntersections } = tulip;
  if (!origin || !exit || bearingBefore === undefined || bearingAfter === undefined ||
    !routeGeometry || routeGeometry.length < 2 || !Array.isArray(routeIntersections) || !routeIntersections.length ||
    dist(displacement(origin, routeGeometry[0]), [0, 0]) > 5 ||
    dist(displacement(exit, routeGeometry[routeGeometry.length - 1]), [0, 0]) > 5) return null;
  const arms: Preview['arms'] = [];
  for (const raw of routeIntersections) {
    if (typeof raw !== 'object' || raw === null || !('location' in raw) || !isCoordinate(raw.location) ||
      !('bearings' in raw) || !Array.isArray(raw.bearings) || !raw.bearings.length ||
      !raw.bearings.every((value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 360) ||
      !('in' in raw) || typeof raw.in !== 'number' || !Number.isInteger(raw.in) || raw.in < 0 || raw.in >= raw.bearings.length ||
      !('out' in raw) || typeof raw.out !== 'number' || !Number.isInteger(raw.out) || raw.out < 0 || raw.out >= raw.bearings.length ||
      raw.in === raw.out) return null;
    const start = displacement(origin, raw.location);
    if (Math.hypot(...start) > 250 || !routeGeometry.some((point) => dist(displacement(raw.location, point), [0, 0]) <= 5)) return null;
    for (const [index, angle] of raw.bearings.entries()) {
      if (index === raw.in || index === raw.out) continue;
      const direction = heading(angle, 16);
      arms.push({ start, end: [start[0] + direction[0], start[1] + direction[1]] });
      if (arms.length > 64) return null;
    }
  }
  const route = routeGeometry.map((point) => displacement(origin, point));
  const before = heading(bearingBefore + 180, 20);
  const after = heading(bearingAfter, 20);
  return { route, arms, entry: before, exit: [route.at(-1)![0] + after[0], route.at(-1)![1] + after[1]] };
}

export function combineRoundaboutSources(overpass: Topology, osrm: Preview): { topology: Topology; warning: string } {
  const arms = overpass.arms.map((arm) => ({ ringIndex: arm.ringIndex, points: [...arm.points] }));
  let added = 0;
  let uncertain = 0;
  const matchedOverpass = new Set<number>();
  for (const osrmArm of osrm.arms) {
    const nodes = overpass.ring.map((point, index) => ({ index, distance: dist(point, osrmArm.start) }))
      .sort((a, b) => a.distance - b.distance);
    if (!nodes.length || nodes[0].distance > 8 || (nodes[1] && nodes[1].distance - nodes[0].distance < 1)) {
      uncertain++;
      continue;
    }
    const node = overpass.ring[nodes[0].index];
    const osrmAngle = Math.atan2(osrmArm.end[0] - osrmArm.start[0], osrmArm.end[1] - osrmArm.start[1]);
    const matches = overpass.arms.map((arm, index) => ({ arm, index })).filter(({ arm }) => {
      if (arm.ringIndex !== nodes[0].index) return false;
      const point = arm.points[0];
      const angle = Math.atan2(point[0] - node[0], point[1] - node[1]);
      return Math.abs(Math.atan2(Math.sin(angle - osrmAngle), Math.cos(angle - osrmAngle))) <= Math.PI / 9;
    });
    if (matches.length === 1) { matchedOverpass.add(matches[0].index); continue; }
    if (matches.length > 1) { uncertain++; continue; }
    arms.push({
      ringIndex: nodes[0].index,
      points: Array.from({ length: 6 }, (_, index) => [
        node[0] + (osrmArm.end[0] - osrmArm.start[0]) * (index + 1) / 6,
        node[1] + (osrmArm.end[1] - osrmArm.start[1]) * (index + 1) / 6,
      ]),
    });
    added++;
  }
  const exitIndex = overpass.arms[overpass.exitArm].ringIndex;
  const overpassOnly = overpass.arms.filter((arm, index) =>
    arm.ringIndex > 0 && arm.ringIndex < exitIndex && !matchedOverpass.has(index)).length;
  const warning = added || uncertain || overpassOnly
    ? `Sources differ: ${added} OSRM bearing-only road(s) added; ${uncertain} could not be matched; ${overpassOnly} Overpass road(s) on the driven arc were not reported by OSRM. Verify every exit before printing.`
    : 'Sources may differ outside the driven section; verify every exit before printing.';
  return { topology: { ...overpass, arms }, warning };
}
