import { junctionGeometry } from './tulipGeometry';
import type { JunctionTulip } from './tulipGeometry';

type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

type RoundaboutTulip = { kind: 'roundabout'; turnAngle: number };
type UturnTulip = { kind: 'uturn' };

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip | UturnTulip;

export function isTulip(value: unknown): value is Tulip {
  if (typeof value === 'object' && value !== null && 'kind' in value) {
    if (value.kind === 'uturn') return true;
    if (value.kind === 'roundabout') {
      return 'turnAngle' in value && typeof value.turnAngle === 'number' &&
        Number.isFinite(value.turnAngle) && Math.abs(value.turnAngle) <= 150;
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
      <g transform="translate(20 7.5) scale(0.5)">
        <path d="M 60 85 L 60 40 A 15 15 0 0 0 30 40 L 30 78" />
        <circle cx="60" cy="85" r="4" />
        <polygon points="30,85 35,76 25,76" />
      </g>
    </svg>
  );
}

function RoundaboutDiagram({ tulip }: { tulip: RoundaboutTulip }) {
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
      <g transform="translate(25 7.5) scale(0.5)">
        <line x1="50" y1="85" x2="50" y2="68" />
        <circle className="roundabout-ring" cx="50" cy="50" r="18" />
        <line x1={50 + dx * 18} y1={50 + dy * 18} x2={end.x} y2={end.y} />
        <circle cx="50" cy="85" r="4" />
        <polygon points={`${end.x},${end.y} ${left.x},${left.y} ${right.x},${right.y}`} />
      </g>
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
      <g transform="translate(25 7.5) scale(0.5)">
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
