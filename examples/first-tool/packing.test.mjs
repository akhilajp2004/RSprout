import assert from 'node:assert/strict';
import { boxesNeeded } from './packing.mjs';

assert.equal(boxesNeeded(0, 12), 0);
assert.equal(boxesNeeded(12, 12), 1);
assert.equal(boxesNeeded(13, 12), 2);
assert.equal(boxesNeeded(25, 10), 3);
