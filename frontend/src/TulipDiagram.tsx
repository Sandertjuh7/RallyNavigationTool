import { junctionGeometry } from './tulipGeometry';
import type { JunctionTulip } from './tulipGeometry';

type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

type RoundaboutTopology = {
  ring: [number, number][];
  arms: { ringIndex: number; points: [number, number][] }[];
  entryArm: number;
  exitArm: number;
};

type RoundaboutTulip = { kind: 'roundabout'; turnAngle: number; topology?: RoundaboutTopology };
type UturnTulip = { kind: 'uturn' };

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip | UturnTulip;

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
  return true;
}

export function isTulip(value: unknown): value is Tulip {
  if (typeof value === 'object' && value !== null && 'kind' in value) {
    if (value.kind === 'uturn') return true;
    if (value.kind === 'roundabout') {
      if (!('turnAngle' in value) || typeof value.turnAngle !== 'number' ||
        !Number.isFinite(value.turnAngle) || Math.abs(value.turnAngle) > 150) return false;
      return !('topology' in value) || isRoundaboutTopology(value.topology);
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

export function TulipDiagram({ tulip }: { tulip: Tulip }) {
  if ('kind' in tulip) {
    if (tulip.kind === 'uturn') return <UturnDiagram />;
    return tulip.kind === 'roundabout'
      ? <RoundaboutDiagram tulip={tulip} /> : <MarkerDiagram tulip={tulip} />;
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

function RoundaboutDiagram({ tulip }: { tulip: RoundaboutTulip }) {
  if (tulip.topology) return <MappedRoundaboutDiagram tulip={tulip} topology={tulip.topology} />;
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

function MappedRoundaboutDiagram({ tulip, topology }: { tulip: RoundaboutTulip; topology: RoundaboutTopology }) {
  const coordinates = [...topology.ring, ...topology.arms.flatMap((arm) => arm.points)];
  const entryArm = topology.arms[topology.entryArm];
  const ringEntry = topology.ring[0];
  const start = entryArm.points[entryArm.points.length - 1];
  const next = entryArm.points[entryArm.points.length - 2];
  const approachAngle = Math.atan2(next[1] - start[1], next[0] - start[0]);
  const rotation = -Math.PI / 2 - approachAngle;
  const cosine = Math.cos(rotation);
  const sine = Math.sin(rotation);
  const rotated = coordinates.map(([x, y]) => [
    (x - start[0]) * cosine - (y - start[1]) * sine,
    (x - start[0]) * sine + (y - start[1]) * cosine,
  ] as [number, number]);
  const minX = Math.min(...rotated.map(([x]) => x));
  const maxX = Math.max(...rotated.map(([x]) => x));
  const minY = Math.min(...rotated.map(([, y]) => y));
  const maxY = Math.max(...rotated.map(([, y]) => y));
  const scale = Math.min(80 / Math.max(maxX - minX, 1), 80 / Math.max(maxY - minY, 1),
    minY < 0 ? 70 / -minY : Infinity);
  const startY = Math.max(10 - minY * scale, Math.min(80, 90 - maxY * scale));
  let coordinateIndex = 0;
  const project = ([x, y]: [number, number]) => {
    const [rotatedX, rotatedY] = rotated[coordinateIndex++];
    return [50 + rotatedX * scale, startY + rotatedY * scale] as [number, number];
  };
  const ring = topology.ring.map(project);
  const arms = topology.arms.map((arm) => arm.points.map(project));
  const end = arms[topology.exitArm].at(-1)!;
  const previous = arms[topology.exitArm].at(-2)!;
  const angle = Math.atan2(end[1] - previous[1], end[0] - previous[0]);
  const left = [end[0] - 8 * Math.cos(angle - 0.45), end[1] - 8 * Math.sin(angle - 0.45)];
  const right = [end[0] - 8 * Math.cos(angle + 0.45), end[1] - 8 * Math.sin(angle + 0.45)];
  return (
    <svg className="tulip-diagram roundabout-preview" viewBox="0 0 100 100" role="img"
      aria-label={`Experimental roundabout diagram with ${arms.length} connected road arms. Enter from the dot and follow the route arrow; verify on the map.`}>
      <polyline className="roundabout-ring" points={[...ring, ring[0]].map(([x, y]) => `${x},${y}`).join(' ')} />
      {arms.map((arm, index) => (
        <polyline key={index} points={[ring[topology.arms[index].ringIndex], ...arm]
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
