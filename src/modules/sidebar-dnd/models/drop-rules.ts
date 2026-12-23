import type { PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { Folder } from "../../../../server";
import { t } from "../../../../i18n";
import { rootHostForThread } from "../../machine-groups/models/tree";
import { isGroupFolder } from "../../tree-data";

export interface DropRuleContext {
  readonly roots: readonly Folder[];
  readonly groupByMachine: boolean;
}

export interface AcceptedChatMove {
  readonly chat: PluginSidebarThread;
  readonly threadId: string;
  readonly projectId: string;
  readonly folderId: string | null;
  readonly hostId: string;
  readonly sameDevice: boolean;
  /** The chat changes project membership; its working folder stays put. */
  readonly crossProject: boolean;
}

export type DropRefusalCode = "wrong-project" | "wrong-device";

export interface RefusedChatMove {
  readonly chat: PluginSidebarThread;
  readonly code: DropRefusalCode;
}

export type DropReasonCode =
  | null
  | DropRefusalCode
  | "mixed-refused"
  | "partial";

export interface DropEvaluation {
  readonly status: "all" | "partial" | "none";
  readonly accepted: readonly AcceptedChatMove[];
  readonly refused: readonly RefusedChatMove[];
  readonly reasonCode: DropReasonCode;
}

export function rootForChat(
  chat: PluginSidebarThread,
  roots: readonly Folder[],
  groupByMachine: boolean,
): Folder | undefined {
  const matching = roots.filter((root) => root.projectId === chat.projectId);
  return groupByMachine
    ? matching.find((root) => root.hostId === rootHostForThread(chat, matching))
    : matching[0];
}

export function isWrongRoot(
  chat: PluginSidebarThread,
  folder: Folder,
  root: boolean,
  context: DropRuleContext,
): boolean {
  if (!root || !context.groupByMachine) return false;
  // A project change keeps the chat's environment, so the destination
  // project's machine does not have to match the machine it runs on.
  if (chat.projectId !== folder.projectId) return false;
  const chatRoot = rootForChat(chat, context.roots, context.groupByMachine);
  return Boolean(chatRoot && chatRoot.hostId !== folder.hostId);
}

export function moveTargetForChat(
  chat: PluginSidebarThread | null,
  folder: Folder,
  root: boolean,
  context: DropRuleContext,
): AcceptedChatMove | null {
  if (!chat || isWrongRoot(chat, folder, root, context)) {
    return null;
  }
  const crossProject = chat.projectId !== folder.projectId;
  return {
    chat,
    threadId: chat.id,
    projectId: folder.projectId,
    folderId: root ? null : folder.id,
    hostId: folder.hostId,
    // A cross-project drop only changes project membership: the chat keeps
    // its environment, so there is no workspace to move.
    sameDevice:
      !crossProject &&
      Boolean(chat.environment) &&
      chat.host?.id === folder.hostId &&
      !isGroupFolder(folder),
    crossProject,
  };
}

export function refusalCodeForChat(
  chat: PluginSidebarThread | null,
  folder: Folder,
  root: boolean,
  context: DropRuleContext,
): DropRefusalCode | null {
  if (!chat || moveTargetForChat(chat, folder, root, context)) return null;
  return chat.projectId === folder.projectId ? "wrong-device" : "wrong-project";
}

export function evaluateDrop(
  chats: readonly PluginSidebarThread[],
  folder: Folder,
  root: boolean,
  context: DropRuleContext,
): DropEvaluation {
  const accepted: AcceptedChatMove[] = [];
  const refused: RefusedChatMove[] = [];

  for (const chat of chats) {
    const target = moveTargetForChat(chat, folder, root, context);
    if (target) {
      accepted.push(target);
    } else {
      const code = refusalCodeForChat(chat, folder, root, context) ?? "wrong-project";
      refused.push({ chat, code });
    }
  }

  if (accepted.length === chats.length && chats.length > 0) {
    return { status: "all", accepted, refused, reasonCode: null };
  }

  if (accepted.length > 0) {
    return { status: "partial", accepted, refused, reasonCode: "partial" };
  }

  const codes = new Set(refused.map((item) => item.code));
  const reasonCode: DropReasonCode =
    codes.size === 1 ? refused[0]!.code : "mixed-refused";
  return { status: "none", accepted, refused, reasonCode };
}

export function dropReasonText(reasonCode: DropReasonCode): string | null {
  switch (reasonCode) {
    case "wrong-project":
      return t("Чат остаётся в своём проекте.");
    case "wrong-device":
      return t("Чат остаётся на своём устройстве.");
    case "mixed-refused":
      return t("Ни один из выбранных чатов нельзя перенести сюда.");
    case "partial":
      return t("Часть чатов останется на месте");
    case null:
      return null;
  }
}
