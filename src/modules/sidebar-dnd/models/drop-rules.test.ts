import { describe, expect, it } from "vitest";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { Folder } from "../../../../server";
import { evaluateDrop } from "./drop-rules";

const chat = (overrides: Record<string, unknown> = {}) =>
  ({
    id: "t1",
    projectId: "p1",
    environment: { id: "e1" },
    host: { id: "h1" },
    ...overrides,
  }) as unknown as PluginSidebarThread;

const folder = (overrides: Partial<Folder> = {}): Folder =>
  ({
    id: "f1",
    projectId: "p1",
    hostId: "h1",
    parentId: null,
    name: "Section",
    path: "/work/section",
    kind: "folder",
    ...overrides,
  }) as Folder;

describe("evaluateDrop", () => {
  it("accepts a cross-project drop and marks it as a project change", () => {
    const result = evaluateDrop(
      [chat()],
      folder({ id: "proj_personal", projectId: "proj_personal", hostId: "" }),
      true,
      { roots: [], groupByMachine: false },
    );

    expect(result.status).toBe("all");
    expect(result.accepted[0]).toMatchObject({
      projectId: "proj_personal",
      folderId: null,
      crossProject: true,
      sameDevice: false,
    });
  });

  it("keeps the device check for a same-project root move", () => {
    const result = evaluateDrop(
      [chat()],
      folder({ hostId: "h2" }),
      true,
      {
        roots: [folder({ hostId: "h1" })],
        groupByMachine: true,
      },
    );

    expect(result.status).toBe("none");
    expect(result.reasonCode).toBe("wrong-device");
  });

  it("accepts a same-project same-device move", () => {
    const result = evaluateDrop([chat()], folder(), false, {
      roots: [folder()],
      groupByMachine: true,
    });

    expect(result.status).toBe("all");
    expect(result.accepted[0]).toMatchObject({
      crossProject: false,
      sameDevice: true,
    });
  });
});
