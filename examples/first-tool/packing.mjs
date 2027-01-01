// A partly filled box still counts as one box.
export function boxesNeeded(items, capacity) {
  if (!Number.isSafeInteger(items) || items < 0 ||
      !Number.isSafeInteger(capacity) || capacity < 1) {
    throw new RangeError('Use a nonnegative item count and a positive box capacity.');
  }
  return Math.ceil(items / capacity);
}
