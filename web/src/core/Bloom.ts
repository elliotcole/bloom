// Core Bloom class — ported from Bloom.sc

import { cellTimes, pulseOf, snapToPalette } from '../lib/rhythms';
import type { NoteVal, NoteArray } from '../lib/arrays';
import { chordOrder, countOf, isDiatonic, makeIv, mapCount, octaveOf, widthOf } from '../lib/intervals';
import type { Tuning } from '../lib/tuning';
import type { Figure, FigureStep, FigureTime } from '../lib/figures';
import { isRunFigure, isSlotFigure, isFigure, figureSlot } from '../lib/figures';
import {
  wrapAt, wrapExtend, flatNotes, coin, exprand, rrand,
  scramble, scrambleChunks as scrambleChunksArr, perfectShuffle, mirror as mirrorArr, stutter as stutterArr,
  sputter as sputterArr, curdle as curdleArr, lace, slide as slideArr,
  pyramid as pyramidArr, rotate as rotateArr,
  matchNesting, resamp1, normalizeSum,
} from '../lib/arrays';
import {
  spell, spellToPC, justAbove, justBelow,
  softRound, invertChord, invertMean as invertMeanArr,
  nearestInScale, stepInScale, keyToDegree, degreeToKey,
} from '../lib/numbers';
import type { Scale } from '../lib/scales';
import { bakePattern } from '../lib/patterns';
import { WILD_KEYS, basisOf, isGroup, pickWild, realign } from './wild';
import type { Wild, WildKey, WildList } from './wild';
import {
  SCALES, mostSimilarTo, slantMatch, fitByDirection, scaleTranspose,
  notesToScale, nearestInScaleUniqueArr, nameScaleDegrees, scaleKey, pcsKey, centreOn as centreScaleOn,
} from '../lib/scales';

/** The palette each list is frozen to, or false */
export interface Freezes {
  pitch: Scale | false; time: number[] | false; vel: number[] | false; chan: number[] | false;
  iv: IntervalVal[] | false;
  /** the time freeze is a duration palette chosen by name (time mode k): the name, and the pulse its ratios are of */
  rhythm?: { name: string; pulse: number };
}
const NO_FREEZES: Freezes = { pitch: false, time: false, vel: false, chan: false, iv: false };

/** The freezes and the fixed duration and grid: see Bloom.holds() */
export interface Holds {
  frozen: Freezes;
  fixedDur: number | false;
  fixedDurMode: 'trim' | 'scale';
  fixedGrid: number | false;
}

// ─── Class-level defaults ──────────────────────────────────────────────────────

export const BloomDefaults = {
  lowestPossibleNote: 20,
  highestPossibleNote: 100,
  lowestSeedNote: 50,
  highestSeedNote: 100,
  timeRangeLow: 0.1,
  timeRangeHi: 0.5,
  legato: 2,
  sustain: 4 as number | null,
  maxChan: 0,
  defaultChan: 0,
};

/** One step of the intervals array: 0 = nothing added, a list adds several notes */
export type IntervalVal = number | number[];

/** Notes added by the intervals array sound this much quieter than their parent */
export const ADDED_NOTE_VELOCITY = 0.85;

/** A velocity at `pct` percent, kept in 1–127 */
const scaleVel = (vel: number, pct: number): number => Math.min(127, Math.max(1, Math.round(vel * pct / 100)));

/** Something that sounds for a note: its own pitches, those the intervals add, or a step of its figure */
export interface Sound {
  /** beats after the note's onset */
  at: number;
  notes: number[];
  vel: number;
  chan: number;
  /** beats held */
  gate: number;
  added?: boolean;
  figure?: boolean;
}

// Pools the random interval operations draw from (lib/intervals: diatonic ones are steps + 100)
const CHROMATIC_INTERVALS = [-12, -9, -8, -7, -5, -4, -3, 3, 4, 5, 7, 8, 9, 12];
const DIATONIC_INTERVALS = [-7, -5, -4, -3, -2, 2, 3, 4, 5, 7].map(k => makeIv(true, k));
const MAX_BAKED_LENGTH = 256;
/** The longest a bake of n notes may run: whole passes of the notes, so a capped bake still ends at the end of the phrase */
const bakeCap = (n: number) => Math.max(n, Math.floor(MAX_BAKED_LENGTH / n) * n);

// An intervals step as its added intervals (0s dropped), and back: [] → 0, [x] → x
const ivArr = (s: IntervalVal): number[] => (Array.isArray(s) ? s : [s]).filter(x => x !== 0);
function ivVal(a: number[]): IntervalVal {
  const u = [...new Set(a.filter(x => x !== 0).map(x => mapCount(x, n => n)))]
    .sort(chordOrder);
  return u.length === 0 ? 0 : u.length === 1 ? u[0] : u;
}
const ivKey = (s: IntervalVal): string => JSON.stringify(ivVal(ivArr(s)));
/** How far apart two steps are: per added note, plus an octave per note one has and the other lacks */
function ivDist(a: IntervalVal, b: IntervalVal): number {
  const x = ivArr(a).map(widthOf).sort((p, q) => p - q), y = ivArr(b).map(widthOf).sort((p, q) => p - q);
  let d = 12 * Math.abs(x.length - y.length);
  for (let i = 0; i < Math.min(x.length, y.length); i++) d += Math.abs(x[i] - y[i]);
  return d;
}

/** A velocity under an accent: a rest stays a rest, a note stays between 1 and 127 */
export function accented(vel: number, accent: number): number {
  if (vel <= 0 || accent === 1) return vel;
  return Math.max(1, Math.min(127, Math.round(vel * accent)));
}

/** A second layer's values: ratios, 1 as it is */
const LAYER_RANGE: Record<LayerKey, [number, number]> = { accent: [0.05, 4], gate: [0.05, 8] };
const LAYER_CHOICES: Record<LayerKey, number[]> = { accent: [0.6, 0.8, 1, 1, 1, 1.25, 1.5], gate: [0.25, 0.5, 1, 1, 1.5, 2] };
const ratio2 = (x: number) => Math.round(x * 100) / 100;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// ─── Lists, patterns, verbs ───────────────────────────────────────────────────

/** The parallel lists of a bloom: pitches, times, velocities, channels, intervals */
export type ListKey = 'notes' | 'time' | 'vel' | 'chan' | 'iv' | 'fig' | 'gate' | 'accent';
/** The second layers: a list over another, cycling on its own (lengths over the times, accents over the velocities) */
export type LayerKey = 'gate' | 'accent';

/** Order and length patterns: identical on any list, or on whole notes */
export type PatternOp =
  | 'scramble' | 'shuffle' | 'mirror' | 'rotate<' | 'rotate>'
  | 'stutter' | 'sputter' | 'braid' | 'pyramid';

const PATTERNS: Record<PatternOp, <T>(arr: T[]) => T[]> = {
  scramble: arr => scramble(arr),
  shuffle: arr => perfectShuffle(arr),
  mirror: arr => mirrorArr(arr),
  'rotate<': arr => rotateArr(arr, -1),
  'rotate>': arr => rotateArr(arr, 1),
  stutter: arr => stutterArr(arr, 2),
  sputter: arr => sputterArr(arr, 0.3),
  braid: arr => slideArr(arr, 3),
  pyramid: arr => pyramidArr(arr, 1),
};

/** Value verbs shared by the time, velocity and channel lists (see shapeList) */
export type ListVerb =
  | 'mutate' | 'mutateWild'
  | 'nudgeDown' | 'nudgeUp' | 'octaveDown' | 'octaveUp' | 'stepDown' | 'stepUp'
  | 'breezeDown' | 'breezeUp'
  | 'converge' | 'diverge' | 'unify' | 'invert' | 'invertMid' | 'tiltDown' | 'tiltUp' | 'tilt' | 'curve'
  | 'sortUp' | 'sortDown' | 'fewer' | 'more' | 'quantize' | 'renew' | 'renewWild'
  | 'dropLast' | 'addFromPalette' | 'addRandom';

/** A note with everything that sounds with it */
export interface NoteEvent {
  note: NoteVal;
  vel: number;
  time: number;
  chan: number;
  iv: IntervalVal;
  fig?: Figure;
}

/** Step sizes for the whole-bloom gestures (calm, intensify, vary) */
export const GESTURE = {
  pitchNotes: 2,     // notes moved one scale step per calm / intensify
  rhythmEdits: 1,    // merges (calm) or splits (intensify) per press
  level: 0.06,       // loudness change per press, as a fraction of the mean
  contrast: 0.15,    // accent contrast change per press
  chanChance: 0.5,   // chance a press also moves one note's channel
  vary: 0.18,        // share of notes vary touches
  breeze: 0.3,       // share of notes a breeze moves per press (on average; at least one)
  breezePull: 2,     // extra likelihood for a just-moved note: 2 → three times as likely
  breezeMemory: 0.5, // how much of that pull is left after each further press
  divide: 0.2,       // share of the durations time mode's } divides (at least one)
  thickenMax: 3,     // most notes H adds in one press
  varyVel: 6,        // largest velocity change from vary
};

const MIN_TIME = 0.02;
/** The longest step a locked rhythmic scale reaches up to, in beats */
const RHYTHM_SCALE_TOP = 32;
// 1 2 in time and velocity mode fine-tune: 5% faster / slower, 3 softer / louder
const FINE_TIME = 1.05;
const FINE_VEL = 3;
const roundTime = (t: number): number => Math.round(t * 1e6) / 1e6;
const clampVel = (v: number): number => Math.max(1, Math.min(127, Math.round(v)));
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];

// The last few scales slant visited (as pitch-class keys), which it avoids
// returning to, so repeated slants travel instead of circling
const SLANT_TRAIL = 6;
const _slantTrail: string[] = [];
// Likewise for steps round the circle of fifths, while they keep one direction
const _stepTrail: string[] = [];
let _stepDir = 0;
const mean = (arr: number[]): number => arr.reduce((a, b) => a + b, 0) / arr.length;

/** Index of the palette value nearest `t` by ratio, so 3/8 lies between 1/4 and 1/2 proportionally */
function nearestByRatio(pal: number[], t: number): number {
  const d = (p: number) => Math.abs(Math.log(Math.max(t, 1e-6) / p));
  return pal.reduce((best, p, i) => (d(p) < d(pal[best]) ? i : best), 0);
}

function nearestLinear(pal: number[], v: number): number {
  return pal.reduce((best, p, i) => (Math.abs(v - p) < Math.abs(v - pal[best]) ? i : best), 0);
}

/** Most common value; ties go to the lower */
function modeOf(arr: number[]): number {
  const counts = new Map<number, number>();
  arr.forEach(v => counts.set(v, (counts.get(v) ?? 0) + 1));
  let best = arr[0];
  counts.forEach((n, v) => {
    const bestN = counts.get(best) ?? 0;
    if (n > bestN || (n === bestN && v < best)) best = v;
  });
  return best;
}

/**
 * About `share` of the indices 0..n-1, and always at least one. `heat` leans
 * the choice toward some indices without excluding the rest: each index's
 * chance is proportional to 1 + GESTURE.breezePull × its heat, scaled so the
 * expected count stays share × n.
 */
function someIndices(n: number, share: number, heat: number[] = []): Set<number> {
  const w = Array.from({ length: n }, (_, i) => 1 + GESTURE.breezePull * (heat[i] ?? 0));
  const sum = w.reduce((a, b) => a + b, 0);
  const picked = new Set<number>();
  w.forEach((wi, i) => { if (coin(Math.min(0.95, (share * n * wi) / sum))) picked.add(i); });
  if (picked.size === 0 && n > 0) picked.add(weightedIndex(w));
  return picked;
}

/** Random index, chosen in proportion to the weights */
function weightedIndex(weights: number[]): number {
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < weights.length; i++) {
    r -= weights[i];
    if (r < 0) return i;
  }
  return weights.length - 1;
}

/**
 * Merge a list's distinct values down to at most maxDistinct: the closest
 * neighbouring pair merges, the rarer into the commoner. Values `skip` accepts
 * (rests) are left alone and don't count.
 */
function clusterValues(
  arr: number[], maxDistinct: number,
  dist: (a: number, b: number) => number, skip: (v: number) => boolean = () => false,
): number[] {
  let out = [...arr];
  for (;;) {
    const pal = [...new Set(out.filter(v => !skip(v)))].sort((a, b) => a - b);
    if (pal.length <= Math.max(1, maxDistinct)) return out;
    let bestI = 0;
    for (let i = 1; i < pal.length - 1; i++) {
      if (dist(pal[i], pal[i + 1]) < dist(pal[bestI], pal[bestI + 1])) bestI = i;
    }
    const [a, b] = [pal[bestI], pal[bestI + 1]];
    const count = (v: number) => out.filter(x => x === v).length;
    const [drop, keep] = count(a) <= count(b) ? [a, b] : [b, a];
    out = out.map(v => (v === drop ? keep : v));
  }
}

const ratioDist = (a: number, b: number) => Math.abs(Math.log(b / a));
const linearDist = (a: number, b: number) => Math.abs(b - a);

// ─── Bloom class ──────────────────────────────────────────────────────────────

export class Bloom {
  notes: NoteArray;
  velocities: number[];
  timeIntervals: number[];
  chans: number[];
  /**
   * Notes added at playback, as distances from each note: [0, 0, 7] gives every
   * third note a fifth above it. Cycles at its own length; never alters `notes`.
   */
  intervals: IntervalVal[];
  /** true: intervals count steps of the scale; false: semitones */
  intervalsDiatonic: boolean;
  /**
   * What a note plays instead of itself (lib/figures): 0 nothing, a run of
   * steps in its time, or a garden slot on its own timeline. Cycles at its own
   * length; never alters `notes`.
   */
  figures: Figure[];
  /**
   * How a figure takes its time: divide shares the note's time out evenly;
   * insert plays it in the flow, at figureDurs, the notes after it waiting;
   * superimpose plays it at figureDurs on its own timeline, the flow going on.
   * A garden figure brings its own times to insert and superimpose.
   */
  figureTime: FigureTime;
  /** Beats per step for insert and superimpose, read from each figure's start and cycling */
  figureDurs: number[];
  /**
   * An experiment (12 Nov 2026): articulation as a list. Each note's length
   * against the usual (its time × legato, or the fixed sustain): 1 as it was,
   * 0.3 short, 2 ringing on. It cycles at its own length like the other
   * lists, so a pattern of short and long phases against the notes. [1]
   * changes nothing. Typed in time mode (↵, then tab: lengths).
   */
  gates: number[];
  /**
   * The accents: each note's velocity multiplied in turn (1 as it is, 1.4
   * louder, 0.6 softer), cycling at its own length like the lengths list, so
   * the emphasis moves round against the notes. A rest stays a rest; a note
   * stays between 1 and 127. [1] changes nothing. Velocity mode's second
   * layer (V there, or shift-V at home).
   */
  accents: number[];
  /**
   * Wildcards (core/wild.ts): entries of the pitches, velocities, channels
   * or accents picked afresh each time round. The list holds each one's
   * anchor; these ride beside it, lined up again when it changes.
   */
  wild: Partial<Record<WildKey, WildList>>;
  /** Percent of the note's velocity a figure plays at (a garden figure's loudest note) */
  figureVel: number;
  /** Percent of the note's velocity the notes the intervals add play at */
  intervalVel: number;

  lowestPossibleNote: number;
  highestPossibleNote: number;
  lowestSeedNote: number;
  highestSeedNote: number;
  timeRangeLow: number;
  timeRangeHi: number;
  legato: number;
  sustain: number | null;

  appliedScale: Scale | null;
  /** only on a view from sounding(): the notes as written */
  declare writtenNotes?: NoteArray;
  keyRoot: number;
  name: string;
  /** a colour for the garden ('' none): red orange yellow green blue violet */
  color: string;
  /** how bright the colour is, 1 full: it dims with each save of an unnamed descendant */
  colorLevel: number;
  /** null: 12-TET. Degree 0 of the tuning sits on tuningRoot, which follows the key */
  tuning: Tuning | null;
  tuningRoot: number;
  /**
   * How far a soft swap has turned each list from the slot it came in from:
   * [steps, the list's length then]. Kept through saves, so the next soft swap
   * carries on from where the pattern itself has got to, not from the loop's tick.
   */
  turned: Partial<Record<ListKey, [number, number]>> = {};

  stack: Bloom[];
  private nest: NoteArray | null = null;

  static maxChan = BloomDefaults.maxChan;
  static defaultChan = BloomDefaults.defaultChan;

  constructor(
    notes?: NoteArray | number,
    velocities?: number[] | number,
    timeIntervals?: number[] | number,
    chans?: number[] | number,
  ) {
    this.lowestPossibleNote = BloomDefaults.lowestPossibleNote;
    this.highestPossibleNote = BloomDefaults.highestPossibleNote;
    this.lowestSeedNote = BloomDefaults.lowestSeedNote;
    this.highestSeedNote = BloomDefaults.highestSeedNote;
    this.timeRangeLow = BloomDefaults.timeRangeLow;
    this.timeRangeHi = BloomDefaults.timeRangeHi;
    this.legato = BloomDefaults.legato;
    this.sustain = BloomDefaults.sustain;
    this.appliedScale = null;
    this.keyRoot = 0;
    this.name = '';
    this.color = '';
    this.colorLevel = 1;
    this.tuning = null;
    this.tuningRoot = 0;
    this.stack = [];

    const n = notes !== undefined ? notes : 60;
    const v = velocities !== undefined ? velocities : 60;
    const t = timeIntervals !== undefined ? timeIntervals : 0.25;
    const c = chans !== undefined ? chans : Bloom.defaultChan;

    this.notes = Array.isArray(n) ? (n as NoteArray) : [n as number];
    this.velocities = Array.isArray(v) ? (v as number[]) : [v as number];
    this.timeIntervals = Array.isArray(t) ? (t as number[]) : [t as number];
    // A scalar chan fills to the notes length so chans starts aligned with notes
    this.chans = Array.isArray(c) ? (c as number[]) : this.notes.map(() => c as number);
    this.intervals = [0];
    this.intervalsDiatonic = false;
    this.figures = [0];
    this.figureTime = 'divide';
    this.figureDurs = [0.25];
    this.gates = [1];
    this.accents = [1];
    this.wild = {};
    this.figureVel = 100;
    this.intervalVel = Math.round(ADDED_NOTE_VELOCITY * 100);
  }

  // ─── Copy / Import ─────────────────────────────────────────────────────────

  clone(): Bloom {
    const b = new Bloom();
    b.notes = JSON.parse(JSON.stringify(this.notes));
    b.velocities = [...this.velocities];
    b.timeIntervals = [...this.timeIntervals];
    b.chans = [...this.chans];
    b.intervals = JSON.parse(JSON.stringify(this.intervals));
    b.intervalsDiatonic = this.intervalsDiatonic;
    b.figures = JSON.parse(JSON.stringify(this.figures));
    b.figureTime = this.figureTime;
    b.figureDurs = [...this.figureDurs];
    b.gates = [...this.gates];
    b.accents = [...this.accents];
    b.wild = this.wildCopy();
    b.figureVel = this.figureVel;
    b.intervalVel = this.intervalVel;
    b.lowestPossibleNote = this.lowestPossibleNote;
    b.highestPossibleNote = this.highestPossibleNote;
    b.lowestSeedNote = this.lowestSeedNote;
    b.highestSeedNote = this.highestSeedNote;
    b.timeRangeLow = this.timeRangeLow;
    b.timeRangeHi = this.timeRangeHi;
    b.legato = this.legato;
    b.sustain = this.sustain;
    b.appliedScale = this.appliedScale
      ? { ...this.appliedScale, degrees: [...this.appliedScale.degrees] }
      : null;
    b.keyRoot = this.keyRoot;
    b.name = this.name;
    b.color = this.color;
    b.colorLevel = this.colorLevel;
    b.tuning = this.tuning ? JSON.parse(JSON.stringify(this.tuning)) as Tuning : null;
    b.tuningRoot = this.tuningRoot;
    b.turned = JSON.parse(JSON.stringify(this.turned));
    b.stack = this.stack.map(s => s.clone());
    b.nest = this.nest ? JSON.parse(JSON.stringify(this.nest)) : null;
    return b;
  }

  /** A copy without the push stack: what the garden, the undo history and a selection keep */
  snapshot(): Bloom {
    const b = this.clone();
    b.stack = [];
    return b;
  }

  /**
   * What's held over the bloom whatever is done to it: the palette freezes and
   * the fixed duration and grid. They belong to the session (or the voice), not
   * to the notes: clone() and import() leave them alone, so a bloom lifted from
   * the garden comes under the holds in force. Undo, a saved file and each of
   * two voices carry them with holds() and setHolds().
   */
  holds(): Holds {
    return JSON.parse(JSON.stringify({
      frozen: this.frozen, fixedDur: this.fixedDur, fixedDurMode: this.fixedDurMode, fixedGrid: this.fixedGrid,
    })) as Holds;
  }

  setHolds(h: Holds): this {
    const c = JSON.parse(JSON.stringify(h)) as Holds;
    this.frozen = { ...NO_FREEZES, ...c.frozen };
    this.fixedDur = c.fixedDur;
    this.fixedDurMode = c.fixedDurMode;
    this.fixedGrid = c.fixedGrid;
    return this;
  }

  import(bloom: Bloom): this {
    const b = bloom.clone();
    this.notes = b.notes;
    this.velocities = b.velocities;
    this.timeIntervals = b.timeIntervals;
    this.chans = b.chans;
    this.intervals = b.intervals;
    this.intervalsDiatonic = b.intervalsDiatonic;
    this.figures = b.figures;
    this.figureTime = b.figureTime;
    this.figureDurs = b.figureDurs;
    this.gates = b.gates?.length ? b.gates : [1];
    this.accents = b.accents?.length ? b.accents : [1];
    this.wild = b.wild ?? {};
    this.figureVel = b.figureVel;
    this.intervalVel = b.intervalVel;
    this.lowestPossibleNote = b.lowestPossibleNote;
    this.highestPossibleNote = b.highestPossibleNote;
    this.lowestSeedNote = b.lowestSeedNote;
    this.highestSeedNote = b.highestSeedNote;
    this.timeRangeLow = b.timeRangeLow;
    this.timeRangeHi = b.timeRangeHi;
    this.legato = b.legato;
    this.sustain = b.sustain;
    this.appliedScale = b.appliedScale;
    this.keyRoot = b.keyRoot;
    this.name = b.name;
    this.color = b.color;
    this.colorLevel = b.colorLevel;
    this.tuning = b.tuning;
    this.tuningRoot = b.tuningRoot;
    this.turned = b.turned;
    // don't copy stack
    return this;
  }

  // ─── Nest helpers ──────────────────────────────────────────────────────────

  private saveNest(): void {
    this.nest = JSON.parse(JSON.stringify(this.notes));
  }

  private restoreNest(): void {
    if (this.nest) {
      const flat = flatNotes(this.notes) as number[];
      this.notes = matchNesting(flat, this.nest);
      // velocities/chans stay at their original lengths — wrapAt handles cycling at playback
      this.nest = null;
    }
  }

  /** Change every pitch, chords kept as chords: `fn` sees the pitches flat, in order */
  private mapPitches(fn: (note: number, i: number) => number): void {
    this.saveNest();
    this.notes = (flatNotes(this.notes) as number[]).map(fn);
    this.restoreNest();
  }

  // ─── Seeding ───────────────────────────────────────────────────────────────

  seed(numNotes?: number, low?: number, hi?: number): this {
    const n = numNotes !== undefined ? numNotes : Math.round(exprand(4, 10));
    const lo = low ?? this.lowestSeedNote;
    const h = hi ?? this.highestSeedNote;
    this.notes = Array.from({ length: n }, () => Math.round(exprand(lo, h)));
    this.velocities = Array.from({ length: n }, () => Math.round(exprand(30, 110)))
      .sort((a, b) => b - a);
    this.timeIntervals = Array.from({ length: n }, () =>
      Math.round(exprand(this.timeRangeLow, this.timeRangeHi) * 100) / 100,
    );
    this.chans = Array.from({ length: n }, () => Bloom.defaultChan);
    this.appliedScale = null;
    this.enforceRange();
    return this;
  }

  random(numNotes = 0): this {
    return this.seed(numNotes || undefined);
  }

  newShape(): this {
    const n = this.notes.length;
    this.velocities = Array.from({ length: n }, () => Math.round(exprand(40, 100)))
      .sort((a, b) => b - a);
    this.timeIntervals = Array.from({ length: n }, () =>
      Math.round(exprand(this.timeRangeLow, this.timeRangeHi) * 100) / 100,
    );
    return this;
  }

  empty(): this {
    this.notes = [];
    this.velocities = [];
    this.timeIntervals = [];
    this.chans = [];
    return this;
  }

  // ─── Mutation ──────────────────────────────────────────────────────────────

  mutateNotes(probability = 0.3): this {
    this.mapPitches(note => {
      const r = Math.random();
      if (r <= probability / 2) return note - 1;
      if (r >= 1 - probability) return note + 1;
      return note;
    });
    this.enforceRange();
    return this;
  }

  /** Some notes move a step of the scale (an off-scale note is read as its nearest scale note first) */
  mutateNotesD(probability = 0.3): this {
    const s = this.scale;
    this.mapPitches(note => (coin(probability) ? stepInScale(note, s.degrees, coin(0.5) ? 1 : -1, s.pitchesPerOctave) : note));
    this.enforceRange();
    return this;
  }

  mutateTime(): this {
    const possibilities = [0.25, 0.5, 1, 1, 1, 1.5, 2];
    if (coin(0.5)) {
      this.timeIntervals = scramble(this.timeIntervals);
    } else {
      this.timeIntervals = this.timeIntervals.map(time => {
        const newTime = time * possibilities[Math.floor(Math.random() * possibilities.length)];
        return newTime > 0.05 ? newTime : time;
      });
    }
    return this;
  }

  // ─── Ordering ──────────────────────────────────────────────────────────────

  /** Scramble whole notes: each keeps its own time, velocity and channel */
  scramble(): this {
    return this.patternEvents('scramble');
  }

  shuffle(): this {
    return this.patternEvents('shuffle');
  }

  /**
   * Cut the notes into `chunks` runs of neighbours and put the runs in a new
   * order. Phrases survive where a scramble would lose them: a variation.
   * False when there's nothing to reorder.
   */
  scrambleChunks(chunks: number): boolean {
    const evs = this.events();
    if (evs.length < 2 || chunks < 2) return false;
    this.setEvents(scrambleChunksArr(evs, chunks));
    return true;
  }

  /** The same on one list alone; false when there's nothing to reorder */
  scrambleChunksList(k: ListKey, chunks: number): boolean {
    const arr = this.getList(k);
    if (arr.length < 2 || chunks < 2) return false;
    this.setList(k, scrambleChunksArr(arr, chunks));
    return true;
  }

  // ─── Rotation ──────────────────────────────────────────────────────────────

  /** Rotate whole notes */
  rotate(n = 1): this {
    return this.setEvents(rotateArr(this.events(), n));
  }

  rotateNotes(n = 1): this {
    this.notes = rotateArr(this.notes, n) as NoteArray;
    return this;
  }

  // ─── Dynamics ──────────────────────────────────────────────────────────────

  slower(multiplier = 1.2): this {
    return this.scaleTimes(multiplier);
  }

  faster(multiplier = 1.2): this {
    return this.scaleTimes(1 / multiplier);
  }

  /** Scale every time by f. A frozen rhythm palette scales with it, so the lock follows the tempo change. */
  scaleTimes(f: number): this {
    this.timeIntervals = this.timeIntervals.map(t => Math.max(MIN_TIME, roundTime(t * f)));
    if (this.frozen.time) this.frozen.time = this.frozen.time.map(t => roundTime(t * f));
    if (this.frozen.rhythm) this.frozen.rhythm.pulse = roundTime(this.frozen.rhythm.pulse * f);
    return this;
  }

  louder(multiplier = 1.2): this {
    this.velocities = this.velocities.map(v => Math.min(127, Math.round(multiplier * v)));
    return this;
  }

  softer(multiplier = 1.2): this {
    // rests (0) stay rests
    this.velocities = this.velocities.map(v => (v === 0 ? 0 : Math.min(v, Math.max(20, Math.round(v / multiplier)))));   // 20 is the floor, and a note already under it stays put
    return this;
  }

  crescendo(): this {
    this.velocities = [...this.velocities].sort((a, b) => a - b);
    return this;
  }

  decrescendo(): this {
    this.velocities = [...this.velocities].sort((a, b) => b - a);
    return this;
  }

  // ─── Expanding / Contracting ───────────────────────────────────────────────

  /** Add a note at the end (a random one when none is given). The lists in step with the notes grow with them, one of their own values; a phasing list isn't touched */
  addOne(noteOrList?: number | number[], vel?: number, time?: number): this {
    const n = this.notes.length;
    const grow = (arr: number[], v?: number) => { if (arr.length === n && n > 0) arr.push(v ?? pick(arr)); };
    let note: number, v = vel, t = time;
    if (noteOrList === undefined) note = Math.round(rrand(20, 100));
    else if (Array.isArray(noteOrList)) { [note, v, t] = noteOrList; }
    else note = noteOrList;
    this.notes.push(note);
    grow(this.velocities, v);
    grow(this.timeIntervals, t);
    grow(this.chans);
    // intervals and figures in step with the notes follow them too, as in insertEvents
    const growOwn = <T>(arr: T[]) => { if (arr.length === n && n > 0) arr.push(JSON.parse(JSON.stringify(arr[Math.floor(Math.random() * n)])) as T); };
    if (this.hasIntervals()) growOwn(this.intervals);
    if (this.hasFigures()) growOwn(this.figures);
    return this;
  }

  addOneInScale(): this {
    const scale = this.asScale();
    if (scale.degrees.length < 2) {
      this.addOne();
    } else {
      const newNote = Math.round(rrand(this.lowestPossibleNote, this.highestPossibleNote));
      this.addOne(nearestInScale(newNote, scale.degrees, scale.pitchesPerOctave));
    }
    return this;
  }

  dropLast(): this {
    this.remove(this.notes.length - 1);
    return this;
  }

  remove(index = 0): this {
    this.removeAt([index]);
    return this;
  }

  /**
   * Cut (or pad) one pass of the notes to `dur` beats. A list in step with the
   * notes is cut with them (as removeAt does); a list of another length is
   * phasing on purpose and carries on cycling as it was.
   */
  trimToDur(dur = 4): this {
    if (!Number.isFinite(dur) || dur <= 0) return this;   // an emptied number field: nothing to fit to
    const was = this.notes.length;
    const cutWithNotes = (n: number) => {
      const cut = <T>(arr: T[]): T[] => (arr.length === was && n < was ? arr.slice(0, n) : arr);
      this.velocities = cut(this.velocities);
      this.chans = cut(this.chans);
      this.intervals = cut(this.intervals);
      this.figures = cut(this.figures);
    };
    // Lists of other lengths (phasing): trim the notes so one pass fits
    if (this.timeIntervals.length !== this.notes.length
      || this.velocities.length !== this.notes.length || this.chans.length !== this.notes.length) {
      const n0 = this.notes.length;
      const times = this.notes.map((_, i) => wrapAt(this.timeIntervals, i));
      const pass = times.reduce((a, b) => a + b, 0);
      if (pass <= dur) {
        if (this.timeIntervals.length === n0) this.timeIntervals[n0 - 1] += dur - pass;
        else this.timeIntervals = [...times.slice(0, -1), times[n0 - 1] + dur - pass];
        return this;
      }
      let acc = 0, n = 0;
      while (acc < dur && n < n0) acc += times[n++];
      times.length = n;
      times[n - 1] = Math.max(MIN_TIME, times[n - 1] - (acc - dur));
      this.notes = this.notes.slice(0, n);
      // the time list now lines up with the notes, since its last value is this pass's own
      this.timeIntervals = times;
      cutWithNotes(n);
      return this;
    }
    const total = this.timeIntervals.reduce((a, b) => a + b, 0);
    if (dur <= total) {
      let acc = 0;
      let n = 0;
      while (acc < dur) {
        acc += this.timeIntervals[n];
        n++;
      }
      this.timeIntervals = this.timeIntervals.slice(0, n);
      const excess = this.timeIntervals.reduce((a, b) => a + b, 0) - dur;
      this.timeIntervals[n - 1] -= excess;
      this.notes = this.notes.slice(0, n);
      cutWithNotes(n);
    } else {
      this.timeIntervals[this.timeIntervals.length - 1] += dur - total;
    }
    return this;
  }

  /**
   * Time mode, cut: the time list alone to `dur` beats. Looped round as far as
   * it takes and cut there, the last duration shortened to land on it; the
   * list's length is what that takes, so it phases against the notes.
   */
  cutTimesTo(dur: number): this {
    const ts = this.timeIntervals;
    if (!Number.isFinite(dur) || dur <= 0 || !ts.length || ts.every(t => t <= 0)) return this;
    const out: number[] = [];
    let acc = 0;
    for (let i = 0; acc < dur - 1e-9 && out.length < 4096; i++) {
      const t = wrapAt(ts, i);
      out.push(t);
      acc += t;
    }
    out[out.length - 1] = Math.max(MIN_TIME, roundTime(out[out.length - 1] - (acc - dur)));
    this.timeIntervals = out;
    return this;
  }

  /**
   * Squeeze: every time scaled by one factor so the time list (`list`) or one
   * pass of the notes sums to `dur` beats. Proportions and lengths are kept;
   * a locked rhythm palette moves with it, basis and all, as on a tempo change.
   */
  squeezeTo(dur: number, list = false): this {
    if (!Number.isFinite(dur) || dur <= 0) return this;
    const sum = list ? this.timeIntervals.reduce((a, b) => a + b, 0) : this.passDur();
    return sum > 0 ? this.scaleTimes(dur / sum) : this;
  }

  /** Stretch one pass of the notes to `dur` beats. A time list of another length is first written out to the notes, since it's the pass that must fit. */
  scaleToDur(dur = 4): this {
    if (!Number.isFinite(dur) || dur <= 0) return this;
    if (this.timeIntervals.length === 0 || this.notes.length === 0) return this;
    const times = this.timeIntervals.length === this.notes.length
      ? this.timeIntervals : this.notes.map((_, i) => wrapAt(this.timeIntervals, i));
    this.timeIntervals = normalizeSum(times).map(t => Math.max(MIN_TIME, roundTime(t * dur)));
    return this;
  }

  drawCurves(newSize = 10): this {
    this.notes = resamp1(flatNotes(this.notes) as number[], newSize).map(n => Math.round(n));
    this.timeIntervals = resamp1(this.timeIntervals, newSize).map(t => Math.round(t * 1000) / 1000);
    this.velocities = resamp1(this.velocities, newSize).map(v => Math.round(v));
    this.chans = wrapExtend(this.chans, newSize);
    return this;
  }

  drawCurvesD(newSize = 10): this {
    const scale = this.scale;
    this.drawCurves(newSize);
    this.applyScale(scale);
    return this;
  }

  // ─── Thinning ──────────────────────────────────────────────────────────────

  /** Drop some notes (whole events, a chord as one), each giving its time to the note before it. Never thins to a single note. */
  thin(probability = 0.3): this {
    const evs = this.events();
    const kept: NoteEvent[] = [];
    evs.forEach(ev => {
      if (Math.random() > probability) kept.push(ev);
      else if (kept.length) kept[kept.length - 1] = { ...kept[kept.length - 1], time: roundTime(kept[kept.length - 1].time + ev.time) };
    });
    if (kept.length > 1 && kept.length < evs.length) this.setEvents(kept);
    return this;
  }

  /**
   * H: a few of the longest notes (at least half the longest, likelier the
   * longer they are) each give half their time to a new note after them, a
   * scale step or three away and at the level of the quietest note, so the
   * thickening lands in the gaps, behind, and the phrase stays. At most GESTURE.thickenMax per press; false when no
   * note is long enough to halve.
   */
  thicken(): boolean {
    const evs = this.events();
    if (!evs.length) return false;
    const longest = Math.max(...evs.map(e => e.time));
    const weights = evs.map(e => (e.vel > 0 && e.time >= longest / 2 && e.time / 2 >= MIN_TIME ? e.time * e.time : 0));   // rests stay rests
    if (weights.every(w => w === 0)) return false;
    const picked = new Set<number>();
    const want = Math.max(1, Math.min(GESTURE.thickenMax, Math.round(evs.length * GESTURE.divide)));
    while (picked.size < want && weights.some(w => w > 0)) {
      const i = weightedIndex(weights);
      picked.add(i);
      weights[i] = 0;
    }
    const s = this.scale;
    const quietest = Math.min(...evs.filter(e => e.vel > 0).map(e => e.vel));   // a rest isn't a level
    const out: NoteEvent[] = [];
    evs.forEach((e, i) => {
      if (!picked.has(i)) { out.push(e); return; }
      const half = roundTime(e.time / 2);
      const flat = Array.isArray(e.note) ? (e.note as number[])[(e.note as number[]).length - 1] : (e.note as number);
      const steps = pick([-3, -2, -1, 1, 2, 3]);
      const note = stepInScale(flat, s.degrees, steps, s.pitchesPerOctave);
      out.push({ ...e, time: roundTime(e.time - half) });
      out.push({ ...e, note, time: half, vel: quietest });
    });
    this.setEvents(out);
    this.enforceRange();
    return true;
  }

  gap(probability = 0.3): this {
    this.velocities = this.velocities.map(v => (coin(probability) ? 0 : v));
    return this;
  }

  unGap(): this {
    const nonZero = this.velocities.filter(v => v !== 0);
    if (nonZero.length === 0) return this;
    const avg = Math.round(nonZero.reduce((a, b) => a + b, 0) / nonZero.length);
    this.velocities = this.velocities.map(v => (v === 0 ? avg : v));
    return this;
  }

  /** A pitch (or chord) that comes round again is dropped: the first of each stays, with its time, vel and chan */
  removeDoubles(): this {
    const seen = new Set<string>();
    const kept = this.events().filter(ev => {
      const key = JSON.stringify(ev.note);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (kept.length && kept.length < this.notes.length) this.setEvents(kept);
    return this;
  }

  // ─── Patterning ────────────────────────────────────────────────────────────

  stutter(repetitions = 2): this {
    return this.setEvents(stutterArr(this.events(), repetitions));
  }

  sputter(probability = 0.3): this {
    return this.setEvents(sputterArr(this.events(), probability));
  }

  mirror(): this {
    return this.patternEvents('mirror');
  }

  pyramid(patternType = 1): this {
    return this.setEvents(pyramidArr(this.events(), patternType));
  }

  slide(windowLength = 3): this {
    return this.setEvents(slideArr(this.events(), windowLength));
  }

  braid(windowLength = 3): this {
    return this.slide(windowLength);
  }

  /** Snap times to a 1/grid grid. A duration never rounds down to 0 (that would stack notes on one instant): it gets one grid step. */
  quantize(grid = 4, margin = 0, strength = 1): this {
    const resolution = 1 / grid;
    this.timeIntervals = this.timeIntervals.map(t => {
      const q = softRound(t, resolution, margin, strength);
      return t > 0 && q <= 0 ? resolution : q;
    });
    return this;
  }

  // ─── Fusion / Fission ──────────────────────────────────────────────────────

  add(notesOrBloom: number[] | Bloom | number = 60, vels: number | number[] = 60, times: number | number[] = 0.25, chans: number | number[] = 0): this {
    if (notesOrBloom instanceof Bloom) {
      this.notes = [...this.notes, ...notesOrBloom.notes];
      this.velocities = [...this.velocities, ...notesOrBloom.velocities];
      this.timeIntervals = [...this.timeIntervals, ...notesOrBloom.timeIntervals];
      this.chans = [...this.chans, ...notesOrBloom.chans];
    } else {
      const n = Array.isArray(notesOrBloom) ? notesOrBloom : [notesOrBloom];
      const v = Array.isArray(vels) ? vels : [vels];
      const t = Array.isArray(times) ? times : [times];
      const c = Array.isArray(chans) ? chans : [chans];
      this.notes = [...this.notes, ...n];
      this.velocities = [...this.velocities, ...v];
      this.timeIntervals = [...this.timeIntervals, ...t];
      this.chans = [...this.chans, ...c];
    }
    return this;
  }

  concat(bloom: Bloom): Bloom {
    const b = this.clone();
    b.add(bloom);
    return b;
  }

  fromListOfBlooms(list: Array<Bloom | null>): this {
    const blooms = list.filter((b): b is Bloom => b instanceof Bloom);
    this.notes = blooms.flatMap(b => b.notes as NoteVal[]);
    this.timeIntervals = blooms.flatMap(b => b.timeIntervals);
    this.velocities = blooms.flatMap(b => b.velocities);
    this.chans = blooms.flatMap(b => b.chans);
    return this;
  }

  blend(bloom: Bloom): this {
    const mySize = this.notes.length;
    const theirSize = bloom.notes.length;
    const laceSize = Math.max(mySize, theirSize) * 2 - 1;

    const softerBloom = bloom.clone();
    softerBloom.softer();

    this.notes = lace([this.notes, softerBloom.notes], laceSize) as NoteArray;
    this.velocities = lace([this.velocities, softerBloom.velocities], this.notes.length);
    this.timeIntervals = lace([this.timeIntervals, softerBloom.timeIntervals], this.notes.length);
    this.chans = lace([this.chans, softerBloom.chans], this.notes.length);

    // Each new note sounds inside the time of the note before it: that note
    // keeps what's left, or the two halve it when the new one's time is as long
    const newTime: number[] = [];
    for (let i = 0; i < this.timeIntervals.length - 1; i += 2) {
      const orig = this.timeIntervals[i];
      const next = this.timeIntervals[i + 1] ?? 0;
      const inner = next < orig - MIN_TIME ? next : orig / 2;
      newTime.push(Math.max(MIN_TIME, roundTime(orig - inner)));
      newTime.push(Math.max(MIN_TIME, roundTime(inner)));
    }
    if (this.timeIntervals.length % 2 !== 0) newTime.push(this.timeIntervals[this.timeIntervals.length - 1]);
    this.timeIntervals = newTime;

    return this;
  }

  interlace(bloom: Bloom): this {
    const mySize = this.notes.length;
    const theirSize = bloom.notes.length;
    const laceSize = Math.max(mySize, theirSize) * 2 - 1;

    const softerBloom = bloom.clone();
    softerBloom.softer();
    softerBloom.softer();

    this.notes = lace([this.notes, softerBloom.notes], laceSize) as NoteArray;
    this.velocities = lace([this.velocities, softerBloom.velocities], this.notes.length);
    this.timeIntervals = lace([this.timeIntervals, softerBloom.timeIntervals], this.notes.length);
    this.chans = lace([this.chans, softerBloom.chans], this.notes.length);
    return this;
  }

  applyShape(bloom: Bloom): this {
    this.timeIntervals = [...bloom.timeIntervals];
    this.velocities = [...bloom.velocities];
    this.chans = [...bloom.chans];
    return this;
  }

  /** opt-↑: the slot's notes alone, every other list left as it is (a loop keeps each one's place) */
  liftNotes(bloom: Bloom): this {
    this.notes = JSON.parse(JSON.stringify(bloom.notes));
    return this;
  }

  cast(bloom: Bloom): this {
    const pcs = this.notes.map(n => {
      const flat = Array.isArray(n) ? (n as number[])[0] : n as number;
      return flat % 12;
    });
    this.notes = bloom.notes.map((note, i) => {
      const pc = pcs[i % pcs.length];
      const target = Array.isArray(note) ? (note as number[])[0] : note as number;
      const allOcts = Array.from({ length: 13 }, (_, j) => pc + 12 * j);
      return allOcts.reduce((best, oct) =>
        Math.abs(oct - target) < Math.abs(best - target) ? oct : best,
      );
    });
    this.timeIntervals = [...bloom.timeIntervals];
    this.velocities = [...bloom.velocities];
    return this;
  }

  curdle(probability = 0.2): Bloom[] {
    const groups = curdleArr(this.notes as NoteVal[], probability);
    return groups.map(groupNotes => {
      const startIdx = (this.notes as NoteVal[]).indexOf(groupNotes[0]);
      const b = new Bloom();
      b.empty();
      b.notes = groupNotes;
      b.velocities = groupNotes.map((_, i) =>
        wrapAt(this.velocities, startIdx + i),
      );
      b.timeIntervals = groupNotes.map((_, i) =>
        wrapAt(this.timeIntervals, startIdx + i),
      );
      b.chans = [0];
      return b;
    });
  }

  split(splitAt?: number): [Bloom, Bloom] {
    this.wrapToNotes();
    const at = splitAt ?? Math.floor(Math.random() * this.notes.length);
    const makeBloom = (ns: NoteVal[], vs: number[], ts: number[], cs: number[]) => {
      const b = new Bloom(ns, vs, ts, cs);
      return b;
    };
    return [
      makeBloom(this.notes.slice(0, at) as NoteVal[], this.velocities.slice(0, at), this.timeIntervals.slice(0, at), this.chans.slice(0, at)),
      makeBloom(this.notes.slice(at) as NoteVal[], this.velocities.slice(at), this.timeIntervals.slice(at), this.chans.slice(at)),
    ];
  }

  // ─── Pitch ─────────────────────────────────────────────────────────────────

  /** Every note by semitones; the scale and key go with them, so C major up one is Db major */
  transpose(semitones = 0): this {
    this.mapPitches(n => n + semitones);
    if (this.appliedScale) this.appliedScale = scaleTranspose(this.appliedScale, semitones);
    // a frozen scale moves with the notes, as a frozen rhythm follows a tempo change (scaleTimes)
    if (this.frozen.pitch) this.frozen.pitch = scaleTranspose(this.frozen.pitch, semitones);
    this.keyRoot = (((this.keyRoot + semitones) % 12) + 12) % 12;
    this.enforceRange();
    return this;
  }

  /** Every note by steps of the scale (an off-scale note from its nearest scale note); chords stay chords */
  dTranspose(steps = 0): this {
    const s = this.scale;
    this.mapPitches(n => stepInScale(n, s.degrees, steps, s.pitchesPerOctave));
    this.enforceRange();
    return this;
  }

  /**
   * A breeze: transpose only some of the notes (GESTURE.breeze of them, at
   * least one). `unit` is scale steps, semitones or octaves. Chord tones move
   * independently.
   */
  breeze(amount = 1, unit: 'step' | 'semitone' | 'octave' = 'step', share = GESTURE.breeze): this {
    const s = this.scale;
    this.saveNest();
    const flat = flatNotes(this.notes) as number[];
    const heat = this.breezeHeatFor('pitch', flat);
    const moving = someIndices(flat.length, share, heat);
    this.notes = flat.map((note, i) => {
      if (!moving.has(i)) return note;
      if (unit === 'step') return this.stepPitch(note, amount, s);
      return note + amount * (unit === 'octave' ? 12 : 1);
    });
    this.restoreNest();
    this.enforceRange();
    this.rememberBreeze('pitch', heat, moving, flatNotes(this.notes) as number[]);
    return this;
  }

  // Breeze memory, per list: how recently each position moved, and the list as
  // the breeze left it. The memory only holds while nothing else has changed
  // that list; any other edit starts the weighting afresh.
  private breezeMemo = new Map<string, { after: string; heat: number[] }>();

  private breezeHeatFor(key: string, values: unknown[]): number[] {
    const memo = this.breezeMemo.get(key);
    return memo && memo.after === JSON.stringify(values) && memo.heat.length === values.length
      ? memo.heat
      : values.map(() => 0);
  }

  /** How recently each position of a list was breezed (0 = not lately), for display. Keys: 'pitch' (flat notes), 'time', 'vel', 'chan'. */
  breezeHeat(key: 'pitch' | ListKey): number[] | null {
    const memo = this.breezeMemo.get(key);
    return memo ? this.breezeHeatFor(key, key === 'pitch' ? flatNotes(this.notes) as number[] : this.getList(key)) : null;
  }

  private rememberBreeze(key: string, heat: number[], moved: Set<number>, after: unknown[]): void {
    this.breezeMemo.set(key, {
      after: JSON.stringify(after),
      heat: heat.map((h, i) => h * GESTURE.breezeMemory + (moved.has(i) ? 1 : 0)),
    });
  }

  compass(lo = 60, hi = 90): this {
    if (hi - lo < 12) hi = lo + 12;
    this.saveNest();
    this.notes = (flatNotes(this.notes) as number[]).map(note => {
      if (note < lo) return justAbove(note, lo);
      if (note > hi) return justBelow(note, hi);
      return note;
    });
    this.restoreNest();
    return this;
  }

  /**
   * Shear: widen the range by octaves. About a third of the notes (the
   * breeze's share) each move an octave away from the middle, keeping their
   * pitch class; one that would leave the range moves an octave inward instead.
   */
  shear(share = GESTURE.breeze): this {
    this.saveNest();
    const flat = flatNotes(this.notes) as number[];
    const sorted = [...flat].sort((a, b) => a - b);
    const mid = (sorted[0] + sorted[sorted.length - 1]) / 2;
    const moving = someIndices(flat.length, share);
    this.notes = flat.map((note, i) => {
      if (!moving.has(i)) return note;
      const out = note > mid ? 12 : note < mid ? -12 : (coin(0.5) ? 12 : -12);
      const fits = (m: number) => m >= this.lowestPossibleNote && m <= this.highestPossibleNote;
      return fits(note + out) ? note + out : fits(note - out) ? note - out : note;
    });
    this.restoreNest();
    return this;
  }

  /**
   * The opposite of shear: some of the outer notes an octave inward, same pitch
   * class. Only a note more than a tritone from the middle of the range can go
   * (an octave in brings it nearer the middle rather than across it), so the
   * range narrows and nothing already central is thrown outward.
   */
  gather(share = GESTURE.breeze): this {
    this.saveNest();
    const flat = flatNotes(this.notes) as number[];
    const sorted = [...flat].sort((a, b) => a - b);
    const mid = (sorted[0] + sorted[sorted.length - 1]) / 2;
    const outer = flat.map((note, i) => (Math.abs(note - mid) > 6 ? i : -1)).filter(i => i >= 0);
    const picked = someIndices(outer.length, share);
    const moving = new Set([...picked].map(k => outer[k]));
    // the farthest note always comes in, so every press narrows the range
    const far = outer.reduce((f, i) => (Math.abs(flat[i] - mid) > Math.abs(flat[f] - mid) ? i : f), outer[0]);
    if (far !== undefined) moving.add(far);
    this.notes = flat.map((note, i) => (moving.has(i) ? note + (note > mid ? -12 : 12) : note));
    this.restoreNest();
    return this;
  }

  invert(n = 1): this {
    this.saveNest();
    this.notes = invertChord(flatNotes(this.notes) as number[], n);
    this.enforceRange();
    this.restoreNest();
    return this;
  }

  invertMean(): this {
    this.saveNest();
    this.notes = invertMeanArr(flatNotes(this.notes) as number[]);
    this.appliedScale = null;
    this.restoreNest();
    this.appliedScale = this.asScale();
    return this;
  }

  /**
   * Invert the chord of all the notes `i` times (lib/numbers invertChord) and
   * move the result so one note stays put: the highest (pivot), the lowest
   * (pivotBass) or the one at the loudest event (pivotLoudest). Chords stay chords.
   */
  private pivotOn(i: number, diffOf: (orig: number[], inverted: number[]) => number): this {
    const flat = flatNotes(this.notes) as number[];
    if (flat.length === 0) return this;
    let inverted = flat;
    for (let k = 0; k < Math.max(1, i); k++) inverted = invertChord(inverted);
    const diff = diffOf(flat, inverted);
    this.mapPitches((_, j) => inverted[j] - diff);
    this.enforceRange();
    this.appliedScale = this.asScale();
    return this;
  }

  pivot(i = 1): this {
    return this.pivotOn(i, (o, n) => Math.max(...n) - Math.max(...o));
  }

  pivotLoudest(i = 1): this {
    const j = this.loudestFlatIdx();
    return this.pivotOn(i, (o, n) => n[j] - o[j]);
  }

  /** Where the loudest event's first pitch sits among the pitches flat (the first such event on a tie) */
  private loudestFlatIdx(): number {
    if (this.velocities.length === 0 || this.notes.length === 0) return 0;
    const vel = this.notes.map((_, i) => wrapAt(this.velocities, i));
    const e = vel.indexOf(Math.max(...vel));
    let j = 0;
    for (let i = 0; i < e; i++) j += Array.isArray(this.notes[i]) ? (flatNotes([this.notes[i]]) as number[]).length : 1;
    return j;
  }

  // ─── Scale / Diatonicism ───────────────────────────────────────────────────

  /**
   * Where a tuning's root sits in this bloom: the key of its attached scale (k
   * and the scale keys attach one), as a key signature names it. A bloom with
   * no scale attached is twelve-note chromatic, and so is a scale that implies
   * no key (whole tone): both put the root on C.
   */
  keyTuningRoot(): number {
    const s = this.appliedScale;
    if (!s) return 0;
    return scaleKey(s) ?? 0;   // a raga's Sa, a centre chosen by hand, the key signature's or the named scale's root
  }

  /** Move the tuning's root to the bloom's key, unless it was chosen by hand */
  followTuningRoot(): this {
    if (this.tuning?.root !== undefined && this.tuning.root !== null) { this.tuningRoot = this.tuning.root; return this; }
    this.tuningRoot = this.keyTuningRoot();
    return this;
  }

  /**
   * Hear the bloom around another key centre: the scale (or the notes, with
   * none attached) named again on `pc`, every pitch where it is. The tuning's
   * root follows (followTuningRoot), so its 1/1 moves to the new centre.
   */
  centreOn(pc: number): this {
    this.appliedScale = centreScaleOn(this.scale.degrees, pc);
    return this;
  }

  /** The key centre one step up (1) or down (−1) the scale from where it is now */
  stepCentre(dir: 1 | -1): number {
    const degs = this.scale.degrees;
    const here = this.keyTuningRoot();
    const ordered = [...degs].sort((a, b) => ((a - here + 12) % 12) - ((b - here + 12) % 12));
    const at = ordered.indexOf(here);
    return at < 0 ? ordered[0] : ordered[(at + dir + ordered.length) % ordered.length];
  }

  get scale(): Scale {
    return this.appliedScale ?? this.asScale();
  }

  asScale(): Scale {
    if (!this.notes || this.notes.length === 0) return SCALES.chromatic;
    return notesToScale(flatNotes(this.notes) as number[]);
  }

  applyScale(input?: Scale | number[] | Bloom, root?: number | string): this {
    this.saveNest();
    let newScale: Scale;
    if (!input) {
      newScale = this._chooseScaleObj();
    } else if (input instanceof Bloom) {
      newScale = input.asScale();
    } else if (Array.isArray(input)) {
      newScale = { degrees: input, pitchesPerOctave: 12, name: '' };
    } else {
      newScale = input as Scale;
    }

    if (typeof root === 'string') root = spellToPC(root);
    if (root !== undefined) this.keyRoot = ((root % 12) + 12) % 12;

    const degrees = [...new Set(newScale.degrees.map(this.pcOf))].sort((a, b) => a - b);
    this.appliedScale = { ...newScale, degrees };
    if (degrees.length) this.notes = nearestInScaleUniqueArr(flatNotes(this.notes) as number[], degrees);
    this.restoreNest();
    return this;
  }

  /** Attach a scale written on C (a raga's Sa is its C) on this root: the bloom's key, unless given */
  applyScaleOn(scale: Scale, root = this.keyTuningRoot()): this {
    return this.applyScale(scaleTranspose(scale, root));
  }

  private _chooseScaleObj(): Scale {
    const candidates = mostSimilarTo(this.asScale().degrees);
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  chooseScale(): this {
    const scale = this._chooseScaleObj();
    this.applyScale(scale);
    return this;
  }

  slantScale(): this {
    const here = pcsKey(this.scale.degrees);
    if (_slantTrail[_slantTrail.length - 1] !== here) _slantTrail.push(here);
    const scale = pick(slantMatch(this.scale.degrees, new Set(_slantTrail)));
    this.applyScale(scale);
    _slantTrail.push(pcsKey(scale.degrees));
    while (_slantTrail.length > SLANT_TRAIL) _slantTrail.shift();
    return this;
  }

  /**
   * One step round the circle of fifths: one pitch class of the scale moves a
   * semitone, sharpward (dir 1) or flatward (-1), and the notes on it move
   * with it. "Sharpward" is measured on the circle of fifths around the
   * scale's own centre, so C major goes to G major (F → F#), and any scale
   * type drifts the same way. A move that keeps the scale's shape (a
   * transposition) is preferred, then one that makes a named scale, then one
   * that moves notes actually played. Returns e.g. "F → F#", or null.
   */
  fifthsward(dir: 1 | -1): string | null {
    const S = new Set(this.scale.degrees.map(this.pcOf));
    if (S.size === 0 || S.size >= 12) return null;
    const fifths = (pc: number) => (pc * 7) % 12;
    // the most compact arc of fifths holding the set, and its middle
    let start = 0, span = 12;
    for (let st = 0; st < 12; st++) {
      const w = Math.max(...[...S].map(pc => (fifths(pc) - st + 12) % 12));
      if (w < span) { span = w; start = st; }
    }
    const centre = start + span / 2;
    const off = (pc: number) => { let d = (fifths(pc) - centre) % 12; if (d < -6) d += 12; if (d >= 6) d -= 12; return d; };

    const flat = flatNotes(this.notes) as number[];
    const used = new Set(flat.map(this.pcOf));
    const shape = (set: number[]) => {
      const sorted = [...set].sort((a, b) => a - b);
      return sorted.map((d, i) => (sorted[(i + 1) % sorted.length] - d + 12) % 12).join(',');
    };
    const rotations = (str: string) => { const a = str.split(','); return a.map((_, i) => [...a.slice(i), ...a.slice(0, i)].join(',')); };
    const myShapes = new Set(rotations(shape([...S])));

    const moves: { from: number; to: number; step: number; score: number }[] = [];
    for (const from of S) {
      for (const step of [1, -1]) {
        const to = (from + step + 12) % 12;
        if (S.has(to) || Math.sign(off(to) - off(from)) !== dir) continue;
        const next = [...S].filter(pc => pc !== from).concat(to);
        const score = (myShapes.has(shape(next)) ? 4 : nameScaleDegrees(next) ? 2 : 0) + (used.has(from) ? 1 : 0);
        moves.push({ from, to, step, score });
      }
    }
    if (_stepDir !== dir) { _stepTrail.length = 0; _stepDir = dir; }
    const here = pcsKey([...S]);
    if (_stepTrail[_stepTrail.length - 1] !== here) _stepTrail.push(here);
    const keyOf = (mv: { from: number; to: number }) => pcsKey([...S].filter(pc => pc !== mv.from).concat(mv.to));
    const ahead = moves.filter(mv => !_stepTrail.includes(keyOf(mv)));
    if (ahead.length) moves.splice(0, moves.length, ...ahead);
    if (!moves.length) return null;
    const best = Math.max(...moves.map(m => m.score));
    const mv = pick(moves.filter(m => m.score === best));

    this.saveNest();
    this.notes = flat.map(m => (this.pcOf(m) === mv.from ? m + mv.step : m));
    this.restoreNest();
    this.enforceRange();
    this.setScalePcs([...S].filter(pc => pc !== mv.from).concat(mv.to));
    _stepTrail.push(keyOf(mv));
    while (_stepTrail.length > SLANT_TRAIL) _stepTrail.shift();
    return `${spell(mv.from)} → ${spell(mv.to)}`;
  }

  /** The scale loses one of its notes (never the last); notes on it move to the nearest left */
  reduceScale(): this {
    const degrees = [...this.scale.degrees];
    if (degrees.length < 2) return this;
    degrees.splice(Math.floor(Math.random() * degrees.length), 1);
    const newName = this.appliedScale ? `Reduced ${this.appliedScale.name}` : 'Reduced';
    this.applyScale({ degrees, pitchesPerOctave: 12, name: newName });
    return this;
  }

  // ─── Chords ────────────────────────────────────────────────────────────────

  chordsRandShorten(probability = 1 / 3): this {
    this.flattenChords();
    const groups = curdleArr(this.notes as NoteVal[], probability);
    this.notes = groups.map(g => (g.length === 1 ? g[0] : g)) as NoteArray;
    return this;
  }

  flattenChords(): this {
    this.notes = flatNotes(this.notes) as NoteArray;
    return this;
  }

  // ─── Channels ──────────────────────────────────────────────────────────────

  addChan(): this {
    this.chans.push(Math.floor(Math.random() * (Bloom.maxChan + 1)));
    return this;
  }

  recycleChan(): this {
    this.chans.push(this.chans[Math.floor(Math.random() * this.chans.length)]);
    return this;
  }

  dropChan(): this {
    if (this.chans.length > 1) this.chans.pop();
    return this;
  }

  cycleChans(): this {
    this.chans = this.chans.map(ch => ((ch + 1 + Bloom.maxChan + 1) % (Bloom.maxChan + 1)));
    return this;
  }

  sortChans(): this {
    this.chans = [...this.chans].sort((a, b) => a - b);
    return this;
  }

  /** Replace one randomly-chosen channel slot with a new random channel value */
  oneRandChan(): this {
    const i = Math.floor(Math.random() * this.chans.length);
    this.chans[i] = Math.floor(Math.random() * (Bloom.maxChan + 1));
    return this;
  }

  // ─── Channel-mode transformations ──────────────────────────────────────────
  // Mirrors of the note/time/velocity vocabulary, retargeted at the chans array.
  // "Palette" = the set of distinct channels in use. Palette-bound ops are the
  // diatonic analog (stay within current instruments); full-range ops are the
  // chromatic analog (can introduce new instruments).

  /** Distinct channels currently in use, sorted ascending */
  chanPalette(): number[] {
    return [...new Set(this.chans)].sort((a, b) => a - b);
  }

  /** Most common channel (ties broken by lower channel number) */
  modalChan(): number {
    const counts = new Map<number, number>();
    this.chans.forEach(c => counts.set(c, (counts.get(c) ?? 0) + 1));
    let best = this.chans[0] ?? Bloom.defaultChan;
    counts.forEach((n, c) => {
      const bestN = counts.get(best) ?? 0;
      if (n > bestN || (n === bestN && c < best)) best = c;
    });
    return best;
  }

  private wrapChanVal(c: number): number {
    const mod = Bloom.maxChan + 1;
    return ((c % mod) + mod) % mod;
  }

  /** Mutate chans within the palette — timbral reshuffle, no new instruments */
  mutateChansD(probability = 0.35): this {
    const pal = this.chanPalette();
    if (pal.length < 2) return this;
    this.chans = this.chans.map(c => {
      if (!coin(probability)) return c;
      const others = pal.filter(p => p !== c);
      return others[Math.floor(Math.random() * others.length)];
    });
    return this;
  }

  /** Mutate chans across the full range — can introduce new instruments */
  mutateChans(probability = 0.35): this {
    this.chans = this.chans.map(c =>
      coin(probability) ? Math.floor(Math.random() * (Bloom.maxChan + 1)) : c,
    );
    return this;
  }

  /** Merge the rarest channel into the next-rarest — fewer distinct instruments */
  thinChanPalette(): this {
    const pal = this.chanPalette();
    if (pal.length < 2) return this;
    const counts = new Map<number, number>();
    this.chans.forEach(c => counts.set(c, (counts.get(c) ?? 0) + 1));
    const byRarity = [...pal].sort((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0));
    const [rarest, target] = [byRarity[0], byRarity[1]];
    this.chans = this.chans.map(c => (c === rarest ? target : c));
    return this;
  }

  /** Move roughly half the modal channel's slots onto an unused channel */
  thickenChanPalette(): this {
    const inUse = new Set(this.chans);
    const unused: number[] = [];
    for (let c = 0; c <= Bloom.maxChan; c++) if (!inUse.has(c)) unused.push(c);
    if (unused.length === 0) return this;
    const target = unused[Math.floor(Math.random() * unused.length)];
    const modal = this.modalChan();
    const idxs = this.chans.map((c, i) => (c === modal ? i : -1)).filter(i => i >= 0);
    scramble(idxs).slice(0, Math.ceil(idxs.length / 2)).forEach(i => { this.chans[i] = target; });
    return this;
  }

  /** Each chan steps one toward the modal channel — the "softer" of orchestration */
  convergeChans(): this {
    const m = this.modalChan();
    this.chans = this.chans.map(c => (c === m ? c : c + Math.sign(m - c)));
    return this;
  }

  /** Each chan steps one away from the modal channel (clamped to range) */
  divergeChans(): this {
    const m = this.modalChan();
    this.chans = this.chans.map(c => {
      const dir = c === m ? (coin(0.5) ? 1 : -1) : Math.sign(c - m);
      return Math.max(0, Math.min(Bloom.maxChan, c + dir));
    });
    return this;
  }

  /** All chans → the modal channel — reset to tutti */
  unifyChans(): this {
    const m = this.modalChan();
    this.chans = this.chans.map(() => m);
    return this;
  }

  /** Shift every chan by n, wrapping — move the texture to adjacent instruments */
  shiftChans(n = 1): this {
    this.chans = this.chans.map(c => this.wrapChanVal(c + n));
    return this;
  }

  /** Invert chans within the range: c → maxChan − c */
  invertChans(): this {
    this.chans = this.chans.map(c => Bloom.maxChan - c);
    return this;
  }

  /** Reflect chans around the modal channel (clamped to range) */
  invertChansModal(): this {
    const m = this.modalChan();
    this.chans = this.chans.map(c => Math.max(0, Math.min(Bloom.maxChan, 2 * m - c)));
    return this;
  }

  /** Redraw chans as a smooth curve through the full channel range */
  curveChans(): this {
    const n = this.chans.length;
    if (n === 0) return this;
    const ctrl = Array.from(
      { length: 3 + Math.floor(Math.random() * 3) },
      () => Math.floor(Math.random() * (Bloom.maxChan + 1)),
    );
    this.chans = resamp1(ctrl, n).map(c =>
      Math.max(0, Math.min(Bloom.maxChan, Math.round(c))),
    );
    return this;
  }

  /** Cluster the palette down to at most maxDistinct channels by merging nearest pairs */
  quantizeChanPalette(maxDistinct = 4): this {
    let pal = this.chanPalette();
    while (pal.length > maxDistinct) {
      const counts = new Map<number, number>();
      this.chans.forEach(c => counts.set(c, (counts.get(c) ?? 0) + 1));
      // find the adjacent pair with the smallest gap; merge the rarer into the commoner
      let bestI = 0;
      for (let i = 1; i < pal.length - 1; i++) {
        if (pal[i + 1] - pal[i] < pal[bestI + 1] - pal[bestI]) bestI = i;
      }
      const [a, b] = [pal[bestI], pal[bestI + 1]];
      const drop = (counts.get(a) ?? 0) <= (counts.get(b) ?? 0) ? a : b;
      const keep = drop === a ? b : a;
      this.chans = this.chans.map(c => (c === drop ? keep : c));
      pal = this.chanPalette();
    }
    return this;
  }

  /** Fresh random channel array, one per note — the chan analog of a new seed */
  newChans(): this {
    this.chans = Array.from({ length: this.chans.length || this.notes.length }, () => Math.floor(Math.random() * (Bloom.maxChan + 1)));
    return this;
  }

  /** A fresh channel list drawn from the channels in use, as n in scale draws new pitches from the scale */
  renewChansInUse(): this {
    const pal = this.chanPalette();
    if (pal.length === 0) return this.newChans();
    this.chans = Array.from({ length: this.chans.length || this.notes.length }, () => pick(pal));
    return this;
  }

  /** Move every chan to the next/previous channel in the palette — the diatonic shift */
  dShiftChans(n = 1): this {
    const pal = this.chanPalette();
    if (pal.length < 2) return this;
    const len = pal.length;
    this.chans = this.chans.map(c => pal[(((pal.indexOf(c) + n) % len) + len) % len]);
    return this;
  }

  // Channel-only patterns, lacing and copying are the shared list operations:
  // patternList('chan', …), laceList('chan', …), copyList('chan', …)

  // ─── Events ────────────────────────────────────────────────────────────────
  // A note with its velocity, time, channel and intervals step. Whole-note
  // operations reorder events, so each note keeps its own rhythm, dynamic and
  // instrument. Lists of other lengths are first wrapped to the notes' length
  // (what one play-through sounds like), which bakes in any phasing.

  events(): NoteEvent[] {
    const at = <T>(arr: T[], i: number, fallback: T): T => (arr.length ? wrapAt(arr, i) : fallback);
    return this.notes.map((note, i) => ({
      note,
      vel: at(this.velocities, i, 60),
      time: at(this.timeIntervals, i, 0.25),
      chan: at(this.chans, i, Bloom.defaultChan),
      iv: at(this.intervals, i, 0 as IntervalVal),
      fig: at(this.figures, i, 0 as Figure),
    }));
  }

  /**
   * Write the events back. A list in step with the notes (as long as they
   * were) follows them: reordered, grown or cut with them. A list of another
   * length is phasing on purpose and isn't touched, so the drift stays until Z
   * fits it. An empty velocity, time or channel list takes the events' values.
   */
  setEvents(evs: NoteEvent[]): this {
    if (evs.length === 0) return this;
    const n0 = this.notes.length;
    const inStep = (arr: unknown[]) => arr.length === n0 || arr.length === 0;
    const carryIntervals = this.hasIntervals() && this.intervals.length === n0;   // an untouched [0] stays as it is
    const carryFigures = this.hasFigures() && this.figures.length === n0;
    this.notes = evs.map(e => JSON.parse(JSON.stringify(e.note)) as NoteVal);
    if (inStep(this.velocities)) this.velocities = evs.map(e => e.vel);
    if (inStep(this.timeIntervals)) this.timeIntervals = evs.map(e => e.time);
    if (inStep(this.chans)) this.chans = evs.map(e => e.chan);
    if (carryIntervals) this.intervals = evs.map(e => JSON.parse(JSON.stringify(e.iv)) as IntervalVal);
    if (carryFigures) this.figures = evs.map(e => JSON.parse(JSON.stringify(e.fig ?? 0)) as Figure);
    return this;
  }

  /** Delete these events (notes, and the lists in step with them); at least one note stays. Returns how many went. */
  removeAt(indices: number[]): number {
    const n = this.notes.length;
    const gone = new Set(indices.filter(i => i >= 0 && i < n));
    if (gone.size >= n) { for (const i of [...gone].sort((a, b) => a - b).slice(0, 1)) gone.delete(i); }
    if (!gone.size) return 0;
    const keep = <T>(arr: T[]): T[] => (arr.length === n ? arr.filter((_, i) => !gone.has(i)) : arr);
    this.notes = keep(this.notes) as NoteArray;
    this.velocities = keep(this.velocities);
    this.timeIntervals = keep(this.timeIntervals);
    this.chans = keep(this.chans);
    this.intervals = keep(this.intervals);
    this.figures = keep(this.figures);
    return gone.size;
  }

  /** Put these events in after position `after` (-1: at the start); the lists in step with the notes grow with them */
  insertEvents(after: number, evs: NoteEvent[]): this {
    if (!evs.length) return this;
    const n = this.notes.length;
    const at = Math.max(0, Math.min(n, after + 1));
    const grow = <T>(arr: T[], of: (e: NoteEvent) => T, when = arr.length === n && n > 0): T[] =>
      (when ? [...arr.slice(0, at), ...evs.map(e => JSON.parse(JSON.stringify(of(e))) as T), ...arr.slice(at)] : arr);
    this.velocities = grow(this.velocities, e => e.vel);
    this.timeIntervals = grow(this.timeIntervals, e => e.time);
    this.chans = grow(this.chans, e => e.chan);
    this.intervals = grow(this.intervals, e => e.iv, this.hasIntervals() && this.intervals.length === n);
    this.figures = grow(this.figures, e => e.fig ?? (0 as Figure), this.hasFigures() && this.figures.length === n);
    this.notes = grow(this.notes as NoteVal[], e => e.note, true) as NoteArray;
    return this;
  }

  /** Reorder or repeat whole notes with one of the shared patterns */
  patternEvents(op: PatternOp): this {
    return this.setEvents(PATTERNS[op](this.events()));
  }

  // ─── Lists ─────────────────────────────────────────────────────────────────
  // Any one list, the others left where they are. A list that changes length
  // phases against the notes at playback.

  getList(k: ListKey): unknown[] {
    switch (k) {
      case 'notes': return this.notes;
      case 'time': return this.timeIntervals;
      case 'vel': return this.velocities;
      case 'chan': return this.chans;
      case 'iv': return this.intervals;
      case 'fig': return this.figures;
      case 'gate': return this.gates;
      case 'accent': return this.accents;
    }
  }

  setList(k: ListKey, arr: unknown[]): void {
    switch (k) {
      case 'notes': this.notes = arr as NoteArray; break;
      case 'time': this.timeIntervals = arr as number[]; break;
      case 'vel': this.velocities = arr as number[]; break;
      case 'chan': this.chans = arr as number[]; break;
      case 'iv': this.intervals = arr as IntervalVal[]; break;
      case 'fig': this.figures = arr as Figure[]; break;
      case 'gate': this.gates = arr.length ? arr as number[] : [1]; break;
      case 'accent': this.accents = arr.length ? arr as number[] : [1]; break;
    }
  }

  patternList(k: ListKey, op: PatternOp): this {
    const arr = this.getList(k);
    if (arr.length > 0) this.setList(k, PATTERNS[op](arr));
    return this;
  }

  /** Whole notes written out by a pattern (lib/patterns: `123 +1`, `1 0,+1`); what's wrong, or null */
  bakeEvents(spec: string, rng: () => number = Math.random): string | null {
    const r = bakePattern(this.events(), spec, rng);
    if (typeof r === 'string') return r;
    this.setEvents(r.values);
    return null;
  }

  /** One list written out by a pattern, the others left where they are; what's wrong, or null */
  bakeList(k: ListKey, spec: string, rng: () => number = Math.random): string | null {
    const r = bakePattern(this.getList(k), spec, rng);
    if (typeof r === 'string') return r;
    this.setList(k, r.values.map(v => JSON.parse(JSON.stringify(v))));
    return null;
  }

  /** Interlace one list with the same list of another bloom */
  laceList(k: ListKey, other: Bloom): this {
    const a = this.getList(k);
    const b = JSON.parse(JSON.stringify(other.getList(k))) as unknown[];
    if (a.length && b.length) this.setList(k, lace([a, b], Math.max(a.length, b.length) * 2 - 1));
    return this;
  }

  /** Copy one list from another bloom */
  copyList(k: ListKey, other: Bloom): this {
    const b = other.getList(k);
    if (b.length) this.setList(k, JSON.parse(JSON.stringify(b)));
    return this;
  }

  /** Sort pitches low to high (or high to low), leaving the rhythm where it is */
  sortNotes(descending = false): this {
    const key = (n: NoteVal): number => (Array.isArray(n) ? Math.min(...(flatNotes(n as NoteArray) as number[])) : n as number);
    this.notes = [...this.notes].sort((a, b) => (descending ? key(b) - key(a) : key(a) - key(b)));
    return this;
  }

  /**
   * The distinct values a list uses, sorted: the bloom's own vocabulary of
   * durations, dynamic levels or instruments. A rest (velocity 0) isn't a level.
   */
  paletteOf(k: 'time' | 'vel' | 'chan'): number[] {
    const src = k === 'time' ? this.timeIntervals.map(roundTime)
      : k === 'vel' ? this.velocities.filter(v => v > 0)
      : this.chans;
    return [...new Set(src)].sort((a, b) => a - b);
  }

  /** Move a time k steps along the palette; past either end it keeps halving or doubling */
  private stepTime(t: number, k: number, pal: number[]): number {
    if (pal.length === 0) return t;
    const j = nearestByRatio(pal, t) + k;
    if (j < 0) return roundTime(pal[0] / 2 ** -j);
    if (j >= pal.length) return roundTime(pal[pal.length - 1] * 2 ** (j - pal.length + 1));
    return pal[j];
  }

  /** Move a velocity k levels along the palette; past either end it moves 8 at a time */
  private stepVel(v: number, k: number, pal: number[]): number {
    if (pal.length === 0) return v;
    const j = nearestLinear(pal, v) + k;
    if (j < 0) return pal[0] + 8 * j;
    if (j >= pal.length) return pal[pal.length - 1] + 8 * (j - pal.length + 1);
    return pal[j];
  }

  /**
   * Apply a shared verb to one list. `amount` is the quantize setting: the grid
   * for time, the most distinct levels for velocity and channels. Returns false
   * when the verb has no meaning for that list.
   */
  shapeList(k: ListKey, verb: ListVerb, amount = 4): boolean {
    const done = this.shapeListBy(k, verb, amount);
    // a fresh list is a fresh list: its wildcards go (any other verb, they ride their places)
    if (done && (verb === 'renew' || verb === 'renewWild') && (WILD_KEYS as string[]).includes(k)) this.setWild(k as WildKey, null);
    return done;
  }

  private shapeListBy(k: ListKey, verb: ListVerb, amount: number): boolean {
    if (k === 'fig') return this.shapeFigures(verb);
    if (k === 'gate' || k === 'accent') return this.shapeLayer(k, verb);
    if (verb === 'tiltDown' || verb === 'tiltUp') return this.tiltList(k, verb === 'tiltUp' ? 1 : -1);
    if (k === 'notes') return this.shapePitch(verb, amount);
    // only pitch has a key to leave; elsewhere N is n
    // intervals: n keeps where, N doesn't; channels: n draws on the ones in use, N on any
    if (verb === 'renewWild' && k !== 'iv' && k !== 'chan') verb = 'renew';
    if (k === 'time') return this.shapeTimes(verb, amount);
    if (k === 'vel') return this.shapeVels(verb, amount);
    if (k === 'iv') return this.shapeIntervals(verb, amount);
    return this.shapeChans(verb, amount);
  }

  /**
   * The verbs on a second layer (the lengths, the accents): ratios, worked
   * out on their logarithms, so louder and softer, longer and shorter are
   * alike, and 1 (as it is) is the middle. False when the verb has no meaning here.
   */
  private shapeLayer(k: LayerKey, verb: ListVerb): boolean {
    const [lo, hi] = LAYER_RANGE[k];
    const fit = (x: number) => ratio2(Math.max(lo, Math.min(hi, x)));
    const list = this.getList(k) as number[];
    const pal = [...new Set(list)].sort((a, b) => a - b);
    const pick = (xs: number[]) => xs[Math.floor(Math.random() * xs.length)];
    const each = (f: (x: number) => number) => { this.setList(k, list.map(x => fit(f(x)))); return true; };
    const one = (v: number) => { const l = [...list]; l[Math.floor(Math.random() * l.length)] = fit(v); this.setList(k, l); return true; };
    const step = (x: number, by: number) => {
      const j = pal.indexOf(x) + by;
      return j < 0 ? pal[0] / 1.25 ** -j : j >= pal.length ? pal[pal.length - 1] * 1.25 ** (j - pal.length + 1) : pal[j];
    };
    const commonest = () => {
      const n = new Map<number, number>();
      list.forEach(x => n.set(x, (n.get(x) ?? 0) + 1));
      return [...n].sort((a, b) => b[1] - a[1])[0][0];
    };
    const mean = Math.exp(list.reduce((s, x) => s + Math.log(x), 0) / list.length);
    switch (verb) {
      case 'nudgeDown': return each(x => x / 1.1);
      case 'nudgeUp': return each(x => x * 1.1);
      case 'octaveDown': return each(x => x / 1.5);
      case 'octaveUp': return each(x => x * 1.5);
      case 'stepDown': return each(x => step(x, -1));
      case 'stepUp': return each(x => step(x, 1));
      case 'converge': return each(x => x ** 0.7);   // towards 1
      case 'diverge': return each(x => x ** 1.4);
      case 'invert': return each(x => 1 / x);
      case 'invertMid': return each(x => (mean * mean) / x);
      case 'unify': { const c = commonest(); return each(() => c); }
      case 'sortUp': this.setList(k, [...list].sort((a, b) => a - b)); return true;
      case 'sortDown': this.setList(k, [...list].sort((a, b) => b - a)); return true;
      case 'dropLast': if (list.length < 2) return false; this.setList(k, list.slice(0, -1)); return true;
      case 'addFromPalette': this.setList(k, [...list, pick(pal)]); return true;
      case 'addRandom': this.setList(k, [...list, fit(pick(LAYER_CHOICES[k]))]); return true;
      case 'mutate': return one(pick(pal));
      case 'mutateWild': return one(pick(LAYER_CHOICES[k]));
      case 'renew': case 'renewWild': return each(() => pick(LAYER_CHOICES[k]));
      default: return false;
    }
  }

  /**
   * Write the accents into the velocities (and the accents go back to 1): the
   * velocities played out until the two lists come out even. False when the
   * accents change nothing.
   */
  bakeAccents(): boolean {
    if (this.accents.every(a => a === 1)) return false;
    const n = this.velocities.length, m = this.accents.length;
    const length = Math.min((n * m) / gcd(n, m), bakeCap(n));
    this.velocities = Array.from({ length }, (_, i) => accented(wrapAt(this.velocities, i), wrapAt(this.accents, i)));
    this.accents = [1];
    return true;
  }

  // Pitch verbs count in scale steps, so the scale is pitch's palette. Chords
  // keep their shape: every tone moves, and the nesting is restored after.
  // Tilt builds up: each press makes the slope one step steeper (or shallower),
  // always measured from the list as it was before the first press, so
  // b b b gives the same line as one tilt three steps steep. Any other change
  // to the list starts afresh.
  private tiltMemo = new Map<ListKey, { base: string; after: string; slope: number }>();

  private tiltList(k: ListKey, dir: 1 | -1): boolean {
    const now = JSON.stringify(this.getList(k));
    const memo = this.tiltMemo.get(k);
    const going = memo && memo.after === now;
    const base = going ? memo.base : now;
    const slope = (going ? memo.slope : 0) + dir;
    this.setList(k, JSON.parse(base) as unknown[]);
    if (slope !== 0) this.shapeList(k, 'tilt', slope);
    this.tiltMemo.set(k, { base, after: JSON.stringify(this.getList(k)), slope });
    return true;
  }

  private shapePitch(verb: ListVerb, amount = 0): boolean {
    const flat = flatNotes(this.notes) as number[];
    const n = flat.length;
    if (n === 0) return true;
    const scale = this.appliedScale ?? this.asScale();
    const toDeg = (m: number) => keyToDegree(m, scale.degrees, scale.pitchesPerOctave);
    const toKey = (d: number) => degreeToKey(Math.round(d), scale.degrees, scale.pitchesPerOctave);   // whole degrees only
    const degs = flat.map(toDeg);
    const sorted = [...degs].sort((a, b) => a - b);
    const centre = sorted[Math.floor((n - 1) / 2)];
    // map flat pitches by degree, keeping chords
    const setDegs = (fn: (d: number, i: number) => number) => {
      this.saveNest();
      this.notes = degs.map((d, i) => toKey(fn(d, i)));
      this.restoreNest();
      this.enforceRange();
    };

    switch (verb) {
      case 'mutate': this.mutateNotesD(); break;
      case 'mutateWild': this.mutateNotes(); break;
      case 'nudgeDown': this.transpose(-1); break;
      case 'nudgeUp': this.transpose(1); break;
      case 'octaveDown': this.transpose(-12); break;
      case 'octaveUp': this.transpose(12); break;
      case 'stepDown': this.dTranspose(-1); break;
      case 'stepUp': this.dTranspose(1); break;
      case 'breezeDown': this.breeze(-1); break;
      case 'breezeUp': this.breeze(1); break;
      // one scale step toward / away from the middle pitch: narrower or wider range
      case 'converge': setDegs(d => (d === centre ? d : d + Math.sign(centre - d))); break;
      case 'diverge': setDegs(d => (d !== centre ? d + Math.sign(d - centre) : coin(0.25) ? d + (coin(0.5) ? 1 : -1) : d)); break;
      case 'unify': setDegs(() => modeOf(degs)); break;
      // highest ↔ lowest, mirrored in scale steps within the range
      case 'invert': setDegs(d => sorted[0] + sorted[n - 1] - d); break;
      case 'invertMid': this.invertMean(); break;
      // a tilt: up to three scale steps up or down by the end
      // the last note `amount` scale steps up (or down), the first where it was
      case 'tilt': setDegs((d, i) => d + Math.round((i / Math.max(1, n - 1)) * amount)); break;
      case 'curve': {
        const ctrl = Array.from({ length: 3 + Math.floor(Math.random() * 3) }, () => rrand(-3, 3));
        const offs = resamp1(ctrl, n);
        setDegs((d, i) => d + Math.round(offs[i]));
        break;
      }
      case 'sortUp': this.sortNotes(); break;
      case 'sortDown': this.sortNotes(true); break;
      case 'fewer': this.fewerPitchClasses(); break;
      case 'more': this.morePitchClasses(); break;
      case 'quantize': this.applyScale(scale); break;
      case 'renew': setDegs(() => toDeg(Math.round(rrand(this.lowestSeedNote, this.highestSeedNote)))); break;
      // all twelve: the new pitches leave the scale behind, as a new bloom does
      case 'renewWild':
        this.saveNest();
        this.notes = flat.map(() => Math.round(rrand(this.lowestSeedNote, this.highestSeedNote)));
        this.restoreNest();
        this.appliedScale = null;
        this.enforceRange();
        break;
      case 'dropLast': if (this.notes.length > 1) this.notes = this.notes.slice(0, -1); break;
      // as at home: a adds a note in the scale (pitch's palette), A any note
      case 'addFromPalette': this.notes = [...this.notes, toKey(rrand(Math.min(...degs) - 2, Math.max(...degs) + 2))]; break;
      case 'addRandom': {
        const flat = flatNotes(this.notes) as number[];
        this.notes = [...this.notes, Math.round(rrand(Math.min(...flat) - 2, Math.max(...flat) + 2))];
        break;
      }
      default: return false;
    }
    return true;
  }

  // ─── Pitch classes ──────────────────────────────────────────────────────────
  // The scale follows: one class fewer takes it out of the scale, one more adds
  // it, so scale steps and a pitch freeze keep agreeing with what's played.

  private pcOf = (m: number) => ((Math.round(m) % 12) + 12) % 12;

  /** The scale as absolute pitch classes, named after the catalogue when it matches */
  private setScalePcs(pcs: number[]): void {
    const degrees = [...new Set(pcs.map(this.pcOf))].sort((a, b) => a - b);
    const tonic = this.appliedScale?.tonic;
    this.appliedScale = tonic !== undefined && degrees.includes(tonic)
      ? centreScaleOn(degrees, tonic)   // a centre chosen by hand stays while its note does
      : { degrees, pitchesPerOctave: 12, name: nameScaleDegrees(degrees) };
  }

  /** The nearest pitch to m whose class is in `pcs` (ties broken at random) */
  private nearestWithPc(m: number, pcs: Set<number>): number {
    for (let k = 1; k <= 6; k++) {
      const opts = [m - k, m + k].filter(x => pcs.has(this.pcOf(x)));
      if (opts.length) return pick(opts);
    }
    return m;
  }

  /** One pitch class fewer: the least-used class goes, its notes move to the nearest class still in use */
  fewerPitchClasses(): this {
    const flat = flatNotes(this.notes) as number[];
    const count = new Map<number, number>();
    flat.forEach(m => count.set(this.pcOf(m), (count.get(this.pcOf(m)) ?? 0) + 1));
    if (count.size < 2) return this;
    const least = Math.min(...count.values());
    const gone = pick([...count.keys()].filter(pc => count.get(pc) === least));
    const keep = new Set([...count.keys()].filter(pc => pc !== gone));
    const scaleBefore = (this.appliedScale ?? this.asScale()).degrees;
    this.saveNest();
    this.notes = flat.map(m => (this.pcOf(m) === gone ? this.nearestWithPc(m, keep) : m));
    this.restoreNest();
    this.enforceRange();
    this.setScalePcs([...scaleBefore.filter(d => this.pcOf(d) !== gone), ...keep]);
    return this;
  }

  /**
   * One pitch class more. An unused note of the scale comes in if there is
   * one; otherwise the scale gains the chromatic note that makes a named scale
   * (else any). A note whose class is doubled moves there; if every note has
   * its own class, a note is added instead.
   */
  morePitchClasses(): this {
    const flat = flatNotes(this.notes) as number[];
    if (!flat.length) return this;
    const used = new Set(flat.map(this.pcOf));
    const scalePcs = new Set((this.appliedScale ?? this.asScale()).degrees.map(this.pcOf));
    flat.forEach(m => scalePcs.add(this.pcOf(m)));
    let fresh = [...scalePcs].filter(pc => !used.has(pc));
    if (!fresh.length) {
      const outside = Array.from({ length: 12 }, (_, i) => i).filter(pc => !scalePcs.has(pc));
      if (!outside.length) return this;   // all twelve already
      const named = outside.filter(pc => nameScaleDegrees([...scalePcs, pc]) !== '');
      fresh = named.length ? named : outside;
    }
    const pc = pick(fresh);
    const doubled = flat.map((_, i) => i).filter(i => flat.filter(x => this.pcOf(x) === this.pcOf(flat[i])).length > 1);
    if (doubled.length) {
      // the doubled note closest to the new class moves
      const dist = (i: number) => Math.abs(this.nearestWithPc(flat[i], new Set([pc])) - flat[i]);
      const best = Math.min(...doubled.map(dist));
      const i = pick(doubled.filter(j => dist(j) === best));
      const out = [...flat];
      out[i] = this.nearestWithPc(flat[i], new Set([pc]));
      this.saveNest(); this.notes = out; this.restoreNest();
    } else {
      const mid = [...flat].sort((a, b) => a - b)[Math.floor(flat.length / 2)];
      this.notes = [...this.notes, this.nearestWithPc(mid, new Set([pc]))];
    }
    this.enforceRange();
    this.setScalePcs([...scalePcs, pc]);
    return this;
  }

  // Time verbs work along the palette where they can (halves and doubles of the
  // durations already there), so the groove's vocabulary survives them
  /**
   * Time mode's }: a few of the long durations (at least half the longest,
   * likelier the longer they are) each divide into `slices` equal parts, no
   * notes added, so a run of presses works down from the long end and never
   * starts on the short. False when none is long enough.
   */
  divideTimes(slices: number): boolean {
    const ts = this.timeIntervals;
    if (!ts.length) return false;
    const longest = Math.max(...ts);
    const weights = ts.map(t => (t >= longest / 2 && t / slices >= MIN_TIME ? t * t : 0));
    if (weights.every(w => w === 0)) return false;
    const picked = new Set<number>();
    const want = Math.max(1, Math.round(ts.length * GESTURE.divide));
    while (picked.size < want && weights.some(w => w > 0)) {
      const i = weightedIndex(weights);
      picked.add(i);
      weights[i] = 0;
    }
    this.timeIntervals = ts.flatMap((t, i) => (picked.has(i) ? Array<number>(slices).fill(roundTime(t / slices)) : [t]));
    return true;
  }

  /**
   * A list mode's {: a few pairs of neighbours (about a fifth of the list, as
   * } divides; at least one) each become one, the list that much shorter.
   * Durations add (pairs whose sum is already in the palette likelier, as at
   * home); in the other lists the first of the pair stays (equal neighbours
   * likelier, so the least is lost). False when the list has fewer than two.
   */
  mergeList(k: ListKey): boolean {
    const arr = this.getList(k);
    if (arr.length < 2) return false;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const pal = k === 'time' ? new Set(this.timePalette()) : null;
    const weights: number[] = arr.slice(0, -1).map((a, i) => {
      const b = arr[i + 1];
      return (pal ? pal.has(roundTime((a as number) + (b as number))) : same(a, b)) ? 4 : 1;
    });
    const want = Math.max(1, Math.round(arr.length * GESTURE.divide));
    const starts = new Set<number>();   // the first of each merged pair; pairs don't overlap
    while (starts.size < want && weights.some(w => w > 0)) {
      const i = weightedIndex(weights);
      starts.add(i);
      weights[i] = 0;
      if (i > 0) weights[i - 1] = 0;
      if (i + 1 < weights.length) weights[i + 1] = 0;
    }
    const out: unknown[] = [];
    for (let i = 0; i < arr.length; i++) {
      if (starts.has(i)) { out.push(k === 'time' ? roundTime((arr[i] as number) + (arr[i + 1] as number)) : arr[i]); i++; }
      else out.push(arr[i]);
    }
    this.setList(k, out);
    return true;
  }

  /** The lists a bloom has, by key, for repeat and fit (intervals and figures only when in use) */
  private listsInUse(): ListKey[] {
    return ['notes', 'time', 'vel', 'chan', ...(this.hasIntervals() ? ['iv' as const] : []), ...(this.hasFigures() ? ['fig' as const] : [])];
  }

  /** ": each list (or just these) played `times` times over */
  repeatLists(times: number, keys: ListKey[] = this.listsInUse()): void {
    for (const k of keys) {
      const arr = this.getList(k);
      if (arr.length) this.setList(k, Array.from({ length: arr.length * times }, (_, i) => JSON.parse(JSON.stringify(arr[i % arr.length]))));
    }
  }

  /**
   * Z: each list (or just these) made the notes' length, so every loop comes
   * round together: a longer one is cut, a shorter one looped round until it's
   * as long. Returns how many were cut and how many looped.
   */
  fitLists(keys: ListKey[] = this.listsInUse()): { cut: number; looped: number } {
    return this.fitListsTo(this.notes.length, keys.filter(k => k !== 'notes'));
  }

  /**
   * opt-z: each of these lists made `n` long, a longer one cut, a shorter one
   * looped round, so they come round together whatever the notes do. A list
   * written folded (P5/6) is its steps one by one, as it's kept.
   */
  fitListsTo(n: number, keys: ListKey[]): { cut: number; looped: number } {
    let cut = 0, looped = 0;
    for (const k of keys) {
      const arr = this.getList(k);
      if (n < 1 || !arr.length || arr.length === n) continue;
      if (arr.length > n) cut++; else looped++;
      this.setList(k, Array.from({ length: n }, (_, i) => JSON.parse(JSON.stringify(arr[i % arr.length]))));
    }
    return { cut, looped };
  }

  /**
   * opt-shift-z, come round in `n`: every list but the notes (and not a list
   * of one value) is cut or looped to the length nearest its own that divides
   * `n`, so they are all back at their start on note `n`. Returns the notes it
   * now takes for everything, the notes included, to come round together.
   */
  roundIn(n: number): number {
    const divisors = Array.from({ length: n }, (_, i) => i + 1).filter(d => n % d === 0);
    const keys: ListKey[] = ['time', 'vel', 'chan', 'iv', 'fig'];
    for (const k of keys) {
      const len = this.getList(k).length;
      if (len <= 1 || (k === 'iv' && !this.hasIntervals()) || (k === 'fig' && !this.hasFigures())) continue;
      const to = divisors.reduce((a, d) => (Math.abs(d - len) < Math.abs(a - len) ? d : a));   // a tie goes to the shorter
      this.fitListsTo(to, [k]);
    }
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    return keys.map(k => this.getList(k).length).filter(l => l > 1).reduce((acc, l) => (acc * l) / gcd(acc, l), Math.max(1, this.notes.length));
  }

  /** Time mode k: every time to the nearest duration of a palette (ratios of the pulse, the commonest duration). Returns the pulse */
  snapTimes(ratios: number[], name = '', pulse = this.rhythmPulse()): number {
    this.timeIntervals = snapToPalette(this.timeIntervals, ratios, pulse).map(t => Math.max(MIN_TIME, t));
    // the palette is to the times what the key is to the notes: the bloom stays in it until it's let go (F t)
    this.frozen.time = [...new Set(ratios.map(r => Math.max(MIN_TIME, roundTime(r * pulse))))].sort((a, b) => a - b);
    if (name) this.frozen.rhythm = { name, pulse }; else delete this.frozen.rhythm;
    return pulse;
  }

  /**
   * Times written by hand that no longer fit the palette holding them let it
   * go (rather than being pulled back in at the next play). Returns what was
   * let go ("swing", "the frozen durations"), or '' when they fit or nothing held.
   */
  releaseTimesIfOutside(): string {
    const ft = this.frozen.time;
    if (!ft) return '';
    const scale = this.rhythmScale() ?? ft;
    const fits = (t: number) => scale.some(p => Math.abs(p - t) <= Math.max(1e-4, p * 0.005));
    if (this.timeIntervals.every(fits)) return '';
    const was = this.frozen.rhythm?.name ?? 'the frozen durations';
    this.frozen.time = false;
    delete this.frozen.rhythm;
    return was;
  }

  /** The pulse a palette or cell is measured on: the chosen palette's while one holds, else the commonest duration */
  rhythmPulse(): number {
    return this.frozen.time && this.frozen.rhythm ? this.frozen.rhythm.pulse : pulseOf(this.timeIntervals);
  }

  /** The basis a chosen palette is locked to, or null (no palette, or durations frozen by hand) */
  lockedBasis(): number | null {
    return this.frozen.time && this.frozen.rhythm ? this.frozen.rhythm.pulse : null;
  }

  /**
   * A locked palette as a rhythmic scale: its durations repeated by halving and
   * doubling, as a pitch scale repeats by octaves (aksak on 1/5: 1/5 3/10 2/5 3/5 4/5 1 1/5 …).
   * The times may sit anywhere on it and 3 4 walk along it. Null when no palette is locked.
   */
  rhythmScale(): number[] | null {
    const ft = this.frozen.time;
    if (!ft || !this.frozen.rhythm || !ft.length) return null;
    const out = new Set<number>();
    for (let k = -6; k <= 8; k++) {
      for (const d of ft) {
        const t = roundTime(d * 2 ** k);
        if (t >= MIN_TIME && t <= RHYTHM_SCALE_TOP) out.add(t);
      }
    }
    return [...out].sort((a, b) => a - b);
  }

  /** The durations the time verbs move among: the frozen palette (all of it, in use or not), else the durations in use */
  timePalette(): number[] {
    return this.frozen.time ? [...this.frozen.time].sort((a, b) => a - b) : this.paletteOf('time');
  }

  /** Time mode k: the time list becomes a rhythm cell on the pulse, at the cell's own length. Returns the pulse */
  setRhythm(cell: number[]): number {
    const pulse = this.rhythmPulse();
    if (cell.length) {
      this.timeIntervals = cellTimes(cell, pulse).map(t => Math.max(MIN_TIME, t));
      // a cell is its own rhythm: a palette that was holding the times lets go
      this.frozen.time = false;
      delete this.frozen.rhythm;
    }
    return pulse;
  }

  /** Each list's length, the notes included (what a soft swap compares) */
  listLengths(): Record<ListKey, number> {
    const keys: ListKey[] = ['notes', 'time', 'vel', 'chan', 'iv', 'fig'];
    return Object.fromEntries(keys.map(k => [k, this.getList(k).length])) as Record<ListKey, number>;
  }

  /**
   * shift-↑, a soft swap: each list (not the notes) as long as the one it
   * replaces carries on from where that one had got to at `tick`, rather
   * than from its top (turned so the loop, starting again at 0, reads on
   * from there). The place is counted in the slots' own order: the running
   * list may stand turned by the swap before (`wasTurned`, its `turned`), and
   * the lifted one by a save of a turned bloom, so one list lifted again and
   * again runs on unbroken however many times it has gone round. A list of a
   * new length starts afresh. Returns the lists carried.
   */
  carryLists(before: Record<ListKey, number>, tick: number | ((k: ListKey) => number),
    wasTurned: Partial<Record<ListKey, [number, number]>> = {}): ListKey[] {
    const carried: ListKey[] = [];
    const by = (t: Partial<Record<ListKey, [number, number]>>, k: ListKey, n: number) => (t[k]?.[1] === n ? t[k]![0] : 0);
    const turned = { ...this.turned };
    for (const k of ['time', 'vel', 'chan', 'iv', 'fig'] as ListKey[]) {
      const arr = this.getList(k), n = arr.length;
      if (!n || n !== before[k]) continue;
      carried.push(k);
      const at = ((typeof tick === 'number' ? tick : tick(k)) + by(wasTurned, k, n)) % n;   // where the pattern has got to
      const r = (((at - by(this.turned, k, n)) % n) + n) % n;
      if (r) this.setList(k, [...arr.slice(r), ...arr.slice(0, r)]);
      turned[k] = [at, n];
    }
    this.turned = turned;
    return carried;
  }

  /** The lists that colour the notes (opt-z at home): velocities, channels, and intervals and figures when in use */
  colourLists(): ListKey[] {
    return this.listsInUse().filter(k => k !== 'notes' && k !== 'time');
  }

  private shapeTimes(verb: ListVerb, amount: number): boolean {
    const ts = this.timeIntervals;
    const n = ts.length;
    if (n === 0) return true;
    const pal = this.timePalette();
    // steps walk the rhythmic scale when a palette is locked, so 3 4 go on past its ends without leaving it
    const steps = this.rhythmScale() ?? pal;
    // the commonest duration, or the middle of the palette when none repeats
    const target = pal.length === n ? pal[Math.floor((pal.length - 1) / 2)] : modeOf(ts.map(roundTime));
    const ti = nearestByRatio(pal, target);
    const set = (fn: (t: number, i: number) => number) => {
      this.timeIntervals = ts.map((t, i) => Math.max(MIN_TIME, roundTime(fn(t, i))));
    };

    switch (verb) {
      case 'mutate': set(t => {
        if (!coin(0.25)) return t;
        const others = pal.filter(p => p !== roundTime(t));
        return others.length ? pick(others) : t * pick([0.5, 2]);
      }); break;
      case 'mutateWild': this.mutateTime(); break;
      case 'nudgeDown': this.faster(FINE_TIME); break;
      case 'nudgeUp': this.slower(FINE_TIME); break;
      case 'octaveDown': this.scaleTimes(0.5); break;
      case 'octaveUp': this.scaleTimes(2); break;
      case 'stepDown': set(t => this.stepTime(t, -1, steps)); break;
      case 'stepUp': set(t => this.stepTime(t, 1, steps)); break;
      case 'breezeDown': case 'breezeUp': {
        const heat = this.breezeHeatFor('time', ts);
        const moving = someIndices(n, GESTURE.breeze, heat);
        const k = verb === 'breezeUp' ? 1 : -1;
        set((t, i) => (moving.has(i) ? this.stepTime(t, k, steps) : t));
        this.rememberBreeze('time', heat, moving, this.timeIntervals);
        break;
      }
      // one palette step toward / away from the commonest duration
      case 'converge': set(t => {
        const i = nearestByRatio(pal, t);
        return i === ti ? t : pal[i + Math.sign(ti - i)];
      }); break;
      case 'diverge': set(t => {
        const i = nearestByRatio(pal, t);
        if (i !== ti) return this.stepTime(t, Math.sign(i - ti), pal);
        return coin(0.25) ? this.stepTime(t, coin(0.5) ? 1 : -1, pal) : t;
      }); break;
      case 'unify': set(() => target); break;
      // longest ↔ shortest within the palette
      case 'invert': set(t => pal[pal.length - 1 - nearestByRatio(pal, t)]); break;
      // reflect around the geometric mean: doubling and halving are mirror images
      case 'invertMid': {
        const gm = Math.exp(mean(ts.map(t => Math.log(t))));
        set(t => (gm * gm) / t);
        break;
      }
      // accelerando or ritardando: up to two palette steps by the end
      // up: longer toward the end (ritardando); down: shorter (accelerando)
      case 'tilt': set((t, i) => this.stepTime(t, Math.round((i / Math.max(1, n - 1)) * amount), steps)); break;
      case 'curve': {
        const ctrl = Array.from({ length: 3 + Math.floor(Math.random() * 3) }, () => rrand(-2, 2));
        const offs = resamp1(ctrl, n);
        set((t, i) => this.stepTime(t, Math.round(offs[i]), steps));
        break;
      }
      case 'sortUp': this.timeIntervals = [...ts].sort((a, b) => a - b); break;
      case 'sortDown': this.timeIntervals = [...ts].sort((a, b) => b - a); break;
      case 'fewer':
        if (pal.length > 1) this.timeIntervals = clusterValues(ts.map(roundTime), pal.length - 1, ratioDist);
        break;
      // some of the commonest duration take a new value: its half, double or dotted
      case 'more': {
        const fresh = [target / 2, target * 2, target * 1.5].map(roundTime).filter(v => !pal.includes(v));
        if (fresh.length === 0) break;
        const value = fresh[0];
        const idxs = ts.map((t, i) => (roundTime(t) === target ? i : -1)).filter(i => i >= 0);
        const out = [...ts];
        scramble(idxs).slice(0, Math.max(1, Math.ceil(idxs.length / 3))).forEach(i => { out[i] = value; });
        this.timeIntervals = out;
        break;
      }
      case 'quantize': this.quantize(amount); break;
      case 'renew': {
        const choices = pal.length > 1 ? pal : [target / 2, target, target * 2].map(roundTime);
        this.timeIntervals = Array.from({ length: n || this.notes.length }, () => pick(choices));
        break;
      }
      case 'dropLast': if (n > 1) this.timeIntervals = ts.slice(0, -1); break;
      case 'addFromPalette': this.timeIntervals = [...ts, pick(ts)]; break;
      case 'addRandom':
        this.timeIntervals = [...ts, roundTime(exprand(this.timeRangeLow, this.timeRangeHi))];
        break;
      default: return false;
    }
    return true;
  }

  // Velocity verbs leave rests (0) as rests
  private shapeVels(verb: ListVerb, amount: number): boolean {
    const vs = this.velocities;
    const n = vs.length;
    const live = vs.filter(v => v > 0);
    const pal = this.paletteOf('vel');
    const set = (fn: (v: number, i: number) => number) => {
      this.velocities = vs.map((v, i) => (v === 0 ? 0 : clampVel(fn(v, i))));
    };
    if (live.length === 0 && !['renew', 'addRandom'].includes(verb)) return true;
    const m = live.length ? mean(live) : 60;
    const lo = Math.min(...live);
    const hi = Math.max(...live);

    switch (verb) {
      case 'mutate': set(v => (coin(0.5) ? v + rrand(-10, 10) : v)); break;
      case 'mutateWild': set(v => v + rrand(-30, 30)); break;
      case 'nudgeDown': set(v => v - FINE_VEL); break;
      case 'nudgeUp': set(v => v + FINE_VEL); break;
      case 'octaveDown': set(v => Math.min(v, Math.max(20, v / 1.5))); break;
      case 'octaveUp': set(v => v * 1.5); break;
      case 'stepDown': set(v => this.stepVel(v, -1, pal)); break;
      case 'stepUp': set(v => this.stepVel(v, 1, pal)); break;
      case 'breezeDown': case 'breezeUp': {
        const heat = this.breezeHeatFor('vel', vs);
        const moving = someIndices(n, GESTURE.breeze, heat);
        const k = verb === 'breezeUp' ? 1 : -1;
        set((v, i) => (moving.has(i) ? this.stepVel(v, k, pal) : v));
        this.rememberBreeze('vel', heat, moving, this.velocities);
        break;
      }
      // flatter or wider dynamics around the mean; accents keep their places
      case 'converge': set(v => m + (v - m) * 0.75); break;
      case 'diverge': set(v => (hi === lo ? v + rrand(-8, 8) : m + (v - m) * 1.33)); break;
      case 'unify': set(() => m); break;
      case 'invert': set(v => lo + hi - v); break;
      case 'invertMid': set(v => 2 * m - v); break;
      // a dynamic ramp across the bloom, crescendo or decrescendo
      // a ramp about the middle: up is a crescendo, down a decrescendo
      case 'tilt': set((v, i) => v + amount * (i / Math.max(1, n - 1) - 0.5) * 16); break;
      // hairpins: a smooth contour through a few random levels
      case 'curve': {
        const ctrl = Array.from({ length: 3 + Math.floor(Math.random() * 3) }, () => rrand(30, 110));
        const contour = resamp1(ctrl, n);
        set((_, i) => contour[i]);
        break;
      }
      case 'sortUp': this.crescendo(); break;
      case 'sortDown': this.decrescendo(); break;
      case 'fewer':
        if (pal.length > 1) this.velocities = clusterValues(vs, pal.length - 1, linearDist, v => v === 0);
        break;
      case 'more': set(v => (coin(0.33) ? v + pick([-12, 12]) : v)); break;
      case 'quantize': this.velocities = clusterValues(vs, amount, linearDist, v => v === 0); break;
      case 'renew': this.velocities = Array.from({ length: n || this.notes.length }, () => Math.round(exprand(40, 110))); break;
      case 'dropLast': if (n > 1) this.velocities = vs.slice(0, -1); break;
      case 'addFromPalette': this.velocities = [...vs, pick(live)]; break;
      case 'addRandom': this.velocities = [...vs, Math.round(exprand(30, 110))]; break;
      default: return false;
    }
    return true;
  }

  private shapeChans(verb: ListVerb, amount: number): boolean {
    switch (verb) {
      case 'mutate': this.mutateChansD(); break;
      case 'mutateWild': this.mutateChans(); break;
      case 'nudgeDown': this.shiftChans(-1); break;
      case 'nudgeUp': this.shiftChans(1); break;
      case 'stepDown': this.dShiftChans(-1); break;
      case 'stepUp': this.dShiftChans(1); break;
      // one step through the palette, for some notes only
      case 'breezeDown': case 'breezeUp': {
        const pal = this.chanPalette();
        if (pal.length < 2) break;
        const heat = this.breezeHeatFor('chan', this.chans);
        const moving = someIndices(this.chans.length, GESTURE.breeze, heat);
        const k = verb === 'breezeUp' ? 1 : -1;
        const len = pal.length;
        this.chans = this.chans.map((c, i) =>
          (moving.has(i) ? pal[(((pal.indexOf(c) + k) % len) + len) % len] : c));
        this.rememberBreeze('chan', heat, moving, this.chans);
        break;
      }
      case 'converge': this.convergeChans(); break;
      case 'diverge': this.divergeChans(); break;
      case 'unify': this.unifyChans(); break;
      case 'invert': this.invertChans(); break;
      case 'invertMid': this.invertChansModal(); break;
      case 'tilt': {
        const n = this.chans.length;
        this.chans = this.chans.map((c, i) =>
          Math.max(0, Math.min(Bloom.maxChan, c + Math.round((i / Math.max(1, n - 1)) * amount))));
        break;
      }
      case 'curve': this.curveChans(); break;
      case 'sortUp': this.sortChans(); break;
      case 'sortDown': this.chans = [...this.chans].sort((a, b) => b - a); break;
      case 'fewer': this.thinChanPalette(); break;
      case 'more': this.thickenChanPalette(); break;
      case 'quantize': this.quantizeChanPalette(amount); break;
      case 'renew': this.renewChansInUse(); break;
      case 'renewWild': this.newChans(); break;
      case 'dropLast': this.dropChan(); break;
      case 'addFromPalette': this.recycleChan(); break;
      case 'addRandom': this.addChan(); break;
      default: return false;
    }
    return true;
  }

  /** The distinct steps the intervals list uses (a step that adds nothing isn't one) */
  intervalPalette(): IntervalVal[] {
    const seen = new Map<string, IntervalVal>();
    this.intervals.forEach(s => { const v = ivVal(ivArr(s)); if (v !== 0) seen.set(JSON.stringify(v), v); });
    const size = (v: IntervalVal) => ivArr(v).reduce((a, x) => a + Math.abs(widthOf(x)), 0);
    return [...seen.values()].sort((a, b) => ivArr(a).length - ivArr(b).length || size(a) - size(b));
  }

  /**
   * Widen (k > 0) or narrow an interval k places along a ladder of sizes,
   * keeping its side; off either end it moves by the ladder's end gap.
   */
  private stepInterval(iv: number, k: number, ladders: { c: number[]; d: number[] }): number {
    const ladder = isDiatonic(iv) ? ladders.d : ladders.c;
    const size = Math.abs(countOf(iv));
    let to: number;
    if (ladder.length < 2) to = size + k;
    else {
      const j = nearestLinear(ladder, size) + k;
      const last = ladder.length - 1;
      to = j < 0 ? ladder[0] + j * (ladder[1] - ladder[0])
        : j > last ? ladder[last] + (j - last) * (ladder[last] - ladder[last - 1])
        : ladder[j];
    }
    return makeIv(isDiatonic(iv), Math.sign(iv) * Math.max(1, to));
  }

  /**
   * The intervals list as a list like any other. Each step adds notes above or
   * below its parent (0 adds nothing and, like a rest, is left alone). Each
   * interval keeps its kind: a chromatic one moves by semitones, a diatonic
   * one by scale steps (lib/intervals). The palette is the bloom's own distinct
   * steps; the steps along it are the single intervals in use, else the
   * consonant pool.
   */
  private shapeIntervals(verb: ListVerb, amount: number): boolean {
    if (this.intervals.length === 0) this.intervals = [0];
    const st = this.intervals;
    const n = st.length;
    const pool = [...(this.intervalKind() ? DIATONIC_INTERVALS : CHROMATIC_INTERVALS)];
    const singles = [...new Set(st.flatMap(ivArr))];
    // sizes in use (of each kind), else the pool's
    const sizes = (dia: boolean, from: number[]) =>
      [...new Set(from.filter(iv => isDiatonic(iv) === dia).map(iv => Math.abs(countOf(iv))))].sort((a, b) => a - b);
    const ladderOf = (dia: boolean) => {
      const used = sizes(dia, singles);
      return used.length >= 2 ? used : sizes(dia, dia ? DIATONIC_INTERVALS : CHROMATIC_INTERVALS);
    };
    const ladders = { c: ladderOf(false), d: ladderOf(true) };
    const pal = this.intervalPalette();
    // fn gets each interval's count in its own unit (and the interval); the
    // result keeps the kind. One that lands on 0 (unison) goes past it instead.
    const each = (fn: (n: number, iv: number, i: number) => number) => {
      this.intervals = st.map((s, i) => ivVal(ivArr(s).map(iv => {
        const c = countOf(iv);
        const x = Math.round(fn(c, iv, i));
        return makeIv(isDiatonic(iv), x === 0 ? -Math.sign(c) : x);
      })));
    };
    const mag = (c: number, m: number) => Math.sign(c) * Math.max(1, m);
    const live = st.map((_, i) => i).filter(i => ivArr(st[i]).length > 0);
    const randomStep = (): IntervalVal => (coin(0.15) ? ivVal([this.randomInterval(), this.randomInterval()]) : this.randomInterval());
    const nearestOther = (s: IntervalVal, others: IntervalVal[]) =>
      others.reduce((best, o) => (ivDist(s, o) < ivDist(s, best) ? o : best), others[0]);
    const fewer = () => {
      const p = this.intervalPalette();
      if (p.length < 2) return;
      const count = (v: IntervalVal) => this.intervals.filter(s => ivKey(s) === JSON.stringify(v)).length;
      const least = Math.min(...p.map(count));
      const gone = pick(p.filter(v => count(v) === least));
      const rest = p.filter(v => v !== gone);
      const to = nearestOther(gone, rest);
      this.intervals = this.intervals.map(s => (ivKey(s) === JSON.stringify(gone) ? JSON.parse(JSON.stringify(to)) : s));
    };

    switch (verb) {
      // some steps become another step already in use (or a fresh one)
      case 'mutate':
        this.intervals = st.map(s => {
          if (!coin(0.5) || !ivArr(s).length) return s;
          const others = pal.filter(v => JSON.stringify(v) !== ivKey(s));
          return others.length ? JSON.parse(JSON.stringify(pick(others))) : randomStep();
        });
        break;
      case 'mutateWild': this.intervals = st.map(s => (coin(0.5) ? this.randomIntervalStep() : s)); break;
      case 'nudgeDown': each(c => c - 1); break;
      case 'nudgeUp': each(c => c + 1); break;
      // the same pitch class, on the other side or an octave further
      case 'octaveDown': each((c, iv) => c - octaveOf(iv)); break;
      case 'octaveUp': each((c, iv) => c + octaveOf(iv)); break;
      case 'stepDown': each((_, iv) => countOf(this.stepInterval(iv, -1, ladders))); break;
      case 'stepUp': each((_, iv) => countOf(this.stepInterval(iv, 1, ladders))); break;
      case 'breezeDown': case 'breezeUp': {
        const heat = this.breezeHeatFor('iv', st);
        const moving = someIndices(n, GESTURE.breeze, heat);
        const k = verb === 'breezeUp' ? 1 : -1;
        each((c, iv, i) => (moving.has(i) ? countOf(this.stepInterval(iv, k, ladders)) : c));
        this.rememberBreeze('iv', heat, moving, this.intervals);
        break;
      }
      // where the chords fall: evener gaps, or more uneven ones
      case 'converge': return this.respaceIntervals(true);
      case 'diverge': return this.respaceIntervals(false);
      // every step that adds something adds the commonest step
      case 'unify': {
        if (!pal.length) break;
        const common = modeOf(live.map(i => pal.findIndex(v => JSON.stringify(v) === ivKey(st[i]))));
        this.intervals = st.map(s => (ivArr(s).length ? JSON.parse(JSON.stringify(pal[common])) : s));
        break;
      }
      // above ↔ below
      case 'invert': each(c => -c); break;
      // wide ↔ close: the k-th smallest size (of its kind) becomes the k-th largest
      case 'invertMid': {
        each((c, iv) => {
          const sz = sizes(isDiatonic(iv), singles);
          return mag(c, sz[sz.length - 1 - sz.indexOf(Math.abs(c))]);
        });
        break;
      }
      // closing in or opening out across the list
      // up: steps widen toward the end; down: they close in
      case 'tilt': each((c, _, i) => mag(c, Math.abs(c) + Math.round(amount * (i / Math.max(1, n - 1) - 0.5) * 2))); break;
      case 'curve': {
        const ctrl = Array.from({ length: 3 + Math.floor(Math.random() * 3) }, () => rrand(-3, 3));
        const offs = resamp1(ctrl, n);
        each((c, _, i) => mag(c, Math.abs(c) + Math.round(offs[i])));
        break;
      }
      case 'sortUp': case 'sortDown': {
        const size = (s: IntervalVal) => ivArr(s).reduce((a, x) => a + Math.abs(widthOf(x)), 0);
        this.intervals = [...st].sort((a, b) => (verb === 'sortUp' ? size(a) - size(b) : size(b) - size(a)));
        break;
      }
      case 'fewer': fewer(); break;
      // a repeated step (or a step adding nothing) becomes one not yet in use
      case 'more': {
        const keys = st.map(ivKey);
        const repeated = st.map((_, i) => i).filter(i => keys[i] !== '0' && keys.filter(k => k === keys[i]).length > 1);
        const empty = st.map((_, i) => i).filter(i => keys[i] === '0');
        const fresh = pool.filter(iv => !keys.includes(JSON.stringify(iv)));
        if (!fresh.length) break;
        const iv = pick(fresh);
        if (repeated.length) this.intervals[pick(repeated)] = iv;
        else if (empty.length) this.intervals[pick(empty)] = iv;
        else this.intervals = [...st, iv];
        break;
      }
      // into the scale: each chromatic interval becomes the scale step nearest its size
      case 'quantize': {
        if (!singles.some(iv => !isDiatonic(iv))) return false;
        this.intervals = st.map(s => ivVal(ivArr(s).map(iv => (isDiatonic(iv) ? iv : makeIv(true, Math.sign(iv) * Math.max(1, Math.round(Math.abs(iv) * 7 / 12)))))));
        break;
      }
      // n: new chords in the same places; N: new chords and places
      case 'renew': {
        if (!live.length) { this.randIntervals(); break; }
        this.intervals = st.map(s => (ivArr(s).length ? (coin(0.15) ? ivVal([this.randomInterval(), this.randomInterval()]) : this.randomInterval()) : 0));
        break;
      }
      case 'renewWild': this.randIntervals(); break;
      case 'dropLast': this.dropInterval(); break;
      case 'addFromPalette': this.intervals = [...st, pal.length ? JSON.parse(JSON.stringify(pick(pal))) : this.randomInterval()]; break;
      case 'addRandom': this.intervals = [...st, randomStep()]; break;
      default: return false;
    }
    return true;
  }

  // ─── Split / merge ─────────────────────────────────────────────────────────
  // Groove-safe rhythm edits. A split turns a note into repeats of itself
  // sharing its length (two, unless asked for more); a merge lets a note absorb the next one's time. The total stays the
  // same and durations stay among halves and doubles of what's already there.

  /** Split a note into `slices` repeats; false when none is long enough */
  splitNote(slices = 2): boolean {
    return this._splitAt(-1, slices) >= 0;
  }

  mergeNote(): this {
    this._mergeAt();
    return this;
  }

  /** Split a note (not `avoid`) into `slices`, preferring long notes whose slice is already in the palette. Returns its index or -1. */
  private _splitAt(avoid = -1, slices = 2): number {
    const evs = this.events();
    if (evs.length === 0) return -1;
    const pal = new Set(this.timePalette());
    const weights = evs.map((e, i) => {
      if (i === avoid || e.time / slices < MIN_TIME) return 0;
      return e.time * (pal.has(roundTime(e.time / slices)) ? 3 : 1);
    });
    if (weights.every(w => w === 0)) return -1;
    const i = weightedIndex(weights);
    const part = roundTime(evs[i].time / slices);
    evs.splice(i, 1, ...Array.from({ length: slices }, () => ({ ...evs[i], time: part })));
    this.setEvents(evs);
    return i;
  }

  /** Merge a note with the next one, preferring pairs whose sum is already in the palette (v/2 + v/2 → v). Returns its index or -1. */
  private _mergeAt(): number {
    const evs = this.events();
    if (evs.length < 3) return -1;
    const pal = new Set(this.timePalette());
    const weights = evs.slice(0, -1).map((e, i) => (pal.has(roundTime(e.time + evs[i + 1].time)) ? 4 : 1));
    const i = weightedIndex(weights);
    evs.splice(i, 2, { ...evs[i], time: roundTime(evs[i].time + evs[i + 1].time) });
    this.setEvents(evs);
    return i;
  }

  // ─── Gestures ──────────────────────────────────────────────────────────────
  // Whole-bloom moves that nudge pitch, rhythm, dynamics and channels a little
  // at once. Rhythm only changes by splitting and merging. Step sizes: GESTURE.

  /** Busier, louder, wider, more spread out */
  intensify(): this {
    for (let r = 0; r < GESTURE.rhythmEdits; r++) this._splitAt();
    this.shapeDynamics(1 + GESTURE.level, 1 + GESTURE.contrast);
    this.spreadPitch(1, GESTURE.pitchNotes);
    // bring back one rest
    const rest = this.velocities.indexOf(0);
    const live = this.velocities.filter(v => v > 0);
    if (rest >= 0 && live.length) this.velocities[rest] = Math.round(mean(live));
    if (Bloom.maxChan > 0 && this.chans.length && coin(GESTURE.chanChance)) {
      const i = Math.floor(Math.random() * this.chans.length);
      this.chans[i] = this.wrapChanVal(this.chans[i] + (coin(0.5) ? 1 : -1));
    }
    return this;
  }

  /** Sparser, softer, narrower, more unified */
  calm(): this {
    for (let r = 0; r < GESTURE.rhythmEdits; r++) this._mergeAt();
    this.shapeDynamics(1 - GESTURE.level, 1 - GESTURE.contrast);
    this.spreadPitch(-1, GESTURE.pitchNotes);
    if (coin(GESTURE.chanChance)) {
      const modal = this.modalChan();
      const strays = this.chans.map((c, i) => (c !== modal ? i : -1)).filter(i => i >= 0);
      if (strays.length) this.chans[pick(strays)] = modal;
    }
    return this;
  }

  /** Small changes all through: a few scale steps, a merge traded for a split, slight dynamics, a channel swap */
  vary(): this {
    const amt = GESTURE.vary;
    const s = this.scale;
    this.saveNest();
    this.notes = (flatNotes(this.notes) as number[]).map(note =>
      (coin(amt) ? this.stepPitch(note, coin(0.5) ? 1 : -1, s) : note));
    this.restoreNest();
    this.enforceRange();
    if (coin(0.5)) {
      const merged = this._mergeAt();
      if (merged >= 0) this._splitAt(merged);
    }
    this.velocities = this.velocities.map(v =>
      (v === 0 || !coin(amt * 1.5) ? v : clampVel(v + rrand(-GESTURE.varyVel, GESTURE.varyVel))));
    if (this.chanPalette().length > 1) this.mutateChansD(amt / 2);
    return this;
  }

  private stepPitch(note: number, k: number, s: Scale): number {
    return stepInScale(note, s.degrees, k, s.pitchesPerOctave);
  }

  /** Move the `count` notes farthest from the centre one scale step outward (dir 1) or inward (dir -1) */
  private spreadPitch(dir: 1 | -1, count: number): void {
    const s = this.scale;
    this.saveNest();
    const flat = flatNotes(this.notes) as number[];
    const lo = Math.min(...flat);
    const hi = Math.max(...flat);
    if (flat.length < 2 || (dir === -1 && hi - lo <= 2)) { this.nest = null; return; }
    const centre = (lo + hi) / 2;
    // shuffled first so equally distant notes take turns
    const order = scramble(flat.map((_, i) => i))
      .sort((a, b) => Math.abs(flat[b] - centre) - Math.abs(flat[a] - centre));
    order.slice(0, count).forEach(i => {
      const outward = flat[i] >= centre ? 1 : -1;
      flat[i] = this.stepPitch(flat[i], outward * dir, s);
    });
    this.notes = flat;
    this.restoreNest();
    this.enforceRange();
  }

  /** Scale the overall level and the accent contrast around the mean; rests stay rests */
  private shapeDynamics(level: number, contrast: number): void {
    const live = this.velocities.filter(v => v > 0);
    if (live.length === 0) return;
    const m = mean(live);
    this.velocities = this.velocities.map(v => (v === 0 ? 0 : clampVel(m * level + (v - m) * contrast)));
  }

  // ─── Intervals ─────────────────────────────────────────────────────────────
  // A fifth list, applied as the bloom is rendered: each step adds notes at the
  // given distances from the note it lands on. `notes` is never modified.

  /** True when the intervals array adds a note somewhere */
  hasIntervals(): boolean {
    return this.intervals.some(step => (Array.isArray(step) ? step : [step]).some(iv => iv !== 0));
  }

  /**
   * The notes added to the note at `index`. `tick` selects the intervals step and
   * defaults to `index`; the looper passes its running count so the lists phase.
   */
  addedNotesAt(index: number, tick = index): number[] {
    if (this.intervals.length === 0 || this.notes.length === 0) return [];
    const step = wrapAt(this.intervals, tick);
    const ivs = (Array.isArray(step) ? step : [step]).filter(iv => iv !== 0);
    if (ivs.length === 0) return [];

    const noteVal = this.noteAt(index, tick);
    const parents = Array.isArray(noteVal) ? flatNotes(noteVal as NoteArray) as number[] : [noteVal as number];
    const added: number[] = [];
    parents.forEach(parent => {
      ivs.forEach(iv => {
        const n = this.moveBy(parent, iv);
        if (!parents.includes(n) && !added.includes(n)) added.push(n);
      });
    });
    return added;
  }

  // ─── Figures ───────────────────────────────────────────────────────────────
  // A sixth list, applied as the bloom is rendered: a note plays a figure
  // instead of itself (lib/figures). `notes` is never modified.

  hasFigures(): boolean {
    return this.figures.some(isFigure);
  }

  /** The figure the note read at `tick` plays, or null for none (an @slot that's empty is none) */
  figureAt(tick: number): Figure | null {
    if (!this.figures.length) return null;
    const f = wrapAt(this.figures, tick);
    if (isSlotFigure(f)) { const src = figureSlot(f.slot); return src && src.notes.length ? f : null; }
    return isFigure(f) ? f : null;
  }

  /** The pitches the note's figure plays besides the note itself (for the views; [] with no figure) */
  figureNotesAt(index: number, tick = index): number[] {
    if (!this.figureAt(tick) || !this.notes.length) return [];
    const nv = this.noteAt(index, tick);
    const own = Array.isArray(nv) ? flatNotes(nv as NoteArray) as number[] : [nv as number];
    const out = new Set<number>();
    this.soundsAt(index, tick).forEach(s => { if (s.figure) s.notes.forEach(p => { if (!own.includes(p)) out.add(p); }); });
    return [...out];
  }

  /** What the views mark beside a note: the notes its intervals add and those its figure plays */
  extraNotesAt(index: number, tick = index): number[] {
    const added = this.addedNotesAt(index, tick);
    const fig = this.figureNotesAt(index, tick).filter(p => !added.includes(p));
    return fig.length ? added.concat(fig) : added;
  }

  /**
   * The same with when each sounds, in beats from the note's onset, for views
   * laid out in time: a figure's later steps (a ratchet's repeats too) sit
   * where they sound.
   */
  extraMarksAt(index: number, tick = index): { pitch: number; at: number }[] {
    const out = this.addedNotesAt(index, tick).map(pitch => ({ pitch, at: 0 }));
    if (!this.figureAt(tick) || !this.notes.length) return out;
    const nv = this.noteAt(index, tick);
    const own = Array.isArray(nv) ? flatNotes(nv as NoteArray) as number[] : [nv as number];
    this.soundsAt(index, tick).forEach(s => {
      if (!s.figure) return;
      s.notes.forEach(pitch => {
        if (s.at === 0 && own.includes(pitch)) return;   // the note itself
        if (!out.some(m => m.pitch === pitch && Math.abs(m.at - s.at) < 1e-9)) out.push({ pitch, at: s.at });
      });
    });
    return out;
  }

  hasExtraNotes(): boolean {
    return this.hasIntervals() || this.hasFigures();
  }

  /**
   * The figures list as a list like any other. A run's steps count scale
   * steps (chromatic ones keep their kind); a figure from the garden is left
   * as it is by the verbs that reshape runs.
   */
  private shapeFigures(verb: ListVerb): boolean {
    if (!this.figures.length) this.figures = [0];
    const st = this.figures;
    const key = (f: Figure) => JSON.stringify(f);
    const live = st.map((_, i) => i).filter(i => isFigure(st[i]));
    const runs = live.filter(i => isRunFigure(st[i]));
    const copy = (f: Figure) => JSON.parse(JSON.stringify(f)) as Figure;
    // every step of every run through fn (a rest stays a rest)
    const eachStep = (fn: (s: number) => number) => {
      if (!runs.length) return false;
      this.figures = st.map(f => (isRunFigure(f) ? f.map(s => (s === null ? null : fn(s))) : f));
      return true;
    };
    const moveStep = (s: number, k: number) => (isDiatonic(s) || s === 0 ? makeIv(true, (s === 0 ? 0 : countOf(s)) + k) : s + k);
    const distinct = () => [...new Map(live.map(i => [key(st[i]), st[i]])).values()];
    switch (verb) {
      case 'dropLast': if (st.length <= 1) return false; this.figures = st.slice(0, -1); break;
      case 'addFromPalette': this.figures = [...st, live.length ? copy(st[pick(live)]) : this.randomFigure()]; break;
      case 'addRandom': this.figures = [...st, this.randomFigure()]; break;
      // n: new figures where there are figures; N: new figures and places
      case 'renew':
        if (!live.length) return this.shapeFigures('renewWild');
        this.figures = st.map(f => (isFigure(f) ? this.randomFigure() : 0));
        break;
      case 'renewWild': {
        const n = Math.max(st.length, this.notes.length, 2);
        const out: Figure[] = Array.from({ length: n }, () => (coin(1 / 3) ? this.randomFigure() : 0));
        if (!out.some(isFigure)) out[Math.floor(Math.random() * n)] = this.randomFigure();
        this.figures = out;
        break;
      }
      // m: a few runs change one step by a scale step; M: a few figures are new
      case 'mutate': {
        if (!runs.length) return false;
        const out = st.map(copy);
        someIndices(runs.length, 1 / 3).forEach(k => {
          const f = out[runs[k]] as FigureStep[];
          const at = Math.floor(Math.random() * f.length);
          f[at] = f[at] === null ? 0 : moveStep(f[at] as number, pick([-1, 1]));
        });
        this.figures = out;
        break;
      }
      case 'mutateWild': {
        if (!live.length) return false;
        const out = st.map(copy);
        someIndices(live.length, 1 / 3).forEach(k => { out[live[k]] = this.randomFigure(); });
        this.figures = out;
        break;
      }
      // y: every figure becomes the commonest
      case 'unify': {
        if (live.length < 2) return false;
        const keys = live.map(i => key(st[i]));
        const counts = new Map<string, number>();
        keys.forEach(k => counts.set(k, (counts.get(k) ?? 0) + 1));
        const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
        this.figures = st.map(f => (isFigure(f) ? JSON.parse(common) as Figure : f));
        break;
      }
      // h: the rarest figure becomes the commonest; H: one repeat becomes a new figure
      case 'fewer': {
        const d = distinct();
        if (d.length < 2) return false;
        const count = (f: Figure) => st.filter(x => key(x) === key(f)).length;
        const sorted = [...d].sort((a, b) => count(a) - count(b));
        const gone = key(sorted[0]), to = sorted[sorted.length - 1];
        this.figures = st.map(f => (key(f) === gone ? copy(to) : f));
        break;
      }
      case 'more': {
        const repeated = live.filter(i => st.filter(x => key(x) === key(st[i])).length > 1);
        const out = st.map(copy);
        if (repeated.length) out[pick(repeated)] = this.randomFigure();
        else out.push(this.randomFigure());
        this.figures = out;
        break;
      }
      // i: up ↔ down; 1 2: every step one scale step lower / higher
      case 'invert': return eachStep(s => -s);
      case 'nudgeDown': return eachStep(s => moveStep(s, -1));
      case 'nudgeUp': return eachStep(s => moveStep(s, 1));
      // into the scale: each chromatic step becomes the scale step nearest its size
      case 'quantize':
        if (!runs.some(i => (st[i] as FigureStep[]).some(s => s !== null && s !== 0 && !isDiatonic(s)))) return false;
        return eachStep(s => (s === 0 || isDiatonic(s) ? s : makeIv(true, Math.sign(s) * Math.max(1, Math.round(Math.abs(s) * 7 / 12)))));
      // o O: shorter figures first / longer first (none counts as shortest)
      case 'sortUp': case 'sortDown': {
        const size = (f: Figure) => (isRunFigure(f) ? f.length : isSlotFigure(f) ? 100 : 0);
        this.figures = [...st].sort((a, b) => (verb === 'sortUp' ? size(a) - size(b) : size(b) - size(a)));
        break;
      }
      default: return false;
    }
    return true;
  }

  /** ; : every run one step longer (a step from its last) or shorter (never below two) */
  lengthenFigures(more: boolean): boolean {
    const runs = this.figures.filter(isRunFigure);
    if (!runs.length) return false;
    if (!more && runs.every(f => f.length <= 2)) return false;
    if (more && runs.every(f => f.length >= 32)) return false;
    this.figures = this.figures.map(f => {
      if (!isRunFigure(f)) return f;
      if (!more) return f.length > 2 ? f.slice(0, -1) : f;
      if (f.length >= 32) return f;
      const last = [...f].reverse().find(s => s !== null) ?? 0;
      const next = coin(0.25) ? last : isDiatonic(last) || last === 0 ? makeIv(true, (last === 0 ? 0 : countOf(last)) + pick([-1, 1])) : last + pick([-1, 1]);
      return [...f, next];
    });
    return true;
  }

  /** A figure to start from: a ratchet, a neighbour, a turn, a little run */
  private randomFigure(): Figure {
    const d = (k: number) => makeIv(true, k);
    const shapes: FigureStep[][] = [
      [0, 0], [0, 0, 0], [0, d(1), 0], [0, d(-1), 0], [0, d(1), d(2)], [0, d(-1), d(-2)],
      [0, null, 0], [0, d(1), d(-1), 0], [0, d(2), d(4)], [0, d(-1), d(1), 0],
    ];
    if (coin(0.3)) {   // a little walk
      const n = 2 + Math.floor(Math.random() * 3);
      const out: FigureStep[] = [0];
      let at = 0;
      for (let k = 1; k < n; k++) { at += pick([-1, 1, 1, -2, 2, 0]); out.push(at === 0 ? 0 : d(at)); }
      return out;
    }
    return JSON.parse(JSON.stringify(pick(shapes))) as FigureStep[];
  }

  /** A pitch moved by an interval (lib/intervals) as the intervals list moves it, kept in range */
  private moveBy(parent: number, iv: number): number {
    const scale = this.scale;
    let n = isDiatonic(iv) ? stepInScale(parent, scale.degrees, countOf(iv), scale.pitchesPerOctave) : parent + iv;
    while (n > this.highestPossibleNote) n -= 12;
    while (n < this.lowestPossibleNote) n += 12;
    return n;
  }

  // ─── Wildcards ─────────────────────────────────────────────────────────────
  // (core/wild.ts) Read through these, never from `wild` directly: they line
  // the wildcards up with the list first.

  private wildSource(k: WildKey): unknown[] {
    return k === 'notes' ? (this.writtenNotes ?? this.notes) : this.getList(k);
  }

  /** A list's wildcards, one place per value (null: fixed), lined up with it now; null when it has none */
  wildOf(k: WildKey): (Wild | null)[] | null {
    const wl = this.wild?.[k];
    if (!wl) return null;
    const now = realign(k, wl, this.wildSource(k));
    if (now !== wl && Object.prototype.hasOwnProperty.call(this, 'wild')) {   // a view (playhead, sounding) doesn't write its bloom's
      if (now) this.wild[k] = now; else delete this.wild[k];
    }
    return now?.spec ?? null;
  }

  /** Set a list's wildcards (one place per value of it, null: fixed) */
  setWild(k: WildKey, spec: (Wild | null)[] | null): void {
    if (!spec || spec.every(w => w === null)) { delete this.wild[k]; return; }
    this.wild[k] = { spec: [...spec], basis: basisOf(this.wildSource(k)) };
  }

  /** True when any list (or this one) has a wildcard */
  hasWild(k?: WildKey): boolean {
    return (k ? [k] : WILD_KEYS).some(x => this.wildOf(x) !== null);
  }

  /** The wildcards, each lined up with its list: what a copy or a save keeps */
  wildCopy(): Partial<Record<WildKey, WildList>> {
    const out: Partial<Record<WildKey, WildList>> = {};
    for (const k of WILD_KEYS) {
      const spec = this.wildOf(k);
      if (spec) out[k] = { spec: spec.map(w => (w && w !== '*' ? JSON.parse(JSON.stringify(w)) as Wild : w)), basis: basisOf(this.wildSource(k)) };
    }
    return out;
  }

  /** The fixed values of a list, for what `*` picks within (the pitches: every note, chords too) */
  private fixedOf(k: WildKey, spec: (Wild | null)[]): number[] {
    const out: number[] = [];
    this.wildSource(k).forEach((v, i) => { if (!spec[i]) out.push(...(Array.isArray(v) ? flatNotes(v as NoteArray) as number[] : [v as number])); });
    return out;
  }

  /** The velocity, channel or accent read at `tick`, a wildcard picked */
  valueAt(k: 'vel' | 'chan' | 'accent', tick: number): number {
    const list = this.getList(k) as number[];
    const v = wrapAt(list, tick);
    const spec = this.wildOf(k);
    const w = spec?.[((tick % list.length) + list.length) % list.length];
    return w ? pickWild(k, w, tick, this.fixedOf(k, spec!)) : v;
  }

  /** The channels a note at `tick` sounds on: one, or a group's every one */
  chansAt(tick: number): number[] {
    const spec = this.wildOf('chan'), n = this.chans.length;
    const w = spec?.[((tick % n) + n) % n];
    return isGroup(w) ? w.all : [this.valueAt('chan', tick)];
  }

  /** The note at `index` as it sounds at `tick`, a wildcard picked from the scale */
  noteAt(index: number, tick = index): NoteVal {
    const v = wrapAt(this.notes, index);
    const spec = this.wildOf('notes');
    const n = this.notes.length;
    const w = spec?.[((index % n) + n) % n];
    if (!w) return v;
    // the scale's notes; with none applied, the pitch classes of the fixed notes (the anchors aren't any)
    const fixed = this.fixedOf('notes', spec!);
    const ppo = this.appliedScale?.pitchesPerOctave || 12;
    const pc = (p: number) => ((Math.round(p) % ppo) + ppo) % ppo;
    const pcs = this.appliedScale ? new Set(this.appliedScale.degrees) : fixed.length ? new Set(fixed.map(pc)) : null;
    return pickWild('notes', w, tick, fixed, pcs ? p => pcs.has(pc(p)) : undefined);
  }

  /**
   * Everything that sounds for the note at `index` (of this view: call it on
   * sounding()), its other lists read at `tick`: the note with the notes the
   * intervals add, or its figure in their place. Times and gates in beats,
   * `at` from the note's onset. `rests` keeps silent steps (vel 0), for bake.
   */
  soundsAt(index: number, tick = index, legato = this.legato, sustain = this.sustain, rests = false): Sound[] {
    const out = this.soundsOnOne(index, tick, legato, sustain, rests);
    // a group of channels: each sound on every one of them
    const more = this.chansAt(tick).slice(1);
    return more.length ? out.flatMap(s => [s, ...more.map(chan => ({ ...s, chan }))]) : out;
  }

  /** soundsAt on the first channel of the place */
  private soundsOnOne(index: number, tick: number, legato: number, sustain: number | null, rests: boolean): Sound[] {
    const noteVal = this.noteAt(index, tick);
    const notes = Array.isArray(noteVal) ? flatNotes(noteVal as NoteArray) as number[] : [noteVal as number];
    const vel = accented(this.valueAt('vel', tick), this.accents.length ? this.valueAt('accent', tick) : 1);
    const time = wrapAt(this.timeIntervals, tick);
    const chan = this.valueAt('chan', tick);
    const art = this.gates.length ? wrapAt(this.gates, tick) : 1;   // the lengths list, at its own place
    const gateOf = (t: number, s = sustain, l = legato) => (s !== null ? s : t * l) * art;
    if (vel <= 0) return rests ? [{ at: 0, notes, vel: 0, chan, gate: gateOf(time) }] : [];
    const added = this.addedNotesAt(index, tick);
    const out: Sound[] = [];
    const fig = this.figureAt(tick);
    if (added.length) out.push({ at: 0, notes: added, vel: scaleVel(vel, this.intervalVel), chan, gate: gateOf(time), added: true });

    if (!fig) { out.unshift({ at: 0, notes, vel, chan, gate: gateOf(time) }); return out; }
    const steps = this.figureSteps(fig, notes, vel, chan, gateOf);
    // divide: squeezed into the note's time; insert and superimpose: as they are
    const span = steps.reduce((t, x) => t + x.dur, 0);
    const k = this.figureTime === 'divide' && span > 0 ? time / span : 1;
    steps.forEach(x => {
      const gate = isRunFigure(fig) ? gateOf(x.dur * k) : x.gate * k;
      if (x.vel > 0 || rests) out.push({ at: x.at * k, notes: x.notes, vel: x.vel, chan: x.chan, gate, figure: true });
    });
    return out;
  }

  /**
   * The beats the note at `index` takes in the flow, its other lists read at
   * `tick`: its time, or with an inserted figure the figure's length.
   */
  stepAt(index: number, tick = index): number {
    const time = wrapAt(this.timeIntervals, tick);
    if (this.figureTime !== 'insert' || this.valueAt('vel', tick) <= 0) return time;
    const fig = this.figureAt(tick);
    if (!fig) return time;
    return this.figureSteps(fig, [0], 1, 0, t => t).reduce((t, x) => t + x.dur, 0);
  }

  /** True when an inserted figure makes the flow's steps differ from the times */
  insertsFigures(): boolean {
    return this.figureTime === 'insert' && this.hasFigures();
  }

  /**
   * A figure's steps at their own times, from the note's onset, before
   * divide squeezes them: a run at figureDurs (equal steps for divide), a
   * garden slot at its own times, moved to land on the note. Rests at vel 0.
   */
  private figureSteps(fig: Figure, notes: number[], vel: number, chan: number, gateOf: (t: number, s?: number | null, l?: number) => number):
    { at: number; dur: number; notes: number[]; vel: number; chan: number; gate: number }[] {
    const out: { at: number; dur: number; notes: number[]; vel: number; chan: number; gate: number }[] = [];
    let at = 0;
    if (isRunFigure(fig)) {
      const durs = this.figureTime === 'divide' || !this.figureDurs.length ? [1] : this.figureDurs;
      const v = scaleVel(vel, this.figureVel);
      fig.forEach((step, k) => {
        const dur = Math.max(0, wrapAt(durs, k));
        out.push({
          at, dur, chan, gate: gateOf(dur),
          notes: notes.map(p => (step === null || step === 0 ? p : this.moveBy(p, step))),
          vel: step === null ? 0 : v,
        });
        at += dur;
      });
      return out;
    }
    // a garden slot: its bloom from its first note, moved to land on this one
    const src = figureSlot((fig as { slot: number }).slot)!.sounding();
    const first = flatNotes([src.notes[0]] as NoteArray) as number[];
    const from = Math.min(...first), to = Math.min(...notes);
    const scale = this.appliedScale;
    const deg = (p: number) => keyToDegree(p, scale!.degrees, scale!.pitchesPerOctave);
    const move = (p: number): number => {
      let n = scale
        ? degreeToKey(Math.round(deg(to)) + Math.round(deg(p)) - Math.round(deg(from)), scale.degrees, scale.pitchesPerOctave)
        : p - from + to;
      while (n > this.highestPossibleNote) n -= 12;
      while (n < this.lowestPossibleNote) n += 12;
      return n;
    };
    const peak = Math.max(1, ...src.velocities);   // its loudest note at figureVel of this one
    src.notes.forEach((nv, i) => {
      const v = wrapAt(src.velocities, i);
      const dur = wrapAt(src.timeIntervals, i);
      const ps = Array.isArray(nv) ? flatNotes(nv as NoteArray) as number[] : [nv as number];
      out.push({
        at, dur, notes: ps.map(move), chan: wrapAt(src.chans, i),
        vel: v > 0 ? scaleVel(v * vel / peak, this.figureVel) : 0,
        gate: gateOf(dur, src.sustain, src.legato),
      });
      at += dur;
    });
    return out;
  }

  /**
   * Write what the figures play into the notes, whatever their time: divided
   * and inserted figures become notes in the flow, superimposed ones are
   * merged into it (notes that start together become chords, and a long note
   * is cut where the next one starts; a tail past the end wraps to the start).
   * The intervals' notes are written in too. Lists that phase are first
   * played out until they come out even. False when there was nothing to bake.
   */
  bakeFigures(): boolean {
    if (!this.hasFigures() || this.notes.length === 0) return false;
    const n = this.notes.length;
    const m = this.figures.length;
    const length = Math.min((n * m) / gcd(n, m), bakeCap(n));
    const view = this.sounding();
    // everything that sounds, on one timeline
    const events: { at: number; notes: number[]; vel: number; chan: number; main: boolean }[] = [];
    let t = 0;
    for (let i = 0; i < length; i++) {
      view.soundsAt(i % n, i, this.legato, this.sustain, true).forEach(s =>
        events.push({ at: t + s.at, notes: s.notes, vel: s.vel, chan: s.chan, main: !s.added }));
      t += view.stepAt(i % n, i);
    }
    const total = t;
    if (total <= 0) return false;
    const EPS = 1e-6;
    events.forEach(e => { if (e.at >= total - EPS) e.at = e.at % total; if (total - e.at < EPS) e.at = 0; });
    events.sort((a, b) => a.at - b.at);
    const groups: (typeof events)[] = [];
    events.forEach(e => {
      const last = groups[groups.length - 1];
      if (last && Math.abs(last[0].at - e.at) < EPS) last.push(e); else groups.push([e]);
    });
    const notes: NoteVal[] = [], vels: number[] = [], times: number[] = [], chans: number[] = [];
    groups.forEach((g, k) => {
      const sounding = g.filter(e => e.vel > 0);
      const from = sounding.length ? sounding : g.slice(0, 1);   // a rest when nothing sounds here
      const pitches = [...new Set(from.flatMap(e => e.notes))].sort((a, b) => a - b);
      notes.push(pitches.length === 1 ? pitches[0] : pitches);
      vels.push(sounding.length ? Math.max(...sounding.map(e => e.vel)) : 0);
      chans.push((from.find(e => e.main) ?? from[0]).chan);
      const next = k + 1 < groups.length ? groups[k + 1][0].at : total;
      times.push(Math.round((next - g[0].at) * 1e9) / 1e9);
    });
    // a cycle that begins in silence (the first note a rest under a wrapped tail) still begins at 0
    if (groups[0][0].at > EPS) {
      notes.unshift(notes[notes.length - 1]); vels.unshift(0); chans.unshift(chans[0]);
      times.unshift(Math.round(groups[0][0].at * 1e9) / 1e9);
    }
    this.notes = notes; this.velocities = vels; this.timeIntervals = times; this.chans = chans;
    this.figures = [0];
    if (this.hasIntervals()) this.intervals = [0];
    return true;
  }

  /**
   * The kind new intervals take: true for diatonic. The kind most of the
   * list's intervals have; with none, diatonic when a scale is attached.
   */
  intervalKind(): boolean {
    const all = this.intervals.flatMap(ivArr);
    if (!all.length) return this.appliedScale !== null;
    return all.filter(isDiatonic).length * 2 >= all.length;
  }

  private randomInterval(): number {
    const pool = this.intervalKind() ? DIATONIC_INTERVALS : CHROMATIC_INTERVALS;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /** A random step: usually nothing, sometimes one interval, occasionally two */
  private randomIntervalStep(): IntervalVal {
    if (coin(0.5)) return 0;
    if (coin(0.15)) {
      const a = this.randomInterval();
      const b = this.randomInterval();
      return a === b ? a : [a, b].sort((x, y) => x - y);
    }
    return this.randomInterval();
  }

  /** Redraw every step. A pristine [0] list becomes a fresh list of 2–6 steps. */
  randIntervals(): this {
    const n = this.intervals.length > 1 ? this.intervals.length : 2 + Math.floor(Math.random() * 5);
    this.intervals = Array.from({ length: n }, () => this.randomIntervalStep());
    // a list of nothing but rests would be inaudible
    if (!this.hasIntervals()) this.intervals[n - 1] = this.randomInterval();
    return this;
  }

  /** Lengthen by one random step */
  addInterval(): this {
    this.intervals.push(this.randomIntervalStep());
    return this;
  }

  /** Shorten by one step */
  dropInterval(): this {
    if (this.intervals.length > 1) this.intervals.pop();
    return this;
  }

  /** Back to [0]: nothing added */
  resetIntervals(): this {
    this.intervals = [0];
    return this;
  }

  /**
   * Widen (or with a negative n, narrow) the intervals: each added note moves
   * further from (or closer to) its parent, above or below alike. In a stacked
   * step the k-th closest note moves k, so the stack's own spacing opens out
   * too ([3, 7] → [4, 9]) instead of the whole stack shifting. Narrowing stops
   * at 1, 2, 3… for the stack's notes; steps of 0 stay off.
   */
  incrementIntervals(n = 1): this {
    const widen = (ivs: number[]): number[] => {
      const order = ivs.map((_, i) => i).filter(i => ivs[i] !== 0)
        .sort((x, y) => Math.abs(widthOf(ivs[x])) - Math.abs(widthOf(ivs[y])));
      const out = [...ivs];
      order.forEach((i, rank) => {
        const c = countOf(ivs[i]);
        const mag = Math.max(rank + 1, Math.abs(c) + n * (rank + 1));
        out[i] = makeIv(isDiatonic(ivs[i]), Math.sign(c) * mag);
      });
      return out;
    };
    this.intervals = this.intervals.map(step =>
      Array.isArray(step) ? ivVal(widen(step)) : widen([step])[0],
    );
    return this;
  }

  rotateIntervals(n = 1): this {
    this.intervals = rotateArr(this.intervals, n);
    return this;
  }

  /**
   * Older saves counted every interval of a bloom in one unit, set by a
   * switch; written in that unit, they become intervals that carry their own.
   */
  adoptLegacyIntervals(diatonic: boolean): this {
    if (diatonic) {
      this.intervals = this.intervals.map(s => ivVal(ivArr(s).map(x => (isDiatonic(x) ? x : makeIv(true, x)))));
    }
    this.intervalsDiatonic = false;
    return this;
  }

  /**
   * Evener (true) or more uneven gaps between the chords, keeping the list's
   * length and the chords in order: one rest moves per press, from the widest
   * gap to the narrowest, or from a gap to another at random. The list is
   * taken round, so rests before the first chord belong to the last gap.
   */
  respaceIntervals(even: boolean): boolean {
    const st = this.intervals;
    const at = st.map((_, i) => i).filter(i => ivArr(st[i]).length);
    if (at.length < 2) return false;
    const L = st.length;
    const gaps = at.map((p, k) => ((at[(k + 1) % at.length] - p + L) % L) || L);
    let from: number, to: number;
    if (even) {
      const hi = Math.max(...gaps), lo = Math.min(...gaps);
      if (hi - lo < 2) return false;   // as even as whole steps allow
      from = pick(gaps.map((_, k) => k).filter(k => gaps[k] === hi));
      to = pick(gaps.map((_, k) => k).filter(k => gaps[k] === lo));
    } else {
      const roomy = gaps.map((_, k) => k).filter(k => gaps[k] > 1);
      if (!roomy.length) return false;
      from = pick(roomy);
      to = pick(gaps.map((_, k) => k).filter(k => k !== from));
    }
    gaps[from]--; gaps[to]++;
    const out: IntervalVal[] = [];
    at.forEach((p, k) => { out.push(st[p]); for (let r = 1; r < gaps[k]; r++) out.push(0); });
    // keep the first chord where it was
    this.intervals = rotateArr(out, at[0]);
    return true;
  }

  /**
   * One more voice in every chord (true), or one fewer (never fewer than one):
   * a new interval of the chord's own kind, from the consonant ones, on the
   * chord's side; thinning drops the widest.
   */
  thickenIntervals(more: boolean): boolean {
    let changed = false;
    this.intervals = this.intervals.map(s => {
      const ivs = ivArr(s);
      if (!ivs.length) return s;
      if (!more) {
        if (ivs.length < 2) return s;
        changed = true;
        const widest = ivs.reduce((w, iv) => (Math.abs(widthOf(iv)) > Math.abs(widthOf(w)) ? iv : w));
        return ivVal(ivs.filter(iv => iv !== widest));
      }
      const dia = isDiatonic(ivs[0]);
      const side = Math.sign(ivs.reduce((a, iv) => a + Math.sign(iv), 0)) || Math.sign(ivs[0]);
      const pool = (dia ? DIATONIC_INTERVALS : CHROMATIC_INTERVALS).filter(iv => Math.sign(iv) === side && !ivs.includes(iv));
      if (!pool.length) return s;
      changed = true;
      return ivVal([...ivs, pick(pool)]);
    });
    return changed;
  }

  /** Something to hear when the list is empty: a fifth below every fourth note */
  startIntervals(): this {
    this.intervals = [-7, 0, 0, 0];
    return this;
  }

  /**
   * Further apart (sparser) or closer together (denser): each step that adds
   * something gets one more rest after it, or one fewer if it has any.
   */
  spaceIntervals(more: boolean): this {
    const out: IntervalVal[] = [];
    const st = this.intervals;
    for (let i = 0; i < st.length; i++) {
      out.push(st[i]);
      if (!ivArr(st[i]).length) continue;
      let j = i + 1;
      while (j < st.length && !ivArr(st[j]).length) j++;
      const rests = j - i - 1;
      const keep = more ? rests + 1 : Math.max(0, rests - 1);
      for (let k = 0; k < keep; k++) out.push(0);
      // rests before the first step that adds something stay as they are
      i = j - 1;
    }
    this.intervals = out.length ? out : [0];
    return this;
  }

  /**
   * Write the added notes into `notes` as chords and reset the intervals.
   * When the lists phase, notes is first repeated until both come out even.
   */
  bakeIntervals(): this {
    if (!this.hasIntervals() || this.notes.length === 0) return this;
    const n = this.notes.length;
    const m = this.intervals.length;
    const length = Math.min((n * m) / gcd(n, m), bakeCap(n));
    this.notes = Array.from({ length }, (_, i) => {
      const noteVal = wrapAt(this.notes, i);
      const added = this.addedNotesAt(i);
      if (added.length === 0) return JSON.parse(JSON.stringify(noteVal)) as NoteVal;
      const parents = Array.isArray(noteVal) ? flatNotes(noteVal as NoteArray) as number[] : [noteVal as number];
      return [...parents, ...added].sort((a, b) => a - b);
    });
    this.intervals = [0];
    return this;
  }

  // ─── Storage ───────────────────────────────────────────────────────────────

  push(): this {
    const snapshot = this.clone();
    // Snapshots don't carry their own history — without this, every push clones
    // the entire existing stack and memory grows exponentially
    snapshot.stack = [];
    this.stack.push(snapshot);
    return this;
  }

  pop(): this {
    const top = this.stack.pop();
    if (top) this.import(top);
    return this;
  }

  // ─── Housekeeping ──────────────────────────────────────────────────────────

  enforceRange(): this {
    const originalNotes = JSON.parse(JSON.stringify(this.notes));

    const flat = flatNotes(this.notes) as number[];
    const newNotes = flat.map(note => {
      let n = note;
      while (n < this.lowestPossibleNote) n += 12;
      while (n > this.highestPossibleNote) n -= 12;
      return n;
    });

    this.velocities = this.velocities.map(vel => Math.max(0, Math.min(127, vel)));

    this.timeIntervals = this.timeIntervals.map(ti => (ti < MIN_TIME ? MIN_TIME : ti));
    this.chans = this.chans.map(ch => (ch > 15 ? 0 : ch));

    this.notes = newNotes as NoteArray;
    this.notes = matchNesting(flatNotes(this.notes) as number[], originalNotes);
    // velocities/chans keep their original lengths — wrapAt handles cycling at playback

    return this;
  }

  wrapToNotes(): this {
    this.velocities = this.notes.map((_, i) => wrapAt(this.velocities, i));
    this.timeIntervals = this.notes.map((_, i) => wrapAt(this.timeIntervals, i));
    this.chans = this.notes.map((_, i) => wrapAt(this.chans, i));
    return this;
  }

  // ─── Queries ───────────────────────────────────────────────────────────────

  dur(): number {
    if (this.timeIntervals.length === 0) return 0;
    if (this.insertsFigures()) return this.notes.reduce((sum: number, _: NoteVal, i: number) => sum + this.stepAt(i), 0);
    return this.notes.reduce((sum: number, _: NoteVal, i: number) => sum + wrapAt(this.timeIntervals, i), 0);
  }

  // ─── Fixed constraints ─────────────────────────────────────────────────────

  fixedDur: number | false = false;
  fixedDurMode: 'trim' | 'scale' = 'trim';
  fixedGrid: number | false = false;
  /** Two voices with the lock on: one pass held to the other voice's length, stretched, before each play. Set from outside; not saved. */
  heldDur: number | false = false;

  /** One pass of the notes in beats, from the start: each note's time, the time list read round when it's another length */
  passDur(): number {
    if (!this.timeIntervals.length) return 0;
    return roundTime(this.notes.reduce<number>((acc, _, i) => acc + wrapAt(this.timeIntervals, i), 0));
  }

  /**
   * Palette freezes, one per list. Each captures the bloom's palette when it's
   * switched on (the scale for pitch, the distinct durations, dynamic levels or
   * channels for the others) and, before each play, snaps anything off-palette
   * to its nearest value. Durations are compared by ratio.
   */
  frozen: Freezes = { ...NO_FREEZES };

  freeze(k: 'pitch' | 'time' | 'vel' | 'chan' | 'iv', on: boolean): this {
    if (k === 'pitch') this.frozen.pitch = on ? this.scale : false;
    else if (k === 'iv') this.frozen.iv = on && this.intervalPalette().length ? this.intervalPalette() : false;
    else this.frozen[k] = on && this.paletteOf(k).length ? this.paletteOf(k) : false;
    if (k === 'time') delete this.frozen.rhythm;   // frozen by hand: the durations in use, no named palette
    return this;
  }

  resolveFixed(): this {
    // rhythm palette first, so a frozen duration or grid still has the last word on time
    const ft = this.rhythmScale() ?? this.frozen.time;   // a locked palette spans its octaves, as a scale does
    if (ft) this.timeIntervals = this.timeIntervals.map(t => ft[nearestByRatio(ft, t)]);
    if (this.fixedDurMode === 'trim') {
      this._resolveFixedGrid();
      this._resolveFixedDur();
    } else {
      this._resolveFixedDur();
      this._resolveFixedGrid();
      if (typeof this.fixedDur === 'number') this.trimToDur(this.fixedDur);
    }
    // the other voice's length has the last word, so the two come round together
    if (typeof this.heldDur === 'number' && this.heldDur > 0) this.scaleToDur(this.heldDur);
    if (this.frozen.pitch) this.applyScale(this.frozen.pitch);
    const fv = this.frozen.vel;
    if (fv) this.velocities = this.velocities.map(v => (v === 0 ? 0 : fv[nearestLinear(fv, v)]));
    const fc = this.frozen.chan;
    if (fc) this.chans = this.chans.map(c => fc[nearestLinear(fc, c)]);
    const fi = this.frozen.iv;
    if (fi) {
      this.intervals = this.intervals.map(s => (ivArr(s).length === 0 ? s
        : JSON.parse(JSON.stringify(fi.reduce((best, o) => (ivDist(s, o) < ivDist(s, best) ? o : best), fi[0])))));
    }
    return this;
  }

  private _resolveFixedDur(): void {
    if (typeof this.fixedDur === 'number' && Number.isFinite(this.fixedDur) && this.fixedDur > 0) {
      if (this.fixedDurMode === 'scale') this.scaleToDur(this.fixedDur);
      else this.trimToDur(this.fixedDur);
    }
  }

  private _resolveFixedGrid(): void {
    if (this.fixedGrid !== false) this.quantize(this.fixedGrid as number);
  }

  // ─── Playback interface (consumed by scheduler) ────────────────────────────

  /**
   * The bloom as it sounds: a raga sounds each note in the form of the step it
   * takes next (fitByDirection), so its notes can differ from those written.
   * A light view over this bloom with only the notes replaced, the written
   * ones kept in `writtenNotes`; the bloom itself when nothing differs.
   */
  sounding(tick = 0): Bloom {
    const s = this.appliedScale;
    if (!s?.up || !s.down) return this;
    const fitted = fitByDirection(this.notes, i => wrapAt(this.velocities, tick + i) > 0, s);
    if (fitted.every((v, i) => v === this.notes[i])) return this;
    const view = Object.create(this) as Bloom;
    view.notes = fitted;
    view.writtenNotes = this.notes;
    return view;
  }

  /** The note written at i, when the bloom sounds a different one there (a view from sounding()) */
  writtenAt(i: number): number | null {
    const w = this.writtenNotes?.[i];
    return typeof w === 'number' && w !== this.notes[i] ? w : null;
  }

  /** Write what a raga sounds into the notes (see sounding()); false when nothing differs */
  bakeRaga(): boolean {
    const view = this.sounding();
    if (view === this) return false;
    this.notes = view.notes;
    return true;
  }

  // ─── Report ────────────────────────────────────────────────────────────────

}
