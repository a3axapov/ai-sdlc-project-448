import { describe, expect, it } from "vitest";
import { calculateAccess } from "../domain/access";
import { addPermission, removePermission } from "./permissions";
import { seedConfig } from "./seed";

const accessOf = (config: typeof seedConfig, userId: string, serviceId: string) =>
  calculateAccess(config, { userId, serviceId, at: new Date("2026-01-01T00:00:00Z") });

describe("добавление разрешения", () => {
  it("добавляет постоянное разрешение пользователю и не трогает остальные", () => {
    const next = addPermission(seedConfig, { type: "user", id: "vera" }, "ledger");

    expect(next.permissions).toHaveLength(seedConfig.permissions.length + 1);
    expect(next.permissions.slice(0, seedConfig.permissions.length)).toEqual(
      seedConfig.permissions,
    );
    expect(accessOf(next, "vera", "ledger").granted).toBe(true);
  });

  it("добавляет разрешение группе, и доступ получают её участники", () => {
    const next = addPermission(seedConfig, { type: "group", id: "support" }, "ledger");

    expect(accessOf(next, "boris", "ledger").granted).toBe(true);
    expect(accessOf(next, "vera", "ledger").granted).toBe(false);
  });

  it("не создаёт дубль уже выданного разрешения", () => {
    const next = addPermission(seedConfig, { type: "user", id: "anna" }, "ledger");

    expect(next).toEqual(seedConfig);
  });

  it.each([false, true])(
    "различает сроки при выдаче и отзыве (временное первым: %s)",
    (temporaryFirst) => {
      const subject = { type: "user", id: "vera" } as const;
      const interval = {
        startsAt: "2025-12-31T12:00:00.000Z",
        expiresAt: "2026-01-02T18:00:00.000Z",
      };
      const first = addPermission(
        seedConfig,
        subject,
        "ledger",
        temporaryFirst ? interval : undefined,
      );
      const both = addPermission(first, subject, "ledger", temporaryFirst ? undefined : interval);
      expect(both.permissions).toHaveLength(seedConfig.permissions.length + 2);
      expect(addPermission(both, subject, "ledger", interval)).toBe(both);

      const withAnother = addPermission(both, subject, "ledger", {
        ...interval,
        expiresAt: "2026-01-03T18:00:00.000Z",
      });
      expect(withAnother.permissions).toHaveLength(seedConfig.permissions.length + 3);

      const temporaryId = temporaryFirst ? "p6" : "p7";
      const permanentId = temporaryFirst ? "p7" : "p6";
      const remaining = removePermission(both, temporaryId);
      expect(remaining.permissions.map(({ id }) => id)).toEqual([
        "p1",
        "p2",
        "p3",
        "p4",
        "p5",
        permanentId,
      ]);
      expect(accessOf(remaining, "vera", "ledger")).toEqual({
        granted: true,
        sources: [{ kind: "direct", permissionId: permanentId }],
      });
    },
  );

  it("не мутирует исходную конфигурацию и выдаёт уникальные идентификаторы", () => {
    const before = structuredClone(seedConfig);
    const first = addPermission(seedConfig, { type: "user", id: "vera" }, "ledger");
    const second = addPermission(first, { type: "user", id: "vera" }, "mail");

    expect(seedConfig).toEqual(before);
    const ids = second.permissions.map((permission) => permission.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("отзыв разрешения", () => {
  it("убирает только выбранное разрешение", () => {
    const next = removePermission(seedConfig, "p1");

    expect(next.permissions.map((permission) => permission.id)).toEqual(["p2", "p3", "p4", "p5"]);
  });

  it("сохраняет независимый источник доступа того же сотрудника", () => {
    const next = removePermission(seedConfig, "p1");
    const result = accessOf(next, "anna", "ledger");

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "group", permissionId: "p2", groupId: "accounting" }]);
  });

  it("закрывает доступ, когда источник был единственным", () => {
    const next = removePermission(seedConfig, "p3");

    expect(accessOf(next, "boris", "repository").granted).toBe(false);
  });

  it("не меняет конфигурацию при неизвестном идентификаторе", () => {
    expect(removePermission(seedConfig, "missing")).toEqual(seedConfig);
  });
});
