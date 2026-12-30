import type { Config, PermissionInterval, Subject } from "../domain/model";

const sameSubject = (left: Subject, right: Subject): boolean =>
  left.type === right.type && left.id === right.id;

const nextPermissionId = (config: Config): string => {
  const taken = new Set(config.permissions.map(({ id }) => id));
  let number = config.permissions.length + 1;
  while (taken.has(`p${number}`)) {
    number += 1;
  }
  return `p${number}`;
};

/** Выдаёт разрешение. Если такое уже есть, конфигурация не меняется. */
export const addPermission = (
  config: Config,
  subject: Subject,
  serviceId: string,
  interval?: PermissionInterval,
): Config => {
  const exists = config.permissions.some(
    (permission) =>
      sameSubject(permission.subject, subject) &&
      permission.serviceId === serviceId &&
      permission.startsAt === interval?.startsAt &&
      permission.expiresAt === interval?.expiresAt,
  );
  if (exists) {
    return config;
  }
  const permission = { id: nextPermissionId(config), subject: { ...subject }, serviceId };
  return {
    ...config,
    permissions: [...config.permissions, interval ? { ...permission, ...interval } : permission],
  };
};

type Revocation =
  | { status: "revoked"; config: Config }
  | { status: "already-revoked" | "not-revocable" };

export const revokePermission = (
  config: Config,
  permissionId: string,
  revokedAt: string,
): Revocation => {
  const permission = config.permissions.find(({ id }) => id === permissionId);
  if (permission?.startsAt === undefined) {
    return { status: "not-revocable" };
  }
  if (permission.revokedAt !== undefined) {
    return { status: "already-revoked" };
  }
  return {
    status: "revoked",
    config: {
      ...config,
      permissions: config.permissions.map((item) =>
        item === permission ? { ...permission, revokedAt } : item,
      ),
    },
  };
};

export const preserveRevocations = (current: Config, imported: Config) => {
  const currentById = new Map(current.permissions.map((permission) => [permission.id, permission]));
  let preservedRevocationCount = 0;
  const permissions = imported.permissions.map((permission) => {
    const previous = currentById.get(permission.id);
    if (
      permission.startsAt === undefined ||
      previous?.revokedAt === undefined ||
      !sameSubject(previous.subject, permission.subject) ||
      previous.serviceId !== permission.serviceId ||
      previous.startsAt !== permission.startsAt ||
      previous.expiresAt !== permission.expiresAt ||
      (permission.revokedAt !== undefined &&
        Date.parse(permission.revokedAt) <= Date.parse(previous.revokedAt))
    ) {
      return permission;
    }
    preservedRevocationCount += 1;
    return { ...permission, revokedAt: previous.revokedAt };
  });
  return { config: { ...imported, permissions }, preservedRevocationCount };
};

/** Удаляет ровно одно разрешение по идентификатору. Остальные источники доступа не трогает. */
export const removePermission = (config: Config, permissionId: string): Config => ({
  ...config,
  permissions: config.permissions.filter(({ id }) => id !== permissionId),
});
