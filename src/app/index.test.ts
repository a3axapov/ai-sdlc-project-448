import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useSimulator } from "./index";
import type { GrantResult } from "./index";
import { exportConfig } from "./config-file";
import { STORAGE_KEY } from "./storage";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ["Europe/Moscow", "2026-03-02T09:00"],
  ["Europe/Berlin", "2026-03-02T07:00"],
])("начинает проверку с местной минуты в зоне %s", (zone, localTime) => {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-02T06:00:42Z"));
  const { result, rerender } = renderHook(useSimulator);

  expect(result.current.evaluationTime).toBe(localTime);
  expect(result.current.checkAccess("anna", "ledger")?.granted).toBe(true);

  for (const invalid of ["", "2026-02-30T09:00", "2026-03-02T09:00:30"]) {
    act(() => result.current.setEvaluationTime(invalid));
    rerender();
    expect(result.current.evaluationTime).toBe(invalid);
    expect(result.current.checkAccess("anna", "ledger")).toBeNull();
  }
});

it.each([
  ["Europe/Moscow", "2026-03-02T09:00", "2026-03-02T10:00"],
  ["Europe/Berlin", "2026-03-02T07:00", "2026-03-02T08:00"],
])("проверяет один и тот же интервал на местных часах в зоне %s", (zone, startsAt, expiresAt) => {
  vi.stubEnv("TZ", zone);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-02T05:59:42Z"));
  const { result, rerender } = renderHook(useSimulator);
  act(() =>
    expect(
      result.current.grantPermission({ type: "user", id: "anna" }, "mail", { startsAt, expiresAt }),
    ).toBe("granted"),
  );
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    startsAt: "2026-03-02T06:00:00.000Z",
    expiresAt: "2026-03-02T07:00:00.000Z",
  });
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);

  act(() => result.current.setEvaluationTime(startsAt));
  vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
  rerender();
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(true);

  act(() => result.current.setEvaluationTime(expiresAt));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);
  act(() => result.current.setEvaluationTime("2026-03-02T09:00"));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(zone === "Europe/Moscow");
});

it.each([
  ["2026-03-02T09:00:42Z", "2026-03-02T11:00", "2026-03-02T09:00:00.000Z", "UTC"],
  ["2026-10-25T01:30:42Z", "2026-10-25T03:00", "2026-10-25T01:30:00.000Z", "Europe/Berlin"],
])(
  "при выдаче в %s берёт начало из часов, независимо от момента проверки",
  (now, expiresAt, startsAt, zone) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const { result } = renderHook(useSimulator);
    vi.setSystemTime(new Date(now));

    act(() =>
      expect(
        result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt: "",
          expiresAt,
        }),
      ).toBe("granted"),
    );
    expect(result.current.config.permissions.at(-1)).toMatchObject({ startsAt });
    expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);
  },
);

it("различает первое и второе наступление 02:30 при проверке и выдаче", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-25T01:30:42Z"));
  const { result } = renderHook(useSimulator);
  act(() =>
    expect(
      result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
        startsAt: "2026-10-25T02:30",
        expiresAt: "2026-10-25T02:45",
      }),
    ).toBe("granted"),
  );
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    startsAt: "2026-10-25T00:30:00.000Z",
    expiresAt: "2026-10-25T00:45:00.000Z",
  });
  expect(result.current.evaluationTime).toBe("2026-10-25T02:30");
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(false);

  act(() => result.current.setEvaluationTime("2026-10-25T02:30"));
  expect(result.current.checkAccess("anna", "mail")?.granted).toBe(true);
  act(() => result.current.setEvaluationTime("2026-03-29T02:30"));
  expect(result.current.checkAccess("anna", "mail")).toBeNull();
});

it("отклоняет ошибочные границы без изменений конфигурации и сохранённой копии", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-29T07:00:42Z"));
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const saved = `\n${exportConfig(config)}`;
  localStorage.setItem(STORAGE_KEY, saved);

  const cases: [string, string, GrantResult][] = [
    ["2026-03-29T09:00", "", "missing-expiry"],
    ["2026-03-29T02:30", "2026-03-29T10:00", "invalid-time"],
    ["2026-03-29T09:00", "2026-02-30T09:00", "invalid-time"],
    ["2026-03-29T09:00", "2026-03-29T09:00", "invalid-order"],
    ["2026-03-29T10:00", "2026-03-29T09:00", "invalid-order"],
    ["", "2026-03-29T09:00", "invalid-order"],
    ["", "2026-03-29T08:59", "invalid-order"],
  ];
  for (const [startsAt, expiresAt, expected] of cases) {
    act(() =>
      expect(
        result.current.grantPermission({ type: "user", id: "anna" }, "mail", {
          startsAt,
          expiresAt,
        }),
      ).toBe(expected),
    );
    expect(result.current.config).toEqual(config);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
  }
});

it("проверяет все записи импорта до замены существующей конфигурации", () => {
  const { result } = renderHook(useSimulator);
  const config = result.current.config;
  const saved = `\n${exportConfig(config)}`;
  localStorage.setItem(STORAGE_KEY, saved);
  const broken = {
    version: 3,
    ...config,
    permissions: [
      { ...config.permissions[0], startsAt: "2026-03-02T06:00:00.000Z" },
      {
        ...config.permissions[1],
        startsAt: "2026-03-02T06:00:00.000Z",
        expiresAt: "2026-03-02T06:00:00.000Z",
      },
      { ...config.permissions[3], revokedAt: "2026-03-02T06:00:00.000Z" },
      config.permissions[2],
    ],
  };

  act(() =>
    expect(result.current.importJson(JSON.stringify(broken))).toEqual({
      ok: false,
      errors: [
        expect.stringMatching(/^permissions\[0\]: /),
        expect.stringMatching(/^permissions\[1\]: /),
        expect.stringMatching(/^permissions\[2\]: /),
      ],
    }),
  );
  expect(result.current.config).toEqual(config);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
});

it("сохраняет первый отзыв даже при двух вызовах до перерисовки", () => {
  vi.stubEnv("TZ", "UTC");
  const { result } = renderHook(useSimulator);
  act(() => {
    result.current.grantPermission({ type: "user", id: "vera" }, "ledger", {
      startsAt: "2026-03-02T09:00",
      expiresAt: "2026-03-02T18:00",
    });
  });
  const writes = vi.spyOn(Storage.prototype, "setItem");
  try {
    act(() => {
      const { revokePermission } = result.current;
      expect(revokePermission("p6", "2026-03-02T10:00")).toBe("revoked");
      const saved = localStorage.getItem(STORAGE_KEY);
      expect(revokePermission("p6", "2026-03-02T15:00")).toBe("already-revoked");
      expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);
    });
    expect(writes).toHaveBeenCalledTimes(1);
    expect(result.current.config.permissions.at(-1)).toMatchObject({
      id: "p6",
      revokedAt: "2026-03-02T10:00:00.000Z",
    });
    const exported = result.current.exportJson();
    expect(JSON.parse(exported).version).toBe(3);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(exported);
    act(() => result.current.removePermission("p6"));
    const withoutRevocations = result.current.exportJson();
    expect(JSON.parse(withoutRevocations).version).toBe(2);
    expect(withoutRevocations).not.toContain("revokedAt");
    expect(localStorage.getItem(STORAGE_KEY)).toBe(withoutRevocations);
  } finally {
    writes.mockRestore();
  }
});

it("берёт актуальный момент проверки, только если момент отзыва не введён", () => {
  vi.stubEnv("TZ", "Europe/Berlin");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-25T01:30:42Z"));
  const { result } = renderHook(useSimulator);
  const subject = { type: "user", id: "vera" } as const;
  for (const serviceId of ["ledger", "mail", "repository"]) {
    act(() => {
      expect(
        result.current.grantPermission(subject, serviceId, {
          startsAt: "2026-10-25T01:00",
          expiresAt: "2026-10-25T04:00",
        }),
      ).toBe("granted");
    });
  }
  const before = result.current.config;
  const saved = localStorage.getItem(STORAGE_KEY);
  act(() => {
    expect(result.current.revokePermission("p6", "2026-03-29T02:30")).toBe("invalid-time");
  });
  expect(result.current.config).toBe(before);
  expect(localStorage.getItem(STORAGE_KEY)).toBe(saved);

  act(() => {
    expect(result.current.revokePermission("p6", "")).toBe("revoked");
    expect(result.current.revokePermission("p7", "2026-10-25T02:30")).toBe("revoked");
  });
  expect(result.current.config.permissions.slice(-3)).toMatchObject([
    { revokedAt: "2026-10-25T01:30:00.000Z" },
    { revokedAt: "2026-10-25T00:30:00.000Z" },
    { id: "p8" },
  ]);
  const withRevocations = result.current.config;
  const savedWithRevocations = localStorage.getItem(STORAGE_KEY);
  for (const invalid of ["", "2026-03-29T02:30"]) {
    act(() => result.current.setEvaluationTime(invalid));
    act(() => {
      expect(result.current.revokePermission("p8", "")).toBe("invalid-evaluation-time");
    });
    expect(result.current.config).toBe(withRevocations);
    expect(localStorage.getItem(STORAGE_KEY)).toBe(savedWithRevocations);
  }
  act(() => result.current.setEvaluationTime("2026-10-25T03:30"));
  act(() => {
    expect(result.current.revokePermission("p8", "")).toBe("revoked");
  });
  expect(result.current.config.permissions.at(-1)).toMatchObject({
    revokedAt: "2026-10-25T02:30:00.000Z",
  });
});

it("отбирает сотрудников по любому членству в выбранной группе", () => {
  const { result } = renderHook(useSimulator);
  const config = {
    groups: [
      { id: "studio", name: "Северная" },
      { id: "support", name: "Поддержка" },
    ],
    users: [
      { id: "anna", name: "Анна", groupIds: ["support", "studio"] },
      { id: "boris", name: "Борис", groupIds: ["support"] },
      { id: "vera", name: "Вера", groupIds: ["studio"] },
      { id: "oleg", name: "Олег", groupIds: [] },
    ],
    services: [],
    permissions: [],
  };
  act(() => {
    expect(result.current.importJson(exportConfig(config))).toEqual({ ok: true });
  });
  act(() => result.current.selectGroup("studio"));

  expect(result.current.visibleUsers.map((user) => user.id)).toEqual(["anna", "vera"]);

  act(() => result.current.selectGroup(""));

  expect(result.current.visibleUsers.map((user) => user.id)).toEqual([
    "anna",
    "boris",
    "vera",
    "oleg",
  ]);
});
