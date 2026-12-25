import type { ExperimentalBadge } from "@get-bb/plugin-sdk/app";
import {
  displayProjectOf,
  placeOf,
  type ChatThread,
} from "../../../../chat-list";

export type AttentionKind = "ask" | "error" | "done";

export interface AttentionThreadInput extends ChatThread {
  parentThreadId: string | null;
  isHidden?: boolean;
  isArchived: boolean;
  isUnread: boolean;
  hasPendingInteraction: boolean;
  indicator: string;
  latestAttentionAt: number;
}

const ORDER: Record<AttentionKind, number> = {
  ask: 0,
  error: 1,
  done: 2,
};

/** How many rows the attention menu keeps on screen in total. */
export const ATTENTION_MENU_LIMIT = 10;

/**
 * Classifies whether a root thread currently needs the user's attention.
 * Sub-threads report to their parent, so only visible non-archived root chats
 * appear in the attention panel and badge count.
 */
export function attentionKind(
  thread: AttentionThreadInput,
): AttentionKind | null {
  if (thread.parentThreadId !== null || thread.isHidden || thread.isArchived) {
    return null;
  }
  if (
    thread.hasPendingInteraction ||
    thread.indicator === "waiting-for-input"
  ) {
    return "ask";
  }
  if (
    thread.indicator === "unread-error" ||
    thread.indicator === "queued-failed"
  ) {
    return "error";
  }
  if (thread.isUnread) {
    return "done";
  }
  return null;
}

/**
 * Threads needing attention ordered by urgency:
 * waiting for answer -> error -> finished unread; newest first in each group.
 */
export function attentionThreads<T extends AttentionThreadInput>(
  threads: readonly T[],
): { thread: T; kind: AttentionKind }[] {
  return threads
    .flatMap((thread) => {
      const kind = attentionKind(thread);
      return kind ? [{ thread, kind }] : [];
    })
    .sort(
      (a, b) =>
        ORDER[a.kind] - ORDER[b.kind] ||
        (b.thread.latestAttentionAt || 0) - (a.thread.latestAttentionAt || 0) ||
        a.thread.id.localeCompare(b.thread.id),
    );
}

export interface AttentionMenuItem<T> {
  thread: T;
  /** null for a recent-only row: read within the window, not demanding attention. */
  kind: AttentionKind | null;
  /** latestAttentionAt for live rows, lastReadAt for recent rows. */
  at: number;
}

/**
 * Builds the attention menu list with one exhaustive principle: chats
 * demanding attention right now lead (ask → error → done, newest first),
 * then visible root chats opened within `recentWindowMs` (grey rows, newest
 * first) fill the list up to `limit` rows. `recentWindowMs <= 0` hides the
 * recent rows. A chat is never listed twice.
 */
export function attentionMenuItems<T extends AttentionThreadInput>(
  threads: readonly T[],
  params: {
    recentWindowMs: number;
    limit?: number;
    now?: number;
  },
): AttentionMenuItem<T>[] {
  const {
    recentWindowMs,
    limit = ATTENTION_MENU_LIMIT,
    now = Date.now(),
  } = params;
  const live = attentionThreads(threads);
  const items: AttentionMenuItem<T>[] = live.map(({ thread, kind }) => ({
    thread,
    kind,
    at: thread.latestAttentionAt || thread.updatedAt || 0,
  }));
  if (recentWindowMs <= 0) return items;
  const liveIds = new Set(live.map(({ thread }) => thread.id));
  const recent = threads
    .filter((thread) => {
      if (liveIds.has(thread.id)) return false;
      if (
        thread.parentThreadId !== null ||
        thread.isHidden ||
        thread.isArchived
      ) {
        return false;
      }
      const opened = thread.lastReadAt ?? 0;
      return opened > 0 && now - opened <= recentWindowMs;
    })
    .sort(
      (a, b) =>
        (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, Math.max(0, limit - items.length))
    .map((thread) => ({ thread, kind: null, at: thread.lastReadAt ?? 0 }));
  return [...items, ...recent];
}

/**
 * Unread visible non-archived chats (including sub-threads) cleared by
 * «Mark all read».
 */
export function unreadThreadsToClear<T extends AttentionThreadInput>(
  threads: readonly T[],
): T[] {
  return threads.filter(
    (thread) => thread.isUnread && !thread.isHidden && !thread.isArchived,
  );
}

/**
 * Builds BB's native navigation badge value for `experimental_useBadge`.
 * Returns `null` when nothing needs attention (BB rejects count <= 0).
 */
export function attentionBadge(
  threads: readonly AttentionThreadInput[],
  formatLabel: (count: number) => string,
): ExperimentalBadge | null {
  const items = attentionThreads(threads);
  if (items.length === 0) return null;
  const hasError = items.some((item) => item.kind === "error");
  const hasAsk = items.some((item) => item.kind === "ask");
  const tone = hasError ? "critical" : hasAsk ? "warning" : "neutral";
  const label = formatLabel(items.length).trim() || String(items.length);
  return {
    count: items.length,
    tone,
    label,
  };
}

/** Formats a relative timestamp in any of the plugin's 11 languages. */
export function formatRelativeTime(
  timestamp: number | undefined,
  locale: string,
  now = Date.now(),
): string {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return "";
  const diffSeconds = Math.round((timestamp - now) / 1000);
  const absSeconds = Math.abs(diffSeconds);
  try {
    const rtf = new Intl.RelativeTimeFormat(locale || "en", {
      numeric: "auto",
      style: "short",
    });
    if (absSeconds < 45) return rtf.format(0, "second");
    if (absSeconds < 3600) return rtf.format(Math.round(diffSeconds / 60), "minute");
    if (absSeconds < 86_400) return rtf.format(Math.round(diffSeconds / 3600), "hour");
    if (absSeconds < 604_800) return rtf.format(Math.round(diffSeconds / 86_400), "day");
    if (absSeconds < 2_592_000) return rtf.format(Math.round(diffSeconds / 604_800), "week");
    if (absSeconds < 31_536_000) return rtf.format(Math.round(diffSeconds / 2_592_000), "month");
    return rtf.format(Math.round(diffSeconds / 31_536_000), "year");
  } catch {
    return "";
  }
}

export interface LocationFolderRef {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
}

/** Resolves «Project / Section» subtitle context for an attention thread. */
export function threadLocationLabel(
  thread: Pick<
    ChatThread,
    "id" | "projectId" | "environment" | "experimental_workEnvironmentIds"
  >,
  params: {
    projects: ReadonlyMap<string, string>;
    folders: readonly LocationFolderRef[];
    bindings: Record<string, string>;
    places?: Record<string, string>;
  },
): string {
  const { projects, folders, bindings, places } = params;
  const projectId = displayProjectOf(thread, folders, bindings, places);
  const projectName = projectId ? projects.get(projectId) : undefined;
  const placedId = placeOf(thread, bindings, places);
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const chain: string[] = [];
  const visited = new Set<string>();
  let current = placedId;
  while (current && !visited.has(current)) {
    visited.add(current);
    const entry = folderById.get(current);
    if (!entry) break;
    chain.unshift(entry.name);
    current = entry.parentId;
  }
  const sectionLabel =
    chain.length > 2 ? chain.slice(chain.length - 2).join(" / ") : chain.join(" / ");
  return [projectName, sectionLabel].filter(Boolean).join(" / ");
}

export type AttentionTone = "critical" | "warning" | "neutral";

export interface AttentionSummary {
  count: number;
  tone: AttentionTone;
}

export function summarizeAttention(
  threads: readonly AttentionThreadInput[],
): AttentionSummary {
  const items = attentionThreads(threads);
  if (items.length === 0) return { count: 0, tone: "neutral" };
  const hasError = items.some((item) => item.kind === "error");
  const hasAsk = items.some((item) => item.kind === "ask");
  return {
    count: items.length,
    tone: hasError ? "critical" : hasAsk ? "warning" : "neutral",
  };
}

// Footer icons render outside plugin thread slots, so the lightweight overlay
// publishes the live count and urgency tone here for the bell icon to read.
let currentSummary: AttentionSummary = { count: 0, tone: "neutral" };
const summaryListeners = new Set<() => void>();

export function setAttentionSummary(next: AttentionSummary): void {
  if (
    next.count === currentSummary.count &&
    next.tone === currentSummary.tone
  ) {
    return;
  }
  currentSummary = next;
  for (const listener of summaryListeners) listener();
}

export function getAttentionSummary(): AttentionSummary {
  return currentSummary;
}

export function subscribeAttentionSummary(listener: () => void): () => void {
  summaryListeners.add(listener);
  return () => summaryListeners.delete(listener);
}
