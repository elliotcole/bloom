// The editor's keys, one table: what's pressed, what it's called, what it
// does, and at which level (passes, or the notes of note mode). The help and
// the cue line are written from it.

import { ROWS } from './rows';
import type { RowKey } from './rows';

/** What the keys work on (the page is one) */
export interface Ed {
  play(runUp?: boolean): void;
  step(by: number, extend: boolean): void;
  seam(dir: 1 | -1, extend: boolean): void;
  flagStep(dir: 1 | -1, extend: boolean): void;
  edge(dir: 1 | -1, extend: boolean): void;
  section(): void;
  /** the pass the cursor is in, whole (note mode: every note of it) */
  pass(): void;
  clear(): void;
  zoom(factor: number): void;
  whole(): void;
  lane(): void;
  flag(): void;
  unflag(): void;
  cut(everyVoice: boolean): void;
  undo(): void;
  redo(): void;
  goTo(): void;
  open(): void;
  save(): void;
  exportTake(): void;
  exportScore(): void;
  help(): void;
  /** the selection to Bloom to work on; it comes back in its place */
  toBloom(): void;
  /** the notes coloured by velocity, or by channel again */
  hue(): void;
  /** loudness or pace as a shape over the selection, typed in */
  shape(kind: 'loud' | 'pace'): void;
  /** a row of the selection (its pitches, times, velocities, channels, intervals or lengths) typed, beginning as it is */
  typeRow(row: RowKey): void;
  copy(andCut: boolean): void;
  paste(): void;
  /** one row of what was copied over the selection: asks which, by its key */
  pasteRow(): void;
  run(): void;
  /** note mode, at the cursor pass's first onset */
  notes(): void;
  /** note mode: the cursor by onsets */
  noteStep(by: number, extend: boolean): void;
  /** note mode: the first onset of the pass before or after */
  notePass(dir: 1 | -1, extend: boolean): void;
  /** silence: the notes taken out, the time left */
  drop(): void;
  transpose(by: number): void;
  /** Bloom's palette on the passes */
  verbs(): void;
}

export type Level = 'pass' | 'note';

export interface Key {
  /** as `chordOf` spells it; several, if more than one key does it */
  chord: string[];
  does: string;
  group: 'move' | 'select' | 'notes' | 'rows' | 'edit' | 'view' | 'file';
  /** the level it works at; absent, both */
  level?: Level;
  /** its words on the cue line, keys and all; absent, it isn't on it */
  cue?: string;
  /** the one level whose cue line has it; absent, each it works at */
  cueAt?: Level;
  run(ed: Ed): void;
}

export const KEYS: Key[] = [
  { chord: ['space'], level: 'pass', group: 'move', cue: 'space play', does: 'play from the cursor, or stop. With a selection: play it, and stop at its end', run: ed => ed.play() },
  { chord: ['⇧space'], level: 'pass', group: 'move', does: 'play from two passes before the cursor, to hear a join', run: ed => ed.play(true) },
  { chord: ['ArrowLeft'], level: 'pass', group: 'move', cue: '← → pass', does: 'the pass before', run: ed => ed.step(-1, false) },
  { chord: ['ArrowRight'], level: 'pass', group: 'move', does: 'the next pass', run: ed => ed.step(1, false) },
  { chord: ['⌥ArrowLeft'], level: 'pass', group: 'move', cue: '⌥← → changes', does: 'back to where the bloom last changed', run: ed => ed.seam(-1, false) },
  { chord: ['⌥ArrowRight'], level: 'pass', group: 'move', does: 'on to where the bloom next changes', run: ed => ed.seam(1, false) },
  { chord: ['['], level: 'pass', group: 'move', cue: '[ ] flags', does: 'the flag before', run: ed => ed.flagStep(-1, false) },
  { chord: [']'], level: 'pass', group: 'move', does: 'the next flag', run: ed => ed.flagStep(1, false) },
  { chord: ['Home', '⌘ArrowLeft'], level: 'pass', group: 'move', does: 'the start', run: ed => ed.edge(-1, false) },
  { chord: ['End', '⌘ArrowRight'], level: 'pass', group: 'move', does: 'the end', run: ed => ed.edge(1, false) },
  { chord: ['g'], level: 'pass', group: 'move', cue: 'g go to', does: 'go to a time (1:02:10) or a pass (416)', run: ed => ed.goTo() },

  { chord: ['⇧ArrowLeft'], level: 'pass', group: 'select', cue: '⇧ select', does: 'select back a pass', run: ed => ed.step(-1, true) },
  { chord: ['⇧ArrowRight'], level: 'pass', group: 'select', does: 'select on a pass', run: ed => ed.step(1, true) },
  { chord: ['⌥⇧ArrowLeft'], level: 'pass', group: 'select', does: 'select back to where the bloom changed', run: ed => ed.seam(-1, true) },
  { chord: ['⌥⇧ArrowRight'], level: 'pass', group: 'select', does: 'select on to where the bloom changes', run: ed => ed.seam(1, true) },
  { chord: ['{'], level: 'pass', group: 'select', does: 'select back to the flag before', run: ed => ed.flagStep(-1, true) },
  { chord: ['}'], level: 'pass', group: 'select', does: 'select on to the next flag', run: ed => ed.flagStep(1, true) },
  { chord: ['⇧Home', '⌘⇧ArrowLeft'], level: 'pass', group: 'select', does: 'select back to the start', run: ed => ed.edge(-1, true) },
  { chord: ['⇧End', '⌘⇧ArrowRight'], level: 'pass', group: 'select', does: 'select on to the end', run: ed => ed.edge(1, true) },
  { chord: ['s'], level: 'pass', group: 'select', cue: 's section', does: 'select the section the cursor is in, flag to flag', run: ed => ed.section() },
  { chord: ['w'], group: 'select', cue: 'w r pass, run', cueAt: 'note', does: 'select the pass the cursor is in, whole (note mode: every note of it), so space plays it and stops', run: ed => ed.pass() },
  { chord: ['r'], group: 'select', does: 'select the run of passes round the cursor that play the same bloom, from one bloom change to the next (note mode: every note of them)', run: ed => ed.run() },
  { chord: ['Escape'], level: 'pass', group: 'select', does: 'let the selection go', run: ed => ed.clear() },

  { chord: ['Enter'], level: 'pass', group: 'notes', cue: '↵ notes', does: 'note mode: the notes of the passes one onset (a chord is one) at a time, from the cursor pass\'s first', run: ed => ed.notes() },
  { chord: ['space'], level: 'note', group: 'notes', cue: 'space play', does: 'play from the note cursor, or stop. With a selection: play it, and stop', run: ed => ed.play() },
  { chord: ['⇧space'], level: 'note', group: 'notes', does: 'play from a little before the note cursor', run: ed => ed.play(true) },
  { chord: ['ArrowLeft'], level: 'note', group: 'notes', cue: '← → onset', does: 'the onset before, on through the passes', run: ed => ed.noteStep(-1, false) },
  { chord: ['ArrowRight'], level: 'note', group: 'notes', does: 'the next onset', run: ed => ed.noteStep(1, false) },
  { chord: ['⌥ArrowLeft'], level: 'note', group: 'notes', cue: '⌥← → pass', does: 'the first onset of the pass before', run: ed => ed.notePass(-1, false) },
  { chord: ['⌥ArrowRight'], level: 'note', group: 'notes', does: 'the first onset of the next pass', run: ed => ed.notePass(1, false) },
  { chord: ['⇧ArrowLeft'], level: 'note', group: 'notes', cue: '⇧ select', does: 'select back an onset', run: ed => ed.noteStep(-1, true) },
  { chord: ['⇧ArrowRight'], level: 'note', group: 'notes', does: 'select on an onset', run: ed => ed.noteStep(1, true) },
  { chord: ['⌥⇧ArrowLeft'], level: 'note', group: 'notes', does: 'select back to the first onset of a pass', run: ed => ed.notePass(-1, true) },
  { chord: ['⌥⇧ArrowRight'], level: 'note', group: 'notes', does: 'select on through the last onset of the pass (there already: of the next pass), not into the next', run: ed => ed.notePass(1, true) },
  { chord: ['Escape'], level: 'note', group: 'notes', cue: 'esc passes', does: 'let the note selection go; with none, back to passes', run: ed => ed.clear() },

  { chord: ['x', 'Backspace', 'Delete'], group: 'edit', cue: 'x delete', does: 'delete the selection (or the pass, or the onset, under the cursor) and close the gap. Two voices: from this voice alone', run: ed => ed.cut(false) },
  { chord: ['X'], group: 'edit', does: 'two voices: delete that stretch of the clock from both', run: ed => ed.cut(true) },
  { chord: ['d'], group: 'edit', cue: 'd silence', cueAt: 'note', does: 'silence: take the notes of the selection out and leave the time where it was', run: ed => ed.drop() },
  { chord: ['m'], group: 'edit', cue: 'm flag', cueAt: 'pass', does: 'a flag here, or its name changed. Playing: where it is now', run: ed => ed.flag() },
  { chord: ['M'], group: 'edit', does: 'take the flag here away', run: ed => ed.unflag() },
  ...ROWS.map((r, i): Key => ({
    chord: [r.chord], group: 'rows', ...(i === 0 ? { cue: 'p t v c 5 T rows' } : {}),
    does: `the ${r.name} of the selection's onsets, typed: they begin as they are, and a shorter line goes over and over (${r.hint})`,
    run: ed => ed.typeRow(r.key),
  })),
  { chord: ['l'], group: 'edit', cue: 'l a shape', cueAt: 'pass', does: 'loudness as a shape over the selection, in % (100 flat, 60 100 louder and louder, 60 100 80 up then down)', run: ed => ed.shape('loud') },
  { chord: ['a'], group: 'edit', does: 'pace as a shape, in % (100 as played, 100 150 faster and faster); what follows moves up or back', run: ed => ed.shape('pace') },
  { chord: ['1'], group: 'edit', cue: '1 2 transpose', cueAt: 'note', does: 'down a semitone (as in Bloom); pressed again, the same edit goes further', run: ed => ed.transpose(-1) },
  { chord: ['2'], group: 'edit', does: 'up a semitone', run: ed => ed.transpose(1) },
  { chord: ['!'], group: 'edit', does: 'down an octave', run: ed => ed.transpose(-12) },
  { chord: ['@'], group: 'edit', does: 'up an octave', run: ed => ed.transpose(12) },
  { chord: ['e'], group: 'edit', cue: 'e Bloom', does: 'send the selection (or the pass, or the onset, under the cursor) to Bloom as one bloom, a new garden slot, to work on with all of Bloom; ⌘⇧E there sends it back in its place, as one edit', run: ed => ed.toBloom() },
  { chord: ['⌘k'], group: 'edit', cue: '⌘k verbs', does: 'Bloom\'s palette on the selected passes, each made a bloom and back; passes that sound the same come out the same. Note mode: on the selected notes alone (or the onset under the cursor)', run: ed => ed.verbs() },
  { chord: ['⌘c'], group: 'edit', cue: '⌘c ⌘v copy', cueAt: 'pass', does: 'copy the selection (or the pass under the cursor) of this voice', run: ed => ed.copy(false) },
  { chord: ['⌘x'], group: 'edit', does: 'copy it, then delete it', run: ed => ed.copy(true) },
  { chord: ['⌘v'], group: 'edit', does: 'put what was copied in before the cursor; with a selection, in its place', run: ed => ed.paste() },
  { chord: ['⌘⇧v'], group: 'edit', does: 'one row of what was copied over the selection, over and over: then its key, p t v c 5 or T', run: ed => ed.pasteRow() },
  { chord: ['⌘z'], group: 'edit', cue: '⌘z undo', does: 'undo', run: ed => ed.undo() },
  { chord: ['⌘⇧z'], group: 'edit', does: 'redo', run: ed => ed.redo() },

  { chord: ['ArrowDown'], group: 'view', cue: '↓ ↑ zoom', cueAt: 'pass', does: 'closer', run: ed => ed.zoom(0.5) },
  { chord: ['ArrowUp'], group: 'view', does: 'wider', run: ed => ed.zoom(2) },
  { chord: ['0'], group: 'view', does: 'the whole performance', run: ed => ed.whole() },
  { chord: ['h'], group: 'view', does: 'colour the notes by velocity (soft blue to loud red), or by channel again', run: ed => ed.hue() },
  { chord: ['Tab'], group: 'view', does: 'two voices: the other voice (from note mode, at pass level)', run: ed => ed.lane() },
  { chord: ['?'], group: 'view', cue: '? keys', does: 'these keys', run: ed => ed.help() },

  { chord: ['⌘o'], group: 'file', does: 'open a take (.bloomtake) or an edit of this one (.bloomedit)', run: ed => ed.open() },
  { chord: ['⌘s'], group: 'file', does: 'save the edit: a small file beside the take, which stays as it was', run: ed => ed.save() },
  { chord: ['⌘e'], group: 'file', does: 'write the edited performance as a take, to play in Bloom', run: ed => ed.exportTake() },
  { chord: ['⌘⇧e'], group: 'file', does: 'write it as a score (MusicXML)', run: ed => ed.exportScore() },
];

export interface Pressed { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/**
 * A key press as the table spells it: ⌘ (or ctrl), ⌥, ⇧, then the key. A
 * character already says whether shift was down ("M", "{"), so ⇧ is written
 * only for a named key (⇧ArrowLeft, ⇧space) or with ⌘ (⌘⇧z).
 */
export function chordOf(e: Pressed): string {
  const cmd = e.metaKey || e.ctrlKey;
  let key = e.key === ' ' ? 'space' : e.key;
  if (cmd && key.length === 1) key = key.toLowerCase();
  const shift = e.shiftKey && (key.length > 1 || cmd);
  return `${cmd ? '⌘' : ''}${e.altKey ? '⌥' : ''}${shift ? '⇧' : ''}${key}`;
}

/** Whether a key works at a level */
export const atLevel = (k: Key, level: Level): boolean => k.level === undefined || k.level === level;

const BY_CHORD: Record<Level, Map<string, Key>> = {
  pass: new Map(KEYS.filter(k => atLevel(k, 'pass')).flatMap(k => k.chord.map(c => [c, k] as const))),
  note: new Map(KEYS.filter(k => atLevel(k, 'note')).flatMap(k => k.chord.map(c => [c, k] as const))),
};
export const keyFor = (e: Pressed, level: Level = 'pass'): Key | undefined => BY_CHORD[level].get(chordOf(e));

const NAMES: [string, string][] = [['ArrowLeft', '←'], ['ArrowRight', '→'], ['ArrowUp', '↑'], ['ArrowDown', '↓'], ['Escape', 'esc'], ['Backspace', '⌫'], ['Delete', 'del'], ['Home', 'home'], ['End', 'end'], ['Tab', 'tab'], ['Enter', '↵']];
/** A chord as it's shown */
export function shown(chord: string): string {
  return NAMES.reduce((s, [a, b]) => s.replace(a, b), chord);
}

const GROUPS: [Key['group'], string][] = [['move', 'moving'], ['select', 'selecting'], ['notes', 'notes'], ['rows', 'the rows, as Bloom\'s lists'], ['edit', 'editing'], ['view', 'the view'], ['file', 'files']];

/** The guide's section on the editor (the same guide the bloom's ? links to) */
export const GUIDE_URL = 'https://github.com/elliotcole/bloom/blob/main/web/GUIDE.md#the-editor-editor';

/** The help: every key by group, a pair of keys that go opposite ways on one line, and the guide */
export function helpHtml(): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const groups = GROUPS.map(([g, title]) => {
    const rows = KEYS.filter(k => k.group === g).map(k => `<tr><td>${k.chord.map(c => `<b>${esc(shown(c))}</b>`).join(' ')}</td><td>${esc(k.does)}</td></tr>`);
    return `<h3>${title}</h3><table>${rows.join('')}</table>`;
  }).join('');
  return `${groups}<p class="help-links"><a href="${GUIDE_URL}" target="_blank" rel="noopener">the guide</a></p>`;
}

/** The cue line for a level: the keys worth having in view there */
export function cueLine(level: Level = 'pass'): string {
  return KEYS.flatMap(k => (k.cue && atLevel(k, level) && (k.cueAt ?? level) === level ? [k.cue] : [])).join('   ');
}
