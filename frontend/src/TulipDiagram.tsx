import { complexJunctionGeometry, isComplexJunctionTulip, junctionGeometry, mappedRoundaboutGeometry, roundaboutProjection } from './tulipGeometry';
import type { ComplexJunctionTulip, JunctionTulip, RoundaboutTopology } from './tulipGeometry';

type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

type OsrmPreview = {
  route: [number, number][];
  arms: { start: [number, number]; end: [number, number] }[];
  entry: [number, number];
  exit: [number, number];
};
export type RoundaboutTulip = {
  kind: 'roundabout'; turnAngle: number; topology?: RoundaboutTopology;
  combinedTopology?: RoundaboutTopology; osrmPreview?: OsrmPreview; sourcesWarning?: string;
};
export type RoundaboutSource = 'combined' | 'overpass' | 'osrm';
type UturnTulip = { kind: 'uturn' };

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip | UturnTulip | ComplexJunctionTulip;

function isRoundaboutTopology(value: unknown): value is RoundaboutTopology {
  if (typeof value !== 'object' || value === null || !('ring' in value) || !Array.isArray(value.ring)) return false;
  const ring = value.ring;
  if (ring.length < 4 || !ring.every((point: unknown) => Array.isArray(point) && point.length === 2 &&
    point.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate))) ||
    !('arms' in value) || !Array.isArray(value.arms)) return false;
  const arms = value.arms;
  if (!arms.every((arm: unknown) => typeof arm === 'object' && arm !== null &&
    'ringIndex' in arm && typeof arm.ringIndex === 'number' && Number.isInteger(arm.ringIndex) &&
    arm.ringIndex >= 0 && arm.ringIndex < ring.length &&
    'points' in arm && Array.isArray(arm.points) && arm.points.length === 6 &&
    arm.points.every((point: unknown) => Array.isArray(point) && point.length === 2 &&
      point.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate)))) ||
    !('entryArm' in value) || typeof value.entryArm !== 'number' || !Number.isInteger(value.entryArm) ||
    value.entryArm < 0 || value.entryArm >= arms.length ||
    !('exitArm' in value) || typeof value.exitArm !== 'number' || !Number.isInteger(value.exitArm) ||
    value.exitArm < 0 || value.exitArm >= arms.length) return false;
  if ('pairedArms' in value) {
    if (!Array.isArray(value.pairedArms)) return false;
    const used = new Set<number>();
    for (const pair of value.pairedArms) {
      if (!Array.isArray(pair) || pair.length !== 2 ||
        !pair.every((index: unknown) => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < arms.length) ||
        pair[0] === pair[1] || used.has(pair[0]) || used.has(pair[1]) ||
        (pair.includes(value.entryArm) && pair.includes(value.exitArm))) return false;
      used.add(pair[0]);
      used.add(pair[1]);
    }
  }
  return true;
}

function isPoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    value.every((coordinate: unknown) => typeof coordinate === 'number' && Number.isFinite(coordinate));
}

function isOsrmPreview(value: unknown): value is OsrmPreview {
  return typeof value === 'object' && value !== null &&
    'route' in value && Array.isArray(value.route) && value.route.length >= 2 && value.route.every(isPoint) &&
    'entry' in value && isPoint(value.entry) && 'exit' in value && isPoint(value.exit) &&
    'arms' in value && Array.isArray(value.arms) && value.arms.every((arm: unknown) =>
      typeof arm === 'object' && arm !== null && 'start' in arm && isPoint(arm.start) && 'end' in arm && isPoint(arm.end));
}

export function isTulip(value: unknown): value is Tulip {
  if (typeof value === 'object' && value !== null && 'kind' in value) {
    if (value.kind === 'uturn') return true;
    if (value.kind === 'complex-junction') return isComplexJunctionTulip(value);
    if (value.kind === 'roundabout') {
      if (!('turnAngle' in value) || typeof value.turnAngle !== 'number' ||
        !Number.isFinite(value.turnAngle) || Math.abs(value.turnAngle) > 150) return false;
      return (!('topology' in value) || isRoundaboutTopology(value.topology)) &&
        (!('combinedTopology' in value) || isRoundaboutTopology(value.combinedTopology)) &&
        (!('osrmPreview' in value) || isOsrmPreview(value.osrmPreview)) &&
        (!('sourcesWarning' in value) || typeof value.sourcesWarning === 'string');
    }
    return value.kind === 'marker' && 'marker' in value &&
      (value.marker === 'start' || value.marker === 'checkpoint' || value.marker === 'finish') &&
      'turnAngle' in value && typeof value.turnAngle === 'number' && Number.isFinite(value.turnAngle) &&
      (value.marker === 'checkpoint' ? Math.abs(value.turnAngle) <= 45 : value.turnAngle === 0);
  }
  if (typeof value !== 'object' || value === null ||
    !('bearings' in value) || !Array.isArray(value.bearings) || value.bearings.length < 2 ||
    !value.bearings.every((bearing: unknown) =>
      typeof bearing === 'number' && Number.isInteger(bearing) && bearing >= 0 && bearing < 360) ||
    new Set(value.bearings).size !== value.bearings.length ||
    !('incoming' in value) || typeof value.incoming !== 'number' || !Number.isInteger(value.incoming) ||
    !('outgoing' in value) || typeof value.outgoing !== 'number' || !Number.isInteger(value.outgoing)) return false;
  if ('arms' in value && (!Array.isArray(value.arms) || value.arms.length !== value.bearings.length ||
    !value.arms.every((arm: unknown) => arm === null ||
      (typeof arm === 'object' && arm !== null && 'source' in arm &&
        (arm.source === 'osrm' || arm.source === 'openstreetmap') && 'points' in arm &&
        Array.isArray(arm.points) && (arm.points.length === 3 || arm.points.length === 6) &&
        arm.points.every((point: unknown) => Array.isArray(point) && point.length === 2 &&
          point.every((n: unknown) => typeof n === 'number' && Number.isFinite(n)) &&
          Math.hypot(point[0], point[1]) <= 24.01) &&
        arm.points.every((point: number[], index: number, points: number[][]) => {
          const previous = index === 0 ? [0, 0] : points[index - 1];
          return Math.hypot(point[0] - previous[0], point[1] - previous[1]) > 0.01;
        }))))) return false;
  return value.incoming >= 0 && value.incoming < value.bearings.length &&
    value.outgoing >= 0 && value.outgoing < value.bearings.length &&
    value.incoming !== value.outgoing;
}

export function TulipDiagram({ tulip, source = 'combined' }: { tulip: Tulip; source?: RoundaboutSource }) {
  if ('kind' in tulip) {
    if (tulip.kind === 'uturn') return <UturnDiagram />;
    if (tulip.kind === 'complex-junction') return <ComplexJunctionDiagram tulip={tulip} />;
    return tulip.kind === 'roundabout'
      ? <RoundaboutDiagram tulip={tulip} source={source} /> : <MarkerDiagram tulip={tulip} />;
  }
  const geometry = junctionGeometry(tulip);
  const start = geometry.points[geometry.start];
  const end = geometry.points[geometry.arrow];
  const lastPath = geometry.paths[tulip.outgoing];
  const previous = geometry.points[lastPath[lastPath.length - 2]];
  const angle = Math.atan2(end.y - previous.y, end.x - previous.x);
  const arrowLeft = { x: end.x - 9 * Math.cos(angle - 0.45), y: end.y - 9 * Math.sin(angle - 0.45) };
  const arrowRight = { x: end.x - 9 * Math.cos(angle + 0.45), y: end.y - 9 * Math.sin(angle + 0.45) };

  return (
    <svg className="tulip-diagram" viewBox="0 0 100 100" role="img"
      aria-label="Junction diagram: enter from the dot and follow the arrow.">
      {geometry.paths.map((path, index) => (
        <polyline key={index} points={path.map((point) => {
          const { x, y } = geometry.points[point];
          return `${x},${y}`;
        }).join(' ')} />
      ))}
      <circle cx={start.x} cy={start.y} r="4" />
      <polygon points={`${end.x},${end.y} ${arrowLeft.x},${arrowLeft.y} ${arrowRight.x},${arrowRight.y}`} />
    </svg>
  );
}

function ComplexJunctionDiagram({ tulip }: { tulip: ComplexJunctionTulip }) {
  const { roads, route } = complexJunctionGeometry(tulip);
  const end = route.at(-1)!;
  const previous = route.at(-2)!;
  const angle = Math.atan2(end[1] - previous[1], end[0] - previous[0]);
  const left = [end[0] - 8 * Math.cos(angle - 0.45), end[1] - 8 * Math.sin(angle - 0.45)];
  const right = [end[0] - 8 * Math.cos(angle + 0.45), end[1] - 8 * Math.sin(angle + 0.45)];
  const line = (points: [number, number][]) => points.map((point) => point.join(',')).join(' ');
  return <svg className="tulip-diagram complex-junction" viewBox="0 0 100 100" role="img"
    aria-label="Connected junctions: follow the bold route from the dot to the arrow.">
    {roads.map((road, roadIndex) => <polyline key={roadIndex} points={line(road)} />)}
    <polyline className="complex-route" points={line(route)} />
    <circle cx={route[0][0]} cy={route[0][1]} r="4" />
    <polygon points={`${end[0]},${end[1]} ${left[0]},${left[1]} ${right[0]},${right[1]}`} />
  </svg>;
}

function UturnDiagram() {
  return (
    <svg className="tulip-diagram" viewBox="0 0 100 100" role="img"
      aria-label="Schematic U-turn: enter from the dot and return along the road. Side and surrounding roads are not verified.">
      <g transform="translate(-10 -5)">
        <path d="M 60 85 L 60 40 A 15 15 0 0 0 30 40 L 30 78" />
        <circle cx="60" cy="85" r="4" />
        <polygon points="30,85 35,76 25,76" />
      </g>
    </svg>
  );
}

function RoundaboutDiagram({ tulip, source }: { tulip: RoundaboutTulip; source: RoundaboutSource }) {
  if (source === 'osrm') return tulip.osrmPreview ? <OsrmRoundaboutDiagram preview={tulip.osrmPreview} /> : null;
  const topology = source === 'overpass' ? tulip.topology : tulip.combinedTopology;
  if (topology) return <MappedRoundaboutDiagram tulip={tulip} topology={topology} />;
  if (tulip.sourcesWarning) return null;
  const angle = tulip.turnAngle * Math.PI / 180;
  const dx = Math.sin(angle);
  const dy = -Math.cos(angle);
  const end = { x: 50 + dx * 36, y: 50 + dy * 36 };
  const direction = Math.atan2(dy, dx);
  const left = { x: end.x - 9 * Math.cos(direction - 0.45), y: end.y - 9 * Math.sin(direction - 0.45) };
  const right = { x: end.x - 9 * Math.cos(direction + 0.45), y: end.y - 9 * Math.sin(direction + 0.45) };
  return (
    <svg className="tulip-diagram roundabout-preview" viewBox="0 0 100 100" role="img"
      aria-label="Incomplete roundabout schematic: entry and approximate exit direction only; other roads omitted. Verify on the map.">
      <g transform="translate(0 -5)">
        <line x1="50" y1="85" x2="50" y2="68" />
        <circle className="roundabout-ring" cx="50" cy="50" r="18" />
        <line x1={50 + dx * 18} y1={50 + dy * 18} x2={end.x} y2={end.y} />
        <circle cx="50" cy="85" r="4" />
        <polygon points={`${end.x},${end.y} ${left.x},${left.y} ${right.x},${right.y}`} />
      </g>
    </svg>
  );
}

function OsrmRoundaboutDiagram({ preview }: { preview: OsrmPreview }) {
  const coords = [preview.entry, ...preview.route, preview.exit, ...preview.arms.flatMap(({ start, end }) => [start, end])];
  const { points, startY } = roundaboutProjection(coords, preview.entry, preview.route[0]);
  const routeEnd = preview.route.length;
  const end = points[routeEnd + 1];
  const previous = points[routeEnd];
  const line = (points: [number, number][]) => points.map((point) => point.join(',')).join(' ');
  const direction = Math.atan2(end[1] - previous[1], end[0] - previous[0]);
  const left = [end[0] - 8 * Math.cos(direction - 0.45), end[1] - 8 * Math.sin(direction - 0.45)];
  const right = [end[0] - 8 * Math.cos(direction + 0.45), end[1] - 8 * Math.sin(direction + 0.45)];
  return <svg className="tulip-diagram" viewBox="0 0 100 100" role="img"
    aria-label="OSRM roundabout preview: only the driven arc and reported intersection arms are shown. Verify before printing.">
    <polyline points={line(points.slice(0, routeEnd + 2))} />
    {preview.arms.map((_, index) => <polyline key={index}
      points={line(points.slice(routeEnd + 2 + index * 2, routeEnd + 4 + index * 2))} />)}
    <circle cx="50" cy={startY} r="4" />
    <polygon points={`${end[0]},${end[1]} ${left[0]},${left[1]} ${right[0]},${right[1]}`} />
  </svg>;
}

function MappedRoundaboutDiagram({ tulip, topology }: { tulip: RoundaboutTulip; topology: RoundaboutTopology }) {
  const geometry = mappedRoundaboutGeometry(topology);
  const coordinates = [...geometry.ring, ...geometry.arms.flat()];
  const entryArm = geometry.arms[geometry.entryArm];
  const start = entryArm.at(-1)!;
  const next = entryArm.at(-2)!;
  const { points, startY } = roundaboutProjection(coordinates, start, next, 1);
  let coordinateIndex = 0;
  const project = () => points[coordinateIndex++];
  const ring = geometry.ring.map(project);
  const arms = geometry.arms.map((arm) => arm.map(project));
  const end = arms[geometry.exitArm].at(-1)!;
  const previous = arms[geometry.exitArm].at(-2)!;
  const angle = Math.atan2(end[1] - previous[1], end[0] - previous[0]);
  const left = [end[0] - 8 * Math.cos(angle - 0.45), end[1] - 8 * Math.sin(angle - 0.45)];
  const right = [end[0] - 8 * Math.cos(angle + 0.45), end[1] - 8 * Math.sin(angle + 0.45)];
  return (
    <svg className="tulip-diagram roundabout-preview" viewBox="0 0 100 100" role="img"
      aria-label={`Experimental roundabout diagram with ${arms.length} connected road arms. Enter from the dot and follow the route arrow; verify on the map.`}>
      <polyline className="roundabout-ring" points={[...ring, ring[0]].map(([x, y]) => `${x},${y}`).join(' ')} />
      {arms.map((arm, index) => (
        <polyline key={index} points={arm
          .map(([x, y]) => `${x},${y}`).join(' ')} />
      ))}
      <circle cx={50} cy={startY} r="4" />
      <polygon points={`${end[0]},${end[1]} ${left[0]},${left[1]} ${right[0]},${right[1]}`} />
    </svg>
  );
}

function MarkerDiagram({ tulip }: { tulip: MarkerTulip }) {
  const angle = tulip.turnAngle * Math.PI / 180;
  const end = { x: 50 + 35 * Math.sin(angle), y: 50 - 35 * Math.cos(angle) };
  const direction = Math.atan2(end.y - 50, end.x - 50);
  const left = { x: end.x - 9 * Math.cos(direction - 0.45), y: end.y - 9 * Math.sin(direction - 0.45) };
  const right = { x: end.x - 9 * Math.cos(direction + 0.45), y: end.y - 9 * Math.sin(direction + 0.45) };
  return (
    <svg className="tulip-diagram" viewBox="0 0 100 100" role="img"
      aria-label={`${tulip.marker} diagram: follow the arrow along the route.`}>
      <g transform="translate(0 -5)">
        <line x1="50" y1="85" x2="50" y2="50" />
        <line x1="50" y1="50" x2={end.x} y2={end.y} />
        <circle cx="50" cy="85" r="4" />
        <polygon points={`${end.x},${end.y} ${left.x},${left.y} ${right.x},${right.y}`} />
        {tulip.marker === 'checkpoint' ? (
          <g aria-hidden="true">
            <text x="12" y="58" fontSize="18">🚩</text>
            <text x="70" y="58" fontSize="18">🚩</text>
          </g>
        ) : <text x="70" y="58" fontSize="18" aria-hidden="true">🏁</text>}
      </g>
    </svg>
  );
}
