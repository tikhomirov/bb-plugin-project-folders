import { useEffect, useMemo, useRef } from "react";
import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../../../../components/ui/dropdown-menu";
import { Icon } from "../../../../components/ui/icon";
import { t, useLanguage } from "../../../../i18n";
import { getPluginStoragePrefix } from "../../../shared/ui/i18n-transport";
import {
  attentionThreads,
  formatRelativeTime,
  summarizeAttention,
  threadLocationLabel,
  type AttentionKind,
} from "../models/attention";
import {
  ATTENTION_MENU_LIMIT,
  attentionStorageKey,
  loadStickyAttention,
  mergeStickyAttention,
  saveStickyAttention,
  type StickyAttentionEntry,
} from "../models/sticky-attention";

const STATUS_LABEL_KEY: Record<
  AttentionKind,
  "Ждёт ответа" | "Ошибка" | "Готово"
> = {
  ask: "Ждёт ответа",
  error: "Ошибка",
  done: "Готово",
};

function threadAccessibleTitle(thread: PluginSidebarThread): string {
  return (
    thread.displayTitle || thread.title || thread.titleFallback || t("Без названия")
  );
}

export interface AttentionMenuFolder {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
}

export interface AttentionMenuProject {
  id: string;
  name: string;
  isPersonal?: boolean;
}

/**
 * Toolbar replacement for the old «recently opened» clock: a compact list of
 * the last chats that demanded attention. Live notifications keep their
 * coloured kind dot; chats already opened stay in the list but turn grey, and
 * clicking an item navigates without closing the menu.
 */
export function AttentionMenu({
  threads,
  folders,
  bindings,
  places,
  projects,
  roots,
  onOpen,
}: {
  threads: readonly PluginSidebarThread[];
  folders: readonly AttentionMenuFolder[];
  bindings: Record<string, string>;
  places?: Record<string, string>;
  projects: readonly AttentionMenuProject[];
  roots: readonly { projectId: string; name: string }[];
  onOpen: (threadId: string) => void;
}) {
  const lang = useLanguage();
  const storageKey = attentionStorageKey(getPluginStoragePrefix());
  const { tone } = useMemo(() => summarizeAttention(threads), [threads]);

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const root of roots) map.set(root.projectId, root.name);
    for (const project of projects) {
      if (!map.has(project.id)) {
        map.set(
          project.id,
          project.isPersonal ? t("Без проекта") : project.name,
        );
      }
    }
    return map;
  }, [projects, roots, lang]);

  // Load the saved history once per mount, then merge the live attention list
  // into it on every threads update; the merged result is what we persist.
  const loadedRef = useRef<StickyAttentionEntry[] | null>(null);
  if (loadedRef.current === null) {
    loadedRef.current = loadStickyAttention(storageKey);
  }
  const entries = useMemo(
    () => mergeStickyAttention(loadedRef.current ?? [], threads, ATTENTION_MENU_LIMIT),
    [threads],
  );
  useEffect(() => {
    saveStickyAttention(storageKey, entries);
  }, [entries, storageKey]);

  const liveIds = useMemo(
    () => new Set(attentionThreads(threads).map(({ thread }) => thread.id)),
    [threads],
  );
  const threadById = useMemo(
    () => new Map(threads.map((thread) => [thread.id, thread])),
    [threads],
  );
  const items = useMemo(
    () =>
      entries.flatMap((entry) => {
        const thread = threadById.get(entry.id);
        return thread
          ? [{ entry, thread, unread: liveIds.has(entry.id) }]
          : [];
      }),
    [entries, threadById, liveIds],
  );

  const label =
    items.length > 0
      ? `${t("Требуют внимания")} (${items.length})`
      : t("Требуют внимания");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="pf-icon pf-bulk-toggle pf-attention-toggle"
          title={label}
          aria-label={label}
        >
          <Icon name="BellDot" />
          {items.length > 0 ? (
            <span className="pf-attention-badge" data-tone={tone}>
              {items.length > 9 ? "9+" : items.length}
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="pf-attention-menu"
        mobileTitle={t("Требуют внимания")}
      >
        <DropdownMenuLabel>{t("Требуют внимания")}</DropdownMenuLabel>
        {items.length === 0 ? (
          <p className="pf-attention-empty">
            {t("Сейчас ничего не требует внимания.")}
          </p>
        ) : null}
        {items.map(({ entry, thread, unread }) => {
          const location = threadLocationLabel(thread, {
            projects: projectNames,
            folders,
            bindings,
            places,
          });
          const when = formatRelativeTime(
            entry.at || thread.latestAttentionAt || thread.updatedAt,
            lang,
          );
          const meta = [t(STATUS_LABEL_KEY[entry.kind]), location, when]
            .filter(Boolean)
            .join(" · ");
          return (
            <DropdownMenuItem
              key={entry.id}
              className={`pf-attention-item${unread ? "" : " pf-attention-item-read"}`}
              data-thread-id={entry.id}
              data-kind={entry.kind}
              data-unread={unread ? "" : undefined}
              onSelect={(event) => {
                // Keep the menu open: the point of the fix is that the list
                // survives navigating to the chat.
                event.preventDefault();
                onOpen(entry.id);
              }}
            >
              <span className="pf-attention-item-dot" aria-hidden="true" />
              <span className="pf-attention-item-title">
                {threadAccessibleTitle(thread)}
              </span>
              {meta ? (
                <span className="pf-attention-item-meta">{meta}</span>
              ) : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}