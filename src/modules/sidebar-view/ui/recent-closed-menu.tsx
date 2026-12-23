import { useMemo } from "react";
import {
  experimental_useSidebarThreads,
  type PluginSidebarThread,
} from "@get-bb/plugin-sdk/app";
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
  RECENT_CLOSED_LIMIT,
  selectRecentClosedThreads,
} from "../models/recent-closed";

export interface RecentClosedFolder {
  id: string;
  projectId: string;
  parentId: string | null;
  name: string;
}

export interface RecentClosedProject {
  id: string;
  name: string;
  isPersonal?: boolean;
}

export function RecentClosedMenu({
  folders,
  bindings,
  places,
  projects,
  roots,
  onOpen,
}: {
  folders: readonly RecentClosedFolder[];
  bindings: Record<string, string>;
  places?: Record<string, string>;
  projects: readonly RecentClosedProject[];
  roots: readonly { projectId: string; name: string }[];
  onOpen: (threadId: string) => void;
}) {
  const lang = useLanguage();
  const { threads } = experimental_useSidebarThreads({
    experimental_lifecycles: ["archived"],
  });
  const recent = useMemo(
    () => selectRecentClosedThreads(threads, RECENT_CLOSED_LIMIT),
    [threads],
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
  const label = `${t("Недавние закрытые")} (${recent.length})`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="pf-icon pf-bulk-toggle pf-recent-closed-toggle"
          title={label}
          aria-label={label}
        >
          <Icon name="ArchiveRestore" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="pf-recent-closed-menu"
        mobileTitle={t("Недавние закрытые")}
      >
        <DropdownMenuLabel>{t("Недавние закрытые")}</DropdownMenuLabel>
        {recent.map((thread: PluginSidebarThread) => {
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
            thread.archivedAt ?? thread.updatedAt,
            lang,
          );
          const meta = [location, when].filter(Boolean).join(" · ");
          return (
            <DropdownMenuItem
              key={thread.id}
              className="pf-recent-closed-item"
              data-thread-id={thread.id}
              onSelect={() => onOpen(thread.id)}
            >
              <span className="pf-recent-closed-item-title">{title}</span>
              {meta && <span className="pf-recent-closed-item-meta">{meta}</span>}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
