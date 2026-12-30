import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waypointLabel, waypointMarker } from '../.test-build/waypointDisplay.js';

test('marks start, finish and checkpoints consistently as the route changes', () => {
  const display = (count) => Array.from({ length: count }, (_, index) =>
    [waypointMarker(index, count), waypointLabel(index, count)]);

  assert.deepEqual(display(1), [['S', 'Start']]);
  assert.deepEqual(display(2), [['S', 'Start'], ['F', 'Finish']]);
  assert.deepEqual(display(4), [
    ['S', 'Start'], ['1', 'Checkpoint 1'], ['2', 'Checkpoint 2'], ['F', 'Finish'],
  ]);
  assert.deepEqual(display(7)[5], ['5', 'Checkpoint 5']);
  assert.deepEqual(display(50)[48], ['48', 'Checkpoint 48']);
});
