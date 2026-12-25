import type { Instruction } from './instructions.js';
import type { JunctionTulip } from './tulip.js';

type Coordinate = [number, number];
type Arm = { points: Coordinate[]; source: 'osrm' | 'openstreetmap' };
type Way = { nodes: number[]; geometry: Coordinate[] };

const ARM_LENGTH = 24;
const ARM_SEGMENTS = 6;
const MAX_JUNCTIONS = 40;
const MAX_RESPONSE_BYTES = 2_000_000;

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

// Samples are metres east/north, outward from the junction.
export function sampleArm(origin: Coordinate, coordinates: Coordinate[], bearing: number, source: Arm['source']): Arm | null {
  if (coordinates.length < 2 || distance(offset(origin, coordinates[0]), [0, 0]) > 5) return null;
  const points = coordinates.map((point) => offset(origin, point));
  points[0] = [0, 0];
  const first = points.find((point) => Math.hypot(...point) >= 1);
  if (!first || difference((Math.atan2(first[0], first[1]) * 180 / Math.PI + 360) % 360, bearing) > 25) return null;
  const samples: Coordinate[] = [];
  let travelled = 0;
  for (let i = 1; i < points.length && samples.length < ARM_SEGMENTS; i++) {
    const length = distance(points[i - 1], points[i]);
    while (length > 0 && samples.length < ARM_SEGMENTS && travelled + length >= (samples.length + 1) * ARM_LENGTH / ARM_SEGMENTS) {
      const ratio = ((samples.length + 1) * ARM_LENGTH / ARM_SEGMENTS - travelled) / length;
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
    ways.push({ nodes: element.nodes, geometry });
  }
  return ways;
}

export function matchOsmArms(origin: Coordinate, tulip: JunctionTulip, ways: Way[]): (Arm | null)[] {
  const locations = new Map<number, Coordinate>();
  const neighbors = new Map<number, Set<number>>();
  for (const way of ways) for (let i = 0; i < way.nodes.length; i++) {
    const node = way.nodes[i];
    const known = locations.get(node);
    if (known && distance(offset(known, way.geometry[i]), [0, 0]) > 0.2) {
      return tulip.bearings.map(() => null);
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
    // Ignore only adjacent shape nodes; separate nearby junctions remain ambiguous.
    if (junctions.length !== 1 || nearby.some((id) => id !== junctions[0] &&
      (neighbors.get(id)?.size !== 2 || !neighbors.get(junctions[0])?.has(id)))) {
      return tulip.bearings.map(() => null);
    }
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
    if (first) candidates.push({ bearing: (Math.atan2(first[0], first[1]) * 180 / Math.PI + 360) % 360, coordinates });
  }
  return tulip.bearings.map((bearing) => {
    const matches = candidates.filter((candidate) => difference(candidate.bearing, bearing) <= 20);
    if (matches.length !== 1 || tulip.bearings.filter((other) => difference(matches[0].bearing, other) <= 20).length !== 1) return null;
    return sampleArm(origin, matches[0].coordinates, bearing, 'openstreetmap');
  });
}

export async function enrichRoadGeometry(instructions: Instruction[], endpoint: string): Promise<void> {
  const junctions = instructions.filter((instruction): instruction is Instruction & { tulip: JunctionTulip } =>
    instruction.tulip !== null && !('kind' in instruction.tulip));
  const selected = junctions.slice(0, MAX_JUNCTIONS);
  let ways: Way[] | null = null;
  let failure: string | null = null;
  if (selected.length) {
    const query = `[out:json][timeout:8];(${selected.map(({ location: [lon, lat] }) =>
      `way(around:35,${lat},${lon})["highway"];`).join('')});out body geom;`;
    try {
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
      ways = parseWays(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
      if (!ways) throw new Error('Overpass returned invalid or incomplete geometry');
    } catch (error) {
      failure = 'OpenStreetMap road geometry could not be retrieved.';
      console.error('Road geometry lookup failed:', error);
    }
  }
  for (const [index, instruction] of junctions.entries()) {
    const tulip = instruction.tulip;
    const arms = tulip.arms ?? tulip.bearings.map(() => null);
    if (ways && index < MAX_JUNCTIONS) {
      const matched = matchOsmArms(instruction.location, tulip, ways);
      matched.forEach((arm, i) => { if (!arms[i] && arm) arms[i] = arm; });
    }
    tulip.arms = arms;
    const missing = arms.filter((arm) => arm === null).length;
    instruction.diagramReason = missing
      ? `${failure ?? (index >= MAX_JUNCTIONS ? 'Road geometry lookup limit reached.' : 'Some roads could not be matched reliably.')} ${missing} arm(s) shown as straight bearing-only lines.`
      : 'Experimental road geometry; road shapes and junction matching are not verified.';
  }
}
