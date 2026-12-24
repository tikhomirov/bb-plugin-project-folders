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
import { errorCatalog } from "./errors/catalog";
import { parseUserError } from "./user-error";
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

async function setup(
  options: {
    active?: boolean;
    foreignEnv?: boolean;
    foreignEnvRelative?: string;
  } = {},
) {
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
  const hostCalls: string[] = [];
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
      hostCalls.push(call.method);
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
                    path: options.foreignEnvRelative
                      ? path.join(base, options.foreignEnvRelative)
                      : path.join(root1, "work"),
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
    hostCalls,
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

async function createSectionAt(
  f: Awaited<ReturnType<typeof setup>>,
  projectId: string,
  name: string,
  relativePath: string,
  folderPath: string,
  parentId: string | null = null,
) {
  const section = await f.createSection(
    projectId,
    name,
    relativePath,
    parentId,
  );
  await mkdir(folderPath, { recursive: true });
  f.db
    .prepare("UPDATE folders SET path=? WHERE id=?")
    .run(folderPath, section.id);
  f.db
    .prepare("UPDATE folder_paths SET path=? WHERE folderId=? AND hostId=?")
    .run(folderPath, section.id, section.hostId);
  if (path.resolve(section.path) !== path.resolve(folderPath))
    await rm(section.path, { recursive: true, force: true });
  return { ...section, path: folderPath };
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

  it("treats transferring a section into its own project as an idempotent success", async () => {
    const f = await setup();
    try {
      const section = await f.createSection("p1", "Work", "work");
      const result = await f.call("section_transfer", {
        folderId: section.id,
        targetProjectId: "p1",
      });
      expect(result).toEqual({ destination: path.join(f.root1, "work"), complete: true });
      expect(await f.call("pending_section_moves", null)).toEqual([]);
      expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
      const row = f.db
        .prepare("SELECT projectId, path FROM folders WHERE id=?")
        .get(section.id) as { projectId: string; path: string };
      expect(row).toEqual({ projectId: "p1", path: path.join(f.root1, "work") });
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
    "falls back to keeping the folder when the destination is occupied",
    async () => {
      const f = await setup();
      try {
        const section = await f.createSection("p1", "Work", "work");
        await writeFile(path.join(f.root1, "work/AGENTS.md"), "Rules");
        const occupied = path.join(f.root2, "work");
        await mkdir(occupied);
        await writeFile(path.join(occupied, "keep"), "keep");
        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(result).toEqual({
          destination: path.join(f.root1, "work"),
          complete: true,
        });
        expect(f.hostCalls).not.toContain("move");
        expect(f.hostCalls).not.toContain("link");
        expect(await readFile(path.join(occupied, "keep"), "utf8")).toBe("keep");
        expect(await readFile(path.join(f.root1, "work/AGENTS.md"), "utf8")).toBe(
          "Rules",
        );
        expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
        const row = f.db
          .prepare("SELECT projectId, path FROM folders WHERE id=?")
          .get(section.id) as { projectId: string; path: string };
        expect(row).toEqual({ projectId: "p2", path: path.join(f.root1, "work") });
        expect(await f.call("pending_section_moves", null)).toEqual([]);
      } finally {
        await f.close();
      }
    },
  );

  it("keeps the folder in place and transfers the section when a chat is active", async () => {
    const f = await setup({ active: true });
    try {
      const section = await f.createSection("p1", "Work", "work");
      const result = await f.call("section_transfer", {
        folderId: section.id,
        targetProjectId: "p2",
      });
      expect(result).toEqual({
        destination: path.join(f.root1, "work"),
        complete: true,
      });
      expect(f.hostCalls).not.toContain("move");
      expect(f.hostCalls).not.toContain("link");
      expect(await f.call("pending_section_moves", null)).toEqual([]);
      expect((await lstat(path.join(f.root1, "work"))).isDirectory()).toBe(true);
      const row = f.db
        .prepare("SELECT projectId, path FROM folders WHERE id=?")
        .get(section.id) as { projectId: string; path: string };
      expect(row).toEqual({ projectId: "p2", path: path.join(f.root1, "work") });
      expect(f.threadUpdates).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ threadId: "t1", projectId: "p2" }),
          expect.objectContaining({ threadId: "t2", projectId: "p2" }),
        ]),
      );
    } finally {
      await f.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "rejects a path on another host and keeps the folder when another project uses it",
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
        const result = await foreign.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(result).toEqual({
          destination: path.join(foreign.root1, "work"),
          complete: true,
        });
        expect(foreign.hostCalls).not.toContain("move");
        const row = foreign.db
          .prepare("SELECT projectId, path FROM folders WHERE id=?")
          .get(section.id) as { projectId: string; path: string };
        expect(row).toEqual({
          projectId: "p2",
          path: path.join(foreign.root1, "work"),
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

  it.skipIf(process.platform === "win32")(
    "transfers a section whose path equals the target root without moving files or rejecting a foreign environment",
    async () => {
      const f = await setup({
        foreignEnv: true,
        foreignEnvRelative: "project-two",
      });
      try {
        const section = await createSectionAt(
          f,
          "p1",
          "Root section",
          "work",
          f.root2,
        );
        await writeFile(path.join(f.root2, "keep.txt"), "keep");
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t1", "p1", section.id);
        f.db
          .prepare("INSERT INTO bb_section_imports VALUES (?,?,?)")
          .run("bb-section-root", "p1", section.id);

        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });

        expect(result).toEqual({ destination: f.root2, complete: true });
        expect(f.hostCalls).not.toContain("move");
        expect(f.hostCalls).not.toContain("link");
        expect((await lstat(f.root2)).isDirectory()).toBe(true);
        expect((await lstat(f.root2)).isSymbolicLink()).toBe(false);
        expect(await readFile(path.join(f.root2, "keep.txt"), "utf8")).toBe(
          "keep",
        );
        expect(
          await lstat(path.join(f.root2, "project-two")).then(
            () => true,
            () => false,
          ),
        ).toBe(false);

        const row = f.db
          .prepare("SELECT * FROM folders WHERE id=?")
          .get(section.id);
        expect(row).toBeUndefined();
        const pathRow = f.db
          .prepare("SELECT path FROM folder_paths WHERE folderId=? AND hostId=?")
          .get(section.id, "h1");
        expect(pathRow).toBeUndefined();
        const places = f.db
          .prepare(
            "SELECT threadId, projectId, folderId FROM thread_places ORDER BY threadId",
          )
          .all() as {
          threadId: string;
          projectId: string;
          folderId: string | null;
        }[];
        expect(places).toEqual([
          { threadId: "t1", projectId: "p2", folderId: null },
        ]);
        const imports = f.db
          .prepare(
            "SELECT bbSectionId, projectId, folderId FROM bb_section_imports ORDER BY bbSectionId",
          )
          .all();
        expect(imports).toEqual([]);
        expect(f.threadUpdates).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ threadId: "t1", projectId: "p2" }),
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
        // A self-move journal entry must not make canonical path resolution loop.
        const listed = (await f.call("list", null)) as { folders: FolderRow[] };
        expect(listed.folders.some((x) => x.id === section.id)).toBe(false);
      } finally {
        await f.close();
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "transfers a section nested inside the target root with its subsection without moving files",
    async () => {
      const f = await setup({
        foreignEnv: true,
        foreignEnvRelative: "project-two/sub",
      });
      try {
        const section = await f.createSection("p1", "Nested root", "work");
        const child = await f.createSection(
          "p1",
          "Child",
          "work/child",
          section.id,
        );
        const targetPath = path.join(f.root2, "sub");
        const childPath = path.join(targetPath, "child");
        await mkdir(childPath, { recursive: true });
        await writeFile(path.join(targetPath, "keep.txt"), "keep");
        await writeFile(path.join(childPath, "child.txt"), "child");
        for (const [id, p] of [
          [section.id, targetPath],
          [child.id, childPath],
        ] as const) {
          f.db.prepare("UPDATE folders SET path=? WHERE id=?").run(p, id);
          f.db
            .prepare(
              "UPDATE folder_paths SET path=? WHERE folderId=? AND hostId=?",
            )
            .run(p, id, "h1");
        }
        await rm(path.join(f.root1, "work"), {
          recursive: true,
          force: true,
        });
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t1", "p1", section.id);
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t2", "p1", child.id);
        f.db
          .prepare("INSERT INTO bb_section_imports VALUES (?,?,?)")
          .run("bb-section-root", "p1", section.id);
        f.db
          .prepare("INSERT INTO bb_section_imports VALUES (?,?,?)")
          .run("bb-section-child", "p1", child.id);

        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });

        expect(result).toEqual({ destination: targetPath, complete: true });
        expect(f.hostCalls).not.toContain("move");
        expect(f.hostCalls).not.toContain("link");
        expect((await lstat(targetPath)).isDirectory()).toBe(true);
        expect((await lstat(targetPath)).isSymbolicLink()).toBe(false);
        expect(await readFile(path.join(targetPath, "keep.txt"), "utf8")).toBe(
          "keep",
        );
        expect(await readFile(path.join(childPath, "child.txt"), "utf8")).toBe(
          "child",
        );

        const rows = f.db
          .prepare("SELECT * FROM folders WHERE id IN (?,?)")
          .all(section.id, child.id) as FolderRow[];
        const moved = rows.find((x) => x.id === section.id)!;
        const movedChild = rows.find((x) => x.id === child.id)!;
        expect(moved).toMatchObject({
          projectId: "p2",
          path: targetPath,
          parentId: null,
        });
        expect(movedChild).toMatchObject({
          projectId: "p2",
          path: childPath,
          parentId: section.id,
        });
        const pathRows = f.db
          .prepare(
            "SELECT folderId, hostId, path FROM folder_paths WHERE folderId IN (?,?)",
          )
          .all(section.id, child.id) as {
          folderId: string;
          hostId: string;
          path: string;
        }[];
        expect(pathRows).toEqual(
          expect.arrayContaining([
            { folderId: section.id, hostId: "h1", path: targetPath },
            { folderId: child.id, hostId: "h1", path: childPath },
          ]),
        );
        const places = f.db
          .prepare(
            "SELECT threadId, projectId, folderId FROM thread_places ORDER BY threadId",
          )
          .all() as { threadId: string; projectId: string; folderId: string }[];
        expect(places).toEqual([
          { threadId: "t1", projectId: "p2", folderId: section.id },
          { threadId: "t2", projectId: "p2", folderId: child.id },
        ]);
        const imports = f.db
          .prepare(
            "SELECT bbSectionId, projectId, folderId FROM bb_section_imports ORDER BY bbSectionId",
          )
          .all() as {
          bbSectionId: string;
          projectId: string;
          folderId: string;
        }[];
        expect(imports).toEqual([
          {
            bbSectionId: "bb-section-child",
            projectId: "p2",
            folderId: child.id,
          },
          {
            bbSectionId: "bb-section-root",
            projectId: "p2",
            folderId: section.id,
          },
        ]);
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

  it("collapses duplicate root-equal sections instead of rejecting the transfer", async () => {
    const f = await setup();
    try {
      const existing = await createSectionAt(
        f,
        "p2",
        "Existing root",
        "work",
        f.root2,
      );
      const section = await createSectionAt(
        f,
        "p1",
        "Root section",
        "source-work",
        f.root2,
      );
      f.db
        .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
        .run("t1", "p1", section.id);

      const result = await f.call("section_transfer", {
        folderId: section.id,
        targetProjectId: "p2",
      });
      expect(result).toEqual({ destination: f.root2, complete: true });
      expect(f.hostCalls).not.toContain("move");
      expect(f.hostCalls).not.toContain("link");

      const rows = f.db
        .prepare("SELECT * FROM folders WHERE id IN (?,?)")
        .all(section.id, existing.id) as FolderRow[];
      expect(rows).toEqual([]);
      const place = f.db
        .prepare("SELECT threadId, projectId, folderId FROM thread_places WHERE threadId=?")
        .get("t1") as { threadId: string; projectId: string; folderId: string | null };
      expect(place).toEqual({ threadId: "t1", projectId: "p2", folderId: null });
      expect(await f.call("pending_section_moves", null)).toEqual([]);
    } finally {
      await f.close();
    }
  });

  it.skipIf(process.platform === "win32")(
    "keeps the folder when another project has a chat in it and keeps the error text plain",
    async () => {
      const f = await setup({ foreignEnv: true });
      try {
        const section = await f.createSection("p1", "Work", "work");
        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
        });
        expect(result).toEqual({
          destination: path.join(f.root1, "work"),
          complete: true,
        });
        expect(f.hostCalls).not.toContain("move");
        expect(f.hostCalls).not.toContain("link");
        expect(errorCatalog.sec_foreign_env.ru).not.toContain("рабочая папка");
        expect(errorCatalog.sec_foreign_env.ru).toContain(
          "чат из другого проекта",
        );
        expect(errorCatalog.sec_foreign_env.en).not.toMatch(/working folder/i);
        expect(errorCatalog.sec_foreign_env.en).toMatch(
          /chat from another project/i,
        );
        expect(await f.call("pending_section_moves", null)).toEqual([]);
        expect(
          (await lstat(path.join(f.root1, "work"))).isDirectory(),
        ).toBe(true);
      } finally {
        await f.close();
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "transfers a section into project root without moving files when destination is the target root",
    async () => {
      const f = await setup();
      try {
        const section = await f.createSection("p1", "Work", "work");
        await writeFile(path.join(f.root1, "work/AGENTS.md"), "Rules");
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t1", "p1", section.id);

        const result = await f.call("section_transfer", {
          folderId: section.id,
          targetProjectId: "p2",
          destination: f.root2,
        });
        expect(result).toEqual({
          destination: path.join(f.root1, "work"),
          complete: true,
        });
        expect(f.hostCalls).not.toContain("move");
        expect(f.hostCalls).not.toContain("link");
        expect(await readFile(path.join(f.root1, "work/AGENTS.md"), "utf8")).toBe(
          "Rules",
        );
        const row = f.db
          .prepare("SELECT projectId, path, parentId FROM folders WHERE id=?")
          .get(section.id) as FolderRow;
        expect(row).toMatchObject({
          projectId: "p2",
          path: path.join(f.root1, "work"),
          parentId: null,
        });
        const place = f.db
          .prepare("SELECT projectId, folderId FROM thread_places WHERE threadId=?")
          .get("t1") as { projectId: string; folderId: string };
        expect(place).toEqual({ projectId: "p2", folderId: section.id });
        expect(f.threadUpdates).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ threadId: "t1", projectId: "p2" }),
          ]),
        );
        const listed = (await f.call("list", null)) as { folders: FolderRow[] };
        expect(listed.folders.some((x) => x.id === section.id)).toBe(true);
      } finally {
        await f.close();
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "auto-collapses a root-equal section into the project root on load",
    async () => {
      const f = await setup();
      try {
        const section = await createSectionAt(
          f,
          "p2",
          "Duplicate root",
          "dup",
          f.root2,
        );
        f.db
          .prepare("INSERT OR REPLACE INTO thread_places VALUES (?,?,?)")
          .run("t1", "p2", section.id);
        const listed = (await f.call("list", null)) as { folders: FolderRow[] };
        expect(listed.folders.some((x) => x.id === section.id)).toBe(false);
        expect(
          f.db.prepare("SELECT 1 FROM folders WHERE id=?").get(section.id),
        ).toBeUndefined();
        expect(
          f.db
            .prepare("SELECT 1 FROM folder_paths WHERE folderId=?")
            .get(section.id),
        ).toBeUndefined();
        const place = f.db
          .prepare("SELECT projectId, folderId FROM thread_places WHERE threadId=?")
          .get("t1") as { projectId: string; folderId: string | null };
        expect(place).toEqual({ projectId: "p2", folderId: null });
        expect(f.hostCalls).not.toContain("move");
      } finally {
        await f.close();
      }
    },
  );
});
