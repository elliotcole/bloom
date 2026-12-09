// The rows of a stretch as Bloom's lists: read, written, typed back, and the ops that set them.
import { describe, expect, it } from 'vitest';
import { take } from './fixture';
import { apply, liftTake, renderTake } from '../perf';
import type { Perf } from '../perf';
import { onsetsIn } from '../ops';
import { ROWS, rowOf, rowValues } from '../rows';
import type { RowKey } from '../rows';
import { keyFor } from '../keys';

// take(4): a note every 250 ms from 10, pitches 60 64 67 72 (+1 from the third pass);
// passes [7, 1007) [1007, 2007) [2007, 3007) [3007, 5010)
const one = liftTake(take(4));
/** one, with a chord: a note 4 ms after the second, a fourth below it */
const chord: Perf = { ...one, notes: [...one.notes.slice(0, 2), { ...one.notes[1], id: 99, at: 264, pitch: 59, vel: 40 }, ...one.notes.slice(2)] };

const text = (p: Perf, k: RowKey, from = 7, to = 1007) => rowOf(k).write(rowValues(rowOf(k), p.notes, onsetsIn(p, from, to), to));
/** A row typed over a stretch */
const typed = (p: Perf, k: RowKey, t: string, from = 7, to = 1007) => {
  const v = rowOf(k).read(t);
  if (typeof v === 'string') throw new Error(v);
  return apply(p, rowOf(k).op(from, to, v));
};

describe('the rows', () => {
  it('each on the key Bloom gives its list, at either level', () => {
    const press = (key: string) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: key === 'T' });
    expect(ROWS.map(r => r.chord)).toEqual(['p', 't', 'v', 'c', '5', 'T']);
    for (const r of ROWS) {
      expect(keyFor(press(r.chord))?.group, r.chord).toBe('rows');
      expect(keyFor(press(r.chord), 'note')).toBe(keyFor(press(r.chord)));
    }
    expect(keyFor(press('l'))?.does).toMatch(/^loudness/);
  });

  it('written as the stretch has them now', () => {
    expect(text(chord, 'pitch')).toBe('C4 B3 G4 C5');
    expect(text(chord, 'vel')).toBe('80 81 82 83');
    expect(text(chord, 'time')).toBe('0.25 0.25 0.25 0.247');
    expect(text(chord, 'chan')).toBe('0 0 0 0');
    expect(text(chord, 'iv')).toBe('. 5 . .');
  });

  it('what is written reads back as it was, and typed unchanged changes nothing', () => {
    for (const r of ROWS) {
      const now = text(chord, r.key);
      expect(rowOf(r.key).write(rowOf(r.key).read(now) as never), r.key).toBe(now);
      const q = typed(chord, r.key, now);
      expect(q.notes.map(n => [n.at, n.pitch, n.vel, n.chan, n.dur]), r.key).toEqual(chord.notes.map(n => [n.at, n.pitch, n.vel, n.chan, n.dur]));
    }
  });

  it('channels and lengths, over and over; nothing moves', () => {
    const q = typed(chord, 'chan', '3 5');
    expect(text(q, 'chan')).toBe('3 5 3 5');
    expect(q.notes.filter(n => n.at < 300).map(n => n.chan)).toEqual([3, 5, 5]);   // the chord's notes alike
    const r = typed(chord, 'len', '0.1');
    expect(text(r, 'len')).toBe('0.1 0.1 0.1 0.1');
    expect(r.notes.map(n => n.at)).toEqual(chord.notes.map(n => n.at));
    expect(r.notes.filter(n => n.at >= 1007).map(n => n.dur)).toEqual(chord.notes.filter(n => n.at >= 1007).map(n => n.dur));
  });

  it('intervals: each chord built on its lowest note, by semitones or name', () => {
    const q = typed(one, 'iv', '(4 7) . P8');
    expect(text(q, 'iv')).toBe('(4 7) . 12 (4 7)');
    expect(q.notes.filter(n => n.at < 1007).map(n => n.pitch)).toEqual([60, 64, 67, 64, 67, 79, 72, 76, 79]);
    expect(q.notes.every((n, i) => !i || n.at >= q.notes[i - 1].at)).toBe(true);
    expect(new Set(q.notes.map(n => n.id)).size).toBe(q.notes.length);
    // and back to single notes: the lowest stays
    expect(text(typed(chord, 'iv', '.'), 'pitch')).toBe('C4 B3 G4 C5');
    expect(text(typed(chord, 'iv', '.'), 'iv')).toBe('. . . .');
    expect(rowOf('iv').read('3rd')).toMatch(/isn't an interval/);
    expect(rowOf('iv').read('(4 7')).toMatch(/needs closing/);
  });

  it('what is wrong is said', () => {
    expect(rowOf('vel').read('80 200')).toMatch(/“200” isn't a velocity/);
    expect(rowOf('chan').read('16')).toMatch(/isn't a channel/);
    expect(rowOf('time').read('0.25 0')).toMatch(/isn't a time/);
    expect(rowOf('pitch').read('C4 H4')).toMatch(/isn't pitches/);
  });

  it('particular notes by id: a channel set, or taken out with their time left', () => {
    const ids = one.notes.filter(n => n.at < 1007 && n.pitch > 62).map(n => n.id);
    const q = apply(one, { op: 'notes', from: 7, to: 1007, ids, set: { chan: 4 } });
    expect(q.notes.filter(n => n.at < 1007).map(n => n.chan)).toEqual([0, 4, 4, 4]);
    const r = apply(one, { op: 'notes', from: 7, to: 1007, ids, drop: true });
    expect(r.notes.filter(n => n.at < 1007).map(n => n.pitch)).toEqual([60]);
    expect(r.length).toBe(one.length);
    // only within the stretch
    expect(apply(one, { op: 'notes', from: 1007, to: 2007, ids, drop: true }).notes.length).toBe(one.notes.length);
  });

  it('channels in a group: each note on each; one channel again undoes it', () => {
    const q = typed(one, 'chan', '(0 1) 0');
    const first = q.notes.filter(n => n.at < 1007);
    expect(first.map(n => [n.pitch, n.chan])).toEqual([[60, 0], [60, 1], [64, 0], [67, 0], [67, 1], [72, 0]]);
    expect(new Set(q.notes.map(n => n.id)).size).toBe(q.notes.length);
    expect(text(q, 'chan')).toBe('(0 1) 0 (0 1) 0');
    expect(text(typed(q, 'chan', text(q, 'chan')), 'chan')).toBe('(0 1) 0 (0 1) 0');   // typed as it is, the same
    expect(typed(q, 'chan', '0').notes.length).toBe(one.notes.length);
    expect(rowOf('chan').read('(0 16)')).toMatch(/isn't a channel/);
  });

  it('silenced with velocity 0: kept, sounds nothing, and comes back when its velocity is typed', () => {
    const ids = one.notes.filter(n => n.at < 1007 && n.pitch > 62).map(n => n.id);
    const q = apply(one, { op: 'notes', from: 7, to: 1007, ids, set: { vel: 0 } });
    expect(q.notes.length).toBe(one.notes.length);
    expect(q.notes.filter(n => n.at < 1007).map(n => n.vel)).toEqual([80, 0, 0, 0]);
    expect(apply(q, { op: 'loud', from: 7, to: 1007, values: [150] }).notes.filter(n => n.at < 1007).map(n => n.vel)).toEqual([120, 0, 0, 0]);
    expect(text(typed(q, 'vel', '90'), 'vel')).toBe('90 90 90 90');
    const sent = renderTake(take(4), q).events.filter(e => e[1] === 'm' && ((e[2] as number[])[0] & 0xf0) === 0x90);
    expect(sent.length).toBe(one.notes.length - 3);
    // doubled on another channel by id
    const d = apply(one, { op: 'notes', from: 7, to: 1007, ids: ids.slice(0, 1), set: { chan: [0, 5] } });
    expect(d.notes.filter(n => n.at < 1007).map(n => n.chan)).toEqual([0, 0, 5, 0, 0]);
  });
});
