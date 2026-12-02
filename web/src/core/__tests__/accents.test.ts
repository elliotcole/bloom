// The accents: a second velocity list, each velocity multiplied in turn,
// cycling at its own length (velocity mode's second layer, V)
import { describe, expect, it } from 'vitest';
import { Bloom, accented } from '../Bloom';
import { bloomFromJSON, bloomToJSON } from '../../io/garden-io';

const bloom = (vels: number[], accents: number[]) => {
  const b = new Bloom([60, 62, 64, 65, 67, 69, 71]);
  b.velocities = vels; b.timeIntervals = [0.5]; b.chans = [0]; b.accents = accents;
  return b;
};
const heard = (b: Bloom, ticks: number) => Array.from({ length: ticks }, (_, t) => b.soundsAt(t % b.notes.length, t)[0]?.vel ?? 0);

describe('accents', () => {
  it('multiply each velocity in turn, cycling at their own length: the emphasis moves round', () => {
    const b = bloom([50], [1.4, 1, 1, 1, 1, 1]);
    expect(heard(b, 7)).toEqual([70, 50, 50, 50, 50, 50, 70]);
    expect(heard(b, 14).slice(7)).toEqual([50, 50, 50, 50, 50, 70, 50]);   // the second time round, a note earlier
  });

  it('a rest stays a rest, a note stays within 1 to 127', () => {
    expect(accented(0, 3)).toBe(0);
    expect(accented(100, 2)).toBe(127);
    expect(accented(5, 0.05)).toBe(1);
    const b = bloom([100, 0], [2]);
    expect(b.soundsAt(1, 1)).toEqual([]);
  });

  it('1 changes nothing', () => {
    expect(heard(bloom([40, 90], [1]), 4)).toEqual([40, 90, 40, 90]);
  });

  it('bake: written into the velocities, played out until the two come out even, the accents back to 1', () => {
    const b = bloom([50, 80], [1.4, 1, 1]);
    const before = heard(b, 12);
    expect(b.bakeAccents()).toBe(true);
    expect(b.velocities).toEqual([70, 80, 50, 112, 50, 80]);
    expect(b.accents).toEqual([1]);
    expect(heard(b, 12)).toEqual(before);
    expect(b.bakeAccents()).toBe(false);
  });

  it('the list verbs: ratios, 1 the middle', () => {
    const b = bloom([50], [1.25, 1, 0.8]);
    expect(b.shapeList('accent', 'invert')).toBe(true);
    expect(b.accents).toEqual([0.8, 1, 1.25]);
    b.shapeList('accent', 'nudgeUp');
    expect(b.accents).toEqual([0.88, 1.1, 1.38]);
    b.accents = [2, 1, 0.5];
    b.shapeList('accent', 'converge');
    expect(b.accents.every((a, i) => Math.abs(Math.log(a)) < Math.abs(Math.log([2, 1, 0.5][i])) || a === 1)).toBe(true);
    b.patternList('accent', 'rotate>');
    expect(b.accents[1]).toBeGreaterThan(1);
    expect(b.shapeList('accent', 'breezeUp')).toBe(false);
    b.setList('accent', []);
    expect(b.accents).toEqual([1]);   // never empty
  });

  it('kept with the bloom: clone, import, a saved file', () => {
    const b = bloom([50], [1.5, 1]);
    expect(b.clone().accents).toEqual([1.5, 1]);
    expect(new Bloom().import(b).accents).toEqual([1.5, 1]);
    expect(bloomFromJSON(JSON.parse(JSON.stringify(bloomToJSON(b)))).accents).toEqual([1.5, 1]);
  });
});
