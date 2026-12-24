// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const rpcCalls: { method: string; input: unknown }[] = [];

vi.mock("@get-bb/plugin-sdk/app", () => ({
  useRpc: () => ({
    call: async (method: string, input: unknown) => {
      rpcCalls.push({ method, input });
      if (method === "section_transfer") {
        const args = input as { destination: string };
        return { destination: args.destination, complete: true };
      }
      if (method === "machines") {
        return { machines: [{ id: "h1", name: "Mac", connected: true }] };
      }
      return { ok: true };
    },
  }),
  useRealtime: () => {},
  experimental_Icon: ({ name }: { name: string }) => <span data-icon={name} />,
  experimental_useRpcQuery: () => ({ data: undefined, error: null }),
  experimental_useThreadActionRegistrations: () => [],
}));

import { SectionTransferDialog } from "./move-dialog";

afterEach(() => {
  cleanup();
  rpcCalls.length = 0;
});

const section = {
  id: "f1",
  projectId: "p1",
  hostId: "h1",
  parentId: null,
  name: "Work",
  path: "/work/work",
};
const projects = [
  { projectId: "p2", name: "Second", hostId: "h1", rootPath: "/target" },
  { projectId: "p3", name: "Third", hostId: "h1", rootPath: "/other" },
];

async function chooseTarget(projectId: string, name: string) {
  const select = screen.queryByRole("combobox", { name: /Target project/i });
  if (select) {
    fireEvent.change(select, { target: { value: projectId } });
    return;
  }
  const trigger =
    screen.queryByRole("button", { name: /Target project/i }) ??
    screen.getAllByRole("button").find((button) => {
      const text = button.textContent ?? "";
      return /Second|Third|Choose|Select/i.test(text);
    });
  if (!trigger) throw new Error("Target project control was not found");
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("menuitem", { name: new RegExp(name) }));
}

describe("SectionTransferDialog", () => {
  it("chooses a target project, suggests the default path and submits section_transfer", async () => {
    const onClose = vi.fn();
    const onMoved = vi.fn();
    render(
      <SectionTransferDialog
        folder={section}
        projects={projects}
        onClose={onClose}
        onMoved={onMoved}
      />,
    );

    expect(await screen.findByText("Target project")).toBeTruthy();
    await chooseTarget("p2", "Second");

    const pathInput = (await screen.findByRole("textbox", {
      name: /New section path/i,
    })) as HTMLInputElement;
    await waitFor(() =>
      expect(pathInput.value).toBe("/target/work"),
    );
    const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
    expect(checkbox.checked).toBe(true);

    fireEvent.change(pathInput, {
      target: { value: "/target/moved-work" },
    });
    fireEvent.click(checkbox);
    fireEvent.submit(pathInput.closest("form")!);

    await waitFor(() => {
      expect(rpcCalls).toContainEqual({
        method: "section_transfer",
        input: {
          folderId: "f1",
          targetProjectId: "p2",
          destination: "/target/moved-work",
          leaveSymlink: false,
        },
      });
    });
    expect(onMoved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
