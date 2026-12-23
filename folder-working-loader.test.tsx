// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, within } from "@testing-library/react";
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
  document.documentElement.lang = "";
});

const now = Date.now() - 60_000;
const roots = [
  { id: "p1", projectId: "p1", hostId: "h1", parentId: null, path: "/one", name: "Alpha" },
  { id: "p2", projectId: "p2", hostId: "h1", parentId: null, path: "/two", name: "Beta" },
];
const folders = [
  { id: "f1", projectId: "p1", hostId: "h1", parentId: null, path: "/one/api", name: "API" },
  { id: "f2", projectId: "p1", hostId: "h1", parentId: "f1", path: "/one/api/nested", name: "Nested" },
  { id: "f3", projectId: "p1", hostId: "h1", parentId: null, path: "/one/idle", name: "Idle" },
];

const chat = (
  id: string,
  projectId: string,
  env: string,
  overrides: Partial<PluginSidebarThread> = {},
): PluginSidebarThread =>
  ({
    id,
    projectId,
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
    href: `/projects/${projectId}/threads/${id}`,
    isHidden: false,
    environment: {
      id: env,
      name: null,
      branchName: null,
      path: `/work/${env}`,
      isWorktree: false,
      providerId: null,
      workspaceDisplayKind: null,
    },
    experimental_workEnvironmentIds: [],
    host: { id: "h1", name: "Mini", experimental_icon: "Laptop" },
    createdAt: now,
    updatedAt: now,
    lastReadAt: now,
    latestAttentionAt: now,
    experimental_statusChangedAt: now,
    ...overrides,
  }) as unknown as PluginSidebarThread;

function mountTree() {
  return renderSlot(
    app.threadLists[0]!,
    { activeThreadId: null, onNavigate() {} },
    {
      sidebarThreads: {
        threads: [
          chat("w1", "p1", "e2", { indicator: "runtime" }),
          chat("w2", "p1", "e1", { indicator: "runtime" }),
          chat("u1", "p1", "e1", {
            indicator: "unread-success",
            isUnread: true,
          }),
          chat("a1", "p1", "e1", {
            indicator: "runtime",
            isArchived: true,
            archivedAt: now,
          }),
          chat("w3", "p2", "e3", { indicator: "runtime" }),
        ],
        projects: [
          { id: "p1", name: "Alpha" },
          { id: "p2", name: "Beta" },
        ],
      },
      rpc: {
        list: () => ({
          folders,
          roots,
          bindings: { e1: "f1", e2: "f2", e3: "f1" },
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
              sortSectionsByActivity: false,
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

const heading = (view: ReturnType<typeof mountTree>, name: string) =>
  view.getByText(name).closest(".pf-heading") as HTMLElement;

describe("folder working loader", () => {
  it("shows no folder loader while folders are expanded and working chats are visible", async () => {
    const view = mountTree();
    await view.findByText("Alpha");

    for (const name of ["Alpha", "API", "Nested", "Beta"]) {
      const row = heading(view, name);
      expect(row.querySelector(".pf-heading-trailing")?.getAttribute("data-working")).toBeNull();
      expect(row.querySelector(".pf-heading-working-loader")).toBeNull();
      expect(within(row).getByRole("button", { name: `Chat actions: ${name}` })).toBeTruthy();
    }
    expect(heading(view, "Idle").querySelector(".pf-heading-working-loader")).toBeNull();
  });

  it("swaps the menu dots for a ring loader only on collapsed folders containing a working chat", async () => {
    const at = Date.now();
    localStorage.setItem(
      "project-folders:collapsed",
      JSON.stringify({
        f1: { collapsed: true, at },
        f3: { collapsed: true, at },
        p2: { collapsed: true, at },
      }),
    );
    const view = mountTree();
    await view.findByText("Alpha");

    // Alpha is expanded, so its own header stays clean even though the nested
    // API section is collapsed and carries the loader.
    const alpha = heading(view, "Alpha");
    expect(alpha.querySelector(".pf-heading-trailing")?.getAttribute("data-working")).toBeNull();
    expect(alpha.querySelector(".pf-heading-working-loader")).toBeNull();

    const api = heading(view, "API");
    expect(api.querySelector(".pf-heading-trailing")?.getAttribute("data-working")).toBe("true");
    expect(within(api).getByRole("img", { name: "Working agent" })).toBeTruthy();
    expect(api.querySelector(".pf-heading-working-loader .pf-folder-working-spinner")).toBeTruthy();
    expect(within(api).getByRole("button", { name: "Chat actions: API" })).toBeTruthy();

    const beta = heading(view, "Beta");
    expect(beta.querySelector(".pf-heading-trailing")?.getAttribute("data-working")).toBe("true");
    expect(within(beta).getByRole("img", { name: "Working agent" })).toBeTruthy();

    // Idle stays clean even when collapsed.
    const idle = heading(view, "Idle");
    expect(idle.querySelector(".pf-heading-trailing")?.getAttribute("data-working")).toBeNull();
    expect(idle.querySelector(".pf-heading-working-loader")).toBeNull();
  });
});
