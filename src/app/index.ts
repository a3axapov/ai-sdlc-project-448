import { useCallback, useEffect, useRef, useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, PermissionInterval, Subject, User } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission, revokePermission } from "./permissions";
import {
  loadConfig,
  readStoredConfig,
  REVISION_KEY,
  saveConfig,
  STORAGE_KEY,
  withConfigLock,
} from "./storage";
import { currentMinute, formatLocalMinute, parseLocalMinute } from "./time";

export type { AccessResult, AccessSource } from "../domain/access";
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
export type ImportResult = { ok: true } | { ok: false; errors: string[] };
type GrantDates = { startsAt: string; expiresAt: string };

export type Simulator = {
  config: Config;
  groupId: string;
  userId: string;
  visibleUsers: User[];
  selectGroup: (groupId: string) => void;
  selectUser: (userId: string) => void;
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
  /** Проверяет файл целиком. При ошибке конфигурация не меняется, при успехе заменяется и сохраняется. */
  importJson: (text: string) => Promise<ImportResult>;
};

const usersInGroup = (users: User[], groupId: string): User[] =>
  groupId ? users.filter((user) => user.groupIds.includes(groupId)) : users;

const selectionInGroup = (config: Config, groupId: string, userId: string) => ({
  groupId,
  userId: usersInGroup(config.users, groupId).some((user) => user.id === userId) ? userId : "",
});

// После импорта или удаления прежний ID может указывать уже на другую запись.
const newRevision = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [snapshot, setSnapshot] = useState(() => loadConfig(window.localStorage));
  const { config } = snapshot;
  // Операции могут идти подряд до перерисовки и должны видеть результат предыдущей.
  const current = useRef(snapshot);
  const [{ groupId, userId }, setSelection] = useState({ groupId: "", userId: "" });
  const [evaluation, setEvaluation] = useState<{ value: string; at: Date | null }>(() => {
    const at = currentMinute();
    return { value: formatLocalMinute(at), at };
  });

  const updateSnapshot = useCallback((next: typeof snapshot): void => {
    current.current = next;
    setSnapshot(next);
  }, []);

  const reconcileSelection = useCallback((next: Config): void => {
    setSelection((selection) => {
      const nextGroupId = next.groups.some((group) => group.id === selection.groupId)
        ? selection.groupId
        : "";
      return selectionInGroup(next, nextGroupId, selection.userId);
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
    const receive = (event: StorageEvent) => {
      if (
        event.storageArea === window.localStorage &&
        (event.key === STORAGE_KEY || event.key === REVISION_KEY)
      ) {
        void withConfigLock(refresh);
      }
    };
    window.addEventListener("storage", receive);
    return () => window.removeEventListener("storage", receive);
  }, [refresh]);

  const replace = (next: Config, revision = current.current.revision): void => {
    const stored = saveConfig(window.localStorage, next, revision, current.current.stored);
    updateSnapshot({ config: next, stored, revision });
  };

  return {
    config,
    groupId,
    userId,
    visibleUsers: usersInGroup(config.users, groupId),
    selectGroup: (nextGroupId) =>
      setSelection((selection) => selectionInGroup(config, nextGroupId, selection.userId)),
    selectUser: (nextUserId) => setSelection((selection) => ({ ...selection, userId: nextUserId })),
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
        if (snapshot.revision !== current.current.revision) {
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
        if (
          snapshot.revision === current.current.revision &&
          latest.permissions.some(({ id }) => id === permissionId)
        ) {
          replace(removePermission(latest, permissionId), newRevision());
        }
      }),
    revokePermission: async (permissionId, localTime) => {
      const at = localTime ? parseLocalMinute(localTime) : evaluation.at;
      if (at === null) {
        return localTime ? "invalid-time" : "invalid-evaluation-time";
      }
      return withConfigLock(() => {
        const latest = refresh();
        if (snapshot.revision !== current.current.revision) {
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
    importJson: async (text) => {
      const result = parseConfigFile(text);
      if (!result.ok) {
        return result;
      }
      return withConfigLock(() => {
        replace(result.config, newRevision());
        reconcileSelection(result.config);
        return { ok: true };
      });
    },
  };
};
