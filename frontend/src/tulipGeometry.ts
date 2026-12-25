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
