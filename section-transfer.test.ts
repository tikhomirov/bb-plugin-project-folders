import { describe, expect, it } from "vitest";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  realpath,
  lstat,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createFakePluginHost,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import { inspectMove, moveDirectory, linkDirectory } from "./move-files";
import plugin from "./server";

type FolderRow = {
  id: string;
  projectId: string;
  hostId: string;
  parentId: string | null;
  name: string;
  path: string;
  sort: number;
  kind: string;
};

async function setup(options: { active?: boolean; foreignEnv?: boolean } = {}) {
  const base = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "bb-section-transfer-test-")),
  );
  const root1 = path.join(base, "project-one");
  const root2 = path.join(base, "project-two");
  await mkdir(root1);
  await mkdir(root2);
  let active = options.active ?? false;
  let foreignEnv = options.foreignEnv ?? false;
  let failNextMove = false;
  const threadUpdates: Record<string, unknown>[] = [];
  const projects = [
    {
      id: "p1",
      name: "One",
      sources: [
        {
          id: "s1",
          type: "local_path",
          hostId: "h1",
          path: root1,
          isDefault: true,
        },
      ],
    },
    {
      id: "p2",
      name: "Two",
      sources: [
        {
          id: "s2",
          type: "local_path",
          hostId: "h1",
          path: root2,
          isDefault: true,
        },
      ],
    },
    {
      id: "p3",
      name: "Remote",
      sources: [
        {
          id: "s3",
          type: "local_path",
          hostId: "h2",
          path: path.join(base, "remote"),
          isDefault: true,
        },
      ],
    },
  ];
  const thread = (id: string, environmentId: string) => ({
    ...makeThreadResponse({ id, projectId: "p1", environmentId }),
    status: active ? "active" : "idle",
    queuedWork: "none",
    activity: {},
    archivedAt: null,
  });
  const h = createFakePluginHost({
    pluginId: "project-folders",
    agentSkillIds: ["project-folders"],
    experimental_hostEntry: true,
    experimental_callHostRpc: async (call) => {
      if (call.method === "inspect") return inspectMove(call.input as never);
      if (call.method === "link") return linkDirectory(call.input as never);
      if (call.method === "move") {
        if (failNextMove) {
          failNextMove = false;
          throw new Error("Simulated file move failure");
        }
        return moveDirectory(call.input as never);
      }
      throw new Error(`Unexpected host call: ${call.method}`);
    },
    sdk: {
      projects: {
        list: async () => projects as never,
      },
      environments: {
        list: async () =>
          [
            {
              id: "env1",
              projectId: "p1",
              hostId: "h1",
              path: path.join(root1, "work"),
              status: "ready",
            },
            {
              id: "env2",
              projectId: "p1",
              hostId: "h1",
              path: path.join(root1, "work/nested"),
              status: "ready",
            },
            ...(foreignEnv
              ? [
                  {
                    id: "env-foreign",
                    projectId: "p3",
                    hostId: "h1",
                    path: path.join(root1, "work"),
                    status: "ready",
                  },
                ]
              : []),
          ] as never,
      },
      threads: {
        list: async (args: { projectId?: string; archived?: boolean }) => {
          if (args.archived) return [];
          if (args.projectId && args.projectId !== "p1") return [];
          return [thread("t1", "env1"), thread("t2", "env2")] as never;
        },
        get: async ({ threadId }: { threadId: string }) =>
          thread(threadId, threadId === "t2" ? "env2" : "env1") as never,
        update: async (args: Record<string, unknown>) => {
          threadUpdates.push(args);
          return makeThreadResponse({
            id: String(args.threadId),
            projectId: String(args.projectId ?? "p2"),
            environmentId: args.threadId === "t2" ? "env2" : "env1",
          }) as never;
        },
        stop: async () => ({}) as never,
      },
      hosts: {
        list: async () =>
          [
            { id: "h1", name: "Mac", status: "connected" },
            { id: "h2", name: "Server", status: "connected" },
          ] as never,
        pathsExist: async (args: { paths: string[] }) => ({
          existence: Object.fromEntries(
            await Promise.all(
              args.paths.map(async (p) => [
                p,
                await lstat(p).then(
                  () => true,
                  () => false,
                ),
              ]),
            ),
          ),
        }),
      },
      files: {
        mkdir: async (args: { path: string; recursive?: boolean }) => {
          await mkdir(args.path, { recursive: args.recursive });
          return {} as never;
        },
        write: async (args: { path: string; content: string }) => {
          await mkdir(path.dirname(args.path), { recursive: true });
          await writeFile(args.path, args.content);
          return {
            outcome: "written",
            sha256: "test",
            sizeBytes: args.content.length,
          };
        },
      },
    },
  });
  await plugin(h.bb);
  const call = h.harness.behavior.callRpc;
  const db = h.bb.storage.database();
  const createSection = async (
    projectId: string,
    name: string,
    relativePath: string,
    folderId: string | null = null,
  ) =>
    (await call("create", {
      projectId,
      folderId,
      name,
      relativePath,
    })) as FolderRow;
  return {
    h,
    base,
    root1,
    root2,
    db,
    call,
    createSection,
    threadUpdates,
    setActive: (value: boolean) => {
      active = value;
    },
    setForeignEnv: (value: boolean) => {
      foreignEnv = value;
    },
    failNextMove: () => {
      failNextMove = true;
    },
    close: async () => {
      await h.harness.lifecycle.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
}

async function expectSectionTransferRejected(
  f: Awaited<ReturnType<typeof setup>>,
  input: Record<string, unknown>,
) {
  let error: unknown;
  try {
    await f.call("section_transfer", input);
  } catch (caught) {
    error = caught;
  }
  expect(error, "section_transfer must reject").toBeTruthy();
  const message = error instanceof Error ? error.message : String(error);
  // Keep rejection assertions honest before the RPC exists in RED runs.
  expect(message).not.toMatch(/has no rpc method|unknown_method/i);
}

describe("section_transfer", () => {
  it.skipIf(process.platform === "win32")(
    "moves a section with its subsections, files and chats into another project",
    async () => {
      const f = await setup();
      try {
        const section = await f.createSection("p1", "Work", "work");
        const nested = await f.createSection("p1", "Nested", "nested", section.id);
        const existing = await f.createSection("p2", "Existing", "existing");
        await writeFile(path.join(f.root1, "work/AGENTS.md"), "Rules");
        await writeFile(path.join(f.root1, "work/.secret"), "dotfile");
        const destination = path.join(f.root2, "work");
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t1", "p1", section.id);
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t2", "p1", nested.id);
        f.db
          .prepare("INSERT INTO bb_section_imports VALUES (?,?,?)")
          .run("bb-section-root", "p1", section.id);
        f.db
          .prepare("INSERT INTO bb_section_imports VALUES (?,?,?)")
          .run("bb-section-nested", "p1", nested.id);

        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });

        expect(result).toEqual({ destination, complete: true });
        expect((await lstat(path.join(f.root1, "work"))).isSymbolicLink()).toBe(
          true,
        );
        expect(await readFile(path.join(destination, "AGENTS.md"), "utf8")).toBe(
          "Rules",
        );
        expect(await readFile(path.join(destination, ".secret"), "utf8")).toBe(
          "dotfile",
        );

        const tree = (await f.call("list", null)) as {
          folders: { id: string; path: string }[];
        };
        const byId = new Map(tree.folders.map((x) => [x.id, x.path]));
        expect(byId.get(section.id)).toBe(destination);
        expect(byId.get(nested.id)).toBe(path.join(destination, "nested"));

        const folders = f.db
          .prepare("SELECT * FROM folders WHERE id IN (?,?)")
          .all(section.id, nested.id) as FolderRow[];
        const movedRoot = folders.find((x) => x.id === section.id)!;
        const movedNested = folders.find((x) => x.id === nested.id)!;
        expect(movedRoot).toMatchObject({
          projectId: "p2",
          path: destination,
          parentId: null,
        });
        expect(movedRoot.sort).toBeGreaterThan(existing.sort);
        expect(movedNested).toMatchObject({
          projectId: "p2",
          path: path.join(destination, "nested"),
          parentId: section.id,
        });

        const paths = f.db
          .prepare("SELECT folderId, hostId, path FROM folder_paths WHERE folderId IN (?,?)")
          .all(section.id, nested.id) as {
          folderId: string;
          hostId: string;
          path: string;
        }[];
        expect(paths).toEqual(
          expect.arrayContaining([
            { folderId: section.id, hostId: "h1", path: destination },
            {
              folderId: nested.id,
              hostId: "h1",
              path: path.join(destination, "nested"),
            },
          ]),
        );

        const places = f.db
          .prepare("SELECT threadId, projectId, folderId FROM thread_places ORDER BY threadId")
          .all() as { threadId: string; projectId: string; folderId: string }[];
        expect(places).toEqual([
          { threadId: "t1", projectId: "p2", folderId: section.id },
          { threadId: "t2", projectId: "p2", folderId: nested.id },
        ]);

        const imports = f.db
          .prepare("SELECT bbSectionId, projectId, folderId FROM bb_section_imports ORDER BY bbSectionId")
          .all() as {
          bbSectionId: string;
          projectId: string;
          folderId: string;
        }[];
        expect(imports).toEqual([
          {
            bbSectionId: "bb-section-nested",
            projectId: "p2",
            folderId: nested.id,
          },
          {
            bbSectionId: "bb-section-root",
            projectId: "p2",
            folderId: section.id,
          },
        ]);

        expect(f.threadUpdates).toHaveLength(2);
        expect(f.threadUpdates).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ threadId: "t1", projectId: "p2" }),
            expect.objectContaining({ threadId: "t2", projectId: "p2" }),
          ]),
        );

        expect(await f.call("pending_section_moves", null)).toEqual([]);
        const journal = f.db
          .prepare("SELECT data FROM section_moves WHERE folderId=?")
          .get(section.id) as { data: string } | undefined;
        expect(journal).toBeTruthy();
        expect(JSON.parse(journal!.data)).toMatchObject({
          complete: true,
          toProjectId: "p2",
        });
      } finally {
        await f.close();
      }
    },
  );

  it("rejects transferring a section into its own project", async () => {
    const f = await setup();
    try {
      const section = await f.createSection("p1", "Work", "work");
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p1",
      });
      expect(await f.call("pending_section_moves", null)).toEqual([]);
      expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
    } finally {
      await f.close();
    }
  });

  it("rejects unknown targets, targets without a source on the section host and paths on other hosts", async () => {
    const f = await setup();
    try {
      const section = await f.createSection("p1", "Work", "work");
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "missing",
      });
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p3",
      });
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p2",
        destination: path.join(f.base, "outside/work"),
      });

      f.db
        .prepare("INSERT OR REPLACE INTO folder_paths VALUES (?,?,?)")
        .run(section.id, "h2", "/remote/work");
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p2",
      });
      expect(await f.call("pending_section_moves", null)).toEqual([]);
      expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
    } finally {
      await f.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "rejects occupied destinations without changing either folder",
    async () => {
      const f = await setup();
      try {
        const section = await f.createSection("p1", "Work", "work");
        await writeFile(path.join(f.root1, "work/AGENTS.md"), "Rules");
        const occupied = path.join(f.root2, "work");
        await mkdir(occupied);
        await writeFile(path.join(occupied, "keep"), "keep");
        await expectSectionTransferRejected(f, {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(await readFile(path.join(occupied, "keep"), "utf8")).toBe("keep");
        expect(await readFile(path.join(f.root1, "work/AGENTS.md"), "utf8")).toBe(
          "Rules",
        );
        expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
        expect(await f.call("pending_section_moves", null)).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );

  it("rejects transferring a section with an active chat", async () => {
    const f = await setup({ active: true });
    try {
      const section = await f.createSection("p1", "Work", "work");
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p2",
      });
      expect(await f.call("pending_section_moves", null)).toEqual([]);
      expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
    } finally {
      await f.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "rejects a section with a path on another host or a foreign environment",
    async () => {
      const otherHost = await setup();
      try {
        const section = await otherHost.createSection("p1", "Work", "work");
        otherHost.db
          .prepare("INSERT OR REPLACE INTO folder_paths VALUES (?,?,?)")
          .run(section.id, "h2", "/remote/work");
        await expectSectionTransferRejected(otherHost, {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(await otherHost.call("pending_section_moves", null)).toEqual([]);
      } finally {
        await otherHost.close();
      }

      const foreign = await setup({ foreignEnv: true });
      try {
        const section = await foreign.createSection("p1", "Work", "work");
        await expectSectionTransferRejected(foreign, {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(await foreign.call("pending_section_moves", null)).toEqual([]);
      } finally {
        await foreign.close();
      }
    },
  );

  it("rejects a section while an archive or section move is unfinished", async () => {
    const f = await setup();
    try {
      const section = await f.createSection("p1", "Work", "work");
      const archive = {
        id: "archive-1",
        folder: {
          id: section.id,
          projectId: "p1",
          hostId: "h1",
          parentId: null,
          name: "Work",
          path: path.join(f.root1, "work"),
          kind: "folder",
        },
        members: [],
        rootPath: f.root1,
        archivePath: path.join(f.root1, ".bb/archive/work"),
        createdAt: Date.now(),
        state: "restoring",
        threadIds: [],
        restoreThreadIds: [],
        error: null,
      };
      f.db
        .prepare("INSERT INTO folder_archives VALUES (?,?,?)")
        .run(archive.id, archive.createdAt, JSON.stringify(archive));
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p2",
      });
      f.db.prepare("DELETE FROM folder_archives").run();

      f.db
        .prepare("INSERT INTO section_moves VALUES (?,?)")
        .run(
          "other-section",
          JSON.stringify({
            folderId: "other-section",
            projectId: "p1",
            hostId: "h1",
            source: path.join(f.root1, "other"),
            destination: path.join(f.root1, "moved-other"),
            complete: false,
            error: null,
          }),
        );
      await expectSectionTransferRejected(f, {
        folderId: section.id,
        targetProjectId: "p2",
      });
      expect(await f.call("pending_section_moves", null)).toHaveLength(1);
    } finally {
      await f.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "journaled transfer supports retry after a file move failure and rejects a changed destination",
    async () => {
      const f = await setup();
      try {
        const section = await f.createSection("p1", "Work", "work");
        await writeFile(path.join(f.root1, "work/AGENTS.md"), "Rules");
        const destination = path.join(f.root2, "work");
        f.failNextMove();
        await expectSectionTransferRejected(f, {
          folderId: section.id,
          targetProjectId: "p2",
          destination,
        });

        const pending = (await f.call("pending_section_moves", null)) as {
          folderId: string;
          destination: string;
          error: string | null;
        }[];
        expect(pending).toHaveLength(1);
        expect(pending[0]).toMatchObject({
          folderId: section.id,
          destination,
        });

        const otherDestination = path.join(f.root2, "elsewhere");
        await expectSectionTransferRejected(f, {
          folderId: section.id,
          targetProjectId: "p2",
          destination: otherDestination,
        });
        expect(await lstat(otherDestination).then(() => true, () => false)).toBe(
          false,
        );

        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
          destination,
        });
        expect(result).toEqual({ destination, complete: true });
        expect((await lstat(path.join(f.root1, "work"))).isSymbolicLink()).toBe(
          true,
        );
        expect(await readFile(path.join(destination, "AGENTS.md"), "utf8")).toBe(
          "Rules",
        );
        expect(await f.call("pending_section_moves", null)).toEqual([]);
        const row = f.db
          .prepare("SELECT projectId, path FROM folders WHERE id=?")
          .get(section.id) as { projectId: string; path: string };
        expect(row).toEqual({ projectId: "p2", path: destination });
      } finally {
        await f.close();
      }
    },
  );
});
