// Cues: one quiet line under the header with the few keys that belong to where
// you are. Not a list of everything (? is that), and not what the last key did
// (the notice is that): a reminder of what's possible here.
//
// A mode takes every key, so its own keys replace everything else. At home the
// situations that open up keys stack, two at most, most pressing first. With
// nothing special going on, the line teaches: it shows space · n · ?, and every
// half minute a lesser-known key instead.

export type CueMode = 'pitch' | 'time' | 'vel' | 'chan' | 'iv' | 'fig';

export interface CueContext {
  mode: CueMode | null;
  layer?: boolean;          // on the mode's second layer (velocity: the accents, time: the lengths)
  tuning: boolean;          // tuning mode (the pie)
  slices?: number;          // tuning mode: slices selected
  help?: boolean;           // the ? overlay is open
  freezeMenu: boolean;
  select?: boolean;         // select mode (r)
  selection: number;        // events selected
  pins: number;             // events pinned
  ragaMoves: boolean;       // a raga sounds some notes other than written
  intervals: boolean;
  figures: boolean;
  held: boolean;            // a tuning held over every bloom
  pulsing: boolean;
  looping: boolean;
  slot: boolean;            // the selected garden slot holds a bloom
  voice?: string;           // two voices: the focused one's name
}

const MODE_CUES: Record<CueMode, string> = {
  pitch: '9 0 rotate · q snap to the scale · ( ) pivot · { merge · esc home',
  time: '9 0 rotate · k K a duration palette or a rhythm cell · q quantize · { } merge / divide · ! @ double / half time · T lengths · esc home',
  vel: '9 0 rotate · y unify · q fewer levels · l L tilt · { merge · V accents · esc home',
  chan: '9 0 rotate · y unify · q fewer channels · n N new (in use / any) · l L tilt · { merge · esc home',
  fig: '↵ type them (tab: divide insert superimpose · vel %) · n N new · ; : longer / shorter · a z add / drop · B clear · esc home',
  iv: '↵ type them: -P5/10 (tab: vel %) · 7 & sparser / denser · - = evener / uneven · ; : thicker / thinner · q into the scale · esc home',
};

/** On a second layer: a list of ratios over the list, cycling on its own */
const LAYER_CUES: Partial<Record<CueMode, string>> = {
  vel: 'accents: ↵ type them (1.4 louder, 0.6 softer) · 9 0 rotate: the emphasis moves · 1 2 softer / louder · - = flatter / sharper · * bake · V the velocities',
  time: 'lengths: ↵ type them (0.3 short, 2 ringing on) · 9 0 rotate · 1 2 shorter / longer · - = evener / sharper · T the times',
};

const TUNING_CUE = 'l pick a tuning · 3 4 a comma · # $ breeze · click a slice · opt-k 1/1 there · esc home';
const FREEZE_CUE = 'p t v c 5 g freeze · d duration · e unpin · F or esc closes';
const SELECT_CUE = '= - more / fewer · 9 0 rotate · l L loud / soft · h H high / low · d D long / short · e every Nth · o same pitch classes · i invert · x to pins · p t v c act on these · esc home';
const IDLE_CUE = 'space play · n new · ? all keys';

/** Lesser-known home keys, one at a time while nothing else needs saying */
const TIPS = [
  "' vary: a few small changes at once",
  'S scramble in chunks: phrases survive (asks how many)',
  '- = calm / intensify',
  '{ } merge / split a note (} asks into how many)',
  '" repeat every list (how many times?) · Z fit them to the notes',
  'opt-z: velocities, channels, intervals and figures to one length, coming round together',
  '( ) pivot on the highest / loudest note',
  '[ ] step the scale flatward / sharpward',
  'l L tilt the line down / up',
  '# $ breeze: some notes a scale step',
  'k K j J choose, slant, lift, reduce the scale',
  'opt-k key centre: select a note, it becomes the tonic (no pitch moves)',
  'e E shear some an octave outward / gather some inward',
  'w draw curves · W remove doubles',
  '; : clump / flatten chords',
  'p, then s u d: move only the pitches',
  'd patterns: braid, pyramid, or type your own (123 +1) · D the last again',
  'opt-p push a save point · opt-shift-p pop back',
  'cmd-k wheels: one accent in a velocity list one longer than the notes, drifting round each cycle',
  'opt-n name the bloom, give it a colour',
  'drag a box: del deletes, cmd-c cmd-v copy and paste the events',
  'copy a figure, select a note, cmd-shift-v: the figure again, starting there',
  'opt-r sets the selection and pins aside, and brings them back',
  'opt-1 … 9 change the view',
  'opt-0 the orrery: every list a ring, turning at its own length',
  'opt-o the road: the notes come at you as tiles, what plays next laid out ahead',
  'opt-v the weave: the performance as cloth, a row per note, a thread per list (shift saves it as an image)',
  'F freeze lists while you keep playing',
  't k: a duration palette (ternary, aksak, fibonacci) or a rhythm cell (type 5/8, or 3 3 2)',
  'a duration palette holds the times like a key: 1 2 move its basis, F t lets go',
  'select notes, 5, ↵: type chords, (+P5 -3rd), onto just those',
  'opt-Z: every list comes round on note N (asks which)',
  'r select mode: = a few at random, then p and 3: only those move',
  'r l: the loudest notes selected (again: the next loudest too) · x pins them',
  'T tuning mode · opt-t hold the tuning',
  '5 ↵ add a chord every few notes: -P5/10',
  'b ↵ figures: 0 (1 2 3) 0 — a note plays do re mi in its time',
  'b ↵ figures: @3 — a note plays garden slot 3 from itself',
  'b ↵ tab: figures divide the note, insert into the flow, or superimpose on their own timeline',
  'b or 5 ↵ tab: vel % — how loud figures or added notes are against their note',
  'p t v c list modes: one key, one verb in each',
  '↓ save into the garden · ↑ lift a slot back',
  'shift-↑ while looping: a soft swap, the lists of the same length carry on',
  'opt-space while looping: peek at a garden slot without hearing it, ← → through the garden',
  'opt-↑: only the slot\'s notes come in; the other lists play on where they are (in a list mode: that list alone)',
  'opt-tab two voices: a second bloom looping beside the first, tab moves the focus',
];
const TIP_EVERY_MS = 30_000;

/** The situations at home that open up keys, most pressing first */
function situations(c: CueContext): string[] {
  const out: string[] = [];
  if (c.selection) out.push('esc clears · shift-esc inverts · keys act on these only');
  if (c.pins) out.push(c.selection ? 'esc again unpins · click toggles a pin' : 'esc unpins · click toggles a pin');
  if (c.ragaMoves) out.push('* bake what you hear');
  if (c.figures) out.push('b figures mode · * bake · B clear');
  if (c.intervals) out.push(c.ragaMoves ? '8 reset intervals' : '7 & sparser / denser · * bake · 8 reset');
  if (c.held) out.push('opt-t releases the hold');
  if (c.pulsing) out.push('< > rate · . stop');
  else if (c.looping) out.push('. stop');
  if (c.slot) out.push(c.looping || c.pulsing ? '↑ lift · opt-space peek at the slot' : '↑ lift · shift-space play the slot');
  if (c.voice) out.push(`voice ${c.voice} · tab the other · opt-x copy into it · F l its length · F k link · opt-tab one bloom`);
  return out;
}

/** While a take plays back (perform ▾ → take): only the view is yours */
export const TAKE_CUE = 'playing the take · opt-0 … 9 opt-o opt-v view · opt-c clean · \\ console · | labels · opt-\\ lanes · ← → skip 10 s (shift: 1 min) · . stops it';

/** What the line says now; `now` turns the tips */
export function cueFor(c: CueContext, now = Date.now()): { text: string; tip: boolean } {
  // esc undoes the outermost thing first: the help, then a mode's own hold, the mode, the selection, the pins
  if (c.help) return { text: 'esc or ? closes the help', tip: false };
  if (c.tuning) return { text: c.slices ? TUNING_CUE.replace('esc home', 'esc lets go of the slices (again: home)') : TUNING_CUE, tip: false };
  if (c.freezeMenu) return { text: FREEZE_CUE, tip: false };
  if (c.select) return { text: SELECT_CUE, tip: false };
  if (c.mode) return { text: (c.layer && LAYER_CUES[c.mode]) || MODE_CUES[c.mode], tip: false };
  const s = situations(c);
  if (s.length) return { text: s.slice(0, 2).join('   ·   '), tip: false };
  const turn = Math.floor(now / TIP_EVERY_MS);
  return turn % 2 === 0 ? { text: IDLE_CUE, tip: false } : { text: TIPS[Math.floor(turn / 2) % TIPS.length], tip: true };
}
