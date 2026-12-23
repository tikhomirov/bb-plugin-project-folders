// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { defaultPrefs } from "./preferences";
import { installTestMatchMedia } from "./test-match-media";
import { selectRecentClosedThreads } from "./src/modules/sidebar-view/models/recent-closed";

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

describe("recent closed chats", () => {
  it("selects the newest archived chats up to ten, deduplicated and ignoring active chats", () => {
    const threads = [
      ...Array.from({ length: 12 }, (_, index) =>
        chat(`arch-${index + 1}`, {
          isArchived: true,
          archivedAt: 100 + index,
        }),
      ),
      chat("active-new", { archivedAt: null }),
      chat("arch-12", { isArchived: true, archivedAt: 111 }),
    ];
    expect(
      selectRecentClosedThreads(threads).map((thread) => thread.id),
    ).toEqual([
      "arch-12",
      "arch-11",
      "arch-10",
      "arch-9",
      "arch-8",
      "arch-7",
      "arch-6",
      "arch-5",
      "arch-4",
      "arch-3",
    ]);
    // A record without archivedAt but marked archived still fits by update time.
    expect(
      selectRecentClosedThreads([
        chat("legacy", { isArchived: true, archivedAt: null, updatedAt: 500 }),
        chat("newer", { isArchived: true, archivedAt: 400 }),
      ]).map((thread) => thread.id),
    ).toEqual(["legacy", "newer"]);
  });

  it("lists recent archived chats with location and opens the clicked chat", async () => {
    localStorage.setItem("project-folders:language", "en");
    const archived = Array.from({ length: 11 }, (_, index) => {
      const n = index + 1;
      return chat(`closed-${String(n).padStart(2, "0")}`, {
        title: `Closed chat ${String(n).padStart(2, "0")}`,
        displayTitle: `Closed chat ${String(n).padStart(2, "0")}`,
        isArchived: true,
        archivedAt: 1000 + n * 1000,
      });
    });
    const active = chat("open", {
      title: "Open chat",
      displayTitle: "Open chat",
    });
    const view = renderSlot(
      app.threadLists[0]!,
      { activeThreadId: null, onNavigate() {} },
      {
        sidebarThreads: {
          threads: [active, ...archived],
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
      name: "Recently closed (10)",
    });
    expect(trigger.closest(".pf-search-row")?.querySelector(".pf-bulk-toggle")).toBeTruthy();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    const menu = await view.findByRole("menu");
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(10);
    expect(items[0]!.textContent).toContain("Closed chat 11");
    expect(items[0]!.textContent).toContain("Project One / API");
    expect(items[9]!.textContent).toContain("Closed chat 02");
    expect(within(menu).queryByText("Closed chat 01")).toBeNull();
    expect(within(menu).queryByText("Open chat")).toBeNull();

    fireEvent.click(items[0]!);
    await waitFor(() => {
      expect(view.inspection.navigateCalls.at(-1)).toMatchObject({
        method: "toThread",
        threadId: "closed-11",
      });
    });
  });
});
