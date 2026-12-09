// Wildcards: an entry of a list that is picked afresh each time the list comes
// round to it. `30-60` picks within its ends, `*` within the range the list's
// fixed values already use. On the pitch list the picks are notes of the
// scale; on the channels, channels; on the accents, ratios.
//
// The lists themselves stay numbers: a wildcard's place holds its anchor (the
// middle of its range), so every verb, view and pattern works on the list as
// before. The wildcards ride beside it, with the list as it was when they were
// last lined up (`basis`). When the list has changed, they are lined up again
// (`realign`): moved with their values when the list was reordered, repeated
// or shortened, moved by the same amount when a value changed in its place.
//
// A pick depends only on the salt, the list and the tick, so whatever reads a
// tick again (the sound, the picture) gets the same value. The salt changes
// each time something starts playing, so every pass and every playing differs.
// What was picked is what went out: a take keeps it as played.
//
// A choice, `(0|40)`, picks one of its values each time round, as a range
// picks within its ends.
//
// The channels take one more kind of entry beside the wildcards, a group,
// `(0 1)`: each note at that place sounds on every channel of it. It rides
// its place the same way, and holds its first channel in the list.

export type WildKey = 'notes' | 'vel' | 'chan' | 'accent';
export const WILD_KEYS: WildKey[] = ['notes', 'vel', 'chan', 'accent'];

/** A range to pick within, or `*`: within what the list's fixed values use; or (channels) a group, sounding on all of them */
export type Wild = { lo: number; hi: number } | '*' | { all: number[] } | { any: number[] };

/** A choice, `(0|40)`: one of these, picked afresh each time round */
export const isChoice = (w: Wild | null | undefined): w is { any: number[] } => !!w && typeof w === 'object' && 'any' in w;

/** A group of channels, `(0 1)`, rather than something picked */
export const isGroup = (w: Wild | null | undefined): w is { all: number[] } => !!w && typeof w === 'object' && 'all' in w;
/** A list's wildcards, one place per value (null: fixed), and the list they were lined up with */
export interface WildList { spec: (Wild | null)[]; basis: string[] }

/** What each list's values may be; accents are ratios, the others whole numbers */
export const WILD_BOUNDS: Record<WildKey, [number, number]> = { notes: [0, 127], vel: [0, 127], chan: [0, 15], accent: [0.05, 4] };
const RATIO: Record<WildKey, boolean> = { notes: false, vel: false, chan: false, accent: true };

const keyOf = (v: unknown) => JSON.stringify(v);
export const basisOf = (list: unknown[]): string[] => list.map(keyOf);
const sameAs = (basis: string[], list: unknown[]) => basis.length === list.length && list.every((v, i) => keyOf(v) === basis[i]);
const clamp = (k: WildKey, x: number) => Math.max(WILD_BOUNDS[k][0], Math.min(WILD_BOUNDS[k][1], x));
const r2 = (x: number) => Math.round(x * 100) / 100;

/** True when a list has no wildcards left */
const empty = (spec: (Wild | null)[]) => spec.every(w => w === null);

/** Wildcards lined up with a list as it is now; null when none are left */
export function realign(k: WildKey, wl: WildList, list: unknown[]): WildList | null {
  if (sameAs(wl.basis, list)) return wl;
  const B = wl.basis, S = wl.spec, C = basisOf(list);
  const spec: (Wild | null)[] = C.map(() => null);
  const count = (xs: string[]) => { const m = new Map<string, number>(); xs.forEach(x => m.set(x, (m.get(x) ?? 0) + 1)); return m; };
  const cb = count(B), cc = count(C);
  const reordered = B.length === C.length && [...cb].every(([v, n]) => cc.get(v) === n);
  if (B.length === C.length && !reordered) {
    // values changed where they stand: a wildcard moves by as much as its anchor did
    C.forEach((c, j) => {
      const w = S[j];
      if (!w) return;
      if (c === B[j] || w === '*') { spec[j] = w; return; }
      const was = Number(B[j]), now = Number(list[j]);
      if (!Number.isFinite(was) || !Number.isFinite(now)) return;
      if (isGroup(w)) { spec[j] = { all: [...new Set(w.all.map(x => clamp(k, Math.round(x + now - was))))] }; return; }
      if (isChoice(w)) {
        spec[j] = { any: w.any.map(x => (RATIO[k] && was > 0 ? r2(clamp(k, x * now / was)) : clamp(k, Math.round(x + now - was)))) };
        return;
      }
      spec[j] = RATIO[k] && was > 0
        ? { lo: r2(clamp(k, w.lo * now / was)), hi: r2(clamp(k, w.hi * now / was)) }
        : { lo: clamp(k, Math.round(w.lo + now - was)), hi: clamp(k, Math.round(w.hi + now - was)) };
    });
  } else {
    // reordered, repeated, shortened, lengthened: each value takes the wildcard of the nearest
    // place that held it (nearest as the two lengths line up)
    const scale = B.length / Math.max(1, C.length);
    const used = new Set<number>();
    C.forEach((c, j) => {
      let best = -1, bestD = Infinity;
      B.forEach((b, i) => {
        if (b !== c || (reordered && used.has(i))) return;
        const d0 = Math.abs(i - j * scale);
        const d = reordered ? Math.min(d0, B.length - d0) : d0;   // a rotation comes round
        if (d < bestD) { best = i; bestD = d; }
      });
      if (best < 0) return;
      if (reordered) used.add(best);
      spec[j] = S[best];
    });
  }
  return empty(spec) ? null : { spec, basis: C };
}

/** Wildcards turned with their list (the loop's view of it, see playhead.ts) */
export function rotateWild(wl: WildList, r: number): WildList {
  const n = wl.spec.length;
  if (!n || !(r % n)) return wl;
  const m = ((r % n) + n) % n;
  return { spec: [...wl.spec.slice(m), ...wl.spec.slice(0, m)], basis: [...wl.basis.slice(m), ...wl.basis.slice(0, m)] };
}

// ─── Picking ──────────────────────────────────────────────────────────────────

let salt = (Math.random() * 2 ** 32) >>> 0;
/** A fresh draw for everything picked from now on: called as playing starts */
export function reseedWild(s = Math.random() * 2 ** 32): void { salt = s >>> 0; }

/** A number in [0, 1) for this list at this tick, the same each time it's asked until the next reseed */
export function chance(k: WildKey, tick: number): number {
  let h = (salt ^ Math.imul(WILD_KEYS.indexOf(k) + 1, 0x9e3779b1) ^ Math.imul(tick | 0, 0x85ebca6b)) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** The range `*` picks within: what the fixed values use, else a default */
const STAR_DEFAULT: Record<WildKey, [number, number]> = { notes: [48, 72], vel: [40, 100], chan: [0, 0], accent: [0.6, 1.5] };

/**
 * What a wildcard gives at a tick. `fixed`: the list's values that aren't
 * wildcards (for `*`; for the pitches, every note of them, chords too).
 * `inScale`: for the pitches, whether a key is in the scale.
 */
export function pickWild(k: WildKey, w: Wild, tick: number, fixed: number[], inScale?: (p: number) => boolean): number {
  if (isGroup(w)) return w.all[0];
  const u = chance(k, tick);
  if (isChoice(w)) return w.any[Math.floor(u * w.any.length)];
  const live = k === 'vel' ? fixed.filter(v => v > 0) : fixed;
  if (k === 'chan' && w === '*') {
    const chans = [...new Set(live)].sort((a, b) => a - b);
    return chans.length ? chans[Math.floor(u * chans.length)] : STAR_DEFAULT.chan[0];
  }
  const [lo, hi] = w === '*'
    ? (live.length ? [Math.min(...live), Math.max(...live)] : STAR_DEFAULT[k])
    : [Math.min(w.lo, w.hi), Math.max(w.lo, w.hi)];
  if (RATIO[k]) return r2(lo * (hi / lo) ** u);   // louder and softer alike
  if (k === 'notes') {
    const keys: number[] = [];
    for (let p = Math.ceil(lo); p <= hi; p++) if (!inScale || inScale(p)) keys.push(p);
    if (!keys.length) return Math.round((lo + hi) / 2);
    return keys[Math.floor(u * keys.length)];
  }
  return Math.round(lo) + Math.floor(u * (Math.round(hi) - Math.round(lo) + 1));
}

// ─── Writing and reading ─────────────────────────────────────────────────────

/** A wildcard as typed: `*`, `30-60` (pitches by name or number: `C4-G4`) */
export function formatWild(w: Wild, fmt: (x: number) => string = String): string {
  return w === '*' ? '*' : isGroup(w) ? `(${w.all.map(fmt).join(' ')})` : isChoice(w) ? `(${w.any.map(fmt).join('|')})` : `${fmt(w.lo)}-${fmt(w.hi)}`;
}

/** A typed token as a wildcard: `*`, or two values joined by `-` (`parse` reads each end, null when it can't); null when it isn't one */
export function parseWild(token: string, parse: (s: string) => number | null): Wild | null {
  if (token === '*') return '*';
  // a choice: (0|40), or 0|40
  const c = token.match(/^\(?([^\s()]*\|[^\s()]*)\)?$/);
  if (c) {
    const any = c[1].split('|').filter(Boolean).map(parse);
    return any.length >= 2 && any.every(x => x !== null) ? { any: any as number[] } : null;
  }
  // a range in brackets is the range: (30-60), <30-60>
  const r = token.match(/^[(<]([^\s()<>]+)[)>]$/);
  if (r && r[1].includes('-', 1)) { const w = parseWild(r[1], parse); if (w && !isGroup(w)) return w; }
  const g = token.match(/^\((.*)\)$/);
  if (g) {
    const all = g[1].split(/[\s,]+/).filter(Boolean).map(parse);
    return all.length && all.every(x => x !== null) ? { all: [...new Set(all as number[])] } : null;
  }
  for (let i = 1; i < token.length - 1; i++) {
    if (token[i] !== '-') continue;
    const lo = parse(token.slice(0, i)), hi = parse(token.slice(i + 1));
    if (lo !== null && hi !== null) return lo <= hi ? { lo, hi } : { lo: hi, hi: lo };
  }
  return null;
}

/** Where a wildcard sits in its list: the middle of its range; `*` the middle of what the fixed values use */
export function anchorOf(k: WildKey, w: Wild, fixed: number[]): number {
  if (isGroup(w)) return w.all[0];
  if (isChoice(w)) return w.any[0];
  const live = k === 'vel' ? fixed.filter(v => v > 0) : fixed;
  const [lo, hi] = w === '*' ? (live.length ? [Math.min(...live), Math.max(...live)] : STAR_DEFAULT[k]) : [(w as { lo: number }).lo, (w as { hi: number }).hi];
  return RATIO[k] ? r2(Math.sqrt(lo * hi)) : Math.round((lo + hi) / 2);
}

/** A list's values as text, each wildcard written as typed */
export function wildText<T>(list: T[], spec: (Wild | null)[] | null, fmt: (v: T) => string, fmtEnd: (x: number) => string = String, sep = ' '): string {
  return list.map((v, i) => { const w = spec?.[i]; return w ? formatWild(w, fmtEnd) : fmt(v); }).join(sep);
}

/**
 * A typed list that may hold wildcards (core/wild.ts): `*`, or two ends joined
 * by `-`. Each other token is read by `one` (a value, or what's wrong); each
 * wildcard's place gets its anchor. The values and the wildcards, or what's wrong.
 */
export function readWild<T>(k: WildKey, tokens: string[], one: (t: string) => T | string, end: (t: string) => number | null):
  { values: (T | number)[]; spec: (Wild | null)[] } | string {
  if (!tokens.length) return 'type at least one value';
  const spec = tokens.map(t => parseWild(t, end));
  const bad = tokens.find((t, i) => /^\(/.test(t) && (!spec[i] || (isGroup(spec[i]) && k !== 'chan')));
  if (bad !== undefined) return k === 'chan' ? `"${bad}" isn't a group of channels: (0 1)` : `a group, ${bad}, is for the channels`;
  const got: (T | null)[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (spec[i]) { got.push(null); continue; }
    const v = one(tokens[i]);
    if (typeof v === 'string') return v;
    got.push(v);
  }
  const fixed = got.flatMap(v => (v === null ? [] : Array.isArray(v) ? v.flat(Infinity) as number[] : [v as unknown as number]));
  return { values: got.map((v, i) => (spec[i] ? anchorOf(k, spec[i]!, fixed) : v!)), spec };
}

/** Words of a typed list, a group in parentheses one word: `0 (0 1) 3` */
export const groupWords = (t: string): string[] => t.match(/\([^)]*\)|[^\s()]+/g) ?? [];
