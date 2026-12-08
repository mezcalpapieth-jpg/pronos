import test from 'node:test';
import assert from 'node:assert/strict';
import { wormChartTop } from './wormChartZoom.js';

test('the top of the axis sits a little above the highest price', () => {
  assert.equal(wormChartTop([3.3, 9.7, 4.5]), 15);
  assert.equal(wormChartTop([40]), 55);
  assert.equal(wormChartTop([0.2]), 5);
  assert.equal(wormChartTop([90, 99.9]), 100);
  assert.equal(wormChartTop([]), 5);
});
