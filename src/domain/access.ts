import type { Config, Permission, PermissionInterval } from "./model";

export type AccessQuery = {
  userId: string;
  serviceId: string;
  /** Момент расчёта. Модуль не читает часы, время приходит от вызывающего. */
  at: Date;
};

export type AccessSource =
  | { kind: "direct"; permissionId: string }
  | { kind: "group"; permissionId: string; groupId: string };

export type AccessStatus = "active" | "pending" | "expired" | "revoked";

export type AccessExplanationItem = {
  source: AccessSource;
  status: AccessStatus;
  interval?: PermissionInterval;
  effectiveRevokedAt?: string;
};

export type AccessResult = {
  granted: boolean;
  sources: AccessSource[];
  explanation: AccessExplanationItem[];
};

const explainPermission = (
  permission: Permission,
  source: AccessSource,
  at: number,
): AccessExplanationItem => {
  const { startsAt, expiresAt, revokedAt } = permission;
  if (startsAt === undefined) {
    return { source, status: "active" };
  }

  const effectiveRevokedAt =
    revokedAt !== undefined && at >= Date.parse(revokedAt) ? revokedAt : undefined;
  let status: AccessStatus = "active";
  if (at < Date.parse(startsAt)) {
    status = "pending";
  } else if (at >= Date.parse(expiresAt)) {
    status = "expired";
  } else if (effectiveRevokedAt !== undefined) {
    status = "revoked";
  }
  return { source, status, interval: { startsAt, expiresAt }, effectiveRevokedAt };
};

export const calculateAccess = (config: Config, query: AccessQuery): AccessResult => {
  const at = query.at.getTime();
  if (!Number.isFinite(at)) {
    throw new RangeError("Укажите допустимый момент проверки");
  }

  const user = config.users.find((candidate) => candidate.id === query.userId);
  const groupIds = user?.groupIds ?? [];
  const forService = config.permissions.filter(({ serviceId }) => serviceId === query.serviceId);
  const direct = forService
    .filter(({ subject }) => subject.type === "user" && subject.id === query.userId)
    .map((permission) =>
      explainPermission(permission, { kind: "direct", permissionId: permission.id }, at),
    );
  const viaGroups = forService
    .filter(({ subject }) => subject.type === "group" && groupIds.includes(subject.id))
    .map((permission) =>
      explainPermission(
        permission,
        { kind: "group", permissionId: permission.id, groupId: permission.subject.id },
        at,
      ),
    );

  const explanation = [...direct, ...viaGroups];
  const sources = explanation
    .filter(({ status }) => status === "active")
    .map(({ source }) => source);
  return { granted: sources.length > 0, sources, explanation };
};
