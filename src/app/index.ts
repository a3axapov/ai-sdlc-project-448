import { useCallback, useEffect, useRef, useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, Permission, PermissionInterval, Subject, User } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { planImport } from "./import-preview";
import { addPermission, removePermission, revokePermission } from "./permissions";
import {
  createImportRevision,
  loadConfig,
  readStoredConfig,
  REVISION_KEY,
  saveConfig,
  servicesRemovedByImport,
  STORAGE_KEY,
  withConfigLock,
} from "./storage";
import type { ConfigRevision } from "./storage";
import { currentMinute, formatLocalMinute, parseLocalMinute } from "./time";

export type {
  AccessExplanationItem,
  AccessResult,
  AccessSource,
  AccessStatus,
} from "../domain/access";
export type { Config, Group, Permission, Service, Subject, User } from "../domain/model";
export { describePermissionInterval, formatLocalInstant } from "./time";

export type GrantResult =
  | "granted"
  | "exists"
  | "missing-expiry"
  | "invalid-time"
  | "invalid-order"
  | "unknown-target"
  | "changed-config";
export type RevokeResult =
  | "revoked"
  | "already-revoked"
  | "not-revocable"
  | "invalid-time"
  | "invalid-evaluation-time";
type ImportResult = { ok: true; preservedRevocationCount?: number };
export type ImportPreview = {
  rows: (
    | { kind: "added" | "kept" | "removed"; permission: Permission }
    | { kind: "changed"; permission: Permission; previous: Permission }
  )[];
  directoriesChanged: boolean;
  orderChanged: boolean;
};
export type ImportState =
  | { status: "idle" | "reading" }
  | { status: "preview"; preview: ImportPreview; refreshed: boolean }
  | { status: "error"; errors: string[] }
  | { status: "applied"; preservedRevocationCount: number };
type PreviewDraft = Extract<ImportState, { status: "preview" }> & {
  candidate: Config;
  base: ReturnType<typeof loadConfig>;
  plan: ReturnType<typeof planImport>;
};
type ImportDraft = Exclude<ImportState, { status: "preview" }> | PreviewDraft;
type GrantDates = { startsAt: string; expiresAt: string };

export type Simulator = {
  ready: boolean;
  config: Config;
  configImportId: string | null;
  groupId: string;
  userId: string;
  serviceId: string;
  visibleUsers: User[];
  selectGroup: (groupId: string) => void;
  selectUser: (userId: string) => void;
  selectService: (serviceId: string) => void;
  evaluationTime: string;
  setEvaluationTime: (value: string) => void;
  checkAccess: (userId: string, serviceId: string) => AccessResult | null;
  grantPermission: (
    subject: Subject,
    serviceId: string,
    dates?: GrantDates,
  ) => Promise<GrantResult>;
  removePermission: (permissionId: string) => Promise<void>;
  revokePermission: (permissionId: string, localTime: string) => Promise<RevokeResult>;
  /** Текст файла экспорта для текущей конфигурации. */
  exportJson: () => string;
  importState: ImportState;
  selectImportFile: (file: Pick<File, "text">) => Promise<ImportState | undefined>;
  confirmImport: (preview: ImportPreview) => Promise<ImportResult | undefined>;
  cancelImport: () => void;
};

const usersInGroup = (users: User[], groupId: string): User[] =>
  groupId ? users.filter((user) => user.groupIds.includes(groupId)) : users;

const selectionInGroup = (config: Config, groupId: string, userId: string) => ({
  groupId,
  userId: usersInGroup(config.users, groupId).some((user) => user.id === userId) ? userId : "",
});

const removalCount = (revision: ConfigRevision, permissionId: string): number =>
  Object.hasOwn(revision.removals, permissionId) ? revision.removals[permissionId] : 0;

const samePermissionRevision = (
  selected: ConfigRevision,
  latest: ConfigRevision,
  permissionId: string,
): boolean =>
  selected.importId === latest.importId &&
  removalCount(selected, permissionId) === removalCount(latest, permissionId);

const sameImportBase = (left: PreviewDraft["base"], right: PreviewDraft["base"]): boolean => {
  const { revision: previous } = left;
  const { revision: latest } = right;
  return (
    (left.config === right.config || exportConfig(left.config) === exportConfig(right.config)) &&
    previous.importId === latest.importId &&
    Object.keys(previous.removals).length === Object.keys(latest.removals).length &&
    Object.entries(previous.removals).every(
      ([id, count]) => Object.hasOwn(latest.removals, id) && latest.removals[id] === count,
    )
  );
};

const previewDraft = (
  base: PreviewDraft["base"],
  candidate: Config,
  refreshed: boolean,
): PreviewDraft => {
  const plan = planImport(base.config, candidate);
  return { status: "preview", candidate, base, plan, preview: plan.preview, refreshed };
};

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [ready, setReady] = useState(() => !navigator.locks);
  const [snapshot, setSnapshot] = useState(() =>
    loadConfig(navigator.locks ? undefined : window.localStorage),
  );
  const { config } = snapshot;
  // Операции могут идти подряд до перерисовки и должны видеть результат предыдущей.
  const current = useRef(snapshot);
  const [importState, setImportState] = useState<ImportState>({ status: "idle" });
  const importDraft = useRef<ImportDraft>({ status: "idle" });
  const publishImport = useCallback((next: ImportDraft): ImportState => {
    importDraft.current = next;
    const state: ImportState =
      next.status === "preview"
        ? { status: "preview", preview: next.preview, refreshed: next.refreshed }
        : next;
    setImportState(state);
    return state;
  }, []);
  const [{ groupId, userId, serviceId }, setSelection] = useState({
    groupId: "",
    userId: "",
    serviceId: "",
  });
  const [evaluation, setEvaluation] = useState<{ value: string; at: Date | null }>(() => {
    const at = currentMinute();
    return { value: formatLocalMinute(at), at };
  });

  const updateSnapshot = useCallback(
    (next: typeof snapshot): void => {
      current.current = next;
      setSnapshot(next);
      const draft = importDraft.current;
      if (draft.status === "preview" && !sameImportBase(draft.base, next)) {
        publishImport(previewDraft(next, draft.candidate, true));
      }
    },
    [publishImport],
  );

  const reconcileSelection = useCallback((next: Config): void => {
    setSelection((selection) => {
      const nextGroupId = next.groups.some((group) => group.id === selection.groupId)
        ? selection.groupId
        : "";
      return {
        ...selectionInGroup(next, nextGroupId, selection.userId),
        serviceId: next.services.some(({ id }) => id === selection.serviceId)
          ? selection.serviceId
          : "",
      };
    });
  }, []);

  const refresh = useCallback((): Config => {
    const saved = readStoredConfig(window.localStorage, current.current.stored);
    if (saved !== null) {
      updateSnapshot(saved);
      reconcileSelection(saved.config);
    }
    return current.current.config;
  }, [reconcileSelection, updateSnapshot]);

  useEffect(() => {
    let active = true;
    let configEvent: StorageEvent | undefined;
    if (navigator.locks) {
      void withConfigLock(() => {
        if (active) {
          updateSnapshot(loadConfig(window.localStorage));
          setReady(true);
        }
      });
    }
    const receive = (event: StorageEvent) => {
      if (
        event.storageArea !== window.localStorage ||
        (event.key !== STORAGE_KEY && event.key !== REVISION_KEY)
      ) {
        return;
      }
      // Запись JSON предшествует ревизии. Сохраняем событие до чтения последнего снимка под блокировкой.
      const removedServiceIds =
        event.key === REVISION_KEY ? servicesRemovedByImport(event, configEvent) : [];
      configEvent = event.key === STORAGE_KEY ? event : undefined;
      void withConfigLock(() => {
        if (active) {
          if (removedServiceIds.length > 0) {
            setSelection((selection) =>
              removedServiceIds.includes(selection.serviceId)
                ? { ...selection, serviceId: "" }
                : selection,
            );
          }
          refresh();
        }
      });
    };
    window.addEventListener("storage", receive);
    return () => {
      active = false;
      importDraft.current = { status: "idle" };
      window.removeEventListener("storage", receive);
    };
  }, [refresh, updateSnapshot]);

  const replace = (next: Config, revision = current.current.revision): void => {
    const stored = saveConfig(window.localStorage, next, revision, current.current.stored);
    updateSnapshot({ config: next, stored, revision });
  };

  return {
    ready,
    config,
    configImportId: snapshot.revision.importId,
    groupId,
    userId,
    serviceId,
    visibleUsers: usersInGroup(config.users, groupId),
    selectGroup: (nextGroupId) =>
      setSelection((selection) => ({
        ...selection,
        ...selectionInGroup(config, nextGroupId, selection.userId),
      })),
    selectUser: (nextUserId) => setSelection((selection) => ({ ...selection, userId: nextUserId })),
    selectService: (nextServiceId) =>
      setSelection((selection) => ({ ...selection, serviceId: nextServiceId })),
    evaluationTime: evaluation.value,
    setEvaluationTime: (value) => setEvaluation({ value, at: parseLocalMinute(value) }),
    checkAccess: (userId, serviceId) =>
      evaluation.at ? calculateAccess(config, { userId, serviceId, at: evaluation.at }) : null,
    grantPermission: async (
      subject,
      serviceId,
      { startsAt, expiresAt } = { startsAt: "", expiresAt: "" },
    ) => {
      let interval: PermissionInterval | undefined;
      if (startsAt || expiresAt) {
        if (!expiresAt) {
          return "missing-expiry";
        }
        const start = startsAt ? parseLocalMinute(startsAt) : currentMinute();
        const end = parseLocalMinute(expiresAt);
        if (start === null || end === null) {
          return "invalid-time";
        }
        if (end <= start) {
          return "invalid-order";
        }
        interval = { startsAt: start.toISOString(), expiresAt: end.toISOString() };
      }
      return withConfigLock(() => {
        const latest = refresh();
        if (snapshot.revision.importId !== current.current.revision.importId) {
          return "changed-config";
        }
        const recipients = subject.type === "user" ? latest.users : latest.groups;
        if (
          !recipients.some(({ id }) => id === subject.id) ||
          !latest.services.some(({ id }) => id === serviceId)
        ) {
          return "unknown-target";
        }
        const next = addPermission(latest, subject, serviceId, interval);
        if (next === latest) {
          return "exists";
        }
        replace(next);
        return "granted";
      });
    },
    removePermission: (permissionId) =>
      withConfigLock(() => {
        const latest = refresh();
        const revision = current.current.revision;
        if (
          samePermissionRevision(snapshot.revision, revision, permissionId) &&
          latest.permissions.some(({ id }) => id === permissionId)
        ) {
          replace(removePermission(latest, permissionId), {
            ...revision,
            removals: {
              ...revision.removals,
              [permissionId]: removalCount(revision, permissionId) + 1,
            },
          });
        }
      }),
    revokePermission: async (permissionId, localTime) => {
      const at = localTime ? parseLocalMinute(localTime) : evaluation.at;
      if (at === null) {
        return localTime ? "invalid-time" : "invalid-evaluation-time";
      }
      return withConfigLock(() => {
        const latest = refresh();
        if (!samePermissionRevision(snapshot.revision, current.current.revision, permissionId)) {
          return "not-revocable";
        }
        const result = revokePermission(latest, permissionId, at.toISOString());
        if (result.status === "revoked") {
          replace(result.config);
        }
        return result.status;
      });
    },
    exportJson: () => exportConfig(config),
    importState,
    selectImportFile: async (file) => {
      const reading = publishImport({ status: "reading" });
      let text: string;
      try {
        text = await file.text();
      } catch {
        return importDraft.current === reading
          ? publishImport({ status: "error", errors: ["Не удалось прочитать файл"] })
          : undefined;
      }
      if (importDraft.current !== reading) {
        return;
      }
      const result = parseConfigFile(text);
      if (!result.ok) {
        return publishImport({ status: "error", errors: result.errors });
      }
      return publishImport(previewDraft(current.current, result.config, false));
    },
    cancelImport: () => {
      publishImport({ status: "idle" });
    },
    confirmImport: (preview) =>
      withConfigLock(() => {
        const draft = importDraft.current;
        if (draft.status !== "preview" || draft.preview !== preview) {
          return;
        }
        // Перечитываем под блокировкой: событие storage ещё могло не дойти до этой вкладки.
        refresh();
        if (importDraft.current !== draft) {
          return;
        }
        const { config: next, preservedRevocationCount } = draft.plan;
        publishImport({ status: "applied", preservedRevocationCount });
        replace(next, createImportRevision(window.localStorage, next));
        reconcileSelection(next);
        return preservedRevocationCount > 0 ? { ok: true, preservedRevocationCount } : { ok: true };
      }),
  };
};
