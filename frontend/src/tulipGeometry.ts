export type Point = { x: number; y: number };

export type JunctionTulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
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

  for (const bearing of tulip.bearings) {
    const angle = (bearing - incomingBearing) * Math.PI / 180;
    points.push({ x: 50 - Math.sin(angle) * 35, y: 50 + Math.cos(angle) * 35 });
    paths.push([0, points.length - 1]);
  }

  return { points, paths, start: tulip.incoming + 1, arrow: tulip.outgoing + 1 };
}
