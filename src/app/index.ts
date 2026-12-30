import { useState } from "react";
import { calculateAccess } from "../domain/access";
import type { AccessResult } from "../domain/access";
import type { Config, PermissionInterval, Subject, User } from "../domain/model";
import { exportConfig, parseConfigFile } from "./config-file";
import { addPermission, removePermission } from "./permissions";
import { loadConfig, saveConfig } from "./storage";
import { currentMinute, formatLocalMinute, parseLocalMinute } from "./time";

export type { AccessResult, AccessSource } from "../domain/access";
export type { Config, Group, Permission, Service, Subject, User } from "../domain/model";
export { describePermissionInterval } from "./time";

export type GrantResult =
  | "granted"
  | "exists"
  | "missing-expiry"
  | "invalid-time"
  | "invalid-order";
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
  grantPermission: (subject: Subject, serviceId: string, dates?: GrantDates) => GrantResult;
  revokePermission: (permissionId: string) => void;
  /** Текст файла экспорта для текущей конфигурации. */
  exportJson: () => string;
  /** Проверяет файл целиком. При ошибке конфигурация не меняется, при успехе заменяется и сохраняется. */
  importJson: (text: string) => ImportResult;
};

const usersInGroup = (users: User[], groupId: string): User[] =>
  groupId ? users.filter((user) => user.groupIds.includes(groupId)) : users;

const selectionInGroup = (config: Config, groupId: string, userId: string) => ({
  groupId,
  userId: usersInGroup(config.users, groupId).some((user) => user.id === userId) ? userId : "",
});

// Слой приложения единственный отдаёт компонентам конфигурацию и результат расчёта и единственный
// обращается к хранилищу браузера. Момент расчёта берётся здесь, модуль расчёта часы не читает.
export const useSimulator = (): Simulator => {
  const [config, setConfig] = useState<Config>(() => loadConfig(window.localStorage));
  const [{ groupId, userId }, setSelection] = useState({ groupId: "", userId: "" });
  const [evaluation, setEvaluation] = useState<{ value: string; at: Date | null }>(() => {
    const at = currentMinute();
    return { value: formatLocalMinute(at), at };
  });

  const replace = (next: Config): void => {
    setConfig(next);
    saveConfig(window.localStorage, next);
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
    grantPermission: (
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
      const next = addPermission(config, subject, serviceId, interval);
      if (next === config) {
        return "exists";
      }
      replace(next);
      return "granted";
    },
    revokePermission: (permissionId) => replace(removePermission(config, permissionId)),
    exportJson: () => exportConfig(config),
    importJson: (text) => {
      const result = parseConfigFile(text);
      if (!result.ok) {
        return result;
      }
      const next = result.config;
      replace(next);
      setSelection((selection) => {
        const nextGroupId = next.groups.some((group) => group.id === selection.groupId)
          ? selection.groupId
          : "";
        return selectionInGroup(next, nextGroupId, selection.userId);
      });
      return { ok: true };
    },
  };
};
