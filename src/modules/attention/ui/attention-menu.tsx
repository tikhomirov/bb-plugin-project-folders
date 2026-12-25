import { useEffect, useMemo, useState } from "react";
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
import {
  attentionMenuItems,
  formatRelativeTime,
  summarizeAttention,
  threadLocationLabel,
  type AttentionKind,
  type AttentionMenuItem,
} from "../models/attention";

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
 * Toolbar replacement for the old «recently opened» clock. One exhaustive
 * principle: chats demanding attention right now lead with their status
 * colour, then chats opened within the recent window (BB bumps lastReadAt on
 * open) follow as grey rows, newest first, up to the menu limit. Both groups
 * expire on their own — nothing is remembered between sessions — and clicking
 * an item navigates without closing the menu.
 */
export function AttentionMenu({
  threads,
  folders,
  bindings,
  places,
  projects,
  roots,
  recentWindowMs,
  onOpen,
}: {
  threads: readonly PluginSidebarThread[];
  folders: readonly AttentionMenuFolder[];
  bindings: Record<string, string>;
  places?: Record<string, string>;
  projects: readonly AttentionMenuProject[];
  roots: readonly { projectId: string; name: string }[];
  /** Chats opened within this window join the list as grey rows (0 = off). */
  recentWindowMs: number;
  onOpen: (threadId: string) => void;
}) {
  const lang = useLanguage();
  const { tone } = useMemo(() => summarizeAttention(threads), [threads]);
  // Expired recent rows must drop out even while no thread data changes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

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

  const { liveItems, recentItems } = useMemo(() => {
    const all = attentionMenuItems(threads, { recentWindowMs, now });
    return {
      liveItems: all.filter((item) => item.kind !== null),
      recentItems: all.filter((item) => item.kind === null),
    };
  }, [threads, recentWindowMs, now]);
  const liveCount = liveItems.length;

  const label =
    liveCount > 0
      ? `${t("Требуют внимания")} (${liveCount})`
      : t("Требуют внимания");

  function renderRow({
    thread,
    kind,
    at,
  }: AttentionMenuItem<PluginSidebarThread>) {
    const location = threadLocationLabel(thread, {
      projects: projectNames,
      folders,
      bindings,
      places,
    });
    const when = formatRelativeTime(at || thread.updatedAt, lang);
    const recent = kind === null;
    const meta = recent
      ? [location, when].filter(Boolean).join(" · ")
      : [t(STATUS_LABEL_KEY[kind]), location, when]
          .filter(Boolean)
          .join(" · ");
    return (
      <DropdownMenuItem
        key={thread.id}
        className={`pf-attention-item${recent ? " pf-attention-item-read" : ""}`}
        data-thread-id={thread.id}
        data-kind={kind ?? undefined}
        data-unread={kind !== null ? "" : undefined}
        onSelect={(event) => {
          // Keep the menu open: navigating to the chat must not lose the list.
          event.preventDefault();
          onOpen(thread.id);
        }}
      >
        <span className="pf-attention-item-dot" aria-hidden="true" />
        <span className="pf-attention-item-title">
          {threadAccessibleTitle(thread)}
        </span>
        {meta ? <span className="pf-attention-item-meta">{meta}</span> : null}
      </DropdownMenuItem>
    );
  }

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
          {liveCount > 0 ? (
            <span className="pf-attention-badge" data-tone={tone}>
              {liveCount > 9 ? "9+" : liveCount}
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
        {liveItems.length === 0 && recentItems.length === 0 ? (
          <p className="pf-attention-empty">
            {t("Сейчас ничего не требует внимания.")}
          </p>
        ) : null}
        {liveItems.map((item) => renderRow(item))}
        {recentItems.length > 0 ? (
          <DropdownMenuLabel>{t("Недавние")}</DropdownMenuLabel>
        ) : null}
        {recentItems.map((item) => renderRow(item))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}