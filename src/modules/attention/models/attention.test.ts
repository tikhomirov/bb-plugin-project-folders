import { describe, expect, it } from "vitest";
import {
  attentionBadge,
  attentionKind,
  attentionMenuItems,
  attentionThreads,
  ATTENTION_MENU_LIMIT,
  formatRelativeTime,
  threadLocationLabel,
  unreadThreadsToClear,
  type AttentionThreadInput,
} from "./attention";

const NOW = 1_800_000_000_000;

const thread = (
  id: string,
  over: Partial<AttentionThreadInput> = {},
): AttentionThreadInput => ({
  id,
  projectId: "p1",
  parentThreadId: null,
  isHidden: false,
  isArchived: false,
  isUnread: false,
  hasPendingInteraction: false,
  indicator: "none",
  latestAttentionAt: NOW - 60_000,
  environment: null,
  ...over,
});

describe("attentionKind & attentionThreads", () => {
  it("ignores sub-threads, hidden, archived, and quiet threads", () => {
    expect(attentionKind(thread("quiet"))).toBeNull();
    expect(
      attentionKind(thread("sub", { parentThreadId: "p", isUnread: true })),
    ).toBeNull();
    expect(
      attentionKind(thread("hidden", { isHidden: true, isUnread: true })),
    ).toBeNull();
    expect(
      attentionKind(thread("arch", { isArchived: true, isUnread: true })),
    ).toBeNull();
  });

  it("classifies ask, error, and done and sorts ask -> error -> done, newest first", () => {
    const list = attentionThreads([
      thread("done-old", { isUnread: true, latestAttentionAt: NOW - 5000 }),
      thread("done-new", { isUnread: true, latestAttentionAt: NOW - 1000 }),
      thread("err-1", {
        indicator: "unread-error",
        isUnread: true,
        latestAttentionAt: NOW - 4000,
      }),
      thread("err-2", {
        indicator: "queued-failed",
        latestAttentionAt: NOW - 2000,
      }),
      thread("ask-1", {
        hasPendingInteraction: true,
        latestAttentionAt: NOW - 3000,
      }),
      thread("ask-2", {
        indicator: "waiting-for-input",
        latestAttentionAt: NOW - 1500,
      }),
    ]);
    expect(list.map((x) => `${x.kind}:${x.thread.id}`)).toEqual([
      "ask:ask-2",
      "ask:ask-1",
      "error:err-2",
      "error:err-1",
      "done:done-new",
      "done:done-old",
    ]);
  });
});

describe("attentionMenuItems", () => {
  const WINDOW = 60 * 60 * 1000;

  it("leads with live chats, then recent opened chats newest first", () => {
    const items = attentionMenuItems(
      [
        thread("quiet-recent-old", { lastReadAt: NOW - 2 * WINDOW }),
        thread("quiet-recent-new", { lastReadAt: NOW - 60_000 }),
        thread("quiet-recent-mid", { lastReadAt: NOW - 30 * 60 * 1000 }),
        thread("never-opened", { lastReadAt: null }),
        thread("live", { isUnread: true, latestAttentionAt: NOW - 1000 }),
      ],
      { recentWindowMs: WINDOW, now: NOW },
    );
    expect(items.map((item) => item.thread.id)).toEqual([
      "live",
      "quiet-recent-new",
      "quiet-recent-mid",
    ]);
    expect(items[0]!.kind).toBe("done");
    expect(items[1]!.kind).toBeNull();
    expect(items[1]!.at).toBe(NOW - 60_000);
  });

  it("never lists the same chat twice and hides sub-threads", () => {
    const items = attentionMenuItems(
      [
        thread("live-recent", {
          isUnread: true,
          latestAttentionAt: NOW - 1000,
          lastReadAt: NOW - 500,
        }),
        thread(
          "sub-recent",
          { parentThreadId: "live-recent", lastReadAt: NOW - 100 },
        ),
      ],
      { recentWindowMs: WINDOW, now: NOW },
    );
    expect(items.map((item) => item.thread.id)).toEqual(["live-recent"]);
    expect(items[0]!.kind).toBe("done");
  });

  it("caps the total at the menu limit", () => {
    const threads = Array.from({ length: ATTENTION_MENU_LIMIT + 5 }, (_, i) =>
      thread(`r${i}`, { lastReadAt: NOW - i * 1000 }),
    );
    threads.push(
      thread("ask", { hasPendingInteraction: true, latestAttentionAt: NOW }),
    );
    const items = attentionMenuItems(threads, {
      recentWindowMs: WINDOW,
      now: NOW,
    });
    expect(items).toHaveLength(ATTENTION_MENU_LIMIT);
    expect(items[0]!.thread.id).toBe("ask");
  });

  it("drops expired recent rows and hides them entirely when the window is off", () => {
    const threads = [thread("stale", { lastReadAt: NOW - WINDOW - 1000 })];
    expect(
      attentionMenuItems(threads, { recentWindowMs: WINDOW, now: NOW }),
    ).toEqual([]);
    expect(
      attentionMenuItems([thread("fresh", { lastReadAt: NOW - 1000 })], {
        recentWindowMs: 0,
        now: NOW,
      }),
    ).toEqual([]);
  });
});

describe("attentionBadge", () => {
  const fmt = (n: number) => `Needs attention: ${n}`;

  it("returns null when no threads need attention", () => {
    expect(attentionBadge([thread("q")], fmt)).toBeNull();
  });

  it("uses neutral for unread done, warning for waiting, critical for errors", () => {
    expect(attentionBadge([thread("d", { isUnread: true })], fmt)).toEqual({
      count: 1,
      tone: "neutral",
      label: "Needs attention: 1",
    });
    expect(
      attentionBadge(
        [
          thread("d", { isUnread: true }),
          thread("a", { hasPendingInteraction: true }),
        ],
        fmt,
      ),
    ).toEqual({
      count: 2,
      tone: "warning",
      label: "Needs attention: 2",
    });
    expect(
      attentionBadge(
        [
          thread("a", { hasPendingInteraction: true }),
          thread("e", { indicator: "unread-error" }),
        ],
        fmt,
      ),
    ).toEqual({
      count: 2,
      tone: "critical",
      label: "Needs attention: 2",
    });
  });
});

describe("unreadThreadsToClear", () => {
  it("includes unread sub-threads while skipping hidden and archived chats", () => {
    const out = unreadThreadsToClear([
      thread("root", { isUnread: true }),
      thread("sub", { parentThreadId: "root", isUnread: true }),
      thread("hidden", { isHidden: true, isUnread: true }),
      thread("archived", { isArchived: true, isUnread: true }),
      thread("read", { isUnread: false }),
    ]);
    expect(out.map((t) => t.id)).toEqual(["root", "sub"]);
  });
});

describe("threadLocationLabel & formatRelativeTime", () => {
  it("resolves Project / Section and trims very deep section paths to 2 levels", () => {
    const projects = new Map([["p1", "BB Service"]]);
    const folders = [
      { id: "g1", projectId: "p1", parentId: null, name: "Plugins" },
      { id: "s1", projectId: "p1", parentId: "g1", name: "Folders" },
      { id: "s2", projectId: "p1", parentId: "s1", name: "UI" },
    ];
    expect(
      threadLocationLabel(thread("t1", { environment: { id: "e1" } }), {
        projects,
        folders,
        bindings: { e1: "s1" },
      }),
    ).toBe("BB Service / Plugins / Folders");
    expect(
      threadLocationLabel(thread("t2", { environment: { id: "e2" } }), {
        projects,
        folders,
        bindings: { e2: "s2" },
      }),
    ).toBe("BB Service / Folders / UI");
    expect(
      threadLocationLabel(thread("t3"), {
        projects,
        folders,
        bindings: {},
      }),
    ).toBe("BB Service");
  });

  it("formats relative times and returns empty string for invalid timestamps", () => {
    expect(formatRelativeTime(0, "en", NOW)).toBe("");
    expect(formatRelativeTime(NOW - 5 * 60_000, "en", NOW)).toMatch(/5/);
    expect(formatRelativeTime(NOW - 5 * 60_000, "ru", NOW)).toMatch(/5/);
  });
});
