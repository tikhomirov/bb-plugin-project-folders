import { describe, expect, it, vi } from "vitest";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { Folder } from "../../../../server";
import { moveChats } from "./move-chats";

const chat = {
  id: "t1",
  projectId: "p1",
} as PluginSidebarThread;

const personalRoot = {
  id: "proj_personal",
  projectId: "proj_personal",
  hostId: "",
  parentId: null,
  name: "Без проекта",
  path: "@personal",
  kind: "group",
} as Folder;

describe("moveChats", () => {
  it("changes project membership before filing a cross-project chat", async () => {
    const call = vi.fn(async (method: string) =>
      method === "thread_place" ? { ok: true } : { path: "/work", asked: false },
    );
    const moveProject = vi.fn(async () => {});

    const result = await moveChats({
      rpc: { call } as never,
      chats: [chat],
      folder: personalRoot,
      root: true,
      context: { roots: [], groupByMachine: false },
      moveProject,
    });

    expect(result.moved).toBe(1);
    expect(moveProject).toHaveBeenCalledWith("t1", "proj_personal");
    expect(call).toHaveBeenCalledWith("thread_place", {
      threadId: "t1",
      projectId: "proj_personal",
      folderId: null,
    });
    expect(call).not.toHaveBeenCalledWith("thread_move", expect.anything());
  });
});
