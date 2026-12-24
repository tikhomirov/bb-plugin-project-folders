// @vitest-environment jsdom
import { beforeAll, afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { installTestMatchMedia } from "./test-match-media";

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
});
afterEach(cleanup);

const root1 = {
  id: "p1",
  projectId: "p1",
  hostId: "h1",
  parentId: null,
  path: "/root1",
  name: "First",
};
const root2 = {
  id: "p2",
  projectId: "p2",
  hostId: "h1",
  parentId: null,
  path: "/root2",
  name: "Second",
};
const work = {
  ...root1,
  id: "work-id",
  parentId: null,
  path: "/root1/work",
  name: "Work",
  kind: "folder" as const,
};
const docs = {
  ...root1,
  id: "docs-id",
  parentId: null,
  path: "/root1/docs",
  name: "Docs",
  kind: "folder" as const,
};
const group = {
  ...root1,
  id: "group-id",
  parentId: null,
  path: "@group/group-id",
  name: "Apps",
  kind: "group" as const,
};

function setup(opts: { folders?: (typeof work | typeof group)[]; fail?: boolean } = {}) {
  const folders = opts.folders ?? [work];
  const sectionTransfers: { folderId: string; targetProjectId: string }[] = [];
  const reorders: unknown[] = [];
  let listCalls = 0;
  const rpc = {
    list: () => {
      listCalls += 1;
      return {
        folders,
        roots: [root1, root2],
        bindings: {},
        errors: [],
        machines: [{ id: "h1", name: "Local", connected: true }],
      };
    },
    archive_list: () => ({ archives: [] }),
    reorder: (input: unknown) => {
      reorders.push(input);
      return { ok: true };
    },
    section_reparent: () => ({ ok: true }),
    section_transfer: vi.fn(
      async (input: { folderId: string; targetProjectId: string }) => {
        sectionTransfers.push(input);
        if (opts.fail) throw new Error("transfer failed: disk full");
        return { destination: "/root2/work", complete: true };
      },
    ),
  };
  return {
    view: renderSlot(app.navPanels[0]!, { subPath: "" }, { rpc }),
    sectionTransfers,
    reorders,
    getListCalls: () => listCalls,
  };
}

const rowOf = (view: { baseElement: HTMLElement }, name: string) =>
  [...view.baseElement.querySelectorAll(".pf-side .pf-side-row")].find((r) =>
    r.textContent?.includes(name),
  ) as HTMLElement;

function dragRow(
  view: { baseElement: HTMLElement },
  from: string,
  to: string,
) {
  const dataTransfer = {
    setData: vi.fn(),
    getData: vi.fn(() => ""),
    effectAllowed: "",
    dropEffect: "",
  };
  fireEvent.dragStart(rowOf(view, from), { dataTransfer });
  fireEvent.dragOver(rowOf(view, to), { dataTransfer, clientY: 0 });
  fireEvent.drop(rowOf(view, to), { dataTransfer });
}

it("transfers a section dropped on another project and refreshes the tree", async () => {
  const { view, sectionTransfers, getListCalls } = setup();
  await view.findByText("First");
  fireEvent.click(view.getByRole("button", { name: "First", expanded: false }));
  await view.findByText("Work");
  const before = getListCalls();

  dragRow(view, "Work", "Second");

  await waitFor(
    () =>
      expect(sectionTransfers).toEqual([
        { folderId: "work-id", targetProjectId: "p2" },
      ]),
    { timeout: 500 },
  );
  await waitFor(() => expect(getListCalls()).toBeGreaterThan(before), {
    timeout: 500,
  });
  view.lifecycle.unmount();
});

it("does not transfer a project dropped on another project", async () => {
  const { view, sectionTransfers } = setup();
  await view.findByText("First");

  dragRow(view, "First", "Second");
  await waitFor(() => expect(sectionTransfers).toHaveLength(0));
  // Flush any async work before asserting the negative outcome.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sectionTransfers).toHaveLength(0);
  view.lifecycle.unmount();
});

it("does not transfer a group dropped on another project", async () => {
  const { view, sectionTransfers } = setup({ folders: [work, group] });
  await view.findByText("First");
  fireEvent.click(view.getByRole("button", { name: "First", expanded: false }));
  await view.findByText("Apps");

  dragRow(view, "Apps", "Second");
  await waitFor(() => expect(sectionTransfers).toHaveLength(0));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(sectionTransfers).toHaveLength(0);
  view.lifecycle.unmount();
});

it("still reorders sections within the same project without section_transfer", async () => {
  const { view, sectionTransfers, reorders } = setup({
    folders: [work, docs],
  });
  await view.findByText("First");
  fireEvent.click(view.getByRole("button", { name: "First", expanded: false }));
  await view.findByText("Docs");

  dragRow(view, "Work", "Docs");

  await waitFor(() =>
    expect(reorders).toEqual([
      {
        kind: "sections",
        projectId: "p1",
        parentId: null,
        ids: ["docs-id", "work-id"],
      },
    ]),
  );
  expect(sectionTransfers).toHaveLength(0);
  view.lifecycle.unmount();
});

it("shows a transfer error in the tree error area without losing data", async () => {
  const { view, sectionTransfers } = setup({ fail: true });
  await view.findByText("First");
  fireEvent.click(view.getByRole("button", { name: "First", expanded: false }));
  await view.findByText("Work");

  dragRow(view, "Work", "Second");

  await waitFor(() => expect(sectionTransfers).toHaveLength(1), {
    timeout: 500,
  });
  await waitFor(
    () =>
      expect(
        view.baseElement.querySelector(".pf-side-error")?.textContent,
      ).toContain("transfer failed: disk full"),
    { timeout: 500 },
  );
  // The tree still renders the section after the failed transfer.
  expect(view.getByText("Work")).toBeTruthy();
  view.lifecycle.unmount();
});
