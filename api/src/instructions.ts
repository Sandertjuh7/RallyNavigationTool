import { checkpointTulip, generateTulip, markerTulip, roundaboutTulip } from './tulip.js';
import type { Tulip } from './tulip.js';

export type Instruction = {
  text: string;
  type: string;
  location: [number, number];
  distanceFromStart: number;
  distanceToNext: number;
  warning: boolean;
  tulip: Tulip | null;
  diagramReason: string | null;
};

const maneuverModifiers = new WeakMap<Instruction, string>();
const maneuverRoutes = new WeakMap<Instruction, [number, number][]>();

export function maneuverModifier(instruction: Instruction): string | undefined {
  return maneuverModifiers.get(instruction);
}

export function maneuverRoute(instruction: Instruction): [number, number][] | undefined {
  return maneuverRoutes.get(instruction);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRouteCoordinate(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 &&
    typeof value[0] === 'number' && Number.isFinite(value[0]) && value[0] >= -180 && value[0] <= 180 &&
    typeof value[1] === 'number' && Number.isFinite(value[1]) && value[1] >= -90 && value[1] <= 90;
}

function stepRouteGeometry(step: Record<string, unknown>): [number, number][] | undefined {
  const geometry = step.geometry;
  if (!isRecord(geometry) || geometry.type !== 'LineString' || !Array.isArray(geometry.coordinates) ||
    geometry.coordinates.length < 2 || !geometry.coordinates.every(isRouteCoordinate)) return undefined;
  return geometry.coordinates;
}

function direction(modifier: string): string | undefined {
  switch (modifier) {
    case 'uturn': return 'make a U-turn';
    case 'straight': return 'continue straight';
    case 'left': case 'right': return `turn ${modifier}`;
    case 'slight left': case 'slight right': return `turn ${modifier}`;
    case 'sharp left': case 'sharp right': return `turn ${modifier}`;
    default: return undefined;
  }
}

function instructionText(type: string, modifier: string | undefined, exit: number | undefined, name: string, intermediate: boolean): { text: string; warning: boolean } {
  const movement = modifier === undefined ? undefined : direction(modifier);
  const road = name.trim() ? ` onto ${name.trim()}` : '';
  if (type === 'depart') return { text: intermediate ? 'Continue from the waypoint.' : 'Start the route.', warning: false };
  if (type === 'arrive') return { text: intermediate ? 'Arrive at the waypoint.' : 'Arrive at the destination.', warning: false };
  if (type === 'roundabout' || type === 'rotary') {
    const place = type === 'roundabout' ? 'roundabout' : 'traffic circle';
    return { text: exit ? `Enter the ${place} and take exit ${exit}${road}.` : `Enter the ${place} and follow the route.`, warning: false };
  }
  if (type === 'exit roundabout' || type === 'exit rotary') {
    return { text: `Exit the ${type === 'exit rotary' ? 'traffic circle' : 'roundabout'}${road}.`, warning: false };
  }
  if (!movement) return { text: 'Maneuver direction unavailable; verify this instruction on the map.', warning: true };
  switch (type) {
    case 'turn': return { text: `${capitalize(movement)}${road}.`, warning: false };
    case 'roundabout turn': return { text: `At the roundabout, ${movement}${road}.`, warning: false };
    case 'end of road': return { text: `At the end of the road, ${movement}${road}.`, warning: false };
    case 'continue': return { text: `${capitalize(movement)} to stay on the route${road}.`, warning: false };
    case 'new name': return { text: `${capitalize(movement)}${road}.`, warning: false };
    case 'fork': return { text: `At the fork, ${movement}${road}.`, warning: false };
    case 'merge': return { text: `Merge${modifier === 'straight' ? '' : ` ${modifier}`}${road}.`, warning: false };
    case 'on ramp': case 'off ramp': case 'ramp':
      return { text: `Take the ramp and ${movement}${road}.`, warning: false };
    case 'notification':
      return { text: `Driving conditions change; ${movement}${road}.`, warning: false };
    default:
      return { text: `Unrecognized maneuver (${type}); verify the route on the map.`, warning: true };
  }
}

function capitalize(text: string): string {
  return text[0].toUpperCase() + text.slice(1);
}

export function generateInstructions(legs: unknown, waypointCount: number): Instruction[] | null {
  if (!Array.isArray(legs) || legs.length !== waypointCount - 1) return null;
  const instructions: Instruction[] = [];
  const roundaboutBearings = new Map<Instruction, unknown>();
  const roundaboutRoutes = new Map<Instruction, [number, number][] | undefined>();
  const roundaboutIntersections = new Map<Instruction, unknown>();
  let distanceFromStart = 0;
  let checkpointArrival: { location: [number, number]; bearing: unknown; distance: number } | null = null;
  for (const [legIndex, leg] of legs.entries()) {
    if (!isRecord(leg) || !Array.isArray(leg.steps) || leg.steps.length < 2) return null;
    for (const [stepIndex, step] of leg.steps.entries()) {
      if (!isRecord(step) || !isRecord(step.maneuver) || typeof step.maneuver.type !== 'string' ||
        step.maneuver.type.length === 0 || !Array.isArray(step.maneuver.location) ||
        step.maneuver.location.length !== 2 ||
        typeof step.maneuver.location[0] !== 'number' || !Number.isFinite(step.maneuver.location[0]) ||
        step.maneuver.location[0] < -180 || step.maneuver.location[0] > 180 ||
        typeof step.maneuver.location[1] !== 'number' || !Number.isFinite(step.maneuver.location[1]) ||
        step.maneuver.location[1] < -90 || step.maneuver.location[1] > 90 ||
        typeof step.distance !== 'number' || !Number.isFinite(step.distance) || step.distance < 0 ||
        (step.name !== undefined && typeof step.name !== 'string') ||
        (step.maneuver.modifier !== undefined && typeof step.maneuver.modifier !== 'string') ||
        (step.maneuver.exit !== undefined && (typeof step.maneuver.exit !== 'number' ||
          !Number.isSafeInteger(step.maneuver.exit) || step.maneuver.exit < 1))) return null;

      const type = step.maneuver.type;
      if ((stepIndex === 0 && type !== 'depart') ||
        (stepIndex === leg.steps.length - 1 && type !== 'arrive') ||
        (stepIndex > 0 && type === 'depart') ||
        (stepIndex < leg.steps.length - 1 && type === 'arrive')) return null;
      const intermediate = type === 'depart' ? legIndex > 0 : legIndex < legs.length - 1;
      const result = instructionText(type, step.maneuver.modifier, step.maneuver.exit, step.name ?? '', intermediate);
      if (step.maneuver.modifier === 'uturn') {
        result.text = `⚠️ ${result.text}`;
        result.warning = true;
      }
      const location: [number, number] = [step.maneuver.location[0], step.maneuver.location[1]];
      if (type === 'arrive' && intermediate) {
        checkpointArrival = { location, bearing: step.maneuver.bearing_before, distance: step.distance };
      } else if (type === 'depart' && intermediate) {
        if (!checkpointArrival) return null;
        const sameLocation = checkpointArrival.location[0] === location[0] && checkpointArrival.location[1] === location[1] &&
          checkpointArrival.distance === 0;
        const tulip = checkpointTulip(checkpointArrival.bearing, step.maneuver.bearing_after, sameLocation);
        instructions.push({
          text: tulip ? `Continue through checkpoint ${legIndex}.` : `Checkpoint ${legIndex}: verify the route direction.`,
          type: 'checkpoint', location, distanceFromStart, distanceToNext: step.distance,
          warning: tulip === null, tulip,
          diagramReason: tulip ? null : !sameLocation
            ? 'The checkpoint arrival and departure do not match at the same location.'
            : 'The checkpoint bearings are missing, invalid, or change direction too sharply.',
        });
        checkpointArrival = null;
      } else {
        const marker = type === 'depart' ? markerTulip('start', step.maneuver.bearing_after) :
          type === 'arrive' ? markerTulip('finish', step.maneuver.bearing_before) : undefined;
        const diagram = marker !== undefined
          ? { tulip: marker, diagramReason: marker ? null : 'The start or finish travel bearing is missing or invalid.' }
          : result.warning && step.maneuver.modifier !== 'uturn'
            ? { tulip: null, diagramReason: 'The maneuver direction is unavailable or unrecognized.' }
            : generateTulip(type, step.maneuver.modifier, location, step.intersections);
        const instruction = { ...result, type, location, distanceFromStart, distanceToNext: step.distance, ...diagram };
        if (typeof step.maneuver.modifier === 'string') {
          maneuverModifiers.set(instruction, step.maneuver.modifier);
        }
        const route = stepRouteGeometry(step);
        if (route) maneuverRoutes.set(instruction, route);
        instructions.push(instruction);
        if (type === 'roundabout' || type === 'rotary') {
          roundaboutBearings.set(instruction, step.maneuver.bearing_before);
          roundaboutRoutes.set(instruction, stepRouteGeometry(step));
          roundaboutIntersections.set(instruction, step.intersections);
        } else if (type === 'exit roundabout' || type === 'exit rotary') {
          roundaboutBearings.set(instruction, step.maneuver.bearing_after);
        }
      }
      distanceFromStart += step.distance;
      if (!Number.isFinite(distanceFromStart)) return null;
    }
  }
  const combined: Instruction[] = [];
  for (let index = 0; index < instructions.length; index++) {
    const instruction = instructions[index];
    const next = instructions[index + 1];
    const matchingExit = instruction.type === 'roundabout' ? 'exit roundabout' :
      instruction.type === 'rotary' ? 'exit rotary' : null;
    if (matchingExit && next?.type === matchingExit) {
      const tulip = instruction.distanceToNext > 0
        ? roundaboutTulip(roundaboutBearings.get(instruction), roundaboutBearings.get(next),
          instruction.location, next.location, roundaboutRoutes.get(instruction))
        : null;
      if (tulip && roundaboutIntersections.has(instruction)) {
        const intersections = roundaboutIntersections.get(instruction);
        if (intersections !== undefined) tulip.routeIntersections = intersections;
      }
      combined.push({
        ...instruction,
        distanceToNext: instruction.distanceToNext + next.distanceToNext,
        warning: instruction.warning,
        tulip,
        diagramReason: tulip ? 'Incomplete schematic: other roads omitted and exit placement approximate.' :
          instruction.distanceToNext <= 0 ? 'The roundabout traversal has no positive distance.' :
          'The roundabout entry or exit bearing is missing, invalid, or too close to a U-turn.',
      });
      index++;
    } else {
      if (matchingExit) instruction.diagramReason = 'No immediately following matching roundabout exit was provided.';
      combined.push(instruction);
    }
  }
  return combined;
}
