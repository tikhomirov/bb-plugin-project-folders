// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { defaultPrefs } from "./preferences";
import { installTestMatchMedia } from "./test-match-media";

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

function mount(
  threads: PluginSidebarThread[],
  chatList: Partial<typeof defaultPrefs.chatList> = {},
) {
  return renderSlot(
    app.threadLists[0]!,
    { activeThreadId: null, onNavigate() {} },
    {
      sidebarThreads: {
        threads,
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
              ...chatList,
            },
          },
          items: {},
          stored: true,
        }),
        prefs_save: () => ({ ok: true }),
      },
    },
  );
}

async function openMenu(view: Awaited<ReturnType<typeof mount>>) {
  const trigger = await view.findByRole("button", {
    name: /внимания|attention/i,
  });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  return view.findByRole("menu");
}

describe("sidebar attention menu", () => {
  it("shows a badge and lists live notifications, ask first", async () => {
    localStorage.setItem("project-folders:language", "en");
    const view = mount([
      chat("ask-me", {
        title: "Ask me",
        displayTitle: "Ask me",
        hasPendingInteraction: true,
        latestAttentionAt: 300,
      }),
      chat("finished", {
        title: "Finished",
        displayTitle: "Finished",
        isUnread: true,
        latestAttentionAt: 200,
      }),
    ]);

    const trigger = await view.findByRole("button", {
      name: "Needs attention (2)",
    });
    expect(trigger.querySelector(".pf-attention-badge")?.textContent).toBe(
      "2",
    );
    expect(trigger.closest(".pf-toolbar")).toBeTruthy();

    const menu = await openMenu(view);
    const items = within(menu).getAllByRole("menuitem");
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute("data-kind")).toBe("ask");
    expect(items[0]!.textContent).toContain("Ask me");
    expect(items[1]!.getAttribute("data-kind")).toBe("done");
    expect(items[1]!.textContent).toContain("Project One / API");
    view.lifecycle.unmount();
  });

  it("navigates on click but keeps the menu open", async () => {
    localStorage.setItem("project-folders:language", "en");
    const view = mount([
      chat("open-me", {
        title: "Open me",
        displayTitle: "Open me",
        isUnread: true,
        latestAttentionAt: 200,
      }),
    ]);
    const menu = await openMenu(view);
    const [item] = within(menu).getAllByRole("menuitem");
    fireEvent.click(item!);
    await waitFor(() => {
      expect(view.inspection.navigateCalls.at(-1)).toMatchObject({
        method: "toThread",
        threadId: "open-me",
      });
    });
    // The list survives navigating to the chat.
    expect(within(menu).queryByText("Open me")).toBeTruthy();
    view.lifecycle.unmount();
  });

  it("keeps a just-read chat as a grey recent row", async () => {
    localStorage.setItem("project-folders:language", "en");
    const first = mount([
      chat("read-later", {
        title: "Read later",
        displayTitle: "Read later",
        isUnread: true,
        latestAttentionAt: 500,
      }),
    ]);
    const menu = await openMenu(first);
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(1);
    first.lifecycle.unmount();

    // Same chat, but now read: BB bumps lastReadAt, so it stays listed grey.
    const second = mount([
      chat("read-later", {
        title: "Read later",
        displayTitle: "Read later",
        isUnread: false,
        latestAttentionAt: 500,
        lastReadAt: Date.now(),
      }),
    ]);
    const menu2 = await openMenu(second);
    const [grey] = within(menu2).getAllByRole("menuitem");
    expect(grey!.textContent).toContain("Read later");
    expect(grey!.classList.contains("pf-attention-item-read")).toBe(true);
    expect(grey!.hasAttribute("data-unread")).toBe(false);
    expect(menu2.textContent).toContain("Recent");
    second.lifecycle.unmount();
  });

  it("drops chats opened outside the recent window", async () => {
    localStorage.setItem("project-folders:language", "en");
    const view = mount([
      chat("stale", {
        title: "Stale",
        displayTitle: "Stale",
        lastReadAt: Date.now() - 2 * 60 * 60 * 1000,
      }),
    ]);
    const menu = await openMenu(view);
    expect(within(menu).queryAllByRole("menuitem")).toHaveLength(0);
    expect(menu.textContent).toContain(
      "Nothing needs your attention right now.",
    );
    view.lifecycle.unmount();
  });

  it("hides recent rows when the window is off", async () => {
    localStorage.setItem("project-folders:language", "en");
    const view = mount(
      [
        chat("fresh", {
          title: "Fresh",
          displayTitle: "Fresh",
          lastReadAt: Date.now(),
        }),
      ],
      { attentionRecentMinutes: 0 },
    );
    const menu = await openMenu(view);
    expect(within(menu).queryAllByRole("menuitem")).toHaveLength(0);
    view.lifecycle.unmount();
  });

  it("explains an empty list and shows no badge", async () => {
    localStorage.setItem("project-folders:language", "en");
    const view = mount([chat("quiet", { title: "Quiet" })]);
    const trigger = await view.findByRole("button", {
      name: "Needs attention",
    });
    expect(trigger.querySelector(".pf-attention-badge")).toBeNull();
    const menu = await openMenu(view);
    expect(within(menu).queryAllByRole("menuitem")).toHaveLength(0);
    expect(menu.textContent).toContain(
      "Nothing needs your attention right now.",
    );
    view.lifecycle.unmount();
  });
});