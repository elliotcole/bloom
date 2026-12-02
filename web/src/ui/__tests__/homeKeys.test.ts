// The home-key table against itself and against the docs: no two keys claim
// the same press, and every key is in the GUIDE and the ? overlay.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HOME_KEYS, isModifierKey, isViewKey, keyNames, matches, pressName, viewKeyNames } from '../homeKeys';
import type { HomeKey } from '../homeKeys';

const here = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

/** Every press a key answers to, as a fake event */
function presses(k: HomeKey): KeyboardEvent[] {
  const codes = k.code === undefined ? [undefined] : Array.isArray(k.code) ? k.code : [k.code];
  const keys = k.key === undefined ? [undefined] : Array.isArray(k.key) ? k.key : [k.key];
  const shifts = k.shift === undefined ? [false, true] : [k.shift];
  const out: KeyboardEvent[] = [];
  for (const code of codes) for (const key of keys) for (const shiftKey of shifts) {
    out.push({ code: code ?? `Key${(key ?? 'x').toUpperCase()}`, key: key ?? code, altKey: !!k.alt, shiftKey, getModifierState: () => false } as unknown as KeyboardEvent);
  }
  return out;
}

describe('home keys', () => {
  it('every key has a label and a press', () => {
    for (const k of HOME_KEYS) {
      expect(k.label.length).toBeGreaterThan(0);
      expect(k.key !== undefined || k.code !== undefined).toBe(true);
    }
  });

  it('no two keys answer the same press', () => {
    for (const k of HOME_KEYS) {
      for (const e of presses(k)) {
        const hits = HOME_KEYS.filter(o => matches(o, e, e.key));
        expect(hits.map(h => h.label), `${keyNames(k).join(' ')} (${e.code}, shift ${e.shiftKey})`).toEqual([k.label]);
      }
    }
  });

  it('the GUIDE names every key', () => {
    const guide = here('../../../GUIDE.md');
    const missing = HOME_KEYS.flatMap(keyNames).filter(name => {
      // opt-↓ is written opt-`↓`, shift-space shift-`space`, opt-1 … 9 opt-`1`…`9`, a bare key in backticks (or double backticks)
      const m = name.match(/^(opt-|shift-|opt \+ )?(.+)$/)!;
      const keyPart = m[2].replace(/^(\d) … (\d)$/, '`$1`…`$2`');
      const forms = [`${m[1] ?? ''}\`${m[2]}\``, `${m[1] ?? ''}${keyPart}`, `\`\` ${m[2]} \`\``];
      return !forms.some(f => guide.includes(f));
    });
    expect(missing).toEqual([]);
  });

  it('the ? overlay names every key', () => {
    const unescape = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const bodies = [...here('../../../index.html').matchAll(/<b>([^<]*)<\/b>/g)].map(m => unescape(m[1]).toLowerCase());
    const missing = HOME_KEYS.flatMap(keyNames).filter(name => {
      const n = name.toLowerCase();
      const bare = n.replace(/^(opt-|shift-)/, '');
      return !bodies.some(b => b === n || b.split(/[\s/]+/).includes(bare) || b.includes(n.replace('-', ' ')));
    });
    expect(missing).toEqual([]);
  });
});

const press = (code: string, key: string, mods: { alt?: boolean; shift?: boolean } = {}) =>
  ({ code, key, altKey: !!mods.alt, shiftKey: !!mods.shift, getModifierState: () => false }) as unknown as KeyboardEvent;

describe('view keys (free while a take plays back)', () => {
  it('the views, clean view, the display toggles, help and esc', () => {
    for (const e of [
      press('Digit0', 'º', { alt: true }), press('Digit4', '¢', { alt: true }), press('KeyO', 'ø', { alt: true }),
      press('KeyV', '√', { alt: true }), press('KeyC', 'ç', { alt: true }),
      press('Backslash', '\\'), press('Backslash', '|', { shift: true }), press('Backslash', '«', { alt: true }),
      press('Slash', '?', { shift: true }), press('Escape', 'Escape'),
    ]) expect(isViewKey(e), pressName(e)).toBe(true);
  });

  it('nothing that changes the music or the selection', () => {
    for (const e of [
      press('KeyS', 's'), press('Space', ' '), press('ArrowUp', 'ArrowUp'), press('KeyE', '´', { alt: true }),
      press('Escape', 'Escape', { shift: true }), press('KeyP', 'p'), press('KeyQ', 'œ', { alt: true }),
    ]) expect(isViewKey(e), pressName(e)).toBe(false);
  });

  it('are named for the status line', () => {
    expect(viewKeyNames()).toEqual(['opt-1 … 9', 'opt-0', 'opt-o', 'opt-v', 'opt-c', '|', 'opt-\\', '\\', '?', 'esc']);
  });
});

describe('pressName (demo mode)', () => {
  it.each([
    [press('KeyS', 's'), 's'],
    [press('KeyS', 'S', { shift: true }), 'S'],
    [press('Space', ' '), 'space'],
    [press('Space', ' ', { shift: true }), 'shift-space'],
    [press('ArrowDown', 'ArrowDown', { alt: true }), 'opt-↓'],
    [press('ArrowUp', 'ArrowUp', { shift: true }), 'shift-↑'],
    [press('Enter', 'Enter'), '↵'],
    [press('Backspace', 'Backspace'), 'del'],
    [press('Escape', 'Escape'), 'esc'],
    [press('Tab', 'Tab', { alt: true }), 'opt-tab'],
    [press('KeyT', '†', { alt: true }), 'opt-t'],
    [press('KeyV', '◊', { alt: true, shift: true }), 'opt-V'],
    [press('Digit3', '£', { alt: true }), 'opt-3'],
    [press('Comma', '≤', { alt: true }), 'opt-,'],
    [press('Comma', '<', { shift: true }), '<'],
    [press('Slash', '?', { shift: true }), '?'],
    [press('Backslash', '»', { alt: true, shift: true }), 'opt-|'],
    [press('Backslash', '«', { alt: true }), 'opt-\\'],
  ])('%#', (e, name) => expect(pressName(e)).toBe(name));

  it('a modifier alone is no key', () => {
    expect(isModifierKey(press('ShiftLeft', 'Shift'))).toBe(true);
    expect(isModifierKey(press('CapsLock', 'CapsLock'))).toBe(true);
    expect(isModifierKey(press('KeyS', 's'))).toBe(false);
  });
});

describe('↑ lifts', () => {
  it('tells the garden mark which slot the bloom came from, so it is marked there even when the holds bend it', async () => {
    const { Bloom } = await import('../../core/Bloom');
    const { Garden } = await import('../../garden');
    const g = new Garden();
    const a = new Bloom([60, 64, 67]), b = new Bloom([62, 65, 69]);
    g.save(a); g.slots.push(null); g.cursor = 1; g.save(b);
    const live = new Bloom([60, 64, 67]);
    let from: unknown = null;
    const ctx = {
      e: press('ArrowUp', 'ArrowUp'), ch: 'ArrowUp', shift: false, alt: false, b: live, g, state: {},
      status: () => {}, refresh: () => {}, clearPins: () => {}, clearSelection: () => {},
      cameFrom: (s: unknown) => { from = s; },
    };
    const lift = HOME_KEYS.find(k => matches(k, ctx.e, 'ArrowUp'))!;
    lift.act(ctx as never);
    expect(from).toBe(g.slots[1]);
    expect(live.notes).toEqual([62, 65, 69]);
  });
});

describe('↵ in the garden', () => {
  it('makes an empty slot just after this one and goes there; on an empty slot it stays', async () => {
    const { Bloom } = await import('../../core/Bloom');
    const { Garden } = await import('../../garden');
    const g = new Garden();
    const a = new Bloom([60]), b = new Bloom([62]);
    g.save(a); g.slots.push(b.snapshot());
    const enter = HOME_KEYS.find(k => matches(k, press('Enter', 'Enter'), 'Enter'))!;
    const ctx = { g, state: {}, status: () => {}, refresh: () => {} };
    enter.act(ctx as never);
    expect(g.cursor).toBe(1);
    expect(g.slots.map(s => s?.notes[0] ?? null)).toEqual([60, null, 62]);
    enter.act(ctx as never);   // a stray second ↵
    expect(g.cursor).toBe(1);
    expect(g.slots.length).toBe(3);
  });
});
