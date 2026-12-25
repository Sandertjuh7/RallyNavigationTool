export type Point = { x: number; y: number };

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
};

export function mappedRoundaboutGeometry(topology: RoundaboutTopology): {
  ring: [number, number][];
  arms: [number, number][][];
  entryArm: number;
  exitArm: number;
} {
  const xs = topology.ring.map(([x]) => x);
  const ys = topology.ring.map(([, y]) => y);
  const center: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const radius = Math.max(...topology.ring.map(([x, y]) => Math.hypot(x - center[0], y - center[1])), 0.01);
  const ring = topology.ring.map(([x, y]) => [(x - center[0]) * 14 / radius, (y - center[1]) * 14 / radius] as [number, number]);
  const paths = topology.arms.map((arm) => {
    const origin = topology.ring[arm.ringIndex];
    const root = ring[arm.ringIndex];
    const length = Math.max(Math.hypot(arm.points.at(-1)![0] - origin[0], arm.points.at(-1)![1] - origin[1]), 0.01);
    return [root, ...arm.points.map(([x, y]) => [
      root[0] + (x - origin[0]) * 17 / length,
      root[1] + (y - origin[1]) * 17 / length,
    ] as [number, number])];
  });
  const paired = new Map<number, number>();
  for (const [a, b] of topology.pairedArms ?? []) {
    paired.set(a, b);
    paired.set(b, a);
  }
  const indices = new Map<number, number>();
  const arms: [number, number][][] = [];
  paths.forEach((path, index) => {
    const partner = paired.get(index);
    if (partner !== undefined && partner < index) {
      indices.set(index, indices.get(partner)!);
      return;
    }
    indices.set(index, arms.length);
    arms.push(partner === undefined ? path : path.map(([x, y], i) => [
      (x + paths[partner][i][0]) / 2, (y + paths[partner][i][1]) / 2,
    ]));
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
