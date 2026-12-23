// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { defaultPrefs } from "./preferences";
import { installTestMatchMedia } from "./test-match-media";
import { selectRecentOpenedThreads } from "./src/modules/sidebar-view/models/recent-opened";

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
}, 60_000);
afterEach(() => {
  cleanup();
  localStorage.clear();
  localStorage.removeItem("project-folders:language");
  document.documentElement.lang = "";
});

const root = {
  id: "p1",
  projectId: "p1",
  hostId: "h1",
  parentId: null,
  path: "/work",
  name: "Project One",
};
const section = {
  id: "f1",
  projectId: "p1",
  hostId: "h1",
  parentId: null,
  path: "/work/api",
  name: "API",
};

const chat = (
  id: string,
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread =>
  ({
    id,
    projectId: "p1",
    title: id,
    titleFallback: null,
    displayTitle: id,
    parentThreadId: null,
    lifecycleOwnerThreadId: null,
    parentNotifications: "auto",
    sourceThreadId: null,
    sectionId: null,
    originKind: null,
    originPluginId: null,
    providerId: "codex",
    status: "idle",
    runtimeStatus: "idle",
    queuedWork: "none",
    hasPendingInteraction: false,
    activity: {
      workflows: 0,
      backgroundAgents: 0,
      backgroundCommands: 0,
      planMode: 0,
      goals: 0,
    },
    indicator: "none",
    indicatorLabel: null,
    isUnread: false,
    isPinned: false,
    pinnedAt: null,
    pinSortKey: null,
    isArchived: false,
    archivedAt: null,
    href: `/projects/p1/threads/${id}`,
    isHidden: false,
    environment: {
      id: "e1",
      name: null,
      branchName: null,
      path: "/work/api",
      isWorktree: false,
      providerId: null,
      workspaceDisplayKind: null,
    },
    experimental_workEnvironmentIds: [],
    host: { id: "h1", name: "Mini", experimental_icon: "Laptop" },
    createdAt: 100,
    updatedAt: 100,
    lastReadAt: 100,
    latestAttentionAt: 100,
    experimental_statusChangedAt: 100,
    ...overrides,
  }) as unknown as PluginSidebarThread;

describe("recent opened chats", () => {
  it("selects the newest read active chats up to ten, excluding the current, hidden, archived and never-opened chats", () => {
    const threads = [
      ...Array.from({ length: 12 }, (_, index) =>
        chat(`read-${index + 1}`, {
          lastReadAt: 100 + index,
        }),
      ),
      chat("active", { lastReadAt: 999 }),
      chat("hidden", { lastReadAt: 998, isHidden: true }),
      chat("archived", { lastReadAt: 997, isArchived: true }),
      chat("never-opened", { lastReadAt: null, updatedAt: 996 }),
      chat("read-12", { lastReadAt: 111 }),
    ];
    expect(
      selectRecentOpenedThreads(threads, { activeThreadId: "active" }).map(
        (thread) => thread.id,
      ),
    ).toEqual([
      "read-12",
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

  it("lists recently opened chats with location and opens the clicked chat", async () => {
    localStorage.setItem("project-folders:language", "en");
    const opened = Array.from({ length: 11 }, (_, index) => {
      const n = index + 1;
      return chat(`open-${String(n).padStart(2, "0")}`, {
        title: `Opened chat ${String(n).padStart(2, "0")}`,
        displayTitle: `Opened chat ${String(n).padStart(2, "0")}`,
        lastReadAt: 1000 + n * 1000,
        updatedAt: 1000 + n * 1000,
      });
    });
    const active = chat("current", {
      title: "Current chat",
      displayTitle: "Current chat",
      lastReadAt: 50_000,
    });
    const archived = chat("archived-latest", {
      title: "Archived latest",
      displayTitle: "Archived latest",
      isArchived: true,
      archivedAt: 60_000,
      lastReadAt: 60_000,
    });
    const view = renderSlot(
      app.threadLists[0]!,
      { activeThreadId: "current", onNavigate() {} },
      {
        sidebarThreads: {
          threads: [active, archived, ...opened],
          projects: [{ id: "p1", name: "Project One" }],
        },
        rpc: {
          list: () => ({
            folders: [section],
            roots: [root],
            bindings: { e1: "f1" },
            places: {},
            errors: [],
          }),
          prefs_get: () => ({
            prefs: {
              ...defaultPrefs,
              chatList: {
                ...defaultPrefs.chatList,
                autoCollapseInactive: false,
                sectionLimit: 0,
              },
            },
            items: {},
            stored: true,
          }),
          prefs_save: () => ({ ok: true }),
        },
      },
    );

    const trigger = await view.findByRole("button", {
      name: "Recently opened (10)",
    });
    expect(trigger.closest(".pf-search-row")?.querySelector(".pf-bulk-toggle")).toBeTruthy();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = await view.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(10);
    expect(items[0]!.textContent).toContain("Opened chat 11");
    expect(items[0]!.textContent).toContain("Project One / API");
    expect(items[9]!.textContent).toContain("Opened chat 02");
    expect(within(menu).queryByText("Opened chat 01")).toBeNull();
    expect(within(menu).queryByText("Current chat")).toBeNull();
    expect(within(menu).queryByText("Archived latest")).toBeNull();

    fireEvent.click(items[0]!);
    await waitFor(() => {
      expect(view.inspection.navigateCalls.at(-1)).toMatchObject({
        method: "toThread",
        threadId: "open-11",
      });
    });
  });
});
