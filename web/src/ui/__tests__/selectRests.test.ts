// Select mode's . : the rests, which L leaves out
import { describe, expect, it } from 'vitest';
import { SELECT_KEYS } from '../modeKeys';
import type { SelectCtx } from '../modeKeys';

const dot = SELECT_KEYS.find(k => k.key === '.')!;
const ctx = (vels: number[], fixed: number[] = []) => {
  const got: { sel: number[] | null; msg: string } = { sel: null, msg: '' };
  const c = { values: () => vels, fixed: () => fixed, set: (sel: number[], msg: string) => { got.sel = sel; got.msg = msg; }, status: (m: string) => { got.msg = m; } } as unknown as SelectCtx;
  return { c, got };
};

describe('select mode: the rests', () => {
  it('every event at velocity 0, the pinned left out', () => {
    const { c, got } = ctx([80, 0, 40, 0, 0], [3]);
    dot.act!(c);
    expect(got.sel).toEqual([1, 4]);
  });
  it('none: says so and leaves the selection', () => {
    const { c, got } = ctx([80, 40]);
    dot.act!(c);
    expect(got.sel).toBeNull();
    expect(got.msg).toMatch(/no rests/);
  });
});
