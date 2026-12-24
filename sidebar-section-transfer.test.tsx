// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { defaultPrefs } from "./preferences";
import { installTestMatchMedia } from "./test-match-media";

vi.mock("./prefs-store", () => ({
  usePrefs: () => ({
    prefs: { ...defaultPrefs },
    items: {},
    loaded: true,
    savePrefs: vi.fn(),
    saveItem: vi.fn(),
  }),
}));

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
}, 60_000);

beforeEach(() => {
  installTestMatchMedia();
  localStorage.clear();
  localStorage.setItem("project-folders:language", "ru");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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
  ...root2,
  id: "docs-id",
  parentId: null,
  path: "/root2/docs",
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

function mount(folders = [work, docs]) {
  let listCalls = 0;
  const transfers: { folderId: string; targetProjectId: string }[] = [];
  const view = renderSlot(
    app.threadLists[0]!,
    { activeThreadId: null, onNavigate() {} },
    {
      sidebarThreads: {
        status: "ready",
        threads: [],
        projects: [
          { id: "p1", name: "First", isPersonal: false, href: "/projects/p1" },
          { id: "p2", name: "Second", isPersonal: false, href: "/projects/p2" },
        ],
      },
      rpc: {
        list: () => {
          listCalls += 1;
          return {
            folders,
            roots: [root1, root2],
            bindings: {},
            places: {},
            sectionIds: {},
            errors: [],
            machines: [{ id: "h1", name: "Local", connected: true }],
          };
        },
        section_transfer: (input: {
          folderId: string;
          targetProjectId: string;
        }) => {
          transfers.push(input);
          return { destination: "/root2/work", complete: true };
        },
      } as never,
    },
  );
  return { view, transfers, getListCalls: () => listCalls };
}

function pointerDrop(source: Element, target: Element) {
  const originalPoint = document.elementFromPoint;
  const originalPoints = document.elementsFromPoint;
  (document as { elementFromPoint: typeof document.elementFromPoint }).elementFromPoint =
    () => target;
  (document as { elementsFromPoint: typeof document.elementsFromPoint }).elementsFromPoint =
    () => [target];
  try {
    fireEvent.pointerDown(source, {
      button: 0,
      clientX: 10,
      clientY: 10,
      pointerId: 1,
    });
    fireEvent.pointerMove(window, {
      clientX: 20,
      clientY: 20,
      pointerId: 1,
    });
    fireEvent.pointerUp(window, {
      clientX: 20,
      clientY: 20,
      pointerId: 1,
    });
  } finally {
    (document as { elementFromPoint: typeof document.elementFromPoint }).elementFromPoint =
      originalPoint;
    (document as { elementsFromPoint: typeof document.elementsFromPoint }).elementsFromPoint =
      originalPoints;
  }
}

const heading = async (
  view: { findByText: (text: string) => Promise<HTMLElement> },
  name: string,
) => (await view.findByText(name)).closest(".pf-heading") as HTMLElement;

it("offers Move to project on a section menu and transfers through the dialog", async () => {
  const { view, transfers, getListCalls } = mount();
  await view.findByText("Work");

  fireEvent.pointerDown(
    view.getByRole("button", { name: "Действия чата: Work" }),
    { button: 0, ctrlKey: false },
  );
  const item = await view.findByRole("menuitem", {
    name: "Переместить в проект…",
  });
  fireEvent.click(item);

  const select = (await view.findByRole("combobox", {
    name: "Целевой проект",
  })) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: "p2" } });
  const pathInput = (await view.findByRole("textbox", {
    name: /Новый путь раздела/i,
  })) as HTMLInputElement;
  await waitFor(() => expect(pathInput.value).toBe("/root2/work"));
  const checkbox = view.getByRole("checkbox") as HTMLInputElement;
  expect(checkbox.checked).toBe(true);

  const before = getListCalls();
  fireEvent.submit(pathInput.closest("form")!);

  await waitFor(() =>
    expect(transfers).toEqual([
      {
        folderId: "work-id",
        targetProjectId: "p2",
        destination: "/root2/work",
        leaveSymlink: true,
      },
    ]),
  );
  await waitFor(() => expect(getListCalls()).toBeGreaterThan(before));
  view.lifecycle.unmount();
});

it("keeps Move to project out of project and group menus", async () => {
  const { view } = mount([work, docs, group]);
  await view.findByText("First");
  await view.findByText("Work");
  await view.findByText("Apps");

  fireEvent.pointerDown(
    view.getByRole("button", { name: "Действия чата: First" }),
    { button: 0, ctrlKey: false },
  );
  await view.findByRole("menu");
  expect(
    view.queryByRole("menuitem", { name: "Переместить в проект…" }),
  ).toBeNull();
  expect(view.getByRole("menuitem", { name: "Перенести" })).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });

  fireEvent.pointerDown(
    view.getByRole("button", { name: "Действия чата: Apps" }),
    { button: 0, ctrlKey: false },
  );
  await view.findByRole("menu");
  expect(
    view.queryByRole("menuitem", { name: "Переместить в проект…" }),
  ).toBeNull();
  view.lifecycle.unmount();
});

it("transfers a section dragged by its heading onto another project heading", async () => {
  const { view, transfers, getListCalls } = mount();
  await view.findByText("Work");
  const source = await heading(view, "Work");
  const target = await heading(view, "Second");
  const before = getListCalls();

  pointerDrop(source, target);

  await waitFor(() =>
    expect(transfers).toEqual([
      { folderId: "work-id", targetProjectId: "p2" },
    ]),
  );
  await waitFor(() => expect(getListCalls()).toBeGreaterThan(before));
  view.lifecycle.unmount();
});

it("transfers a section dropped onto a section of another project", async () => {
  const { view, transfers } = mount();
  await view.findByText("Work");
  await view.findByText("Docs");
  const source = await heading(view, "Work");
  const target = await heading(view, "Docs");

  pointerDrop(source, target);

  await waitFor(() =>
    expect(transfers).toEqual([
      { folderId: "work-id", targetProjectId: "p2" },
    ]),
  );
  view.lifecycle.unmount();
});

it("does not transfer a project dragged onto another project", async () => {
  const { view, transfers } = mount();
  await view.findByText("First");
  const source = await heading(view, "First");
  const target = await heading(view, "Second");

  pointerDrop(source, target);

  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(transfers).toHaveLength(0);
  view.lifecycle.unmount();
});

it("does not transfer a group dragged onto another project", async () => {
  const { view, transfers } = mount([work, docs, group]);
  await view.findByText("Apps");
  const source = await heading(view, "Apps");
  const target = await heading(view, "Second");

  pointerDrop(source, target);

  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(transfers).toHaveLength(0);
  view.lifecycle.unmount();
});
