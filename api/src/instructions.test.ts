import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateInstructions } from './instructions.js';

function step(type: string, distance: number, extra: Record<string, unknown> = {}, name = '') {
  return { distance, name, maneuver: { type, location: [5, 52], ...extra } };
}

test('generates roundabout and directional instructions with cumulative distances across legs', () => {
  const result = generateInstructions([
    { steps: [step('depart', 200, { bearing_after: 90 }), step('roundabout', 300, { exit: 2 }, 'Park Road'), step('arrive', 0, { bearing_before: 355 })] },
    { steps: [step('depart', 100, { bearing_after: 5 }), step('turn', 50, { modifier: 'uturn' }), step('arrive', 0, { bearing_before: 90 })] },
  ], 3);
  assert.deepEqual(result?.map(({ text, distanceFromStart }) => [text, distanceFromStart]), [
    ['Start the route.', 0],
    ['Enter the roundabout and take exit 2 onto Park Road.', 200],
    ['Continue through checkpoint 1.', 500],
    ['⚠️ Make a U-turn.', 600],
    ['Arrive at the destination.', 650],
  ]);
  assert.deepEqual(result?.[0].tulip, { kind: 'marker', marker: 'start', turnAngle: 0 });
  assert.deepEqual(result?.[2].tulip, { kind: 'marker', marker: 'checkpoint', turnAngle: 10 });
  assert.equal(result?.[2].distanceToNext, 100);
  assert.deepEqual(result?.[3].tulip, { kind: 'uturn' });
  assert.equal(result?.[3].warning, true);
  assert.match(result?.[3].diagramReason ?? '', /side and surrounding roads/);
  assert.deepEqual(result?.at(-1)?.tulip, { kind: 'marker', marker: 'finish', turnAngle: 0 });
});

test('does not present a U-turn or uncertain checkpoint as continuing straight', () => {
  for (const [arrival, departure] of [
    [{ bearing_before: 0 }, { bearing_after: 180 }],
    [{}, { bearing_after: 0 }],
    [{ bearing_before: 0 }, { bearing_after: 0, location: [6, 52] }],
  ]) {
    const result = generateInstructions([
      { steps: [step('depart', 100), step('arrive', 0, arrival)] },
      { steps: [step('depart', 50, departure), step('arrive', 0)] },
    ], 3);
    assert.equal(result?.[1].type, 'checkpoint');
    assert.equal(result?.[1].warning, true);
    assert.equal(result?.[1].tulip, null);
    assert.match(result?.[1].text ?? '', /verify/);
    assert.ok(result?.[1].diagramReason);
  }
});

test('keeps start and finish diagrams unavailable without valid bearings', () => {
  const result = generateInstructions([{ steps: [step('depart', 10), step('arrive', 0)] }], 2);
  assert.equal(result?.[0].tulip, null);
  assert.equal(result?.[1].tulip, null);
  assert.match(result?.[0].diagramReason ?? '', /bearing/);
});

test('preserves a straight road name change and a joining road', () => {
  const junction = { location: [5, 52], bearings: [0, 135, 180], entry: [true, true, false], in: 2, out: 0 };
  const result = generateInstructions([{ steps: [
    step('depart', 10),
    { ...step('new name', 20, { modifier: 'straight' }, 'Kempenweg'), intersections: [junction] },
    step('arrive', 0),
  ] }], 2);
  assert.equal(result?.[1].text, 'Continue straight onto Kempenweg.');
  assert.deepEqual(result?.[1].tulip, { bearings: [0, 135, 180], incoming: 2, outgoing: 0 });
  assert.equal(result?.[1].diagramReason, null);
});

test('combines roundabout entry and exit, preserving distance to the next instruction', () => {
  const result = generateInstructions([{ steps: [
    step('depart', 100),
    step('roundabout', 150, { exit: 6 }, 'Example road'),
    step('exit roundabout', 250, { modifier: 'right' }, 'Example road'),
    step('turn', 50, { modifier: 'left' }),
    step('arrive', 0),
  ] }], 2);
  assert.deepEqual(result?.map(({ type, distanceFromStart, distanceToNext }) => [type, distanceFromStart, distanceToNext]), [
    ['depart', 0, 100], ['roundabout', 100, 400], ['turn', 500, 50], ['arrive', 550, 0],
  ]);
  assert.match(result?.[1].text ?? '', /exit 6/);
  assert.equal(result?.[1].tulip, null);
  assert.match(result?.[1].diagramReason ?? '', /bearing/);
});

test('produces a marked incomplete roundabout preview using paired travel bearings', () => {
  const routeGeometry = [[5, 52], [5.0001, 52.0001], [5.0002, 52.0002]];
  const result = generateInstructions([{ steps: [
    step('depart', 100),
    { ...step('roundabout', 150, { exit: 6, bearing_before: 350 }),
      geometry: { type: 'LineString', coordinates: routeGeometry } },
    step('exit roundabout', 250, { bearing_after: 80 }),
    step('arrive', 0),
  ] }], 2);
  assert.equal(result?.length, 3);
  assert.deepEqual(result?.[1].tulip, {
    kind: 'roundabout', turnAngle: 90,
    entryLocation: [5, 52], exitLocation: [5, 52], bearingBefore: 350, bearingAfter: 80,
    routeGeometry,
  });
  assert.equal(result?.[1].warning, true);
  assert.match(result?.[1].diagramReason ?? '', /Incomplete schematic/);
  assert.match(result?.[1].text ?? '', /exit 6/);
});

test('leaves roundabout preview empty without a usable matched entry and exit', () => {
  const cases: Array<[number | undefined, number | undefined, number]> = [
    [undefined, 90, 100], [0, undefined, 100], [0, 360, 100],
    [0, 180, 100], [0, 90, 0],
  ];
  for (const [before, after, distance] of cases) {
    const result = generateInstructions([{ steps: [
      step('depart', 1),
      step('roundabout', distance, { exit: 3, bearing_before: before }),
      step('exit roundabout', 1, { bearing_after: after }),
      step('arrive', 0),
    ] }], 2);
    assert.equal(result?.[1].tulip, null);
    assert.ok(result?.[1].diagramReason);
  }
});

test('does not merge an exit across other maneuvers or checkpoint boundaries', () => {
  const result = generateInstructions([{ steps: [
    step('depart', 10), step('roundabout', 20, { exit: 2 }),
    step('notification', 30, { modifier: 'straight' }), step('exit roundabout', 40), step('arrive', 0),
  ] }], 2);
  assert.deepEqual(result?.map(({ type }) => type), ['depart', 'roundabout', 'notification', 'exit roundabout', 'arrive']);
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
