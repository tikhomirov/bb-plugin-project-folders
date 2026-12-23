import { useMemo } from "react";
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
import { formatRelativeTime, threadLocationLabel } from "../../attention";
import {
  RECENT_OPENED_LIMIT,
  selectRecentOpenedThreads,
} from "../models/recent-opened";

export interface RecentOpenedFolder {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
}

export interface RecentOpenedProject {
  id: string;
  name: string;
  isPersonal?: boolean;
}

export function RecentOpenedMenu({
  threads,
  activeThreadId,
  folders,
  bindings,
  places,
  projects,
  roots,
  onOpen,
}: {
  threads: readonly PluginSidebarThread[];
  activeThreadId?: string | null;
  folders: readonly RecentOpenedFolder[];
  bindings: Record<string, string>;
  places?: Record<string, string>;
  projects: readonly RecentOpenedProject[];
  roots: readonly { projectId: string; name: string }[];
  onOpen: (threadId: string) => void;
}) {
  const lang = useLanguage();
  const recent = useMemo(
    () =>
      selectRecentOpenedThreads(threads, {
        activeThreadId,
        limit: RECENT_OPENED_LIMIT,
      }),
    [threads, activeThreadId],
  );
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

  if (recent.length === 0) return null;
  const label = `${t("Недавно открытые")} (${recent.length})`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="pf-icon pf-bulk-toggle pf-recent-opened-toggle"
          title={label}
          aria-label={label}
        >
          <Icon name="Clock" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="pf-recent-opened-menu"
        mobileTitle={t("Недавно открытые")}
      >
        <DropdownMenuLabel>{t("Недавно открытые")}</DropdownMenuLabel>
        {recent.map((thread) => {
          const title =
            thread.displayTitle ||
            thread.title ||
            thread.titleFallback ||
            t("Без названия");
          const location = threadLocationLabel(thread, {
            projects: projectNames,
            folders,
            bindings,
            places,
          });
          const when = formatRelativeTime(
            thread.lastReadAt ?? thread.updatedAt,
            lang,
          );
          const meta = [location, when].filter(Boolean).join(" · ");
          return (
            <DropdownMenuItem
              key={thread.id}
              className="pf-recent-opened-item"
              data-thread-id={thread.id}
              onSelect={() => onOpen(thread.id)}
            >
              <span className="pf-recent-opened-item-title">{title}</span>
              {meta && <span className="pf-recent-opened-item-meta">{meta}</span>}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
