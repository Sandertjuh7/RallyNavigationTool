export type Tulip = {
  bearings: number[];
  incoming: number;
  outgoing: number;
};

export function isTulip(value: unknown): value is Tulip {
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
