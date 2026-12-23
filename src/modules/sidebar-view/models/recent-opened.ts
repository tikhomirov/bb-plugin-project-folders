import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";

export const RECENT_OPENED_LIMIT = 10;

export type RecentOpenedThread = Pick<
  PluginSidebarThread,
  "id" | "isArchived" | "lastReadAt"
> & {
  isHidden?: boolean;
};

/**
 * Active chats the user opened most recently, newest first, excluding the
 * currently open chat, hidden chats and chats that were never opened.
 */
export function selectRecentOpenedThreads<T extends RecentOpenedThread>(
  threads: readonly T[],
  params: { activeThreadId?: string | null; limit?: number } = {},
): T[] {
  const limit = params.limit ?? RECENT_OPENED_LIMIT;
  if (limit <= 0) return [];
  const rows: { thread: T; at: number }[] = [];
  const seen = new Set<string>();
  for (const thread of threads) {
    if (thread.isArchived || thread.isHidden === true) continue;
    if (thread.id === params.activeThreadId) continue;
    const at = thread.lastReadAt;
    if (at == null || !Number.isFinite(at) || at <= 0) continue;
    if (seen.has(thread.id)) continue;
    seen.add(thread.id);
    rows.push({ thread, at });
  }
  rows.sort((a, b) => b.at - a.at || a.thread.id.localeCompare(b.thread.id));
  return rows.slice(0, limit).map((row) => row.thread);
}
