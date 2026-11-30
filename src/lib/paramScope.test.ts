import { describe, expect, it } from 'vitest';
import { parseParamScope } from './paramScope';

describe('parseParamScope', () => {
  it('keeps both lists as served', () => {
    expect(parseParamScope({ inactive: [1, 4], extra: [5, 9] })).toEqual({ inactive: [1, 4], extra: [5, 9] });
    expect(parseParamScope({ inactive: [], extra: [] })).toEqual({ inactive: [], extra: [] });
  });

  it('drops duplicates and anything that is not a non-negative integer', () => {
    expect(parseParamScope({ inactive: [2, 2, -1, 1.5, '3', null], extra: [7, 7] })).toEqual({ inactive: [2], extra: [7] });
  });

  it('is undefined when the server sent none or not both lists', () => {
    for (const raw of [undefined, null, 3, 'x', [], {}, { inactive: [1] }, { extra: [2] }, { inactive: 1, extra: [] }]) {
      expect(parseParamScope(raw)).toBeUndefined();
    }
  });

  it('ignores extra keys and does not reuse the served object', () => {
    const raw = { inactive: [1], extra: [], other: 'x' };
    const out = parseParamScope(raw)!;
    expect(out).toEqual({ inactive: [1], extra: [] });
    expect(out).not.toBe(raw);
  });
});
