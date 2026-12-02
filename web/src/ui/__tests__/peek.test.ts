// opt-space: the view shows a garden slot, silently, while the loop plays on
import { describe, expect, it } from 'vitest';
import { Bloom } from '../../core/Bloom';
import { BloomVisualization } from '../visualization';

/** A view without a canvas to draw on: only what peek touches */
function view() {
  const classes = new Set<string>();
  const v = Object.create(BloomVisualization.prototype) as BloomVisualization;
  Object.assign(v, { canvas: { classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) } } });
  const shown = () => (v as unknown as { bloom: Bloom }).bloom;
  const lit = () => (v as unknown as { playheadIndex: number }).playheadIndex;
  return { v, classes, shown, lit };
}

describe('peek', () => {
  it('shows the slot, and the playing bloom again after', () => {
    const { v, classes, shown } = view();
    const live = new Bloom([60, 62]), slot = new Bloom([70, 72, 74]);
    v.setBloom(live, false);
    v.peek(slot);
    expect(shown()).toBe(slot);
    expect(classes.has('peek')).toBe(true);
    v.peek(null);
    expect(shown()).toBe(live);
    expect(classes.has('peek')).toBe(false);
  });

  it('what the loop shows meanwhile waits behind the peek, and is what comes back', () => {
    const { v, shown } = view();
    const live = new Bloom([60, 62]), slot = new Bloom([70, 72, 74]), cycle = new Bloom([61, 63]);
    v.setBloom(live, false);
    v.peek(slot);
    v.setBloom(cycle, false);   // the loop came round
    expect(shown()).toBe(slot);
    v.peek(null);
    expect(shown()).toBe(cycle);
  });

  it("the loop's notes don't light the peeked bloom", () => {
    const { v, lit } = view();
    v.setBloom(new Bloom([60, 62]), false);
    v.peek(new Bloom([70, 72, 74]));
    v.activateNote(1);
    expect(lit()).toBe(-1);
  });

  it('stepping to another slot keeps the playing bloom behind', () => {
    const { v, shown } = view();
    const live = new Bloom([60, 62]);
    v.setBloom(live, false);
    v.peek(new Bloom([70]));
    v.peek(new Bloom([71]));
    v.peek(null);
    expect(shown()).toBe(live);
  });
});
