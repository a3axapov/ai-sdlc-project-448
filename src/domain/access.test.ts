import { describe, expect, it } from "vitest";
import { calculateAccess } from "./access";
import type { Config } from "./model";

const config: Config = {
  users: [
    { id: "anna", name: "Анна Белова", groupIds: ["accounting", "support"] },
    { id: "boris", name: "Борис Каримов", groupIds: ["support"] },
    { id: "vera", name: "Вера Лисицына", groupIds: [] },
  ],
  groups: [
    { id: "accounting", name: "Бухгалтерия" },
    { id: "support", name: "Поддержка" },
  ],
  services: [
    { id: "ledger", name: "Учёт" },
    { id: "mail", name: "Почта" },
  ],
  permissions: [
    { id: "p1", subject: { type: "user", id: "boris" }, serviceId: "ledger" },
    { id: "p2", subject: { type: "group", id: "accounting" }, serviceId: "ledger" },
    { id: "p3", subject: { type: "group", id: "support" }, serviceId: "mail" },
    { id: "p4", subject: { type: "user", id: "anna" }, serviceId: "mail" },
  ],
};

const at = new Date("2026-10-06T12:00:00Z");

describe("calculateAccess", () => {
  it("отклоняет запрос, если Date не задаёт момент проверки", () => {
    const temporary = {
      ...config.permissions[3],
      startsAt: "2026-03-02T09:00:00.000Z",
      expiresAt: "2026-03-02T18:00:00.000Z",
    };
    const check = () =>
      calculateAccess(
        { ...config, permissions: [temporary] },
        { userId: "anna", serviceId: "mail", at: new Date(NaN) },
      );

    expect(check).toThrow(RangeError);
  });

  const day = "2026-03-02";
  const direct = { kind: "direct", permissionId: "p4" };
  const group = { kind: "group", permissionId: "p3", groupId: "support" };

  it.each([
    ["12:00", "08:59:59.999", "pending", false],
    ["12:00", "09:00:00.000", "active", true],
    ["12:00", "11:59:59.999", "active", true],
    ["12:00", "12:00:00.000", "revoked", false],
    ["12:00", "17:59:59.999", "revoked", false],
    ["12:00", "18:00:00.000", "expired", false],
    ["08:00", "08:59:59.999", "pending", false],
    ["08:00", "09:00:00.000", "revoked", false],
    ["09:00", "09:00:00.000", "revoked", false],
    ["18:00", "17:59:59.999", "active", true],
    ["18:00", "18:00:00.000", "expired", false],
    ["19:00", "18:00:00.000", "expired", false],
    ["19:00", "19:00:00.000", "expired", false],
  ])("при отзыве в %s и проверке в %s объясняет %s", (revocation, time, status, directActive) => {
    const permission = {
      ...config.permissions[3],
      startsAt: `${day}T09:00:00.000Z`,
      expiresAt: `${day}T18:00:00.000Z`,
      revokedAt: `${day}T${revocation}:00.000Z`,
    };
    const query = { userId: "anna", serviceId: "mail", at: new Date(`${day}T${time}Z`) };
    const alone = calculateAccess({ ...config, permissions: [permission] }, query);
    const together = calculateAccess(
      { ...config, permissions: [config.permissions[2], permission] },
      query,
    );

    expect(alone.explanation.map(({ source, status }) => [source, status])).toEqual([
      [direct, status],
    ]);
    expect(alone.sources).toEqual(directActive ? [direct] : []);
    expect(alone.granted).toBe(directActive);
    expect(together.explanation.map(({ source, status }) => [source, status])).toEqual([
      [direct, status],
      [group, "active"],
    ]);
    expect(together.sources).toEqual(directActive ? [direct, group] : [group]);
    expect(together.granted).toBe(true);
  });

  it("закрывает прямой доступ ровно на границе отзыва", () => {
    const revoked = {
      ...config,
      permissions: [
        {
          ...config.permissions[0],
          startsAt: "2026-03-05T21:00:00.000Z",
          expiresAt: "2026-03-19T21:00:00.000Z",
          revokedAt: "2026-03-12T21:00:00.000Z",
        },
      ],
    };
    const check = (time: string) =>
      calculateAccess(revoked, { userId: "boris", serviceId: "ledger", at: new Date(time) });

    expect(check("2026-03-12T20:59:59.999Z")).toMatchObject({
      granted: true,
      sources: [{ kind: "direct", permissionId: "p1" }],
    });
    expect(check("2026-03-12T21:00:00.000Z")).toMatchObject({ granted: false, sources: [] });
    expect(check("2026-03-12T21:00:00.001Z")).toMatchObject({ granted: false, sources: [] });
  });

  it("открывает прямой доступ на старте и закрывает ровно в момент окончания", () => {
    const temporary = {
      ...config,
      permissions: [
        {
          ...config.permissions[0],
          startsAt: "2026-03-02T09:00:00.000Z",
          expiresAt: "2026-03-02T18:00:00.000Z",
        },
      ],
    };
    const check = (time: string) =>
      calculateAccess(temporary, {
        userId: "boris",
        serviceId: "ledger",
        at: new Date(`2026-03-02T${time}:00Z`),
      });

    for (const time of ["08:59", "18:00", "18:01"]) {
      expect(check(time)).toMatchObject({ granted: false, sources: [] });
    }
    for (const time of ["09:00", "17:59"]) {
      expect(check(time)).toMatchObject({
        granted: true,
        sources: [{ kind: "direct", permissionId: "p1" }],
      });
    }
  });

  it.each([
    ["08:00", false],
    ["09:00", false],
    ["18:00", true],
    ["19:00", true],
  ])("не сдвигает исходный срок при отзыве в %s", (revocation, active) => {
    const revoked = {
      ...config,
      permissions: [
        {
          ...config.permissions[0],
          startsAt: "2026-03-02T09:00:00.000Z",
          expiresAt: "2026-03-02T18:00:00.000Z",
          revokedAt: `2026-03-02T${revocation}:00.000Z`,
        },
      ],
    };
    const check = (time: string) =>
      calculateAccess(revoked, {
        userId: "boris",
        serviceId: "ledger",
        at: new Date(`2026-03-02T${time}:00Z`),
      }).granted;

    expect([check("08:59"), check("09:00"), check("17:59"), check("18:00")]).toEqual([
      false,
      active,
      active,
      false,
    ]);
  });

  it("убирает отозванные источники независимо и не меняет порядок остальных", () => {
    const interval = {
      startsAt: "2026-03-02T09:00:00.000Z",
      expiresAt: "2026-03-02T18:00:00.000Z",
    };
    const revoked = {
      ...config,
      permissions: [
        { ...config.permissions[2], ...interval, revokedAt: "2026-03-02T13:00:00.000Z" },
        { ...config.permissions[3], ...interval, revokedAt: "2026-03-02T12:00:00.000Z" },
        { ...config.permissions[3], ...interval, id: "p5" },
      ],
    };
    const check = (userId: string, time: string) =>
      calculateAccess(revoked, {
        userId,
        serviceId: "mail",
        at: new Date(`2026-03-02T${time}:00Z`),
      });
    const revokedDirect = { kind: "direct", permissionId: "p4" };
    const otherDirect = { kind: "direct", permissionId: "p5" };
    const group = { kind: "group", permissionId: "p3", groupId: "support" };

    expect(check("anna", "11:59").sources).toEqual([revokedDirect, otherDirect, group]);
    expect(check("anna", "12:00").sources).toEqual([otherDirect, group]);
    expect(check("anna", "13:00")).toMatchObject({ granted: true, sources: [otherDirect] });
    expect(check("boris", "12:59")).toMatchObject({ granted: true, sources: [group] });
    expect(check("boris", "13:00")).toMatchObject({
      granted: false,
      sources: [],
      explanation: [{ source: group, status: "revoked" }],
    });
  });

  it("убирает каждый истёкший источник отдельно и сохраняет порядок", () => {
    const temporary: Config = {
      ...config,
      permissions: [
        {
          ...config.permissions[2],
          startsAt: "2026-03-02T10:00:00.000Z",
          expiresAt: "2026-03-02T18:00:00.000Z",
        },
        config.permissions[3],
        {
          ...config.permissions[3],
          id: "p5",
          startsAt: "2026-03-02T09:00:00.000Z",
          expiresAt: "2026-03-02T17:00:00.000Z",
        },
      ],
    };
    const check = (userId: string, time: string) =>
      calculateAccess(temporary, {
        userId,
        serviceId: "mail",
        at: new Date(`2026-03-02T${time}:00Z`),
      });
    const permanent = { kind: "direct", permissionId: "p4" };
    const direct = { kind: "direct", permissionId: "p5" };
    const group = { kind: "group", permissionId: "p3", groupId: "support" };

    expect(check("anna", "12:00")).toMatchObject({
      granted: true,
      sources: [permanent, direct, group],
    });
    expect(check("anna", "17:00")).toMatchObject({ granted: true, sources: [permanent, group] });
    expect(check("anna", "18:00")).toMatchObject({ granted: true, sources: [permanent] });

    expect(check("boris", "09:59")).toMatchObject({ granted: false, sources: [] });
    expect(check("boris", "10:00")).toMatchObject({ granted: true, sources: [group] });
    expect(check("boris", "18:00")).toMatchObject({ granted: false, sources: [] });
    expect(check("vera", "12:00")).toEqual({ granted: false, sources: [], explanation: [] });
  });

  it("даёт доступ по прямому разрешению", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "ledger", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "direct", permissionId: "p1" }]);
  });

  it("даёт доступ по разрешению группы", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([{ kind: "group", permissionId: "p3", groupId: "support" }]);
  });

  it("называет прямой и групповой источники вместе", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "mail", at });

    expect(result.granted).toBe(true);
    expect(result.sources).toEqual([
      { kind: "direct", permissionId: "p4" },
      { kind: "group", permissionId: "p3", groupId: "support" },
    ]);
  });

  it("называет источники нескольких групп", () => {
    const result = calculateAccess(config, { userId: "anna", serviceId: "ledger", at });

    expect(result.sources).toEqual([{ kind: "group", permissionId: "p2", groupId: "accounting" }]);
  });

  it("не даёт доступ без разрешений", () => {
    const result = calculateAccess(config, { userId: "vera", serviceId: "ledger", at });

    expect(result).toEqual({ granted: false, sources: [], explanation: [] });
  });

  it("не берёт разрешения чужих групп и других сервисов", () => {
    const result = calculateAccess(config, { userId: "boris", serviceId: "unknown", at });

    expect(result).toEqual({ granted: false, sources: [], explanation: [] });
    const ledger = calculateAccess(config, { userId: "anna", serviceId: "ledger", at });
    expect(ledger.explanation).toEqual([
      { source: { kind: "group", permissionId: "p2", groupId: "accounting" }, status: "active" },
    ]);
  });

  it("принимает момент расчёта параметром и даёт тот же ответ в любое время", () => {
    const early = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2020-01-01T00:00:00Z"),
    });
    const late = calculateAccess(config, {
      userId: "boris",
      serviceId: "ledger",
      at: new Date("2040-01-01T00:00:00Z"),
    });

    expect(early).toEqual(late);
  });
});
