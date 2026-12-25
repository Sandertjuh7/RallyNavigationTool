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
  const incomingBearing = tulip.bearings[tulip.incoming];
  const points: Point[] = [{ x: 50, y: 50 }];
  const paths: number[][] = [];

  for (const [index, bearing] of tulip.bearings.entries()) {
    const arm = tulip.arms?.[index];
    if (arm) {
      const rotation = incomingBearing * Math.PI / 180;
      const path = [0];
      for (const [east, north] of arm.points) {
        points.push({
          x: 50 + (-east * Math.cos(rotation) + north * Math.sin(rotation)) * 35 / 24,
          y: 50 + (east * Math.sin(rotation) + north * Math.cos(rotation)) * 35 / 24,
        });
        path.push(points.length - 1);
      }
      paths.push(path);
      continue;
    }
    const angle = (bearing - incomingBearing) * Math.PI / 180;
    points.push({ x: 50 - Math.sin(angle) * 35, y: 50 + Math.cos(angle) * 35 });
    paths.push([0, points.length - 1]);
  }

  return { points, paths, start: paths[tulip.incoming].at(-1)!, arrow: paths[tulip.outgoing].at(-1)! };
}
