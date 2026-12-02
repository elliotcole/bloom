// Takes — a performance recorded as it went out and as it looked, to be played
// again the same way, as often as wanted.
//
// Armed, a take starts on the first note that sounds (Bloom's, or a keyboard's
// played along). From then it keeps every MIDI message to the output with how
// far ahead it was sent, every message from a keyboard, what went to the tuning
// helper and the piano, and what the picture showed: the bloom, the garden,
// each note as it lit. Stopped, nothing more goes out; what's sounding holds
// ten seconds and is let go. Played, the same stream goes out again, a few ms
// behind its time so every message can be stamped exactly, and the picture
// follows it. Nothing is worked out again, so every playing is the same.

import type { Bloom } from '../core/Bloom';
import type { Garden } from '../garden';
import { bloomToJSON, bloomFromJSON } from '../io/garden-io';
import type { BloomJSON } from '../io/garden-io';
import { setMidiTap, onMidiMessage, isNoteOn } from './midi';
import type { MidiOutput } from './midi';
import { setTuningTap, tuningNow, setReplaying, replayHelper, replayPiano } from './tuningOut';
import { every, HIDDEN_LOOKAHEAD_MS, pageHidden } from './clock';
import { pictureLag } from './lag';
import { takeFrom, dueAfter, due } from './takeFrom';
import { takeToMusicXML } from '../io/musicxml';

const HOLD_MS = 10_000;        // what's sounding at the stop rings this long
const DELAY_MS = 40;           // a replay sends each message this far ahead of its time
const AHEAD_MS = 10;           // how far ahead of its time a message is handed to the output
const SAVE_EVERY_MS = 60_000;  // a take being recorded is kept this often, in case the page goes

/** Times are ms from the start of the take, when the message was sent (or arrived) */
export type TakeEvent =
  | [number, 'm', number[], number]      // MIDI out: the message, and how many ms ahead of its time it went
  | [number, 'h', number]                // to the tuning helper: the message (index in sysex)
  | [number, 'p', number]                // the piano's tuning: index in tables, -1 for 12-TET
  | [number, 'b', number, 0 | 1, 0 | 1]  // the view shows a bloom (index in blooms), traced, the session's own
  | [number, 'g', number]                // the garden strip (index in gardens)
  | [number, 'n', number, number]        // a note lights: index, tick
  | [number, 'x']                        // the lights go out
  | [number, 'a', GardenAnim, number]    // the garden animates (save / restore: the bloom's index)
  | [number, 'v', number]                // two voices: the other voice's view shows a bloom (index), -1 nothing
  | [number, 'w', number, number]        // a note of the other voice lights: index, tick
  | [number, 'y'];                       // the other voice's lights go out

export type GardenAnim = 'left' | 'right' | 'save' | 'restore';

export interface TakeFile {
  kind: 'bloom-take';
  version: 1;
  recordedAt: number;
  length: number;     // ms, the hold included
  ended: boolean;     // false: kept part way through (the page went while recording)
  saved?: boolean;    // written to a file
  blooms: BloomJSON[];
  gardens: { cursor: number; slots: number[] }[];   // bloom indices, -1 for an empty slot
  sysex: number[][];
  tables: number[][];
  events: TakeEvent[];
}

/** What a take needs from the page */
export interface TakeHost {
  /** What the view shows now, the session's bloom and garden (a take starts from them) */
  shown(): { bloom: Bloom; trace: boolean };
  session(): { bloom: Bloom; garden: Garden };
  /** Stop every loop and play */
  silence(): void;
  out(): MidiOutput | null;
  /** Playing back: the view shows a bloom (main: as the session's own), the garden, a note, the dark */
  show(b: Bloom, trace: boolean, main: boolean): void;
  garden(slots: (Bloom | null)[], cursor: number): void;
  light(index: number, tick: number): void;
  dark(): void;
  animate(kind: GardenAnim, b: Bloom | null): void;
  /** Two voices: the other voice's view shows a bloom (null: nothing), a note, the dark */
  other?: { show(b: Bloom | null): void; light(index: number, tick: number): void; dark(): void };
  /** Two voices: the other voice's bloom in view now, null with one bloom */
  otherShown?(): Bloom | null;
  /** Recording began or ended, playing began or ended */
  changed(): void;
}

/** paused: the take's clock stands still; resuming: it goes on, from where it paused, on the first note */
export type TakePhase = 'idle' | 'armed' | 'recording' | 'paused' | 'resuming' | 'ending' | 'playing';

let _host: TakeHost | null = null;
let _phase: TakePhase = 'idle';
let _take: TakeFile | null = null;   // the last take, recorded or loaded

export function initTakes(host: TakeHost): void {
  _host = host;
  setMidiTap(midiTap);
  setTuningTap(tuningTap);
  onMidiMessage(keyboardIn);
  void loadKept().then(t => { if (t && !_take) { _take = t; host.changed(); } });
}

export function takePhase(): TakePhase { return _phase; }
export function lastTake(): TakeFile | null { return _take; }
/** ms into the take being recorded or played */
export function takeElapsed(): number {
  if (_rec) return _rec.pausedAt ?? performance.now() - _rec.t0;
  if (_play) return Math.max(0, performance.now() - _play.T0 - DELAY_MS);
  return 0;
}

// ─── Recording ────────────────────────────────────────────────────────────────

class Recorder {
  readonly file: TakeFile;
  t0 = 0;
  /** Paused: ms into the take, where it goes on from; and what was sounding then (ch · 128 + note, and the channels with the pedal down) */
  pausedAt: number | null = null;
  held: { notes: number[]; pedals: number[] } = { notes: [], pedals: [] };
  private bloomIx = new Map<string, number>();
  private gardenIx = new Map<string, number>();
  private sysexIx = new Map<string, number>();
  private tableIx = new Map<string, number>();
  private savedAt = -Infinity;
  private kept = { events: 0, blooms: 0, gardens: 0, sysex: 0, tables: 0, parts: 0 };

  constructor() {
    this.file = {
      kind: 'bloom-take', version: 1, recordedAt: Date.now(), length: 0, ended: false,
      blooms: [], gardens: [], sysex: [], tables: [], events: [],
    };
  }

  at(ms: number): number { return Math.round((ms - this.t0) * 10) / 10; }

  add(e: TakeEvent): void {
    this.file.events.push(e);
    const now = performance.now();
    if (now - this.savedAt > SAVE_EVERY_MS) { this.savedAt = now; this.keepPart(); }
  }

  /** Keep what's new since last time, so a long take never copies itself whole */
  private keepPart(): void {
    const f = this.file, k = this.kept;
    const part: TakePart = {
      events: f.events.slice(k.events), blooms: f.blooms.slice(k.blooms), gardens: f.gardens.slice(k.gardens),
      sysex: f.sysex.slice(k.sysex), tables: f.tables.slice(k.tables),
    };
    this.kept = { events: f.events.length, blooms: f.blooms.length, gardens: f.gardens.length, sysex: f.sysex.length, tables: f.tables.length, parts: k.parts + 1 };
    keepPart(k.parts, part, { recordedAt: f.recordedAt, parts: k.parts + 1 });
  }

  /**
   * Paused at `at` ms: what was handed over to sound after it goes (the take
   * goes on from there, and they didn't sound). What's kept in case the page
   * goes is written again whole, at the next event.
   */
  cut(at: number): void {
    const f = this.file;
    f.events = f.events.filter(e => due(e) <= at);
    this.kept = { events: 0, blooms: 0, gardens: 0, sysex: 0, tables: 0, parts: 0 };
    this.savedAt = -Infinity;
  }

  bloom(b: Bloom): number { return intern(this.bloomIx, this.file.blooms, bloomToJSON(b)); }
  garden(g: Garden): number {
    return intern(this.gardenIx, this.file.gardens, { cursor: g.cursor, slots: g.slots.map(s => (s ? this.bloom(s) : -1)) });
  }
  sysexOf(msg: number[]): number { return intern(this.sysexIx, this.file.sysex, msg); }
  tableOf(freqs: number[]): number { return intern(this.tableIx, this.file.tables, freqs); }
}

function intern<T>(ix: Map<string, number>, list: T[], value: T): number {
  const key = JSON.stringify(value);
  let i = ix.get(key);
  if (i === undefined) { i = list.length; list.push(value); ix.set(key, i); }
  return i;
}

let _rec: Recorder | null = null;

/** Arm a take: it starts on the first note that sounds */
export function armTake(): void {
  if (_phase !== 'idle') return;
  _phase = 'armed';
  _host?.changed();
}

/** Disarm, or end the take: nothing more goes out, what's sounding holds and is let go */
export function stopTake(): void {
  if (_phase === 'armed') { _phase = 'idle'; _host?.changed(); return; }
  if ((_phase === 'paused' || _phase === 'resuming') && _rec) {
    // it ends where it paused: what sounded then holds, in the take, and is let go (here it was already)
    const file = finish(sorted(_rec.file), _rec.pausedAt ?? 0);
    _rec = null;
    _take = file;
    _phase = 'idle';
    keep(file);
    _host?.changed();
    return;
  }
  if (_phase !== 'recording' || !_rec) return;
  const rec = _rec;
  const end = performance.now() - rec.t0;
  _phase = 'ending';   // the tap lets nothing through now
  _host?.silence();
  const file = finish(sorted(rec.file), end);
  // a note handed over ahead of the stop, to sound after it: it isn't in the take, its own
  // note-off won't get out now, and all-notes-off isn't always honoured. Let go as it starts.
  const port = _host?.out();
  if (port) for (const [key, at] of sentAhead(rec.file, end)) port.send([0x80 | (key >> 7), key & 127, 0], rec.t0 + at + 1);
  _host?.changed();
  setTimeout(() => {
    // let go of what held, as the take does, and of anything else
    const out = _host?.out();
    if (out) {
      for (const e of file.events) if (e[1] === 'm' && e[0] >= end) out.send(e[2]);
      allOff(out);
    }
    _rec = null;
    _take = file;
    _phase = 'idle';
    keep(file);
    _host?.changed();
  }, HOLD_MS);
}

function begin(atMs: number): void {
  if (!_host) return;
  const rec = new Recorder();
  rec.t0 = atMs;
  _rec = rec;
  _phase = 'recording';
  stamp(rec, _host, 0);
  _host.changed();
}

/** Where the take starts (or goes on): the tuning, the garden, the bloom in view, at `at` ms */
function stamp(rec: Recorder, host: TakeHost, at: number): void {
  const { piano, helper } = tuningNow();
  rec.add([at, 'p', piano ? rec.tableOf(piano) : -1]);
  helper.forEach(m => rec.add([at, 'h', rec.sysexOf(m)]));
  const { bloom, garden } = host.session();
  rec.add([at, 'g', rec.garden(garden)]);
  const shown = host.shown();
  rec.add([at, 'b', rec.bloom(shown.bloom), shown.trace ? 1 : 0, shown.bloom === bloom ? 1 : 0]);
  const other = host.otherShown?.() ?? null;
  rec.add([at, 'v', other ? rec.bloom(other) : -1]);   // one bloom: -1, so a replay shows no second voice
}

// ─── Pausing: a take recorded in parts, one after another, as one ─────────────

/**
 * Pause the take: its clock stands still. Nothing more goes into it (play
 * what you like meanwhile), what was handed over to sound later doesn't
 * count, and what's sounding rings on here a while and is let go.
 */
export function pauseTake(): void {
  if (_phase !== 'recording' || !_rec) return;
  const rec = _rec;
  const at = performance.now() - rec.t0;
  _phase = 'paused';
  _host?.silence();
  const ahead = sentAhead(rec.file, at);
  rec.cut(at);
  rec.pausedAt = at;
  rec.held = sounding(rec.file.events, at);
  const port = _host?.out();
  if (port) for (const [key, t] of ahead) port.send([0x80 | (key >> 7), key & 127, 0], rec.t0 + t + 1);
  // what sounds rings on, as at a stop, then is let go (in the take it rings until the take goes on)
  const held = rec.held.notes;
  setTimeout(() => { const out = _host?.out(); if (out) for (const k of held) out.send([0x80 | (k >> 7), k & 127, 0]); }, HOLD_MS);
  _host?.changed();
}

/** Paused: go on with the take on the first note that sounds (again: don't, stay paused) */
export function resumeTake(): void {
  if (_phase === 'paused') _phase = 'resuming';
  else if (_phase === 'resuming') _phase = 'paused';
  else return;
  _host?.changed();
}

/** The take goes on at `atMs`, from where it paused: what was sounding then is let go just before */
function goOn(atMs: number): void {
  const rec = _rec;
  if (!rec || rec.pausedAt === null || !_host) return;
  const at = rec.pausedAt;
  rec.t0 = atMs - at;
  rec.pausedAt = null;
  _phase = 'recording';
  const before = Math.max(0, Math.round((at - 0.1) * 10) / 10);   // a note struck again as the take goes on isn't cut
  for (const k of rec.held.notes) rec.add([before, 'm', [0x80 | (k >> 7), k & 127, 0], 0]);
  for (const ch of rec.held.pedals) rec.add([before, 'm', [0xb0 | ch, 64, 0], 0]);
  rec.held = { notes: [], pedals: [] };
  stamp(rec, _host, at);
  _host.changed();
}

/** What's sounding at `end` ms: the notes (ch · 128 + note) and the channels with the pedal down */
function sounding(events: TakeEvent[], end: number): { notes: number[]; pedals: number[] } {
  const on = new Set<number>(), pedal = new Set<number>();
  events.filter(e => e[1] === 'm' && due(e) <= end).sort((a, b) => due(a) - due(b)).forEach(e => {
    const d = (e as [number, 'm', number[], number])[2];
    const st = d[0] & 0xf0, ch = d[0] & 0x0f;
    if (st === 0x90 && d[2] > 0) on.add(ch * 128 + d[1]);
    else if (st === 0x80 || st === 0x90) on.delete(ch * 128 + d[1]);
    else if (st === 0xb0 && d[1] === 123) [...on].filter(k => k >> 7 === ch).forEach(k => on.delete(k));
    else if (st === 0xb0 && d[1] === 64) { if (d[2] >= 64) pedal.add(ch); else pedal.delete(ch); }
  });
  return { notes: [...on], pedals: [...pedal] };
}

/** All-notes-off on every channel (straight to the output: past the tap, and into no take), the pedal lifted too if asked */
function allOff(out: MidiOutput, atMs?: number, pedal = false): void {
  for (let ch = 0; ch < 16; ch++) {
    if (pedal) out.send([0xb0 | ch, 64, 0], atMs);
    out.send([0xb0 | ch, 123, 0], atMs);
  }
}

/** Note-ons sent before `end` ms to sound after it: channel and pitch (ch · 128 + note), and when each sounds */
export function sentAhead(f: TakeFile, end: number): Map<number, number> {
  const ahead = new Map<number, number>();
  for (const e of f.events) {
    if (e[1] === 'm' && isNoteOn(e[2]) && due(e) > end) ahead.set((e[2][0] & 0x0f) * 128 + e[2][1], due(e));
  }
  return ahead;
}

function midiTap(data: number[], atMs: number | undefined): boolean {
  if (_phase === 'ending') return false;
  const now = performance.now();
  if (_phase === 'armed' && isNoteOn(data)) begin(Math.min(now, atMs ?? now));
  if (_phase === 'resuming' && isNoteOn(data)) goOn(Math.min(now, atMs ?? now));
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(now), 'm', [...data], Math.max(0, Math.round(((atMs ?? now) - now) * 10) / 10)]);
  return true;
}

/** A keyboard played along: its notes, pedal and the rest go into the take */
function keyboardIn(data: Uint8Array, atMs: number): void {
  const status = data[0] & 0xf0;
  if (status < 0x80 || status > 0xe0) return;   // clock, sysex and the like aren't played
  if (_phase === 'armed' && isNoteOn(data)) begin(Math.min(atMs, performance.now()));
  if (_phase === 'resuming' && isNoteOn(data)) goOn(Math.min(atMs, performance.now()));
  if (_phase === 'recording' && _rec) _rec.add([Math.max(0, _rec.at(atMs)), 'm', [...data], 0]);
}

function tuningTap(kind: 'helper' | 'piano', data: number[] | null): void {
  if (_phase !== 'recording' || !_rec) return;
  const t = _rec.at(performance.now());
  if (kind === 'helper') _rec.add([t, 'h', _rec.sysexOf(data!)]);
  else _rec.add([t, 'p', data ? _rec.tableOf(data) : -1]);
}

// what the picture does: the page calls these from the view as it changes
export function takeShown(b: Bloom, trace: boolean, main: boolean): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'b', _rec.bloom(b), trace ? 1 : 0, main ? 1 : 0]);
}
export function takeGarden(g: Garden): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'g', _rec.garden(g)]);
}
export function takeLit(index: number, tick: number): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'n', index, tick]);
}
export function takeDark(): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'x']);
}
export function takeAnimate(kind: GardenAnim, b: Bloom | null): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'a', kind, b ? _rec.bloom(b) : -1]);
}

/** A copy with the events in time order (a keyboard's arrive stamped a little earlier) */
function sorted(f: TakeFile): TakeFile {
  return { ...f, events: f.events.map((e, i) => [e, i] as const).sort((a, b) => a[0][0] - b[0][0] || a[1] - b[1]).map(x => x[0]) };
}

export function lastTime(f: TakeFile): number {
  return f.events.reduce((m, e) => Math.max(m, due(e)), 0);
}

/**
 * End a take at `end` ms: what would have sounded after it goes, what's
 * sounding then holds HOLD_MS and is released (the pedal lifted too)
 */
export function finish(f: TakeFile, end: number): TakeFile {
  const events = f.events.filter(e => due(e) <= end);
  const { notes, pedals } = sounding(events, end);
  const t = Math.round((end + HOLD_MS) * 10) / 10;
  for (const k of notes) events.push([t, 'm', [0x80 | (k >> 7), k & 127, 0], 0]);
  for (const ch of pedals) events.push([t, 'm', [0xb0 | ch, 64, 0], 0]);
  return { ...f, events, length: t, ended: true };
}

// ─── Playing a take ───────────────────────────────────────────────────────────

/** A replay: its start, its stop, and the notes it has handed to the output with no note-off yet (ch · 128 + note → when each sounds) */
let _play: { T0: number; stop: () => void; handed: Map<number, number> } | null = null;
let _gen = 0;

/**
 * Let go of what a replay leaves: a note-off now for every note it has
 * sounding, and for a note handed over ahead of its time (a loop's notes are,
 * a lookahead ahead) one as it starts. All-notes-off alone comes before
 * those, and some instruments and hosts ignore it anyway. Returns the time
 * of the last of them.
 */
function letGo(out: MidiOutput, handed: Map<number, number>, now: number): number {
  let last = now;
  for (const [key, at] of handed) {
    const off = [0x80 | (key >> 7), key & 127, 0];
    out.send(off, now);
    if (at > now) { out.send(off, at + 1); last = Math.max(last, at + 1); }
  }
  handed.clear();
  return last;
}

/** Two voices: what the other voice's view shows, a note of it, its dark */
export function takeOtherShown(b: Bloom | null): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'v', b ? _rec.bloom(b) : -1]);
}
export function takeOtherLit(index: number, tick: number): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'w', index, tick]);
}
export function takeOtherDark(): void {
  if (_phase === 'recording' && _rec) _rec.add([_rec.at(performance.now()), 'y']);
}

/** Play the last take from `fromMs` (the start by default); false if there's none */
export function playTake(fromMs = 0): boolean {
  const take = _take;
  if (!take || !_host || _phase !== 'idle') return false;
  _host.silence();
  _phase = 'playing';
  setReplaying(true);
  run(take, _host, fromMs);
  _host.changed();
  return true;
}

/** Playing: go on from `ms` instead (what sounds is let go, what's in force then is sent) */
export function seekTake(ms: number): void {
  if (!_play || !_take || !_host) return;
  _play.stop();
  _gen++;
  const out = _host.out(), now = performance.now();
  // let go of what sounds, and of what was already handed over, a little ahead (all-notes-off
  // no later than that: the take is sounding again by then)
  if (out) {
    letGo(out, _play.handed, now);
    allOff(out, now);
    allOff(out, now + DELAY_MS + AHEAD_MS);
  }
  run(_take, _host, ms);
  _host.changed();
}

function run(take: TakeFile, host: TakeHost, fromMs: number): void {
  const gen = ++_gen;
  const from = Math.max(0, Math.min(fromMs, take.length));
  const T0 = performance.now() - from;
  const blooms = new Map<number, Bloom>();
  const bloomAt = (i: number) => {
    let b = blooms.get(i);
    if (!b) { b = bloomFromJSON(take.blooms[i]); blooms.set(i, b); }
    return b;
  };
  const later = (atMs: number, fn: () => void) => setTimeout(() => { if (_gen === gen) fn(); }, Math.max(0, atMs - performance.now()));
  const ev = take.events;
  const handed = new Map<number, number>();
  // a MIDI message to the output at its time, the notes it leaves sounding kept for the stop
  const send = (out: MidiOutput | null, m: number[], atMs: number) => {
    const st = m[0] & 0xf0, key = (m[0] & 0x0f) * 128 + m[1];
    if (isNoteOn(m)) handed.set(key, atMs);
    else if (st === 0x80 || st === 0x90) handed.delete(key);
    else if (st === 0xb0 && m[1] === 123) [...handed.keys()].filter(k => k >> 7 === (m[0] & 0x0f)).forEach(k => handed.delete(k));
    out?.send(m, atMs);
  };
  let i = 0;
  if (from > 0) {
    // what's in force at that moment, then on from there
    const at = take.events.length ? takeFrom(take, from) : null;
    if (at) {
      const out = host.out(), start = T0 + DELAY_MS + from;
      at.midi.forEach(m => out?.send(m, start - 1));
      if (at.piano !== undefined) replayPiano(at.piano < 0 ? null : take.tables[at.piano]);
      at.helper.forEach(m => replayHelper(m, start - 1));
      host.dark();
      if (at.garden !== null) { const g = take.gardens[at.garden]; host.garden(g.slots.map(s => (s < 0 ? null : bloomAt(s))), g.cursor); }
      if (at.shown) host.show(bloomAt(at.shown[0]), at.shown[1] === 1, at.shown[2] === 1);
      if (at.other !== null) host.other?.show(at.other < 0 ? null : bloomAt(at.other));
      for (const k of dueAfter(take, at, from)) { const e = ev[k] as [number, 'm', number[], number]; send(out, e[2], T0 + DELAY_MS + e[0] + e[3]); }
      i = at.index;
    }
  }
  const tick = () => {
    const now = performance.now() - T0;
    const out = host.out();
    const ahead = pageHidden() ? HIDDEN_LOOKAHEAD_MS : AHEAD_MS;
    while (i < ev.length && ev[i][0] <= now + ahead) {
      const e = ev[i++];
      const at = T0 + DELAY_MS + e[0];
      switch (e[1]) {
        case 'm': send(out, e[2], at + e[3]); break;
        case 'h': replayHelper(take.sysex[e[2]], at); break;
        case 'p': replayPiano(e[2] < 0 ? null : take.tables[e[2]]); break;   // before the notes after it, as it went
        case 'b': { const [, , ix, trace, main] = e; later(at, () => host.show(bloomAt(ix), trace === 1, main === 1)); break; }
        case 'g': { const g = take.gardens[e[2]]; later(at, () => host.garden(g.slots.map(s => (s < 0 ? null : bloomAt(s))), g.cursor)); break; }
        case 'n': { const [, , ix, t] = e; later(at + pictureLag(out), () => host.light(ix, t)); break; }
        case 'x': later(at, () => host.dark()); break;
        case 'a': { const [, , kind, ix] = e; later(at, () => host.animate(kind, ix < 0 ? null : bloomAt(ix))); break; }
        case 'v': { const ix = e[2]; later(at, () => host.other?.show(ix < 0 ? null : bloomAt(ix))); break; }
        case 'w': { const [, , ix, t] = e; later(at + pictureLag(out), () => host.other?.light(ix, t)); break; }
        case 'y': later(at, () => host.other?.dark()); break;
      }
    }
    if (i >= ev.length && now > take.length + DELAY_MS + 50) stopPlaying();
  };
  _play = { T0, stop: every(5, tick), handed };
  tick();
}

export function stopPlaying(): void {
  if (!_play) return;
  _play.stop();
  const handed = _play.handed;
  _play = null;
  _gen++;
  const out = _host?.out();
  if (out) {
    const now = performance.now();
    const last = letGo(out, handed, now);
    allOff(out, undefined, true);
    if (last > now) allOff(out, last, true);   // and again once the last note handed ahead has started
  }
  _phase = 'idle';
  setReplaying(false);
  _host?.changed();
}

// ─── Files ────────────────────────────────────────────────────────────────────

export function saveTakeFile(): boolean {
  if (!_take) return false;
  _take.saved = true;
  keep(_take);
  download(new Blob([JSON.stringify(_take)], { type: 'application/json' }), `${takeName(_take)}.bloomtake`);
  return true;
}

/** The last take written out as a score for piano (io/musicxml); the number of bars, or 0 with no take */
export function saveTakeScore(): number {
  if (!_take) return 0;
  const xml = takeToMusicXML(_take);
  download(new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }), `${takeName(_take)}.musicxml`);
  return xml.split('<measure ').length - 1;
}

const takeName = (t: TakeFile) => `take-${new Date(t.recordedAt).toISOString().slice(0, 16).replace(/T/, '-').replace(/:/g, '')}`;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Make a take read from a file the last take (one cut short is ended where it stops) */
export function useTake(t: TakeFile): void {
  if (_phase === 'playing') stopPlaying();
  _take = { ...(t.ended ? t : finish(t, lastTime(t))), saved: true };
  keep(_take);
  _host?.changed();
}

export function loadTakeFile(done: (err?: string) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.bloomtake,.json,application/json';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) { done(); return; }
    file.text().then(text => {
      const t = JSON.parse(text) as TakeFile;
      if (t.kind !== 'bloom-take' || t.version !== 1 || !Array.isArray(t.events)) throw new Error('not a take');
      useTake(t);
      done();
    }).catch(err => done(`load failed: ${(err as Error).message}`));
  };
  input.click();
}

// ─── Kept in the browser (IndexedDB): the last take survives a reload ───────

const DB = 'bloom-takes', STORE = 'takes', KEY = 'last';

let _db: Promise<IDBDatabase> | null = null;
/** The one connection, opened at first use (a failed open is tried again) */
function db(): Promise<IDBDatabase> {
  return _db ??= openDb().catch(err => { _db = null; throw err; });
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function keep(f: TakeFile): void {
  db().then(d => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(f, KEY);
    tx.objectStore(STORE).delete(IDBKeyRange.bound('rec', 'rec\uffff'));   // a take being recorded, now whole
  }).catch(() => { /* best effort */ });
}

/** A take being recorded is kept in parts: what came since the last */
type TakePart = Pick<TakeFile, 'events' | 'blooms' | 'gardens' | 'sysex' | 'tables'>;

function keepPart(n: number, part: TakePart, head: { recordedAt: number; parts: number }): void {
  db().then(d => {
    const tx = d.transaction(STORE, 'readwrite');
    if (n === 0) tx.objectStore(STORE).delete(IDBKeyRange.bound('rec', 'rec\uffff'));
    tx.objectStore(STORE).put(part, `rec-part-${n}`);
    tx.objectStore(STORE).put(head, 'rec-head');
  }).catch(() => { /* best effort */ });
}

function get<T>(d: IDBDatabase, key: string): Promise<T | null> {
  return new Promise(res => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => res((r.result as T | undefined) ?? null);
    r.onerror = () => res(null);
  });
}

/** The last take; or one the page went in the middle of, if that's newer */
export async function loadKept(): Promise<TakeFile | null> {
  try {
    const d = await db();
    const last = await get<TakeFile>(d, KEY);
    const head = await get<{ recordedAt: number; parts: number }>(d, 'rec-head');
    if (!head || (last && last.recordedAt >= head.recordedAt)) return last;
    const f: TakeFile = {
      kind: 'bloom-take', version: 1, recordedAt: head.recordedAt, length: 0, ended: false,
      blooms: [], gardens: [], sysex: [], tables: [], events: [],
    };
    for (let i = 0; i < head.parts; i++) {
      const p = await get<TakePart>(d, `rec-part-${i}`);
      if (!p) break;
      f.events.push(...p.events); f.blooms.push(...p.blooms); f.gardens.push(...p.gardens);
      f.sysex.push(...p.sysex); f.tables.push(...p.tables);
    }
    if (!f.events.length) return last;
    const t = finish(sorted(f), lastTime(f));
    keep(t);
    return t;
  } catch {
    return null;
  }
}

/** h:mm:ss (or m:ss) */
export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
