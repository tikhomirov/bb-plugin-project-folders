import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";

export const RECENT_CLOSED_LIMIT = 10;

export type RecentClosedThread = Pick<
  PluginSidebarThread,
  "id" | "isArchived" | "archivedAt" | "updatedAt"
>;

/**
 * Archived chats the user closed most recently, newest first, with duplicate
 * ids removed and capped to the sidebar's recent-closed list.
 */
export function selectRecentClosedThreads<T extends RecentClosedThread>(
  threads: readonly T[],
  limit = RECENT_CLOSED_LIMIT,
): T[] {
  const rows: { thread: T; at: number }[] = [];
  const seen = new Set<string>();
  for (const thread of threads) {
    if (!thread.isArchived && thread.archivedAt == null) continue;
    if (seen.has(thread.id)) continue;
    seen.add(thread.id);
    rows.push({
      thread,
      at: thread.archivedAt ?? thread.updatedAt ?? 0,
    });
  }
  rows.sort((a, b) => b.at - a.at || b.thread.id.localeCompare(a.thread.id));
  return rows.slice(0, Math.max(0, limit)).map((row) => row.thread);
}
