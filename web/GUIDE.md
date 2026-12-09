# Bloom — a guide to the keyboard

`?` shows the keys on screen at any time, and there's a two-page
[printable cheat sheet](https://bloom.ecc.xyz/cheatsheet.pdf) (US letter). This page explains how the pieces fit
together. The keyboard was reorganised in October 2026.

---

## The bloom

A bloom is a set of parallel lists:

| list | what it holds |
|---|---|
| **notes** | pitches; a sub-list is a chord |
| **time** | the time from each note to the next, in beats |
| **velocities** | 1–127; 0 is a rest |
| **channels** | which MIDI channel (instrument) plays each note |
| **intervals** | chords added at playback above or below the notes, by name: `-P5/10` is a fifth below every tenth note (intervals mode: `5`) |

The lists don't have to be the same length. Each one cycles at its own length,
so a 5-note bloom with 4 velocities drifts in and out of phase as it loops.
That holds in the loop (`,`) and the pulsar (`/`); a single play (space)
always starts every list at its beginning.

## Four levels of control

You can work at four levels. In the order you'll probably use them:

1. **Gestures**: one key nudges the whole bloom: pitch, rhythm, dynamics and channels together.
2. **Whole notes**: reorder or repeat notes. Each note keeps its own rhythm, dynamic and instrument.
3. **Pitch**: most home keys change only the pitches.
4. **One list**: `p`, `t`, `v` or `c` enters a mode where the keys act on pitch, time, velocity or channels alone.

Levels 1–3 live at **home**. Level 4 is a **list mode**. Pitch has both: the common pitch moves are bare keys at home, and `p` gives the full set of list verbs for pitch.

---

## Gestures (home)

| key | gesture | what it does in one press |
|---|---|---|
| `-` | **calm** | merges a note into its neighbour, softens and flattens the accents, pulls the outermost pitches a scale step inward, maybe moves a stray channel to the most-used one |
| `=` | **intensify** | splits a note in two, louder with sharper accents, pushes the outermost pitches a scale step outward, brings back one rest, maybe moves one channel |
| `'` | **vary** | about 1 in 5 pitches move a scale step, sometimes a merge is traded for a split elsewhere, small velocity changes, a few channel swaps within the ones in use |
| `{` | **merge** | one note absorbs the next one's time |
| `}` | **split** | asks how many slices (2 to start; it remembers), then one note becomes that many repeats sharing its length |

Each press is small; press again to go further, and **cmd-Z** to step back. The step sizes are in `GESTURE` near the top of
`src/core/Bloom.ts`.

**Rhythm only changes by splitting and merging**, so the total duration stays
the same and durations stay among halves and doubles of what's already there.
Merges prefer pairs that add up to a duration you already use (½ + ½ → 1); splits
prefer notes whose slice you already use (a split into 3 or more brings in
new durations: that's the point of asking).

## Whole notes (home)

These move each note together with its time, velocity, channel and interval.

| key | | key | |
|---|---|---|---|
| `s` | scramble | `S` | scramble in chunks: asks how many (2 up to the notes), cuts the notes into that many runs and reorders the runs, so phrases survive (3 to start; it remembers) |
| `R` | mirror | `9` `0` | rotate ← → |
| `u` | stutter | `U` | sputter |
| `d` | patterns: the palette (braid, pyramid, … or type your own; see **Patterns**) | `D` | the last pattern again |
| `h` | thin: drops some notes, each giving its time to the note before | `H` | thicken: a few of the longest notes (3 at most) each give half their time to a new note a scale step or three away, at the level of the quietest note, so new notes land in the gaps behind the loud ones and the phrase stays |
| `g` | gap (rests) | `G` | unGap |
| `z` | drop last | `a` / `A` | add one (in scale / any) |
| `"` | repeat: asks how many times, then every list plays that many times over (2 to start; it remembers) | `Z` | fit: every list made the notes' length, a longer one cut, a shorter one looped round, so all the loops come round together |
| | | opt-`z` | fit to a length: asks how long, then the velocity, channel, interval and figure lists are cut or looped round to it, so they come round together against a long bloom (the notes and times keep their own lengths). A list written folded, `P5/6`, counts its steps one by one |
| opt-`d` | cut to a length in beats: asks how long (offering the length it is now; `4`, `2.5`, `3/2` all do), then the bloom ends there, the notes and their times cut, the last time shortened to land on it | opt-`s` | squeeze to a length in beats: every time scaled by the same amount so one pass of the notes lasts that long; no note is lost and the shape stays. A locked rhythm palette moves with it, basis and all |

**Lengths and accents: the second layers.** Two lists of ratios that sit over another list and cycle at their own length, 1 meaning *as it is*. The **lengths** multiply each note's length (0.3 short, 2 ringing on; with a fixed sustain they scale that); the **accents** multiply each velocity (1.4 louder, 0.6 softer; a rest stays a rest, a note stays within 1–127). `0.3 1 1` against five notes moves the staccato round; `1.4 1 1 1 1 1` against seven moves the emphasis one note earlier every time round. In time mode `T` goes to the lengths, in velocity mode `V` to the accents, and the same key again comes back; shift-`V` anywhere goes straight to the accents. There the mode's keys work on the layer: `↵` types it (shift-`↵` looped to the notes), `9` `0` rotate it, `1` `2` `!` `@` scale it (by 1.1 and 1.5), `-` `=` draw it towards 1 or away, `i` turns each upside down (1.25 ↔ 0.8), `3` `4` `o` `O` `y` `m` `M` `n` `a` `A` `z` `d` `"` `Z` opt-`z` `x` opt-`↑` as on any list. Keys for the list itself (`q`, `k`, `}`, opt-`d`) say so and do nothing. A change is heard at once. `*` in velocity mode bakes the accents into the velocities (played out until the two come out even) and sets them back to 1. The header shows `V·ACC` or `T·LEN`, and the strip along the bottom shows the layer. While a layer does something (any value not 1), it has a lane of its own under its list (`len` under time, `acc` under vel), a ring in the orrery and threads in the weave, and it counts in the lengths in the header (`p7 acc6 ↻42`); while you work on it the lane shows even at all 1s, but not at a lone `1`, which is the layer off (dropping values goes no shorter). While a loop runs, the picture shows the velocities as they sound. Both are saved with the bloom and undo takes them back. Selected events don't narrow a layer: it has no events, it cycles on its own.

**Wildcards.** In the typed line (`↵`) of the pitches, velocities, channels or accents, an entry can be a **range**, `30-60`, or `*`, and it is picked afresh each time the list comes round to it: `100 70 30-60 * 40` plays 100, 70, something from 30 to 60, something within the range the list's fixed values use (40 to 100 here), then 40, and a different pair next time round. On the pitches a range is written with notes, `C4-G4` (or `60-67`), and picks notes of the scale between them (with no scale applied, the pitch classes of the fixed notes); `*` picks among the scale's notes between the lowest and highest fixed note. On the channels `*` picks one of the channels in use; on the accents a range is ratios, `0.6-1.4`. In the list a wildcard holds the middle of its range, and the lane, the strip and the line show it as typed. The list keys work round them: a wildcard rides its place when the list is turned, reordered, shortened or repeated, and moves by as much as its value does when a verb moves it (a nudge moves a range up or down); `n` (a fresh list) clears them, and typing the list without them takes them out. Each playing draws afresh, and each pass differs; what was picked is what went out, so a take keeps it exactly as played. A **choice**, `(0|40)` (or `0|40`), picks one of its values each time round: `(C4|G4)` on the pitches, `(0|2)` on the channels; a nudge moves all its values. A range may be written in brackets too, `(30-60)` or `<30-60>`. Wildcards are saved with the bloom and undo takes them back. Typed onto a selection, each selected note takes its wildcard (round and round, as the values do) and the rest of the list keeps its own: select the rests with `r .`, then `v ↵ (0|40)`. Durations don't take wildcards (yet).

**Channel groups.** In the typed line of the channels, a group in parentheses, `(0 1)`, sends each note at that place to every channel of it at once: `2 (0 1) 3` plays the second note (with its added notes and its figure) on channels 0 and 1 together, to double a voice across two instruments. The list holds the group's first channel, and the group rides its place like a wildcard: turned, reordered, shortened or repeated with the list, moved by a nudge (all its channels by as much), cleared by `n` or by typing the list without it. The lane, the strip and the line show it as typed. What goes out is a note on each channel, so a take keeps the doubling. Saved with the bloom; undo takes it back.

**Come round in N: opt-shift-`z`.** Asks N, then every list but the notes is cut or looped to the length nearest its own that divides N, so they are all back at their start on note N (the header's ↻ shows the notes it takes with the notes' own length counted in).

If the lists are phasing, they go on phasing: a whole-note move carries along
the lists that are in step with the notes (as long as they are) and leaves the
others exactly as they were. Nothing lines the lists up but `Z`.

**Breeze**: `#` `$` move only some notes a scale step, not the whole bloom in
lockstep. The **share** is the average fraction moved per press (30%, always at
least one). The notes are scattered, and chord tones move independently.

On repeated presses the breeze leans toward notes it moved recently, so it
tends to carry a few voices somewhere. Any note can still be picked. A note
moved on the last press is about 2.5× as likely to move again (roughly 54%
versus 20% for the others), and the lean fades over a few presses. Any
other edit to the pitches starts the breeze fresh.

The settings are in `GESTURE` (`breeze`, `breezePull`, `breezeMemory`). In the
list modes, `#` `$` do the same with a palette step, with the same memory.

**Pitches only**: go into pitch mode (`p`). There `s S R u U 9 0 d D` move
only the pitches; rhythm, dynamics and channels stay where they are.

## Patterns (`d`)

`d` opens the pattern palette: braid, pyramid and the other presets, each
shown with what it would read on your bloom (`123 234 345`) and how long the
result would be. Type to filter them by name, or type a pattern of your own;
`↑` `↓` move, `↵` or a click bakes it, `esc` leaves. `D` bakes the last pattern
again without opening the palette.

At home it writes whole notes out, each keeping its own time, velocity and
channel (lists phasing against the notes stay phasing). In a list mode it
writes out that list alone (in pitch mode, the pitches alone), so you can
stretch, say, the velocities into a long patterned list under the same notes.

A pattern is a **first window**, then **how its edges move** each round, then
**flags**:

- `123 +1` braid (123 234 345) · `1 0,+1` pyramid (1 12 123 …) · `1..n +1,-1`
  a wedge closing in · `13 +1` thirds · `1213 +1` a sequence · `53124` (no
  movement) a reordering, played once
- one number moves both edges; `left,right` moves them apart (`0,+1` grows
  to the right, `+1,0` shrinks from the left)
- indices count from 1; `n` is the last, `a..b` a range; a single word is read
  digit by digit (`123`), and with spaces each word is one index (`1 10 11`)
- `*` a random note from the window, `**` one from anywhere (rolled once, when
  it bakes)
- flags: `r` each window backward, `a` alternate windows backward, `|` there
  and back, `~` wrap round the end, `x2` each window twice
- a shape (`13`, `1213`, a `*`) only travels at a fixed width: a window that
  grows or shrinks reads a plain run
- it stops when a window would run off the end; past 200 notes the palette
  warns, and at 500 it cuts the pattern, a whole window at a time

PATTERNS-GUIDE.md teaches it step by step, with exercises.

## Pitch (home)

| key | | key | |
|---|---|---|---|
| `m` | mutate (scale steps) | `M` | mutate (chromatic) |
| `1` `2` | ∓ semitone | `!` `@` | ∓ octave |
| `3` `4` | ∓ scale step | `#` `$` | **breeze**: some notes ∓ a scale step |
| `e` / `E` | shear (a third of the notes an octave outward, same pitch class) / gather (the opposite: some of the outer notes an octave inward, so the range narrows) |
| `l` / `L` | tilt down / up (each press a scale step steeper) | | | `[` / `]` | step flatward / sharpward |
| `i` / `I` | invert / around the mean | | |
| `(` / `)` | pivot (highest / loudest) | `w` / `W` | draw curves / remove doubles |
| `;` / `:` | clump / flatten chords | `k K j J` | scales: choose, slant, lift, reduce |

Sorting is a list-mode verb (`o` / `O` in `p`, `t`, `v`, `c`): at home the keys do nothing. **Wheels within wheels** is in the command palette (cmd-K, `wheels`): one accent, then quiet, in a velocity list one longer than the notes, so the accent moves round each cycle.

## Other home keys

- **Playing:** space plays the bloom once; shift-`space` plays the selected garden slot (the picture shows it meanwhile). opt-`space` peeks at it instead: the slot is shown, dimmed and silent, while the loop plays on. ← → step through the garden, ↑ lifts the slot you're looking at, and `esc` or opt-`space` brings back the bloom. Any other key brings back the bloom first, then acts on it. `,` loops the bloom and `/` pulses it (one play every few beats: `<` `>` set how many); opt-`,` and opt-`/` do the same with the whole garden, slot by slot. `~` holds and lifts the sustain pedal on every channel in use. `` ` `` records what a MIDI keyboard plays until `` ` `` again, as the bloom (notes struck together become a chord).
- **Stopping:** `.` stops the loop, the pulsar and the garden's: nothing more starts (a figure's later steps included) and what sounds ends in its own time. With nothing running, `.` is a panic: every note off, now.

- **Saving into the garden:** `↓` saves the bloom into the selected slot, replacing what was there; opt-`↓` inserts it before that slot instead; shift-`↓` inserts an empty slot there, and `↵` makes an empty slot just after it and moves there (on an empty slot it does nothing). opt-`del` deletes the slot and the rest close up.
- **Naming:** opt-`n` names the bloom and gives it a colour (none, red, orange, yellow, green, blue, violet; the first letter picks). The garden shows the colour as a wash over the slot and a ring round the picture, and the name in the slot's top-left corner; the console shows the name. Both are saved with the garden. A name names one bloom, and stays through changes: saved back into the slot it came from, it keeps its name; saved changed into any other slot (or inserted), it's a new bloom, unnamed. Saved unchanged anywhere, it keeps it. The colour carries on to its descendants and fades a step with each save into the garden, so a journey away from an anchor shows how far it has gone; naming again makes a new anchor at full colour.
- **The slot on screen:** the garden marks the slot the bloom on screen came from, in its bottom-left corner: a filled dot and *on screen* while the bloom is still exactly that slot (renaming it aside), a hollow one and *from here* once you've changed it. While it loops or pulses the mark says *looping* (*looping, changed* once changed) and the dot breathes. When that slot has scrolled out of view, a chevron at that edge of the strip points to it. Saving or lifting moves the mark; deleting the slot takes it away.
- **Tuning colours:** each tuning has a colour of its own, so the garden shows which world each bloom lives in: a dot and the tuning's name in the slot's top-right corner, and an arc of that colour under the picture. The ◊ badge wears the same colour. 12-TET has none. A tuning keeps its colour from session to session, unless two in the garden would share one, when the later one moves to the next free colour.
- **Launch quantize:** **play ▾** → launch. On, a bloom lifted with `↑` while the loop runs waits for the loop to come round, then starts from its first note with its lists together, so you can't land in the middle of a bloom. Stopping the loop lands it at once.
- **Soft swap: shift-`↑`.** While the loop runs, the lifted bloom always waits for the loop to come round (launch on or off), and every list as long as the one it replaces carries on from where that one had got to instead of starting again: a 6-step accent pattern over a 5-note bloom runs straight on through the swap, mutated notes and all. A list of a new length starts from its top, and so do the notes. A plain `↑` still starts everything from the top. A carried list is shown turned to where it is (as `9` `0` would turn it), so saving keeps it there. The bloom remembers how far each list was turned, through saves too, so the next soft swap carries on from where the pattern itself has got to: the same list lifted again and again runs on unbroken however many times the loop has gone round. A list you turned yourself with `9` `0` isn't counted, so it comes in turned, a jump on purpose.
- **Lift only the notes: opt-`↑`.** The slot's notes replace the bloom's at once, and nothing else changes: the times, velocities, channels, intervals and figures stay as they are, and while the loop runs each of them carries on from where it had got to, and so do the notes (the new ones read from the same place). Pinned events keep their notes. cmd-z takes it back.
- **Blending with the selected garden slot:** `x` interlace, `X` blend, `f` lift shape, `C` cast.
- **Intervals:** `5` enters intervals mode (`↵` there to type them); at home `6` `^` widen / narrow (with none set, `6` starts a fifth below every fourth note), `7` `&` sparser / denser, `8` reset, `*` bake into notes (with a raga attached, it also writes the notes as they sound; with figures, those too). See **Intervals** below.
- **Figures:** `b` enters figures mode (`↵` there types them), `B` clears them. See **Figures** below.
- **Merge and split the garden:** buttons in **garden ▾** (with save and load). **merge** joins every slot into the bloom; **curdle** splits the bloom into pieces inserted after the current slot.
- **New:** `n` a new bloom in the same scale, `N` a new bloom on any of the twelve pitches (`t n` and `v n` give new times or dynamics for the same pitches). Lowercase stays in the key; shift opens up to all twelve, wherever that applies. For new pitches on the same rhythm, use pitch mode: `p n` (in scale) or `p N` (any).
- **Undo:** cmd-Z steps back one change, cmd-shift-Z forward again. Every
  change is remembered (the last 300).
- **Save points:** opt-`p` pushes the bloom onto a stack, opt-shift-`p` pops
  back to it.

## Tunings: `T` (tuning mode), opt-`t` (hold)

Load Scala (`.scl`) files in **bloom ▾** → tuning → **load .scl files**, or with **load .scl** in the
tuning view (`T`), where the first one loaded becomes the bloom's tuning: pick
several at once.
Scales of up to twelve notes to the period are taken; larger ones are listed
as skipped, with the reason. A scale of fewer than twelve (a raga's seven) is
folded onto the keys: each key sounds the scale's note nearest its 12-TET
place, so whatever plays falls into that one tonality (in a 7-note Darbari, E
F F♯ all sound its 4/3, and B the C above). The tuning view shows each of its
notes once and says how many it has; **export .scl** writes just those. The
library stays in this browser.

- **Each bloom has its own tuning.** In tuning mode (`T`), `]` steps to the
  next loaded tuning and `[` to the one before; 12-TET comes first. The
  **bloom ▾** → tuning picks one too. A bloom keeps its tuning in the garden and in
  saved files, and the garden loop retunes as each bloom comes round. `n` keeps
  the tuning, as it keeps the scale; `N` starts from 12-TET.
- **Hold: opt-`t`** (anywhere). The tuning that's sounding then plays over
  every bloom: moving through the garden, the loop, loading and undo all keep
  it, so you can try tunings against one bloom after another without each
  resetting it. While held, `]` / `[`, **bloom ▾** → tuning and the tuning view
  change the held tuning, not the blooms; new blooms (`n`, `N`) take it as
  their own. The blooms keep their own tunings, and opt-`t` again gives them
  back. The header shows `◊ held: ji-5 @ D`. In the tuning view, **held root**
  chooses whether its root follows each bloom's key or stays where it is, and
  **keep in this bloom** makes it this bloom's own. A hold never outlasts the
  session.
- **The root follows the key.** A bloom has a key only when a scale is
  attached (`k` and the other scale keys attach one); degree 0 of the file
  then sits on that key, as a key signature names it: the major scale holding
  all the scale's notes, or all but one. C major, A minor and C pentatonic all
  put it on C, A harmonic minor too, F harmonic minor on A♭, and `]` (one more
  sharp) moves it to G. A bloom with no scale attached is twelve-note
  chromatic, and puts the root on C; so does a scale no key signature fits
  (whole tone, diminished). A raga's key is its Sa. The root keeps its 12-TET
  pitch; the other notes are tuned from it.
- **The scale badge** in the header shows the attached scale and its key,
  `♮ Aeolian · key E♭`, `♮ Yaman · Sa G`, or `no key`; it's hidden while none
  is attached. Click it for the scale picker.
- **The scale picker** (**bloom ▾** → **choose scale…**, or a click on the
  scale badge) lists every scale and raga by name, grouped by size, ragas
  first, each with its notes on the root you choose (the bloom's key to start
  with). Type to filter, ↑↓ to move, ↵ or a click attaches it, esc closes. The
  scale keys (`k K j J`) choose by ear; the picker is for when you know which.
- **What you see:** the header shows `◊ ji-5 @ D` (`*` once edited), and the
  console's `tuning:` line gives each pitch class's distance from 12-TET in
  cents.
- **Tuning mode: `T`** opens the tuning view (or click the ◊ badge, or
  **bloom ▾** → tuning → **edit tuning**); the header shows TUNING. The main area shows the tuning as a pie, the root (1/1) at the top,
  whatever the key. Each note's slice reaches halfway to its neighbours, so its
  width shows how much room the tuning gives it; the dot on the rim is the
  note's true place, 12-TET's places are faint ticks outside, the root is
  ringed, and each slice shows its ratio inside and its cents from 12-TET
  outside. Slices light up as their notes play. The controls sit either
  side: the selected note on the left, the whole tuning on the right.
  In tuning mode `]` `[` step through the tunings (a new base: the
  alterations stay), and `l` opens a menu of them: type to filter, ↑↓ and `↵`
  (or a click) choose one, so in performance you go straight to it without
  sounding the ones between; the alteration keys below work, and playback, garden,
  display and view keys work as at home; other keys only show a hint. `p` `t`
  `v` `c` `5` switch straight to that list mode, as between list modes (and
  `T` from a list mode switches here). `T` or `esc` leaves, as does choosing
  another view.
  - **Alterations.** A tuning is a base (12-TET, a .scl, a pasted scale)
    and twelve alterations, one list item per note from the root: how many
    of each comma the note is raised or lowered by. Fourteen commas,
    smallest first, so their sizes run about 2–5¢ apart from 4.5¢ to 53¢:

    | id | comma | ratio | ¢ |
    |---|---|---|---|
    | `k` | keenanisma | 385/384 | 4.5 |
    | `n` | neutral third comma | 243/242 | 7.1 |
    | `t` | tridecimal comma | 169/168 | 10.3 |
    | `h` | Hunt flat 2 comma | 4131/4096 | 14.7 |
    | `y` | ptolemisma | 100/99 | 17.4 |
    | `s` | syntonic comma | 81/80 | 21.5 |
    | `p` | Pythagorean comma | 531441/524288 | 23.5 |
    | `z` | septimal comma | 64/63 | 27.3 |
    | `e` | undecimal diesis | 56/55 | 31.2 |
    | `j` | jubilisma | 50/49 | 35.0 |
    | `f` | undecimal fifth tone | 45/44 | 38.9 |
    | `d` | tridecimal minor diesis | 40/39 | 43.8 |
    | `q` | septimal quarter tone | 36/35 | 48.8 |
    | `u` | undecimal quartertone | 33/32 | 53.3 |

    Moves by the same comma cancel; different ones stay side by side
    (`−s+p`), so you can watch the drift. The pie writes each note's name
    with its HEJI accidental (arrows for syntonic commas, the septimal and
    undecimal signs); HEJI has no sign for the others, so they're written as
    their letters (`+p`, `−2n`). The palette shows each comma's size in
    cents under it; the left panel and the console's `alter:` line list them.
  - **The alterations palette** at the top chooses the comma. Then, on the
    selected slices or (none selected) every note:

    | key | does |
    |---|---|
    | `9` `0` | rotate the alterations a semitone down / up (as `9` `0` rotate every list) |
    | `3` `4` | each note a comma down / up |
    | `#` `$` | breeze: a few notes a comma down / up |
    | `2` | clear: back to the tuning as it came (alterations gone, and any note moved by **=** or **set** back where the library's copy has it) |
    | `1` | switch all the alterations off (the base sounds; they're kept) and on again; any change to them switches them on |
    | opt-`k` | key centre: the 1/1 onto the selected slice's note (none selected: the next slice up; shift: the one below). The tuning doesn't change, not a ratio or a cent: the pie stays as it is and the letters turn round it. The note becomes the key centre when the root follows the key and the scale has it, else the tuning's root is set to it. The notes then sound the tuning from their new places, the 1/1 on its 12-TET place; another opt-`k`, a new scale or the root menu moves it again, and since the ratios never change, nothing drifts |

    `esc` first lets go of the selected slices, then leaves tuning mode; `T` leaves
    too, and a list-mode key (`p` `t` `v` `c` `5` `b`) leaves straight into that mode.
  - **Click a slice** to select its note: its exact ratio when it
    has one (from the file, kept exact through every alteration), cents, and
    its alterations. **− s / + s** move it by the palette's comma (`s` is the
    comma chosen in the alterations palette: `p` Pythagorean, `s` syntonic,
    and so on). **set** puts it at a ratio (`7/4`) or cents (`968.8`): a new
    base for that note, unaltered. **= D +s** (on E) makes the note the one
    below it raised by the comma, so the step between them is exactly one
    comma.
  - **audition** (off to start) plays a note when you click its slice or
    change it. Off, the pie is silent, so nothing extra sounds while you
    perform.
  - **Shift-click a second slice** to see the interval between them, and set
    it to a ratio or cents (the second note moves, unaltered). **= Eb +s**
    makes the second note the first raised by the palette's comma: click Eb,
    shift-click E, and E becomes Eb's pitch with its alterations, plus one
    syntonic comma.
  - **switch off / clear** in the left panel do what `1` and `2` do; clear
    names what it will clear (the selected notes, or all).
  - **Root:** follows the key, or one chosen by hand.
  - **Paste a scale:** 11 ratios or cents (1/1 implied), 12, 12 and the
    period, or a whole .scl file. It becomes the base, unaltered. Fewer
    than 11 are a smaller scale, folded onto the keys as above (a last
    value past 1150¢ is taken as the period).
  - Edits change this bloom's own copy, saved with it; cmd-Z undoes them.
    **save to library** keeps it, alterations and all, under a name for `]` / `[`; **export .scl**
    downloads it; **load .scl** adds files to the library and plays the first;
    **revert** goes back to the library's copy.
- **What you hear:** the Built-in Piano plays in the tuning. For synths in
  Ableton (or any host), run the **bloom-mts** helper (macOS; ⚙ →
  tuning helper → **copy helper command** copies a Terminal line that downloads and
  starts it; source in `mts-helper/`): it is an MTS-ESP master that takes its tuning from Bloom, so
  every MTS-ESP client plugin follows it. The browser asks once for permission
  to send it SysEx; ⚙ → tuning helper says whether it's connected.
- **Recording the tunings with a take:** DAWs don't record SysEx, so the
  helper also plays each tuning Bloom sends out of a second port, **Bloom
  Tuning Cues**, as a short chord of notes that holds the whole tuning. It
  sends one at every change, and again every 30 seconds while the same tuning
  plays on, so a recording that starts late still learns what it's in.
  - **To record:** in Ableton, turn on Track for the Bloom Tuning Cues input
    and the Bloom Tuning output (Settings → Link, Tempo & MIDI). Make a MIDI
    track with no instrument, input **Bloom Tuning Cues**, output **No
    Output**, and arm it with the rest of the take.
  - **To play the tunings back:** run the helper and set that track's output
    to **Bloom Tuning**. Bloom needn't be open. As the track plays, the helper
    reads each cue and retunes every MTS-ESP synth where the take did; it
    prints `from a cue` for each one. Leave the track's notes, velocities and
    groove alone (quantizing moves them, which is fine).
  - **Without the helper:** each cue holds the exact tuning, so a script can
    read it back for any other instrument. A cue is notes on one tick (any
    channel, any order); the pitch says what a note holds, its velocity the
    value:

    | pitch | holds |
    |---|---|
    | 0 | the format: velocity 1 |
    | 1 | the root's pitch class + 1 (C = 1) |
    | 2–4 | the period: cents − 1200 |
    | 5 + 3d … 7 + 3d | degree d (0–11): its cents above the root − 100·d |
    | 64–95 | the name, one ASCII character per note (as many as it has) |

    A value in cents is three notes, most significant first: n = round(value
    × 1000) + 1 000 000, written in base 127, each velocity being its digit +
    1; so value = ((v₁−1)·16129 + (v₂−1)·127 + (v₃−1) − 1 000 000) / 1000.
    MIDI key m then sounds at f(60 + root) · 2^((o·period + cents[d]) / 1200),
    where m − (60 + root) = 12·o + d (d in 0–11) and f(k) = 440 · 2^((k − 69)/12):
    the root keeps its equal-tempered pitch from middle C up.

---

## Ragas

The 25 ragas of the Kirana archive are scales too, each with its arohana
(rising form) and avarohana (falling form). Attach one with the scale picker
(below): its Sa goes on the root you choose, the bloom's key to start with,
and the notes move into the raga. `k` and `K` find ragas as well as scales, when they fit the
notes best. The badge shows `♮ Yaman · Sa C`; its tooltip lists both forms.

**Each note sounds in the form of the step it takes next.** A note followed
by a higher one must be in the arohana, one followed by a lower one in the
avarohana. So Yaman can rise to Pa, but not rise from it: E F♯ G A plays E F♯
F♯ A, while F♯ G E plays as written. A repeated note looks on to the next
different one; the last note, and one with only rests after it, is free.
Chords are left as they are. A note outside its form moves to the nearest note
of the form, the way the line is going.

This happens as the bloom plays: the bloom keeps the raga's full set (both
forms together), so every key works on it as on any scale, and a Pa that
can't sound in this order comes back when the line is reversed. The views
draw the notes as they sound, with a dashed ring where the written note
differs. `*` bakes them: the notes become what you hear (and any intervals
are baked as usual); the raga stays attached.

Two ragas have a turn the rule can't follow: Bageshri's descent climbs m P D
and Shudh Sarang's M P, and neither P nor M is in its arohana, so those notes
move. The ragas' written paths (`web/src/lib/ragas.ts`) keep the turns for a
later, fuller model. A raga whose two forms are the same (Bhairav, Bhupali …)
behaves like any scale.

---

## Figures: `b`

A figure is what a note plays instead of itself. The figures are a list like
the velocities, one entry per note, cycling at its own length (so a shorter
list drifts through the notes in the loop): `0` is no figure.

- **A run**, in brackets: `(1 2 3)` plays do re mi, starting on the note.
  The numbers count steps of the scale as musicians name them: `1` the note
  itself, `2` a step up, `-2` a step down, `5` a fifth up. Chromatic
  intervals go by name (`+P5`, `-m2`), and `.` is a rest. `(1 1 1)` is a
  ratchet, `(1 -2 1)` a lower neighbour, `(1 · 1 1)` a little rhythm.
- **A garden slot**, `@3`: slot 3 (numbered as the console shows the slots,
  from 0), a tiny bloom with its own times, velocities and channels. Its
  first note lands on the note (moved in the scale when the bloom has one),
  and it plays only its own notes (not its intervals or figures). It's read
  live: change slot 3 and every `@3` changes. An empty slot plays the note as
  it is.

**How they take their time.** One choice for the whole list, made on the
line `↵` opens (tab to it; `←` `→` or `d` `i` `s` choose):

- **divide**: the figure shares out the note's time. A run's steps are equal;
  a garden slot is squeezed to fit, keeping its rhythm.
- **insert**: the figure plays in the flow at its own times, and the notes
  after it wait for it, so the loop grows (or shrinks) by the difference.
- **superimpose**: the figure plays at its own times from the note, on a
  timeline of its own; the flow goes on underneath, and the figure can run
  over the notes that follow.

For insert and superimpose a run takes its times from **durations**, a list
of beats read from each figure's start and cycling (`0.5 0.25` on `(1 2 3)`
gives ½ ¼ ½); a garden slot always brings its own times. **vel %** sets how
loud a figure plays against its note: `100` as loud (a garden slot's loudest
note as loud as the note), `70` 30% softer.

`0 0 (1 2 3) 0 @3` on the notes: the third plays do re mi, the fifth plays
slot 3.

**Figures mode (`b`)** treats them as a list like the others. `↵` there opens a
line holding them (a `0` for each note when there are none; `←` `→` step
through them an entry at a time); `↵` sets them, shift-`↵` loops what you
typed to the notes' length, `esc` leaves them. The shared verbs mean:

- Length and order: `a` adds a figure already in use, `A` a new one, `z`
  drops the last; the order keys (`s S R 9 0 u U`) and patterns (`d D`) as on any list; `o O`
  shorter / longer figures first.
- The figures themselves: `n` new figures in the same places, `N` new figures
  and places; `m` a step changes in a few, `M` a few are new; `y` every figure
  the commonest; `h H` one kind fewer / more; `i` flips up ↔ down; `1 2`
  every step a scale step lower / higher; `;` `:` every run a step longer /
  shorter (as they thicken and thin chords in intervals mode); `q` puts
  chromatic steps in the scale (`+M2` → `2`); `x f` lace with / copy from the
  garden slot's figures.

Figures from the garden (`@3`) move with the order keys but aren't reshaped.
`B` clears the figures (here or at home) and `*` bakes what you hear into the
notes (with the intervals), whatever the figures' time and wherever they come
from: superimposed ones are merged into the flow, notes that start together
becoming chords (a long note is cut short where the figure's next note
starts, and a tail past the end wraps round to the start). The views mark the notes a figure plays as
they mark the intervals' added notes, where they sound in the views laid out
in time (radial, piano, field, deep, score, helix); the console shows the list on the
`fig:` line and the lanes on their own.

## List modes: `p` `t` `v` `c` `5` `b`

`p` pitch · `t` time · `v` velocity · `c` channels · `5` intervals · `b` figures (see **Figures**). The badge in the header shows the mode.
The mode's own key or `esc` takes you home, and pressing another mode key
switches straight across. Playback, garden, undo, `F` and every opt key work
as usual. Any
key with no meaning in the mode does nothing and shows a hint, so home-mode
habits can't change the pitches by accident.

With the lanes off, a list mode shows its list as a strip of coloured chits
along the bottom of the view, one per value, equal values one colour (the
lanes' colours) and each with its value; a list of its own length says it's
phasing against the notes.

**One key means the same thing in all three modes.**

### Order and length
These only move values around, so they mean exactly the same in every list.

| key | verb |
|---|---|
| `s` / `S` | scramble / scramble in chunks (asks how many) |
| `R` | mirror |
| `9` `0` | rotate ← → |
| `u` / `U` | stutter / sputter |
| `d` / `D` | the pattern palette, baked into this list (it can make the list longer, so it phases) / the last pattern again |
| `o` / `O` | sort up / down (for velocity: crescendo / decrescendo) |
| `z` / `a` / `A` | drop last / add one from the palette / add one at random |
| `"` / `Z` | repeat this list (asks how many times) / fit it to the notes' length (cut or looped round) |
| `k` / `K` (time mode) | **duration palettes and rhythm cells.** `k` opens a picker. A *palette* is to time what a scale is to pitch: a few durations as ratios of the pulse (your commonest duration), and the times snap to the nearest: binary, dotted, ternary, swing, aksak (1 and 1½), quintuple, fibonacci, primes, harmonic. A *cell* replaces the time list with a short pattern at its own length, which then phases against the notes: tresillo 3 3 2, cinquillo, the bells, bars of 5, 7 and 9; or type one, `5/8` (five spread over eight) or `3 3 2` (the gaps, in pulses). `K` steps to the next palette without the picker. **A chosen palette holds the times** the way a frozen scale holds the notes: it is the rhythm freeze (`F t`) with a name, shown in the header as `♩ swing · basis 1/4 · 2/3, 1 1/3` (the palette, its basis, and its durations as multiples of the basis). Like a scale it repeats by octaves: aksak on a basis of 1/5 is 1/5, 3/10, 2/5, 3/5, 4/5, 1 1/5 … beats, its durations halved and doubled. `3` `4` walk up and down that scale as far as you like, and whatever a key does, the times come back onto it before they sound. The other time verbs (`# $ m n l L i - =`, split and merge) move among all its durations, not only the ones in use. With two voices, a palette chosen in a voice with none locked takes the basis the other voice is locked to, so the two count the same pulse. `1` `2` and `!` `@` move the basis, palette and all, as they move a key. `k` or `K` changes the palette on the same basis; a cell, or `F t`, lets it go, and so does typing times (`↵`) that no longer fit it (`F t` again freezes the durations then in use, with no name) |
| opt-`z` | cut or loop this list to a length (asks how long, 1 or more): `P5/6` is six steps, so 4 gives `P5 . . .` |
| opt-`d` / opt-`s` (time mode) | **cut / squeeze the time list to a length in beats** (asks how long). Cut loops the list round as far as it takes and cuts it there, the last duration shortened to land on it, so the list's length is whatever that takes and it phases against the notes, which are untouched. Squeeze scales every duration alike so the list sums to that length, its own length kept |

Changing one list's length makes it phase against the notes. That's often the
point: stutter only the velocities and the accent pattern drifts.

### Values

| key | verb | time | velocity | channels |
|---|---|---|---|---|
| `1` `2` | fine down / up | a little faster / slower (×1.05) | a little softer / louder (∓3) | shift ∓1 |
| `!` `@` | big down / up | double / half time | much softer / louder | — |
| `3` `4` | one palette step | next shorter / longer duration you use | next level you use | next channel in use |
| `#` `$` | breeze | as `3` `4`, for some notes only | | |
| `-` `=` | converge / diverge | evener / more uneven | flatter / wider dynamics | toward / away from the most-used channel |
| `y` | unify | all the commonest duration | all the average level | all the most-used channel |
| `i` / `I` | invert / around the middle | longest ↔ shortest | loud ↔ quiet | across the range / around the most-used |
| `l` / `L` | tilt down / up, a step steeper each press | accelerando / ritardando | decrescendo / crescendo | drift down / up |
| `w` | curve | rubato contour | hairpins | smooth path through channels |
| `n` / `N` | new list | new times from the palette | new dynamics | from the channels in use / any channel |
| `;` / `'` | | | | every channel one up (round to the first) / one channel changed at random |

**Merge: `{`** (as `{` merges two notes at home): a few pairs of neighbours
(about a fifth of the list, as `}` divides; at least one) each become one, the
list that much shorter. In time mode the two durations add up
(pairs whose sum is already in the palette are likelier); in every other mode
the first of the pair stays, equal neighbours likelier so the least is lost.
The list then phases differently against the notes, or `Z` fits it back.

In a list mode other than pitch, the keys that change the list's length (`z`
`a` `A` `"` `Z` `{` `}` `S`) work on the whole list even with a selection or
pins: a list that isn't per event has no events to select. `"` and `Z` do the
same at home.

**Divide, in time mode only: `}`** (as `}` splits at home). It asks how many
parts (it remembers), then a few of the longest durations (at least half the
longest, the longer the likelier, about a fifth of them) each divide into that
many equal parts. Short durations are never divided, so a run of
presses works down from the long end. No notes are added: the time list grows
longer than the notes, so it phases against them, a new rhythm under the same
line. (At home, `}` split repeats the note itself in its own time.)

**In pitch mode the palette is the scale.** `3 4` move a scale step, `1 2` a
semitone, `! @` an octave. `- =` narrow or widen the range a scale step,
`y` puts every note on the commonest pitch, `i` mirrors high and low, `l` `L`
tilt the line down or up (each press a step steeper, the first note staying put), `e` sends some notes an octave outward, `w` draws a contour. `a` adds a note in the scale, `A`
any note, as at home. `h H` take away or add one
**pitch class**: `h` removes the least-used class (its notes move to the
nearest class still in use); `H` brings in an unused note of the scale or,
once the scale is all used, the chromatic note that makes a named scale. The
scale follows along, and the notice shows the count and the scale's name,
e.g. "pitch classes 6 → 5 · scale A Minor Pentatonic". `q` snaps to the
scale. Chords keep their shape. `(` `)` pivot (invert, keeping the highest
or the loudest note where it is). Every pitch key from home works in pitch
mode and means the same thing there, including `k K j J`, `E`, `[ ]` and the
interval keys `6`–`8` `*`.

To travel further, `]` steps **sharpward** and `[` **flatward** round the
circle of fifths: one pitch class of the scale moves a semitone and the notes
on it move with it, so C major becomes G major (F → F#), then D major, and so
on. It works on any scale type, preferring a move that keeps the scale's
shape, then one that makes a named scale. Keep pressing to modulate steadily;
the notice names each step ("sharpward: F → F# · scale G Major"). Slant
(`K`, at home) now looks on every root and avoids the last few scales it
visited, so repeated slants wander outward instead of circling.

**Key centre: opt-`k`.** Select a note and press opt-`k`: that note becomes the
tonic and no pitch moves. The scale is named again around it, from the
catalogue when one fits (C major's notes on D are D Dorian), or else as the
set itself, spelled from the tonic (`F# C C#`). With nothing selected, opt-`k`
moves the centre to the next note up the scale, and opt-shift-`k` to the
note below, so you can walk the modes by ear. The tuning's root follows the
centre, so in a just tuning the 1/1 moves to the new tonic: the tuning pie
keeps its ratios and the letters turn round it, the tonic at the top. A transposition carries the centre along; `k`,
`K` or another new scale lets it go back to the key signature's.

**Intervals mode (`5`) treats the intervals as a list like the others.**
With notes selected (or some pinned), `↵` in any list mode shows that list's
values on just those notes, as a sublist: what you type goes onto them in
order, read round if it's shorter. So select one note, `5`, `↵`, `(+P5 -3rd)`:
a fifth above and a third below sound with it (`.` takes a chord off). The
list is spelled out as long as the notes first, so the others keep what they
had. With only pins (nothing selected), a list shorter or longer than the
notes is typed as written instead, so a short time list stays short and keeps
phasing. A pinned note shares its value with others round the cycle anyway.

*What they are.* Each step of the list adds a chord to the note it falls on,
at playback, or nothing (`.`). Intervals are written by name, the sign saying
above (+) or below (−):

| kind | names | counts |
|---|---|---|
| chromatic | `m2 M2 m3 M3 P4 TT P5 m6 M6 m7 M7 P8`, on to `P15` | semitones, always |
| diatonic | `2nd 3rd 4th 5th 6th 7th 8ve`, on to `15th` | steps of the bloom's scale |

A bare number is the diatonic one, as musicians count: `-5` is `-5th`, `8` is
`8ve`. Chromatic intervals go by name only.

A step can hold any number of them, of either kind: one alone is `-P5`; a
chord goes in parentheses (or brackets), `(+3rd +5th)` a triad above in the
scale, `(-P5 -P8 +M3)`, a sign on each (none: above). The old run-together
`+3rd+5th` still reads. `/N` after a step fills the rest of N steps with
nothing, so `-P5/10` is a fifth below every tenth note, and
`-P5/10 (+3rd +5th)/7` is the one, then the other, 17 steps in all. The list
cycles at its own length, so it drifts through the notes in the loop and the
pulsar, like any list of another length.

The line `↵` opens also has **vel %**: how loud the added notes are against
their note (`100` as loud, `85` to start, a little softer).

*Typing it.* In any list mode `↵` opens a line with that list as text; type
over it and `↵` again sets it, or **shift-`↵`** to loop what you typed round
until the list is as long as the notes (`1 2 3` on 7 notes sets `1 2 3 1 2 3
1`; so it lines up with the notes instead of drifting). `esc` leaves it.
`←` `→` select one whole entry at a time (a chord in brackets, a figure in
parentheses), so you can step to the one you want and type over just it. For intervals that's where
`-P5/10` goes. The console, the lanes and the notice all write the intervals
this way too.

*The keys.* The list holds two things: **where** the chords fall and
**what** they are.

- Where: `7 &` (at home and here) sparser / denser, one more or one fewer
  rest after each chord, so `/10` becomes `/11` or `/9`. `- =` evener / more
  uneven gaps between the chords, the list's length kept (`-P5/2 +M3/12
  -P4/2` evens out to `/5 /6 /5`). The order keys move them about as on any
  list. (To repeat a note in its own time, use a figure: `(1 1)`.)
- What: `1 2` move every interval one semitone or scale step (each keeps its
  kind), `3 4` narrow / widen each to the next size in use, `! @` an octave
  (so `+P5` becomes `-P4`: the same note on the other side), `# $` breeze,
  `i` flips above ↔ below, `I` swaps wide ↔ close, `w` `l L` swell and tilt
  the widths, `y` makes every chord the commonest, `h H` one kind of chord
  fewer / more, `m M` mutate. `;` `:` thicken / thin every chord by a voice
  (as they clump and flatten chords at home; thinning drops the widest).
  `q` snaps the intervals to the scale: each chromatic one becomes the scale
  step nearest its size (`+M3` → `+3rd`, `-P5` → `-5th`).
- Both: `n` new chords in the same places, `N` new chords and places. `a A`
  add a step at the end, `z` drops the last.

`6 ^ 8 *` mean what they mean at home. `F 5` freezes the chords in use.
Chords are written closest interval first. New intervals are of the kind most of the list has (diatonic
when it's empty and a scale is attached).

### Vocabulary ("palette")
A list's **palette** is the set of distinct values it uses: the bloom's
own rhythmic vocabulary, dynamic levels, instruments.

| key | verb |
|---|---|
| `m` / `M` | mutate gently (from the palette) / wildly |
| `h` / `H` | fewer / more distinct values |
| `q` / `Q` | quantize / choose the setting: the grid for time, the most levels for velocity and channels |
| `n` | new random list (for time: drawn from the palette; for pitch: in the scale) |
| `N` | pitch mode only: new pitches on any of the twelve (elsewhere the same as `n`) |
| `x` | lace with the selected garden slot's list |
| opt-`↑` | lift this list alone from the slot: the others play on, in place (at home, the notes alone) |
| opt-`x` / opt-`f` | two voices: lace with / copy from the other voice's list |

**Time verbs stay in your vocabulary wherever they can.** `3 4 - = y i e w`
move along the durations you already use, and past either end they halve or
double. A groove made of 1, ½ and ¼ stays made of halves and doubles. `1 2`
(×1.2) and `I` are the continuous exceptions.

---

## Select mode: `r`

`r` enters select mode, from home or a list mode; `r` or `esc` leaves, and the
selection stays (a second `esc` at home clears it). The selection is a list of
its own, one on/off per event, and the keys are the list verbs:

| key | |
|---|---|
| `=` `-` | a few more / fewer, at random (about an eighth of the events a press) |
| `9` `0` | rotate the selection |
| `s` `n` | as many, in new places |
| `R` / `i` | mirror / invert (the others) |
| `a` / `z` | all / none |
| `e` | every Nth event (asks N); `9` `0` then move it along |
| `o` | every note of the selected notes' pitch classes, in any octave (a chord counts if any of its notes does) |
| `l` / `L` | the loudest / softest: every event at that level; pressed again, the next level too. A rest (velocity 0) isn't the softest note, so `L` leaves rests out |
| `.` | the rests (velocity 0): silent notes, such as those the editor silenced, to bring back by giving them a velocity (`v`, then a value) |
| `h` / `H` | the highest / lowest, the same way |
| `d` / `D` | the longest / shortest |
| `x` / `X` | the selection becomes pins, ready for another / the pins become the selection |
| `p t v c 5 b` | straight across to that list mode, the selection kept: its keys change only the selected events |

Nothing in select mode changes a note. Playing, the garden, `del`, cmd-c and
cmd-v work as at home. Pinned events are never selected. A dragged box still
selects by hand, anywhere.

## Freezing: `F`

A freeze locks part of the bloom so transformations can't take it outside a
set of values. Press **`F`**, then:

| key | freezes | locked to |
|---|---|---|
| `p` | pitch | the current scale |
| `t` (or `r`) | rhythm | the durations in use right now |
| `v` | dynamics | the velocity levels in use right now |
| `c` | channels | the channels in use right now |
| `5` | intervals | the interval steps in use right now (steps of 0 stay 0) |
| `d` | duration | the total length (amount set in **play ▾**). Each press cycles: **trim** to the duration (notes past it are cut) → **stretch** to the duration (all times scaled to fit) → off |
| `g` | grid | a time grid (size set in **play ▾**) |
| `l` | the other voice's length | two voices: one pass of the voice with the focus stretched to the other's, so the two come round together |
| `k` | link | two voices: the key, the key centre, the time basis and the tuning held in common; change one in either voice and both change (see **Two voices**) |

The menu is sticky, like the list modes: each key toggles one freeze (`d` cycles through three states) and the menu stays open, so you can set several or step `d` round. `F` or `esc` closes it. Playback, garden and view keys work while it's open. The header shows
what's frozen, e.g. `❄ p t d:trim`; while the menu is open it reads `F ❄ …`. The same switches are in **play ▾** under
**freeze** and **palette**, and the two always agree.

- **Palette freezes capture the palette when you switch them on.** To take a
  new snapshot, unfreeze and freeze again.
- **Anything outside the palette snaps to the nearest value in it.** Durations
  snap by ratio, so 3/8 goes to whichever of ¼ or ½ is proportionally closer.
- **When freezes apply:** on every play (space), and while a loop (`,`) or the
  pulsar (`/`) is running, after every change. The loop never plays an
  unfrozen bloom.
- **A frozen rhythm follows tempo moves.** `t 1` / `t 2` / `t !` / `t @` scale
  the frozen durations too, so speeding up isn't snapped back.
- **Freezing rewrites the bloom.** Snapped values stay snapped after you
  unfreeze.
- **Freezes belong to the working bloom.** They stay on when you lift a garden
  slot (that bloom gets snapped). They aren't saved in `.bloom` files and don't
  apply to the garden loop and pulse (opt-`,`, opt-`/`).

### Pinning events: click a node

Click a node to **pin** its event; click again to unpin. A pinned event keeps
its pitch, time, velocity, channel and interval whatever you press next, and a
dashed ring marks it. The header shows how many, e.g. `❄ e2`. **`esc`**
unpins them all (so does `F e`); **shift-`esc`** inverts them, pinning every
free event and freeing every pinned one. Works in every view except tonal and
set, which draw pitch classes rather than events.

- **Pinned means exempt from transformations, not fixed in sound.** When the
  bloom plays, a pinned note is assembled like any other: it takes the next
  value from each list, and lists of other lengths phase across it as usual.
- **Every key works around them.** A key that changes the bloom acts on the
  free events only, as if the pinned ones weren't there: sorting, mirroring,
  braiding or stuttering rearranges the free events in the spaces between the
  pins, and never copies a pinned one. Pinned events keep their values and
  their order; when a key adds events before one, it moves along with them.
- **With a box selection,** keys act on the free events inside the box.
- **A new bloom keeps the pinned events** (`n`, `N`): regenerate everything
  around a note you like. Lifting a garden slot or loading a file clears pins.
- **Undo puts pins back** with the bloom. Hand edits (opt-`e`) and the command
  palette change values, and pins put their values back, but don't steer
  reorderings the way keys do.

### Selecting events: drag a box

Drag a box round some nodes to **select** their events, in any view. (Deep
and spiral turn with a two-finger scroll or a mouse wheel, or an opt-drag, so
a plain drag is always a box.) **Shift-drag** adds the nodes in a new box to
what's already selected, and a shift-click on empty space doesn't clear it.
Until you clear it, every key that
changes the bloom works on the selection alone, as if it were the whole bloom:
sort sorts just those events, tilt ramps across them, `a` adds a note among
them, `n` regenerates only that stretch. The rest stay as they were. Selected
nodes sit on a soft disc and the header shows `▣ 4`.

- **`esc` or a click on empty space clears** the selection; **shift-`esc`
  inverts** it. With a selection, esc and shift-esc act on it; without one,
  on the pins. (Esc first leaves a list mode, clean view or the help.)
- **Playing, the garden, views and modes** still see the whole bloom.
- **The key and scale stay the whole bloom's:** transposing a selected note a
  semitone moves that note, not the key.
- **`del` deletes the selected events** (pinned ones stay). With nothing
  selected, `del` only says so: opt-`del` deletes the garden slot.
- **cmd-`c` copies the selected events** (all of them with no selection) with
  their time, velocity, channel and intervals, and remembers how they were
  spaced. **cmd-`v` pastes them** spaced as they were: with the same notes
  still selected, each gets its copy straight after it (`a . . b` becomes
  `a a . . b b`); in another bloom the first goes after the first selected
  note and the rest as far along as they were (at the end with nothing
  selected, or if they'd fall off it). Adjacent notes stay together as a
  phrase. The pasted events become the selection, so they can be moved or
  changed at once. Lists phasing against the notes aren't touched.
- **cmd-shift-`v` pastes the copied notes as a figure** on each selected note: the
  note becomes the figure's first and the rest go in after it, moved to start
  there, by steps of the scale when one is attached (C E G pasted on D in C
  major is D F A), by semitones when none is. The figures become the selection.
- **opt-`r` sets the selection and the pins aside**, in any mode, so the keys
  reach every note; opt-`r` again brings them back as they were.
- **Pins still hold** inside a selection.
- The command palette and the editor work on the whole bloom.
- Lifting a garden slot or loading a file clears the selection.

---

## Seeing it

- **The header menus** open a strip under the header, one at a time; a key
  played on the bloom closes it (typing in its fields doesn't).
  - **bloom ▾** this bloom, saved with it: scale (**choose scale…**), tuning
    (pick, **edit tuning**, and the library: **load .scl files**, **forget
    all**), the compass (lo / hi, presets bloom, drums, full), legato,
    sustain.
  - **play ▾** while you play: bpm, tap, clock sync; the freezes (duration,
    grid, palette); level (vel max) and reverb.
  - **garden ▾** save, load, merge, curdle.
- **Following Ableton's clock.** Send Bloom a MIDI clock: in Live's Link,
  Tempo & MIDI settings, turn on **Sync** for an output port Bloom listens to
  (an IAC bus works), and **Song** as well if you can. Bloom follows the tempo
  exactly (no rounding, read over the last three beats), and while Live plays
  it knows the beat too: a loop (`,`) starts on the next beat and stays
  locked to Live's beats as both play, at whatever tempo Live is at. play ▾
  shows `clk ▶ beat 3` while locked, `clk: tempo` when only the tempo is
  coming (start Live's transport, or press play again, to tell Bloom where the
  beat is), `clk: free` with no clock. The pulsar and the garden loop follow
  the tempo but not yet the beat.
  - **perform ▾** takes (a whole performance recorded and played again), and
    for video: clean view, frame, size, drift, demo keys.
  - **⚙** set once: display (skin, axis, note labels, cues), MIDI (where
    Bloom plays, which inputs it hears, the channels), and the tuning helper
    (the command, and whether it's connected).
  - **⚙ → midi → in** lists the MIDI inputs, each with a tick and a dot that
    lights as it sends. A ticked input is heard as a keyboard played along:
    its notes go into a take, and a replay plays them. Untick an input that
    isn't one, such as an IAC bus a DAW uses to pass Bloom's notes on to
    TouchDesigner; Bloom remembers the choice by name. The bus Bloom plays on
    is never heard. An input caught sending Bloom's own notes back (most of
    16 notes in a row at the pitch and velocity Bloom just sent) is unticked
    by itself, and the status line says so.
  - **⚙ → midi → picture waits** holds the glow back so it lands with the
    sound. A MIDI note is heard a little after it leaves Bloom (the synth's
    or DAW's audio buffer, more over Bluetooth); raise it until the two land
    together, and Bloom remembers it. The built-in piano measures its own.
- **The cue line,** under the header, names the few keys that belong to where
  you are: a mode's own keys (tuning mode, the freeze menu, a list mode), or
  at home the situations that open keys up, two at most — a selection, pins, a
  raga changing notes (`* bake what you hear`), intervals, a held tuning, a
  running pulsar or loop, a loaded garden slot. With nothing special going on
  it shows `space play · n new · ? all keys`, and every half minute a
  lesser-known key instead. `?` in tuning mode or the freeze menu shows just
  that section of the help. ⚙ → display → **cues** turns it off; it's
  hidden in clean view and while the console is open.
- **Lanes: opt-`\`.** A strip under the view showing the six lists (pitch, time,
  velocity, channels, intervals, figures), each at its own length (×n). The time lane is drawn to
  scale. While playing, each lane has its own cursor, which cycles at that
  list's length, so you can watch lists of different lengths drift against
  each other. Every value wears a coloured chit, equal values one colour,
  so a list's pattern shows at a glance: pitches by pitch class, times and
  velocities cool to warm (short to long, soft to loud), channels by channel,
  intervals and figures a colour each. The lane for the
  current list mode is lit amber, a frozen list shows ❄, recently breezed
  values glow, and whatever the last key changed is boxed for a moment. The
  setting is remembered.
- **Clean view: opt-`c`.** Only the picture: no header, garden, console, lanes
  or cursor. Made for recording video. Keys still work. `esc` or opt-`c`
  leaves. For a whole-screen picture, also make the browser full screen
  (ctrl-cmd-F).
- **Performance (for video): perform ▾.** Set once; they're
  remembered. While that menu is open, the frame and size show on
  the picture as you set them (unless lanes are on); **clean view** there
  enters clean view with them.
  - **Frame:** 16:9, 1:1, 4:5 or 9:16. In clean view the picture fits that
    frame, centred, with the outside shaded; the status says its size in
    pixels, for setting up a screen recording's crop.
  - **Size:** the picture's overall size in clean view.
  - **Drift:** while notes play, deep and spiral sweep slowly through broad
    arcs (about ±60° round, ±20° up and down, never quite repeating), easing
    to a stop when the music stops. Scrolling still turns the view on top;
    reset view also resets the drift.
- **Turning deep and spiral:** two-finger scroll (sideways turns, up and down
  tilts) or opt-drag. A plain drag selects.
- **Views:** opt-`1`…`9`, opt-`0` the **orrery**, opt-`o` the **road**, opt-`v`
  the **weave**. The
  `\` key holds the display toggles: `\` console, `|` note labels, opt-`\`
  lanes.
- **The orrery (opt-`0`)** shows the lists phasing. Each list is a ring with
  one cell per entry (the pitches outermost, then the times, the dynamics, the
  channels, and the intervals and figures when the bloom has them), and each
  ring has its own hand at tick mod its length, sweeping through the cell that
  sounds. Lists of 7 and 11 turn at different speeds, so you watch them drift
  apart and come round together: the moment every hand points up at once is
  the conjunction, the line at the top flares, and the centre counts the notes
  until the next one (the lengths' least common multiple). `Z` makes every
  ring the notes' length, so they turn as one.
- **The road (opt-`o`)** comes at you in five-point perspective: you stand on
  it looking along it, the vanishing point at the centre, the ring where
  things pass beside you, and what has passed wrapping round the rim and
  dissolving. A lane per channel; a tile per sound, as long as the note's
  time, lifted by its pitch (with a shadow on the road), in its pitch class's
  colour and as bright as its velocity. A chord's tile has a side per note:
  a dyad is a diamond, a triad a triangle, four a hexagon, more a disc. An
  added note (intervals) is an outline, a figure's step a smaller tile, a
  rest a gap. Since a loop is deterministic, the road ahead is drawn before
  it sounds: the horizon shows what is coming, and a transform visibly
  rewrites it. Stopped, the bloom lies ahead from its start.
- **The weave (opt-`v`)** is the performance as cloth. The warp runs down the
  picture, a group of threads per list in use (pitch, time, vel, chan, and
  int and fig when the bloom has them), one thread per entry. The weft is the
  notes as they sound: one row per note, as tall as the note's time, in its
  pitch class's colour and as bright as its velocity, a chord stacked in its
  float. In each group the thread shows only at the cell that list is on, so
  a list of 7 lays a diagonal of one slope and a list of 11 another: the
  phasing comes out as twill, and their interference as moiré. A rest is a
  row of bare warp; a conjunction draws a line across the cloth and knots the
  selvedge; `Z` makes a plain weave. The newest row is woven at the bottom
  as the note sounds and the cloth climbs from there, every note since the
  page opened kept whatever view was showing. shift-opt-`v` saves the whole
  cloth as one image, the print of the performance. Nothing played yet, it
  shows the pattern the loop would weave.

## Two voices: opt-`tab`

One bloom is the default. opt-`tab` brings in a second voice, as in writing
two patterns against each other (the piano piece *Facets* was made of two
blooms of the same length, five notes and three, taking turns). The second
voice, B, starts as a copy of A. `tab` moves the focus between them: every
key acts on the voice with the focus, and each voice keeps its own undo
history, save points, pins, selection and freezes. The badge by the scale
says which has the focus (↻ when the other is looping), and the other voice
is drawn dimmed over the picture, in the same view.

Each voice loops on its own, at the same tempo. `,` loops the voice with the
focus; if the other is already looping, it starts on the other's next
downbeat, so the two begin together, and from there each wraps at its own
length (two of the same length stay together; different lengths drift and
meet again). Leave one running, `tab` to the other, and work on that: the
way of working is to turn one until it sounds right against the other, let
it run, and experiment on the other. `.` stops the voice with the focus;
`.` again, with that one stopped, stops the other. opt-`x` copies the voice
with the focus into the other, replacing it (undoable from that voice);
when both are looping, the copy starts on the focused voice's next
downbeat, so the two loop in unison and pull apart as you change one.

A list can cross alone. In a list mode, opt-`f` copies the other voice's
list into the voice with the focus and opt-`x` laces the two (as `x` and opt-`↑`
do with the garden slot): in time mode with B focused, opt-`f` gives B A's
rhythm and B keeps its pitches. The lock, `F l` (or **play ▾** → freeze →
voice), holds the voice with the focus to the other's length: before each
play one pass of it is stretched to the other's, so B can gain or lose notes
and still come round with A. It follows the focus: after `tab`, the other one
is held. Off by default.

**Linked** (`F k`, or **play ▾** → freeze → link), the two voices share their
key, key centre, time basis and tuning: change one in either voice and both
change. Linking makes the other voice take the focused one's at once. After
that, transposing one voice transposes the other (its own notes, moved the same
distance); a new scale in one is applied to the other, its notes moved into it;
a new centre or tuning is copied; moving the basis of a locked rhythm palette
(`1 2 ! @` in time mode, a squeeze) moves the other's by the same amount, each
keeping its own palette. The badge reads `A ⇄ B` while they're linked. Undo in
the voice that changed carries back across, but the other voice's own undo
doesn't know about it.

With both looping, the badge says where they are: `in step` when they come
round together every pass, or `meet 12`, the beats until two loops of
different lengths next start together, counting down. On the meeting the
rim of the picture flares. With the lanes open (opt-`\`), both voices' lists
show, A's above B's wherever the focus is, the other voice's dimmed, each with its own
cursors and lettered down the left.

The garden is shared: `↓` saves the voice with the focus, and `↑` lifts a
slot into it, so save A, `tab`, save B. Channels are each bloom's own
(their `c` lists). The tuning sounds for the voice with the focus (one
output has one tuning); opt-`t` holds one over both. A take records both
voices and the focus moving between them. opt-`tab` again goes back to one
bloom, the one with the focus; the other stops and is set aside, and the
next opt-`tab` brings it back.

## Takes: perform ▾ → take

A take is a whole performance, from minutes to hours, kept so it can be
played again exactly the same way, as often as you like, with nothing to do
but watch it: change views, go to clean view, set up the recording. Prepare
a garden, then perform through it (move among blooms, transform them, change
tunings, play a keyboard along), and the take keeps it all.

- **arm take.** Recording starts on the first note that sounds, from Bloom
  or from a MIDI keyboard. The header shows `◌ take` while armed and
  `● 12:03` while recording. A take keeps what went out: every MIDI note
  with its exact timing, the sustain pedal, the notes from a keyboard, what
  went to the tuning helper and to the piano, and what the picture showed
  (the bloom, the garden, each note as it lit).
- **pause** and **resume.** To record a take in parts: pause, and the
  take's clock stands still. Nothing you play or change goes into it, so
  you can get the next part ready (load blooms, try things). What was
  sounding rings on here for a while. **resume**, and the take goes on from
  where it paused on the first note that sounds: the parts join as one
  take with the time between left out. In the take, what was sounding at
  the pause rings until the next part starts, and the picture and tuning
  are set down as they are then. Click again before a note sounds (it reads
  *stay paused*) to stay paused. The header shows `‖ 12:03` while paused
  and `◌ 12:03` waiting to go on. Stop take from a pause ends it where it
  paused.
- **stop take** (click twice). The take really stops: nothing more is played,
  what's sounding holds for 10 seconds and is let go, the pedal lifted.
- **play take** plays it exactly as it went out, from the place set beside
  it. The bloom ▾ play ▾ and garden ▾ menus are dimmed, and only the view
  keys work: opt-`0`…`9`, opt-`o`, opt-`v`, opt-`c` (clean view), `\` `|`
  opt-`\`, `?`, `esc`. `.` stops it early. Afterwards your session comes
  back as it was. To print, record the playback in your DAW or screen
  recorder.
- **Playing from part way in: from, and the bar beside it.** Type a time
  in *from* (`1:44:00`, `44:30` or seconds; enter sets it), or drag the bar,
  which runs from the start of the take to its end, and play take starts
  there; it's kept for next time, so a part can be heard again and again.
  What's in force at that moment goes out first: each channel's pedal and
  controllers, the tuning (helper and piano), and the bloom, garden and
  other voice on screen. Notes already sounding then aren't struck; the
  rest plays as it went. **While it plays** the bar shows where it is: drag
  it, or type in *from*, to go there, and `←` `→` skip back and on 10
  seconds (shift-`←` `→` a minute). What sounds is let go at each jump.
- **save… / load…** write and read a `.bloomtake` file. The last take is
  also kept in the browser and survives a reload. While you record, the take
  is saved once a minute, so if the page closes mid-take, it comes back up
  to that point. Arming a new take over one not saved to a file asks twice.
- **score…** writes the last take as a score for piano (MusicXML), for
  MuseScore, Dorico or Sibelius. Every note from every channel goes on one
  staff, ready to split across two by hand (in Dorico, with cross-staff
  beaming). Four ledger lines or more get an *8va* or *8vb* line, or *15ma*
  or *15mb* where one octave isn't enough.
  - **Bars:** each bar is one pass of the notes, and its time signature is
    whatever that pass adds up to.
  - **Tempo:** each stretch is written in eighths (sixteenths when the
    quarter would pass 170), with simple multiples of them. A tempo mark
    appears wherever the time list changes speed. A glide shows as *accel.*
    or *rit.* from its first tempo to the one it reaches, and the steps in
    between are played but not shown. Triplets stay triplets only when they
    make whole groups inside one bar. Any other triplet note moves to the
    nearest 32nd, so every bar is exactly as long as its time signature.
  - **Rests and silences:** a note lasts until the next one. A long silence
    is a fermata marked with its seconds.
  - **Key and tuning:** the key signature follows the scale on screen. Tuning
    is left out.
- **edit…** opens the editor in another tab (below).

Nothing is worked out again when a take plays, so randomness, tempo and
timing are exactly as they were. The other side of that: a take keeps its
tempo, tunings and notes, and the MIDI output is the one chosen when it
plays. Keyboard notes come out of Bloom's output on the channel they were
played on.

## The editor: `/editor`

A separate page (`editor.html`; perform ▾ → take → **edit…** opens it) for
working on a whole take: going through it, marking it, cutting it, down to
single notes, and working it with Bloom's own verbs. Drop a
`.bloomtake` on it, or press ↵ to open Bloom's last take. `?` lists its keys.
It has its own keyboard; none of Bloom's keys apply there.

- **Two strips.** The top one is always the whole performance on the clock:
  where the notes lie, the pace (onsets a second), the loudness, the flags,
  and a bracket round the stretch shown below. The lower one is that stretch
  as notes. A line marks where each pass begins: dotted when the bloom is the
  same as the pass before, faint when only its other lists changed, heavier
  when some notes changed, and heaviest when most did.
- **Moving.** ← → go by pass, opt-← → to where the bloom changes, `[` `]` to a
  flag, `g` to a time or a pass number. ↓ ↑ show less or more of the clock;
  `0` shows all of it. Clicking either strip puts the cursor there. Under
  the notes, a lane of bars shows each note's velocity (as in Ableton's
  velocity lane); `h` colours the notes by velocity, soft blue to loud red,
  instead of by channel, and again back.
- **Playing.** space plays from the cursor on the built-in piano, and the
  cursor goes with it; moving while it plays goes on from there. With a
  selection it plays the selection and stops. shift-space starts two passes
  back, to hear a join.
- **Selecting.** shift with any move. `s` selects the section the cursor is
  in, from its flag to the next. `w` selects the pass the cursor is in,
  whole, and `r` the run of passes round it that play the same bloom (from
  one bloom change to the next); in note mode each selects every note of
  them.
- **Note mode.** ↵ goes from passes to their notes, at the first onset of
  the cursor pass (a chord is one onset); a pass too narrow to see into is
  shown closer. ← → go by onset, straight on through the passes, and opt-← →
  to the first onset of the pass before or after; shift with any of them
  selects (shift-opt-→ selects on through the last onset of the pass, then
  of the next, never taking the next pass's first). esc lets a note selection go, and with none goes back to passes.
  space plays from the note cursor (a selection: plays it and stops),
  shift-space from a little before. The foot says which onset of which pass
  it is, when, its pitches, its velocity and the gap to the next. Every edit
  below works on the notes selected (or the onset under the cursor) as it
  does on passes; a pass is only where the bloom changed, not a wall.
- **Deleting and silencing.** `x` takes the selection (or the pass, or the
  onset, under the cursor) out and closes the gap: what follows moves up.
  `d` silences it instead: its notes go and the time stays, a rest where
  they were. cmd-Z brings either back, selected.
- **Pitch.** `1` and `2` move the selection a semitone down and up, `!` and
  `@` an octave, the keys Bloom uses. Pressed again on the same selection
  they go further as one edit, so one cmd-Z takes the whole move back.
- **The rows.** Any stretch selected, at either level, can be read and typed
  as Bloom's lists, one per onset (a chord is one), on the keys Bloom gives
  them: `p` the pitches, `t` the times, `v` the velocities, `c` the
  channels, `5` the intervals, `T` the lengths. Each line begins with what
  the stretch has now, every onset of it, to change in place; a line
  shorter than the onsets goes over and over, counting straight on through
  the passes, so `100 60` is a pattern. Enter sets it, esc leaves it as it
  was. Pitches are MIDI numbers or names as the foot writes them (`60 64
  67`, `C4 E4 G4`, `Eb4`); a chord moves whole, its lowest note to the
  pitch. Times are seconds, as Bloom's time lists are, from each onset to
  the next: what follows moves up or back. Velocities go to a chord's
  loudest note, the others keeping their proportion to it. Channels are 0
  to 15, as in Bloom; a group, `(0 1)`, sounds each note of that onset on
  both (a single channel again takes the copy away). A note at velocity 0
  is silenced but kept, drawn faintly, and sends nothing: typing its
  velocity brings it back. Intervals are each chord in semitones from its lowest
  note, written as Bloom writes them: `.` for a single note, `4`, `(4 7)`;
  names do too (`(M3 P5)`), and a chord typed is built on the lowest note,
  which stays. Lengths are how long each onset sounds, in seconds; nothing
  moves. Past 5000 onsets a line begins with what you last typed there.
- **Shapes.** `l` changes the loudness of the selection (or the pass under
  the cursor) and `a` its pace, both typed as percentages spread evenly
  across it and joined by straight lines: `100` leaves it as played, `60 100`
  gets louder (or faster) all the way, `60 100 80` rises then falls. A change
  of pace moves everything after it up or back.
- **Bloom's verbs.** cmd-K opens Bloom's own palette over the selected
  passes (in note mode, the selected notes alone, or the onset under the
  cursor: each pass's part of them is worked with its pass's bloom and
  becomes a pass of its own, the notes either side as they were): `scramble`,
  `up12`, `mirror.softer`, any of them. Each pass is made a bloom from what
  sounds in it, keeping its bloom's scale, key and ranges, the verbs run on
  it, and it comes back as notes in its place, as long as its new time list
  says. Passes that sound the same come out the same, so `r` then cmd-K
  works a whole run of repeats as one, even with a verb that throws dice;
  with no repeats, each pass is its own. It is one edit, which one cmd-Z
  takes back. A reworked pass names the bloom it now plays, which goes with
  it into a take written out (its picture in Bloom) and a score (its key).
- **Into Bloom and back.** `e` sends the selection (or the pass, or the
  onset, under the cursor) to Bloom as one bloom: a stretch of several
  passes comes as one long bloom, its onsets in turn, with the scale and
  ranges of the bloom its first pass played. It arrives in the Bloom tab
  as a new garden slot after the one you're on, lifted, named after where
  it came from (a Bloom tab opens if there's none). Work on it with all of
  Bloom: select mode, pins, the verbs, typed lists, wildcards, channel
  groups, intervals, figures. cmd-shift-E in Bloom sends the bloom as it is
  then back, and it takes the stretch's place as one edit (cmd-Z undoes
  it). It comes back as Bloom plays it: the notes its intervals add and its
  figures sound, a rest comes back silent and kept (velocity 0), and a time
  you didn't change keeps its onset exactly, with each note as long as it
  was. The stretch is found again by its notes, so edits elsewhere in the
  meantime don't matter; if its own notes were cut or replaced, nothing is
  done. Two editor tabs on the same browser keep their edits in the same
  place, so the editor says when a second one opens.
- **Copy and paste.** cmd-C copies the selection of the lane you're in,
  cmd-X copies and deletes it. cmd-V puts it in before the cursor and moves
  what follows on; with a selection, in its place. shift-cmd-V then a row's
  key (`p` `t` `v` `c` `5` `T`) lays only that row of it over the selection,
  over and over if the selection is longer: its velocities, say, or its
  timing.
- **Flags.** `m` names the pass under the cursor; `M` takes the flag away.
- **Two voices.** Each has its own lane and its own passes; tab changes
  lane. `x` cuts from the lane you're in, so what follows moves against the
  other voice. `X` cuts the same stretch of the clock from both. Shapes,
  patterns, pitches, silences, pastes and Bloom's verbs work on the lane
  you're in too; tab from note mode goes back to passes.
- **Files.** The take is never changed. cmd-S saves what you've done as a
  small `.bloomedit` file to keep beside it; open the take, then the edit, to
  go on. cmd-E writes the edited performance as a new `.bloomtake`, to play
  in Bloom; shift-cmd-E writes it as a score. The open take and its edits
  are also kept in the browser, so a reload loses nothing.

The numbers at the foot are the pass as it stands now. After a cut, "as
recorded" gives the number it had in the take, which is its bar in a score
made before the cut.

## Command palette: cmd-K

Type command names joined with dots, e.g. `calm.calm.varyT`. Every operation
above has a name:

- **gestures:** `calm`, `intensify`, `vary`, `split`, `merge`
- **breeze:** `breeze+` / `breeze-` (scale step), `breezeup1` / `breezedown1`
  (semitone), `breezeup12` / `breezedown12` (octave); `breezeUpT`, `breezeDownV`, …
- **whole notes:** `scramble`, `shuffle`, `mirror`, `rotate`, `stutter`, …
- **one list:** verb + list letter (**P** pitches, **T** time, **V**
  velocities, **C** channels), e.g. `scrambleP`, `stutterV`, `invertT`,
  `curveV`, `unifyC`, `stepUpT`, `fewerV`

## Notices

After each key, a small notice at the top left of the view says what you did
and what changed: "slant scale · scale Hungarian Minor", "[t] stutter ·
times 3 → 6", "3 of 8 pitches moved · range C3–G5". It fades after five
seconds and stays out of the way while the console (`\`) is open, since
the console says the same, and in clean view.

**Demo keys** (**perform ▾**) adds the key you pressed, large, above
the notice and centres it: for screen recordings.

## Saving

- **Save the garden:** cmd-S, or **save** at the top right. Writes a `.bloom` file.
- **Load a garden:** cmd-O, or **load** at the top right.
- **Autosave:** the working state is saved in the browser after every change.
  When you come back, Bloom asks whether to **restore** it (↵) or **start
  new** (n).
