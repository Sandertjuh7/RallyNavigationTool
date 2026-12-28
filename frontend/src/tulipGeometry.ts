export type Point = { x: number; y: number };

export type ComplexJunctionTulip = { kind: 'complex-junction'; roads: [number, number][][]; route: [number, number][] };

export function isComplexJunctionTulip(value: unknown): value is ComplexJunctionTulip {
  const path = (points: unknown): points is [number, number][] =>
    Array.isArray(points) && points.length >= 2 && points.length <= 256 &&
    points.every((point) => Array.isArray(point) && point.length === 2 &&
      point.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate)) &&
      Math.hypot(point[0], point[1]) <= 100) &&
    points.every((point, index) => index === 0 ||
      Math.hypot(point[0] - points[index - 1][0], point[1] - points[index - 1][1]) > 0.01);
  return typeof value === 'object' && value !== null && 'kind' in value && value.kind === 'complex-junction' &&
    'roads' in value && Array.isArray(value.roads) && value.roads.length >= 2 &&
    value.roads.length <= 40 && value.roads.every(path) && 'route' in value && path(value.route);
}

export type JunctionTulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
  arms?: ({ points: [number, number][]; source: 'osrm' | 'openstreetmap' } | null)[];
};

export type JunctionGeometry = {
  points: Point[];
  paths: number[][];
  start: number;
  arrow: number;
};

export type RoundaboutTopology = {
  ring: [number, number][];
  arms: { ringIndex: number; points: [number, number][] }[];
  entryArm: number;
  exitArm: number;
  pairedArms?: [number, number][];
  groupedArms?: number[][];
};

export function isRoundaboutArmGroups(value: object, armCount: number, entry: number, exit: number): boolean {
  const used = new Set<number>();
  for (const key of ['pairedArms', 'groupedArms'] as const) {
    const groups = key === 'pairedArms'
      ? ('pairedArms' in value ? value.pairedArms : [])
      : ('groupedArms' in value ? value.groupedArms : []);
    if (!Array.isArray(groups)) return false;
    for (const group of groups) {
      if (!Array.isArray(group) || (key === 'pairedArms' ? group.length !== 2 : group.length < 2) ||
        group.length > armCount || new Set(group).size !== group.length ||
        !group.every((index: unknown) => typeof index === 'number' && Number.isInteger(index) &&
          index >= 0 && index < armCount && !used.has(index)) ||
        (group.includes(entry) && group.includes(exit))) return false;
      group.forEach((index) => used.add(index));
    }
  }
  return true;
}

export function mappedRoundaboutGeometry(topology: RoundaboutTopology): {
  ring: [number, number][];
  arms: [number, number][][];
  entryArm: number;
  exitArm: number;
} {
  const xs = topology.ring.map(([x]) => x);
  const ys = topology.ring.map(([, y]) => y);
  const center: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const ring = Array.from({ length: 64 }, (_, index) => {
    const angle = 2 * Math.PI * index / 64;
    return [14 * Math.cos(angle), 14 * Math.sin(angle)] as [number, number];
  });
  const paths = topology.arms.map((arm) => {
    const origin = topology.ring[arm.ringIndex];
    let dx = origin[0] - center[0];
    let dy = origin[1] - center[1];
    if (Math.hypot(dx, dy) < 0.01) {
      dx = arm.points[0][0] - origin[0];
      dy = arm.points[0][1] - origin[1];
    }
    const length = Math.hypot(dx, dy) || 1;
    return [[14 * dx / length, 14 * dy / length], [31 * dx / length, 31 * dy / length]] as [number, number][];
  });
  const groupedArms = [...(topology.pairedArms ?? []), ...(topology.groupedArms ?? [])];
  const membership = new Map<number, number[]>();
  for (const group of groupedArms) for (const member of group) membership.set(member, group);
  const indices = new Map<number, number>();
  const arms: [number, number][][] = [];
  paths.forEach((path, index) => {
    const group = membership.get(index);
    const representative = group ? Math.min(...group) : index;
    if (representative !== index) {
      indices.set(index, indices.get(representative)!);
      return;
    }
    indices.set(index, arms.length);
    if (!group) {
      arms.push(path);
    } else {
      const direction = (armIndex: number): [number, number] | null => {
        const arm = topology.arms[armIndex];
        const origin = topology.ring[arm.ringIndex];
        const end = arm.points.at(-1)!;
        const dx = end[0] - origin[0], dy = end[1] - origin[1];
        const length = Math.hypot(dx, dy);
        const radial = paths[armIndex][0];
        if (length < 8 || dx * radial[0] + dy * radial[1] <= 0) return null;
        return [dx / length, dy / length];
      };
      const directions = group.map(direction);
      const aligned = directions.every((first) => first !== null &&
        directions.every((second) => second !== null && first[0] * second[0] + first[1] * second[1] >= Math.SQRT1_2));
      const vectors = aligned ? directions.filter((point): point is [number, number] => point !== null) :
        group.map((member) => paths[member][0]);
      const x = vectors.reduce((sum, point) => sum + point[0], 0);
      const y = vectors.reduce((sum, point) => sum + point[1], 0);
      const length = Math.hypot(x, y);
      const middle = length > 0.01 ? [x / length, y / length] : [path[0][0] / 14, path[0][1] / 14];
      arms.push([[middle[0] * 14, middle[1] * 14], [middle[0] * 31, middle[1] * 31]]);
    }
  });
  const grouped = new Set<number>();
  arms.forEach((arm, index) => {
    if (grouped.has(index)) return;
    const same = arms.flatMap((other, otherIndex) =>
      Math.hypot(other[0][0] - arm[0][0], other[0][1] - arm[0][1]) < 0.001 ? [otherIndex] : []);
    same.forEach((i) => grouped.add(i));
    if (same.length < 2) return;
    const base = Math.atan2(arm[0][1], arm[0][0]);
    const relativeDirection = (displayIndex: number) => {
      const originalIndex = [...indices].find(([, value]) => value === displayIndex)![0];
      const original = topology.arms[originalIndex];
      const origin = topology.ring[original.ringIndex];
      const end = original.points.at(-1)!;
      const direction = Math.atan2(end[1] - origin[1], end[0] - origin[0]);
      return Math.atan2(Math.sin(direction - base), Math.cos(direction - base));
    };
    same.sort((a, b) => relativeDirection(a) - relativeDirection(b));
    same.forEach((i, position) => {
      const angle = base + (position - (same.length - 1) / 2) * Math.PI / 18;
      arms[i] = [[14 * Math.cos(angle), 14 * Math.sin(angle)],
        [31 * Math.cos(angle), 31 * Math.sin(angle)]];
    });
  });
  return { ring, arms, entryArm: indices.get(topology.entryArm)!, exitArm: indices.get(topology.exitArm)! };
}

export function roundaboutProjection(
  coordinates: [number, number][], start: [number, number], next: [number, number],
  maxScale = Infinity,
): { points: [number, number][]; startY: number } {
  const angle = -Math.PI / 2 - Math.atan2(-(next[1] - start[1]), next[0] - start[0]);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const rotated = coordinates.map(([east, north]) => {
    const x = east - start[0];
    const y = start[1] - north;
    return [x * cosine - y * sine, x * sine + y * cosine] as [number, number];
  });
  const maxX = Math.max(...rotated.map(([x]) => Math.abs(x)), 1);
  const minY = Math.min(...rotated.map(([, y]) => y), 0);
  const maxY = Math.max(...rotated.map(([, y]) => y), 0);
  const scale = Math.min(maxScale, 40 / maxX, 80 / Math.max(maxY - minY, 1), minY < 0 ? 70 / -minY : Infinity);
  const startY = Math.max(10 - minY * scale, Math.min(80, 90 - maxY * scale));
  return { points: rotated.map(([x, y]) => [50 + x * scale, startY + y * scale]), startY };
}

export function complexJunctionGeometry(tulip: ComplexJunctionTulip): {
  roads: [number, number][][];
  route: [number, number][];
} {
  const coordinates = [...tulip.roads.flat(), ...tulip.route];
  const projection = roundaboutProjection(coordinates, tulip.route[0], tulip.route[1]);
  let index = 0;
  const roads = tulip.roads.map((road) => road.map(() => projection.points[index++]));
  return { roads, route: tulip.route.map(() => projection.points[index++]) };
}

export function junctionGeometry(tulip: JunctionTulip): JunctionGeometry {
  const points: Point[] = [{ x: 0, y: 0 }];
  const paths: number[][] = [];

  for (const [index, bearing] of tulip.bearings.entries()) {
    const arm = tulip.arms?.[index];
    const angle = bearing * Math.PI / 180;
    const samples = arm ? arm.points : Array.from({ length: 6 }, (_, i) =>
      [Math.sin(angle) * 24 * (i + 1) / 6, Math.cos(angle) * 24 * (i + 1) / 6]);
    const path = [0];
    for (const [east, north] of samples) {
      points.push({ x: east, y: -north });
      path.push(points.length - 1);
    }
    paths.push(path);
  }

  const incoming = paths[tulip.incoming];
  const start = incoming[incoming.length - 1];
  const arrow = paths[tulip.outgoing][paths[tulip.outgoing].length - 1];
  const origin = points[start];
  const previous = points[incoming[incoming.length - 2]];
  const rotation = -Math.PI / 2 - Math.atan2(previous.y - origin.y, previous.x - origin.x);
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const rotated = points.map(({ x, y }) => ({
    x: (x - origin.x) * cosine - (y - origin.y) * sine,
    y: (x - origin.x) * sine + (y - origin.y) * cosine,
  }));
  const horizontalExtent = Math.max(...rotated.map(({ x }) => Math.abs(x)));
  const minY = Math.min(...rotated.map(({ y }) => y));
  const maxY = Math.max(...rotated.map(({ y }) => y));
  const scale = Math.min(horizontalExtent > 0 ? 40 / horizontalExtent : Infinity,
    maxY > minY ? 80 / (maxY - minY) : Infinity,
    minY < 0 ? 70 / -minY : Infinity);
  const startY = Math.max(10 - minY * scale, Math.min(80, 90 - maxY * scale));
  return {
    points: rotated.map(({ x, y }) => ({ x: 50 + x * scale, y: startY + y * scale })),
    paths, start, arrow,
  };
}
