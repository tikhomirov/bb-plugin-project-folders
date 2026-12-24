// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  ATTENTION_MENU_LIMIT,
  attentionStorageKey,
  loadStickyAttention,
  mergeStickyAttention,
  saveStickyAttention,
  type StickyAttentionEntry,
} from "./src/modules/attention/models/sticky-attention";
import type { AttentionThreadInput } from "./src/modules/attention/models/attention";

afterEach(() => {
  localStorage.clear();
});

const thread = (
  id: string,
  overrides: Partial<AttentionThreadInput> = {},
): AttentionThreadInput =>
  ({
    id,
    projectId: "p1",
    title: id,
    titleFallback: null,
    displayTitle: id,
    parentThreadId: null,
    isHidden: false,
    isArchived: false,
    isUnread: false,
    hasPendingInteraction: false,
    indicator: "none",
    latestAttentionAt: 100,
    updatedAt: 100,
    ...overrides,
  }) as unknown as AttentionThreadInput;

describe("sticky attention list", () => {
  it("keeps live notifications first, read rows below, newest first", () => {
    const live = [
      thread("done-old", { isUnread: true, latestAttentionAt: 10 }),
      thread("ask-new", {
        hasPendingInteraction: true,
        latestAttentionAt: 500,
      }),
      thread("error-mid", {
        indicator: "unread-error",
        latestAttentionAt: 300,
      }),
    ];
    const previous: StickyAttentionEntry[] = [
      { id: "read-new", kind: "done", at: 400 },
      { id: "read-old", kind: "done", at: 5 },
    ];
    const merged = mergeStickyAttention(previous, live);
    expect(merged.map((entry) => entry.id)).toEqual([
      "ask-new",
      "error-mid",
      "done-old",
      "read-new",
      "read-old",
    ]);
  });

  it("refreshes a stored entry when the chat needs attention again", () => {
    const previous: StickyAttentionEntry[] = [
      { id: "again", kind: "done", at: 10 },
    ];
    const live = [thread("again", { isUnread: true, latestAttentionAt: 90 })];
    expect(mergeStickyAttention(previous, live)).toEqual([
      { id: "again", kind: "done", at: 90 },
    ]);
  });

  it("caps the list at ten, dropping the oldest read rows first", () => {
    const live = [
      thread("ask", { hasPendingInteraction: true, latestAttentionAt: 900 }),
    ];
    const previous: StickyAttentionEntry[] = Array.from(
      { length: 12 },
      (_, index) => ({ id: `read-${index}`, kind: "done" as const, at: index }),
    );
    const merged = mergeStickyAttention(previous, live);
    expect(merged).toHaveLength(ATTENTION_MENU_LIMIT);
    expect(merged[0]!.id).toBe("ask");
    expect(merged.map((entry) => entry.id)).toEqual([
      "ask",
      "read-11",
      "read-10",
      "read-9",
      "read-8",
      "read-7",
      "read-6",
      "read-5",
      "read-4",
      "read-3",
    ]);
  });

  it("saves and loads entries, tolerating corrupted storage", () => {
    const key = attentionStorageKey("project-folders");
    expect(loadStickyAttention(key)).toEqual([]);
    saveStickyAttention(key, [{ id: "a", kind: "ask", at: 7 }]);
    expect(loadStickyAttention(key)).toEqual([{ id: "a", kind: "ask", at: 7 }]);
    localStorage.setItem(key, "{not json");
    expect(loadStickyAttention(key)).toEqual([]);
    localStorage.setItem(
      key,
      JSON.stringify([{ id: "b", kind: "bogus", at: 1 }, 5]),
    );
    expect(loadStickyAttention(key)).toEqual([]);
  });
});