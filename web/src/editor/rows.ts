// The rows of a stretch, as Bloom's lists: its onsets' pitches, times,
// velocities, channels, intervals (each chord, in semitones from its lowest note) and
// lengths. Each is typed on the key Bloom gives its list (p t v c 5, T for
// the lengths), begins as the stretch has it now, and goes back over and over
// the onsets, so a shorter line is a pattern. One table: what's read, how it's
// written and typed, and the op that sets it.

import { isDiatonic, parseInterval } from '../lib/intervals';
import { spellOctave } from '../lib/numbers';
import { onsetsOf } from './ops';
import type { ShapeOp } from './ops';
import type { Voice } from './perf';
import { pitchesOf } from './typed';

export type RowKey = 'pitch' | 'time' | 'vel' | 'chan' | 'iv' | 'len';

/** What a row reads of a note (a performance's, or a clip's) */
export interface NoteLike { at: number; dur: number; pitch: number; vel: number; chan: number }

type Value = number | number[];

export interface Row {
  key: RowKey;
  /** the key that types it, as the key table spells it */
  chord: string;
  /** in a word, plural */
  name: string;
  /** at the prompt, after how many onsets: what it takes */
  hint: string;
  /** an onset's value: its notes, and when the next onset starts */
  of(notes: NoteLike[], next: number): Value;
  write(values: Value[]): string;
  /** what was typed, as values; or what's wrong */
  read(text: string): Value[] | string;
  op(from: number, to: number, values: Value[], voice?: Voice): Extract<ShapeOp, { from: number }>;
}

const secs = (ms: number) => String(Math.round(ms) / 1000);
const nums = (text: string) => text.split(/[\s,]+/).filter(Boolean).map(Number);

/** Numbers typed, each checked; what's wrong with the first that isn't one */
function numbersIn(text: string, ok: (x: number) => boolean, what: string): number[] | string {
  const xs = nums(text);
  if (!xs.length) return `type at least one ${what}`;
  const bad = xs.findIndex(x => !Number.isFinite(x) || !ok(x));
  return bad < 0 ? xs : `“${text.split(/[\s,]+/).filter(Boolean)[bad]}” isn't a ${what}`;
}

/** One interval: semitones (7, -12), or a name as Bloom has them (P5, -m3); null if neither */
function semitones(word: string): number | null {
  const sign = word.startsWith('-') ? -1 : 1, w = word.replace(/^[+-]/, '');
  if (/^\d+$/.test(w)) { const n = Number(w); return n >= 1 && n <= 127 ? sign * n : null; }
  const iv = parseInterval(w);
  return iv !== null && !isDiatonic(iv) ? sign * iv : null;
}

/** Words typed, one per onset, several in parentheses as one: each read by `one` (null: not one); what's wrong */
function groups(text: string, one: (w: string) => number | null, what: string, skip: string[] = []): number[][] | string {
  if (/[([][^)\]]*$/.test(text)) return 'a group opened with ( needs closing';
  const words = text.trim().match(/[([][^)\]]*[)\]]|[^\s()[\]]+/g) ?? [];
  if (!words.length) return `type at least one ${what.split(' (')[0]}`;
  const out: number[][] = [];
  for (const w of words) {
    const parts = /^[([]/.test(w) ? w.slice(1, -1).split(/[\s,]+/).filter(Boolean) : [w];
    const c: number[] = [];
    for (const x of parts) {
      if (skip.includes(x)) continue;
      const n = one(x);
      if (n === null) return `“${x}” isn't ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}`;
      c.push(n);
    }
    out.push(c);
  }
  return out;
}

/** Chords typed: `.` (or 0) for none, an interval, or several in parentheses */
function readChords(text: string): number[][] | string {
  const r = groups(text, semitones, 'interval (semitones, 7, or a name, P5)', ['.', '·', '0', '_']);
  return typeof r === 'string' ? r : r.map(c => [...new Set(c)].sort((a, b) => a - b));
}

const int = (lo: number, hi: number) => (x: number) => Number.isInteger(x) && x >= lo && x <= hi;

export const ROWS: Row[] = [
  {
    key: 'pitch', chord: 'p', name: 'pitches', hint: 'C4 E4 G4 or 60 64 67; a chord moves whole, its lowest note to the pitch',
    of: ns => Math.min(...ns.map(n => n.pitch)),
    write: vs => vs.map(v => spellOctave(v as number)).join(' '),
    read: t => pitchesOf(t) ?? `“${t}” isn't pitches (60 64, or C4 E4; 0 to 127)`,
    op: (from, to, values, voice) => ({ op: 'pitches', from, to, values: values as number[], ...(voice === undefined ? {} : { voice }) }),
  },
  {
    key: 'time', chord: 't', name: 'times', hint: 'seconds to the next onset, as in Bloom; what follows moves up or back',
    of: (ns, next) => next - Math.min(...ns.map(n => n.at)),
    write: vs => vs.map(v => secs(v as number)).join(' '),
    read: t => { const r = numbersIn(t, x => x > 0, 'time in seconds (more than 0)'); return typeof r === 'string' ? r : r.map(x => x * 1000); },
    op: (from, to, values, voice) => ({ op: 'gaps', from, to, values: values as number[], ...(voice === undefined ? {} : { voice }) }),
  },
  {
    key: 'vel', chord: 'v', name: 'velocities', hint: '1 to 127; a chord\'s loudest takes it, the rest in proportion',
    of: ns => Math.max(...ns.map(n => n.vel)),
    write: vs => vs.join(' '),
    read: t => numbersIn(t, int(1, 127), 'velocity (1 to 127)'),
    op: (from, to, values, voice) => ({ op: 'vels', from, to, values: values as number[], ...(voice === undefined ? {} : { voice }) }),
  },
  {
    key: 'chan', chord: 'c', name: 'channels', hint: '0 to 15, as in Bloom; (0 1) sounds each note on both',
    of: ns => { const cs = [...new Set(ns.map(n => n.chan))].sort((a, b) => a - b); return cs.length === 1 ? cs[0] : cs; },
    write: vs => vs.map(v => (Array.isArray(v) ? `(${v.join(' ')})` : String(v))).join(' '),
    read: t => {
      const r = groups(t, w => (/^\d+$/.test(w) && Number(w) <= 15 ? Number(w) : null), 'channel (0 to 15)');
      return typeof r === 'string' ? r : r.map(c => (c.length === 1 ? c[0] : c));
    },
    op: (from, to, values, voice) => ({ op: 'chans', from, to, values, ...(voice === undefined ? {} : { voice }) }),
  },
  {
    key: 'iv', chord: '5', name: 'intervals', hint: 'each chord as semitones from its lowest note: . (none) 4 (4 7), or by name (M3 P5)',
    of: ns => { const low = Math.min(...ns.map(n => n.pitch)); return [...new Set(ns.map(n => n.pitch - low).filter(x => x > 0))].sort((a, b) => a - b); },
    write: vs => (vs as number[][]).map(c => (c.length === 0 ? '.' : c.length === 1 ? String(c[0]) : `(${c.join(' ')})`)).join(' '),
    read: readChords,
    op: (from, to, values, voice) => ({ op: 'chords', from, to, values: values as number[][], ...(voice === undefined ? {} : { voice }) }),
  },
  {
    key: 'len', chord: 'T', name: 'lengths', hint: 'how long each sounds, in seconds; nothing moves',
    of: ns => Math.max(...ns.map(n => n.dur)),
    write: vs => vs.map(v => secs(v as number)).join(' '),
    read: t => { const r = numbersIn(t, x => x > 0, 'length in seconds (more than 0)'); return typeof r === 'string' ? r : r.map(x => x * 1000); },
    op: (from, to, values, voice) => ({ op: 'lens', from, to, values: values as number[], ...(voice === undefined ? {} : { voice }) }),
  },
];

export const rowOf = (key: RowKey): Row => ROWS.find(r => r.key === key)!;

/**
 * A row's values over notes in time order (from `onsetsOf`, or a clip's own):
 * one per onset; the last onset's next is `end`
 */
export function rowValues(row: Row, notes: NoteLike[], onsets: number[][], end: number): Value[] {
  const at = onsets.map(o => notes[o[0]].at);
  return onsets.map((o, k) => row.of(o.map(i => notes[i]), k + 1 < at.length ? at[k + 1] : end));
}

/** A clip's (what was copied) values for a row */
export function clipRow(row: Row, c: { notes: NoteLike[]; length: number }): Value[] {
  return rowValues(row, c.notes, onsetsOf(c.notes), c.length);
}
