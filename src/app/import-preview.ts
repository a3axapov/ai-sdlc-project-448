import type { Config, Permission } from "../domain/model";
import { preserveRevocations } from "./permissions";

type PreviewRow =
  | { kind: "added" | "kept"; permission: Permission }
  | { kind: "removed"; permission: Permission }
  | { kind: "changed"; permission: Permission; previous: Permission };

export type ImportPreview = {
  rows: PreviewRow[];
  directoriesChanged: boolean;
  orderChanged: boolean;
};

export const planImport = (current: Config, candidate: Config) => {
  const { config, preservedIds } = preserveRevocations(current, candidate);
  const before = new Map(current.permissions.map((permission) => [permission.id, permission]));
  const after = new Map(config.permissions.map((permission) => [permission.id, permission]));
  const rows: PreviewRow[] = [];

  for (const permission of config.permissions) {
    const previous = before.get(permission.id);
    if (preservedIds.has(permission.id)) {
      rows.push({ kind: "kept", permission });
    } else if (previous === undefined) {
      rows.push({ kind: "added", permission });
    } else if (JSON.stringify(previous) !== JSON.stringify(permission)) {
      rows.push({ kind: "changed", permission, previous });
    }
  }
  for (const permission of current.permissions) {
    if (!after.has(permission.id)) {
      rows.push({ kind: "removed", permission });
    }
  }

  const currentOrder = [...before.keys()].filter((id) => after.has(id));
  const importedOrder = [...after.keys()].filter((id) => before.has(id));
  const preview: ImportPreview = {
    rows,
    directoriesChanged:
      JSON.stringify(current.users) !== JSON.stringify(config.users) ||
      JSON.stringify(current.groups) !== JSON.stringify(config.groups) ||
      JSON.stringify(current.services) !== JSON.stringify(config.services),
    orderChanged: currentOrder.some((id, index) => id !== importedOrder[index]),
  };
  return { config, preservedRevocationCount: preservedIds.size, preview };
};
