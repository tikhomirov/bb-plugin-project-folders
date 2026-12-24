// @vitest-environment jsdom
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import { installTestMatchMedia } from "./test-match-media";
import { defaultPrefs } from "./preferences";

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
}, 60_000);
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const switcherPrefs = {
  ...defaultPrefs,
  view: { ...defaultPrefs.view, showViewSwitcher: true },
};
const recent = Date.now() - 60_000;
const chat = (id: string, projectId: string, env: string) =>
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
    createdAt: recent,
    updatedAt: recent,
    lastReadAt: recent,
    latestAttentionAt: recent,
    experimental_statusChangedAt: recent,
  }) as unknown as PluginSidebarThread;

const roots = [
  {
    id: "p1",
    projectId: "p1",
    hostId: "h1",
    parentId: null,
    path: "/work",
    name: "Work",
  },
];
const folders = [
  {
    id: "f1",
    projectId: "p1",
    hostId: "h1",
    parentId: null,
    path: "/work/api",
    name: "API",
  },
];

function mountTree({ activeThreadId }: { activeThreadId: string | null }) {
  return renderSlot(
    app.threadLists[0]!,
    { activeThreadId, onNavigate() {} },
    {
      sidebarThreads: {
        threads: [chat("target", "p1", "e1")],
        projects: [{ id: "p1", name: "Work" }],
      },
      rpc: {
        list: () => ({
          folders,
          roots,
          bindings: { e1: "f1" },
          errors: [],
        }),
        prefs_get: () => ({
          prefs: switcherPrefs,
          items: {},
          stored: true,
        }),
        prefs_save: () => ({ ok: true }),
      },
    },
  );
}

describe("show open chat in tree", () => {
  it("unfolds the hidden branches, scrolls to the row, and flashes it", async () => {
    const scrollIntoView = vi.fn();
    vi.stubGlobal("scrollIntoView", scrollIntoView);
    // jsdom has no scrollIntoView; stub it on Element for the test.
    (Element.prototype as { scrollIntoView: typeof scrollIntoView }).scrollIntoView =
      scrollIntoView;
    localStorage.setItem(
      "project-folders:collapsed",
      JSON.stringify({
        p1: { collapsed: true, at: 0 },
        f1: { collapsed: true, at: 0 },
      }),
    );
    const view = mountTree({ activeThreadId: "target" });

    // The open chat hides behind the folded project and section.
    expect(await view.findByRole("button", { name: "Work" })).toBeTruthy();
    expect(view.queryByText("target")).toBeNull();

    fireEvent.click(
      view.getByRole("button", { name: "Show open chat in tree" }),
    );

    await waitFor(() => expect(view.queryByText("target")).toBeTruthy());
    expect(view.getByText("API")).toBeTruthy();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    const row = view.getByText("target").closest(".pf-thread")!;
    expect(row.classList.contains("pf-reveal-flash")).toBe(true);

    view.lifecycle.unmount();
  });

  it("stays disabled without an open chat", async () => {
    const view = mountTree({ activeThreadId: null });
    expect(await view.findByText("target")).toBeTruthy();
    expect(
      view.getByRole("button", { name: "Show open chat in tree" }),
    ).toBeTruthy();
    expect(
      (view.getByRole("button", { name: "Show open chat in tree" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    view.lifecycle.unmount();
  });

  it("wraps the search toolbar in a sticky container below the New project button", async () => {
    const view = mountTree({ activeThreadId: "target" });
    const tree = view.baseElement.querySelector(".pf-tree")!;
    // Pokecut anchors on .pf-tree's first child, so the New project button
    // must stay outside the toolbar wrapper.
    const first = tree.firstElementChild as HTMLElement;
    expect(first.classList.contains("pf-new-project")).toBe(true);
    const toolbar = tree.querySelector(".pf-toolbar")!;
    expect(toolbar).toBeTruthy();
    expect(toolbar.parentElement).toBe(tree);
    expect(toolbar.contains(first)).toBe(false);
    expect(toolbar.querySelector(".pf-search-input")).toBeTruthy();
    // The toolbar must actually stick: guard the CSS rule, not just the class.
    const css = await import("node:fs").then(({ readFileSync }) =>
      readFileSync("style.css", "utf8"),
    );
    const rule = css.match(/\.pf-toolbar\s*{[^}]*}/)?.[0] ?? "";
    expect(rule).toContain("position: sticky");
    view.lifecycle.unmount();
  });
});
