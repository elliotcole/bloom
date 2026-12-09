// Bloom's own verbs on passes of a take: each pass made into a bloom from what
// sounds in it (its own bloom's scale, key and ranges carried over), the verbs
// run on that, and the lists read back into notes in place of the pass. Passes
// that sound the same are worked once and get the same result, so a run of
// them can be changed as one, even by a verb that throws dice.

import { Bloom } from '../core/Bloom';
import type { NoteArray } from '../lib/arrays';
import { bloomFromJSON, bloomToJSON } from '../io/garden-io';
import type { BloomJSON } from '../io/garden-io';
import { clipBloom, clipOf, onsetsOf } from './ops';
import type { Clip } from './ops';
import type { Op, Pass, Perf, Voice } from './perf';

/** Onsets this close (ms) in time count as the same when passes are compared */
const SAME_MS = 10;

type ClipNote = Clip['notes'][number];

/** A clip's onsets, each chord's notes from the lowest up */
function onsetNotes(c: Clip): ClipNote[][] {
  return onsetsOf(c.notes).map(o => o.map(i => c.notes[i]).sort((a, b) => a.pitch - b.pitch));
}

/** When an onset starts: its first note */
const startOf = (o: ClipNote[]) => Math.min(...o.map(n => n.at));

/**
 * What sounds in a clip of one pass, as a bloom: `json` (the bloom the pass
 * played) for its scale, key and ranges, and the clip's onsets for its lists.
 * Intervals and figures are none, being in the notes already. Null with no notes.
 */
export function bloomOfClip(json: BloomJSON | undefined, c: Clip): Bloom | null {
  const os = onsetNotes(c);
  if (!os.length) return null;
  const b = json ? bloomFromJSON(json) : new Bloom();
  const at = os.map(startOf);
  b.notes = os.map(o => (o.length === 1 ? o[0].pitch : o.map(n => n.pitch))) as NoteArray;
  b.velocities = os.map(o => Math.max(...o.map(n => n.vel)));
  b.timeIntervals = at.map((t, k) => ((k + 1 < at.length ? at[k + 1] : c.length) - t) / 1000);
  b.chans = os.map(o => o[0].chan);
  b.intervals = [0];
  b.figures = [0];
  b.gates = [1];
  return b;
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 250; };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * A bloom back as notes, in place of the clip `was` of the pass numbered `id`,
 * sounding as Bloom would play it (soundsAt: its accents, wildcards, channel
 * groups, the notes its intervals add, its figures): the first onset where it
 * was, the rest by the flow of its steps (the pass ends at their sum). A note
 * as long as the note at its place was (else the pass's usual length); a
 * chord that kept its size keeps its proportions of loudness; what the
 * intervals and figures add lasts as Bloom holds it. A rest (velocity 0)
 * comes back as notes at velocity 0: silent, and kept. The pass names the
 * bloom, which comes with the clip.
 */
export function clipOfBloom(b: Bloom, was: Clip, id: number, timesWere?: number[]): Clip {
  const old = onsetNotes(was);
  const lead = old.length ? startOf(old[0]) : 0;
  const usual = median(was.notes.map(n => n.dur));
  const notes: ClipNote[] = [];
  // a time the verbs left alone keeps its onset exactly as this pass had it: a bloom's times are
  // seconds, and rounded, and passes worked as one differ by a few ms. `timesWere`: the bloom's
  // times before the verbs (absent: this pass's own gaps).
  const was0 = old.map(startOf);
  const gapWas = (k: number) => (timesWere ? timesWere[k] * 1000 : (k + 1 < was0.length ? was0[k + 1] : was.length) - was0[k]);
  let t = lead, untouched = true;
  b.notes.forEach((_, k) => {
    if (untouched && k < was0.length) t = was0[k];
    const then = old[k], top = then ? Math.max(...then.map(n => n.vel), 1) : 1;
    for (const s of b.soundsAt(k, k, b.legato, b.sustain, true)) {
      const ps = s.notes.map(p => clamp(p, 0, 127)).sort((x, y) => x - y);
      const vel = s.vel <= 0 ? 0 : clamp(s.vel, 1, 127);
      const at = t + s.at * 1000;
      if (s.added || s.figure) {
        for (const pitch of ps) notes.push({ at, dur: Math.max(1, s.gate * 1000), pitch, chan: s.chan, ix: k, pass: id, vel });
        continue;
      }
      // the note itself (on each channel of a group)
      const kept = then && then.length === ps.length;
      ps.forEach((pitch, i) => {
        const like = then?.[Math.min(i, then.length - 1)];
        notes.push({
          at, dur: like ? like.dur : usual, pitch, chan: s.chan, ix: k, pass: id,
          vel: vel > 0 && kept && ps.length > 1 ? clamp((vel * then[i].vel) / top, 1, 127) : vel,
        });
      });
    }
    const gap = Math.max(0, b.stepAt(k, k) * 1000);
    if (untouched && !(k < was0.length && k < (timesWere?.length ?? Infinity) && Math.abs(gap - gapWas(k)) < 0.01)) untouched = false;
    t += gap;
  });
  notes.sort((x, y) => x.at - y.at);
  const length = untouched && b.notes.length === was0.length ? was.length : t > 0 ? t : was.length;
  return { length, notes, passes: [{ id, at: 0, end: length, bloom: clipBloom(0) }], blooms: [bloomToJSON(b)] };
}

/** What makes two passes the same: their bloom and their onsets, near enough in time */
function sameness(bloom: number, c: Clip): string {
  const r = (ms: number) => Math.round(ms / SAME_MS);
  return JSON.stringify([bloom, r(c.length), onsetNotes(c).map(o => [r(startOf(o)), ...o.map(n => [n.pitch, n.vel])])]);
}

/**
 * The part of each pass from `from` up to `to` (a selection of notes): what the
 * verbs work on when they work on notes rather than whole passes. Each piece
 * keeps its pass's bloom, so its scale and ranges carry over; a piece
 * reworked becomes a pass of its own, its pass either side of it as it was.
 */
export function piecesOf(passes: Pass[], from: number, to: number): Pass[] {
  return passes.filter(s => s.end > from && s.at < to).map(s => ({ ...s, at: Math.max(s.at, from), end: Math.min(s.end, to) }));
}

/**
 * Verbs (`run`) on passes of a voice, as one op: each pass replaced by what
 * they make of it, the last first so the earlier ones are still where they
 * were. `blooms` is every bloom a pass can name; `voice`, the op's (none: every
 * voice and the clock). Null if no pass has notes.
 */
export function rework(p: Perf, blooms: BloomJSON[], passes: Pass[], run: (b: Bloom) => void, label: string, voice?: Voice): { op: Op; kinds: number } | null {
  // each kind of pass worked once: the bloom the verbs made of it, and its times before them
  const made = new Map<string, { b: Bloom; times: number[] } | null>();
  const ops: Op[] = [];
  for (const s of [...passes].sort((a, b) => b.at - a.at)) {
    const was = clipOf(p, s.at, s.end, s.voice);
    const key = sameness(s.bloom, was);
    let kind = made.get(key);
    if (kind === undefined) {
      const b = bloomOfClip(blooms[s.bloom], was);
      const times = b ? [...b.timeIntervals] : [];
      if (b) run(b);
      kind = b ? { b, times } : null;
      made.set(key, kind);
    }
    if (!kind) continue;
    // the same result for each, on its own timing where the verbs left the times alone
    const clip = clipOfBloom(kind.b, was, s.id, kind.times);
    ops.push({ op: 'insert', at: s.at, to: s.end, clip, ...(voice === undefined ? {} : { voice }) });
  }
  if (!ops.length) return null;
  return { op: { op: 'group', ops, label }, kinds: [...made.values()].filter(Boolean).length };
}
