import { listAll } from "./list-all";
import {
  basenameRemote,
  isAbsoluteRemote,
  joinRemote,
  resolveRemote,
  sameRemotePath,
  withinRemote as within,
} from "./remote-path";
import { busyThread, type ListedThread } from "./archive";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Folder } from "./server";
import { moveHostContract } from "./move-contract";
import { userError } from "./user-error";

type SectionMove = {
  folderId: string;
  projectId: string;
  hostId: string;
  source: string;
  destination: string;
  complete: boolean;
  error: string | null;
  /** Set when the section moved to another BB project rather than another path. */
  toProjectId?: string;
  leaveSymlink?: boolean;
  symlinkRemoved?: boolean;
};

type ArchiveManifest = {
  rootPath: string;
  archivePath: string;
  folder: { projectId: string; hostId: string; path: string };
  members: { path: string }[];
  state?: string;
};

/** Move a section to a new path on the same device, or re-point a section
 * whose directory was renamed outside BB: the old path becomes a
 * compatibility symlink so existing chat environments keep working. */
export function makeSectionMoves(
  bb: BbPluginApi,
  deps: {
    folders: () => Folder[];
    changed: () => void;
    pendingExports: () => Promise<unknown>;
    pendingArchives: (projectId: string) => boolean;
    busyProjectMoves: (projectId: string) => boolean;
    canonical: (hostId: string, p: string) => string;
    /** A section outside its tree parent may also move outside the project folder. */
    detached?: (folder: Folder) => Promise<boolean>;
  },
) {
  const db = bb.storage.database();
  const host = bb.hosts.experimental_client({ contract: moveHostContract });
  const list = () =>
    (
      db.prepare("SELECT data FROM section_moves").all() as { data: string }[]
    ).map((x) => JSON.parse(x.data) as SectionMove);
  const put = (m: SectionMove) =>
    db
      .prepare("INSERT OR REPLACE INTO section_moves VALUES (?,?)")
      .run(m.folderId, JSON.stringify(m));
  const busyProject = (projectId: string) =>
    list().some(
      (m) =>
        (m.projectId === projectId || m.toProjectId === projectId) &&
        !m.complete,
    );
  let running = false;
  async function move(input: {
    folderId: string;
    destination: string;
    leaveSymlink?: boolean;
  }) {
    if (running) throw userError("sec_move_running");
    running = true;
    let m: SectionMove | undefined;
    try {
      // Every row in the folders table is a real section; project roots are
      // synthetic records over BB project sources and move via project_move.
      const folder = deps.folders().find((f) => f.id === input.folderId);
      if (!folder) throw userError("sec_not_found");
      if (deps.busyProjectMoves(folder.projectId))
        throw userError("sec_project_moving", { section: folder.name });
      if (deps.pendingArchives(folder.projectId))
        throw userError("sec_archives_pending", { section: folder.name });
      const destination = resolveRemote(input.destination);
      const saved = list().find(
        (x) => x.folderId === folder.id && !x.complete,
      );
      if (
        saved &&
        (saved.destination !== destination || saved.hostId !== folder.hostId)
      )
        throw userError("sec_move_retry_first", {
          section: folder.name,
          destination: saved.destination,
        });
      const leaveSymlink =
        saved?.leaveSymlink ?? (input.leaveSymlink !== false);
      m = saved ?? {
        folderId: folder.id,
        projectId: folder.projectId,
        hostId: folder.hostId,
        source: folder.path,
        destination,
        complete: false,
        error: null,
        ...(leaveSymlink ? {} : { leaveSymlink: false }),
      };
      if (folder.path === destination) {
        // The section already points here: a failed move whose path was fixed
        // elsewhere must not keep the whole project blocked.
        if (saved) {
          m.complete = true;
          m.error = null;
          put(m);
          deps.changed();
        }
        return { destination, complete: true };
      }
      if (within(folder.path, destination) || within(destination, folder.path))
        throw userError("sec_move_into_self", {
          section: folder.name,
          path: destination,
        });
      const all = deps.folders();
      const ancestors = new Set<string>();
      for (
        let cur = all.find((x) => x.id === folder.parentId);
        cur;
        cur = all.find((x) => x.id === cur!.parentId)
      )
        ancestors.add(cur.id);
      const movingIds = new Set<string>([folder.id]);
      for (const f of all)
        if (
          f.id !== folder.id &&
          f.projectId === folder.projectId &&
          f.hostId === folder.hostId &&
          f.path !== folder.path &&
          within(f.path, folder.path)
        )
          movingIds.add(f.id);
      const destTaken = all.some(
        (f) =>
          f.id !== folder.id &&
          f.kind !== "group" &&
          f.hostId === folder.hostId &&
          f.path === destination,
      );
      const sourceShared = all.some(
        (f) =>
          f.id !== folder.id &&
          f.kind !== "group" &&
          f.hostId === folder.hostId &&
          f.path === folder.path,
      );
      for (const f of all) {
        if (f.hostId !== folder.hostId || movingIds.has(f.id) || destTaken)
          continue;
        if (f.path === destination) continue;
        if (within(destination, f.path) && !ancestors.has(f.id))
          throw userError("sec_move_inside_other", {
            section: folder.name,
            path: destination,
          });
        if (within(f.path, destination))
          throw userError("sec_move_contains_other", {
            section: folder.name,
            path: destination,
          });
      }
      const projects = await bb.sdk.projects.list();
      const ownRoots = projects
        .filter((p) => p.id === folder.projectId)
        .flatMap((p) => p.sources)
        .filter((s) => s.type === "local_path" && s.hostId === folder.hostId)
        .map((s) => s.path);
      const free = (await deps.detached?.(folder)) ?? false;
      for (const p of projects)
        for (const s of p.sources) {
          if (s.type !== "local_path" || s.hostId !== folder.hostId) continue;
          if (p.id === folder.projectId) {
            if (destination === s.path) continue;
            if (
              (!free && !within(destination, s.path)) ||
              (within(s.path, destination) && destination !== s.path)
            )
              throw userError("sec_move_outside_project", {
                section: folder.name,
                path: destination,
              });
          } else if (
            ownRoots.some(
              (own) => within(destination, own) && within(own, s.path) && own !== s.path,
            )
          ) {
            continue;
          } else if (
            within(destination, s.path) ||
            within(s.path, destination)
          )
            throw userError("sec_move_other_project_path", {
              section: folder.name,
              path: destination,
            });
        }
      const canonical = (p: string) => deps.canonical(folder.hostId, p);
      const envs = await listAll((p) => bb.sdk.environments.list(p));
      if (
        envs.some(
          (e) =>
            e.hostId === folder.hostId &&
            e.path &&
            e.projectId !== folder.projectId &&
            (within(canonical(e.path), folder.path) ||
              within(canonical(e.path), destination)),
        )
      )
        throw userError("sec_foreign_env", { path: folder.path });
      const relevantEnvs = new Set(
        envs
          .filter(
            (e) =>
              e.projectId === folder.projectId &&
              e.hostId === folder.hostId &&
              e.path &&
              (within(canonical(e.path), folder.path) ||
                within(canonical(e.path), destination)),
          )
          .map((e) => e.id),
      );
      const checkThreads = async (stop: boolean) => {
        const current = await listAll((p) => bb.sdk.environments.list(p));
        const relevant = new Set(
          current
            .filter(
              (e) =>
                relevantEnvs.has(e.id) ||
                (e.projectId === folder.projectId &&
                  e.hostId === folder.hostId &&
                  e.path &&
                  (within(canonical(e.path), folder.path) ||
                    within(canonical(e.path), destination))),
            )
            .map((e) => e.id),
        );
        for (const archived of [false, true])
          for (let offset = 0; ; offset += 200) {
            const threads = await bb.sdk.threads.list({
              projectId: folder.projectId,
              archived,
              includeHidden: true,
              limit: 200,
              offset,
            });
            for (const t of threads) {
              if (!t.environmentId || !relevant.has(t.environmentId)) continue;
              if (
                ["active", "starting", "stopping", "pending"].includes(
                  t.status,
                ) ||
                t.queuedWork !== "none" ||
                Object.values(t.activity).some((n) => n > 0)
              )
                throw userError("sec_running_chats", {
                  section: folder.name,
                  chat: t.title || t.id,
                });
              if (stop) await bb.sdk.threads.stop({ threadId: t.id });
            }
            if (threads.length < 200) break;
          }
      };
      if (sourceShared || destTaken) {
        db.transaction(() => {
          db.prepare("UPDATE folders SET path=? WHERE id=?").run(
            destination,
            folder.id,
          );
          db.prepare(
            "INSERT INTO folder_paths (folderId, hostId, path) VALUES (?, ?, ?) ON CONFLICT(folderId, hostId) DO UPDATE SET path=excluded.path",
          ).run(folder.id, folder.hostId, destination);
          m!.complete = true;
          m!.error = null;
          put(m!);
        })();
        deps.changed();
        return { destination, complete: true };
      }
      const existence = (
        await bb.sdk.hosts.pathsExist({
          hostId: folder.hostId,
          paths: [folder.path, destination],
        })
      ).existence;
      const srcExists = existence[folder.path];
      const dstExists = existence[destination];
      if (!srcExists && !dstExists)
        throw userError("sec_neither_path_found", {
          section: folder.name,
          path: folder.path,
          destination,
        });
      if (srcExists && dstExists) {
        // Tolerated only when the source is the compatibility link of an
        // already finished move; anything else would merge two folders.
        const probe = await host.call(
          "inspect",
          { source: folder.path, destination },
          { hostId: folder.hostId },
        );
        if (!probe.moved)
          throw userError("sec_both_paths_exist", {
            source: folder.path,
            destination,
          });
      }
      await checkThreads(false);
      // Persist the barrier, drain exports, then recheck for work admitted during preflight.
      put(m);
      deps.changed();
      await deps.pendingExports();
      await checkThreads(true);
      if (srcExists && dstExists) {
        // Resume: the source is the compatibility link of an already moved folder.
      } else if (srcExists) {
        await host.call(
          "inspect",
          { source: folder.path, destination },
          { hostId: folder.hostId },
        );
        await host.call(
          "move",
          {
            source: folder.path,
            destination,
            ...(leaveSymlink ? {} : { leaveSymlink: false }),
          },
          { hostId: folder.hostId },
        );
      } else if (leaveSymlink) {
        await host.call(
          "link",
          { source: folder.path, destination },
          { hostId: folder.hostId },
        );
      }
      const remap = (p: string) =>
        within(p, folder.path) ? destination + p.slice(folder.path.length) : p;
      db.transaction(() => {
        for (const f of all)
          if (movingIds.has(f.id))
            db.prepare("UPDATE folders SET path=? WHERE id=?").run(
              remap(f.path),
              f.id,
            );
        for (const row of db
          .prepare("SELECT folderId, hostId, path FROM folder_paths")
          .all() as { folderId: string; hostId: string; path: string }[])
          if (row.hostId === folder.hostId && movingIds.has(row.folderId))
            db.prepare(
              "UPDATE folder_paths SET path=? WHERE folderId=? AND hostId=?",
            ).run(remap(row.path), row.folderId, row.hostId);
        for (const e of db
          .prepare("SELECT threadId,path FROM exports")
          .all() as { threadId: string; path: string | null }[])
          if (e.path && within(e.path, folder.path))
            db.prepare("UPDATE exports SET path=? WHERE threadId=?").run(
              remap(e.path),
              e.threadId,
            );
        for (const row of db
          .prepare("SELECT id,data FROM folder_archives")
          .all() as { id: string; data: string }[]) {
          const a = JSON.parse(row.data) as ArchiveManifest;
          if (
            a.folder?.projectId === folder.projectId &&
            a.folder?.hostId === folder.hostId &&
            within(a.folder.path, folder.path)
          )
            db.prepare("UPDATE folder_archives SET data=? WHERE id=?").run(
              JSON.stringify({
                ...a,
                rootPath: remap(a.rootPath),
                archivePath: remap(a.archivePath),
                folder: { ...a.folder, path: remap(a.folder.path) },
                members: a.members.map((f) => ({
                  ...f,
                  path: remap(f.path),
                })),
              }),
              row.id,
            );
        }
        m!.complete = true;
        m!.error = null;
        if (!leaveSymlink) {
          m!.leaveSymlink = false;
          m!.symlinkRemoved = true;
        }
        put(m!);
      })();
      deps.changed();
      return { destination, complete: true };
    } catch (e) {
      if (m && list().some((x) => x.folderId === m!.folderId)) {
        m.error = e instanceof Error ? e.message : String(e);
        put(m);
        deps.changed();
      }
      throw e;
    } finally {
      running = false;
    }
  }
  /**
   * Move a section, its subsections and chats into another BB project on the
   * same device. When moving files is unsafe (active chats, another project's
   * environment, an occupied destination) or the caller asks to keep the
   * folder, only the section and its chats move to the target project.
   */
  async function transfer(input: {
    folderId: string;
    targetProjectId: string;
    destination?: string;
    leaveSymlink?: boolean;
    keepFolder?: boolean;
  }) {
    if (running) throw userError("sec_move_running");
    running = true;
    let m: SectionMove | undefined;
    try {
      const all = deps.folders();
      const folder = all.find((f) => f.id === input.folderId);
      if (!folder || folder.kind === "group") throw userError("sec_not_found");
      const projects = await bb.sdk.projects.list();
      const target = projects.find((p) => p.id === input.targetProjectId);
      if (!target) throw userError("sec_project_not_found");
      const source = target.sources.find(
        (s) => s.type === "local_path" && s.hostId === folder.hostId,
      );
      if (!source)
        throw userError("sec_project_source_missing", {
          project: target.name,
        });
      const targetRoot = resolveRemote(source.path);
      const folderPath = resolveRemote(folder.path);
      const rootEqual = sameRemotePath(folderPath, targetRoot);
      const inTargetRoot = within(folderPath, targetRoot);
      const alreadyInProject = target.id === folder.projectId;
      if (alreadyInProject && !rootEqual)
        return { destination: folder.path, complete: true };
      if (
        !alreadyInProject &&
        (deps.busyProjectMoves(folder.projectId) ||
          deps.busyProjectMoves(target.id))
      )
        throw userError("sec_project_moving", { section: folder.name });
      if (!alreadyInProject && deps.pendingArchives(folder.projectId))
        throw userError("sec_archives_pending", { section: folder.name });
      if (deps.pendingArchives(target.id))
        throw userError("sec_archives_pending_project", {
          project: target.name,
        });

      let requestedDestination: string | undefined;
      if (input.destination !== undefined) {
        if (
          !isAbsoluteRemote(input.destination) ||
          /[\x00-\x1f]/.test(input.destination)
        )
          throw userError("sec_transfer_outside_target", {
            section: folder.name,
            path: input.destination,
          });
        requestedDestination = resolveRemote(input.destination);
      }

      const movingIds = new Set<string>([folder.id]);
      for (const f of all)
        if (
          f.id !== folder.id &&
          f.projectId === folder.projectId &&
          f.hostId === folder.hostId &&
          f.path !== folder.path &&
          within(resolveRemote(f.path), folderPath)
        )
          movingIds.add(f.id);
      const pathRows = db
        .prepare("SELECT folderId, hostId, path FROM folder_paths")
        .all() as { folderId: string; hostId: string; path: string }[];
      if (
        pathRows.some(
          (r) => movingIds.has(r.folderId) && r.hostId !== folder.hostId,
        )
      )
        throw userError("sec_transfer_other_host", { section: folder.name });

      const saved = list().find(
        (x) => x.folderId === folder.id && !x.complete,
      );
      const leaveSymlink =
        saved?.leaveSymlink ?? (input.leaveSymlink !== false);
      if (
        list().some(
          (x) =>
            !x.complete &&
            x.folderId !== folder.id &&
            (x.projectId === folder.projectId ||
              x.projectId === target.id ||
              x.toProjectId === folder.projectId ||
              x.toProjectId === target.id),
        )
      )
        throw userError("sec_transfer_unfinished");

      const canonical = (p: string) => deps.canonical(folder.hostId, p);
      const envs = await listAll((p) => bb.sdk.environments.list(p));
      const places = new Map(
        (
          db
            .prepare("SELECT threadId, folderId FROM thread_places")
            .all() as { threadId: string; folderId: string | null }[]
        ).map((r) => [r.threadId, r.folderId]),
      );
      const collectThreads = async (envIds: Set<string>) => {
        const out: ListedThread[] = [];
        const seen = new Set<string>();
        for (const archived of [false, true])
          for (let offset = 0; ; offset += 200) {
            const threads = await bb.sdk.threads.list({
              projectId: folder.projectId,
              archived,
              includeHidden: true,
              limit: 200,
              offset,
            });
            for (const t of threads) {
              const place = places.get(t.id);
              if (
                !(t.environmentId && envIds.has(t.environmentId)) &&
                !(place && movingIds.has(place))
              )
                continue;
              if (seen.has(t.id)) continue;
              seen.add(t.id);
              out.push(t);
            }
            if (threads.length < 200) break;
          }
        return out;
      };

      let keepFolder =
        input.keepFolder === true ||
        alreadyInProject ||
        rootEqual ||
        inTargetRoot ||
        (requestedDestination !== undefined &&
          sameRemotePath(requestedDestination, targetRoot));
      let destination = keepFolder
        ? folder.path
        : (requestedDestination ??
          resolveRemote(joinRemote(targetRoot, basenameRemote(folder.path) || folder.name)));
      let threads: ListedThread[] = [];
      let relevantEnvs = new Set<string>();
      let srcExistsForMove = false;
      let moved = false;

      if (!keepFolder) {
        if (!within(destination, targetRoot) || sameRemotePath(destination, targetRoot))
          throw userError("sec_transfer_outside_target", {
            section: folder.name,
            path: destination,
          });
        if (
          saved &&
          (saved.toProjectId !== target.id ||
            saved.destination !== destination ||
            saved.hostId !== folder.hostId)
        )
          throw userError("sec_transfer_retry_first", {
            section: folder.name,
            destination: saved.destination,
          });
        relevantEnvs = new Set(
          envs
            .filter(
              (e) =>
                e.projectId === folder.projectId &&
                e.hostId === folder.hostId &&
                e.path &&
                (within(canonical(e.path), folderPath) ||
                  within(canonical(e.path), destination)),
            )
            .map((e) => e.id),
        );
        if (
          all.some(
            (f) =>
              f.hostId === folder.hostId &&
              f.kind !== "group" &&
              !movingIds.has(f.id) &&
              sameRemotePath(resolveRemote(f.path), destination),
          )
        )
          keepFolder = true;
        if (
          !keepFolder &&
          envs.some(
            (e) =>
              e.hostId === folder.hostId &&
              e.path &&
              e.projectId !== folder.projectId &&
              (within(canonical(e.path), folderPath) ||
                within(canonical(e.path), destination)),
          )
        )
          keepFolder = true;
        threads = await collectThreads(relevantEnvs);
        if (!keepFolder && threads.some((t) => busyThread(t)))
          keepFolder = true;
        if (!keepFolder) {
          const existence = (
            await bb.sdk.hosts.pathsExist({
              hostId: folder.hostId,
              paths: [folder.path, destination],
            })
          ).existence;
          const srcExists = Boolean(existence[folder.path]);
          const dstExists = Boolean(existence[destination]);
          if (!srcExists && !dstExists) {
            keepFolder = true;
          } else if (dstExists && !saved) {
            keepFolder = true;
          } else if (!srcExists && !saved) {
            keepFolder = true;
          } else if (srcExists) {
            const probe = await host.call(
              "inspect",
              { source: folder.path, destination },
              { hostId: folder.hostId },
            );
            if (srcExists && dstExists && !probe.moved) keepFolder = true;
            else {
              moved = probe.moved;
              srcExistsForMove = srcExists;
            }
          }
        }
      }

      if (keepFolder) {
        if (saved) {
          if (
            saved.toProjectId !== target.id ||
            saved.hostId !== folder.hostId
          )
            throw userError("sec_transfer_retry_first", {
              section: folder.name,
              destination: saved.destination,
            });
          m = saved;
        } else {
          m = {
            folderId: folder.id,
            projectId: folder.projectId,
            hostId: folder.hostId,
            source: folder.path,
            destination: folder.path,
            complete: false,
            error: null,
            toProjectId: target.id,
            leaveSymlink,
          };
        }
        const effectiveDestination = folder.path;
        m.source = folder.path;
        m.destination = effectiveDestination;
        m.toProjectId = target.id;
        m.error = null;
        put(m);
        deps.changed();
        await deps.pendingExports();
        if (relevantEnvs.size === 0) {
          const keepEnvs = new Set(
            envs
              .filter(
                (e) =>
                  e.projectId === folder.projectId &&
                  e.hostId === folder.hostId &&
                  e.path &&
                  within(canonical(e.path), folderPath),
              )
              .map((e) => e.id),
          );
          threads = await collectThreads(keepEnvs);
        }
        if (!alreadyInProject)
          for (const t of threads)
            if (t.projectId !== target.id)
              await bb.sdk.threads.update({
                threadId: t.id,
                projectId: target.id,
              } as Parameters<typeof bb.sdk.threads.update>[0] & {
                projectId: string;
              });

        const targetSort =
          Math.max(
            -1,
            ...all
              .filter(
                (f) =>
                  f.projectId === target.id &&
                  (f.parentId ?? null) === null &&
                  !movingIds.has(f.id),
              )
              .map((f) => f.sort ?? 0),
          ) + 1;
        const duplicateRoots = all.filter(
          (f) =>
            f.projectId === target.id &&
            f.kind !== "group" &&
            f.hostId === folder.hostId &&
            !movingIds.has(f.id) &&
            sameRemotePath(resolveRemote(f.path), targetRoot),
        );
        db.transaction(() => {
          const removed = new Map<string, string | null>();
          if (rootEqual) removed.set(folder.id, null);
          for (const dup of duplicateRoots) removed.set(dup.id, null);
          const movingFolders = all
            .filter((f) => movingIds.has(f.id))
            .sort((a, b) => a.path.length - b.path.length);
          const kept = new Set<string>();
          for (const f of movingFolders) {
            if (removed.has(f.id)) continue;
            const p = resolveRemote(f.path);
            if (sameRemotePath(p, targetRoot)) {
              removed.set(f.id, null);
              continue;
            }
            const existing = all.find(
              (g) =>
                g.projectId === target.id &&
                g.kind === "folder" &&
                g.hostId === folder.hostId &&
                !movingIds.has(g.id) &&
                sameRemotePath(resolveRemote(g.path), p),
            );
            if (existing) removed.set(f.id, existing.id);
            else kept.add(f.id);
          }
          const removedAll = new Set<string>(removed.keys());
          const resolveReplacement = (id: string | null): string | null => {
            let cur = id;
            const seen = new Set<string>();
            while (cur && removed.has(cur) && !seen.has(cur)) {
              seen.add(cur);
              cur = removed.get(cur) ?? null;
            }
            return cur;
          };
          let nextSort = targetSort;
          for (const f of movingFolders) {
            if (!kept.has(f.id)) continue;
            const isRoot = f.id === folder.id;
            const oldParent = f.parentId ?? null;
            let parentId = oldParent;
            if (parentId && (removed.has(parentId) || movingIds.has(parentId))) {
              parentId = removed.has(parentId)
                ? resolveReplacement(removed.get(parentId) ?? null)
                : parentId;
            }
            if (isRoot) parentId = null;
            const newSort =
              isRoot || parentId !== oldParent
                ? nextSort++
                : (f.sort ?? 0);
            db.prepare(
              "UPDATE folders SET projectId=?, path=?, parentId=?, sort=? WHERE id=?",
            ).run(target.id, f.path, parentId, newSort, f.id);
          }
          // Children of a removed root-equal/duplicate section become top-level.
          for (const g of all) {
            if (
              removedAll.has(g.id) ||
              kept.has(g.id) ||
              movingIds.has(g.id)
            )
              continue;
            const oldParent = g.parentId ?? null;
            if (!oldParent || !removedAll.has(oldParent)) continue;
            const parentId = resolveReplacement(removed.get(oldParent) ?? null);
            db.prepare("UPDATE folders SET parentId=?, sort=? WHERE id=?").run(
              parentId,
              parentId === null ? nextSort++ : (g.sort ?? 0),
              g.id,
            );
          }
          const redirect = (folderId: string): string | null =>
            removedAll.has(folderId)
              ? resolveReplacement(removed.get(folderId) ?? null)
              : folderId;
          const rows = db
            .prepare(
              "SELECT threadId, projectId, folderId FROM thread_places",
            )
            .all() as {
            threadId: string;
            projectId: string;
            folderId: string | null;
          }[];
          const movedThreadIds = new Set(threads.map((t) => t.id));
          for (const row of rows) {
            let projectId = row.projectId;
            let folderId = row.folderId;
            let touched = false;
            if (folderId && (movingIds.has(folderId) || removedAll.has(folderId))) {
              folderId = redirect(folderId);
              projectId = target.id;
              touched = true;
            }
            if (movedThreadIds.has(row.threadId)) {
              projectId = target.id;
              touched = true;
            }
            if (touched)
              db.prepare(
                "UPDATE thread_places SET projectId=?, folderId=? WHERE threadId=?",
              ).run(projectId, folderId, row.threadId);
          }
          const imports = db
            .prepare(
              "SELECT bbSectionId, projectId, folderId FROM bb_section_imports",
            )
            .all() as {
            bbSectionId: string;
            projectId: string;
            folderId: string;
          }[];
          for (const row of imports) {
            if (movingIds.has(row.folderId)) {
              const mapped = redirect(row.folderId);
              db.prepare(
                "DELETE FROM bb_section_imports WHERE bbSectionId=? AND projectId=?",
              ).run(row.bbSectionId, row.projectId);
              if (mapped) {
                db.prepare(
                  "DELETE FROM bb_section_imports WHERE bbSectionId=? AND projectId=?",
                ).run(row.bbSectionId, target.id);
                db.prepare(
                  "INSERT OR REPLACE INTO bb_section_imports VALUES (?,?,?)",
                ).run(row.bbSectionId, target.id, mapped);
              }
            } else if (removedAll.has(row.folderId)) {
              db.prepare(
                "DELETE FROM bb_section_imports WHERE bbSectionId=? AND projectId=?",
              ).run(row.bbSectionId, row.projectId);
            }
          }
          for (const id of removedAll) {
            db.prepare("DELETE FROM folder_paths WHERE folderId=?").run(id);
            db.prepare("DELETE FROM folder_rules WHERE folderId=?").run(id);
            db.prepare("DELETE FROM item_styles WHERE key=?").run(`f:${id}`);
            db.prepare("DELETE FROM execution_defaults WHERE key=?").run(
              `f:${id}`,
            );
            db.prepare("DELETE FROM folders WHERE id=?").run(id);
          }
          m!.complete = true;
          m!.error = null;
          m!.toProjectId = target.id;
          put(m!);
        })();
        deps.changed();
        return { destination: effectiveDestination, complete: true };
      }

      // Physical file move into the target project root.
      if (relevantEnvs.size === 0) {
        relevantEnvs = new Set(
          envs
            .filter(
              (e) =>
                e.projectId === folder.projectId &&
                e.hostId === folder.hostId &&
                e.path &&
                (within(canonical(e.path), folderPath) ||
                  within(canonical(e.path), destination)),
            )
            .map((e) => e.id),
        );
      }
      if (threads.length === 0)
        threads = await collectThreads(relevantEnvs);
      if (threads.some((t) => busyThread(t))) {
        const busy = threads.find((t) => busyThread(t))!;
        throw userError("sec_running_chats", {
          section: folder.name,
          chat: busy.title || busy.id,
        });
      }
      m = saved ?? {
        folderId: folder.id,
        projectId: folder.projectId,
        hostId: folder.hostId,
        source: folder.path,
        destination,
        complete: false,
        error: null,
        toProjectId: target.id,
        leaveSymlink,
      };
      m.toProjectId = target.id;
      m.destination = destination;
      m.error = null;
      put(m);
      deps.changed();
      await deps.pendingExports();
      const latestEnvs = await listAll((p) => bb.sdk.environments.list(p));
      const latestRelevant = new Set(
        latestEnvs
          .filter(
            (e) =>
              relevantEnvs.has(e.id) ||
              (e.projectId === folder.projectId &&
                e.hostId === folder.hostId &&
                e.path &&
                (within(canonical(e.path), folderPath) ||
                  within(canonical(e.path), destination))),
          )
          .map((e) => e.id),
      );
      const freshThreads = await collectThreads(latestRelevant);
      for (const t of freshThreads)
        if (busyThread(t))
          throw userError("sec_running_chats", {
            section: folder.name,
            chat: t.title || t.id,
          });
      for (const t of freshThreads)
        await bb.sdk.threads.stop({ threadId: t.id });
      if (srcExistsForMove && !moved)
        await host.call(
          "move",
          {
            source: folder.path,
            destination,
            ...(leaveSymlink ? {} : { leaveSymlink: false }),
          },
          { hostId: folder.hostId },
        );
      else if (!srcExistsForMove && leaveSymlink)
        await host.call(
          "link",
          { source: folder.path, destination },
          { hostId: folder.hostId },
        );
      const allThreads = freshThreads.length ? freshThreads : threads;
      for (const t of allThreads)
        if (t.projectId !== target.id)
          await bb.sdk.threads.update({
            threadId: t.id,
            projectId: target.id,
          } as Parameters<typeof bb.sdk.threads.update>[0] & {
            projectId: string;
          });
      const remap = (p: string) =>
        within(p, folder.path) ? destination + p.slice(folder.path.length) : p;
      const targetSort =
        Math.max(
          -1,
          ...all
            .filter(
              (f) =>
                f.projectId === target.id &&
                (f.parentId ?? null) === null &&
                !movingIds.has(f.id),
            )
            .map((f) => f.sort ?? 0),
        ) + 1;
      db.transaction(() => {
        for (const f of all)
          if (movingIds.has(f.id)) {
            const isRoot = f.id === folder.id;
            db.prepare(
              "UPDATE folders SET projectId=?, path=?, parentId=?, sort=? WHERE id=?",
            ).run(
              target.id,
              remap(f.path),
              isRoot ? null : f.parentId,
              isRoot ? targetSort : (f.sort ?? 0),
              f.id,
            );
          }
        for (const row of pathRows)
          if (movingIds.has(row.folderId))
            db.prepare(
              "UPDATE folder_paths SET path=? WHERE folderId=? AND hostId=?",
            ).run(remap(row.path), row.folderId, row.hostId);
        for (const id of movingIds)
          db.prepare(
            "UPDATE thread_places SET projectId=? WHERE folderId=?",
          ).run(target.id, id);
        for (const t of allThreads)
          db.prepare(
            "UPDATE thread_places SET projectId=? WHERE threadId=?",
          ).run(target.id, t.id);
        for (const id of movingIds)
          db.prepare(
            "UPDATE bb_section_imports SET projectId=? WHERE folderId=?",
          ).run(target.id, id);
        for (const row of db
          .prepare("SELECT threadId, path FROM exports")
          .all() as { threadId: string; path: string | null }[])
          if (row.path && within(row.path, folder.path))
            db.prepare("UPDATE exports SET path=? WHERE threadId=?").run(
              remap(row.path),
              row.threadId,
            );
        m!.complete = true;
        m!.error = null;
        m!.toProjectId = target.id;
        put(m!);
      })();
      deps.changed();
      return { destination, complete: true };
    } catch (e) {
      if (m && list().some((x) => x.folderId === m!.folderId)) {
        m.error = e instanceof Error ? e.message : String(e);
        put(m);
        deps.changed();
      }
      throw e;
    } finally {
      running = false;
    }
  }
  return { list, busyProject, move, transfer };
}
