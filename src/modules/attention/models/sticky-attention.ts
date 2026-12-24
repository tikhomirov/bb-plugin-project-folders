import {
  attentionThreads,
  type AttentionKind,
  type AttentionThreadInput,
} from "./attention";

/** How many notification rows the sidebar menu keeps on screen. */
export const ATTENTION_MENU_LIMIT = 10;

export interface StickyAttentionEntry {
  id: string;
  /** Kind seen the last time the chat needed attention (kept for grey rows). */
  kind: AttentionKind;
  /** latestAttentionAt (or updatedAt) when the entry was last refreshed. */
  at: number;
}

const STORAGE_KEY = "attention-sticky:v1";

export function attentionStorageKey(prefix: string): string {
  return `${prefix}:${STORAGE_KEY}`;
}

export function loadStickyAttention(key: string): StickyAttentionEntry[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item) => {
      if (typeof item !== "object" || item === null) return [];
      const entry = item as Partial<StickyAttentionEntry>;
      if (
        typeof entry.id !== "string" ||
        (entry.kind !== "ask" && entry.kind !== "error" && entry.kind !== "done")
      ) {
        return [];
      }
      return [{ id: entry.id, kind: entry.kind, at: Number(entry.at) || 0 }];
    });
  } catch {
    return [];
  }
}

export function saveStickyAttention(
  key: string,
  entries: readonly StickyAttentionEntry[],
): void {
  try {
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    // Storage failure only loses the grey history between restarts.
  }
}

const ORDER: Record<AttentionKind, number> = { ask: 0, error: 1, done: 2 };

/**
 * Merges the live attention list into the saved one. Live notifications lead,
 * ordered ask → error → done and newest first; already-read rows keep their
 * spot (newest first) until newer notifications push them past the cap, so
 * the menu always shows the last `limit` chats that demanded attention.
 */
export function mergeStickyAttention(
  previous: readonly StickyAttentionEntry[],
  live: readonly AttentionThreadInput[],
  limit: number = ATTENTION_MENU_LIMIT,
): StickyAttentionEntry[] {
  if (limit <= 0) return [];
  const current = attentionThreads(live);
  const liveIds = new Set(current.map(({ thread }) => thread.id));
  const map = new Map(previous.map((entry) => [entry.id, entry]));
  for (const { thread, kind } of current) {
    map.set(thread.id, {
      id: thread.id,
      kind,
      at: thread.latestAttentionAt || thread.updatedAt || 0,
    });
  }
  return [...map.values()]
    .sort((a, b) => {
      const aLive = liveIds.has(a.id) ? 0 : 1;
      const bLive = liveIds.has(b.id) ? 0 : 1;
      return (
        aLive - bLive ||
        ORDER[a.kind] - ORDER[b.kind] ||
        b.at - a.at ||
        a.id.localeCompare(b.id)
      );
    })
    .slice(0, limit);
}