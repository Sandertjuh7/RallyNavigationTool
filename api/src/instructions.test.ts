import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateInstructions } from './instructions.js';

function step(type: string, distance: number, extra: Record<string, unknown> = {}, name = '') {
  return { distance, name, maneuver: { type, location: [5, 52], ...extra } };
}

test('generates roundabout and directional instructions with cumulative distances across legs', () => {
  const result = generateInstructions([
    { steps: [step('depart', 200), step('roundabout', 300, { exit: 2 }, 'Park Road'), step('arrive', 0)] },
    { steps: [step('depart', 100), step('turn', 50, { modifier: 'uturn' }), step('arrive', 0)] },
  ], 3);
  assert.deepEqual(result?.map(({ text, distanceFromStart }) => [text, distanceFromStart]), [
    ['Start the route.', 0],
    ['Enter the roundabout and take exit 2 onto Park Road.', 200],
    ['Arrive at the waypoint.', 500],
    ['Continue from the waypoint.', 500],
    ['Make a U-turn.', 600],
    ['Arrive at the destination.', 650],
  ]);
});

test('does not invent a roundabout exit or unfamiliar maneuver', () => {
  const result = generateInstructions([{ steps: [
    step('depart', 1), step('roundabout', 2), step('future type', 3, { modifier: 'left' }),
    step('turn', 4, { modifier: 'future direction' }), step('arrive', 0),
  ] }], 2);
  assert.equal(result?.[1].text, 'Enter the roundabout and follow the route.');
  assert.equal(result?.[2].warning, true);
  assert.equal(result?.[3].warning, true);
});

test('rejects missing or malformed maneuvers and incomplete legs', () => {
  assert.equal(generateInstructions([], 2), null);
  assert.equal(generateInstructions([{ steps: [step('depart', 1)] }], 2), null);
  assert.equal(generateInstructions([{ steps: [step('depart', 1), step('turn', 1, { exit: 0 }), step('arrive', 0)] }], 2), null);
  assert.equal(generateInstructions([{ steps: [step('depart', 1), step('turn', -1), step('arrive', 0)] }], 2), null);
  assert.equal(generateInstructions([{ steps: [step('depart', 1), step('arrive', 0, { location: [200, 1] })] }], 2), null);
});
