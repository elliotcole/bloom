// A take recorded in parts: pause, play what you like, resume on the first
// note, and the parts join as one take, the time between left out.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Bloom } from '../../core/Bloom';
import { armTake, initTakes, lastTake, pauseTake, resumeTake, stopPlaying, stopTake, takeElapsed, takePhase } from '../take';
import type { TakeEvent, TakeHost } from '../take';
import { noteOn, noteOff } from '../midi';
import type { MidiOutput } from '../midi';
import { setBpm, startLooper, stopAll } from '../scheduler';

interface Sent { m: number[]; at: number }
function output(): MidiOutput & { sent: Sent[] } {
  const sent: Sent[] = [];
  return { name: 'test', sent, send(m, at) { sent.push({ m: [...m], at: at ?? performance.now() }); } };
}

function setUp() {
  const out = output(), b = new Bloom([60, 62, 64, 65]);
  b.timeIntervals = [0.5]; b.velocities = [90]; b.chans = [0];
  const host: TakeHost = {
    shown: () => ({ bloom: b, trace: true }), session: () => ({ bloom: b, garden: { cursor: 0, slots: [] } as never }),
    silence: () => stopAll(), out: () => out, show() {}, garden() {}, light() {}, dark() {}, animate() {}, changed() {},
  };
  initTakes(host);
  return { out, b };
}

const notes = (events: TakeEvent[]) => events.filter(e => e[1] === 'm' && (e[2][0] & 0xf0) === 0x90 && e[2][2] > 0)
  .map(e => [Math.round(e[0] + (e as [number, 'm', number[], number])[3]), (e as [number, 'm', number[], number])[2][1]]);

beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('document', { hidden: false }); setBpm(120); });
afterEach(() => { stopTake(); vi.advanceTimersByTime(11_000); stopPlaying(); stopAll(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('pausing a take', () => {
  it('the parts join where it paused: the time between is left out, and nothing played meanwhile is kept', () => {
    const { out } = setUp();
    armTake();
    noteOn(out, 0, 60, 80); vi.advanceTimersByTime(1000); noteOff(out, 0, 60);
    vi.advanceTimersByTime(500);
    pauseTake();
    expect(takePhase()).toBe('paused');
    expect(takeElapsed()).toBe(1500);
    noteOn(out, 0, 70, 80); noteOff(out, 0, 70);   // auditioning: not in the take
    vi.advanceTimersByTime(30_000);
    expect(takeElapsed()).toBe(1500);
    resumeTake();
    expect(takePhase()).toBe('resuming');
    vi.advanceTimersByTime(5000);
    noteOn(out, 0, 62, 80);   // the take goes on here, at 1.5 s
    expect(takePhase()).toBe('recording');
    vi.advanceTimersByTime(1000); noteOff(out, 0, 62);
    stopTake();
    vi.advanceTimersByTime(11_000);
    expect(notes(lastTake()!.events)).toEqual([[0, 60], [1500, 62]]);
  });

  it('resume again before a note: stays paused', () => {
    const { out } = setUp();
    armTake();
    noteOn(out, 0, 60, 80);
    pauseTake();
    resumeTake(); resumeTake();
    expect(takePhase()).toBe('paused');
    noteOn(out, 0, 61, 80);
    expect(takePhase()).toBe('paused');
  });

  it('a note sounding at the pause sounds on in the take until it goes on, and is let go just before', () => {
    const { out } = setUp();
    armTake();
    noteOn(out, 0, 60, 80);
    vi.advanceTimersByTime(800);
    pauseTake();
    resumeTake();
    vi.advanceTimersByTime(2000);
    noteOn(out, 0, 60, 80);   // the same note, struck again as it goes on
    stopTake();
    vi.advanceTimersByTime(11_000);
    const ms = lastTake()!.events.filter((e): e is [number, 'm', number[], number] => e[1] === 'm' && e[2][1] === 60).map(e => [e[0], e[2][0] & 0xf0]);
    expect(ms).toEqual([[0, 0x90], [799.9, 0x80], [800, 0x90], [10_800, 0x80]]);
  });

  it("a loop's notes handed over to sound after the pause aren't in the take, and are let go as they start", () => {
    const { out, b } = setUp();
    armTake();
    startLooper(b, out);
    vi.advanceTimersByTime(680);   // notes at 0, 250, 500; the one for 750 is with the output
    pauseTake();
    expect(out.sent.some(s => (s.m[0] & 0xf0) === 0x80 && s.m[1] === 65)).toBe(true);
    stopTake();   // it ends where it paused
    expect(takePhase()).toBe('idle');
    expect(notes(lastTake()!.events).map(n => n[1])).toEqual([60, 62, 64]);
  });

  it('the view and tuning at the join are set down there, so a replay from part way in shows the second part', () => {
    const { out, b } = setUp();
    armTake();
    noteOn(out, 0, 60, 80);
    vi.advanceTimersByTime(1000);
    pauseTake();
    b.notes = [72, 74];
    resumeTake();
    noteOn(out, 0, 72, 80);
    stopTake();
    vi.advanceTimersByTime(11_000);
    const t = lastTake()!;
    const shownAt = t.events.filter(e => e[1] === 'b').map(e => [e[0], t.blooms[e[2] as number].notes]);
    expect(shownAt).toEqual([[0, [60, 62, 64, 65]], [1000, [72, 74]]]);
  });
});
