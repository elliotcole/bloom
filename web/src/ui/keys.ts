// Full keyboard handler — mirrors bloom keystroke controller.scd

import { carryLinks, linkNow, linkState, LINK_KEYS } from '../core/voiceLinks';
import type { LinkKey, LinkState } from '../core/voiceLinks';
import { Bloom } from '../core/Bloom';
import {
  alterText, alterationsOf, breezeAlterations, clearAlterations, commaOf, isAltered, toggleAlterations, editable, oneOneOnto, rebase, rotateAlterations, stepAlterations,
} from '../lib/tuning';
import type { CommaId, Tuning } from '../lib/tuning';
import type { LayerKey, ListKey, NoteEvent, IntervalVal, Holds } from '../core/Bloom';
import {
  MODE_KEYS, KEY_OF_MODE, MODE_TAG, MODE_NAME, LIST_OF_MODE, LAYER_OF_MODE, LAYER_NAME, LAYER_TAG, LIST_VERBS, LIST_MODE_KEYS, TUNING_KEYS, TUNING_HINT,
  FREEZE_ITEMS, FREEZE_KEYS, findModeKey, passesHome, own,
} from './modeKeys';
import type { ListMode, ListCtx, TuningCtx, FreezeCtx, FreezeItem, SelectCtx } from './modeKeys';
import { SELECT_KEYS, SELECT_HINT } from './modeKeys';
import { flatNotes } from '../lib/arrays';
import { Garden } from '../garden';
import type { MidiOutput } from '../audio/midi';
import type { CueContext } from './cues';
import { formatIntervals, parseIntervals } from '../lib/intervals';
import { formatFigures, parseFigures, FIGURE_TIMES } from '../lib/figures';
import type { FigureTime, Figure } from '../lib/figures';
import type { TyperField } from './listTyper';
import { formatNoteVal, parseFloatList, parseNoteScalar, parseNoteToken, tokenizeNotes } from './bloomEditor';
import { WILD_KEYS, groupWords, readWild, wildText } from '../core/wild';
import type { Wild, WildKey } from '../core/wild';
import { spellOctave } from '../lib/numbers';
import { playOnce, isLooping, updateLooper, isPulsing, updatePulsar, isGardenLooping, isGardenPulsing, beatsToMs, parkLooper, unparkLooper, setParkedBloom, isParkedLooping, stopParked, startParkedInStep, nextMeeting, } from '../audio/scheduler';
import type { VizMode } from './theme';
import { findHome, isModifierKey, isViewKey, keyChar } from './homeKeys';
import { sameSlots, slotsOf, undoGardenStep } from './gardenHistory';
import type { GardenStep } from './gardenHistory';
import type { HomeCtx } from './homeKeys';
import { autosaveGarden } from '../io/garden-io';
import { onScreenSlot } from './onScreen';
import type { OnScreen } from './onScreen';
import type { Shift } from '../audio/playhead';
import { BloomVisualization } from './visualization';
import { GardenVisualization } from './gardenVisualization';
import { Display } from './display';
import { Notice, snap, sameSnap, describeChange } from './notice';
import { extractSelection, mergeSelection, typedAsWritten } from './selection';
import {
  applyTuning, tuningKey, tuningLibrary, stepTuning, originalTuning,
  hold, heldForBloom, holdRoot, isHeld, release, setHeldTuning, soundingRoot, soundingTuning,
} from '../audio/tuningOut';
import { spell } from '../lib/numbers';
import { worldColor, worldHues, worldOf } from './worlds';
import { lengthsText } from './orrery';
import { type Clip, clipOf, anchorOf, placesOf, shifted, pastedAt } from './pastePlan';
import { figureOn, firstPitch } from './pasteFigure';
import { scaleKey, scaleTitle } from '../lib/scales';
import { parseBeats, ratioText } from '../lib/rhythms';

/** A step back in the undo history: the bloom, what was pinned, the freezes in force, and the garden's slots when the step changed them */
interface HistoryEntry { bloom: Bloom; pins: number[]; holds: Holds; garden?: GardenStep }

// ─── App state ────────────────────────────────────────────────────────────────

const words = (t: string) => t.trim().split(/\s+/).filter(Boolean);
/** A whole number from lo to hi, or null */
const intIn = (lo: number, hi: number) => (t: string) => (/^\d+$/.test(t) && +t >= lo && +t <= hi ? +t : null);
const oneInt = (lo: number, hi: number, label: string) => (t: string) => intIn(lo, hi)(t) ?? `${label}: "${t}" isn't a whole number ${lo}–${hi}, a range (30-60) or *`;
/** An accent: a ratio above 0, up to 4 */
const ratioIn = (t: string) => { const v = Number(t); return /^[\d.]+$/.test(t) && v > 0 && v <= 4 ? v : null; };

/** The accents as text, wildcards as typed, and how to set them from text */
export function accentsAsText(b: Bloom): { text: string; set: (text: string) => string | null } {
  return {
    text: wildText(b.accents, b.wildOf('accent'), String),
    set: t => {
      const r = readWild('accent', words(t), x => ratioIn(x) ?? `accents are ratios above 0 (up to 4): 1 as it is, 1.4 louder, 0.6 softer; a range (0.6-1.4) or *`, ratioIn);
      if (typeof r === 'string') return r;
      b.accents = r.values; b.setWild('accent', r.spec);
      return null;
    },
  };
}

/** The lists that may hold wildcards, by list */
const WILD_OF_LIST: Partial<Record<ListKey, WildKey>> = { notes: 'notes', vel: 'vel', chan: 'chan', accent: 'accent' };

/** A bloom's list as text to type over, and how to set it from text (returning a problem, or null) */
function listAsText(b: Bloom, m: ListMode): { text: string; set: (text: string) => string | null } {
  switch (m) {
    case 'pitch': return {
      text: wildText(b.notes, b.wildOf('notes'), formatNoteVal, spellOctave, '  '),
      set: t => {
        const r = readWild('notes', tokenizeNotes(t), x => parseNoteToken(x) ?? `Invalid note: "${x}"`, parseNoteScalar);
        if (typeof r === 'string') return r;
        b.notes = r.values as typeof b.notes; b.setWild('notes', r.spec);
        return null;
      },
    };
    case 'time': return {
      text: b.timeIntervals.join(' '),
      set: t => { const r = parseFloatList(t); if (r.error) return r.error; b.timeIntervals = r.values; return null; },
    };
    case 'vel': return {
      text: wildText(b.velocities, b.wildOf('vel'), String),
      set: t => {
        const r = readWild('vel', words(t), oneInt(0, 127, 'velocity'), intIn(0, 127));
        if (typeof r === 'string') return r;
        b.velocities = r.values; b.setWild('vel', r.spec);
        return null;
      },
    };
    case 'chan': return {
      text: wildText(b.chans, b.wildOf('chan'), String),
      set: t => {
        const r = readWild('chan', groupWords(t), oneInt(0, 15, 'channel'), intIn(0, 15));
        if (typeof r === 'string') return r;
        b.chans = r.values; b.setWild('chan', r.spec);
        return null;
      },
    };
    case 'fig': return {
      // none yet: a 0 for each note to type over
      text: b.hasFigures() ? formatFigures(b.figures) : b.notes.map(() => '0').join(' '),
      set: t => { const r = parseFigures(t); if (r.error) return r.error; b.figures = r.list; return null; },
    };
    case 'iv': return {
      // none yet: a dot for each note to type over
      text: b.hasIntervals() ? formatIntervals(b.intervals) : b.notes.map(() => '.').join(' '),
      set: t => { const r = parseIntervals(t); if (r.error) return r.error; b.intervals = r.list; return null; },
    };
  }
}

/**
 * The fields the line carries after a list, and how to set them from what
 * was typed (returning a problem, or null): figures say how they take their
 * time, their durations and velocity; intervals the velocity of the notes
 * they add.
 */
function listFields(b: Bloom, m: ListMode): { fields: TyperField[]; check: (values: string[]) => string | null; set: (values: string[]) => void } | null {
  const pct = (v: string) => { const n = Number(v.trim().replace(/%$/, '')); return Number.isInteger(n) && n >= 1 && n <= 200 ? n : null; };
  const pctProblem = 'vel %: a whole number, 1 to 200 (100 as loud as the note)';
  if (m === 'fig') return {
    fields: [
      { kind: 'choice', label: 'time', options: FIGURE_TIMES, value: b.figureTime },
      { kind: 'text', label: 'durations', value: b.figureDurs.join(' '), size: 10, when: v => v[0] !== 'divide' },
      { kind: 'text', label: 'vel %', value: String(b.figureVel), size: 3 },
    ],
    check: v => {
      if (v[0] !== 'divide') {
        const r = parseFloatList(v[1]);
        if (r.error) return `durations: ${r.error}`;
        if (!r.values.length || r.values.some(x => !(x > 0))) return 'durations: beats above 0, one for each step (they cycle)';
      }
      return pct(v[2]) === null ? pctProblem : null;
    },
    set: v => {
      b.figureTime = v[0] as FigureTime;
      if (v[0] !== 'divide') b.figureDurs = parseFloatList(v[1]).values;
      b.figureVel = pct(v[2])!;
    },
  };
  if (m === 'iv') return {
    fields: [{ kind: 'text', label: 'vel %', value: String(b.intervalVel), size: 3 }],
    check: v => (pct(v[0]) === null ? pctProblem : null),
    set: v => { b.intervalVel = pct(v[0])!; },
  };
  // an experiment: articulation as a list, each note's length against the usual, cycling at its own length
  if (m === 'time') return {
    fields: [{ kind: 'text', label: 'lengths', value: b.gates.join(' '), size: 14 }],
    check: v => {
      const r = parseFloatList(v[0]);
      if (r.error) return `lengths: ${r.error}`;
      return !r.values.length || r.values.some(x => !(x > 0) || x > 16) ? 'lengths: each note\'s length against the usual, above 0 (1 as it is, 0.3 short, 2 ringing on); they cycle' : null;
    },
    set: v => { b.gates = parseFloatList(v[0]).values; },
  };
  return null;
}

export interface KeyHandlerState {
  bloom: Bloom;
  garden: Garden;
  out: MidiOutput | null;
  viz: BloomVisualization | null;
  gardenViz: GardenVisualization | null;
  display: Display | null;
  cancelLastPlay: (() => void) | null;
  fullHelpToggleFn: (() => void) | null;
  fullHelpCloseFn: (() => void) | null;
  consoleToggleFn: (() => void) | null;
  consoleShowFn: (() => void) | null;
  consoleClearFn: (() => void) | null;
  pedalDown: boolean;
  recordDotEl: HTMLElement | null;
  editorOpenFn: (() => void) | null;
  paletteOpenFn: (() => void) | null;
  /** Called when opt+1–9 changes the visualization mode. */
  setVizModeFn: ((mode: VizMode) => void) | null;
  /** Called after every refresh, so the tuning editor follows the bloom */
  afterRefreshFn?: () => void;
  /** The tuning view (T) */
  /** ↵ in a list mode: type the list (main.ts gives it the line to type on) */
  typeList?: (label: string, text: string, commit: (text: string, complete: boolean, values: string[]) => string | null, fields?: TyperField[]) => void;
  /** d: the pattern palette over a list of `n`; `bake` writes it out and returns what's wrong, or null */
  pickPattern?: (title: string, n: number, last: string | null, bake: (spec: string) => string | null) => void;
  /** l in tuning mode: the tuning menu (ui/tuningPicker.ts) */
  pickTuning?: () => void;
  /** k in time mode: duration palettes and rhythm cells (ui/rhythmPicker.ts) */
  pickRhythm?: () => void;
  /** Two voices: the view of the other voice, drawn dimmed over the main one */
  ghost?: BloomVisualization | null;
  tuningView?: {
    toggle(): void; close(): void; isOpen(): boolean;
    /** the alterations palette's comma, and the slices selected on the pie */
    comma(): CommaId; picked(): number[]; clearPick(): void;
  };
}

export function createKeyHandler(state: KeyHandlerState) {
  let _previewResetId: ReturnType<typeof setTimeout> | null = null;
  /** Temporary bloom used for loop-cycle display; reused across cycles to avoid allocation */
  let _loopDisplayBloom: Bloom | null = null;

  /** The loop's display: each cycle's lists as they phase, shown on a reused bloom */
  function loopCycle(vel: number[], time: number[], chan: number[], intervals: IntervalVal[], figures: Figure[]): void {
    if (!_loopDisplayBloom) _loopDisplayBloom = new Bloom();
    _loopDisplayBloom.import(state.bloom);
    _loopDisplayBloom.velocities    = vel;
    _loopDisplayBloom.timeIntervals = time;
    _loopDisplayBloom.chans         = chan;
    _loopDisplayBloom.intervals     = intervals;
    _loopDisplayBloom.figures       = figures;   // they drift too: the marks follow
    state.viz?.setBloom(_loopDisplayBloom, false);
  }

  function setClean(on: boolean) {
    document.body.classList.toggle('clean', on);
    state.viz?.setClean(on);
    if (!on) status('clean view off');
  }

  // ─── Undo history and notices ───────────────────────────────────────────────
  // Every change that reaches refresh() is recorded, so cmd-z steps back one
  // change at a time and cmd-shift-z forward again. The notice shows what the
  // key did and, from the same before/after comparison, what it changed.
  const HISTORY_MAX = 300;
  // each step remembers the pins with the bloom: a key can move them (events
  // added before a pin), and undo must put them back on the same events
  const _undo: HistoryEntry[] = [];
  // what the asking keys offered last time: } (split at home, divide in time mode), " and S
  // two voices, linked (F k; see carryToOther): all of LINK_KEYS or none
  const _links = new Set<LinkKey>();
  let _linkSeen: { voice: string; state: LinkState } | null = null;
  const _memo = { splitSlices: 2, repeatTimes: 2, chunks: 3, fitTo: 8, every: 2, roundIn: 12 };

  /**
   * Ask how many (2 to `max`, offering the last answer), then do it; `act`
   * returns what to say. A selection the key was working on is lifted out
   * again when the answer comes, so the count applies to those events alone.
   */
  function askCount(e: KeyboardEvent, label: string, last: number, act: (n: number) => string, max = 16, min = 2): boolean {
    if (!state.typeList) return false;
    e.preventDefault();   // the line takes focus now: the key mustn't land in it
    const hi = Math.max(min, Math.floor(max));
    const w = _working;
    state.typeList(label, String(Math.min(last, hi)), text => {
      const n = Number(text.trim());
      if (!Number.isInteger(n) || n < min || n > hi) return `a whole number, ${min} to ${hi}`;
      relift(w);
      const msg = act(n);
      status(msg);
      refresh(msg);
      return null;
    });
    return true;
  }


  /** Ask a length in beats (4, 2.5, 3/2), offering `now`, then do it; `act` returns what to say */
  function askBeats(e: KeyboardEvent, label: string, now: number, act: (beats: number) => string): boolean {
    if (!state.typeList) return false;
    e.preventDefault();
    const w = _working;
    state.typeList(label, ratioText(now), text => {
      const v = parseBeats(text);
      if (v === null || v < 0.02 || v > 4096) return 'a length in beats: 4, 2.5, 3/2';
      relift(w);
      const msg = act(v);
      status(msg);
      refresh(msg);
      return null;
    });
    return true;
  }

  /** The selection a key was working on, lifted out again when its answer comes (the key's own lift has been put back by then) */
  function relift(w: typeof _working): void {
    if (!w || _working || !w.sel.every(i => i < state.bloom.notes.length)) return;
    const full = snapshotOf(state.bloom);
    _working = { ...w, full, extracted: extractSelection(full, w.sel) };
    state.bloom.import(_working.extracted);
  }

  // ─── Patterns (d) ───────────────────────────────────────────────────────────
  // d opens the palette over what the key reaches (whole notes at home, a list
  // mode's list, so the pitches alone in pitch mode) and bakes the one chosen;
  // D bakes the last again.
  let _lastPattern: string | null = null;

  /** d / D on `k` ('events': whole notes). `title` names what's read, `tag` starts what's said */
  function patternKey(e: KeyboardEvent, k: ListKey | 'events', again: boolean, title: string, tag = ''): void {
    const bake = (spec: string) => (k === 'events' ? state.bloom.bakeEvents(spec) : state.bloom.bakeList(k, spec));
    const said = (spec: string) => `${tag}pattern ${spec}`;
    if (again) {
      if (!_lastPattern) { status(`${tag}no pattern yet: d opens the palette`); return; }
      const wrong = bake(_lastPattern);
      if (wrong) { status(`${tag}${_lastPattern}: ${wrong}`); return; }
      status(said(_lastPattern));
      refresh(said(_lastPattern));
      return;
    }
    if (!state.pickPattern) return;
    e.preventDefault();   // the palette takes focus now: the key mustn't land in it
    const n = k === 'events' ? state.bloom.notes.length : state.bloom.getList(k).length;
    const w = _working;
    state.pickPattern(title, n, _lastPattern, spec => {
      relift(w);
      const wrong = bake(spec);
      if (wrong) {
        if (_working) { state.bloom.import(_working.full); _working = null; }
        return wrong;
      }
      _lastPattern = spec;
      status(said(spec));
      refresh(said(spec));
      return null;
    });
  }

  const _redo: HistoryEntry[] = [];
  const snapshotOf = (b: Bloom) => b.snapshot();
  let _prevBloom = snapshotOf(state.bloom);
  let _prevSnap = snap(state.bloom);
  let _prevPins: number[] = [];   // the pins that go with _prevBloom
  let _prevHolds = state.bloom.holds();   // and the freezes: undo puts back the palettes a verb moved (a tempo change, a transposition)
  // the garden's slots as last recorded, and where its cursor was: a save, insert or delete is a step too (gardenHistory.ts)
  let _prevGarden = slotsOf(state.garden);
  let _prevCursor = state.garden.cursor;
  const vizArea = document.getElementById('viz-area');
  const _notice = vizArea ? new Notice(vizArea) : null;

  /** Record the current state; returns what changed since the last one ('' if nothing) */
  function record(): string {
    const now = snap(state.bloom);
    const slots = slotsOf(state.garden);
    const garden: GardenStep | undefined = sameSlots(slots, _prevGarden) ? undefined : { before: _prevGarden, after: slots, cursor: _prevCursor };
    _prevGarden = slots;
    _prevCursor = state.garden.cursor;
    if (sameSnap(now, _prevSnap)) {
      // the garden alone changed (a save, a delete): a step of its own, the bloom as it is
      if (garden) {
        _undo.push({ bloom: _prevBloom, pins: _prevPins, holds: _prevHolds, garden });
        if (_undo.length > HISTORY_MAX) _undo.shift();
        _redo.length = 0;
      }
      _prevBloom = snapshotOf(state.bloom); _prevHolds = state.bloom.holds();   // only a setting changed (a name, say): the record keeps it
      return '';
    }
    const what = describeChange(_prevSnap, now);
    _undo.push({ bloom: _prevBloom, pins: _prevPins, holds: _prevHolds, garden });
    if (_undo.length > HISTORY_MAX) _undo.shift();
    _redo.length = 0;
    _prevBloom = snapshotOf(state.bloom);
    _prevHolds = state.bloom.holds();
    _prevPins = [..._pinned];
    _prevSnap = now;
    return what;
  }

  function undo(redo: boolean) {
    const from = redo ? _redo : _undo, to = redo ? _undo : _redo;
    const target = from.pop();
    if (!target) { status(redo ? 'nothing to redo' : 'nothing to undo'); return; }
    // the garden goes back with the step that changed it (unless the other voice has changed it since)
    const gardenBack = target.garden ? undoGardenStep(state.garden, target.garden) : null;
    if (gardenBack) { _prevGarden = slotsOf(state.garden); _prevCursor = state.garden.cursor; }
    to.push({ bloom: snapshotOf(state.bloom), pins: [..._pinned], holds: state.bloom.holds(), garden: gardenBack ?? undefined });
    const before = _prevSnap;
    const stack = state.bloom.stack;
    state.bloom.import(target.bloom);
    state.bloom.setHolds(target.holds);
    _prevHolds = state.bloom.holds();
    _pinned.clear();
    target.pins.forEach(i => _pinned.add(i));
    _prevPins = [...target.pins];
    state.bloom.stack = stack;   // push/pop save points aren't part of the history
    _prevBloom = snapshotOf(state.bloom);
    _prevSnap = snap(state.bloom);
    const what = describeChange(before, _prevSnap);
    const left = redo ? _redo.length : _undo.length;
    const gardenSaid = !target.garden ? '' : gardenBack ? ' · the garden too' : ' · the garden has changed since, and stays';
    status(`${redo ? 'redo' : 'undo'}${gardenSaid} (${left} more)`);
    refresh(redo ? 'redo' : 'undo');
    _notice?.setDetail('', what);
  }

  // ─── Pinned events ─────────────────────────────────────────────────────────
  // Clicking a node pins its event: whatever a key does next, that event keeps
  // its pitch, time, velocity, channel and interval. An event's place in a
  // shorter list is its index wrapped, as at playback, so a pin there holds
  // that slot for every event that shares it.
  const _pinned = new Set<number>();

  function pinsChanged() {
    for (const i of [..._pinned]) if (i >= state.bloom.notes.length) _pinned.delete(i);
    state.viz?.setPinned(_pinned);
    updateFreezeBadge();
  }

  function togglePin(i: number) {
    if (_previewResetId !== null) return;   // the picture is a garden slot, not the bloom
    if (_pinned.has(i)) _pinned.delete(i); else _pinned.add(i);
    _prevPins = [..._pinned];
    pinsChanged();
    status(`event ${i + 1} ${_pinned.has(i) ? 'pinned' : 'unpinned'}${_pinned.size ? ` (${_pinned.size} pinned)` : ''}`);
  }

  /** forget: the user cleared them (an undo afterwards keeps them cleared); a lift or load passes false */
  function clearPins(forget = true) {
    _pinned.clear();
    if (forget) _prevPins = [];
    pinsChanged();
  }

  /** Pin every free event and free every pinned one */
  function invertPins() {
    if (_previewResetId !== null) return;
    const n = state.bloom.notes.length;
    for (let i = 0; i < n; i++) if (_pinned.has(i)) _pinned.delete(i); else _pinned.add(i);
    _prevPins = [..._pinned];
    pinsChanged();
    status(`pins inverted: ${_pinned.size} of ${n} pinned`);
  }

  /** Put the pinned slots of one list back as they were. A reordering (same
   *  values, new order) flows around them; any other change is overwritten. */
  function holdList<T>(before: T[], after: T[], slots: Set<number>): T[] {
    const key = (v: T) => JSON.stringify(v);
    const copy = (v: T) => JSON.parse(key(v)) as T;
    const reordered = before.length === after.length
      && before.map(key).sort().join('|') === after.map(key).sort().join('|');
    if (reordered) {
      const rest = [...after];
      for (const s of slots) {
        const j = rest.findIndex(v => key(v) === key(before[s]));
        if (j >= 0) rest.splice(j, 1);
      }
      let r = 0;
      return after.map((_, i) => (slots.has(i) ? copy(before[i]) : rest[r++]));
    }
    const out = [...after];
    for (const s of slots) if (s < out.length) out[s] = copy(before[s]);
    return out;
  }

  function holdPins() {
    const before = _prevBloom, b = state.bloom;
    const n = before.notes.length;
    const slotsIn = (len: number) =>
      new Set([..._pinned].filter(i => i < n && len > 0).map(i => i % len));
    b.notes = holdList(before.notes, b.notes, slotsIn(before.notes.length));
    b.timeIntervals = holdList(before.timeIntervals, b.timeIntervals, slotsIn(before.timeIntervals.length));
    b.velocities = holdList(before.velocities, b.velocities, slotsIn(before.velocities.length));
    b.chans = holdList(before.chans, b.chans, slotsIn(before.chans.length));
    b.intervals = holdList(before.intervals, b.intervals, slotsIn(before.intervals.length));
    b.figures = holdList(before.figures, b.figures, slotsIn(before.figures.length));
  }

  // ─── Selection ───────────────────────────────────────────────────────────────
  // Dragging a box round some nodes selects their events. Until it's cleared
  // (a click on empty space, or esc), every key that changes the bloom works on
  // those events alone, as if they were the whole bloom: the selection is lifted
  // out, the key acts on it, and the result goes back into its places.
  // Pins are the other side of the same thing: a key works on the free events
  // (of the selection, if there is one) and the pinned ones are never touched,
  // whatever the key does to order or length.
  let _selection: number[] = [];
  let _working: {
    full: Bloom; sel: number[]; extracted: Bloom;
    selection: number[]; pinned: number[];   // as they were before the key
  } | null = null;

  function selectionChanged() {
    _selection = _selection.filter(i => i < state.bloom.notes.length);
    state.viz?.setSelected(new Set(_selection));
    const badge = document.getElementById('selection-badge');
    if (badge) {
      badge.textContent = _selection.length ? `▣ ${_selection.length}` : '';
      badge.classList.toggle('active', _selection.length > 0);
    }
  }

  function select(idx: number[]) {
    if (_previewResetId !== null) return;   // the picture is a garden slot, not the bloom
    const had = _selection.length;
    _selection = [...new Set(idx)].sort((a, b) => a - b);
    selectionChanged();
    const n = _selection.length;
    if (n) status(`${n} event${n === 1 ? '' : 's'} selected`);   // what that means is on the cue line
    else if (had) status('selection cleared');
  }

  function clearSelection() { select([]); }

  /** Keys that play, view, move through the garden or switch modes see the whole bloom (homeKeys: `whole`) */
  function worksOnSelection(e: KeyboardEvent): boolean {
    if (e.metaKey || e.ctrlKey || _freezeMenu || keyChar(e) === 'F') return false;
    if (_selectMode || (!e.altKey && keyChar(e) === 'r')) return false;   // select mode changes the selection, never the notes
    if (_mode && _layer) return false;   // a second layer cycles on its own: it has no events to select
    if (state.tuningView?.isOpen()) return false;   // tuning: the whole bloom's
    if (!e.altKey && own(MODE_KEYS, keyChar(e))) return false;
    // in a list mode other than pitch, a key that changes the list's length works on the whole list:
    // a list that isn't per event has no events to select
    if (_mode && _mode !== 'pitch' && 'zaA"Z{}SdD'.includes(keyChar(e))) return false;
    const home = findHome(e);
    return home ? !home.whole : true;
  }

  // ─── Copy and paste ──────────────────────────────────────────────────────────
  // cmd-c keeps the selected events (all of them with no selection) with their
  // time, velocity, channel and intervals, and the shape of the selection: its
  // runs of adjacent notes and how far apart they sat. cmd-v puts the first run
  // in after the first selected run (at the end with no selection) and the rest
  // as far along as they were, so pasted over the selection it came from every
  // run gets its copy straight after it. The pasted events become the selection,
  // so they can be moved or changed at once. Lists phasing against the notes
  // aren't touched.
  let _clip: Clip<NoteEvent> = { runs: [], offsets: [] };

  function copyEvents() {
    _clip = clipOf(state.bloom.events(), _selection);
    _clip.runs = JSON.parse(JSON.stringify(_clip.runs)) as NoteEvent[][];
    const n = _clip.runs.reduce((t, r) => t + r.length, 0);
    status(`copied ${n} event${n === 1 ? '' : 's'} · cmd-v pastes them after the selection, spaced as they were`);
  }

  function pasteEvents() {
    if (!_clip.runs.length) { status('nothing copied: select events and cmd-c'); return; }
    _notice?.begin();
    const len = state.bloom.notes.length;
    const places = placesOf(_clip.offsets, anchorOf(_selection, len), len);
    const sizes = _clip.runs.map(r => r.length);
    // last run first, so the places still hold
    for (let k = _clip.runs.length - 1; k >= 0; k--) state.bloom.insertEvents(places[k], _clip.runs[k]);
    // pins move past the pasted events; the pasted ones become the selection
    movePins(i => shifted(i, places, sizes));
    _selection = pastedAt(places, sizes);
    selectionChanged();
    const n = _selection.length;
    refresh(`pasted ${n} event${n === 1 ? '' : 's'}${places.length > 1 ? `, ${places.length} places` : ` after [${places[0]}]`}`);
  }

  /**
   * cmd-shift-v: the copied notes as a figure on each selected note. The note
   * becomes the figure's first and the rest go in after it, moved to start
   * there (figureOn: by scale steps with a scale attached, else semitones).
   */
  function pasteFigure() {
    const figure = _clip.runs.flat();
    if (figure.length < 2) { status(figure.length ? 'one note copied: a figure needs two or more' : 'nothing copied: select a figure and cmd-c'); return; }
    if (!_selection.length) { status('paste figure: select the note (or notes) it should start on'); return; }
    _notice?.begin();
    const b = state.bloom;
    const scale = b.appliedScale;
    const dests = _selection.filter(i => !_pinned.has(i) && firstPitch(b.notes[i]) !== undefined);
    if (!dests.length) { status('paste figure: nothing free to start on'); return; }
    const sizes: number[] = [];
    for (let k = dests.length - 1; k >= 0; k--) {   // last first, so the places still hold
      const evs = figureOn(figure, firstPitch(b.notes[dests[k]])!, scale ? scale.degrees : null, scale?.pitchesPerOctave ?? 12);
      b.insertEvents(dests[k], evs);
      sizes[k] = evs.length;
    }
    movePins(i => shifted(i, dests, sizes));
    // each figure, its first note included, is the selection
    _selection = [...dests.map(i => shifted(i, dests, sizes)), ...pastedAt(dests, sizes)].sort((x, y) => x - y);
    selectionChanged();
    refresh(`figure of ${figure.length} pasted on ${dests.length} note${dests.length === 1 ? '' : 's'}${scale ? ', in the scale' : ''}`);
  }

  // opt-r: the selection and the pins set aside, so keys reach the whole bloom, and brought back
  let _aside: { selection: number[]; pins: number[] } | null = null;

  function toggleMarks() {
    if (_previewResetId !== null) return;
    const n = state.bloom.notes.length;
    if (_selection.length || _pinned.size) {
      _aside = { selection: [..._selection], pins: [..._pinned] };
      const what = [_selection.length ? `${_selection.length} selected` : '', _pinned.size ? `${_pinned.size} pinned` : ''].filter(Boolean).join(', ');
      _selection = [];
      clearPins();
      selectionChanged();
      status(`${what} set aside: keys reach every note · opt-r brings them back`);
    } else if (_aside) {
      _selection = _aside.selection.filter(i => i < n);
      _aside.pins.filter(i => i < n).forEach(i => _pinned.add(i));
      _prevPins = [..._pinned];
      _aside = null;
      selectionChanged();
      pinsChanged();
      status(`back: ${[_selection.length ? `${_selection.length} selected` : '', _pinned.size ? `${_pinned.size} pinned` : ''].filter(Boolean).join(', ') || 'nothing (the notes they were on are gone)'}`);
    } else {
      status('nothing selected or pinned to set aside');
    }
  }

  /** Each pin to where its event went (null: the event is gone) */
  function movePins(to: (i: number) => number | null) {
    const next = [..._pinned].map(to).filter((i): i is number => i !== null);
    _pinned.clear();
    next.forEach(i => _pinned.add(i));
    pinsChanged();
  }

  /** The key has acted on the lifted-out events: put them back, and follow where the pins and selection went */
  function settleSelection() {
    const w = _working!;
    _working = null;
    const { bloom, sel, moved } = mergeSelection(w.full, w.sel, w.extracted, state.bloom, w.selection.length > 0);
    state.bloom.import(bloom);
    _pinned.clear();
    for (const i of w.pinned) { const to = moved.get(i); if (to !== undefined) _pinned.add(to); }
    _selection = w.selection.length
      ? [...sel, ...w.selection.filter(i => w.pinned.includes(i)).map(i => moved.get(i)!)].sort((a, b) => a - b)
      : [];
    selectionChanged();
    pinsChanged();
  }

  // ─── Tuning ──────────────────────────────────────────────────────────────────
  // T enters tuning mode (the tuning view), where ] / [ step through the loaded
  // tunings (12-TET first). opt-t holds the sounding tuning over every bloom.
  // The badge names the tuning and the root it sits on, which follows the key.
  let _ownTuning = '';

  function updateTuningBadge() {
    const badge = document.getElementById('tuning-badge');
    if (!badge) return;
    const t = soundingTuning(state.bloom), held = isHeld();
    badge.textContent = t || held
      ? `◊ ${held ? 'held: ' : ''}${t?.name ?? '12-TET'}${t?.edited ? '*' : ''} @ ${spell(soundingRoot(state.bloom))}` : '';
    badge.classList.toggle('active', t !== null || held);
    badge.classList.toggle('held', held);
    // the tuning's colour, as the garden shows it
    const world = t?.name ?? null;
    const hue = world === null ? undefined : worldHues([...state.garden.slots.map(worldOf), world]).get(world);
    badge.style.color = hue === undefined ? '' : worldColor(hue);
    badge.style.borderColor = hue === undefined ? '' : worldColor(hue, 0.6);
    const sel = document.getElementById('tuning-select') as HTMLSelectElement | null;
    if (sel) sel.value = t?.name ?? '12-TET';
  }

  /** The next (1) or previous (−1) loaded tuning: the held one's while held, else the bloom's */
  function stepTuningBy(dir: 1 | -1) {
    const lib = tuningLibrary();
    if (lib.length < 2) { status('no tunings loaded — load .scl (here, or bloom ▾ → tuning)'); return; }
    setBaseTuning(stepTuning(soundingTuning(state.bloom), dir));
  }

  /** A new base under the same alterations (null: 12-TET): the held tuning's while held, else the bloom's */
  function setBaseTuning(base: Tuning | null) {
    const next = rebase(soundingTuning(state.bloom), base);
    if (isHeld()) setHeldTuning(next);
    else state.bloom.tuning = next;
    state.bloom.followTuningRoot();
    const t = soundingTuning(state.bloom);
    const msg = `${isHeld() ? 'held ' : ''}tuning: ${t ? `${t.name} @ ${spell(soundingRoot(state.bloom))}` : '12-TET'}`;
    status(msg);
    refresh(msg);
    updateTuningBadge();
  }

  /** A change to the sounding tuning: the held one while held, else the bloom's */
  function commitTuning(t: Tuning | null, msg: string) {
    if (isHeld()) setHeldTuning(t); else state.bloom.tuning = t;
    status(msg);
    refresh(msg);
    updateTuningBadge();
  }

  /** 1 2 9 0 3 4 # $ in tuning mode: the alterations, on the selected slices or every note */
  function alterKey(ch: string): boolean {
    const view = state.tuningView!;
    const t = editable(soundingTuning(state.bloom));
    const comma = view.comma(), name = commaOf(comma).name;
    const picked = view.picked();
    const degs = picked.length ? picked : Array.from({ length: 12 }, (_, i) => i);
    const which = picked.length ? picked.map(d => spell((soundingRoot(state.bloom) + d) % 12)).join(' ') : 'every note';
    let next: Tuning, msg: string;
    switch (ch) {
      case '1':
        if (!isAltered(t)) { status('no alterations to switch'); return true; }
        next = toggleAlterations(t);
        msg = next.alterOff ? 'alterations off: the base sounds (1 brings them back)' : 'alterations on';
        break;
      case '2':
        next = clearAlterations(t, degs, originalTuning(soundingTuning(state.bloom)));
        msg = `${which}: back to the base (alterations cleared)`;
        break;
      case '9': case '0': {   // rotate, as 9 / 0 rotate every list
        const dir = ch === '0' ? 1 : -1;
        next = rotateAlterations(t, dir);
        msg = `alterations rotated ${dir > 0 ? 'up' : 'down'} a semitone`;
        break;
      }
      case '3': case '4':
        next = stepAlterations(t, degs, comma, ch === '4' ? 1 : -1);
        msg = `${which} ${ch === '4' ? '+' : '−'} ${name}`;
        break;
      case '#': case '$': {
        next = breezeAlterations(t, degs, comma, ch === '$' ? 1 : -1);
        const before = alterationsOf(t), after = alterationsOf(next);
        const moved = after.map((a, d) => alterText(a) !== alterText(before[d]) ? d : -1).filter(d => d >= 0);
        msg = `breeze: ${moved.map(d => spell((soundingRoot(state.bloom) + d) % 12)).join(' ')} ${ch === '$' ? '+' : '−'} ${name}`;
        break;
      }
      default: return false;
    }
    commitTuning(next, msg);
    return true;
  }

  /**
   * opt-k in tuning mode: the 1/1 onto the selected slice's note (none
   * selected: the next slice up; shift: the one below). The pie and its
   * ratios stay as they are; the letters turn round it. The key centre moves
   * there when the root follows the key and the scale has the note; otherwise
   * the tuning's root is set to it by hand.
   */
  function recentreKey(shift: boolean) {
    const view = state.tuningView!;
    const own = soundingTuning(state.bloom);
    if (!own) { status('12-TET: every slice is alike, nothing to turn'); return; }
    const d = view.picked()[0] ?? (shift ? 11 : 1);
    const follows = (own.root === undefined || own.root === null) && !(isHeld() && holdRoot() === 'fixed');
    const { tuning, pc, centre } = oneOneOnto(own, soundingRoot(state.bloom), d, state.bloom.appliedScale?.degrees ?? null, follows);
    if (centre) state.bloom.centreOn(pc);
    view.clearPick();
    commitTuning(tuning, `1/1 on ${spell(pc)}${centre ? ' (the key centre)' : ''}: ${own.name}, every ratio as it was`);
  }

  /** opt-t: hold the sounding tuning over every bloom, or give each bloom its own back */
  function toggleHold() {
    if (isHeld()) release(); else hold(state.bloom);
    const t = soundingTuning(state.bloom);
    const msg = isHeld()
      ? `tuning held: ${t?.name ?? '12-TET'} plays over every bloom (opt-t releases)`
      : `tuning released: each bloom's own (${t?.name ?? '12-TET'})`;
    status(msg);
    refresh(msg);
    updateTuningBadge();
  }

  /** A new bloom keeps the tuning, or takes the held one */
  function newBloomTuning(b: Bloom, own: Bloom['tuning']) {
    b.tuning = isHeld() ? heldForBloom() : own;
  }

  /** The scale badge: the attached scale and its key, the root a tuning sits on (none: chromatic) */
  function updateScaleBadge() {
    const badge = document.getElementById('scale-badge');
    if (!badge) return;
    const s = state.bloom.appliedScale;
    const names = (pcs: number[]) => [...pcs].sort((a, b) => a - b).map(spell).join(' ');
    const notes = s ? names(s.degrees) : '';
    const raga = s?.root !== undefined;
    const key = s ? scaleKey(s) : null;
    const keyStr = key === null ? 'no key' : `${raga ? 'Sa' : 'key'} ${spell(key)}`;
    const forms = s?.up && s.down ? ` · rising ${names(s.up)}, falling ${names(s.down)} (each note sounds in the form of the step it takes next)` : '';
    badge.textContent = s ? `♮ ${scaleTitle(s) || notes} · ${keyStr}${state.bloom.frozen.pitch ? ' ❄' : ''}` : '';
    badge.title = s ? `${raga ? 'raga' : 'scale'} attached: ${notes}${forms} — ${keyStr}: a tuning's root sits ${key === null ? 'on C' : 'there'} (click to choose one by name; k / K / j / J change it by ear; with none attached the bloom is chromatic and the root is C)` : '';
    badge.classList.toggle('active', s !== null);

  }

  /** The tuning follows the key; a change to it is heard (and shown) straight away */
  function syncTuning() {
    updateScaleBadge();
    state.bloom.followTuningRoot();
    const tk = tuningKey(state.bloom);
    if (tk !== _ownTuning) { _ownTuning = tk; applyTuning(state.bloom); updateTuningBadge(); }
  }

  /** The garden slot the bloom on screen came from (marked in the garden) */
  let _onScreen: OnScreen = { slot: null, same: false };
  // remembered across a reload, so a restored session still marks where its bloom came from
  const ON_SCREEN_KEY = 'bloom.onScreen';
  let _onScreenRestored = false;

  /** Mark in the garden the slot the bloom on screen came from */
  function markOnScreen() {
    if (!state.gardenViz) return;
    let was = _onScreen.slot;
    if (!_onScreenRestored) {
      _onScreenRestored = true;
      try { const i = Number(localStorage.getItem(ON_SCREEN_KEY) ?? -1); if (i >= 0) was = state.garden.slots[i] ?? null; } catch { /* private window */ }
    }
    _onScreen = onScreenSlot(state.bloom, state.garden.slots, was, state.garden.cursor);
    try { localStorage.setItem(ON_SCREEN_KEY, String(_onScreen.slot ? state.garden.slots.indexOf(_onScreen.slot) : -1)); } catch { /* private window */ }
    state.gardenViz.update(state.garden);
    state.gardenViz.setOnScreen(_onScreen);
  }

  // ─── Peek (opt-space): a garden slot on screen, silently, while the loop plays on ──
  // ← → step through the garden, ↑ lifts what's shown, esc or opt-space come back;
  // any other key comes back first, then does what it does to the bloom
  let _peek = false;

  function showPeek() {
    const src = state.garden.current;
    state.viz?.peek(src);   // an empty slot: the bloom stays on screen
    status(src ? `peek [${state.garden.index}]${src.name ? ` ${src.name}` : ''} · ← → the garden · ↑ lift · esc back` : `peek [${state.garden.index}]: empty · ← → the garden · esc back`);
  }

  function endPeek() {
    _peek = false;
    state.viz?.peek(null);
  }

  /** While peeking: true when the key only ended the peek */
  function onPeekKey(e: KeyboardEvent): boolean {
    if ((e.code === 'Space' && e.altKey && !e.shiftKey) || (e.code === 'Escape' && !e.shiftKey)) {
      endPeek();
      status('back to the bloom');
      return true;
    }
    if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !e.altKey && !e.shiftKey) return false;   // through the garden, still peeking
    if (isViewKey(e)) return false;
    endPeek();   // anything else is for the bloom: show it again first (↑ lifts the slot that was shown)
    return false;
  }

  /** hold = false lets a change through pinned events (an edit by hand, a lift, a load) */
  function refresh(msg = '', hold = true) {
    syncFreezeUi();   // a load, an undo or the other voice may have changed the holds under the boxes
    // Cancel any in-progress garden preview
    if (_previewResetId !== null) { clearTimeout(_previewResetId); _previewResetId = null; }
    const settled = _working !== null;   // pins were kept out of the key's way
    if (_working) settleSelection();
    else if (_selection.length) selectionChanged();
    // While a loop or the pulsar runs, every change passes through the freezes,
    // just as space-play does — the loop never hears an unfrozen bloom
    if (isLooping() || isPulsing()) state.bloom.resolveFixed();
    if (_pinned.size && hold && !settled) holdPins();   // the palette's changes
    syncTuning();
    const carried = carryToOther();
    if (carried.length) msg = `${msg}${msg ? ' · ' : ''}${otherName()} too: ${carried.join(', ')}`;
    const what = record();
    if (_pinned.size) pinsChanged();
    if (what) _notice?.setDetail(msg, what);
    if (state.viz) state.viz.setBloom(state.bloom);
    if (_peek) showPeek();   // ← → moved the cursor: show the slot there
    updateLengthsBadge();
    updateRhythmBadge();
    markOnScreen();
    if (state.display) state.display.update(state.bloom, state.garden, msg);
    updateLooper(state.bloom);
    updatePulsar(state.bloom);
    autosaveGarden(state.bloom, state.garden);
    state.afterRefreshFn?.();
  }

  /** The lists' lengths in the header, while they differ (orrery.ts lengthsText) */
  function updateLengthsBadge() {
    const badge = document.getElementById('lengths-badge');
    if (!badge) return;
    const text = lengthsText(state.bloom);
    badge.textContent = text;
    badge.classList.toggle('active', text !== '');
  }

  function play(bloom: Bloom, msg?: string) {
    if (!state.out) { refresh('No MIDI output'); return; }
    state.cancelLastPlay?.();
    bloom.resolveFixed();
    const onNoteOn = (idx: number, tick: number) => state.viz?.activateNote(idx, tick);
    const cancel = playOnce(bloom, state.out, undefined, undefined, onNoteOn);
    state.cancelLastPlay = cancel;
    refresh(msg ?? '');
  }

  function status(msg: string) {
    if (state.display) state.display.setStatus(msg);
    _notice?.setLabel(msg);
  }

  // ─── List modes ─────────────────────────────────────────────────────────────
  // t, v and c enter time, velocity and channel mode. Each key means the same
  // verb in every mode, applied to that list alone. The mode's own key or esc
  // goes back home; the other mode keys switch straight across. Playback, garden,
  // view and push/pop pass through. Never persisted — always starts at home.
  let _mode: ListMode | null = null;

  /** On the mode's second layer: the accents (velocity mode), the lengths (time mode) */
  let _layer = false;

  /** V, T: to mode m's second layer, or (on it already) back to the list */
  function toLayer(m: ListMode) {
    const lk = LAYER_OF_MODE[m];
    if (!lk) return;
    const on = !(_mode === m && _layer);
    setListMode(m, on);
    const list = lk === 'accent' ? accentsAsText(state.bloom).text : (state.bloom.getList(lk) as number[]).join(' ');
    status(on ? `${LAYER_NAME[lk]}: ${list} · the ${MODE_NAME[m]} keys work on them · ${KEY_OF_MODE[m].toUpperCase()} back to the ${m === 'vel' ? 'velocities' : 'times'}`
      : `${MODE_NAME[m]} mode`);
  }

  function setListMode(m: ListMode | null, layer = false) {
    _mode = m;
    _layer = !!(m && layer && LAYER_OF_MODE[m]);
    const lk = m && _layer ? LAYER_OF_MODE[m] : undefined;
    state.viz?.setListStrip(m ? lk ?? LIST_OF_MODE[m] : null);   // the list (or its second layer) as chits along the bottom
    state.viz?.setListMode(lk ?? m);
    document.body.classList.toggle('list-mode', m !== null);   // swaps the help overlay view
    if (m) document.body.dataset.listMode = m; else delete document.body.dataset.listMode;   // and its own lines
    const badge = document.getElementById('list-mode-badge');
    if (badge) {
      badge.textContent = m ? (lk ? `${MODE_TAG[m]}·${LAYER_TAG[lk]}` : MODE_TAG[m]) : '';
      badge.classList.toggle('active', m !== null);
    }
    const name = document.getElementById('hf-list-mode-name');
    if (name) name.textContent = m ? (lk ? `${MODE_NAME[m]}: ${LAYER_NAME[lk]}` : MODE_NAME[m]) : '';
  }

  // ─── Select mode ────────────────────────────────────────────────────────────
  // r. Its keys change which events are selected (modeKeys.ts SELECT_KEYS);
  // a list-mode key goes straight across, the selection kept, and acts on it.
  let _selectMode = false;

  function setSelectMode(on: boolean) {
    if (on && _mode) setListMode(null);
    _selectMode = on;
    if (_mode) return;   // a list mode has the badge
    const badge = document.getElementById('list-mode-badge');
    if (badge) { badge.textContent = on ? 'SELECT' : ''; badge.classList.toggle('active', on); }
  }

  function selectCtx(e: KeyboardEvent, ch: string): SelectCtx {
    const b = state.bloom;
    const flat = (nt: unknown) => flatNotes([nt] as never) as number[];
    return {
      e, ch, n: b.notes.length, status, memo: _memo,
      sel: () => [..._selection],
      fixed: () => [..._pinned],
      values: of => {
        const evs = b.events();
        switch (of) {
          case 'vel': return evs.map(ev => ev.vel);
          case 'time': return evs.map(ev => ev.time);
          case 'high': return evs.map(ev => Math.max(...flat(ev.note)));
          case 'low': return evs.map(ev => Math.min(...flat(ev.note)));
        }
      },
      pcs: () => b.events().map(ev => [...new Set(flat(ev.note).map(p => ((p % 12) + 12) % 12))]),
      set: (sel, msg) => {
        select(sel);
        status(`[select] ${msg}: ${_selection.length} of ${b.notes.length}`);
      },
      toPins: () => {
        if (!_selection.length) { status('[select] nothing selected to pin'); return; }
        const n = _selection.length;
        _selection.forEach(i => _pinned.add(i));
        _prevPins = [..._pinned];
        pinsChanged();
        select([]);
        status(`[select] ${n} pinned (${_pinned.size} in all): select again, or X brings the pins back as the selection`);
      },
      fromPins: () => {
        if (!_pinned.size) { status('[select] no pins to select'); return; }
        const idx = [..._pinned];
        clearPins();
        select(idx);
        status(`[select] ${idx.length} unpinned and selected`);
      },
      askCount: (label, last, act, max, min) => askCount(e, label, last, act, max, min),
      leave: () => setSelectMode(false),
      leaving: escLeavesMode,
    };
  }

  /** Handle a key in select mode. Returns true if the key was consumed. */
  function onSelectKey(e: KeyboardEvent): boolean {
    const ch = keyChar(e);
    const key = findModeKey(SELECT_KEYS, e, ch);
    if (key) return key.act!(selectCtx(e, ch)) !== false;
    if (e.altKey) return false;
    if (passesHome(e, ch) || e.code === 'Escape') return false;   // playing, the garden, del, help; shift-esc inverts
    status(SELECT_HINT);
    return true;
  }

  // ─── Freeze menu ────────────────────────────────────────────────────────────
  // F opens it; the next key toggles one freeze and closes it. The settings bar
  // checkboxes are the source of truth, so mouse and keys stay in step.
  let _freezeMenu = false;

  function freezeBox(f: FreezeItem): HTMLInputElement | null {
    return document.querySelector<HTMLInputElement>(f.selector);
  }

  function isFrozen(f: FreezeItem): boolean {
    return freezeBox(f)?.checked ?? false;
  }

  /**
   * The settings bar's boxes set from the bloom's holds, and the badge after
   * them. The boxes drive the bloom when clicked or keyed; this is the other
   * way, for when the holds change under them: undo, a load, the other voice.
   */
  function syncFreezeUi() {
    const h = state.bloom.holds();
    const set = (sel: string, fn: (el: HTMLInputElement & HTMLSelectElement) => void) => {
      const el = document.querySelector<HTMLInputElement & HTMLSelectElement>(sel);
      if (el) fn(el);
    };
    for (const k of ['pitch', 'time', 'vel', 'chan', 'iv'] as const) {
      set(`.freeze-palette[data-list="${k}"]`, el => { el.checked = h.frozen[k] !== false; });
    }
    set('#fixed-dur-enabled', el => { el.checked = h.fixedDur !== false; });
    set('#fixed-dur-amount', el => { el.disabled = h.fixedDur === false; if (h.fixedDur !== false) el.value = String(h.fixedDur); });
    set('#fixed-dur-mode', el => { el.disabled = h.fixedDur === false; el.value = h.fixedDurMode; });
    set('#fixed-grid-enabled', el => { el.checked = h.fixedGrid !== false; });
    set('#fixed-grid-size', el => { el.disabled = h.fixedGrid === false; if (h.fixedGrid !== false) el.value = String(h.fixedGrid); });
    updateFreezeBadge();
  }

  /** The duration palette the times are held in (time mode k), beside the key: ♩ swing */
  function updateRhythmBadge() {
    const badge = document.getElementById('rhythm-badge');
    if (!badge) return;
    const b = state.bloom;
    const r = b.frozen.time ? b.frozen.rhythm : undefined;
    badge.textContent = r && b.frozen.time ? `♩ ${r.name} · basis ${ratioText(r.pulse)} · ${b.frozen.time.map(t => ratioText(t / r.pulse)).join(', ')}` : '';
    badge.title = r && b.frozen.time
      ? `duration palette: ${b.frozen.time.map(t => ratioText(t / r.pulse)).join(' ')} of its basis, ${ratioText(r.pulse)} of a beat. It repeats by octaves, as a scale does (its durations halved and doubled), and the times stay on it whatever the keys do. In time mode: 3 4 walk up and down that scale; # $ m n l L i - = move among these; 1 2 ! @ move the basis; k chooses another, K the next; F t lets go`
      : '';
    badge.classList.toggle('active', !!r);
  }

  /** Show what's frozen in the header, e.g. ❄ p t g */
  function updateFreezeBadge() {
    const badge = document.getElementById('freeze-badge');
    if (!badge) return;
    const on = FREEZE_ITEMS.filter(f => !f.link && isFrozen(f)).map(f => f.key === 'd' ? `d:${durMode() === 'scale' ? 'stretch' : 'trim'}` : f.key);
    // in the menu: F, then what's frozen so far (or a ? when nothing is)
    if (_pinned.size) on.push(`e${_pinned.size}`);
    badge.textContent = _freezeMenu ? `F ❄ ${on.length ? on.join(' ') : '?'}` : on.length ? `❄ ${on.join(' ')}` : '';
    badge.classList.toggle('active', on.length > 0);
    badge.classList.toggle('menu', _freezeMenu);
  }

  function setFreezeMenu(open: boolean) {
    _freezeMenu = open;
    updateFreezeBadge();
    status(open
      ? `freeze: ${FREEZE_ITEMS.map(f => `${f.key} ${f.name}${isFrozen(f) ? ' ❄' : ''}`).join(' · ')} · e unpin events  (F or esc closes)`
      : 'freeze menu closed');
  }

  /**
   * The freeze menu is sticky, like the list modes: each key toggles its
   * freeze and the menu stays open until F or esc. Playback, garden, view and
   * opt keys pass through (returns false); anything else is held with a hint.
   */
  function onFreezeKey(e: KeyboardEvent): boolean {
    const k = keyChar(e);   // caps lock aside
    const key = findModeKey(FREEZE_KEYS, e, k);
    if (key) return key.act!(freezeCtx) !== false;
    if (e.altKey || passesHome(e, k)) return false;
    status(`[freeze] nothing on ${e.key}: ${FREEZE_ITEMS.map(i => i.key).join(' ')}, F or esc closes`);
    return true;
  }

  const freezeCtx: FreezeCtx = {
    status: msg => status(msg),
    close: () => setFreezeMenu(false),
    leaving: escLeavesMode,
    unpin: () => { const n = _pinned.size; if (n) clearPins(); return n; },
    toggle: f => {
      const box = freezeBox(f);
      if (!box) return;
      if (f.key === 'd') { cycleDuration(box); return; }
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));   // main.ts applies it, as for a click (the lock, below)
      updateFreezeBadge();
      if (!f.link) refresh(`${f.name} ${box.checked ? 'frozen' : 'unfrozen'}`);
      if (f.link) {
        status(box.checked
          ? `linked: key, centre, time basis and tuning in common; change one in either voice and both change${_voices ? '' : ' (once there are two voices: opt-tab)'}`
          : 'unlinked: each voice its own key, centre, basis and tuning');
        return;
      }
      status(f.key === 'l'
        ? box.checked ? `held to the other voice's length ❄${_voices ? ` (${otherName()}: ${_voices.other.bloom.passDur()} beats)` : ', once there are two voices (opt-tab)'}` : 'length free of the other voice'
        : `${f.name} ${box.checked ? 'frozen ❄' : 'unfrozen'}`);
    },
  };

  function durMode(): string {
    return (document.getElementById('fixed-dur-mode') as HTMLSelectElement | null)?.value ?? 'trim';
  }

  /** F d cycles: off → trim to duration → stretch to duration → off */
  function cycleDuration(box: HTMLInputElement) {
    const sel = document.getElementById('fixed-dur-mode') as HTMLSelectElement | null;
    const setMode = (m: 'trim' | 'scale') => {
      if (sel) { sel.value = m; sel.dispatchEvent(new Event('change')); }
    };
    let msg: string;
    if (!box.checked) {
      setMode('trim');
      box.checked = true; box.dispatchEvent(new Event('change'));
      msg = 'duration frozen ❄ trim to duration';
    } else if (durMode() === 'trim') {
      setMode('scale');
      msg = 'duration frozen ❄ stretch to duration';
    } else {
      box.checked = false; box.dispatchEvent(new Event('change'));
      msg = 'duration unfrozen';
    }
    updateFreezeBadge();
    refresh(msg);
    status(msg);
  }

  // Clicks in the settings bar update the badge too
  document.querySelectorAll('.freeze-palette, #fixed-dur-enabled, #fixed-dur-mode, #fixed-grid-enabled, #voice-lock')
    .forEach(el => el.addEventListener('change', updateFreezeBadge));

  /** The free events a key works on when some are selected or pinned (null: all of them) */
  function scopeNow(): number[] | null {
    const sel = _working ? _working.selection : _selection;
    const pinned = _working ? new Set(_working.pinned) : _pinned;
    if (!sel.length && !pinned.size) return null;
    const n = (_working?.full ?? state.bloom).notes.length;
    return (sel.length ? sel : Array.from({ length: n }, (_, i) => i)).filter(i => !pinned.has(i));
  }

  /**
   * ↵ in a list mode with events selected (or some pinned): the list's values
   * on just those events, as a sublist to type over. What's typed goes onto
   * them in order, read round if it's shorter; the list is first spelled out
   * as long as the notes, so the other events keep what they had.
   */
  function typeTheSublist(m: ListMode, tag: string, sel: number[]): boolean {
    const k = LIST_OF_MODE[m];
    const wk = (WILD_KEYS as string[]).includes(k) ? k as WildKey : null;
    /** the list's wildcards one place per note, as the list is looped out to the notes (null: none) */
    const spread = (): (Wild | null)[] | null => {
      const src = _working?.full ?? state.bloom, spec = wk ? src.wildOf(wk) : null;
      if (!spec) return null;
      const L = spec.length, n = src.notes.length;
      return Array.from({ length: n }, (_, i) => spec[i % L]);
    };
    /** the bloom with the list one value per note, and the selected events lifted out of it, their wildcards with them */
    const lift = () => {
      const all = spread();
      const full = snapshotOf(_working?.full ?? state.bloom);
      const n = full.notes.length;
      const list = full.getList(k);
      if (list.length !== n) {
        full.setList(k, Array.from({ length: n }, (_, i) => (list.length ? JSON.parse(JSON.stringify(list[i % list.length])) : 0)) as never);
      }
      if (wk) full.setWild(wk, all);
      const sub = extractSelection(full, sel);
      if (wk) sub.setWild(wk, all && sub.getList(k).length === sel.length ? sel.map(i => all[i]) : null);
      return { full, sub, all };
    };
    const count = sel.length;
    state.typeList!(`${MODE_NAME[m]}, ${count} selected:`, listAsText(lift().sub, m).text, text => {
      const { full, sub, all } = lift();
      const worked = sub.snapshot();
      const problem = listAsText(worked, m).set(text);
      if (problem) return problem;
      const got = worked.getList(k);
      if (!got.length) return 'type at least one value';
      const typedSpec = wk ? worked.wildOf(wk) : null;
      worked.setList(k, Array.from({ length: count }, (_, i) => JSON.parse(JSON.stringify(got[i % got.length]))) as never);
      const merged = mergeSelection(full, sel, sub, worked).bloom;
      // the wildcards: what was typed at the selected places (round and round, as the values), the rest as they were
      if (wk) {
        const n = merged.notes.length, at = new Map(sel.map((i, j) => [i, j]));
        if (merged.getList(k).length === n) {
          merged.setWild(wk, Array.from({ length: n }, (_, i) => {
            const j = at.get(i);
            return j === undefined ? all?.[i] ?? null : typedSpec?.[j % typedSpec.length] ?? null;
          }));
        } else if (typedSpec) return 'wildcards on a selection need the list one value per note';
      }
      state.bloom.import(merged);
      const msg = `${tag} typed onto ${count} selected: ${listAsText(worked, m).text}`;
      status(msg);
      refresh(msg, false);
      return null;
    });
    return true;
  }

  /** ↵ in a list mode: the list as text to type over (shift-↵: what was typed, round and round, as long as the notes) */
  /** ↵ on a second layer: type it (shift: looped round to the notes) */
  function typeTheLayer(lk: LayerKey, tag: string): boolean {
    if (!state.typeList) return false;
    const b = state.bloom;
    if (lk === 'accent') {   // the accents may hold wildcards
      state.typeList(`${LAYER_NAME[lk]}:`, accentsAsText(b).text, (text, complete) => {
        const problem = accentsAsText(b).set(text);
        if (problem) return problem;
        const want = b.notes.length, spec = b.wildOf('accent');
        if (complete && want) {
          const vs = b.accents;
          b.accents = Array.from({ length: want }, (_, i) => vs[i % vs.length]);
          b.setWild('accent', spec && Array.from({ length: want }, (_, i) => spec[i % spec.length]));
        }
        const msg = `${tag} typed${complete ? ', looped to the notes' : ''}: ${accentsAsText(b).text}`;
        status(msg);
        refresh(msg, false);
        return null;
      });
      return true;
    }
    state.typeList(`${LAYER_NAME[lk]}:`, (b.getList(lk) as number[]).join(' '), (text, complete) => {
      const r = parseFloatList(text);
      if (r.error) return r.error;
      if (!r.values.length || r.values.some(x => !(x > 0))) return `${LAYER_NAME[lk]} are ratios above 0: 1 as it is, 2 longer, 0.3 shorter`;
      const want = b.notes.length;
      b.setList(lk, complete && want ? Array.from({ length: want }, (_, i) => r.values[i % r.values.length]) : r.values);
      const msg = `${tag} typed${complete ? ', looped to the notes' : ''}: ${(b.getList(lk) as number[]).join(' ')}`;
      status(msg);
      refresh(msg, false);
      return null;
    });
    return true;
  }

  function typeTheList(m: ListMode, tag: string): boolean {
    if (!state.typeList) return false;
    // with events selected or pinned, what's typed is a sublist for the free ones; but with only
    // pins, a list that phases against the notes is typed as it's written (selection.ts)
    const b = state.bloom;
    const selecting = (_working ? _working.selection : _selection).length > 0;
    const pinsHold = typedAsWritten(selecting, b.getList(LIST_OF_MODE[m]).length, b.notes.length, _pinned.size);
    const scope = pinsHold ? null : scopeNow();
    if (scope) {
      if (!scope.length) { status(`${tag} every selected event is pinned`); return true; }
      return typeTheSublist(m, tag, scope);
    }
    const typed = listAsText(b, m);
    const extra = listFields(b, m);
    state.typeList(`${MODE_NAME[m]}:`, typed.text, (text, complete, values) => {
      const wrong = extra?.check(values) ?? null;
      if (wrong) return wrong;
      const problem = typed.set(text);
      if (problem) return problem;
      extra?.set(values);
      const letGo = m === 'time' ? b.releaseTimesIfOutside() : '';
      if (complete) {
        const want = b.notes.length;
        const k = LIST_OF_MODE[m];
        const list = b.getList(k);
        const wk = WILD_OF_LIST[k], spec = wk ? b.wildOf(wk) : null;
        if (list.length && want) b.setList(k, Array.from({ length: want }, (_, i) => list[i % list.length]));
        if (wk && spec && want) b.setWild(wk, Array.from({ length: want }, (_, i) => spec[i % spec.length]));   // the wildcards round with them
      }
      const how = m === 'fig' ? ` · ${b.figureTime}${b.figureTime !== 'divide' ? ` ${b.figureDurs.join(' ')}` : ''} · vel ${b.figureVel}%`
        : m === 'iv' ? ` · vel ${b.intervalVel}%`
        : m === 'time' && b.gates.some(g => g !== 1) ? ` · lengths ${b.gates.join(' ')}` : '';
      const msg = `${tag} typed${complete ? ', looped to the notes' : ''}: ${listAsText(state.bloom, m).text}${how}${letGo ? ` · ${letGo} let go: the times no longer fit it` : ''}${pinsHold ? ' · as written: pins hold the lists in step with the notes' : ''}`;
      status(msg);
      refresh(msg, false);
      return null;
    }, extra?.fields);
    return true;
  }

  /**
   * esc undoes the outermost thing first, wherever you are: clean view, then
   * the help, and only then the mode (after that the selection, then the pins:
   * homeKeys). False while clean view or the help still has first call on it.
   */
  function escLeavesMode(): boolean {
    return !helpOpen() && !document.body.classList.contains('clean');
  }
  const helpOpen = () => document.getElementById('help-full')?.style.display === 'block';

  /** What a list-mode key's action can reach (modeKeys.ts ListCtx) */
  function listCtx(e: KeyboardEvent, ch: string, m: ListMode): ListCtx {
    const b = state.bloom;
    const lk = _layer ? LAYER_OF_MODE[m] : undefined;
    const k = lk ?? LIST_OF_MODE[m];
    const name = lk ? LAYER_NAME[lk] : MODE_NAME[m];
    const tag = `[${(lk ? LAYER_TAG[lk] : MODE_TAG[m]).toLowerCase()}]`;
    const say = (msg: string) => { status(`${tag} ${msg}`); refresh(`${tag} ${msg}`); };
    return {
      e, ch, m, k, tag, name, b, g: state.garden, onLayer: !!lk, layer: toLayer,
      status, say,
      apply: (msg, fn) => { status(`${tag} ${msg}`); fn(); refresh(`${tag} ${msg}`); },
      askCount: (label, last, act, max, min) => askCount(e, label, last, act, max, min),
      askBeats: (label, now, act) => askBeats(e, label, now, act),
      memo: _memo,
      other: () => (_voices ? { bloom: _voices.other.bloom, name: otherName() } : null),
      pattern: again => patternKey(e, k, again, `the ${name} list`, `${tag} `),
      type: () => (lk ? typeTheLayer(lk, tag) : typeTheList(m, tag)),
      text: () => (lk === 'accent' ? accentsAsText(state.bloom).text : lk ? (state.bloom.getList(lk) as number[]).join(' ') : listAsText(state.bloom, m).text),
      leave: () => setListMode(null),
      leaving: escLeavesMode,
      pickRhythm: () => { if (!state.pickRhythm) return false; state.pickRhythm(); return true; },
    };
  }

  /**
   * Handle a key in a list mode. Returns true if the key was consumed. The
   * mode's own keys first (modeKeys.ts LIST_MODE_KEYS), then the keys that pass
   * to home, then the verbs every list shares (LIST_VERBS).
   */
  function onListKey(e: KeyboardEvent, m: ListMode): boolean {
    const ch = keyChar(e);
    const key = findModeKey(LIST_MODE_KEYS, e, ch, m);
    if (key && _layer && key.modes && !key.layer) {   // a key for the list itself, not its second layer
      status(`${listCtx(e, ch, m).tag} not on the ${LAYER_NAME[LAYER_OF_MODE[m]!]}: ${KEY_OF_MODE[m].toUpperCase()} goes back to the ${m === 'vel' ? 'velocities' : 'times'}`);
      return true;
    }
    if (key) return !key.home && key.act!(listCtx(e, ch, m)) !== false;
    if (e.altKey) return false;   // all other opt combos keep their home meaning
    if (passesHome(e, ch) || e.code === 'Escape') return false;   // shift-esc (esc itself leaves the mode) inverts at home

    const c = listCtx(e, ch, m);
    const action = own(LIST_VERBS, ch) ? LIST_VERBS[ch] : undefined;
    if (action) {
      const label = action.labels?.[m] ?? action.label;
      if ('pattern' in action) c.apply(label, () => c.b.patternList(c.k, action.pattern));
      // intervals and figures say what they now are
      else if (c.b.shapeList(c.k, action.verb)) c.say(m === 'iv' || m === 'fig' ? `${label}: ${c.text()}` : label);
      else status(`${c.tag} no ${c.name} version of ${label}`);
      return true;
    }

    // Everything else is consumed with a hint, so home-mode muscle memory
    // can't accidentally change the notes while sculpting one list
    status(`${c.tag} no ${c.name} version — ${KEY_OF_MODE[m]} or esc goes home`);
    return true;
  }

  /** Handle a key in tuning mode (the tuning view). Returns true if the key was consumed. */
  function onTuningKey(e: KeyboardEvent): boolean {
    const ch = keyChar(e);
    const key = findModeKey(TUNING_KEYS, e, ch);
    if (key) return key.act!(tuningCtx(e, ch)) !== false;
    if (e.altKey) return false;   // opt-t holds; views, push / pop as at home
    if (passesHome(e, ch) || e.code === 'Escape') return false;   // playback, garden, display and help, as in the list modes
    status(TUNING_HINT);
    return true;
  }

  function tuningCtx(e: KeyboardEvent, ch: string): TuningCtx {
    const view = state.tuningView!;
    return {
      e, ch, status,
      leaving: escLeavesMode,
      picked: () => view.picked(),
      clearPick: () => view.clearPick(),
      close: () => view.close(),
      stepTuning: stepTuningBy,
      pick: () => { if (tuningLibrary().length < 2) return false; state.pickTuning?.(); return true; },
      alter: c => { alterKey(c); },
      recentre: recentreKey,
    };
  }

  function onKey(e: KeyboardEvent): void {
    if ((!_selection.length && !_pinned.size) || !worksOnSelection(e) || _previewResetId !== null
      || isModifierKey(e)) { handleKey(e); return; }
    const n = state.bloom.notes.length;
    const scope = _selection.length ? _selection : Array.from({ length: n }, (_, i) => i);
    const work = scope.filter(i => !_pinned.has(i));
    if (!work.length) {
      status(_selection.length ? 'every selected event is pinned' : 'every event is pinned — esc unpins');
      return;
    }
    const full = snapshotOf(state.bloom);
    const extracted = extractSelection(full, work);
    _working = { full, sel: work, extracted, selection: [..._selection], pinned: [..._pinned] };
    state.bloom.import(extracted);
    try {
      handleKey(e);
    } finally {
      // nothing changed (refresh wasn't reached): the whole bloom comes back as it was
      if (_working) { state.bloom.import(full); _working = null; }
    }
  }

  function handleKey(e: KeyboardEvent): void {
    // cmd-z / cmd-shift-z: undo / redo any change
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !e.altKey) {
      e.preventDefault();
      _notice?.begin();
      undo(e.shiftKey);
      return;
    }
    // cmd-c / cmd-v: copy the selected events (or all), paste them after the selection (or at the end)
    // cmd-shift-v: paste them as a figure starting on each selected note
    if ((e.metaKey || e.ctrlKey) && (e.code === 'KeyC' || e.code === 'KeyV') && !e.altKey && (!e.shiftKey || e.code === 'KeyV')) {
      e.preventDefault();
      if (e.code === 'KeyC') copyEvents(); else if (e.shiftKey) pasteFigure(); else pasteEvents();
      return;
    }
    // Ignore if modifier keys other than shift/option are active (e.g. Ctrl+R)
    if (e.ctrlKey || e.metaKey) return;
    if (_peek && !isModifierKey(e) && onPeekKey(e)) { e.preventDefault(); return; }
    // keys that work in every mode (opt-r: the selection and pins off and on)
    const any = findHome(e);
    if (any?.anywhere) { e.preventDefault(); any.act(homeCtx(e, keyChar(e))); return; }
    _notice?.begin();
    // A modifier pressed on its own is only the start of a chord (shift for F)
    if (isModifierKey(e)) return;

    const ch = keyChar(e);
    const alt = e.altKey;

    // ─── Freeze menu: F, then the key for what to freeze ──────────────────────
    // a key a mode takes is the mode's alone: the page doesn't scroll or find on it
    if (_freezeMenu && onFreezeKey(e)) { e.preventDefault(); return; }
    if (ch === 'F' && !alt && !_freezeMenu) {
      setFreezeMenu(true);
      return;
    }

    // ─── Tuning mode: the tuning view is open ──────────────────────────────────
    if (state.tuningView?.isOpen() && onTuningKey(e)) { e.preventDefault(); return; }

    // ─── Select mode: r, from home or a list mode ──────────────────────────────
    if (ch === 'r' && !alt && !_selectMode) {
      setSelectMode(true);
      status(`select mode${_selection.length ? `: ${_selection.length} selected` : ''}`);   // its keys are on the cue line
      return;
    }
    if (_selectMode && onSelectKey(e)) { e.preventDefault(); return; }

    // ─── List mode toggle + dispatch ──────────────────────────────────────────
    if (!alt && own(MODE_KEYS, ch)) {
      const m = MODE_KEYS[ch];
      setListMode(_mode === m ? null : m);
      if (_mode === 'chan' && Bloom.maxChan === 0) {
        status('channel mode — maxChan is 0, raise max ch in ⚙ → midi to hear channels');
      } else {
        status(_mode ? `${MODE_NAME[m]} mode` : `${MODE_NAME[m]} mode off`);   // its keys are on the cue line
      }
      return;
    }
    if (_mode && onListKey(e, _mode)) { e.preventDefault(); return; }

    // ─── Home: the table in homeKeys.ts ──────────────────────────────────────
    const home = findHome(e, ch);
    if (home) {
      e.preventDefault();
      home.act(homeCtx(e, ch));
      return;
    }
    // opt with a key that means nothing with opt: nothing (not the plain key, as on Windows and Linux)
    if (alt) e.preventDefault();
  }

  /** What a home key's action can reach (homeKeys.ts HomeCtx) */
  function homeCtx(e: KeyboardEvent, ch: string): HomeCtx {
    return {
      e, ch, shift: e.shiftKey, alt: e.altKey, b: state.bloom, g: state.garden, state, onScreen: () => _onScreen,
      cameFrom: slot => { _onScreenRestored = true; _onScreen = { slot, same: false }; },
      peek: () => { _peek = true; showPeek(); },
      toLayer,
      status, refresh, play,
      verb: (label, fn, said = label) => { status(label); fn(); refresh(said); },
      withSlot: (label, fn, said = label) => {
        status(label);
        const src = state.garden.current;
        if (src) { fn(src); refresh(said); } else state.display?.setStatus('no bloom in slot');
      },
      previewSlot: src => {
        // play() calls refresh() internally which resets viz to state.bloom,
        // so set the preview AFTER play() returns (JS is single-threaded).
        if (_previewResetId !== null) clearTimeout(_previewResetId);
        play(src, `play slot [${state.garden.index}]`);
        state.viz?.setBloom(src, false);
        _previewResetId = setTimeout(() => {
          _previewResetId = null;
          state.viz?.setBloom(state.bloom);
        }, beatsToMs(src.dur()) + 200);
      },
      askCount: (label, last, act, max, min) => askCount(e, label, last, act, max, min),
      askBeats: (label, now, act) => askBeats(e, label, now, act),
      pattern: again => patternKey(e, 'events', again, 'the notes'),
      memo: _memo,
      onLoopCycle: loopCycle,
      voices: { on: () => !!_voices, toggle: toggleVoices, flip: flipVoice, duplicate: duplicateVoice, stopOther: stopOtherVoice },
      leaveListMode: () => { if (_mode) setListMode(null); },
      toggleHold, toggleMarks, setClean, newBloomTuning,
      selection: () => _selection,
      pins: () => _pinned,
      select, clearSelection, clearPins, invertPins, movePins,
    };
  }

  // ─── Fission / fusion (buttons in garden ▾, no keys) ──────────────────────
  function mergeGarden() {
    status('merge garden >> bloom');
    state.bloom.fromListOfBlooms(state.garden.slots);
    refresh('merge garden');
  }

  function curdle() {
    status('curdle bloom >> garden');
    const g = state.garden;
    state.bloom.curdle(0.2).forEach((piece, i) => g.slots.splice(g.cursor + 1 + i, 0, piece));
    refresh('curdle');
  }

  // ─── Two voices (a mode: opt-tab) ──────────────────────────────────────────
  // One bloom is the default. opt-tab brings in a second voice, B, a copy of
  // A to start; tab moves the focus. Every key acts on the focused voice: the
  // live bloom (state.bloom, the one object everything holds) takes the
  // focused voice's contents, and the other voice waits here with its own
  // history, pins, selection and freezes. Its loop, if it has one, is parked
  // in the scheduler and plays on, lit in the dimmed view over the main one.
  // opt-tab again goes back to one bloom (the focused one); the other is set
  // aside and comes back with the next opt-tab.
  interface Voice {
    bloom: Bloom;
    undo: HistoryEntry[];
    redo: HistoryEntry[];
    prevBloom: Bloom;
    prevSnap: ReturnType<typeof snap>;
    prevPins: number[];
    pinned: number[];
    selection: number[];
    prevHolds: Holds;
    holds: Holds;
  }
  const VOICE_NAMES = ['A', 'B'] as const;
  let _voices: { other: Voice; focus: 0 | 1 } | null = null;
  let _voicesAside: { other: Voice; focus: 0 | 1 } | null = null;
  const focusName = () => (_voices ? VOICE_NAMES[_voices.focus] : '');
  const otherName = () => (_voices ? VOICE_NAMES[1 - _voices.focus] : '');
  const ghostLight = (i: number, t: number, sh?: Shift) => state.ghost?.activateNote(i, t, sh);

  /** The focused voice as it stands, taken out of the handler (its history moves with it) */
  function takeFocused(): Voice {
    const b = state.bloom;
    return {
      bloom: b.clone(), undo: _undo.splice(0), redo: _redo.splice(0),
      prevBloom: _prevBloom, prevSnap: _prevSnap, prevPins: _prevPins,
      pinned: [..._pinned], selection: [..._selection],
      prevHolds: _prevHolds, holds: b.holds(),
    };
  }

  /** Make `v` the focused voice: its contents into the live bloom, its history into the handler */
  function giveFocused(v: Voice): void {
    const b = state.bloom;
    b.import(v.bloom);
    b.stack = v.bloom.stack.map(s => s.clone());
    b.setHolds(v.holds);
    _prevHolds = v.prevHolds;
    _undo.push(...v.undo); _redo.push(...v.redo);
    _prevBloom = v.prevBloom; _prevSnap = v.prevSnap; _prevPins = v.prevPins;
    _pinned.clear(); v.pinned.forEach(i => _pinned.add(i));
    _selection = [...v.selection];
  }

  /** A fresh voice from a bloom: no history of its own yet */
  function voiceFrom(b: Bloom): Voice {
    const c = b.clone();
    return {
      bloom: c, undo: [], redo: [], prevBloom: snapshotOf(c), prevSnap: snap(c), prevPins: [],
      pinned: [], selection: [], prevHolds: b.holds(), holds: b.holds(),
    };
  }

  /** The badge and the dimmed view say which voice has the focus */
  function voicesShown(): void {
    document.body.classList.toggle('voices', !!_voices);
    const badge = document.getElementById('voice-badge');
    if (badge) {
      badge.textContent = badgeText();
      badge.title = _voices ? `two voices: ${focusName()} has the focus${isParkedLooping(otherName()) ? `, ${otherName()} is looping` : ''} · tab switches · opt-x copies ${focusName()} into ${otherName()} · opt-tab back to one bloom` : '';
    }
    if (_voices) state.ghost?.setBloom(_voices.other.bloom); else { state.ghost?.deactivateAll(); state.ghost?.clear(); }
    state.viz?.setVoiceLanes(_voices ? [focusName(), otherName()] : null);
    watchMeeting();
    syncLock();
  }

  // Both looping at different lengths, they drift and come round together now
  // and then: the badge counts the beats to the meeting and the view flares on it
  let _meetTimer: ReturnType<typeof setInterval> | null = null;
  let _meetFlashAt = 0;
  /** "A · B", ↻ when the other loops, and where the two loops meet */
  function badgeText(): string {
    return _voices ? `${focusName()} ${_links.size ? '⇄' : '·'} ${otherName()}${isParkedLooping(otherName()) ? ' ↻' : ''}${meetingText()}` : '';
  }
  function meetingText(): string {
    const m = _voices ? nextMeeting() : null;
    if (!m) return '';
    if (m.inStep) return ' · in step';
    return ` · meet ${Math.max(1, Math.ceil(m.inMs / beatsToMs(1)))}`;
  }
  function watchMeeting(): void {
    if (!_voices) { if (_meetTimer) clearInterval(_meetTimer); _meetTimer = null; return; }
    if (_meetTimer) return;
    _meetTimer = setInterval(() => {
      if (!_voices) { watchMeeting(); return; }
      const m = nextMeeting();
      const badge = document.getElementById('voice-badge');
      if (badge) badge.textContent = badgeText();
      // a meeting within the next tick is set to flare on the beat (once), unless they're in step
      if (m && !m.inStep && m.inMs < 300) {
        const at = performance.now() + m.inMs;
        if (Math.abs(at - _meetFlashAt) > 100) {
          _meetFlashAt = at;
          setTimeout(() => state.viz?.meet(), m.inMs);
        }
      }
    }, 250);
  }

  /** The lock (F l): the focused voice held to the other's length, which only changes while it has the focus */
  function syncLock(): void {
    const on = (document.getElementById('voice-lock') as HTMLInputElement | null)?.checked ?? false;
    state.bloom.heldDur = _voices && on ? _voices.other.bloom.passDur() : false;
  }
  document.getElementById('voice-lock')?.addEventListener('change', syncLock);

  // ─── Links (F k h b u): the key, its centre, the time basis, the tuning held in common ──
  // Only the focused voice is changed by a key: after each change, what moved
  // in it is carried to the other (refresh → carryLinks). Linking makes the
  // other voice take the focused one's at once.

  /** After a change: carry what moved in the focused voice to the other. Returns what was carried */
  function carryToOther(): string[] {
    if (!_voices || !_links.size) { _linkSeen = null; return []; }
    const was = _linkSeen?.voice === focusName() ? _linkSeen.state : null;
    let moved: string[] = [];
    if (was) {
      const o = _voices.other;
      moved = carryLinks(state.bloom, was, o.bloom, _links);
      if (moved.length) { o.holds = o.bloom.holds(); state.ghost?.setBloom(o.bloom); }
    }
    _linkSeen = { voice: focusName(), state: linkState(state.bloom) };
    return moved;
  }

  document.getElementById('voice-link')?.addEventListener('change', e => {
    const on = (e.target as HTMLInputElement).checked;
    _links.clear();
    if (on) LINK_KEYS.forEach(k => _links.add(k));
    if (on && _voices) {
      const o = _voices.other;
      // the other voice takes this one's key, centre, basis and tuning at once
      if (LINK_KEYS.map(k => linkNow(state.bloom, o.bloom, k)).some(Boolean)) { o.holds = o.bloom.holds(); state.ghost?.setBloom(o.bloom); }
      _linkSeen = { voice: focusName(), state: linkState(state.bloom) };
    }
    voicesShown();
  });

  function toggleVoices(): void {
    if (_voices) {
      // back to one bloom: the focused voice stays; the other stops and is set aside
      stopParked(otherName());
      _voicesAside = _voices;
      _voices = null;
      voicesShown();
      status(`one bloom: ${VOICE_NAMES[_voicesAside.focus]} · opt-tab brings ${VOICE_NAMES[1 - _voicesAside.focus]} back`);
      return;
    }
    const back = _voicesAside;
    _voices = back ?? { other: voiceFrom(state.bloom), focus: 0 };
    _voicesAside = null;
    voicesShown();
    status(back ? `two voices: ${focusName()}, and ${otherName()} back · tab switches`
      : `two voices: B is a copy of A · tab switches · opt-tab back to one bloom`);
  }

  /** tab: the focus to the other voice. Each keeps playing (or not) as it was. */
  function flipVoice(): void {
    if (!_voices) { status('one bloom: opt-tab brings in a second voice'); return; }
    if (_previewResetId !== null) { clearTimeout(_previewResetId); _previewResetId = null; }
    const from = focusName(), to = otherName();
    const leaving = takeFocused();
    const coming = _voices.other;
    // the focused loop is parked under its voice, playing the bloom as it was left; the other's comes back
    parkLooper(from, leaving.bloom, ghostLight);
    state.ghost?.deactivateAll();
    giveFocused(coming);
    unparkLooper(to, state.bloom, (i, t, sh) => state.viz?.activateNote(i, t, sh), loopCycle);
    _voices = { other: leaving, focus: (1 - _voices.focus) as 0 | 1 };
    state.viz?.deactivateAll();
    voicesShown();
    refresh(`voice ${to}${isLooping() ? ' (looping)' : ''}${isParkedLooping(from) ? ` · ${from} plays on` : ''}`, false);
    selectionChanged();
    pinsChanged();
  }

  /** opt-x: the focused voice copied into the other; if both loop, the copy starts on the focused loop's next downbeat, in step */
  function duplicateVoice(): void {
    if (!_voices) { status('one bloom: opt-tab brings in a second voice'); return; }
    const v = _voices.other;
    v.undo.push({ bloom: snapshotOf(v.bloom), pins: [...v.pinned], holds: v.holds });
    v.redo.length = 0;
    v.bloom = state.bloom.clone();
    v.prevBloom = snapshotOf(v.bloom); v.prevSnap = snap(v.bloom); v.prevPins = [];
    v.pinned = []; v.selection = [];
    v.holds = state.bloom.holds(); v.prevHolds = state.bloom.holds();
    const other = otherName();
    let how = '';
    if (isParkedLooping(other) && isLooping() && state.out) {
      state.ghost?.deactivateAll();
      startParkedInStep(other, v.bloom, state.out, ghostLight);
      how = `, in step from ${focusName()}'s next downbeat`;
    } else setParkedBloom(other, v.bloom);
    voicesShown();
    status(`${focusName()} copied into ${other}${how}`);
  }

  /** '.' with nothing of the focused voice playing: stop the other voice's loop */
  function stopOtherVoice(): boolean {
    if (!_voices || !stopParked(otherName())) return false;
    state.ghost?.deactivateAll();
    voicesShown();
    return true;
  }

  /** Where the user is, for the cue line */
  function cueContext(): CueContext {
    const b = state.bloom;
    return {
      mode: _mode, layer: _layer, tuning: !!state.tuningView?.isOpen(), freezeMenu: _freezeMenu, select: _selectMode,
      help: helpOpen(), slices: state.tuningView?.isOpen() ? state.tuningView.picked().length : 0,
      selection: _selection.length, pins: _pinned.size,
      ragaMoves: b.sounding() !== b, intervals: b.hasIntervals(), figures: b.hasFigures(), held: isHeld(),
      pulsing: isPulsing() || isGardenPulsing(), looping: isLooping() || isGardenLooping(),
      slot: !!state.garden?.current,
      voice: _voices ? focusName() : undefined,
    };
  }

  markOnScreen();   // a restored session marks where its bloom came from
  syncFreezeUi();   // a restored autosave brings its holds
  return { voicesShown, otherVoice: () => _voices?.other.bloom ?? null, cueContext, onKey, togglePin, clearPins: () => clearPins(false), select, clearSelection, refresh, mergeGarden, curdle, stepTuningBy, setBaseTuning, setClean, syncTuning, toggleHold, leaveListMode: () => { if (_mode) setListMode(null); } };
}
