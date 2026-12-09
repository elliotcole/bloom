// Wildcards: list entries picked afresh each time round (core/wild.ts)
import { describe, expect, it } from 'vitest';
import { Bloom } from '../Bloom';
import { groupWords, readWild, reseedWild, parseWild, realign } from '../wild';
import type { Wild } from '../wild';
import { bloomFromJSON, bloomToJSON } from '../../io/garden-io';
import { playedView, NO_SHIFT } from '../../audio/playhead';
import { snap, sameSnap } from '../../ui/notice';
import { chitLabelsOf } from '../../ui/lanes';

const int = (t: string) => (/^\d+$/.test(t) ? +t : null);
const oneInt = (t: string) => int(t) ?? `bad: ${t}`;
const words = (t: string) => t.split(/\s+/).filter(Boolean);

/** A bloom with these velocities typed (wildcards and all) */
const typed = (vels: string, notes = [60, 62, 64, 65, 67]) => {
  const b = new Bloom(notes);
  b.timeIntervals = [0.5]; b.chans = [0];
  const r = readWild('vel', words(vels), oneInt, int);
  if (typeof r === 'string') throw new Error(r);
  b.velocities = r.values; b.setWild('vel', r.spec);
  return b;
};
const vels = (b: Bloom, from: number, n: number) => Array.from({ length: n }, (_, i) => b.valueAt('vel', from + i));

describe('wildcards', () => {
  it('typed: a range or * holds its anchor in the list, the rest as typed', () => {
    const r = readWild('vel', words('100 70 30-60 * 40'), oneInt, int);
    expect(r).toEqual({ values: [100, 70, 45, 70, 40], spec: [null, null, { lo: 30, hi: 60 }, '*', null] });
    expect(readWild('vel', words('100 x'), oneInt, int)).toBe('bad: x');
    expect(parseWild('60-30', int)).toEqual({ lo: 30, hi: 60 });
    expect(parseWild('C4-G4', t => ({ C4: 60, G4: 67 } as Record<string, number>)[t] ?? null)).toEqual({ lo: 60, hi: 67 });
  });

  it('each pass picks afresh: a range within its ends, * within what the fixed values use', () => {
    reseedWild(1);
    const b = typed('100 70 30-60 * 40');
    const passes = Array.from({ length: 40 }, (_, p) => vels(b, p * 5, 5));
    passes.forEach(v => {
      expect([v[0], v[1], v[4]]).toEqual([100, 70, 40]);
      expect(v[2]).toBeGreaterThanOrEqual(30); expect(v[2]).toBeLessThanOrEqual(60);
      expect(v[3]).toBeGreaterThanOrEqual(40); expect(v[3]).toBeLessThanOrEqual(100);
    });
    expect(new Set(passes.map(v => v[2])).size).toBeGreaterThan(5);
    expect(new Set(passes.map(v => v[3])).size).toBeGreaterThan(5);
  });

  it('a tick reads the same until the next playing reseeds', () => {
    reseedWild(1);
    const b = typed('30-90');
    const once = vels(b, 0, 20);
    expect(vels(b, 0, 20)).toEqual(once);
    reseedWild(2);
    expect(vels(b, 0, 20)).not.toEqual(once);
  });

  it('what sounds is what was picked: soundsAt plays the pick', () => {
    reseedWild(3);
    const b = typed('100 30-60');
    for (let t = 0; t < 10; t++) expect(b.soundsAt(t % 5, t)[0].vel).toBe(b.valueAt('vel', t));
  });

  it('they ride their places: turned with the list, moved by a nudge, gone with a fresh list', () => {
    const b = typed('100 70 30-60 40');
    b.patternList('vel', 'rotate>');
    const at = b.velocities.indexOf(45);
    expect(at).not.toBe(2);
    expect(b.wildOf('vel')!.map((w, i) => (w ? i : -1)).filter(i => i >= 0)).toEqual([at]);
    b.shapeList('vel', 'nudgeUp');
    const d = b.velocities[at] - 45;
    expect(d).not.toBe(0);
    expect(b.wildOf('vel')![at]).toEqual({ lo: 30 + d, hi: 60 + d });
    b.shapeList('vel', 'renew');
    expect(b.wildOf('vel')).toBeNull();
  });

  it('a shorter list keeps the wildcards still in it; a list without them has none', () => {
    const b = typed('100 * 30-60');
    b.shapeList('vel', 'dropLast');
    expect(b.wildOf('vel')).toEqual([null, '*']);
    b.velocities = [80, 90, 110];
    expect(b.wildOf('vel')).toBeNull();
    expect(b.hasWild()).toBe(false);
  });

  it('a copy, a save and undo keep them', () => {
    const b = typed('100 30-60');
    expect(b.clone().wildOf('vel')).toEqual([null, { lo: 30, hi: 60 }]);
    expect(bloomFromJSON(JSON.parse(JSON.stringify(bloomToJSON(b)))).wildOf('vel')).toEqual([null, { lo: 30, hi: 60 }]);
    expect(bloomToJSON(new Bloom([60])).wild).toBeUndefined();
    const c = b.clone(); c.setWild('vel', [null, { lo: 20, hi: 70 }]);
    expect(sameSnap(snap(b), snap(c))).toBe(false);
  });

  it('the loop turns them with their list', () => {
    reseedWild(4);
    const b = typed('100 70 30-60 40');
    const view = playedView(b, { ...NO_SHIFT, vel: 2 });
    for (let t = 0; t < 12; t++) {
      const place = (t + 2) % 4;
      if (place === 2) { expect(view.valueAt('vel', t)).toBeGreaterThanOrEqual(30); expect(view.valueAt('vel', t)).toBeLessThanOrEqual(60); }
      else expect(view.valueAt('vel', t)).toBe([100, 70, 0, 40][place]);
    }
    expect(b.wildOf('vel')).toEqual([null, null, { lo: 30, hi: 60 }, null]);   // the view didn't write its bloom's
  });

  it('pitches pick notes of the scale: a range within its ends, * within the fixed notes', () => {
    reseedWild(5);
    const b = new Bloom([60, 64, 67, 72]);   // no scale applied: the pitch classes of the fixed notes
    b.timeIntervals = [0.5]; b.velocities = [80]; b.chans = [0];
    b.notes = [60, 64, 62, 72] as typeof b.notes;
    b.setWild('notes', [null, null, { lo: 55, hi: 70 }, null]);
    const picks = Array.from({ length: 60 }, (_, p) => b.soundsAt(2, 2 + p * 4)[0].notes[0]);
    picks.forEach(p => { expect(p).toBeGreaterThanOrEqual(55); expect(p).toBeLessThanOrEqual(70); expect([0, 4]).toContain(p % 12); });
    expect(new Set(picks)).toEqual(new Set([60, 64]));   // C and E between G3 and A#4
    b.setWild('notes', [null, null, '*', null]);
    Array.from({ length: 30 }, (_, p) => b.soundsAt(2, 2 + p * 4)[0].notes[0]).forEach(p => {
      expect(p).toBeGreaterThanOrEqual(60); expect(p).toBeLessThanOrEqual(72);
    });
  });

  it('channels: * picks among the channels in use; accents a ratio within the range', () => {
    reseedWild(6);
    const b = new Bloom([60, 62, 64]);
    b.timeIntervals = [0.5]; b.velocities = [80];
    b.chans = [1, 3, 2]; b.setWild('chan', [null, null, '*']);
    const chans = new Set(Array.from({ length: 60 }, (_, p) => b.valueAt('chan', 2 + p * 3)));
    expect([...chans].sort()).toEqual([1, 3]);
    b.accents = [1, 1]; b.setWild('accent', [null, { lo: 0.5, hi: 2 }]);
    Array.from({ length: 30 }, (_, p) => b.valueAt('accent', 1 + p * 2)).forEach(a => { expect(a).toBeGreaterThanOrEqual(0.5); expect(a).toBeLessThanOrEqual(2); });
  });

  it('the lanes say what a wildcard picks within', () => {
    const b = typed('100 30-60 *');
    expect(chitLabelsOf(b, 'vel')).toEqual(['100', '30-60', '*']);
  });

  it('realign: a changed value in place moves its range; accents by ratio', () => {
    const w: Wild = { lo: 0.5, hi: 1 };
    expect(realign('accent', { spec: [w], basis: ['0.71'] }, [1.42])?.spec).toEqual([{ lo: 1, hi: 2 }]);
  });

  it('a group of channels, (0 1): each sound on each, riding its place like a wildcard', () => {
    const b = new Bloom([60, 62, 64]);
    b.timeIntervals = [0.5]; b.velocities = [80];
    const r = readWild('chan', groupWords('2 (0 1) 3'), oneInt, int);
    if (typeof r === 'string') throw new Error(r);
    expect(r).toEqual({ values: [2, 0, 3], spec: [null, { all: [0, 1] }, null] });
    b.chans = r.values; b.setWild('chan', r.spec);
    expect(b.soundsAt(0, 0).map(s => s.chan)).toEqual([2]);
    expect(b.soundsAt(1, 1).map(s => [s.chan, s.notes[0]])).toEqual([[0, 62], [1, 62]]);
    expect(b.chansAt(4)).toEqual([0, 1]);
    expect(chitLabelsOf(b, 'chan')).toEqual(['2', '(0 1)', '3']);
    // turned with the list, moved by a nudge, kept by a copy and a save
    b.patternList('chan', 'rotate>');
    expect(b.wildOf('chan')![b.chans.indexOf(0)]).toEqual({ all: [0, 1] });
    expect(bloomFromJSON(JSON.parse(JSON.stringify(bloomToJSON(b)))).wildOf('chan')).toEqual(b.wildOf('chan'));
    const c = b.clone(); c.chans = c.chans.map(x => (x === 0 ? 4 : x));
    expect(c.wildOf('chan')![c.chans.indexOf(4)]).toEqual({ all: [4, 5] });
    // only the channels take one
    expect(readWild('vel', groupWords('80 (60 70)'), oneInt, int)).toMatch(/for the channels/);
    expect(readWild('chan', groupWords('(0 x)'), oneInt, int)).toMatch(/isn't a group/);
  });

  it('a choice, (0|40): one of its values each time round; a range in brackets is the range', () => {
    reseedWild(7);
    const b = typed('100 (0|40) 80');
    expect(b.wildOf('vel')).toEqual([null, { any: [0, 40] }, null]);
    const picks = new Set(Array.from({ length: 60 }, (_, p) => b.valueAt('vel', 1 + p * 3)));
    expect([...picks].sort((x, y) => x - y)).toEqual([0, 40]);
    expect(chitLabelsOf(b, 'vel')).toEqual(['100', '(0|40)', '80']);
    expect(bloomFromJSON(JSON.parse(JSON.stringify(bloomToJSON(b)))).wildOf('vel')).toEqual(b.wildOf('vel'));
    expect(parseWild('20|30|50', int)).toEqual({ any: [20, 30, 50] });
    expect(parseWild('(0-40)', int)).toEqual({ lo: 0, hi: 40 });
    expect(parseWild('<30-60>', int)).toEqual({ lo: 30, hi: 60 });
    expect(readWild('vel', groupWords('(0-40) 80'), oneInt, int)).toEqual({ values: [20, 80], spec: [{ lo: 0, hi: 40 }, null] });
    // nudged in place: every choice moves with it
    const c = b.clone(); c.velocities = [100, 10, 80];
    expect(c.wildOf('vel')![1]).toEqual({ any: [10, 50] });
  });
});
