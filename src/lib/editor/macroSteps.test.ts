import { describe, expect, it } from 'vitest';
import { mergeStep, missingBlocks, parseMacros, type MacroStep } from './macroSteps';

const step = (eid: number, paramId: number, value: number, block = 'Amp 1'): MacroStep =>
  ({ eid, paramId, value, continuous: true, block, param: `P${paramId}`, display: String(value) });

describe('mergeStep', () => {
  it('keeps one step per control, holding the last value at the end of the order', () => {
    const steps = [step(1, 1, 0.1), step(1, 2, 0.2), step(1, 1, 0.9)].reduce(mergeStep, [] as MacroStep[]);
    expect(steps.map((s) => [s.paramId, s.value])).toEqual([[2, 0.2], [1, 0.9]]);
  });
  it('treats the same param id on two blocks as two controls', () => {
    expect(mergeStep([step(1, 1, 0.1)], step(2, 1, 0.5))).toHaveLength(2);
  });
});

it('missingBlocks names each absent block once', () => {
  const steps = [step(1, 1, 0), step(2, 1, 0, 'Cab 1'), step(2, 2, 0, 'Cab 1')];
  expect(missingBlocks(steps, new Set([1]))).toEqual(['Cab 1']);
  expect(missingBlocks(steps, new Set([1, 2]))).toEqual([]);
});

it('parseMacros drops malformed entries and keeps the rest', () => {
  const good = { id: 'a', name: 'My usual', model: 'FM3', steps: [step(1, 1, 0.5)] };
  expect(parseMacros([good, { id: 'b' }, { ...good, steps: [] }, null])).toEqual([good]);
  expect(parseMacros({ nope: true })).toEqual([]);
});
