// The round trip between the editor and Bloom, two tabs of the same site: the
// editor sends a stretch of a take to Bloom as a bloom (a new garden slot);
// Bloom sends it back, as it is then, to go in the stretch's place. They talk
// over a BroadcastChannel. Each tab has an id kept for the tab's life (a
// reload keeps it), so a message goes to one tab. What the editor needs to put
// the bloom back (where the stretch was, by its notes) goes with it and comes
// back, so neither side has to remember.

import type { BloomJSON } from '../io/garden-io';

export const CHANNEL = 'bloom-round-trip';

/** Where a stretch was, by its notes, so edits elsewhere since don't lose it */
export interface Anchor {
  /** the take it's of (its recordedAt) */
  take: number;
  voice?: 0 | 1;
  /** the ids of its first and last notes, and how far the stretch reaches before and after them (ms) */
  first: number;
  last: number;
  lead: number;
  tail: number;
  /** the bloom's times as sent: a time not changed keeps its onset exactly */
  times: number[];
  /** the pass it goes back in as */
  pass: number;
  /** in words: pass 956, 12 notes of pass 3 */
  what: string;
}

export type Msg =
  /** a Bloom tab: here (opened, or focused, `at` when) */
  | { kind: 'bloom'; from: string; at: number }
  | { kind: 'bloom-gone'; from: string }
  /** an editor asking which Bloom tabs there are */
  | { kind: 'who'; from: string }
  /** an editor tab, here; and the answer of one already open */
  | { kind: 'editor'; from: string }
  | { kind: 'editor-too'; from: string; to: string }
  /** editor → Bloom: a stretch to work on */
  | { kind: 'open'; from: string; to: string; bloom: BloomJSON; anchor: Anchor }
  /** Bloom → editor: it back, as it is now */
  | { kind: 'back'; from: string; to: string; bloom: BloomJSON; anchor: Anchor }
  /** editor → Bloom: what became of it */
  | { kind: 'took'; from: string; to: string; words: string };

/** This tab's id, the same through a reload */
export function tabId(key: string): string {
  try {
    let id = sessionStorage.getItem(key);
    if (!id) { id = Math.random().toString(36).slice(2, 10); sessionStorage.setItem(key, id); }
    return id;
  } catch { return Math.random().toString(36).slice(2, 10); }
}

/** The channel, or null where there's none (an old browser, a test) */
export function channel(onMsg: (m: Msg) => void): { post: (m: Msg) => void } | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const ch = new BroadcastChannel(CHANNEL);
  ch.onmessage = e => onMsg(e.data as Msg);
  return { post: m => ch.postMessage(m) };
}
