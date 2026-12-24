type JunctionTulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
};

type MarkerTulip = {
  kind: 'marker';
  marker: 'start' | 'checkpoint' | 'finish';
  turnAngle: number;
};

type RoundaboutTulip = { kind: 'roundabout'; turnAngle: number };

export type Tulip = JunctionTulip | MarkerTulip | RoundaboutTulip;

export function isTulip(value: unknown): value is Tulip {
  if (typeof value === 'object' && value !== null && 'kind' in value) {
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
    !('bearings' in value) || !Array.isArray(value.bearings) || value.bearings.length < 3 ||
    !value.bearings.every((bearing: unknown) =>
      typeof bearing === 'number' && Number.isInteger(bearing) && bearing >= 0 && bearing < 360) ||
    new Set(value.bearings).size !== value.bearings.length ||
    !('incoming' in value) || typeof value.incoming !== 'number' || !Number.isInteger(value.incoming) ||
    !('outgoing' in value) || typeof value.outgoing !== 'number' || !Number.isInteger(value.outgoing)) return false;
  return value.incoming >= 0 && value.incoming < value.bearings.length &&
    value.outgoing >= 0 && value.outgoing < value.bearings.length &&
    value.incoming !== value.outgoing;
}

export function TulipDiagram({ tulip }: { tulip: Tulip }) {
  if ('kind' in tulip) return tulip.kind === 'roundabout'
    ? <RoundaboutDiagram tulip={tulip} /> : <MarkerDiagram tulip={tulip} />;
  const incomingBearing = tulip.bearings[tulip.incoming];
  const point = (bearing: number, length: number) => {
    const angle = (bearing - incomingBearing) * Math.PI / 180;
    return { x: 50 - Math.sin(angle) * length, y: 50 + Math.cos(angle) * length };
  };
  const start = point(incomingBearing, 35);
  const end = point(tulip.bearings[tulip.outgoing], 35);
  const angle = Math.atan2(end.y - 50, end.x - 50);
  const arrowLeft = { x: end.x - 9 * Math.cos(angle - 0.45), y: end.y - 9 * Math.sin(angle - 0.45) };
  const arrowRight = { x: end.x - 9 * Math.cos(angle + 0.45), y: end.y - 9 * Math.sin(angle + 0.45) };

  return (
    <svg className="tulip-diagram" viewBox="0 0 100 100" role="img"
      aria-label="Junction diagram: enter from the dot and follow the arrow.">
      {tulip.bearings.map((bearing, index) => {
        const arm = point(bearing, 35);
        return <line key={index} x1="50" y1="50" x2={arm.x} y2={arm.y} />;
      })}
      <circle cx={start.x} cy={start.y} r="4" />
      <polygon points={`${end.x},${end.y} ${arrowLeft.x},${arrowLeft.y} ${arrowRight.x},${arrowRight.y}`} />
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
      <line x1="50" y1="85" x2="50" y2="68" />
      <circle className="roundabout-ring" cx="50" cy="50" r="18" />
      <line x1={50 + dx * 18} y1={50 + dy * 18} x2={end.x} y2={end.y} />
      <circle cx="50" cy="85" r="4" />
      <polygon points={`${end.x},${end.y} ${left.x},${left.y} ${right.x},${right.y}`} />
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
    </svg>
  );
}
