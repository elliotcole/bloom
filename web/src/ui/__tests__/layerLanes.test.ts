// The second layers (lengths, accents) in the lanes, the list strip, the orrery and the weave
import { describe, expect, it } from 'vitest';
import { Bloom } from '../../core/Bloom';
import { chitHuesOf, chitLabelsOf, lanesOf } from '../lanes';
import { lengthsText, ringShift, rings } from '../orrery';

const bloom = () => { const b = new Bloom([60, 62, 64, 65]); b.velocities = [80]; b.timeIntervals = [0.5]; b.chans = [0]; return b; };
const lanes = (b: Bloom, mode: Parameters<typeof lanesOf>[1] = null) => lanesOf(b, mode).map(l => l.key);

describe('second layers in the views', () => {
  it('a lane while it does something, under the list it sits over; none while every value is 1', () => {
    const b = bloom();
    expect(lanes(b)).toEqual(['notes', 'time', 'vel', 'chan', 'iv', 'fig']);
    b.accents = [1.4, 1, 1];
    expect(lanes(b)).toEqual(['notes', 'time', 'vel', 'accent', 'chan', 'iv', 'fig']);
    b.gates = [0.3, 1];
    expect(lanes(b)).toEqual(['notes', 'time', 'gate', 'vel', 'accent', 'chan', 'iv', 'fig']);
  });

  it('a lane while it is being worked on, even all 1s, but not a lone 1 (off: as short as it goes)', () => {
    const b = bloom();
    expect(lanes(b, 'accent')).not.toContain('accent');
    expect(lanes(b, 'gate')).not.toContain('gate');
    b.accents = [1, 1]; b.gates = [1, 1];
    expect(lanes(b, 'accent')).toContain('accent');
    expect(lanes(b, 'gate')).toContain('gate');
  });

  it('the chits: each ratio, 1 without a colour', () => {
    const b = bloom();
    b.accents = [1.4, 1, 0.6];
    expect(chitLabelsOf(b, 'accent')).toEqual(['1.4', '1', '0.6']);
    const h = chitHuesOf(b, 'accent');
    expect(h[1]).toBe(-1);
    expect(h[0]).not.toBe(h[2]);
  });

  it('a ring in the orrery and the weave, and in the header lengths, never shifted', () => {
    const b = bloom();
    b.accents = [1.4, 1, 1];
    expect(rings(b).map(r => r.key)).toContain('accent');
    expect(lengthsText(b)).toBe('p4 acc3 ↻12');
    expect(ringShift('accent', { time: 2, vel: 1, chan: 0, iv: 0, fig: 0 })).toBe(0);
    expect(ringShift('vel', { time: 2, vel: 1, chan: 0, iv: 0, fig: 0 })).toBe(1);
  });
});
