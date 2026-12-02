// Bloom visualizer — 12 modes × 7 themes, Canvas 2D

import { Bloom } from '../core/Bloom';
import { wrapAt, flatNotes } from '../lib/arrays';
import { spell, spellOctave } from '../lib/numbers';
import { ink, pc } from './draw';
import { beatsToMs } from '../audio/scheduler';
import { THEMES, getTheme } from './theme';
import type { VizMode, ThemeId, Theme } from './theme';
import { drawNotehead, drawSharp, drawFlat } from './glyphs';
import { Lanes, LANES_HEIGHT, lanesHeight, lanesOf } from './lanes';
import type { LaneMode, LaneKey } from './lanes';
import { chitHuesOf, chitLabelsOf } from './lanes';
import { needsFrame, viewMoving } from './redraw';
import { backingSize, onDprChange } from './canvasSize';
import { drawTuningPie, degreeAt } from './tuningPie';
import type { PieMarks } from './tuningPie';
import { drawOrreryAt } from './orrery';
import { drawRoadAt, roadAhead, stepTiles } from './road';
import type { Tile } from './road';
import { drawWeaveAt, weaveRow, weaveRows, weavePeriod, fitWeave, weaveImage } from './weave';
import type { Row } from './weave';
import { playedView, NO_SHIFT } from '../audio/playhead';
import type { Shift } from '../audio/playhead';

/**
 * The bloom with its times as the flow plays them: an inserted figure takes
 * its own length (Bloom.stepAt), so the views lay the notes after it later.
 * The bloom itself when nothing is inserted.
 */
function inFlow(b: Bloom): Bloom {
  if (!b.insertsFigures() || !b.notes.length) return b;
  const view = Object.create(b) as Bloom;
  view.timeIntervals = b.notes.map((_, i) => b.stepAt(i, i));
  return view;
}

export type { VizMode, ThemeId, Theme };
export { THEMES, getTheme };

// ─── Camera ────────────────────────────────────────────────────────────────────
export interface CameraParams {
  azimuth: number;   // radians, horizontal rotation; default 0
  elevation: number; // radians, vertical tilt; default 0
}
export const DEFAULT_CAMERA: CameraParams = { azimuth: 0, elevation: 0 };

/** Performance frames: aspect ratios a recording is cropped to */
export type FrameAspect = 'off' | '16:9' | '1:1' | '4:5' | '9:16';
const FRAME_RATIO: Record<FrameAspect, number> = { off: 0, '16:9': 16 / 9, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };

/** The camera after t seconds of drift: two slow sweeps whose periods don't line
 *  up, so the path keeps changing (about ±60° round, ±20° up and down) */
function driftCamera(c: CameraParams, t: number): CameraParams {
  const az = 1.05 * Math.sin((2 * Math.PI * t) / 53) + 0.35 * Math.sin((2 * Math.PI * t) / 23 + 0.7);
  const el = 0.34 * Math.sin((2 * Math.PI * t) / 37 + 1.3);
  const lim = Math.PI / 2 - 0.05;
  return { azimuth: c.azimuth + az, elevation: Math.max(-lim, Math.min(lim, c.elevation + el)) };
}

function loadPref(key: string, fallback: string): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function savePref(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* private window */ }
}

// ─── Node hits ─────────────────────────────────────────────────────────────────
// While the main view draws, each node notes where it went, so a click can
// find its event. Garden thumbnails use the same draw functions with this off.

interface NodeHit { i: number; x: number; y: number; r: number }
let _hits: NodeHit[] | null = null;
function hit(i: number, x: number, y: number, r: number): void { _hits?.push({ i, x, y, r }); }

// ─── Small helpers ─────────────────────────────────────────────────────────────

function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }

// Extract RGB from a theme css colour string and reapply a specific alpha.
// Handles rgba(r,g,b,a) and rgb(r,g,b), as the themes' text is written; a hex
// colour (most accents) comes back unchanged.
function withAlpha(cssColor: string, alpha: number): string {
  const m = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? `rgba(${m[1]},${m[2]},${m[3]},${alpha})` : cssColor;
}

// ─── Added notes (intervals array) ────────────────────────────────────────────

/**
 * Mark for a note the intervals array adds at playback: an open diamond in the
 * pitch's colour, so it reads as secondary to the bloom's own notes.
 */
function drawAddedMark(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, r: number,
  pitch: number, vel: number, flash: number,
  theme: Theme,
  alphaScale = 1,
): void {
  const [h, s, l, a] = theme.noteHsla(pc(pitch), vel * 0.85, flash);
  const size = r + flash * 3;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.lineTo(x + size, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x - size, y);
  ctx.closePath();
  if (flash > 0.02 && !theme.strokeOnly) {
    ctx.fillStyle = `hsla(${h},${s}%,${l}%,${flash * 0.35 * alphaScale})`;
    ctx.fill();
  }
  ctx.strokeStyle = `hsla(${h},${s}%,${clamp(l + 12, 0, 96)}%,${clamp((a + 0.25) * alphaScale, 0, 1)})`;
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

/**
 * Where a raga sounds another note than the one written (Bloom.sounding): a
 * faint dashed ring at the written pitch, so the note drawn is the one heard.
 */
function drawWrittenMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, theme: Theme): void {
  ctx.save();
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = withAlpha(theme.text, 0.45);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(x, y, r + 1, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Pitch-class circles: a dashed ring on each pitch class written but not sounding there */
function drawWrittenPcMarks(
  ctx: CanvasRenderingContext2D, bloom: Bloom, theme: Theme,
  cx: number, cy: number, outerR: number, nodeR: number, angleOf: (p: number) => number,
): void {
  const done = new Set<number>();
  for (let i = 0; i < bloom.notes.length; i++) {
    const w = bloom.writtenAt(i);
    if (w === null || done.has(pc(w))) continue;
    done.add(pc(w));
    const ang = angleOf(pc(w));
    drawWrittenMark(ctx, cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR, nodeR * 1.4, theme);
  }
}

/**
 * Pitch-class circles (tonal, set): a diamond on each pitch class the intervals
 * add — around the node when the bloom already has that pitch class.
 */
function drawAddedPcMarks(
  ctx: CanvasRenderingContext2D,
  bloom: Bloom, flashValues: number[], theme: Theme,
  cx: number, cy: number, outerR: number, nodeR: number,
  angleOf: (p: number) => number,
  ownCount: Int32Array,
): void {
  if (!bloom.hasExtraNotes()) return;
  const flash = new Float32Array(12);
  const vel = new Float32Array(12);
  const present = new Uint8Array(12);
  for (let i = 0; i < bloom.notes.length; i++) {
    bloom.extraNotesAt(i).forEach(pitch => {
      const p = pc(pitch);
      present[p] = 1;
      flash[p] = Math.max(flash[p], flashValues[i] ?? 0);
      vel[p] = Math.max(vel[p], wrapAt(bloom.velocities, i));
    });
  }
  for (let p = 0; p < 12; p++) {
    if (!present[p]) continue;
    const ang = angleOf(p);
    const r = ownCount[p] > 0 ? nodeR * 1.9 : nodeR * 0.9;
    drawAddedMark(ctx, cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR, r, p, vel[p], flash[p], theme);
  }
}

/** Every pitch the bloom sounds: its own notes plus those the intervals add and the figures play */
function soundingPitches(bloom: Bloom): number[] {
  const own = flatNotes(bloom.notes) as number[];
  if (!bloom.hasExtraNotes()) return own;
  return own.concat(...bloom.notes.map((_, i) => bloom.extraNotesAt(i)));
}

// ─── Note label helpers ───────────────────────────────────────────────────────

/** A note's name and octave, spelled as everywhere else (lib/numbers) */
const pitchName = spellOctave;

type NoteLabel = { x: number; y: number; label: string };

// Renders pitch-name labels radially outward from `center`.
// `offset` = gap in px beyond the dot edge toward the outside of the shape.
// `dotRadius` = radius of the dot at each label position; label is placed dotRadius+offset px from center.
function overlayNoteLabels(
  ctx: CanvasRenderingContext2D,
  labels: NoteLabel[],
  center: { x: number; y: number },
  theme: Theme,
  offset = 14,
  dotRadius = 0,
): void {
  if (labels.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.font = '9px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.noteLabel;
  const dist = dotRadius + offset;
  for (const { x, y, label } of labels) {
    const dx = x - center.x;
    const dy = y - center.y;
    const d = Math.hypot(dx, dy);
    const nx = d > 0.5 ? dx / d : 0;
    const ny = d > 0.5 ? dy / d : -1;
    ctx.fillText(label, x + nx * dist, y + ny * dist);
  }
  ctx.restore();
}

// ─── 1. Radial ────────────────────────────────────────────────────────────────

export function drawRadialAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;
  const times = notes.map((_, i) => wrapAt(bloom.timeIntervals, i));
  const totalTime = times.reduce((s, t) => s + t, 0) || 1;

  // Cumulative-time angles: arc between petals is proportional to each note's time interval
  let cumTime = 0;
  const noteAngles = times.map(t => {
    const a = (cumTime / totalTime) * Math.PI * 2 - Math.PI / 2;
    cumTime += t;
    return a;
  });

  ctx.globalCompositeOperation = theme.blendMode;

  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const chordNotes = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const flash = flashValues[i] ?? 0;
    const vel = wrapAt(bloom.velocities, i);

    chordNotes.forEach((pitch, ci) => {
      const angle = noteAngles[i] + ci * 0.05;
      const baseLength = (pitch / 127) * radius * 0.8 + radius * 0.08; // pitch → length
      const baseHW = (vel / 127) * 16 + 4;                              // velocity → width
      const length = baseLength + flash * radius * 0.05;                // 5% flash boost
      const halfW = baseHW + flash * 2;
      hit(i, cx - Math.sin(angle) * baseLength * 0.75, cy + Math.cos(angle) * baseLength * 0.75, Math.max(10, halfW));

      const [h, s, l, a] = theme.noteHsla(pc(pitch), vel, flash);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(halfW, length * 0.3, halfW, length * 0.7, 0, length);
      ctx.bezierCurveTo(-halfW, length * 0.7, -halfW, length * 0.3, 0, 0);
      ctx.closePath();

      if (theme.strokeOnly) {
        ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        const grad = ctx.createLinearGradient(0, 0, 0, length);
        grad.addColorStop(0, `hsla(${h},${s}%,${l}%,0)`);
        grad.addColorStop(0.25, `hsla(${h},${s}%,${l}%,${a})`);
        grad.addColorStop(1, `hsla(${h},${s}%,${clamp(l + 25, 0, 98)}%,${a * 0.7})`);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      if (flash > 0.1 && theme.glowScale > 0) {
        ctx.strokeStyle = `hsla(${h},100%,92%,${flash * 0.8})`;
        ctx.lineWidth = flash * 1.5;
        ctx.stroke();
      }
      ctx.restore();
    });

    // Added notes sit where their petal's tip would be; a figure's later steps at their own moment
    bloom.extraMarksAt(i).forEach(({ pitch, at }, ai) => {
      const angle = at ? noteAngles[i] + (at / totalTime) * Math.PI * 2 : noteAngles[i] + (chordNotes.length + ai) * 0.05;
      const len = (pitch / 127) * radius * 0.8 + radius * 0.08;
      drawAddedMark(ctx, cx - Math.sin(angle) * len, cy + Math.cos(angle) * len, 4.5, pitch, vel, flash, theme);
    });
    const w = bloom.writtenAt(i);
    if (w !== null) {
      const len = (w / 127) * radius * 0.8 + radius * 0.08;
      drawWrittenMark(ctx, cx - Math.sin(noteAngles[i]) * len, cy + Math.cos(noteAngles[i]) * len, 4.5, theme);
    }
  }

  ctx.globalCompositeOperation = 'source-over';

  // Center dot
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fillStyle = ink(theme, 0.3);
  ctx.fill();

  if (showNoteLabels) {
    const labels: NoteLabel[] = [];
    for (let i = 0; i < n; i++) {
      const nv = notes[i];
      const cns = Array.isArray(nv) ? (nv as number[]) : [nv as number];
      cns.forEach((pitch, ci) => {
        const angle = noteAngles[i] + ci * 0.05;
        const len = (pitch / 127) * radius * 0.8 + radius * 0.08;
        // Petal is drawn along local Y after ctx.rotate(angle), so world tip = (cx - sin*len, cy + cos*len)
        labels.push({ x: cx - Math.sin(angle) * len, y: cy + Math.cos(angle) * len, label: pitchName(pitch) });
      });
    }
    overlayNoteLabels(ctx, labels, { x: cx, y: cy }, theme, 12);
  }
}

/** What a box drag selects: the nodes inside it, or (shift) those added to what was selected, in order */
export function boxSelection(inside: Iterable<number>, selected: Iterable<number>, adding: boolean): number[] {
  const all = new Set(adding ? [...selected, ...inside] : inside);
  return [...all].sort((a, b) => a - b);
}

// ─── 2. Field (constellation) ─────────────────────────────────────────────────
//
// Time across, pitch up. The pitch axis is whole octaves, C to C, around the
// bloom's notes (an octave and a half at least): a
// semitone shows, and a transposition moves the dots against labelled lines
// until they leave the octaves shown.

/** The pitch range the field shows: whole octaves around the notes (an octave and a half at least); the compass when there are none */
export function fieldRange(pitches: number[], low: number, high: number): [number, number] {
  if (!pitches.length) return [low, high];
  let lo = Math.floor(Math.min(...pitches) / 12) * 12;
  let hi = Math.ceil((Math.max(...pitches) + 1) / 12) * 12;
  if (hi - lo < 18) { lo -= 6; hi += 6; }
  return [lo, hi];
}

export function drawFieldAt(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  bloom: Bloom,
  flashValues: number[] = [],
  playheadIndex = -1,
  beadProgress = 0,
  theme: Theme = THEMES.dark,
  showLabels = true,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;

  const wingW = showLabels ? w * 0.2 : 0;
  const PX = x + wingW;
  const PW = w - wingW * 2;
  const PY = y + h * 0.10;
  const PH = h * 0.78;

  const all: number[] = [];
  for (let i = 0; i < n; i++) {
    const nv = notes[i];
    (Array.isArray(nv) ? nv as number[] : [nv as number]).forEach(p => all.push(p));
    bloom.extraMarksAt(i).forEach(m => all.push(m.pitch));
    const wr = bloom.writtenAt(i);
    if (wr !== null) all.push(wr);
  }
  const [minNote, maxNote] = fieldRange(all, bloom.lowestPossibleNote, bloom.highestPossibleNote);
  const noteSpan = maxNote - minNote || 12;
  // Anchor x-axis to note onsets: first note at left, last note at right
  let _tLast = 0;
  for (let i = 0; i < n - 1; i++) _tLast += wrapAt(bloom.timeIntervals, i);
  const timeScale = n > 1 && _tLast > 0 ? _tLast : 1;

  const noteToY = (p: number) => PY + PH - ((p - minNote) / noteSpan) * PH;
  const timeToX = (t: number) => n > 1 ? PX + (t / timeScale) * PW : PX + PW * 0.5;

  // The pitch axis: a line at every C, labelled where there's room
  ctx.font = '9px monospace';
  for (let note = Math.ceil(minNote / 12) * 12; note <= maxNote; note += 12) {
    const gy = noteToY(note);
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PX, gy);
    ctx.lineTo(PX + PW, gy);
    ctx.stroke();
    if (h >= 120) {
      ctx.fillStyle = theme.text;
      ctx.textAlign = showLabels ? 'right' : 'left';
      ctx.fillText(`C${Math.floor(note / 12) - 1}`, showLabels ? PX - 6 : PX + 2, showLabels ? gy + 3 : gy - 3);
    }
  }

  // Build centroids
  const centroids: Array<{ x: number; y: number }> = [];
  let t = 0;
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const avgPitch = pitches.reduce((a, b) => a + b, 0) / pitches.length;
    centroids.push({ x: timeToX(t), y: noteToY(avgPitch) });
    t += wrapAt(bloom.timeIntervals, i);
  }

  ctx.globalCompositeOperation = theme.blendMode;

  // The fill under the line, down to a level floor (closing it back to the first note drew a tilted one)
  if (n >= 2) {
    const avgFlash = flashValues.length ? flashValues.reduce((a, b) => a + b, 0) / flashValues.length : 0;
    const [inner, outer] = theme.polyFill(avgFlash);
    const floor = PY + PH;
    const top = Math.min(...centroids.map(c => c.y));

    ctx.beginPath();
    ctx.moveTo(centroids[0].x, floor);
    for (let i = 0; i < n; i++) ctx.lineTo(centroids[i].x, centroids[i].y);
    ctx.lineTo(centroids[n - 1].x, floor);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, top, 0, floor);
    grad.addColorStop(0, inner);
    grad.addColorStop(1, outer);
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Connector lines
  ctx.lineWidth = 0.5;
  for (let i = 0; i < n - 1; i++) {
    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    ctx.strokeStyle = ink(theme, theme.lineAlpha((fa + fb) * 0.5));
    ctx.beginPath();
    ctx.moveTo(centroids[i].x, centroids[i].y);
    ctx.lineTo(centroids[i + 1].x, centroids[i + 1].y);
    ctx.stroke();
  }

  // Note circles
  t = 0;
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const chordNotes = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    const nx = timeToX(t);
    const baseR = 4.5;
    const r = baseR + flash * 7;

    chordNotes.forEach(pitch => {
      const ny = noteToY(pitch);
      hit(i, nx, ny, baseR + 5);
      const [h, s, l, a] = theme.noteHsla(pc(pitch), vel, flash);

      if (flash > 0.04 && theme.glowScale > 0) {
        const gr = ctx.createRadialGradient(nx, ny, 0, nx, ny, r * 2.8 * theme.glowScale);
        gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45})`);
        gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(nx, ny, r * 2.8 * theme.glowScale, 0, Math.PI * 2);
        ctx.fill();
      }

      if (theme.strokeOnly) {
        ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(nx, ny, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = `hsla(${h},${s}%,${l}%,${a})`;
        ctx.beginPath();
        ctx.arc(nx, ny, r, 0, Math.PI * 2);
        ctx.fill();
      }

      if (flash > 0.01) {
        const ringR = (baseR + 7) + (1 - flash) * 22;
        ctx.strokeStyle = ink(theme, flash * 0.38);
        ctx.lineWidth = 1.5 * flash;
        ctx.beginPath();
        ctx.arc(nx, ny, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    bloom.extraMarksAt(i).forEach(({ pitch, at }) =>
      drawAddedMark(ctx, at ? timeToX(t + at) : nx, noteToY(pitch), baseR, pitch, vel, flash, theme));
    const written = bloom.writtenAt(i);
    if (written !== null) drawWrittenMark(ctx, nx, noteToY(written), baseR, theme);
    t += wrapAt(bloom.timeIntervals, i);
  }

  // Traveling bead
  if (playheadIndex >= 0 && playheadIndex < n - 1 && beadProgress > 0.01 && beadProgress < 0.99) {
    const from = centroids[playheadIndex];
    const to = centroids[playheadIndex + 1];
    const bx = from.x + (to.x - from.x) * beadProgress;
    const by = from.y + (to.y - from.y) * beadProgress;
    const gr = ctx.createRadialGradient(bx, by, 0, bx, by, 7);
    gr.addColorStop(0, ink(theme, 0.13));
    gr.addColorStop(1, ink(theme, 0));
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(bx, by, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(bx, by, 1.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';

  if (showNoteLabels) {
    const labels: NoteLabel[] = [];
    let tl = 0;
    for (let i = 0; i < n; i++) {
      const nv = notes[i];
      const ps = Array.isArray(nv) ? (nv as number[]) : [nv as number];
      const lx = timeToX(tl);
      ps.forEach(p => labels.push({ x: lx, y: noteToY(p), label: pitchName(p) }));
      tl += wrapAt(bloom.timeIntervals, i);
    }
    if (labels.length > 0) {
      const shapeCx = labels.reduce((a, l) => a + l.x, 0) / labels.length;
      const shapeCy = labels.reduce((a, l) => a + l.y, 0) / labels.length;
      overlayNoteLabels(ctx, labels, { x: shapeCx, y: shapeCy }, theme, 8, 5);
    }
  }
}

// ─── 2c. Deep (Span + 3D perspective — velocity = Z depth) ───────────────────
//
// Shares Span's fixed Y axis (compass bounds) and X axis (time).
// Velocity maps to Z depth: vel=127 → closest, vel=0 → farthest.
// 3D cues: perspective X convergence, dot size scaling, alpha fading,
// and painter's-algorithm draw order (far → close).

export function drawDeepAt(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  bloom: Bloom,
  flashValues: number[] = [],
  playheadIndex = -1,
  beadProgress = 0,
  theme: Theme = THEMES.dark,
  showLabels = false,
  showNoteLabels = false,
  camera: CameraParams = DEFAULT_CAMERA,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;
  if (n === 0) return;

  const wingW = showLabels ? w * 0.2 : 0;
  const PX = x + wingW;
  const PW = w - wingW * 2;
  const PY = y + h * 0.10;
  const PH = h * 0.78;

  // Fixed axis — compass bounds (same as Span)
  const minNote = bloom.lowestPossibleNote;
  const maxNote = bloom.highestPossibleNote;
  const noteSpan = maxNote - minNote || 12;
  // Anchor x-axis to note onsets: first note at left, last note at right
  let _tLast = 0;
  for (let i = 0; i < n - 1; i++) _tLast += wrapAt(bloom.timeIntervals, i);
  const timeScale = n > 1 && _tLast > 0 ? _tLast : 1;

  const midY = PY + PH * 0.5;
  const elevCos = Math.cos(camera.elevation);
  const elevSin = Math.sin(camera.elevation);
  const _baseNoteToY = (p: number) => PY + PH - ((p - minNote) / noteSpan) * PH;
  // pitch contributes cos(elevation) to Y; velocity depth contributes sin(elevation) to Y
  // so top-down view (elevation→π/2) maps Z (vel) onto the screen's Y axis
  const noteToY = (p: number) => midY + (_baseNoteToY(p) - midY) * elevCos;
  const depthToY = (vel: number) => elevSin * (vel / 127 - 0.5) * PH;
  const timeToX = (t: number) => n > 1 ? PX + (t / timeScale) * PW : PX + PW * 0.5;
  const midX = PX + PW * 0.5;
  const vpX = midX + Math.sin(camera.azimuth) * PW * 0.45;

  // 3D perspective helpers
  // vel=127 → zNorm=1 (close), vel=0 → zNorm=0 (far)
  const proj3d = (baseX: number, vel: number) => {
    const zNorm = vel / 127;
    // X converges toward camera vanishing point
    const projX = vpX + (baseX - vpX) * (0.80 + 0.20 * zNorm);
    // Dot scale: far=small, close=large
    const dotScale = 0.70 + zNorm * 0.90;   // 0.70 → 1.60
    // Alpha multiplier: far=faint, close=vivid
    const depthAlpha = 0.45 + zNorm * 0.55; // 0.45 → 1.00
    return { projX, dotScale, depthAlpha, zNorm };
  };

  // Axis labels (optional)
  if (showLabels) {
    ctx.textAlign = 'right';
    ctx.font = '9px monospace';
    for (let note = Math.ceil(minNote / 12) * 12; note <= maxNote; note += 12) {
      const gy = noteToY(note);
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(PX, gy);
      ctx.lineTo(PX + PW, gy);
      ctx.stroke();
      ctx.fillStyle = theme.text;
      ctx.fillText(`C${Math.floor(note / 12) - 1}`, PX - 6, gy + 3);
    }
  }

  // ── Perspective depth reference box ──────────────────────────────────────────
  // Each face lives at a fixed velocity (depth). depthToY() offsets Y so the box
  // shears correctly when elevation ≠ 0 — matching how note positions are computed.
  {
    const pjX = (bx: number, vel: number) => vpX + (bx - vpX) * (0.80 + 0.20 * (vel / 127));
    const yAt  = (pitch: number, vel: number) => noteToY(pitch) + depthToY(vel);
    const fL = PX, fR = PX + PW;                      // front face (vel=127) X
    const bL = pjX(PX, 0), bR = pjX(PX + PW, 0);     // back face (vel=0) X

    const yTN = yAt(maxNote, 127), yBN = yAt(minNote, 127); // near (front) top/bottom
    const yTF = yAt(maxNote,   0), yBF = yAt(minNote,   0); // far (back)  top/bottom

    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 0.8;

    // Front face (vel=127, nearest)
    ctx.beginPath();
    ctx.moveTo(fL, yTN); ctx.lineTo(fR, yTN); ctx.lineTo(fR, yBN); ctx.lineTo(fL, yBN);
    ctx.closePath(); ctx.stroke();

    // Back face (vel=0, farthest)
    ctx.beginPath();
    ctx.moveTo(bL, yTF); ctx.lineTo(bR, yTF); ctx.lineTo(bR, yBF); ctx.lineTo(bL, yBF);
    ctx.closePath(); ctx.stroke();

    // 4 corner depth rails (near → far)
    ctx.beginPath(); ctx.moveTo(fL, yTN); ctx.lineTo(bL, yTF); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(fR, yTN); ctx.lineTo(bR, yTF); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(fL, yBN); ctx.lineTo(bL, yBF); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(fR, yBN); ctx.lineTo(bR, yBF); ctx.stroke();

    // Intermediate depth planes at vel=42 and vel=85
    for (const vel of [42, 85]) {
      const mL = pjX(fL, vel), mR = pjX(fR, vel);
      const yTM = yAt(maxNote, vel), yBM = yAt(minNote, vel);
      ctx.beginPath(); ctx.moveTo(mL, yTM); ctx.lineTo(mR, yTM); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(mL, yBM); ctx.lineTo(mR, yBM); ctx.stroke();
    }

    // Vertical time dividers at 1/4, 1/2, 3/4 across each depth face
    for (let d = 1; d <= 3; d++) {
      const tx = fL + (PW / 4) * d;
      const bx = pjX(tx, 0);
      ctx.beginPath(); ctx.moveTo(tx, yTN); ctx.lineTo(tx, yBN); ctx.stroke(); // front
      ctx.beginPath(); ctx.moveTo(bx, yTF); ctx.lineTo(bx, yBF); ctx.stroke(); // back
      ctx.beginPath(); ctx.moveTo(tx, yTN); ctx.lineTo(bx, yTF); ctx.stroke(); // top rail
      ctx.beginPath(); ctx.moveTo(tx, yBN); ctx.lineTo(bx, yBF); ctx.stroke(); // bottom rail
    }
  }

  // Build per-sequence centroids for connector lines + bead
  const centroids: Array<{ x: number; y: number; zNorm: number }> = [];

  // Build flat list of all note instances for depth-sorted drawing
  type Inst = {
    added?: boolean; written?: boolean;
    pitch: number; vel: number; flash: number;
    projX: number; projY: number;
    dotScale: number; depthAlpha: number; zNorm: number;
  };
  const instances: Inst[] = [];

  let t = 0;
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const chordNotes = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    const nx = timeToX(t);
    const { projX, dotScale, depthAlpha, zNorm } = proj3d(nx, vel);

    // Centroid at average pitch
    const avgPitch = chordNotes.reduce((a, b) => a + b, 0) / chordNotes.length;
    centroids.push({ x: projX, y: noteToY(avgPitch) + depthToY(vel), zNorm });

    chordNotes.forEach(pitch => {
      instances.push({ pitch, vel, flash, projX, projY: noteToY(pitch) + depthToY(vel), dotScale, depthAlpha, zNorm });
      hit(i, projX, noteToY(pitch) + depthToY(vel), 7 * dotScale + 4);
    });
    bloom.extraMarksAt(i).forEach(({ pitch, at }) => {
      instances.push({ added: true, pitch, vel, flash, projX: at ? proj3d(timeToX(t + at), vel).projX : projX, projY: noteToY(pitch) + depthToY(vel), dotScale, depthAlpha, zNorm });
    });
    const written = bloom.writtenAt(i);
    if (written !== null) instances.push({ written: true, pitch: written, vel, flash, projX, projY: noteToY(written) + depthToY(vel), dotScale, depthAlpha, zNorm });

    t += wrapAt(bloom.timeIntervals, i);
  }

  // Painter's algorithm — draw far notes first
  instances.sort((a, b) => a.zNorm - b.zNorm);

  ctx.globalCompositeOperation = theme.blendMode;

  // Connector lines (sequence order, depth-faded)
  ctx.lineWidth = 0.5;
  for (let i = 0; i < n - 1; i++) {
    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    const avgZ = (centroids[i].zNorm + centroids[i + 1].zNorm) * 0.5;
    const alpha = theme.lineAlpha((fa + fb) * 0.5) * (0.2 + 0.8 * avgZ);
    ctx.strokeStyle = ink(theme, alpha);
    ctx.beginPath();
    ctx.moveTo(centroids[i].x, centroids[i].y);
    ctx.lineTo(centroids[i + 1].x, centroids[i + 1].y);
    ctx.stroke();
  }

  // Note circles — back to front
  const baseR = 7.0;
  for (const inst of instances) {
    const { pitch, vel, flash, projX, projY, dotScale, depthAlpha, zNorm } = inst;
    if (inst.added) {
      drawAddedMark(ctx, projX, projY, baseR * dotScale * 0.8, pitch, vel, flash, theme, depthAlpha);
      continue;
    }
    if (inst.written) { drawWrittenMark(ctx, projX, projY, baseR * dotScale, theme); continue; }
    const [h, s, l, a] = theme.noteHsla(pc(pitch), vel, flash);
    const finalA = a * depthAlpha;
    const r = baseR * dotScale + flash * 7 * zNorm;

    // Glow (scaled by depth — far glows are suppressed)
    if (flash > 0.04 && zNorm > 0.25 && theme.glowScale > 0) {
      const glowR = r * 2.8 * theme.glowScale;
      const gr = ctx.createRadialGradient(projX, projY, 0, projX, projY, glowR);
      gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45 * zNorm})`);
      gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(projX, projY, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    if (theme.strokeOnly) {
      ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${finalA})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(projX, projY, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `hsla(${h},${s}%,${l}%,${finalA})`;
      ctx.beginPath();
      ctx.arc(projX, projY, r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (flash > 0.01 && zNorm > 0.2) {
      const ringR = (baseR * dotScale + 7) + (1 - flash) * 22;
      ctx.strokeStyle = ink(theme, flash * 0.38 * zNorm);
      ctx.lineWidth = 1.5 * flash;
      ctx.beginPath();
      ctx.arc(projX, projY, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Traveling bead
  if (playheadIndex >= 0 && playheadIndex < n - 1 && beadProgress > 0.01 && beadProgress < 0.99) {
    const from = centroids[playheadIndex];
    const to = centroids[playheadIndex + 1];
    const bx = from.x + (to.x - from.x) * beadProgress;
    const by = from.y + (to.y - from.y) * beadProgress;
    const bz = from.zNorm + (to.zNorm - from.zNorm) * beadProgress;
    const beadR = 7 * (0.5 + 0.5 * bz);
    const gr = ctx.createRadialGradient(bx, by, 0, bx, by, beadR);
    gr.addColorStop(0, ink(theme, 0.13));
    gr.addColorStop(1, ink(theme, 0));
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(bx, by, beadR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(bx, by, 1.5 * (0.5 + 0.5 * bz), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';

  if (showNoteLabels && instances.length > 0) {
    const labels: NoteLabel[] = instances.filter(inst => !inst.added).map(inst => ({
      x: inst.projX, y: inst.projY, label: pitchName(inst.pitch),
    }));
    const shapeCx = labels.reduce((a, l) => a + l.x, 0) / labels.length;
    const shapeCy = labels.reduce((a, l) => a + l.y, 0) / labels.length;
    overlayNoteLabels(ctx, labels, { x: shapeCx, y: shapeCy }, theme, 8, 7);
  }
}

// ─── 3. Grand Staff Score ─────────────────────────────────────────────────────
// Pitch-only grand staff: solid noteheads + accidentals, no rhythmic values.
// Notes spread left → right by onset time. Uses Canvas 2D throughout.

export function drawScoreAt(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showLabels = false,
  compact = false,          // garden mode: no clefs/brace, staff fills the slot
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;

  // ── Staff layout ─────────────────────────────────────────────────────────────
  // LINE_SPACING = gap between adjacent staff lines.
  // HALF = one diatonic step = LINE_SPACING / 2.
  // Grand staff spans 10 LINE_SPACINGs total (pos −10 → +10).
  // compact: size freely to fill the slot height; full view: clamp to readable range.
  const LINE_SPACING = compact ? h / 12.5 : clamp(h / 18, 10, 20);
  const HALF = LINE_SPACING / 2;

  // Y anchor: staffPos 0 = Middle C, at vertical centre of box.
  const staffCenterY = y + h * 0.5;
  const posToY = (p: number) => staffCenterY - p * HALF;

  // ── Dynamic staff width ────────────────────────────────────────────────────
  // Staff scales with note count so sparse blooms cluster in the centre and
  // dense ones expand toward the canvas edges — mirroring the deep view.
  const LEFT_MARGIN  = compact ? LINE_SPACING * 0.5  : LINE_SPACING * 7.0;
  const RIGHT_MARGIN = compact ? LINE_SPACING * 0.5  : LINE_SPACING * 4.0;
  const INNER_PAD    = compact ? LINE_SPACING * 1.0  : LINE_SPACING * 5.0;
  const NOTE_SLOT    = compact ? LINE_SPACING * 2.5  : LINE_SPACING * 4.5;
  const overhead    = LEFT_MARGIN + RIGHT_MARGIN + INNER_PAD * 2;
  const rawNoteW    = n > 1 ? (n - 1) * NOTE_SLOT : NOTE_SLOT * 2;
  const noteW       = clamp(rawNoteW, NOTE_SLOT * 2, w - overhead);
  const totalW      = noteW + overhead;
  // Centre the grand-staff block within the canvas.
  const blockX  = x + (w - totalW) / 2;
  const staffX1 = blockX + LEFT_MARGIN;
  const staffX2 = staffX1 + INNER_PAD + noteW + INNER_PAD;
  const NOTE_X1 = staffX1 + INNER_PAD;

  // Notehead geometry — small and flat like Crumb's hand-engraved noteheads.
  const NH_W    = LINE_SPACING * 0.54;   // semi-major (horizontal) — used for ledger + accidental x-offset
  const LEDGER_W = NH_W * 2.5;           // half-width of ledger lines

  // Single unified colour — notation view is monochrome.
  const scoreCol = withAlpha(theme.text, 0.70);

  // ── Draw staff lines & barlines ──────────────────────────────────────────────
  ctx.save();
  ctx.lineWidth = 0.7;   // hairline — matches Crumb's manuscript weight
  for (const pos of [2, 4, 6, 8, 10, -2, -4, -6, -8, -10]) {
    ctx.strokeStyle = scoreCol;
    ctx.beginPath();
    ctx.moveTo(staffX1, posToY(pos));
    ctx.lineTo(staffX2, posToY(pos));
    ctx.stroke();
  }

  // Vertical barlines (left + right of each staff section).
  ctx.strokeStyle = scoreCol;
  ctx.lineWidth = 1.0;
  ctx.beginPath(); ctx.moveTo(staffX1, posToY(10)); ctx.lineTo(staffX1, posToY(2));  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(staffX2, posToY(10)); ctx.lineTo(staffX2, posToY(2));  ctx.stroke();
  ctx.beginPath(); ctx.moveTo(staffX1, posToY(-2)); ctx.lineTo(staffX1, posToY(-10)); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(staffX2, posToY(-2)); ctx.lineTo(staffX2, posToY(-10)); ctx.stroke();

  if (!compact) {
    // Brace — slender bracket joining both staves.
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(staffX1 - 3, posToY(10));
    ctx.lineTo(staffX1 - 3, posToY(-10));
    ctx.stroke();

    // ── Clef glyphs (font-rendered, sitting on the staff) ─────────────────────
    const clefX  = staffX1 + LINE_SPACING * 0.3;
    const clefFS = LINE_SPACING * 4;
    ctx.fillStyle = scoreCol;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `${clefFS}px 'Bravura', serif`;
    ctx.fillText('\u{1D11E}', clefX, posToY(4)  - LINE_SPACING * 0.2);
    ctx.fillText('\u{1D122}', clefX, posToY(-4) - LINE_SPACING * 0.2);
  }

  ctx.restore();

  if (n === 0) return;

  // ── Pitch → staff-position mapping ───────────────────────────────────────────
  // staffPos 0 = C4 (Middle C).  Diatonic steps, signed from C4.
  const CHROMA_DIAT  = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6]; // chroma → diatonic index
  const NEEDS_SHARP  = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0]; // 1 = ♯ required

  function midiToStaff(midi: number): { pos: number; acc: string | null } {
    const pc_ = ((Math.round(midi) % 12) + 12) % 12;
    const oct  = Math.floor(midi / 12) - 1;           // C4 is octave 4
    return {
      pos: CHROMA_DIAT[pc_] + 7 * (oct - 4),
      acc: NEEDS_SHARP[pc_] ? '♯' : null,
    };
  }

  // Returns extra ledger-line positions for a note outside its staff.
  // Treble staff spans pos 2–10; Bass staff spans pos −2–−10.
  // Middle-C zone (pos ≤ 0) is handled by the treble branch (pos ≥ 0 → treble).
  function ledgerLines(pos: number, isTreble: boolean): number[] {
    const out: number[] = [];
    const isEven = (pos & 1) === 0;
    if (isTreble) {
      if (pos > 10) {
        // Above F5: ledger at 12, 14, … up to note's even position.
        for (let l = 12; l <= (isEven ? pos : pos - 1); l += 2) out.push(l);
      } else if (pos <= 0) {
        // At/below Middle C: ledger at 0, −2, … down to note's even position.
        for (let l = 0; l >= (isEven ? pos : pos + 1); l -= 2) out.push(l);
      }
    } else {
      // Bass: only needs ledgers below G2 (pos < −10).
      if (pos < -10) {
        for (let l = -12; l >= (isEven ? pos : pos + 1); l -= 2) out.push(l);
      }
    }
    return out;
  }

  // ── Time → X mapping ─────────────────────────────────────────────────────────
  let tLast = 0;
  for (let i = 0; i < n - 1; i++) tLast += wrapAt(bloom.timeIntervals, i);
  const timeScale   = n > 1 && tLast > 0 ? tLast : 1;
  const onsetToX    = (t: number) =>
    n > 1 ? NOTE_X1 + (t / timeScale) * noteW : NOTE_X1 + noteW * 0.5;

  // ── Draw notes ────────────────────────────────────────────────────────────────
  ctx.save();

  let t = 0;
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const pitches: number[] = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const flash = flashValues[i] ?? 0;
    const nx    = onsetToX(t);

    // Detect adjacent-interval pairs within this chord (classic "second" displacement).
    const sortedPos = pitches.map(p => midiToStaff(p).pos).sort((a, b) => a - b);
    const shiftSet = new Set<number>();
    for (let k = 0; k < sortedPos.length - 1; k++) {
      if (sortedPos[k + 1] - sortedPos[k] === 1) shiftSet.add(sortedPos[k + 1]);
    }

    pitches.forEach(pitch => {
      const { pos, acc } = midiToStaff(pitch);
      const isTreble = pos >= 0;
      const ny = posToY(pos);
      const fx = shiftSet.has(pos) ? nx + NH_W * 1.9 : nx; // offset seconds

      // Ledger lines.
      ctx.strokeStyle = scoreCol;
      ctx.lineWidth   = 0.9;
      for (const lp of ledgerLines(pos, isTreble)) {
        ctx.beginPath();
        ctx.moveTo(fx - LEDGER_W, posToY(lp));
        ctx.lineTo(fx + LEDGER_W, posToY(lp));
        ctx.stroke();
      }

      // Accidental — Canvas-drawn sharp or flat (no font required).
      if (acc === '♯') {
        drawSharp(ctx, fx - NH_W - LINE_SPACING * 0.72, ny, LINE_SPACING, scoreCol);
      } else if (acc === '♭') {
        drawFlat(ctx, fx - NH_W - LINE_SPACING * 0.55, ny, LINE_SPACING, scoreCol);
      }

      // Notehead — Canvas-drawn solid ellipse, hand-engraved tilt.
      drawNotehead(ctx, fx, ny, LINE_SPACING, scoreCol);
      hit(i, fx, ny, Math.max(8, LINE_SPACING));

      // Flash ring — thin circle that expands and fades on note-on.
      if (flash > 0.01) {
        const ringR = NH_W * (1.4 + (1 - flash) * 3.2);  // starts tight, expands outward
        const ringA = flash * 0.75;                        // fades with flash
        ctx.beginPath();
        ctx.arc(fx, ny, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(theme.text, ringA);
        ctx.lineWidth   = 0.9;
        ctx.stroke();
      }
    });

    // Added notes — open diamond noteheads, like harmonics.
    bloom.extraMarksAt(i).forEach(({ pitch, at }) => {
      const { pos, acc } = midiToStaff(pitch);
      const ny = posToY(pos);
      const crowded = !at && sortedPos.some(p => Math.abs(p - pos) <= 1);
      const fx = at ? onsetToX(t + at) : crowded ? nx + NH_W * 1.9 : nx;

      ctx.strokeStyle = scoreCol;
      ctx.lineWidth   = 0.9;
      for (const lp of ledgerLines(pos, pos >= 0)) {
        ctx.beginPath();
        ctx.moveTo(fx - LEDGER_W, posToY(lp));
        ctx.lineTo(fx + LEDGER_W, posToY(lp));
        ctx.stroke();
      }
      if (acc === '♯') drawSharp(ctx, fx - NH_W - LINE_SPACING * 0.72, ny, LINE_SPACING, scoreCol);

      ctx.beginPath();
      ctx.moveTo(fx, ny - HALF);
      ctx.lineTo(fx + NH_W, ny);
      ctx.lineTo(fx, ny + HALF);
      ctx.lineTo(fx - NH_W, ny);
      ctx.closePath();
      ctx.fillStyle = theme.bg;
      ctx.fill();
      ctx.strokeStyle = flash > 0.01 ? withAlpha(theme.text, 0.70 + flash * 0.30) : scoreCol;
      ctx.lineWidth   = 1.1;
      ctx.stroke();
    });

    // The written note, where a raga sounds another: a dashed ghost notehead
    const written = bloom.writtenAt(i);
    if (written !== null) {
      const { pos } = midiToStaff(written);
      drawWrittenMark(ctx, nx + NH_W * 1.9, posToY(pos), HALF, theme);
    }

    // Optional pitch-name labels above/below the staff.
    if (showLabels) {
      ctx.font         = '8px monospace';
      ctx.textBaseline = 'middle';
      ctx.textAlign    = 'center';
      ctx.fillStyle    = withAlpha(theme.text, 0.55);
      pitches.forEach(pitch => {
        const { pos } = midiToStaff(pitch);
        const labelY = pos >= 0 ? posToY(13) : posToY(-13);
        ctx.fillText(pitchName(pitch), nx, labelY);
      });
    }

    t += wrapAt(bloom.timeIntervals, i);
  }
  ctx.restore();
}

// ─── 4. Orbit ─────────────────────────────────────────────────────────────────

export function drawOrbitAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  orbitRotation = 0,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;
  const minR = radius * 0.10;
  const maxR = radius * 0.88;

  ctx.globalCompositeOperation = theme.blendMode;

  // Central star
  const starR = 3 + (theme.glowScale > 0 ? 1 : 0);
  if (theme.glowScale > 0) {
    const sg = ctx.createRadialGradient(cx, cy, 0, cx, cy, starR * 5);
    sg.addColorStop(0, theme.starGlow[0]);
    sg.addColorStop(1, theme.starGlow[1]);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(cx, cy, starR * 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = ink(theme, 0.7);
  ctx.beginPath();
  ctx.arc(cx, cy, starR, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const chordNotes = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;

    chordNotes.forEach((pitch, ci) => {
      const r = minR + (pitch / 127) * (maxR - minR);
      const initialAngle = ((i + ci * 0.12) / n) * Math.PI * 2 - Math.PI / 2;
      const angle = initialAngle + orbitRotation;
      const px = cx + Math.cos(angle) * r;
      const py = cy + Math.sin(angle) * r;
      const planetR = 3 + (vel / 127) * 8 + flash * 5;
      hit(i, px, py, planetR + 5);
      const [h, s, l, a] = theme.noteHsla(pc(pitch), vel, flash);

      // Orbit ring (faint)
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      // Comet trail on flash
      if (flash > 0.05) {
        const trailArc = flash * 0.6;
        // Arc trail behind the planet
        ctx.save();
        ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${flash * 0.5})`;
        ctx.lineWidth = planetR * 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(cx, cy, r, angle - trailArc, angle, false);
        ctx.stroke();
        ctx.restore();
      }

      // Glow halo
      if (flash > 0.05 && theme.glowScale > 0) {
        const gr = ctx.createRadialGradient(px, py, 0, px, py, planetR * 3 * theme.glowScale);
        gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.5})`);
        gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(px, py, planetR * 3 * theme.glowScale, 0, Math.PI * 2);
        ctx.fill();
      }

      // Planet
      if (theme.strokeOnly) {
        ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, planetR, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const pg = ctx.createRadialGradient(px - planetR * 0.3, py - planetR * 0.3, 0, px, py, planetR);
        pg.addColorStop(0, `hsla(${h},${s}%,${clamp(l + 20, 0, 100)}%,${a})`);
        pg.addColorStop(1, `hsla(${h},${s}%,${l}%,${a})`);
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(px, py, planetR, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // Added notes ride their own orbit at the same angle
    bloom.extraNotesAt(i).forEach((pitch, ai) => {
      const r = minR + (pitch / 127) * (maxR - minR);
      const angle = ((i + (chordNotes.length + ai) * 0.12) / n) * Math.PI * 2 - Math.PI / 2 + orbitRotation;
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      drawAddedMark(ctx, cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, 3 + (vel / 127) * 5, pitch, vel, flash, theme);
    });
    const written = bloom.writtenAt(i);
    if (written !== null) {
      const r = minR + (written / 127) * (maxR - minR);
      const angle = (i / n) * Math.PI * 2 - Math.PI / 2 + orbitRotation;
      drawWrittenMark(ctx, cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, 3 + (vel / 127) * 5, theme);
    }
  }

  ctx.globalCompositeOperation = 'source-over';

  if (showNoteLabels) {
    const labels: NoteLabel[] = [];
    for (let i = 0; i < n; i++) {
      const nv = notes[i];
      const cns = Array.isArray(nv) ? (nv as number[]) : [nv as number];
      cns.forEach((pitch, ci) => {
        const r_orb = minR + (pitch / 127) * (maxR - minR);
        const angle = ((i + ci * 0.12) / n) * Math.PI * 2 - Math.PI / 2 + orbitRotation;
        labels.push({ x: cx + Math.cos(angle) * r_orb, y: cy + Math.sin(angle) * r_orb, label: pitchName(pitch) });
      });
    }
    overlayNoteLabels(ctx, labels, { x: cx, y: cy }, theme, 8, 11);
  }
}


// ─── 5. Tonal Web (circle of fifths) ─────────────────────────────────────────

const FIFTHS_ORDER = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5]; // C G D A E B Gb Db Ab Eb Bb F

// Map pitch class → index in the circle of fifths
const _pcToFifths: number[] = new Array(12);
FIFTHS_ORDER.forEach((p, i) => { _pcToFifths[p] = i; });

function fifthsAngle(p: number): number {
  return (_pcToFifths[p] / 12) * Math.PI * 2 - Math.PI / 2;
}

export function drawTonalAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const outerR = radius * 0.82;
  const nodeR = clamp(radius * 0.075, 4, 16);
  const labelR = outerR + nodeR + 16;

  // Per-pitch-class aggregates
  const pcFlash = new Float32Array(12);
  const pcVel = new Float32Array(12);
  const pcCount = new Int32Array(12);

  for (let i = 0; i < bloom.notes.length; i++) {
    const noteVal = bloom.notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    pitches.forEach(pitch => {
      const p = pc(pitch);
      pcFlash[p] = Math.max(pcFlash[p], flash);
      pcVel[p] = Math.max(pcVel[p], vel);
      pcCount[p]++;
    });
  }

  ctx.globalCompositeOperation = theme.blendMode;

  // Connecting arcs between consecutive note PCs
  for (let i = 0; i < bloom.notes.length - 1; i++) {
    const noteA = bloom.notes[i];
    const noteB = bloom.notes[i + 1];
    const pitchesA = Array.isArray(noteA) ? (noteA as number[]) : [noteA as number];
    const pitchesB = Array.isArray(noteB) ? (noteB as number[]) : [noteB as number];
    const pcA = pc(pitchesA[0]);
    const pcB = pc(pitchesB[0]);
    if (pcA === pcB) continue;

    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    const fEdge = (fa + fb) * 0.5;

    const ax = cx + Math.cos(fifthsAngle(pcA)) * outerR;
    const ay = cy + Math.sin(fifthsAngle(pcA)) * outerR;
    const bx = cx + Math.cos(fifthsAngle(pcB)) * outerR;
    const by = cy + Math.sin(fifthsAngle(pcB)) * outerR;

    ctx.strokeStyle = ink(theme, theme.lineAlpha(fEdge));
    ctx.lineWidth = 0.5 + fEdge * 2;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // Nodes
  const fontSzT = clamp(radius * 0.07, 8, 12);
  ctx.font = `${fontSzT}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const scalePCsT: Set<number> = bloom.appliedScale
    ? new Set(bloom.appliedScale.degrees)
    : new Set();
  const scaleCircleColorT = theme.scaleRing;
  const labelColorActive = theme.labelActive;
  const labelColorDim = theme.labelDim;

  for (let p = 0; p < 12; p++) {
    const ang = fifthsAngle(p);
    const nx = cx + Math.cos(ang) * outerR;
    const ny = cy + Math.sin(ang) * outerR;
    const lx = cx + Math.cos(ang) * labelR;
    const ly = cy + Math.sin(ang) * labelR;

    if (pcCount[p] === 0) {
      // Placeholder
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(nx, ny, nodeR * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      if (showNoteLabels) {
        if (scalePCsT.has(p)) {
          ctx.strokeStyle = scaleCircleColorT;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(lx, ly, fontSzT + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = scalePCsT.has(p) ? labelColorDim : theme.text;
        ctx.fillText(spell(p), lx, ly);
      }
      continue;
    }

    const flash = pcFlash[p];
    const vel = pcVel[p];
    const [h, s, l, a] = theme.noteHsla(p, vel, flash);
    const nr = nodeR + flash * nodeR + (pcCount[p] - 1) * nodeR * 0.15;

    if (flash > 0.05 && theme.glowScale > 0) {
      const gr = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr * 3.5 * theme.glowScale);
      gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45})`);
      gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 3.5 * theme.glowScale, 0, Math.PI * 2);
      ctx.fill();
    }

    if (theme.strokeOnly) {
      ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.fill();
    }

    if (showNoteLabels) {
      if (scalePCsT.has(p)) {
        ctx.strokeStyle = scaleCircleColorT;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(lx, ly, fontSzT + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = labelColorActive;
      ctx.fillText(spell(p), lx, ly);
    }
  }

  drawAddedPcMarks(ctx, bloom, flashValues, theme, cx, cy, outerR, nodeR, fifthsAngle, pcCount);
  drawWrittenPcMarks(ctx, bloom, theme, cx, cy, outerR, nodeR, fifthsAngle);

  // Center dot
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fillStyle = ink(theme, 0.15);
  ctx.fill();

  ctx.globalCompositeOperation = 'source-over';
}

// ─── 5b. Set (chromatic order) ───────────────────────────────────────────────

function chromaticAngle(p: number): number {
  return (p / 12) * Math.PI * 2 - Math.PI / 2;
}

export function drawSetAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const outerR = radius * 0.82;
  const nodeR = clamp(radius * 0.075, 4, 16);
  const labelR = outerR + nodeR + 16;

  // Per-pitch-class aggregates
  const pcFlash = new Float32Array(12);
  const pcVel = new Float32Array(12);
  const pcCount = new Int32Array(12);

  for (let i = 0; i < bloom.notes.length; i++) {
    const noteVal = bloom.notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    pitches.forEach(pitch => {
      const p = pc(pitch);
      pcFlash[p] = Math.max(pcFlash[p], flash);
      pcVel[p] = Math.max(pcVel[p], vel);
      pcCount[p]++;
    });
  }

  ctx.globalCompositeOperation = theme.blendMode;

  // Connecting arcs between consecutive note PCs
  for (let i = 0; i < bloom.notes.length - 1; i++) {
    const noteA = bloom.notes[i];
    const noteB = bloom.notes[i + 1];
    const pitchesA = Array.isArray(noteA) ? (noteA as number[]) : [noteA as number];
    const pitchesB = Array.isArray(noteB) ? (noteB as number[]) : [noteB as number];
    const pcA = pc(pitchesA[0]);
    const pcB = pc(pitchesB[0]);
    if (pcA === pcB) continue;

    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    const fEdge = (fa + fb) * 0.5;

    const ax = cx + Math.cos(chromaticAngle(pcA)) * outerR;
    const ay = cy + Math.sin(chromaticAngle(pcA)) * outerR;
    const bx = cx + Math.cos(chromaticAngle(pcB)) * outerR;
    const by = cy + Math.sin(chromaticAngle(pcB)) * outerR;

    ctx.strokeStyle = ink(theme, theme.lineAlpha(fEdge));
    ctx.lineWidth = 0.5 + fEdge * 2;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // Nodes
  const fontSzS = clamp(radius * 0.07, 8, 12);
  ctx.font = `${fontSzS}px monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const scalePCsS: Set<number> = bloom.appliedScale
    ? new Set(bloom.appliedScale.degrees)
    : new Set();
  const scaleCircleColorS = theme.scaleRing;
  const labelColorActiveS = theme.labelActive;
  const labelColorDimS = theme.labelDim;

  for (let p = 0; p < 12; p++) {
    const ang = chromaticAngle(p);
    const nx = cx + Math.cos(ang) * outerR;
    const ny = cy + Math.sin(ang) * outerR;
    const lx = cx + Math.cos(ang) * labelR;
    const ly = cy + Math.sin(ang) * labelR;

    if (pcCount[p] === 0) {
      ctx.strokeStyle = theme.grid;
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.arc(nx, ny, nodeR * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      if (showNoteLabels) {
        if (scalePCsS.has(p)) {
          ctx.strokeStyle = scaleCircleColorS;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(lx, ly, fontSzS + 3, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = scalePCsS.has(p) ? labelColorDimS : theme.text;
        ctx.fillText(spell(p), lx, ly);
      }
      continue;
    }

    const flash = pcFlash[p];
    const vel = pcVel[p];
    const [h, s, l, a] = theme.noteHsla(p, vel, flash);
    const nr = nodeR + flash * nodeR + (pcCount[p] - 1) * nodeR * 0.15;

    if (flash > 0.05 && theme.glowScale > 0) {
      const gr = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr * 3.5 * theme.glowScale);
      gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45})`);
      gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(nx, ny, nr * 3.5 * theme.glowScale, 0, Math.PI * 2);
      ctx.fill();
    }

    if (theme.strokeOnly) {
      ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.fill();
    }

    if (showNoteLabels) {
      if (scalePCsS.has(p)) {
        ctx.strokeStyle = scaleCircleColorS;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(lx, ly, fontSzS + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.fillStyle = labelColorActiveS;
      ctx.fillText(spell(p), lx, ly);
    }
  }

  drawAddedPcMarks(ctx, bloom, flashValues, theme, cx, cy, outerR, nodeR, chromaticAngle, pcCount);
  drawWrittenPcMarks(ctx, bloom, theme, cx, cy, outerR, nodeR, chromaticAngle);

  // Center dot
  ctx.beginPath();
  ctx.arc(cx, cy, 2, 0, Math.PI * 2);
  ctx.fillStyle = ink(theme, 0.15);
  ctx.fill();

  ctx.globalCompositeOperation = 'source-over';
}

// ─── 5c. Tonal Spiral (circle of fifths unrolled into a 3D helix/coil) ──────

export function drawSpiralAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showNoteLabels = false,
  camera: CameraParams = DEFAULT_CAMERA,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const loNote = bloom.lowestPossibleNote;
  const hiNote = bloom.highestPossibleNote;
  const noteRange = Math.max(1, hiNote - loNote);

  const rx = radius * 0.82;          // horizontal ellipse radius
  const vertSpan = radius * 1.65;    // total vertical extent
  // Elevation shifts the view angle from the default side-on tilt
  const baseViewAngle = Math.asin(0.28);
  const viewAngle = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, baseViewAngle + camera.elevation));
  const ry = rx * Math.abs(Math.sin(viewAngle));

  // Project a MIDI pitch + chromatic angle to 2D
  function project(midi: number): { x: number; y: number; sinT: number } {
    const θ = chromaticAngle(((Math.round(midi) % 12) + 12) % 12) + camera.azimuth;
    const yNorm = (midi - loNote) / noteRange;
    const yOff = (yNorm - 0.5) * vertSpan;
    return {
      x: cx + Math.cos(θ) * rx,
      y: (cy - yOff) + Math.sin(θ) * ry,
      sinT: Math.sin(θ),
    };
  }

  ctx.globalCompositeOperation = theme.blendMode;

  // ── Skeleton guide ──────────────────────────────────────────────────────────
  // Central vertical axis
  ctx.strokeStyle = withAlpha(theme.text, 0.28);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - vertSpan * 0.5);
  ctx.lineTo(cx, cy + vertSpan * 0.5);
  ctx.stroke();

  // Octave rings — faint filled discs (establish horizontal plane) + stroked edge
  const loOct = Math.floor(loNote / 12);
  const hiOct = Math.ceil(hiNote / 12);
  for (let oct = loOct; oct <= hiOct; oct++) {
    const cMidi = oct * 12;
    if (cMidi < loNote - 6 || cMidi > hiNote + 6) continue;
    const yNorm = (cMidi - loNote) / noteRange;
    const ringY = cy - (yNorm - 0.5) * vertSpan;
    ctx.beginPath();
    ctx.ellipse(cx, ringY, rx, ry, camera.azimuth, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(theme.text, 0.05);   // subtle disc
    ctx.fill();
    ctx.strokeStyle = withAlpha(theme.text, 0.28); // guide, not foreground
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }
  // Vertical PC columns — structural reference, clearly secondary to notes
  ctx.lineWidth = 0.8;
  for (let p = 0; p < 12; p++) {
    const θ = chromaticAngle(p) + camera.azimuth;
    const topY = cy - vertSpan * 0.5 + Math.sin(θ) * ry;
    const botY = cy + vertSpan * 0.5 + Math.sin(θ) * ry;
    const colX = cx + Math.cos(θ) * rx;
    const isNatural = [0, 2, 4, 5, 7, 9, 11].includes(p);
    ctx.strokeStyle = withAlpha(theme.text, isNatural ? 0.14 : 0.07);
    ctx.beginPath();
    ctx.moveTo(colX, topY);
    ctx.lineTo(colX, botY);
    ctx.stroke();
  }

  // ── Build note positions ────────────────────────────────────────────────────
  type NotePos = { px: number; py: number; sinT: number; flash: number; vel: number; midiPitch: number; added?: boolean; written?: boolean };
  const positions: NotePos[] = [];

  for (let i = 0; i < bloom.notes.length; i++) {
    const noteVal = bloom.notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    pitches.forEach(midi => {
      const { x, y, sinT } = project(midi);
      positions.push({ px: x, py: y, sinT, flash, vel, midiPitch: midi });
      hit(i, x, y, 9);
    });
    bloom.extraNotesAt(i).forEach(midi => {
      const { x, y, sinT } = project(midi);
      positions.push({ px: x, py: y, sinT, flash, vel, midiPitch: midi, added: true });
    });
    const written = bloom.writtenAt(i);
    if (written !== null) {
      const { x, y, sinT } = project(written);
      positions.push({ px: x, py: y, sinT, flash, vel, midiPitch: written, written: true });
    }
  }

  // ── Constellation lines (cylinder-surface geodesics) ────────────────────────
  // Interpolate in cylindrical space (θ, yOff) rather than in screen space,
  // so each edge curves naturally around the barrel of the spiral.
  for (let i = 0; i < bloom.notes.length - 1; i++) {
    const noteA = bloom.notes[i];
    const noteB = bloom.notes[i + 1];
    const pitchA = Array.isArray(noteA) ? (noteA as number[])[0] : noteA as number;
    const pitchB = Array.isArray(noteB) ? (noteB as number[])[0] : noteB as number;
    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    const fEdge = (fa + fb) * 0.5;

    // Cylindrical coordinates for each endpoint
    const θA    = chromaticAngle(((Math.round(pitchA) % 12) + 12) % 12);
    const θB    = chromaticAngle(((Math.round(pitchB) % 12) + 12) % 12);
    const yOffA = ((pitchA - loNote) / noteRange - 0.5) * vertSpan;
    const yOffB = ((pitchB - loNote) / noteRange - 0.5) * vertSpan;

    // Shortest angular arc (normalise Δθ to [-π, π])
    let Δθ = θB - θA;
    if (Δθ >  Math.PI) Δθ -= 2 * Math.PI;
    if (Δθ < -Math.PI) Δθ += 2 * Math.PI;
    const ΔyOff = yOffB - yOffA;

    // Adaptive step count: more steps for larger angular sweep
    const steps = Math.max(4, Math.ceil(Math.abs(Δθ) / Math.PI * 32));

    ctx.strokeStyle = ink(theme, Math.max(0.30, theme.lineAlpha(fEdge)));
    ctx.lineWidth = 1.7 + fEdge * 3.5;
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const t  = s / steps;
      const θt = θA + t * Δθ;
      const yt = yOffA + t * ΔyOff;
      const px = cx + Math.cos(θt + camera.azimuth) * rx;
      const py = (cy - yt) + Math.sin(θt + camera.azimuth) * ry;
      if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // ── Nodes (painter's algorithm: back-to-front by sinT) ─────────────────────
  positions.sort((a, b) => a.sinT - b.sinT);
  const nodeR = clamp(radius * 0.055, 3, 12);

  for (const { px, py, flash, vel, midiPitch, added, written } of positions) {
    if (added) {
      drawAddedMark(ctx, px, py, nodeR * (0.6 + vel / 127 * 0.8), midiPitch, vel, flash, theme);
      continue;
    }
    if (written) { drawWrittenMark(ctx, px, py, nodeR * (0.6 + vel / 127 * 0.8), theme); continue; }
    const p = ((Math.round(midiPitch) % 12) + 12) % 12;
    const [h, s, l, a] = theme.noteHsla(p, vel, flash);
    const nr = nodeR * (0.6 + vel / 127 * 0.8) + flash * nodeR * 0.8;

    if (flash > 0.05 && theme.glowScale > 0) {
      const gr = ctx.createRadialGradient(px, py, 0, px, py, nr * 3 * theme.glowScale);
      gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45})`);
      gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(px, py, nr * 3 * theme.glowScale, 0, Math.PI * 2);
      ctx.fill();
    }

    if (theme.strokeOnly) {
      ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, nr, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.beginPath();
      ctx.arc(px, py, nr, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.globalCompositeOperation = 'source-over';

  // ── Note labels ─────────────────────────────────────────────────────────────
  if (showNoteLabels && positions.length > 0) {
    const labelPositions: NoteLabel[] = positions.filter(pos => !pos.added).map(({ px, py, midiPitch }) => ({
      x: px, y: py, label: pitchName(midiPitch),
    }));
    const sumX = positions.reduce((s, p) => s + p.px, 0) / positions.length;
    const sumY = positions.reduce((s, p) => s + p.py, 0) / positions.length;
    overlayNoteLabels(ctx, labelPositions, { x: sumX, y: sumY }, theme, 10);
  }
}

// ─── 6. Helix ─────────────────────────────────────────────────────────────────

export function drawHelixAt(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number,
  bloom: Bloom,
  flashValues: number[] = [],
  theme: Theme = THEMES.dark,
  showNoteLabels = false,
): void {
  bloom = bloom.sounding();   // a raga's notes as they sound; writtenAt marks the rest
  const notes = bloom.notes;
  const n = notes.length;
  if (n === 0) return;

  const totalTime = bloom.timeIntervals.reduce((a, b) => a + b, 0) || 1;
  const turns = 2.5;
  const minR = radius * 0.08;
  const maxR = radius * 0.88;

  const allPitches = soundingPitches(bloom);
  const midPitch = (Math.min(...allPitches) + Math.max(...allPitches)) / 2;
  const pitchHalfRange = Math.max(12, (Math.max(...allPitches) - Math.min(...allPitches)) / 2);

  function spiralPos(t: number, pitch: number): { x: number; y: number } {
    const theta = (t / totalTime) * turns * Math.PI * 2 - Math.PI / 2;
    const baseR = minR + (t / totalTime) * (maxR - minR);
    const pitchOffset = ((pitch - midPitch) / pitchHalfRange) * radius * 0.10;
    const r = clamp(baseR + pitchOffset, minR, maxR);
    return { x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r };
  }

  ctx.globalCompositeOperation = theme.blendMode;

  // Background spiral path
  const steps = 200;
  ctx.beginPath();
  for (let s = 0; s <= steps; s++) {
    const t = (s / steps) * totalTime;
    const theta = (t / totalTime) * turns * Math.PI * 2 - Math.PI / 2;
    const r = minR + (s / steps) * (maxR - minR);
    const sx = cx + Math.cos(theta) * r;
    const sy = cy + Math.sin(theta) * r;
    if (s === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  }
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 0.5;
  ctx.stroke();

  // Compute note positions
  const positions: Array<{ x: number; y: number }> = [];
  let tAccum = 0;
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const avgPitch = pitches.reduce((a, b) => a + b, 0) / pitches.length;
    positions.push(spiralPos(tAccum, avgPitch));
    tAccum += wrapAt(bloom.timeIntervals, i);
  }

  // Connector lines
  for (let i = 0; i < n - 1; i++) {
    const fa = flashValues[i] ?? 0;
    const fb = flashValues[i + 1] ?? 0;
    ctx.strokeStyle = ink(theme, theme.lineAlpha((fa + fb) * 0.5));
    ctx.lineWidth = 0.5 + (fa + fb) * 0.5 * 2;
    ctx.beginPath();
    ctx.moveTo(positions[i].x, positions[i].y);
    ctx.lineTo(positions[i + 1].x, positions[i + 1].y);
    ctx.stroke();
  }

  // Note circles
  for (let i = 0; i < n; i++) {
    const noteVal = notes[i];
    const pitches = Array.isArray(noteVal) ? (noteVal as number[]) : [noteVal as number];
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    const { x: px, y: py } = positions[i];
    const avgPitch = pitches.reduce((a, b) => a + b, 0) / pitches.length;
    const [h, s, l, a] = theme.noteHsla(pc(avgPitch), vel, flash);
    const r = 3.5 + flash * 6 + (vel / 127) * 4;
    hit(i, px, py, r + 6);

    if (flash > 0.05 && theme.glowScale > 0) {
      const gr = ctx.createRadialGradient(px, py, 0, px, py, r * 2.5 * theme.glowScale);
      gr.addColorStop(0, `hsla(${h},${s}%,${l}%,${flash * 0.45})`);
      gr.addColorStop(1, `hsla(${h},${s}%,${l}%,0)`);
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(px, py, r * 2.5 * theme.glowScale, 0, Math.PI * 2);
      ctx.fill();
    }

    if (theme.strokeOnly) {
      ctx.strokeStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `hsla(${h},${s}%,${l}%,${a})`;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Added notes: same moment on the spiral, displaced by their own pitch
  let tAdded = 0;
  for (let i = 0; i < n; i++) {
    const vel = wrapAt(bloom.velocities, i);
    const flash = flashValues[i] ?? 0;
    bloom.extraMarksAt(i).forEach(({ pitch, at }) => {
      const pos = spiralPos(tAdded + at, pitch);
      drawAddedMark(ctx, pos.x, pos.y, 3 + (vel / 127) * 3, pitch, vel, flash, theme);
    });
    const written = bloom.writtenAt(i);
    if (written !== null) {
      const pos = spiralPos(tAdded, written);
      drawWrittenMark(ctx, pos.x, pos.y, 3 + (vel / 127) * 3, theme);
    }
    tAdded += wrapAt(bloom.timeIntervals, i);
  }

  ctx.globalCompositeOperation = 'source-over';

  if (showNoteLabels) {
    const labels: NoteLabel[] = [];
    let tl = 0;
    for (let i = 0; i < n; i++) {
      const nv = notes[i];
      const ps = Array.isArray(nv) ? (nv as number[]) : [nv as number];
      const avgPitch = ps.reduce((a, b) => a + b, 0) / ps.length;
      const pos = spiralPos(tl, avgPitch);
      ps.forEach(pitch => labels.push({ x: pos.x, y: pos.y, label: pitchName(pitch) }));
      tl += wrapAt(bloom.timeIntervals, i);
    }
    overlayNoteLabels(ctx, labels, { x: cx, y: cy }, theme, 8, 5);
  }
}




// ─── One table: each view's draw function ────────────────────────────────────
// The main view, a garden slot's thumbnail and the save / lift animation all
// draw a bloom through this, so a new view is added in one place.

/** Where a view is drawn: the main picture, a garden slot (a square), or the picture flying to or from a slot */
export type ViewLayout = 'main' | 'slot' | 'fly';

export interface ViewArea { x: number; y: number; w: number; h: number }

/** What a view is drawn with besides the bloom and the theme. A thumbnail gives the layout alone. */
export interface ViewInput {
  layout: ViewLayout;
  /** each event's flash, 0..1 */
  flash?: number[];
  /** the event sounding (-1: none), and how far through its time */
  playhead?: number;
  beadProgress?: number;
  camera?: CameraParams;
  orbitRotation?: number;
  showAxis?: boolean;
  showNoteLabels?: boolean;
  /** orrery, road, weave: the bloom as written, its lists at their own lengths (default: the bloom given) */
  raw?: Bloom;
  /** orrery: the running count of notes (-1 stopped), how far through the note, where each list is from the tick */
  tick?: number;
  progress?: number;
  shift?: Shift;
  /** road: the tiles while it plays (default: the road ahead from the start) */
  roadTiles?: Tile[];
  playing?: boolean;
  /** weave: the cloth so far, its scale, how far the shuttle has carried the newest row (default: the pattern the loop would weave) */
  weave?: { rows: Row[]; px: number; progress: number };
  /** orrery, road, weave: where a node went, for clicks */
  hit?: (i: number, x: number, y: number, r: number) => void;
}

export type ViewDraw = (ctx: CanvasRenderingContext2D, a: ViewArea, bloom: Bloom, theme: Theme, v: ViewInput) => void;

/** A round view's radius: a share of the smaller side, or of a slot's half-width */
function viewRadius(a: ViewArea, v: ViewInput, share: number, slotShare = 1): number {
  return v.layout === 'slot' ? (a.w / 2) * slotShare : Math.min(a.w, a.h) * share;
}

/** Field and deep: a box as wide as the bloom is long (a slot: the whole square) */
function timeBox(a: ViewArea, bloom: Bloom, v: ViewInput): ViewArea {
  if (v.layout === 'slot') return a;
  const aspect = Math.max(0.3, Math.min(20.0, bloom.dur() / 2.0));
  const h = Math.min(a.w, a.h) * 0.50;
  const w = Math.min(h * aspect, a.w * 0.97);
  return { x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h };
}

/** The weave's box within the area */
export function weaveBox(a: ViewArea, layout: ViewLayout): ViewArea {
  if (layout === 'slot') return a;
  const top = layout === 'fly' ? 0.04 : 0.03;
  return { x: a.x + a.w * 0.05, y: a.y + a.h * top, w: a.w * 0.9, h: a.h * (1 - 2 * top) };
}

export const VIEWS: Record<VizMode, ViewDraw> = {
  flower: (ctx, a, b, th, v) =>
    drawRadialAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.45), b, v.flash ?? [], th, v.showNoteLabels ?? false),
  orbit: (ctx, a, b, th, v) =>
    drawOrbitAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.45), b, v.flash ?? [], th, v.orbitRotation ?? 0, v.showNoteLabels ?? false),
  tonal: (ctx, a, b, th, v) =>
    drawTonalAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.44), b, v.flash ?? [], th, v.showNoteLabels ?? false),
  spiral: (ctx, a, b, th, v) =>
    drawSpiralAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.44), b, v.flash ?? [], th, v.showNoteLabels ?? false, v.camera ?? DEFAULT_CAMERA),
  set: (ctx, a, b, th, v) =>
    drawSetAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.44), b, v.flash ?? [], th, v.showNoteLabels ?? false),
  helix: (ctx, a, b, th, v) =>
    drawHelixAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.45), b, v.flash ?? [], th, v.showNoteLabels ?? false),
  field: (ctx, a, b, th, v) => {
    const box = timeBox(a, b, v);
    drawFieldAt(ctx, box.x, box.y, box.w, box.h, b, v.flash ?? [], v.playhead ?? -1, v.beadProgress ?? 0, th, v.showAxis ?? false, v.showNoteLabels ?? false);
  },
  deep: (ctx, a, b, th, v) => {
    const box = timeBox(a, b, v);
    drawDeepAt(ctx, box.x, box.y, box.w, box.h, b, v.flash ?? [], v.playhead ?? -1, v.beadProgress ?? 0, th, v.showAxis ?? false, v.showNoteLabels ?? false, v.camera ?? DEFAULT_CAMERA);
  },
  score: (ctx, a, b, th, v) => {
    if (v.layout === 'main') { drawScoreAt(ctx, a.x, a.y, a.w, a.h, b, v.flash ?? [], th, v.showNoteLabels ?? false); return; }
    // compact: no clefs or brace, the staff fills the box
    const box = v.layout === 'slot' ? a : (() => {
      const h = Math.min(a.w, a.h) * 0.5, w = a.w * 0.9;
      return { x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h };
    })();
    drawScoreAt(ctx, box.x, box.y, box.w, box.h, b, v.flash ?? [], th, false, true);
  },
  orrery: (ctx, a, b, th, v) =>
    drawOrreryAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.45, 0.9), v.raw ?? b, v.flash ?? [], th,
      v.tick ?? -1, v.progress ?? 0, v.showNoteLabels ?? false, v.hit, v.shift),
  road: (ctx, a, b, th, v) => {
    const raw = v.raw ?? b;
    const tiles = v.roadTiles ?? roadAhead(raw, 0, 32).map(t => ({ ...t, at: t.at + 0.4 }));
    drawRoadAt(ctx, a.x + a.w / 2, a.y + a.h / 2, viewRadius(a, v, 0.48), raw, tiles, v.flash ?? [], th, v.playing ?? false, v.hit);
  },
  weave: (ctx, a, b, th, v) => {
    const raw = v.raw ?? b;
    const box = weaveBox(a, v.layout);
    let rows = v.weave?.rows ?? [], px = v.weave?.px ?? 1;
    const progress = v.weave?.progress ?? 1;
    if (!rows.length) {
      // nothing played: the pattern the loop would weave, several cycles or as much of the period as fits
      const [most, least] = v.layout === 'slot' ? [48, 16] : [96, 32];
      rows = weaveRows(raw, 0, Math.min(most, Math.max(least, weavePeriod(raw))));
      px = fitWeave(rows, v.layout === 'slot' ? box.h : box.h - 14);
    }
    drawWeaveAt(ctx, box.x, box.y, box.w, box.h, raw, rows, v.flash ?? [], th, px, progress, v.hit);
  },
};

/** Draw `bloom` in `mode` within `area` */
export function drawView(
  ctx: CanvasRenderingContext2D, mode: VizMode, area: ViewArea, bloom: Bloom, theme: Theme, v: ViewInput,
): void {
  VIEWS[mode](ctx, area, bloom, theme, v);
}

// ─── Main BloomVisualization class ────────────────────────────────────────────

export class BloomVisualization {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bloom: Bloom | null = null;
  // Drawing only when needed (redraw.ts): something changed, something is moving, or it's been a while
  private _dirty = true;
  /** The canvas is on the page with some size (the other voice's isn't, with one voice) */
  private _visible = true;
  private _lastDrawAt = 0;
  /** Counts the frames drawn, so a following view draws whenever its leader has */
  private _drawn = 0;
  private _leaderDrawn = -1;
  /** The list strip's chit widths, measured once for a list as it stands */
  private _stripFit: { key: string; widths: number[]; fits: boolean } | null = null;
  private _mode: VizMode = 'deep';
  private _theme: Theme = THEMES.dark;
  private _showAxis = false;
  private _showNoteLabels = false;
  /** The list shown as a strip of chits along the bottom (its list mode, the lanes off) */
  private _strip: LaneKey | null = null;
  private _showLanes = false;
  private _clean = false;
  private _listMode: LaneMode = null;
  /** Two voices: [focused, other]. The lanes stack, A's always above B's (voiceLaneY); the other voice's are drawn, dimmed, by its following view */
  private _voiceTags: [string, string] | null = null;
  private _lanes = new Lanes();
  /** The bloom as written, for the lanes; the looper's display bloom is wrapped to one pass */
  private _lanesBloom: Bloom | null = null;
  /** Running count of notes played, so each lane's cursor cycles at its own length */
  private _tick = -1;
  /** Where each list is from the tick, for a loop that kept its place through edits (audio/playhead.ts) */
  private _shift: Shift = NO_SHIFT;
  /** The road: what has sounded, each step's tiles with its onset, newest last */
  private _roadPast: { atMs: number; tiles: Tile[] }[] = [];
  /** The weave: every note the session has played, a row each, oldest first (kept whatever the view, so the cloth is whole) */
  private _weave: Row[] = [];

  // Flash / playhead state
  private petalFlash: number[] = [];
  private playheadIndex = -1;
  private _beadActivatedAt = 0;

  // Orbit rotation state (constant autonomous spin)
  private _orbitRotation = 0;

  // 3D camera state (deep and spiral modes)
  private _camera: CameraParams = { azimuth: 0, elevation: 0 };
  // Drift: while notes play, deep and spiral sweep slowly through broad arcs.
  // Its own clock runs only while playing (easing in and out), so the view
  // never jumps; a drag still turns it on top.
  private _drift = loadPref('bloom.drift', '1') === '1';
  private _driftT = 0;
  private _driftSpeed = 0;
  private _lastNoteAt = 0;
  private _lastFrameAt = 0;

  // Performance framing (clean view only): an aspect to fit the picture in,
  // with the outside shaded, and an overall size
  private _frame: FrameAspect = (loadPref('bloom.frame', 'off') as FrameAspect);
  private _size = Number(loadPref('bloom.size', '1')) || 1;
  private _dragActive = false;
  private _dragLastX = 0;
  private _dragLastY = 0;

  // Pinned events: clicked nodes, marked with a ring; where nodes were last drawn
  private _pinned = new Set<number>();
  private _lastHits: NodeHit[] = [];
  /** Called with the event index when a node is clicked */
  onNodeClick: ((i: number) => void) | null = null;
  // Selected events: boxed by a drag, marked with a soft fill
  private _selected = new Set<number>();
  private _box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** Called with the events inside a dragged box (empty when a click lands on no node) */
  onSelect: ((idx: number[]) => void) | null = null;
  // The tuning view (T): the tuning as a pie in place of the current view
  private _tuningView = false;
  private _pieMarks: PieMarks = { a: null, b: null };
  private _pie = { cx: 0, cy: 0, R: 0 };   // where the pie was last drawn, in canvas coordinates
  /** Called with the degree (from the root) when a slice is clicked */
  onTuningClick: ((deg: number, shift: boolean) => void) | null = null;
  /** Called when choosing a view leaves the tuning view */
  onTuningViewClosed: (() => void) | null = null;

  /** Two voices: a view of the other voice, drawn over the leader's at its mode, theme, camera and frame, with no background, overlays or clicks */
  private _leader: BloomVisualization | null = null;

  constructor(canvas: HTMLCanvasElement, leader?: BloomVisualization) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this._leader = leader ?? null;
    this._setupResize();
    this._startLoop();
    if (!leader) this._setupDrag();
    // lettering drawn before its font arrived is drawn again when it does
    if (typeof document !== 'undefined') document.fonts?.addEventListener?.('loadingdone', () => this.invalidate());
  }

  /** Something the view shows has changed: draw it again on the next frame */
  invalidate(): void { this._dirty = true; }

  /** Show nothing (a following view whose voice is gone) */
  clear(): void {
    this.bloom = null;
    this._lanesBloom = null;
    this._roadPast = [];
    this.playheadIndex = -1;
    this._tick = -1;
    this.invalidate();
  }

  /** A following view takes the leader's settings each frame */
  private _follow(l: BloomVisualization): void {
    this._mode = l._mode;
    this._theme = l._theme;
    this._camera = l._camera;
    this._drift = l._drift;
    this._driftT = l._driftT;
    this._frame = l._frame;
    this._size = l._size;
    this._clean = l._clean;
    this._framePreview = l._framePreview;
    this._showLanes = l._showLanes;
    this._showNoteLabels = l._showNoteLabels;
    this._showAxis = l._showAxis;
    this._orbitRotation = l._orbitRotation;
    this._listMode = l._listMode;
    this._voiceTags = l._voiceTags;
    this._tuningView = false;
  }

  // ─── Public API ─────────────────────────────────────────────────────────────

  setPinned(pinned: Set<number>): void {
    this._pinned = new Set(pinned);
    this.invalidate();
  }

  setSelected(sel: Set<number>): void {
    this._selected = new Set(sel);
    this.invalidate();
  }

  /** The event under a point in CSS pixels, or -1: the nearest node within its reach */
  private _nodeAt(x: number, y: number): number {
    let best = -1, bestD = Infinity;
    for (const h of this._lastHits) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= h.r && d < bestD) { best = h.i; bestD = d; }
    }
    return best;
  }

  /** `trace: false` for display-only blooms (the looper's rotated view), so they aren't shown as edits. */
  setBloom(bloom: Bloom, trace = true): void {
    if (trace) { this._lanes.observe(bloom); this._lanesBloom = bloom; }
    if (this._peekHeld !== undefined) { this._peekHeld = bloom; return; }   // a peek is showing: this waits behind it
    this._show(bloom);
  }

  /** The bloom behind a peek (undefined: not peeking) */
  private _peekHeld: Bloom | null | undefined = undefined;

  /**
   * opt-space: show another bloom (a garden slot) in place of the one playing,
   * silently: the loop's notes don't light it, and what the loop shows waits
   * behind it. null puts the playing bloom back.
   */
  peek(bloom: Bloom | null): void {
    if (bloom) {
      if (this._peekHeld === undefined) this._peekHeld = this.bloom;
      this._show(bloom);
    } else if (this._peekHeld !== undefined) {
      const held = this._peekHeld;
      this._peekHeld = undefined;
      if (held) this._show(held);
    }
    this.canvas.classList.toggle('peek', this._peekHeld !== undefined);
  }

  isPeeking(): boolean { return this._peekHeld !== undefined; }

  private _show(bloom: Bloom): void {
    this.bloom = bloom;
    this.petalFlash = new Array(bloom.notes.length).fill(0);
    this.playheadIndex = -1;
    this._beadActivatedAt = 0;
    this.invalidate();
    // _orbitRotation intentionally NOT reset here — it only resets on mode change
  }

  setMode(mode: VizMode): void {
    if (this._tuningView) { this._tuningView = false; this.onTuningViewClosed?.(); }
    if (this._mode !== mode) {
      this._mode = mode;
      this._orbitRotation = 0;
      this._camera = { azimuth: 0, elevation: 0 };
    }
    this.canvas.style.cursor = '';
    this.invalidate();
  }

  setTuningView(on: boolean): void { this._tuningView = on; this.canvas.style.cursor = ''; this.invalidate(); }
  setPieMarks(m: PieMarks): void { this._pieMarks = m; this.invalidate(); }
  private _degreeAt(x: number, y: number): number {
    return this._tuningView && this.bloom ? degreeAt(this.bloom, this._pie.cx, this._pie.cy, this._pie.R, x, y) : -1;
  }

  resetCamera(): void {
    this._camera = { azimuth: 0, elevation: 0 };
    this._driftT = 0;
    this.invalidate();
  }

  setTheme(id: ThemeId): void {
    this._theme = getTheme(id);
    this.invalidate();
  }

  setShowAxis(show: boolean): void { this._showAxis = show; this.invalidate(); }
  setShowNoteLabels(show: boolean): void { this._showNoteLabels = show; this.invalidate(); }
  toggleNoteLabels(): boolean { this._showNoteLabels = !this._showNoteLabels; this.invalidate(); return this._showNoteLabels; }
  /** A list mode: that list as a strip of chits along the bottom (null: none) */
  setListStrip(k: LaneKey | null): void { this._strip = k; this.invalidate(); }
  /** Which list mode is active, so its lane is lit */
  setListMode(m: LaneMode): void { this._listMode = m; this.invalidate(); }
  setVoiceLanes(tags: [string, string] | null): void { this._voiceTags = tags; this.invalidate(); }
  /** Two voices: the loops have just come round together, so the rim flares */
  meet(): void { this._metAt = performance.now(); this.invalidate(); }
  private _metAt = 0;
  /** Bloom lanes: every list, each at its own length with its own cursor, under the view */
  toggleLanes(): boolean { this._showLanes = !this._showLanes; this.invalidate(); return this._showLanes; }
  setLanes(show: boolean): void { this._showLanes = show; this.invalidate(); }
  /** Clean: the picture alone, no strips or overlays (for recording) */
  setClean(on: boolean): void { this._clean = on; this.invalidate(); }
  /** Show the performance frame and size outside clean view too (while the perform menu is open) */
  setFramePreview(on: boolean): void { this._framePreview = on; this.invalidate(); }
  private _framePreview = false;
  /** Frame and size apply in clean view, and as a preview while they're being set */
  private get _framed(): boolean { return this._clean || (this._framePreview && !this._showLanes); }

  setFrame(f: FrameAspect): void { this._frame = f; savePref('bloom.frame', f); this.invalidate(); }
  getFrame(): FrameAspect { return this._frame; }
  /** The frame's size on screen in CSS pixels, for setting up a recording */
  frameSize(): string {
    const dpr = window.devicePixelRatio || 1;
    const r = this._frameRect(this.canvas.width / dpr, this.canvas.height / dpr, true);
    return `${Math.round(r.w)}×${Math.round(r.h)}`;
  }
  /** Overall size of the picture in clean view, ×0.3 to ×2.5 */
  setSize(size: number): number {
    this._size = Math.max(0.3, Math.min(2.5, Math.round(size * 100) / 100));
    savePref('bloom.size', String(this._size));
    this.invalidate();
    return this._size;
  }
  getSize(): number { return this._size; }
  setDrift(on: boolean): void { this._drift = on; savePref('bloom.drift', on ? '1' : '0'); this.invalidate(); }
  getDrift(): boolean { return this._drift; }

  /** The rectangle the picture is drawn in: the frame in clean view, else the whole canvas */
  private _frameRect(W: number, H: number, framed = this._framed): { x: number; y: number; w: number; h: number } {
    const ratio = FRAME_RATIO[this._frame];
    if (!framed || !ratio) return { x: 0, y: 0, w: W, h: H };
    const w = Math.min(W, H * ratio), h = w / ratio;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h };
  }

  getMode(): VizMode { return this._mode; }

  activateNote(index: number, tick = index, shift: Shift = NO_SHIFT): void {
    if (this._peekHeld !== undefined) return;   // the notes are the loop's, not the peeked bloom's
    if (!this.bloom || index < 0 || index >= this.bloom.notes.length) return;
    this._tick = tick;
    this._shift = shift;
    if (this.petalFlash.length !== this.bloom.notes.length)
      this.petalFlash = new Array(this.bloom.notes.length).fill(0);
    this.petalFlash[index] = 1.0;
    this.playheadIndex = index;
    this._beadActivatedAt = performance.now();
    this._lastNoteAt = this._beadActivatedAt;
    if (this._mode === 'road') {
      this._roadPast.push({ atMs: this._beadActivatedAt, tiles: stepTiles(playedView(this._lanesBloom ?? this.bloom, shift), index, tick) });
      if (this._roadPast.length > 64) this._roadPast.shift();
    }
    this._weave.push(weaveRow(this._lanesBloom ?? this.bloom, index, tick, shift));
    if (this._weave.length > 20000) this._weave.shift();
    this.invalidate();

    // orbit: flash driven by petalFlash; rotation is autonomous (no playhead jump)
  }

  /** Save the weave so far as a PNG (the bloom's pattern when nothing has played); false when there is no bloom */
  saveWeave(): boolean {
    const raw = this._lanesBloom ?? this.bloom;
    if (!raw) return false;
    const rows = this._weave.length ? this._weave : weaveRows(raw, 0, Math.min(96, Math.max(32, weavePeriod(raw))));
    const c = weaveImage(raw, rows, this._theme);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `bloom-weave-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`;
    a.click();
    return true;
  }

  deactivateAll(): void {
    this._roadPast = [];
    this.petalFlash = this.petalFlash.map(() => 0);
    this.playheadIndex = -1;
    this._beadActivatedAt = 0;
    this._tick = -1;
    this.invalidate();
  }

  // ─── Resize ─────────────────────────────────────────────────────────────────

  private _setupResize(): void {
    const apply = () => {
      const dpr = window.devicePixelRatio || 1;
      const rect = this.canvas.getBoundingClientRect();
      this._visible = rect.width > 0 && rect.height > 0;
      const [w, h] = backingSize(rect.width || 400, rect.height || 400, dpr);
      if (this.canvas.width !== w) this.canvas.width = w;
      if (this.canvas.height !== h) this.canvas.height = h;
      // setting the size clears the canvas, after this frame's drawing was done: draw again before the browser paints
      this.invalidate();
      if (this._visible) this._paint(performance.now());
    };
    new ResizeObserver(apply).observe(this.canvas);
    onDprChange(apply);   // the window moved to another display: the same size in CSS pixels, another in the device's
    apply();
  }

  // ─── 3D drag navigation ──────────────────────────────────────────────────────

  private _setupDrag(): void {
    const el = this.canvas;

    // A click that didn't drag pins or unpins the node under it; a click on
    // empty space clears the selection. A drag draws a box that selects the
    // nodes inside it, in every view; shift-drag adds them to what's selected. Deep and spiral turn with a two-finger
    // scroll (or a mouse wheel), or an opt-drag.
    let downX = 0, downY = 0, adding = false;
    const local = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top] as const;
    };
    const turns = () => !this._tuningView && (this._mode === 'deep' || this._mode === 'spiral');
    el.addEventListener('mousedown', (e) => {
      downX = e.clientX; downY = e.clientY; adding = e.shiftKey;
      if (!(turns() && e.altKey) && !this._tuningView) {
        const [x, y] = local(e);
        this._box = { x0: x, y0: y, x1: x, y1: y };
        this.invalidate();
      }
    });
    el.addEventListener('click', (e) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;
      if (turns() && e.altKey) return;   // opt-click turns the camera; it doesn't pin
      if (this._tuningView) {
        const d = this._degreeAt(...local(e));
        if (d >= 0) this.onTuningClick?.(d, e.shiftKey);
        return;
      }
      const i = this._nodeAt(...local(e));
      if (i >= 0) this.onNodeClick?.(i);
      else if (this._selected.size && !e.shiftKey) this.onSelect?.([]);
    });
    el.addEventListener('mousemove', (e) => {
      if (this._box) {
        [this._box.x1, this._box.y1] = local(e);
        this.invalidate();
        return;
      }
      if (this._dragActive) return;
      const over = this._tuningView ? this._degreeAt(...local(e)) >= 0 : this._nodeAt(...local(e)) >= 0;
      el.style.cursor = over ? 'pointer' : turns() && e.altKey ? 'grab' : '';
    });
    const endBox = (e: MouseEvent) => {
      const box = this._box;
      if (!box) return;
      this._box = null;
      this.invalidate();
      if (Math.hypot(e.clientX - downX, e.clientY - downY) <= 4) return;   // a click, not a box
      const [xa, xb] = [Math.min(box.x0, box.x1), Math.max(box.x0, box.x1)];
      const [ya, yb] = [Math.min(box.y0, box.y1), Math.max(box.y0, box.y1)];
      const inside = new Set<number>();
      for (const h of this._lastHits) if (h.x >= xa && h.x <= xb && h.y >= ya && h.y <= yb) inside.add(h.i);
      this.onSelect?.(boxSelection(inside, this._selected, adding || e.shiftKey));
    };
    el.addEventListener('mouseup', endBox);
    el.addEventListener('mouseleave', endBox);

    el.addEventListener('mousedown', (e) => {
      if (!turns() || !e.altKey) return;
      this._dragActive = true;
      this._dragLastX = e.clientX;
      this._dragLastY = e.clientY;
      el.style.cursor = 'grabbing';
    });

    el.addEventListener('mousemove', (e) => {
      if (!this._dragActive) return;
      const dx = e.clientX - this._dragLastX;
      const dy = e.clientY - this._dragLastY;
      this._camera.azimuth += dx * 0.008;
      this._camera.elevation = Math.max(
        -Math.PI / 2 + 0.05,
        Math.min(Math.PI / 2 - 0.05, this._camera.elevation + dy * 0.006),
      );
      this._dragLastX = e.clientX;
      this._dragLastY = e.clientY;
      this.invalidate();
    });

    const endDrag = () => {
      if (!this._dragActive) return;
      this._dragActive = false;
      el.style.cursor = '';
    };
    el.addEventListener('mouseup', endDrag);
    el.addEventListener('mouseleave', endDrag);

    // two-finger scroll turns deep and spiral: sideways round, up and down to tilt
    el.addEventListener('wheel', (e) => {
      if (!turns()) return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : 1;   // lines (some mice) → pixels
      this._camera.azimuth -= e.deltaX * unit * 0.004;
      this._camera.elevation = Math.max(
        -Math.PI / 2 + 0.05,
        Math.min(Math.PI / 2 - 0.05, this._camera.elevation - e.deltaY * unit * 0.003),
      );
      this.invalidate();
    }, { passive: false });
  }

  // ─── Animation loop ──────────────────────────────────────────────────────────

  private _startLoop(): void {
    const tick = () => {
      this._frameTick(performance.now());
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Each animation frame: the clocks run on; the picture is drawn only if it needs it (redraw.ts) */
  private _frameTick(now: number): void {
    if (!this._visible) return;   // not on the page (the other voice's view, with one voice)
    if (this._leader) this._follow(this._leader);
    this._runClocks(now);
    const leaderDrew = this._leader !== null && this._leader._drawn !== this._leaderDrawn;   // it follows the leader's camera, frame and view
    if (leaderDrew || needsFrame({ visible: true, dirty: this._dirty, animating: this._moving(now), now, lastDrawAt: this._lastDrawAt })) {
      this._paint(now, false);
    }
  }

  /** Draw now */
  private _paint(now: number, clocks = true): void {
    if (this._leader) { this._follow(this._leader); this._leaderDrawn = this._leader._drawn; }
    if (clocks) this._runClocks(now);
    this._dirty = false;
    this._lastDrawAt = now;
    this._drawn++;
    this._draw(now);
  }

  /** Drift's clock (it runs while notes are sounding, easing to a stop after) and orbit's turning, every frame whether or not one is drawn */
  private _runClocks(now: number): void {
    const dt = this._lastFrameAt ? Math.min(0.1, (now - this._lastFrameAt) / 1000) : 0;
    this._lastFrameAt = now;
    const sounding = now - this._lastNoteAt < 1500;
    this._driftSpeed += ((this._drift && sounding ? 1 : 0) - this._driftSpeed) * Math.min(1, dt * 0.7);
    this._driftT += dt * this._driftSpeed;
    // Orbit: constant autonomous spin (~1 rev / 78s at 60fps); a following view takes its leader's
    if (this._mode === 'orbit' && !this._leader) this._orbitRotation += 0.0008;
  }

  /** Is anything in the picture moving? (redraw.ts viewMoving) */
  private _moving(now: number): boolean {
    const b = this.bloom;
    const playing = this.playheadIndex >= 0 && this._beadActivatedAt > 0;
    let stepMs = 0;
    if (b && playing) {
      // the longest of the times the views give the sounding note: as written, as the flow plays it, as the cloth wove it
      const raw = this._lanesBloom ?? b;
      const last = this._weave.length ? this._weave[this._weave.length - 1].dur : 0;
      const beats = Math.max(
        0.02,
        b.timeIntervals.length ? wrapAt(b.timeIntervals, this.playheadIndex) : 0,
        raw.timeIntervals.length && raw.notes.length ? raw.stepAt(this.playheadIndex % raw.notes.length, Math.max(0, this._tick)) : 0,
        last,
      );
      stepMs = beatsToMs(beats);
    }
    return viewMoving({
      hasBloom: !!b && b.notes.length > 0,
      mode: this._mode,
      tuningView: this._tuningView,
      flashing: this.petalFlash.some(f => f > 0),
      playing,
      msSinceNote: now - (playing ? this._beadActivatedAt : this._lastNoteAt),
      stepMs,
      drift: this._drift,
      driftSpeed: this._driftSpeed,
      tracing: this._showLanes && !this._clean && this._lanes.tracing,
      flare: this._metAt > 0,
    });
  }

  // ─── Main draw dispatcher ────────────────────────────────────────────────────

  private _draw(now: number): void {
    const ghost = this._leader !== null;
    const canvas = this.canvas;
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const canvasW = canvas.width / dpr;
    const fullH = canvas.height / dpr;
    const lanesOn = this._showLanes && !this._clean;
    const theme = this._theme;

    ctx.save();
    ctx.scale(dpr, dpr);

    // the camera, drifted (its clock: _runClocks)
    const camera = this._drift || this._driftT ? driftCamera(this._camera, this._driftT) : this._camera;

    // In clean view (or previewing it): the frame, and the picture's overall size within it
    const frame = this._frameRect(canvasW, fullH);
    const W = frame.w;
    const laneRows = lanesOn ? (this._voiceTags ? 2 : 1) : 0;
    // one voice: as tall as its lanes (a second layer in use adds one); two: room for every lane, so neither jumps
    const laneH = this._voiceTags || !this.bloom ? LANES_HEIGHT : lanesHeight(lanesOf(this._lanesBloom ?? this.bloom, this._listMode).length);
    const H = lanesOn ? Math.max(80, fullH - laneRows * laneH) : frame.h;
    const zoom = this._framed ? this._size : 1;

    const bloom = this.bloom ? inFlow(this.bloom) : null;

    // Decay flash values (0.03/frame ≈ 0.5s at 60fps)
    const n = bloom ? bloom.notes.length : 0;
    if (this.petalFlash.length !== n) this.petalFlash = new Array(n).fill(0);
    for (let i = 0; i < n; i++) this.petalFlash[i] = Math.max(0, this.petalFlash[i] - 0.03);

    // Standard clear + background (a following view lets the leader's show through)
    ctx.clearRect(0, 0, canvasW, fullH);
    if (!ghost) {
      ctx.fillStyle = theme.bg;
      ctx.fillRect(0, 0, canvasW, fullH);
    }

    if (ghost && (!bloom || bloom.notes.length === 0)) { ctx.restore(); return; }
    if (!bloom || bloom.notes.length === 0) {
      this._lastHits = [];
      this._drawEmpty(ctx, frame.x + W / 2, frame.y + H / 2, theme);
      ctx.restore();
      return;
    }

    const cx = W / 2;
    const cy = H / 2;
    const minDim = Math.min(W, H);

    // draw in the frame's coordinates, scaled about its centre
    ctx.save();
    ctx.translate(frame.x, frame.y);
    if (frame.w !== canvasW || frame.h !== fullH) {
      ctx.beginPath();
      ctx.rect(0, 0, frame.w, frame.h);
      ctx.clip();
    }
    ctx.translate(cx, cy);
    ctx.scale(zoom, zoom);
    ctx.translate(-cx, -cy);

    _hits = [];
    if (this._tuningView) {
      // room for the controls either side, unless they're hidden in clean view
      const side = this._clean ? minDim * 0.38 : (W - 600) / 2 * 0.8;
      const R = Math.max(minDim * 0.22, Math.min(H * 0.34, side));
      drawTuningPie(ctx, cx, cy, R, bloom, this.petalFlash, theme, this._pieMarks);
      this._pie = { cx: frame.x + cx, cy: frame.y + cy, R: R * zoom };
    } else switch (this._mode) {
      case 'flower':
        drawRadialAt(ctx, cx, cy, minDim * 0.45, bloom, this.petalFlash, theme, this._showNoteLabels);
        break;

      case 'orbit':
        drawOrbitAt(ctx, cx, cy, minDim * 0.45, bloom, this.petalFlash, theme, this._orbitRotation, this._showNoteLabels);
        break;

      case 'tonal':
        drawTonalAt(ctx, cx, cy, minDim * 0.44, bloom, this.petalFlash, theme, this._showNoteLabels);
        break;

      case 'spiral':
        drawSpiralAt(ctx, cx, cy, minDim * 0.44, bloom, this.petalFlash, theme, this._showNoteLabels, camera);
        break;

      case 'set':
        drawSetAt(ctx, cx, cy, minDim * 0.44, bloom, this.petalFlash, theme, this._showNoteLabels);
        break;

      case 'helix':
        drawHelixAt(ctx, cx, cy, minDim * 0.45, bloom, this.petalFlash, theme, this._showNoteLabels);
        break;

      case 'field': {
        const dur = bloom.dur();
        const aspect = Math.max(0.3, Math.min(20.0, dur / 2.0));
        const unitH = minDim * 0.50;
        const unitW = Math.min(unitH * aspect, W * 0.97);
        let beadProgress = 0;
        if (this.playheadIndex >= 0 && this._beadActivatedAt > 0) {
          const intervalMs = beatsToMs(wrapAt(bloom.timeIntervals, this.playheadIndex));
          beadProgress = Math.min(1, (performance.now() - this._beadActivatedAt) / intervalMs);
        }
        drawFieldAt(ctx, (W - unitW) / 2, (H - unitH) / 2, unitW, unitH,
          bloom, this.petalFlash, this.playheadIndex, beadProgress, theme, this._showAxis, this._showNoteLabels);
        break;
      }

      case 'deep': {
        const dur = bloom.dur();
        const aspect = Math.max(0.3, Math.min(20.0, dur / 2.0));
        const unitH = minDim * 0.50;
        const unitW = Math.min(unitH * aspect, W * 0.97);
        let beadProgress = 0;
        if (this.playheadIndex >= 0 && this._beadActivatedAt > 0) {
          const intervalMs = beatsToMs(wrapAt(bloom.timeIntervals, this.playheadIndex));
          beadProgress = Math.min(1, (performance.now() - this._beadActivatedAt) / intervalMs);
        }
        drawDeepAt(ctx, (W - unitW) / 2, (H - unitH) / 2, unitW, unitH,
          bloom, this.petalFlash, this.playheadIndex, beadProgress, theme, this._showAxis, this._showNoteLabels, camera);
        break;
      }

      case 'score':
        drawScoreAt(ctx, 0, 0, W, H, bloom, this.petalFlash, theme, this._showNoteLabels);
        break;

      case 'orrery': {
        // the lists as written, each at its own length (the looper's display bloom spells them out per cycle)
        const raw = this._lanesBloom ?? this.bloom!;
        const playing = this.playheadIndex >= 0 && this._tick >= 0;
        let progress = 0;
        if (playing && this._beadActivatedAt > 0 && raw.timeIntervals.length) {
          const stepMs = beatsToMs(Math.max(0.02, playedView(raw, this._shift).stepAt(this.playheadIndex, this._tick)));
          progress = Math.min(1, (performance.now() - this._beadActivatedAt) / stepMs);
        }
        drawOrreryAt(ctx, cx, cy, minDim * 0.45, raw, this.petalFlash, theme, playing ? this._tick : -1, progress, this._showNoteLabels, hit, this._shift);
        break;
      }

      case 'road': {
        // what sounded, at its distance behind; what the loop will play, ahead of the note that sounds
        const raw = playedView(this._lanesBloom ?? this.bloom!, this._shift);
        const playing = this.playheadIndex >= 0 && this._tick >= 0 && this._beadActivatedAt > 0;
        let tiles: Tile[];
        if (playing) {
          const now = performance.now(), msPerBeat = beatsToMs(1);
          tiles = this._roadPast.flatMap(e => e.tiles.map(t => ({ ...t, at: t.at + (e.atMs - now) / msPerBeat })));
          const step = raw.timeIntervals.length ? raw.stepAt(this.playheadIndex, this._tick) : 1;
          const nextAt = (this._beadActivatedAt - now) / msPerBeat + step;
          tiles.push(...roadAhead(raw, this._tick + 1, 32).map(t => ({ ...t, at: t.at + nextAt })));
        } else {
          tiles = roadAhead(raw, 0, 32).map(t => ({ ...t, at: t.at + 0.4 }));
        }
        drawRoadAt(ctx, cx, cy, minDim * 0.48, raw, tiles, this.petalFlash, theme, playing, hit);
        break;
      }

      case 'weave': {
        // the cloth so far, newest row at the bottom; nothing played yet, the pattern the loop would weave
        const raw = this._lanesBloom ?? this.bloom!;
        const playing = this.playheadIndex >= 0 && this._tick >= 0 && this._beadActivatedAt > 0;
        const bx = W * 0.05, bw = W * 0.9, by = H * 0.03, bh = H * 0.94;
        // about 60 rows of cloth on screen, whatever the tempo: the median step is a 60th of the height
        const steps = raw.timeIntervals.filter(t => t > 0).sort((p, q) => p - q);
        const median = steps.length ? steps[Math.floor(steps.length / 2)] : 1;
        let rows = this._weave, px = bh / 60 / median, progress = 1;
        if (!rows.length) {
          rows = weaveRows(raw, 0, Math.min(96, Math.max(32, weavePeriod(raw))));   // several cycles, or as much of the period as fits
          px = fitWeave(rows, bh - 14);
        } else if (playing) {
          const last = rows[rows.length - 1];
          progress = Math.min(1, (performance.now() - this._beadActivatedAt) / beatsToMs(Math.max(0.02, last.dur)));
        }
        drawWeaveAt(ctx, bx, by, bw, bh, raw, rows, this.petalFlash, theme, px, progress, hit);
        break;
      }
    }
    this._lastHits = _hits;
    _hits = null;
    if (ghost) {
      ctx.restore();
      if (lanesOn && this._voiceTags) this._drawLanes(ctx, voiceLaneY(this._voiceTags[1], fullH), W, bloom, theme, this._voiceTags[1]);
      ctx.restore();
      return;
    }
    if (!this._tuningView) {
      this._drawSelected(ctx, theme);
      this._drawPins(ctx, theme);
    }
    ctx.restore();
    // hits were found in the frame's coordinates; clicks come in the canvas's
    this._lastHits = this._lastHits.map(h => ({
      i: h.i, x: frame.x + cx + (h.x - cx) * zoom, y: frame.y + cy + (h.y - cy) * zoom, r: h.r * zoom,
    }));
    this._drawBox(ctx, theme);
    if (frame.w !== canvasW || frame.h !== fullH) this._shadeOutside(ctx, frame, canvasW, fullH, theme);

    const met = this._metAt ? 1 - (now - this._metAt) / 900 : 0;
    if (met > 0) {
      ctx.strokeStyle = withAlpha(theme.text, 0.6 * met);
      ctx.lineWidth = 1 + 3 * met;
      ctx.strokeRect(frame.x + 2, frame.y + 2, frame.w - 4, (lanesOn ? H : frame.h) - 4);
      ctx.lineWidth = 1;
    } else this._metAt = 0;

    if (lanesOn) {
      this._drawLanes(ctx, this._voiceTags ? voiceLaneY(this._voiceTags[0], fullH) : fullH - laneH, W, bloom, theme, this._voiceTags?.[0]);
    } else if (this._strip && !this._clean) {
      this._drawListStrip(ctx, W, H, bloom, theme, this._strip);
    }

    ctx.restore();
  }

  /** The lanes at `y`, each list's cursor where this view's loop is */
  private _drawLanes(ctx: CanvasRenderingContext2D, y: number, W: number, bloom: Bloom, theme: Theme, voice?: string): void {
    let progress = 0;
    if (this.playheadIndex >= 0 && this._beadActivatedAt > 0) {
      const intervalMs = beatsToMs(wrapAt(bloom.timeIntervals, this.playheadIndex));
      progress = Math.min(1, (performance.now() - this._beadActivatedAt) / intervalMs);
    }
    this._lanes.draw(ctx, 0, y, W, this._lanesBloom ?? bloom, theme, this._listMode,
      this.playheadIndex >= 0 ? this._tick : -1, progress, voice, this._shift);
  }

  /** A soft disc behind every node of a selected event, and the box being dragged */
  private _drawSelected(ctx: CanvasRenderingContext2D, theme: Theme): void {
    ctx.save();
    if (this._selected.size) {
      ctx.fillStyle = withAlpha(theme.text, 0.16);
      ctx.strokeStyle = withAlpha(theme.text, 0.55);
      ctx.lineWidth = 1;
      for (const h of this._lastHits) {
        if (!this._selected.has(h.i)) continue;
        ctx.beginPath();
        ctx.arc(h.x, h.y, Math.max(9, h.r + 1), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** The selection box being dragged, in canvas coordinates */
  private _drawBox(ctx: CanvasRenderingContext2D, theme: Theme): void {
    ctx.save();
    const b = this._box;
    if (b && Math.hypot(b.x1 - b.x0, b.y1 - b.y0) > 4) {
      ctx.fillStyle = withAlpha(theme.text, 0.06);
      ctx.strokeStyle = withAlpha(theme.text, 0.6);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      const x = Math.min(b.x0, b.x1), y = Math.min(b.y0, b.y1);
      const w = Math.abs(b.x1 - b.x0), hgt = Math.abs(b.y1 - b.y0);
      ctx.fillRect(x, y, w, hgt);
      ctx.strokeRect(x + 0.5, y + 0.5, w, hgt);
    }
    ctx.restore();
  }

  /** Shade what lies outside the performance frame, so the crop is plain to see */
  private _shadeOutside(ctx: CanvasRenderingContext2D, f: { x: number; y: number; w: number; h: number },
    W: number, H: number, theme: Theme): void {
    ctx.save();
    ctx.fillStyle = withAlpha(theme.text, 0.07);
    ctx.fillRect(0, 0, W, f.y);
    ctx.fillRect(0, f.y + f.h, W, H - f.y - f.h);
    ctx.fillRect(0, f.y, f.x, f.h);
    ctx.fillRect(f.x + f.w, f.y, W - f.x - f.w, f.h);
    ctx.strokeStyle = withAlpha(theme.text, 0.25);
    ctx.lineWidth = 1;
    ctx.strokeRect(f.x - 1.5, f.y - 1.5, f.w + 3, f.h + 3);
    ctx.restore();
  }

  /** A dashed ring round every node of a pinned event */
  private _drawPins(ctx: CanvasRenderingContext2D, theme: Theme): void {
    if (this._pinned.size === 0) return;
    ctx.save();
    ctx.strokeStyle = withAlpha(theme.text, 0.8);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2.5, 2.5]);
    for (const h of this._lastHits) {
      if (!this._pinned.has(h.i)) continue;
      ctx.beginPath();
      ctx.arc(h.x, h.y, Math.max(7, h.r - 1), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * A list mode: the list itself as coloured chits along the bottom, equal
   * values one colour (the lanes' colours, lanes.ts chitHuesOf), each with its
   * value when there's room; a rest or an empty step is an outline
   */
  private _drawListStrip(ctx: CanvasRenderingContext2D, W: number, H: number, bloom: Bloom, theme: Theme, k: LaneKey): void {
    const hues = chitHuesOf(bloom, k), labels = chitLabelsOf(bloom, k);
    const n = hues.length;
    if (n === 0) return;

    const gap = 3;
    const s = Math.min(22, Math.max(8, (W * 0.9) / n - gap));
    ctx.font = `${Math.floor(Math.max(s, 12) * 0.55)}px ui-monospace, monospace`;
    // each value's width is measured once for the list as it stands, at this size
    const key = `${k}|${W}|${labels.join('\u0001')}`;
    if (this._stripFit?.key !== key) {
      const widths = labels.map(l => ctx.measureText(l).width);
      const fits = widths.reduce((a, w) => a + Math.max(s, w + 8) + gap, -gap) <= W * 0.9;
      this._stripFit = { key, widths, fits };
    }
    const { widths, fits } = this._stripFit;
    // a chit is as wide as its value needs, when they all still fit; else plain squares
    const ws = widths.map(w => (fits ? Math.max(s, w + 8) : s));
    const totalW = ws.reduce((a, w) => a + w + gap, -gap);
    const y = H - s - 10;

    let x = (W - totalW) / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    hues.forEach((hue, i) => {
      const w = ws[i];
      ctx.beginPath();
      ctx.roundRect(x, y, w, s, 3);
      if (hue >= 0) { ctx.fillStyle = `hsla(${hue},70%,55%,0.9)`; ctx.fill(); }
      else { ctx.strokeStyle = withAlpha(theme.text, 0.35); ctx.lineWidth = 1; ctx.stroke(); }
      if (s >= 12 && (fits || widths[i] <= w - 2)) {
        ctx.fillStyle = hue >= 0 ? 'rgba(0,0,0,0.75)' : withAlpha(theme.text, 0.5);
        ctx.fillText(labels[i], x + w / 2, y + s / 2 + 0.5);
      }
      x += w + gap;
    });

    // a list of its own length phases against the notes
    const notes = bloom.notes.length;
    if (k !== 'notes' && n !== notes && notes > 0) {
      const NAME: Record<LaneKey, string> = { notes: 'notes', time: 'times', vel: 'velocities', chan: 'chans', iv: 'intervals', fig: 'figures', gate: 'lengths', accent: 'accents' };
      ctx.fillStyle = theme.text;
      ctx.font = '10px ui-monospace, monospace';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${n} ${NAME[k]} / ${notes} notes — phasing`, W / 2, y - 4);
    }
  }

  private _drawEmpty(ctx: CanvasRenderingContext2D, cx: number, cy: number, theme: Theme): void {
    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = theme.text;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

}

/** Two voices: where a voice's lanes sit. A's above B's whichever has the focus, so tab moves the focus and nothing else. */
export function voiceLaneY(tag: string, fullH: number): number {
  return fullH - (tag === 'A' ? 2 : 1) * LANES_HEIGHT;
}
