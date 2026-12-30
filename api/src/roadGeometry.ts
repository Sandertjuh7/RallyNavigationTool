import { maneuverModifier, maneuverRoute } from './instructions.js';
import type { Instruction } from './instructions.js';
import type { ComplexJunctionTulip, JunctionTulip } from './tulip.js';

type Coordinate = [number, number];
type Arm = { points: Coordinate[]; source: 'osrm' | 'openstreetmap' };
type Way = {
  id?: number;
  nodes: number[];
  geometry: Coordinate[];
  tags?: Record<string, unknown>;
};

const ARM_LENGTH = 24;
const ARM_SEGMENTS = 6;
const COMPLEX_STUB_LENGTH = 12;
const MAX_JUNCTIONS = 40;
const MAX_RESPONSE_BYTES = 2_000_000;
const NON_ROAD_HIGHWAYS = new Set(['cycleway', 'footway', 'path', 'steps', 'pedestrian', 'bridleway', 'busway']);

export type RoundaboutTopology = NonNullable<Extract<Instruction['tulip'], { kind: 'roundabout' }>['topology']>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function coordinate(value: unknown): value is Coordinate {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) && Math.abs(value[0]) <= 180 &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90;
}

function offset(origin: Coordinate, point: Coordinate): Coordinate {
  return [(point[0] - origin[0]) * 111320 * Math.cos(origin[1] * Math.PI / 180),
    (point[1] - origin[1]) * 111320];
}

function distance(a: Coordinate, b: Coordinate): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function difference(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

function isDiagramRoad(way: Way): boolean {
  if (way.tags?.service === 'driveway' && (way.tags.access === 'private' || way.tags.access === 'no')) return false;
  return typeof way.tags?.highway !== 'string' || !NON_ROAD_HIGHWAYS.has(way.tags.highway);
}

// Samples are metres east/north, outward from the junction.
export function sampleArm(
  origin: Coordinate, coordinates: Coordinate[], bearing: number, source: Arm['source'], allowShort = false,
): Arm | null {
  if (coordinates.length < 2 || distance(offset(origin, coordinates[0]), [0, 0]) > 5) return null;
  const points = coordinates.map((point) => offset(origin, point));
  points[0] = [0, 0];
  const first = points.find((point) => Math.hypot(...point) >= 1);
  if (!first || difference((Math.atan2(first[0], first[1]) * 180 / Math.PI + 360) % 360, bearing) > 25) return null;
  const total = points.slice(1).reduce((length, point, index) =>
    length + distance(points[index], point), 0);
  const sampleLength = Math.min(ARM_LENGTH, total);
  if (!allowShort && sampleLength < ARM_LENGTH) return null;
  const samples: Coordinate[] = [];
  let travelled = 0;
  for (let i = 1; i < points.length && samples.length < ARM_SEGMENTS; i++) {
    const length = distance(points[i - 1], points[i]);
    while (length > 0 && samples.length < ARM_SEGMENTS &&
      // The tolerance keeps rounding from dropping the final sample of a short arm.
      travelled + length >= (samples.length + 1) * sampleLength / ARM_SEGMENTS - 1e-9) {
      const ratio = ((samples.length + 1) * sampleLength / ARM_SEGMENTS - travelled) / length;
      samples.push([
        points[i - 1][0] + (points[i][0] - points[i - 1][0]) * ratio,
        points[i - 1][1] + (points[i][1] - points[i - 1][1]) * ratio,
      ]);
    }
    travelled += length;
  }
  return samples.length === ARM_SEGMENTS &&
    samples.every((point, index) => distance(point, index === 0 ? [0, 0] : samples[index - 1]) > 0.01)
    ? { points: samples, source } : null;
}

export function routeArm(origin: Coordinate, geometry: unknown, reverse: boolean, bearing: number): Arm | null {
  if (!isRecord(geometry) || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) ||
    !geometry.coordinates.every(coordinate)) return null;
  const coordinates: Coordinate[] = geometry.coordinates;
  return sampleArm(origin, reverse ? [...coordinates].reverse() : coordinates, bearing, 'osrm');
}

function parseWays(data: unknown): Way[] | null {
  if (!isRecord(data) || !Array.isArray(data.elements) || data.remark !== undefined) return null;
  const ways: Way[] = [];
  for (const element of data.elements) {
    if (!isRecord(element) || element.type !== 'way') continue;
    if (!Array.isArray(element.nodes) || !Array.isArray(element.geometry) ||
      element.nodes.length !== element.geometry.length || !element.nodes.every(Number.isSafeInteger)) return null;
    const geometry: Coordinate[] = [];
    for (const point of element.geometry) {
      if (!isRecord(point) || typeof point.lon !== 'number' || typeof point.lat !== 'number') return null;
      const position: Coordinate = [point.lon, point.lat];
      if (!coordinate(position)) return null;
      geometry.push(position);
    }
    ways.push({
      id: typeof element.id === 'number' ? element.id : undefined,
      nodes: element.nodes,
      geometry,
      tags: isRecord(element.tags) ? element.tags : {},
    });
  }
  return ways;
}

function osmArmCandidates(origin: Coordinate, ways: Way[]): { bearing: number; coordinates: Coordinate[] }[] | null {
  const locations = new Map<number, Coordinate>();
  const neighbors = new Map<number, Set<number>>();
  for (const way of ways.filter(isDiagramRoad)) for (let i = 0; i < way.nodes.length; i++) {
    const node = way.nodes[i];
    const known = locations.get(node);
    if (known && distance(offset(known, way.geometry[i]), [0, 0]) > 0.2) {
      return null;
    }
    locations.set(node, way.geometry[i]);
    if (!neighbors.has(node)) neighbors.set(node, new Set());
    if (i > 0 && node !== way.nodes[i - 1]) {
      neighbors.get(node)!.add(way.nodes[i - 1]);
      neighbors.get(way.nodes[i - 1])!.add(node);
    }
  }
  const nearby = [...locations].filter(([, point]) => Math.hypot(...offset(origin, point)) <= 5)
    .map(([node]) => node);
  let node: number;
  if (nearby.length === 1) {
    node = nearby[0];
  } else {
    const junctions = nearby.filter((id) => (neighbors.get(id)?.size ?? 0) >= 3);
    if (junctions.length !== 1) return null;
    const nearbyNodes = new Set(nearby);
    const connected = new Set([junctions[0]]);
    const pending = [junctions[0]];
    for (let index = 0; index < pending.length; index++) {
      for (const neighbor of neighbors.get(pending[index]) ?? []) {
        if (nearbyNodes.has(neighbor) && !connected.has(neighbor) && neighbors.get(neighbor)?.size === 2) {
          connected.add(neighbor);
          pending.push(neighbor);
        }
      }
    }
    if (connected.size !== nearbyNodes.size) return null;
    node = junctions[0];
  }
  const candidates: { bearing: number; coordinates: Coordinate[] }[] = [];
  for (const next of neighbors.get(node) ?? []) {
    const coordinates = [locations.get(node)!];
    const visited = new Set([node]);
    let previous = node;
    let current = next;
    let length = 0;
    while (!visited.has(current) && visited.size <= 256) {
      visited.add(current);
      const position = locations.get(current)!;
      length += Math.hypot(...offset(coordinates[coordinates.length - 1], position));
      coordinates.push(position);
      if (length >= ARM_LENGTH) break;
      const onward = [...(neighbors.get(current) ?? [])].filter((id) => id !== previous);
      if (onward.length !== 1) break;
      previous = current;
      current = onward[0];
    }
    const first = coordinates.slice(1).map((point) => offset(coordinates[0], point))
      .find((point) => Math.hypot(...point) >= 1);
    if (!first) return null;
    candidates.push({ bearing: (Math.atan2(first[0], first[1]) * 180 / Math.PI + 360) % 360, coordinates });
  }
  return candidates;
}

export function matchOsmArms(origin: Coordinate, tulip: JunctionTulip, ways: Way[]): (Arm | null)[] {
  const candidates = osmArmCandidates(origin, ways);
  if (!candidates) return tulip.bearings.map(() => null);
  return tulip.bearings.map((bearing) => {
    const matches = candidates.filter((candidate) => difference(candidate.bearing, bearing) <= 20);
    if (matches.length !== 1 || tulip.bearings.filter((other) => difference(matches[0].bearing, other) <= 20).length !== 1) return null;
    return sampleArm(origin, matches[0].coordinates, bearing, 'openstreetmap');
  });
}

function junctionMatch(origin: Coordinate, tulip: JunctionTulip, ways: Way[]):
  { tulip: JunctionTulip; extended: boolean } | null {
  const candidates = osmArmCandidates(origin, ways);
  if (!candidates || candidates.length < 2 || candidates.length > 64) return null;
  const bearings = candidates.map(({ bearing }) => Math.round(bearing) % 360);
  if (new Set(bearings).size !== bearings.length) return null;
  const lengths = candidates.map(({ coordinates }) => coordinates.slice(1).reduce((total, point, index) =>
    total + Math.hypot(...offset(coordinates[index], point)), 0));
  if (lengths.some((length) => length < 3)) return null;
  const arms = candidates.map(({ bearing, coordinates }) =>
    sampleArm(coordinates[0], coordinates, bearing, 'openstreetmap', true));
  if (arms.some((arm) => !arm)) return null;
  let matches = tulip.bearings.map((bearing) => {
    const ranked = candidates.map((candidate, index) => ({ index, score: difference(candidate.bearing, bearing) }))
      .filter(({ score }) => score <= 20).sort((a, b) => a.score - b.score);
    if (!ranked.length || (ranked[1] && ranked[1].score - ranked[0].score < 5)) return null;
    return ranked[0].index;
  });
  const extended = matches.some((match) => match === null);
  if (extended) {
    matches = tulip.bearings.map((bearing) => {
      const compatible = candidates.flatMap((candidate, index) => {
        const points = [candidate.bearing, ...arms[index]!.points.filter(([east, north]) =>
          Math.hypot(east, north) >= 1).map(([east, north]) =>
          (Math.atan2(east, north) * 180 / Math.PI + 360) % 360)];
        return points.some((angle) => difference(angle, bearing) <= 20) ? [index] : [];
      });
      return compatible.length === 1 ? compatible[0] : null;
    });
  }
  if (matches.some((match) => match === null) || new Set(matches).size !== matches.length) return null;
  const incoming = matches[tulip.incoming], outgoing = matches[tulip.outgoing];
  if (incoming === null || outgoing === null) return null;
  return { tulip: { bearings, arms, incoming, outgoing }, extended };
}

export function overpassJunction(origin: Coordinate, tulip: JunctionTulip, ways: Way[]): JunctionTulip | null {
  return junctionMatch(origin, tulip, ways)?.tulip ?? null;
}

async function fetchRoadWays(endpoint: string, locations: Coordinate[], radius: number): Promise<Way[]> {
  const query = `[out:json][timeout:8];(${locations.map(([lon, lat]) =>
    `way(around:${radius},${lat},${lon})["highway"];`).join('')});out body geom;`;
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'RallyNavigationTool/0.1 (https://github.com/Sandertjuh7/RallyNavigationTool)' },
    body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !response.body) throw new Error(`Overpass returned HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('Overpass response exceeded the size limit');
    }
    chunks.push(value);
  }
  const ways = parseWays(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
  if (!ways) throw new Error('Overpass returned invalid or incomplete geometry');
  return ways;
}

function conflictsWithDiagram(tulip: JunctionTulip, modifier: string | undefined): boolean {
  const incoming = tulip.arms?.[tulip.incoming]?.points;
  const outgoing = tulip.arms?.[tulip.outgoing]?.points;
  if (!incoming || !outgoing || incoming.length < 2 || outgoing.length < 2) return false;
  const heading = (from: Coordinate, to: Coordinate) =>
    (Math.atan2(to[0] - from[0], to[1] - from[1]) * 180 / Math.PI + 360) % 360;
  const before = heading(incoming[incoming.length - 1], incoming[incoming.length - 2]);
  const after = heading(outgoing[outgoing.length - 2], outgoing[outgoing.length - 1]);
  const turn = ((after - before + 540) % 360) - 180;
  if (modifier === 'left' || modifier === 'sharp left') return turn > -20 && turn < 150;
  if (modifier === 'right' || modifier === 'sharp right') return turn < 20 && turn > -150;
  if (modifier === 'slight left') return turn > 30 && turn < 150;
  if (modifier === 'slight right') return turn < -30 && turn > -150;
  if (modifier === 'straight') return Math.abs(turn) > 70 && Math.abs(turn) < 150;
  return false;
}

export function complexJunction(
  origin: Coordinate, mapped: JunctionTulip, modifier: string | undefined,
  routeGeometry: Coordinate[] | undefined, ways: Way[],
): ComplexJunctionTulip | null {
  if (!routeGeometry || routeGeometry.length < 3 || Math.hypot(...offset(origin, routeGeometry[0])) > 2) return null;
  const locations = new Map<number, Coordinate>();
  const neighbors = new Map<number, Set<number>>();
  for (const way of ways.filter(isDiagramRoad)) for (let index = 0; index < way.nodes.length; index++) {
    const node = way.nodes[index];
    const known = locations.get(node);
    if (known && Math.hypot(...offset(known, way.geometry[index])) > 0.2) return null;
    locations.set(node, way.geometry[index]);
    if (!neighbors.has(node)) neighbors.set(node, new Set());
    if (index && node !== way.nodes[index - 1]) {
      neighbors.get(node)!.add(way.nodes[index - 1]);
      neighbors.get(way.nodes[index - 1])!.add(node);
    }
  }
  const starts = [...locations].filter(([node, position]) =>
    (neighbors.get(node)?.size ?? 0) >= 3 && Math.hypot(...offset(origin, position)) <= 2);
  if (starts.length !== 1) return null;
  const [start, center] = starts[0];
  const incoming = mapped.arms?.[mapped.incoming]?.points;
  if (!incoming || incoming.length < 2) return null;
  const route: Coordinate[] = [...incoming].reverse().map((point) => [...point] as Coordinate);
  route.push([0, 0]);
  const junctions = [start];
  let node = start;
  let travelled = 0;
  let lastJunctionDistance = 0;
  let finished = false;
  const visited = new Set([start]);
  for (const position of routeGeometry.slice(1)) {
    if (route.length >= 256) return null;
    const matches = [...(neighbors.get(node) ?? [])].filter((candidate) =>
      Math.hypot(...offset(position, locations.get(candidate)!)) <= 2);
    if (matches.length !== 1 || visited.has(matches[0])) return null;
    const next = matches[0];
    const from = locations.get(node)!;
    const to = locations.get(next)!;
    const segmentLength = Math.hypot(...offset(from, to));
    if (segmentLength < 0.2) return null;
    if (node === start && difference(bearing(from, to), mapped.bearings[mapped.outgoing]) > 20) return null;
    const target = Math.max(40, lastJunctionDistance + 16);
    if (travelled + segmentLength > target) {
      const ratio = (target - travelled) / segmentLength;
      const a = offset(center, from);
      const b = offset(center, to);
      route.push([a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]);
      finished = true;
      break;
    }
    travelled += segmentLength;
    node = next;
    visited.add(node);
    route.push(offset(center, to));
    if ((neighbors.get(node)?.size ?? 0) >= 3) {
      if (travelled > 40) return null;
      junctions.push(node);
      lastJunctionDistance = travelled;
    }
  }
  if (!finished || junctions.length < 2 || junctions.length > 8) return null;
  const finalDirection = route.slice(-2);
  if (conflictsWithDiagram({
    bearings: mapped.bearings, incoming: mapped.incoming, outgoing: mapped.outgoing,
    arms: mapped.bearings.map((_, index) => index === mapped.incoming
      ? { points: incoming, source: 'openstreetmap' }
      : index === mapped.outgoing ? { points: finalDirection, source: 'openstreetmap' } : null),
  }, modifier)) return null;

  const roads: Coordinate[][] = [];
  const junctionSet = new Set(junctions);
  const connectors = new Set<string>();
  for (const junction of junctions) for (const next of neighbors.get(junction) ?? []) {
    const points = [offset(center, locations.get(junction)!)];
    const seen = new Set([junction]);
    let previous = junction;
    let current = next;
    let length = 0;
    let endNode: number | null = null;
    while (!seen.has(current) && seen.size <= 256) {
      seen.add(current);
      const a = locations.get(previous)!;
      const b = locations.get(current)!;
      const segmentLength = Math.hypot(...offset(a, b));
      if (segmentLength < 0.01) return null;
      if (length + segmentLength > 40) {
        const ratio = (40 - length) / segmentLength;
        const startPoint = offset(center, a);
        const endPoint = offset(center, b);
        points.push([startPoint[0] + (endPoint[0] - startPoint[0]) * ratio,
          startPoint[1] + (endPoint[1] - startPoint[1]) * ratio]);
        length = 40;
        break;
      }
      length += segmentLength;
      points.push(offset(center, b));
      const onward = [...(neighbors.get(current) ?? [])].filter((candidate) => candidate !== previous);
      if (onward.length !== 1) {
        endNode = current;
        break;
      }
      previous = current;
      current = onward[0];
    }
    if (length < 2 || points.length < 2) return null;
    if (endNode !== null && (neighbors.get(endNode)?.size ?? 0) >= 3 &&
      (length <= 18 || junctionSet.has(endNode))) {
      const forward = [...seen].join(':'), reverse = [...seen].reverse().join(':');
      const key = forward < reverse ? forward : reverse;
      if (connectors.has(key)) continue;
      connectors.add(key);
      roads.push(points);
    } else {
      const shortened = [points[0]];
      let drawn = 0;
      for (let index = 1; index < points.length; index++) {
        const segment = distance(points[index - 1], points[index]);
        if (drawn + segment > COMPLEX_STUB_LENGTH) {
          const remaining = COMPLEX_STUB_LENGTH - drawn;
          if (remaining > 0.01) {
            const ratio = remaining / segment;
            shortened.push([
              points[index - 1][0] + (points[index][0] - points[index - 1][0]) * ratio,
              points[index - 1][1] + (points[index][1] - points[index - 1][1]) * ratio,
            ]);
          }
          break;
        }
        shortened.push(points[index]);
        drawn += segment;
      }
      roads.push(shortened);
    }
  }
  if (roads.length > 40 || roads.reduce((count, road) => count + road.length, 0) > 256) return null;
  return { kind: 'complex-junction', roads, route };
}

function bearing(origin: Coordinate, destination: Coordinate): number {
  const [east, north] = offset(origin, destination);
  return (Math.atan2(east, north) * 180 / Math.PI + 360) % 360;
}

function nearestNode(location: Coordinate, nodes: number[], locations: Map<number, Coordinate>): number | null {
  const ranked = nodes.map((node) => ({ node, distance: Math.hypot(...offset(location, locations.get(node)!)) }))
    .sort((a, b) => a.distance - b.distance);
  if (!ranked.length || ranked[0].distance > 30 || (ranked[1] && ranked[1].distance - ranked[0].distance < 1)) return null;
  return ranked[0].node;
}

export function roundaboutTopology(
  entry: Coordinate, exit: Coordinate, bearingBefore: number, bearingAfter: number, ways: Way[],
  routeGeometry?: Coordinate[],
): (RoundaboutTopology & { diagramWarnings: string[] }) | null {
  ways = ways.filter(isDiagramRoad);
  const ringWays = ways.filter((way) => way.tags?.junction === 'roundabout' || way.tags?.junction === 'circular');
  if (!ringWays.length) return null;
  const locations = new Map<number, Coordinate>();
  const allNeighbors = new Map<number, Set<number>>();
  const ringNeighbors = new Map<number, Set<number>>();
  const ringIds = new Set(ringWays.map((way) => way.id).filter((id): id is number => id !== undefined));
  for (const way of ways) for (let i = 0; i < way.nodes.length; i++) {
    const node = way.nodes[i];
    locations.set(node, way.geometry[i]);
    if (!allNeighbors.has(node)) allNeighbors.set(node, new Set());
    if (i > 0) {
      const previous = way.nodes[i - 1];
      allNeighbors.get(node)!.add(previous);
      allNeighbors.get(previous)!.add(node);
      if (ringIds.has(way.id!)) {
        if (!ringNeighbors.has(node)) ringNeighbors.set(node, new Set());
        if (!ringNeighbors.has(previous)) ringNeighbors.set(previous, new Set());
        ringNeighbors.get(node)!.add(previous);
        ringNeighbors.get(previous)!.add(node);
      }
    }
  }
  const candidates = [...ringNeighbors.keys()].filter((node) =>
    [...(allNeighbors.get(node) ?? [])].some((neighbor) => !ringNeighbors.get(node)?.has(neighbor)));
  const start = nearestNode(entry, candidates, locations);
  if (start === null) return null;
  const component = new Set<number>();
  const pending = [start];
  while (pending.length) {
    const node = pending.pop()!;
    if (component.has(node)) continue;
    component.add(node);
    pending.push(...(ringNeighbors.get(node) ?? []));
  }
  if (component.size < 4 || component.size > 256 ||
    [...component].some((node) => ringNeighbors.get(node)?.size !== 2)) return null;
  const exitNode = nearestNode(exit, candidates.filter((node) => component.has(node)), locations);
  if (exitNode === null || exitNode === start) return null;
  const adjacent = [...ringNeighbors.get(start)!];
  const routeNext = (first: number): number[] => {
    const order = [start];
    let previous = start;
    let current = first;
    while (current !== start && order.length <= component.size) {
      order.push(current);
      const next = [...ringNeighbors.get(current)!].find((node) => node !== previous);
      if (next === undefined) return [];
      previous = current;
      current = next;
    }
    return current === start && order.length === component.size ? order : [];
  };
  const orders = adjacent.map(routeNext);
  if (orders.some((order) => order.length !== component.size)) return null;
  const entryRoutePoint = routeGeometry?.reduce((closest, point, index) =>
    distance(offset(entry, point), [0, 0]) < distance(offset(entry, routeGeometry[closest]), [0, 0]) ? index : closest, 0);
  const routeNextPoint = entryRoutePoint === undefined ? undefined :
    routeGeometry!.slice(entryRoutePoint + 1).find((point) => Math.hypot(...offset(entry, point)) > 1);
  const routeBearing = routeNextPoint ? bearing(entry, routeNextPoint) : undefined;
  const tangentBearings = orders.map((order) => {
    if (routeBearing !== undefined) return bearing(locations.get(start)!, locations.get(order[1])!);
    const exitIndex = order.indexOf(exitNode);
    return exitIndex < 1 ? 360 : bearing(locations.get(order[exitIndex - 1])!, locations.get(exitNode)!);
  });
  const scores = tangentBearings.map((value) => difference(value, routeBearing ?? bearingAfter));
  const direction = scores[0] === scores[1] ? -1 : scores[0] < scores[1] ? 0 : 1;
  if (direction === -1) return null;
  const orderedRing = orders[direction];
  if (scores[direction] > (routeBearing === undefined ? 100 : 60)) return null;
  const exitIndex = orderedRing.indexOf(exitNode);
  if (exitIndex < 1) return null;

  const arms: RoundaboutTopology['arms'] = [];
  const armWays: { name?: string; ref?: string; flow: number }[] = [];
  const armPaths: { nodes: Set<number>; points: Coordinate[] }[] = [];
  let omittedArms = 0;
  for (const [ringIndex, node] of orderedRing.entries()) {
    for (const neighbor of allNeighbors.get(node) ?? []) {
      if (component.has(neighbor)) continue;
      const coords = [locations.get(node)!];
      const visited = new Set([node]);
      let previous = node;
      let current = neighbor;
      let length = 0;
      while (!visited.has(current) && visited.size <= 256) {
        visited.add(current);
        const point = locations.get(current)!;
        length += Math.hypot(...offset(coords[coords.length - 1], point));
        coords.push(point);
        if (length >= ARM_LENGTH) break;
        const onward = [...(allNeighbors.get(current) ?? [])].filter((id) => id !== previous);
        if (onward.length !== 1) break;
        previous = current;
        current = onward[0];
      }
      const armBearing = bearing(coords[0], coords[1]);
      const arm = sampleArm(coords[0], coords, armBearing, 'openstreetmap', true);
      if (!arm) {
        omittedArms++;
        continue;
      }
      if (arms.length >= 64) return null;
      const base = offset(entry, locations.get(node)!);
      arms.push({
        ringIndex,
        points: arm.points.map(([east, north]) => [base[0] + east, base[1] + north]),
      });
      const edges = ways.flatMap((way) => way.nodes.slice(1).flatMap((end, i) => {
        const start = way.nodes[i];
        if (!((start === node && end === neighbor) || (start === neighbor && end === node))) return [];
        const oneway = way.tags?.oneway;
        const direction = oneway === 'yes' || oneway === '1' || oneway === 'true' ? 1 : oneway === '-1' ? -1 : 0;
        const name = typeof way.tags?.name === 'string' ? way.tags.name.trim().toLowerCase() : undefined;
        const ref = typeof way.tags?.ref === 'string' ? way.tags.ref.trim().toLowerCase() : undefined;
        return [{ name, ref, flow: direction * (start === node ? 1 : -1) }];
      }));
      const identity: { name?: string; ref?: string; flow: number } = edges.length === 1 ? edges[0] : { flow: 0 };
      armWays.push(identity);
      const roadNeighbors = new Map<number, Set<number>>();
      for (const way of ways) {
        if (ringIds.has(way.id!)) continue;
        const name = typeof way.tags?.name === 'string' ? way.tags.name.trim().toLowerCase() : undefined;
        const ref = typeof way.tags?.ref === 'string' ? way.tags.ref.trim().toLowerCase() : undefined;
        if (!((identity.name && identity.name === name) || (identity.ref && identity.ref === ref))) continue;
        for (let i = 1; i < way.nodes.length; i++) {
          const a = way.nodes[i - 1], b = way.nodes[i];
          if (!roadNeighbors.has(a)) roadNeighbors.set(a, new Set());
          if (!roadNeighbors.has(b)) roadNeighbors.set(b, new Set());
          roadNeighbors.get(a)!.add(b);
          roadNeighbors.get(b)!.add(a);
        }
      }
      const path = new Set<number>();
      const pathPoints = [locations.get(node)!];
      const seen = new Set([node]);
      let prior = node;
      let next = neighbor;
      let travelled = 0;
      while (!seen.has(next) && !component.has(next) && seen.size <= 256) {
        const from = locations.get(prior)!;
        const to = locations.get(next)!;
        const length = Math.hypot(...offset(from, to));
        if (travelled + length > 80) {
          const fraction = (80 - travelled) / length;
          pathPoints.push([from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction]);
          break;
        }
        travelled += length;
        seen.add(next);
        path.add(next);
        pathPoints.push(locations.get(next)!);
        const onward = [...(roadNeighbors.get(next) ?? [])].filter((id) => id !== prior);
        if (onward.length !== 1) break;
        prior = next;
        next = onward[0];
      }
      armPaths.push({ nodes: path, points: pathPoints });
    }
  }
  const matchingArmIndex = (ringIndex: number, target: number): number => {
    const candidates = arms.map((arm, index) => ({ arm, index }))
      .filter(({ arm }) => arm.ringIndex === ringIndex)
      .map(({ arm, index }) => ({
        index,
        bearing: (Math.atan2(
          arm.points[0][0] - offset(entry, locations.get(orderedRing[ringIndex])!)[0],
          arm.points[0][1] - offset(entry, locations.get(orderedRing[ringIndex])!)[1],
        ) * 180 / Math.PI + 360) % 360,
      }))
      .sort((a, b) => difference(a.bearing, target) - difference(b.bearing, target));
    if (!candidates.length || difference(candidates[0].bearing, target) > 35 ||
      (candidates[1] && difference(candidates[1].bearing, target) - difference(candidates[0].bearing, target) < 10)) return -1;
    return candidates[0].index;
  };
  const selectedEntry = matchingArmIndex(0, (bearingBefore + 180) % 360);
  const selectedExit = matchingArmIndex(exitIndex, bearingAfter);
  if (selectedEntry < 0 || selectedExit < 0) return null;
  const pairCache = new Map<string, {
    sameRoad: boolean; startGap: number; endGap: number; angle: number;
    firstFlow: number; secondFlow: number; sharedRoad: boolean; firstLength: number; secondLength: number;
  }>();
  const pairGeometry = (index: number, otherIndex: number) => {
    if (index > otherIndex) [index, otherIndex] = [otherIndex, index];
    const key = `${index}:${otherIndex}`;
    const cached = pairCache.get(key);
    if (cached) return cached;
    const arm = arms[index], other = arms[otherIndex];
    const first = armWays[index];
    const second = armWays[otherIndex];
    const start = offset(entry, locations.get(orderedRing[arm.ringIndex])!);
    const otherStart = offset(entry, locations.get(orderedRing[other.ringIndex])!);
    const sampled = sampleArm(locations.get(orderedRing[arm.ringIndex])!, armPaths[index].points,
      bearing(locations.get(orderedRing[arm.ringIndex])!, armPaths[index].points[1] ?? locations.get(orderedRing[arm.ringIndex])!),
      'openstreetmap');
    const otherSampled = sampleArm(locations.get(orderedRing[other.ringIndex])!, armPaths[otherIndex].points,
      bearing(locations.get(orderedRing[other.ringIndex])!, armPaths[otherIndex].points[1] ?? locations.get(orderedRing[other.ringIndex])!),
      'openstreetmap');
    const end: Coordinate = sampled ? [start[0] + sampled.points[5][0], start[1] + sampled.points[5][1]] : arm.points.at(-1)!;
    const otherEnd: Coordinate = otherSampled ? [otherStart[0] + otherSampled.points[5][0], otherStart[1] + otherSampled.points[5][1]] : other.points.at(-1)!;
    const direction = (point: Coordinate, origin: Coordinate) =>
      (Math.atan2(point[0] - origin[0], point[1] - origin[1]) * 180 / Math.PI + 360) % 360;
    const metrics = {
      sameRoad: Boolean((first.name && first.name === second.name) || (first.ref && first.ref === second.ref)),
      startGap: distance(start, otherStart), endGap: distance(end, otherEnd),
      angle: difference(direction(end, start), direction(otherEnd, otherStart)),
      firstFlow: first.flow, secondFlow: second.flow,
      sharedRoad: distance(start, otherStart) <= 25 &&
        [...armPaths[index].nodes].some((node) => armPaths[otherIndex].nodes.has(node)),
      firstLength: distance(start, end), secondLength: distance(otherStart, otherEnd),
    };
    pairCache.set(key, metrics);
    return metrics;
  };
  const parent = arms.map((_, index) => index);
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index];
    return index;
  };
  for (let index = 0; index < arms.length; index++) for (let other = index + 1; other < arms.length; other++) {
    if (arms[index].ringIndex === arms[other].ringIndex ||
      [index, other].includes(selectedEntry) && [index, other].includes(selectedExit)) continue;
    const metric = pairGeometry(index, other);
    if (metric.sameRoad && metric.firstFlow !== 0 && metric.firstFlow === metric.secondFlow &&
      metric.firstLength >= 20 && metric.secondLength >= 20 &&
      metric.startGap <= 12 && metric.endGap <= 9 && metric.angle <= 10) {
      const a = root(index), b = root(other);
      const members = parent.flatMap((_, member) => root(member) === a || root(member) === b ? [member] : []);
      if (a !== b && members.length <= 4 && !(members.includes(selectedEntry) && members.includes(selectedExit)) &&
        members.every((first) => members.every((second) => first === second ||
          (arms[first].ringIndex !== arms[second].ringIndex &&
            pairGeometry(first, second).sameRoad && pairGeometry(first, second).startGap <= 12 &&
            pairGeometry(first, second).endGap <= 9 && pairGeometry(first, second).angle <= 10)))) parent[b] = a;
    }
  }
  const groups = [...new Set(parent.map((_, index) => root(index)))].map((id) =>
    parent.flatMap((_, index) => root(index) === id ? [index] : []));
  const possiblePairs = groups.map((group, index) => groups.flatMap((other, otherIndex) => {
    if (index === otherIndex ||
      (group.includes(selectedEntry) && other.includes(selectedExit)) ||
      (group.includes(selectedExit) && other.includes(selectedEntry))) return [];
    const matches = group.some((a) => other.some((b) => {
      if (arms[a].ringIndex === arms[b].ringIndex) return false;
      const metric = pairGeometry(a, b);
      if (!metric.sameRoad || metric.startGap > 25) return false;
      const parallel = metric.endGap <= 15 && metric.angle <= 30;
      const opposite = metric.firstFlow !== 0 && metric.firstFlow === -metric.secondFlow;
      const oneUnknown = (metric.firstFlow === 0) !== (metric.secondFlow === 0);
      return (opposite && (metric.sharedRoad || parallel)) || (oneUnknown && metric.sharedRoad && parallel);
    }));
    return matches ? [otherIndex] : [];
  }));
  const pairedArms: [number, number][] = [];
  const groupedArms: number[][] = [];
  const consumed = new Set<number>();
  possiblePairs.forEach((matches, index) => {
    if (matches.length === 1 && matches[0] > index &&
      possiblePairs[matches[0]].length === 1 && possiblePairs[matches[0]][0] === index) {
      const merged = [...groups[index], ...groups[matches[0]]];
      if (merged.length === 2) pairedArms.push([merged[0], merged[1]]);
      else groupedArms.push(merged);
      consumed.add(index);
      consumed.add(matches[0]);
    }
  });
  groups.forEach((group, index) => {
    if (group.length > 1 && !consumed.has(index)) groupedArms.push(group);
  });
  const diagramWarnings = omittedArms ? [`${omittedArms} mapped road arm(s) could not be drawn.`] : [];
  return {
    ring: orderedRing.map((node) => offset(entry, locations.get(node)!)),
    arms,
    entryArm: selectedEntry,
    exitArm: selectedExit,
    ...(pairedArms.length ? { pairedArms } : {}),
    ...(groupedArms.length ? { groupedArms } : {}),
    diagramWarnings,
  };
}

export async function enrichRoadGeometry(instructions: Instruction[], endpoint: string): Promise<void> {
  const junctions = instructions.filter((instruction) =>
    instruction.tulip !== null && !('kind' in instruction.tulip));
  const roundabouts = instructions.filter((instruction) =>
    instruction.tulip !== null && 'kind' in instruction.tulip && instruction.tulip.kind === 'roundabout' &&
    instruction.tulip.entryLocation && instruction.tulip.exitLocation &&
    instruction.tulip.bearingBefore !== undefined && instruction.tulip.bearingAfter !== undefined);
  const selected = junctions.slice(0, MAX_JUNCTIONS);
  const selectedRoundabouts = roundabouts.slice(0, MAX_JUNCTIONS);
  let ways: Way[] | null = null;
  let failure: string | null = null;
  if (selected.length || selectedRoundabouts.length) {
    const locations = [
      ...selected.map(({ location }) => location),
      ...selectedRoundabouts.flatMap((instruction) => {
        const tulip = instruction.tulip;
        return tulip && 'kind' in tulip && tulip.kind === 'roundabout'
          ? [tulip.entryLocation!, tulip.exitLocation!] : [];
      }),
    ];
    try {
      ways = await fetchRoadWays(endpoint, locations, 50);
    } catch (error) {
      failure = 'OpenStreetMap road geometry could not be retrieved.';
      console.error('Road geometry lookup failed:', error);
    }
  }
  let expandedWays: Way[] | null = null;
  let expandedFailure = false;
  if (ways) {
    const missing = selected.filter((instruction) => {
      const tulip = instruction.tulip;
      return tulip !== null && !('kind' in tulip) && !overpassJunction(instruction.location, tulip, ways!);
    });
    if (missing.length) {
      try {
        expandedWays = await fetchRoadWays(endpoint, missing.map(({ location }) => location), 100);
      } catch (error) {
        expandedFailure = true;
        console.error('Expanded road geometry lookup failed:', error);
      }
    }
  }
  for (const [index, instruction] of junctions.entries()) {
    const tulip = instruction.tulip;
    if (!tulip || 'kind' in tulip) continue;
    const initial = ways && index < MAX_JUNCTIONS ? junctionMatch(instruction.location, tulip, ways) : null;
    const mapped = initial ?? (expandedWays && index < MAX_JUNCTIONS
      ? junctionMatch(instruction.location, tulip, expandedWays) : null);
    const matchedWays = initial ? ways : expandedWays;
    const warning = mapped && (mapped.extended || !initial)
      ? 'Expanded road matching is experimental. Verify this junction before using the roadbook.' : null;
    if (!mapped) {
      instruction.tulip = null;
      instruction.diagramReason = failure ?? (index >= MAX_JUNCTIONS
        ? 'Overpass road geometry lookup limit reached.'
        : expandedFailure ? 'Overpass roads could not be matched reliably, and the expanded lookup failed.'
          : 'Overpass roads could not all be matched reliably to the route intersection.');
    } else if (conflictsWithDiagram(mapped.tulip, maneuverModifier(instruction))) {
      instruction.tulip = matchedWays ? complexJunction(instruction.location, mapped.tulip,
        maneuverModifier(instruction), maneuverRoute(instruction), matchedWays) : null;
      instruction.diagramReason = instruction.tulip ? warning :
        'The drawn direction may conflict with the instruction. Verify this junction on the map before using the roadbook.';
    } else {
      instruction.tulip = mapped.tulip;
      instruction.diagramReason = warning;
    }
  }
  for (const [index, instruction] of roundabouts.entries()) {
    const tulip = instruction.tulip;
    if (!tulip || !('kind' in tulip) || tulip.kind !== 'roundabout') continue;
    const result = index < MAX_JUNCTIONS && ways
      ? roundaboutTopology(tulip.entryLocation!, tulip.exitLocation!,
        tulip.bearingBefore!, tulip.bearingAfter!, ways, tulip.routeGeometry)
      : null;
    if (result) {
      const { diagramWarnings, ...topology } = result;
      tulip.topology = topology;
      instruction.diagramReason = diagramWarnings.length ? diagramWarnings.join(' ') : null;
    }
    delete tulip.routeGeometry;
    delete tulip.routeIntersections;
    if (!result) {
      instruction.tulip = null;
      instruction.diagramReason = index >= MAX_JUNCTIONS
        ? 'Overpass roundabout geometry lookup limit reached.'
        : `Overpass: ${failure ?? 'The roundabout ring or its connecting roads could not be matched reliably.'}`;
    }
  }
}
