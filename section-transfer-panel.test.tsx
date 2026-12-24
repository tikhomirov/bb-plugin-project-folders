// @vitest-environment jsdom
import { beforeAll, afterEach, expect, it } from "vitest";
import { cleanup, fireEvent } from "@testing-library/react";
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { installTestMatchMedia } from "./test-match-media";

let app: Awaited<ReturnType<typeof loadPluginApp>>;
beforeAll(async () => {
  installTestMatchMedia();
  app = await loadPluginApp(() => import("./app"));
});
afterEach(cleanup);

const root = {
  id: "p1",
  projectId: "p1",
  hostId: "h1",
  parentId: null,
  path: "/work",
  name: "Project",
};
const targetRoot = {
  id: "p2",
  projectId: "p2",
  hostId: "h1",
  parentId: null,
  path: "/target",
  name: "Second",
};
const section = { ...root, id: "f1", path: "/work/Section", name: "Section" };
const rpc = {
  list: () => ({
    folders: [section],
    roots: [root, targetRoot],
    bindings: {},
    errors: [],
    machines: [{ id: "h1", name: "Mac Mini", connected: true }],
  }),
  archive_list: () => ({ archives: [] }),
};

function expandProject(view: Pick<ReturnType<typeof renderSlot>, "getByRole">) {
  fireEvent.click(view.getByRole("button", { name: "Project", expanded: false }));
}

it("opens the section transfer dialog from the section action menu", async () => {
  const view = renderSlot(app.navPanels[0]!, { subPath: "" }, { rpc });
  await view.findByText("Project");
  expandProject(view);
  view.getByText("Section").click();
  await view.findByDisplayValue("/work/Section");
  const more = await view.findByRole("button", { name: "More actions" });
  fireEvent.pointerDown(more, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  await view.findByRole("menuitem", { name: "Rename" });
  const item = view.getByRole("menuitem", { name: /Move to project/i });
  fireEvent.click(item);
  expect(await view.findByText("Target project")).toBeTruthy();
  view.lifecycle.unmount();
});
